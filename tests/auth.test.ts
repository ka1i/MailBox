import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabaseClient } from "../src/lib/db";
import { AuthService, InvalidCredentialsError, SetupClosedError } from "../src/lib/auth/service";
import { testDatabase } from "./helpers/database";

const password = "correct horse battery staple";
const replacement = "a different long passphrase";

test("invalid setup credentials never initialize the application", async (t) => {
  const { db } = await testDatabase(t);
  const service = new AuthService(db);
  await assert.rejects(service.setup("ab", password), InvalidCredentialsError);
  await assert.rejects(service.setup("valid", "short"), InvalidCredentialsError);
  assert.equal(await service.isInitialized(), false);
  assert.equal(await db.user.count(), 0);
});

test("eight-character passwords support setup, login and password reset", async (t) => {
  const { db } = await testDatabase(t);
  const service = new AuthService(db);
  const original = "first123";
  const updated = "reset123";
  await service.setup("testuser", original);
  const session = await service.login("testuser", original);
  assert.ok(session);
  for (const length of [7, 129]) {
    await assert.rejects(service.resetPassword("testuser", "p".repeat(length)), InvalidCredentialsError);
  }
  assert.ok(await service.getSessionUser(session.token));
  await service.resetPassword("testuser", updated);
  assert.equal(await service.getSessionUser(session.token), null);
  assert.equal(await service.login("testuser", original), null);
  assert.ok(await service.login("testuser", updated));
});

test("first setup creates one local user without a session or connected mailbox", async (t) => {
  const { db } = await testDatabase(t);
  const service = new AuthService(db);
  assert.equal(await service.isInitialized(), false);
  const account = await service.setup("  TestUser  ", password);
  assert.equal(await service.isInitialized(), true);
  assert.equal(await db.session.count(), 0);
  assert.equal(account.username, "TestUser");
  const user = await db.user.findUniqueOrThrow({ where: { id: account.id } });
  assert.equal(user.username, "TestUser");
  assert.equal(user.usernameKey, "testuser");
  assert.match(user.passwordHash, /^\$argon2id\$/);
  assert.notEqual(user.passwordHash, password);
  assert.equal(await db.mailbox.count(), 0);
  await assert.rejects(service.setup("another", password), SetupClosedError);
  assert.equal(await db.user.count(), 1);
});

test("two independent SQLite clients cannot both complete first setup", async (t) => {
  const { db, url } = await testDatabase(t);
  const secondDb = createDatabaseClient(url);
  t.after(() => secondDb.$disconnect());
  const results = await Promise.allSettled([
    new AuthService(db).setup("first", password),
    new AuthService(secondDb).setup("second", password),
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const failure = results.find((result) => result.status === "rejected");
  assert.ok(failure?.status === "rejected" && failure.reason instanceof SetupClosedError);
  assert.equal(await db.user.count(), 1);
  assert.equal(await db.appState.count(), 1);
  assert.equal(await db.session.count(), 0);
});

test("login normalizes usernames and rejects bad passwords and unknown users equally", async (t) => {
  const { db } = await testDatabase(t);
  const service = new AuthService(db);
  await service.setup("testuser", password);
  const session = await service.login(" TESTUSER ", password);
  assert.ok(session);
  assert.equal((await service.getSessionUser(session.token))?.username, "testuser");
  const storedSession = await db.session.findFirstOrThrow();
  assert.match(storedSession.tokenHash, /^[a-f0-9]{64}$/);
  assert.notEqual(storedSession.tokenHash, session.token);
  assert.equal(await service.login("testuser", "wrong password"), null);
  assert.equal(await service.login("unknown", password), null);
  assert.equal(await service.getSessionUser("forged-token"), null);
});

test("username case variants log in to the same account without changing its display name", async (t) => {
  const { db } = await testDatabase(t);
  const service = new AuthService(db);
  const account = await service.setup("AAA", password);
  for (const username of ["AAA", "AAa", "Aaa", "aaa"]) {
    const session = await service.login(username, password);
    assert.ok(session);
    assert.deepEqual(session.user, { id: account.id, username: "AAA" });
    assert.deepEqual(await service.getSessionUser(session.token), { id: account.id, username: "AAA" });
  }
});

test("the database rejects case-only duplicate username keys", async (t) => {
  const { db } = await testDatabase(t);
  const service = new AuthService(db);
  const account = await service.setup("AAA", password);
  const user = await db.user.findUniqueOrThrow({ where: { id: account.id } });
  for (const username of ["AAa", "Aaa", "aaa"]) {
    await assert.rejects(db.user.create({
      data: { username, usernameKey: "aaa", passwordHash: user.passwordHash },
    }), { code: "P2002" });
  }
  await db.user.create({ data: { username: "BBB", usernameKey: "bbb", passwordHash: user.passwordHash } });
  assert.equal(await db.user.count(), 2);
});

test("sessions expire after seven days, and logout revokes only the current session", async (t) => {
  const { db } = await testDatabase(t);
  let now = new Date("2026-10-30T00:00:00Z");
  const service = new AuthService(db, () => now);
  await service.setup("testuser", password);
  const first = await service.login("testuser", password);
  const second = await service.login("testuser", password);
  assert.ok(first);
  assert.ok(second);
  assert.equal(first.expiresAt.toISOString(), "2026-11-06T00:00:00.000Z");
  await service.logout(first.token);
  assert.equal(await service.getSessionUser(first.token), null);
  assert.ok(await service.getSessionUser(second.token));
  now = new Date("2026-11-06T00:00:00Z");
  assert.equal(await service.getSessionUser(second.token), null);
});

test("reset changes the password and revokes every session without reopening setup", async (t) => {
  const { db } = await testDatabase(t);
  const service = new AuthService(db);
  await service.setup("TestUser", password);
  const first = await service.login("testuser", password);
  const second = await service.login("testuser", password);
  assert.ok(first);
  assert.ok(second);
  await service.resetPassword(" TESTUSER ", replacement);
  assert.equal(await service.getSessionUser(first.token), null);
  assert.equal(await service.getSessionUser(second.token), null);
  assert.equal(await db.session.count(), 0);
  assert.equal(await service.login("testuser", password), null);
  const session = await service.login("testuser", replacement);
  assert.ok(session);
  assert.equal(session.user.username, "TestUser");
  assert.equal(await service.isInitialized(), true);
  await assert.rejects(service.setup("another", password), SetupClosedError);
});

test("a password reset rejects an old-password session inserted after the reset", async (t) => {
  const { db, url } = await testDatabase(t);
  const resetDb = createDatabaseClient(url);
  t.after(() => resetDb.$disconnect());
  const service = new AuthService(db);
  const resetService = new AuthService(resetDb);
  await service.setup("testuser", password);
  const loginDb = db.$extends({
    query: {
      session: {
        async create({ args, query }) {
          // Commit the reset after password verification, before inserting the old session.
          await resetService.resetPassword("testuser", replacement);
          return query(args);
        },
      },
    },
  });
  assert.equal(await new AuthService(loginDb as typeof db).login("testuser", password), null);
  assert.equal(await service.login("testuser", password), null);
  assert.ok(await service.login("testuser", replacement));
});
