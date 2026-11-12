import assert from "node:assert/strict";
import { test } from "node:test";
import { TOTP } from "otpauth";
import { AuthService } from "../src/lib/auth/service";
import { encryptSecret } from "../src/lib/auth/encryption";
import { hashSessionToken, newSession } from "../src/lib/auth/session";
import { newTotp } from "../src/lib/auth/two-factor";
import {
  AccountService,
  AccountSessionError,
} from "../src/lib/auth/account-service";
import { testDatabase } from "./helpers/database";

const password = "password123";
const key = () => Buffer.alloc(32, 7);
async function fixture(t: Parameters<typeof testDatabase>[0]) {
  const { db } = await testDatabase(t);
  let now = new Date("2026-10-31T00:00:00Z");
  const clock = () => now;
  const auth = new AuthService(db, clock, key);
  const account = new AccountService(db, clock, key);
  await auth.setup("Alice", password);
  const session = await auth.login("alice", password);
  assert.ok(session);
  return {
    db,
    auth,
    account,
    session,
    clock,
    advance: (ms = 30_000) => {
      now = new Date(now.getTime() + ms);
    },
  };
}
function otp(secret: string, now: Date) {
  return new TOTP({ secret }).generate({ timestamp: now.getTime() });
}

test("password changes require the current password and revoke all old sessions", async (t) => {
  const { auth, account, session } = await fixture(t);
  const other = await auth.login("alice", password);
  assert.ok(other);
  await assert.rejects(
    account.changePassword(session.token, "wrong", "new-password"),
  );
  assert.ok(await auth.getSessionUser(session.token));
  await account.changePassword(session.token, password, "new-password");
  assert.equal(await auth.getSessionUser(session.token), null);
  assert.equal(await auth.getSessionUser(other.token), null);
  assert.ok(await auth.login("alice", "new-password"));
});

test("session management only lists and revokes the current user's sessions", async (t) => {
  const { db, account, auth, session } = await fixture(t);
  const second = await auth.login("alice", password);
  assert.ok(second);
  await db.user.create({
    data: {
      username: "Bob",
      usernameKey: "bob",
      passwordHash: "unused",
      sessions: {
        create: {
          tokenHash: "foreign",
          credentialVersion: 0,
          expiresAt: new Date("2030-01-01"),
        },
      },
    },
  });
  const sessions = await account.listSessions(session.token);
  assert.equal(sessions.length, 2);
  assert.equal(sessions.filter((s) => s.current).length, 1);
  await assert.rejects(account.revokeSession(session.token, "foreign"));
  const target = sessions.find((item) => !item.current)!;
  await account.revokeOtherSessions(session.token);
  assert.ok(await auth.getSessionUser(session.token));
  assert.equal(await auth.getSessionUser(second.token), null);
  await account.revokeSession(session.token, target.id);
  await account.revokeSession(session.token, target.id);
  assert.ok(await db.session.findUnique({ where: { tokenHash: "foreign" } }));
  await auth.logout(session.token);
  await assert.rejects(
    account.revokeSession(session.token, target.id),
    AccountSessionError,
  );
});

test("account settings are a single authenticated snapshot and disappear after session expiry or revocation", async (t) => {
  const { db, account, auth, session } = await fixture(t);
  const second = await auth.login("alice", password);
  assert.ok(second);
  let time = session.expiresAt.getTime() - 1;
  const atExpiry = new AccountService(db, () => new Date(time++), key);
  const settings = await atExpiry.settings(session.token);
  assert.ok(settings);
  assert.equal(settings.username, "Alice");
  assert.equal(settings.twoFactorEnabled, false);
  assert.equal(settings.recoveryRemaining, 0);
  assert.equal(settings.sessions.length, 2);
  assert.equal(settings.sessions.filter((row) => row.current).length, 1);
  await auth.logout(session.token);
  assert.equal(await account.settings(session.token), null);
  assert.equal(await atExpiry.settings(second.token), null);
  assert.equal(await account.settings(undefined), null);
});

test("abandoned enrollment disappears when its session ends", async (t) => {
  const { db, auth, account, session } = await fixture(t);
  await account.beginEnrollment(session.token, password);
  const second = await auth.login("alice", password);
  assert.ok(second);
  await account.beginEnrollment(second.token, password);
  await auth.logout(session.token);
  assert.equal(await db.twoFactorEnrollment.count(), 1);
  await auth.logout(second.token);
  assert.equal(await db.twoFactorEnrollment.count(), 0);
});

test("account settings order historical sessions by creation instant and break ties by session ID", async (t) => {
  const { db, account, session } = await fixture(t);
  const currentId = hashSessionToken(session.token);
  await db.session.update({
    where: { tokenHash: currentId },
    data: { createdAt: new Date("2026-10-30T01:00:00Z") },
  });
  const newer = new Date("2026-10-30T23:00:00Z");
  const firstAtSameInstant = "a".repeat(64);
  const secondAtSameInstant = "b".repeat(64);
  for (const [id, storedCreation] of [
    [secondAtSameInstant, "2026-10-30 23:00:00"],
    [firstAtSameInstant, newer.getTime()],
  ] as const) {
    await db.$executeRaw`INSERT INTO "Session" ("tokenHash", "userId", "credentialVersion", "expiresAt", "createdAt")
      VALUES (${id}, ${session.user.id}, 0, ${session.expiresAt}, ${storedCreation})`;
  }
  const settings = await account.settings(session.token);
  assert.ok(settings);
  assert.deepEqual(settings.sessions.map((s) => s.id), [
    firstAtSameInstant, secondAtSameInstant, currentId,
  ]);
  assert.deepEqual(settings.sessions.map((s) => s.createdAt), [
    newer.toISOString(), newer.toISOString(), "2026-10-30T01:00:00.000Z",
  ]);
});

test("beginning enrollment prunes expired configurations from still-active sessions", async (t) => {
  const { db, auth, account, session, advance } = await fixture(t);
  const second = await auth.login("alice", password);
  assert.ok(second);
  await account.beginEnrollment(session.token, password);
  advance(10 * 60_000);
  await account.beginEnrollment(second.token, password);
  assert.equal(await db.twoFactorEnrollment.count(), 1);
  assert.ok(await auth.getSessionUser(session.token));
});

test("successful password login cleans expired enrollment while invalid credentials leave it alone", async (t) => {
  const { db, auth, account, session, advance } = await fixture(t);
  await account.beginEnrollment(session.token, password);
  advance(10 * 60_000);
  assert.equal(await auth.startLogin("alice", "wrong-password"), null);
  assert.equal(await db.twoFactorEnrollment.count(), 1);
  assert.ok((await auth.startLogin("alice", password))?.session);
  assert.equal(await db.twoFactorEnrollment.count(), 0);
  assert.ok(await auth.getSessionUser(session.token));
});

test("upgrading an already migrated account preserves expiry and access for sessions without an enrollment", async (t) => {
  const expiresAt = new Date("2030-01-02T12:00:00.123Z");
  const now = new Date(expiresAt.getTime() - 1);
  const tokens: string[] = [];
  const { db } = await testDatabase(t, async (legacy, migration) => {
    if (migration !== "20261121010000_session_bound_enrollment") return;
    const auth = new AuthService(legacy, () => now, key);
    const user = await auth.setup("Alice", password);
    for (const deadline of [
      "2030-01-02 12:00:00.123",
      expiresAt.getTime(),
      "2030-01-02T20:00:00.123987+08:00",
    ]) {
      const session = newSession(now);
      tokens.push(session.token);
      await legacy.$executeRaw`INSERT INTO "Session" ("tokenHash", "userId", "credentialVersion", "expiresAt")
        VALUES (${session.tokenHash}, ${user.id}, 0, ${deadline})`;
    }
  });
  const account = new AccountService(db, () => now, key);
  for (const token of tokens) {
    const settings = await account.settings(token);
    assert.ok(settings);
    assert.equal(settings.sessions.length, tokens.length);
    assert.equal(settings.sessions.find((session) => session.current)?.expiresAt, expiresAt.toISOString());
    await account.beginEnrollment(token, password);
    assert.equal(await new AccountService(db, () => expiresAt, key).settings(token), null);
  }
});

for (const timestampFormat of ["SQLite UTC text", "Unix milliseconds"] as const) {
  test(`a still-valid legacy enrollment stored as ${timestampFormat} can be confirmed after migration`, async (t) => {
    const now = new Date();
    now.setUTCDate(now.getUTCDate() + 1);
    now.setUTCHours(12, 0, 0, 0);
    const expiresAt = new Date(now.getTime() + 60_000);
    const storedExpiry = timestampFormat === "SQLite UTC text"
      ? expiresAt.toISOString().replace("T", " ").replace("Z", "")
      : expiresAt.getTime();
    const enrollment = newTotp("Alice");
    let originalToken = "";
    let otherToken = "";
    const { db } = await testDatabase(t, async (legacy, migration) => {
      if (migration !== "20261121000000_mailbox_address_normalization") return;
      const auth = new AuthService(legacy, () => now, key);
      const user = await auth.setup("Alice", password);
      const original = await auth.login("alice", password);
      const other = await auth.login("alice", password);
      assert.ok(original && other);
      originalToken = original.token;
      otherToken = other.token;
      await legacy.$executeRaw`UPDATE "Session" SET "expiresAt" = ${storedExpiry}
        WHERE "tokenHash" = ${hashSessionToken(originalToken)}`;
      await legacy.$executeRaw`
        INSERT INTO "TwoFactorEnrollment" ("sessionHash", "userId", "secret", "expiresAt")
        VALUES (${hashSessionToken(originalToken)}, ${user.id},
                ${encryptSecret(enrollment.secret, key(), user.id)}, ${storedExpiry})`;
    });
    const account = new AccountService(db, () => now, key);
    const settings = await account.settings(originalToken);
    assert.ok(settings?.sessions.some((session) => session.current));
    await account.beginEnrollment(otherToken, password);
    const { codes } = await account.confirmEnrollment(originalToken, otp(enrollment.secret, now));
    assert.equal(codes.length, 10);
    assert.equal((await account.status(originalToken)).twoFactorEnabled, true);
  });
}

test("TOTP enrollment is session-bound, encrypted, verified before enabling and expires", async (t) => {
  const { db, auth, account, session, clock, advance } = await fixture(t);
  await assert.rejects(account.beginEnrollment(session.token, "wrong"));
  const enrollment = await account.beginEnrollment(session.token, password);
  const stored = await db.twoFactorEnrollment.findFirstOrThrow();
  assert.ok(!stored.secret.includes(enrollment.secret));
  assert.equal((await db.user.findFirstOrThrow()).twoFactorSecret, null);
  const second = await auth.login("alice", password);
  assert.ok(second);
  await assert.rejects(
    account.confirmEnrollment(second.token, otp(enrollment.secret, clock())),
  );
  await assert.rejects(account.confirmEnrollment(session.token, "bad"));
  advance(11 * 60_000);
  await assert.rejects(
    account.confirmEnrollment(session.token, otp(enrollment.secret, clock())),
  );
  assert.equal(await db.twoFactorEnrollment.count(), 0);
  const next = await account.beginEnrollment(session.token, password);
  const { codes } = await account.confirmEnrollment(
    session.token,
    otp(next.secret, clock()),
  );
  assert.equal(codes.length, 10);
  assert.equal(await db.recoveryCode.count(), 10);
  assert.equal(await auth.getSessionUser(second.token), null);
  assert.ok(await auth.getSessionUser(session.token));
  assert.ok(
    !(await db.user.findFirstOrThrow()).twoFactorSecret?.includes(next.secret),
  );
});

test("partial login cannot access mail, TOTP is single-use and challenges expire", async (t) => {
  const { auth, account, session, clock, advance } = await fixture(t);
  const enrollment = await account.beginEnrollment(session.token, password);
  await account.confirmEnrollment(
    session.token,
    otp(enrollment.secret, clock()),
  );
  assert.equal(await auth.login("alice", password), null);
  const start = await auth.startLogin("alice", password);
  assert.ok(start?.challenge);
  assert.equal(await auth.getSessionUser(start.challenge.token), null);
  assert.equal(
    await auth.completeLogin(
      start.challenge.token,
      otp(enrollment.secret, clock()),
      false,
    ),
    null,
  );
  advance();
  const completed = await auth.completeLogin(
    start.challenge.token,
    otp(enrollment.secret, clock()),
    false,
  );
  assert.ok(completed);
  assert.ok(await auth.getSessionUser(completed.token));
  assert.equal(
    await auth.completeLogin(
      start.challenge.token,
      otp(enrollment.secret, clock()),
      false,
    ),
    null,
  );
  const expired = await auth.startLogin("alice", password);
  assert.ok(expired?.challenge);
  advance(6 * 60_000);
  assert.equal(
    await auth.completeLogin(
      expired.challenge.token,
      otp(enrollment.secret, clock()),
      false,
    ),
    null,
  );
});

for (const factor of ["TOTP", "recovery code"] as const) {
  test(`successful ${factor} login removes expired sessions and preserves active sessions`, async (t) => {
    const { db, auth, account, session, clock, advance } = await fixture(t);
    const enrollment = await account.beginEnrollment(session.token, password);
    const { codes } = await account.confirmEnrollment(
      session.token,
      otp(enrollment.secret, clock()),
    );
    const other = await db.user.create({
      data: {
        username: "Bob",
        usernameKey: "bob",
        passwordHash: "unused",
      },
    });
    await db.session.createMany({
      data: [
        {
          tokenHash: "expired-local",
          userId: session.user.id,
          credentialVersion: 1,
          expiresAt: clock(),
        },
        {
          tokenHash: "expired-other",
          userId: other.id,
          credentialVersion: 0,
          expiresAt: clock(),
        },
        {
          tokenHash: "active-other",
          userId: other.id,
          credentialVersion: 0,
          expiresAt: new Date(clock().getTime() + 86_400_000),
        },
      ],
    });
    await db.twoFactorEnrollment.create({
      data: { sessionHash: "active-other", secret: "expired-fixture", expiresAt: clock() },
    });
    advance();
    const start = await auth.startLogin("alice", password);
    assert.ok(start?.challenge);
    const recovery = factor === "recovery code";
    assert.equal(
      await auth.completeLogin(start.challenge.token, "invalid", recovery),
      null,
    );
    assert.equal(await db.session.count(), 4);
    assert.equal(await db.twoFactorEnrollment.count(), 1);

    const completed = await auth.completeLogin(
      start.challenge.token,
      recovery ? codes[0] : otp(enrollment.secret, clock()),
      recovery,
    );
    assert.ok(completed);
    assert.deepEqual(completed.user, session.user);
    assert.deepEqual(await auth.getSessionUser(session.token), session.user);
    assert.deepEqual(await auth.getSessionUser(completed.token), session.user);
    assert.equal(
      await db.session.count({ where: { expiresAt: { lte: clock() } } }),
      0,
    );
    assert.equal(await db.session.count(), 3);
    assert.equal(await db.twoFactorEnrollment.count(), 0);
    assert.equal(
      (
        await db.session.findUniqueOrThrow({
          where: { tokenHash: "active-other" },
        })
      ).userId,
      other.id,
    );
  });
}

test("recovery codes are hashed and can only be used once", async (t) => {
  const { db, auth, account, session, clock } = await fixture(t);
  const enrollment = await account.beginEnrollment(session.token, password);
  const { codes } = await account.confirmEnrollment(
    session.token,
    otp(enrollment.secret, clock()),
  );
  assert.ok(
    !(await db.recoveryCode.findMany()).some((c) => codes.includes(c.codeHash)),
  );
  const first = await auth.startLogin("alice", password);
  assert.ok(first?.challenge);
  assert.ok(await auth.completeLogin(first.challenge.token, codes[0], true));
  const second = await auth.startLogin("alice", password);
  assert.ok(second?.challenge);
  assert.equal(
    await auth.completeLogin(second.challenge.token, codes[0], true),
    null,
  );
  assert.ok(await auth.completeLogin(second.challenge.token, codes[1], true));
});

test("login challenges stop after five attempts and password reset invalidates challenges", async (t) => {
  const { auth, account, session, clock, advance } = await fixture(t);
  const enrollment = await account.beginEnrollment(session.token, password);
  const { codes } = await account.confirmEnrollment(
    session.token,
    otp(enrollment.secret, clock()),
  );
  const first = await auth.startLogin("alice", password);
  assert.ok(first?.challenge);
  for (let i = 0; i < 5; i++)
    assert.equal(
      await auth.completeLogin(first.challenge.token, "invalid", false),
      null,
    );
  assert.equal(
    await auth.completeLogin(first.challenge.token, codes[0], true),
    null,
  );
  const second = await auth.startLogin("alice", password);
  assert.ok(second?.challenge);
  await auth.resetPassword("alice", "replacement-password");
  advance();
  assert.equal(
    await auth.completeLogin(
      second.challenge.token,
      otp(enrollment.secret, clock()),
      false,
    ),
    null,
  );
});

test("disabling 2FA requires both factors and revokes other sessions and recovery codes", async (t) => {
  const { db, account, auth, session, clock, advance } = await fixture(t);
  const enrollment = await account.beginEnrollment(session.token, password);
  const { codes } = await account.confirmEnrollment(
    session.token,
    otp(enrollment.secret, clock()),
  );
  await assert.rejects(
    account.disableTwoFactor(session.token, "wrong", codes[0], true),
  );
  await assert.rejects(
    account.disableTwoFactor(session.token, password, "invalid", false),
  );
  advance();
  await account.disableTwoFactor(
    session.token,
    password,
    otp(enrollment.secret, clock()),
    false,
  );
  assert.equal(await db.recoveryCode.count(), 0);
  assert.equal((await db.user.findFirstOrThrow()).twoFactorSecret, null);
  assert.ok(await auth.login("alice", password));
});

test("regenerating recovery codes invalidates the old set", async (t) => {
  const { db, auth, account, session, clock } = await fixture(t);
  const enrollment = await account.beginEnrollment(session.token, password);
  const { codes: old } = await account.confirmEnrollment(
    session.token,
    otp(enrollment.secret, clock()),
  );
  const { codes } = await account.regenerateRecoveryCodes(
    session.token,
    password,
    old[0],
    true,
  );
  assert.equal(codes.length, 10);
  const challenge = await auth.startLogin("alice", password);
  assert.ok(challenge?.challenge);
  assert.equal(
    await auth.completeLogin(challenge.challenge.token, old[1], true),
    null,
  );
  assert.ok(
    await auth.completeLogin(challenge.challenge.token, codes[0], true),
  );
  assert.equal(await db.recoveryCode.count(), 9);
});

for (const operation of [
  "changePassword",
  "regenerateRecoveryCodes",
] as const) {
  test(`${operation} cannot commit after the calling session is revoked`, async (t) => {
    const { db, auth, account, session, clock } = await fixture(t);
    const enrollment = await account.beginEnrollment(session.token, password);
    const { codes } = await account.confirmEnrollment(
      session.token,
      otp(enrollment.secret, clock()),
    );
    const original = await db.user.findFirstOrThrow();
    let revoked = false;
    const racingDb = db.$extends({
      query: {
        session: {
          async findUnique({ args, query }) {
            const snapshot = await query(args);
            if (!revoked) {
              revoked = true;
              await auth.logout(session.token);
            }
            return snapshot;
          },
        },
      },
    });
    const racingAccount = new AccountService(racingDb as typeof db, clock, key);
    const action =
      operation === "changePassword"
        ? racingAccount.changePassword(
            session.token,
            password,
            "replacement-password",
          )
        : racingAccount.regenerateRecoveryCodes(
            session.token,
            password,
            codes[0],
            true,
          );
    await assert.rejects(action, AccountSessionError);
    const unchanged = await db.user.findFirstOrThrow();
    assert.equal(unchanged.passwordHash, original.passwordHash);
    assert.equal(unchanged.credentialVersion, original.credentialVersion);
    assert.equal(await db.recoveryCode.count(), 10);
  });
}
