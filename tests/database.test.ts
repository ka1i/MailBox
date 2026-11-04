import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabase } from "./helpers/database";

test("enrollment upgrade preserves only unexpired configurations belonging to a valid matching session", async (t) => {
  const future = new Date(Date.now() + 86_400_000);
  const past = new Date(0);
  const { db } = await testDatabase(t, async (legacy, migration) => {
    if (migration !== "20261121000000_mailbox_address_normalization") return;
    for (const id of ["alice", "bob"]) {
      await legacy.user.create({
        data: { id, username: id, usernameKey: id, passwordHash: "unused" },
      });
    }
    for (const [tokenHash, expiresAt, credentialVersion] of [
      ["valid", future, 0],
      ["wrong-owner", future, 0],
      ["expired-code", future, 0],
      ["expired-session", past, 0],
      ["stale-version", future, 1],
    ] as const) {
      await legacy.session.create({
        data: { tokenHash, userId: "alice", expiresAt, credentialVersion },
      });
    }
    for (const [sessionHash, userId, expiresAt] of [
      ["valid", "alice", future],
      ["wrong-owner", "bob", future],
      ["orphan", "alice", future],
      ["expired-code", "alice", past],
      ["expired-session", "alice", future],
      ["stale-version", "alice", future],
    ] as const) {
      await legacy.$executeRaw`
        INSERT INTO "TwoFactorEnrollment" ("sessionHash", "userId", "secret", "expiresAt")
        VALUES (${sessionHash}, ${userId}, 'encrypted-legacy-value', ${expiresAt.toISOString()})`;
    }
  });
  const rows = await db.twoFactorEnrollment.findMany({
    select: { sessionHash: true, secret: true, expiresAt: true },
  });
  assert.deepEqual(rows, [
    { sessionHash: "valid", secret: "encrypted-legacy-value", expiresAt: future },
  ]);
  assert.equal(await db.session.count(), 5);
  await db.session.delete({ where: { tokenHash: "valid" } });
  assert.equal(await db.twoFactorEnrollment.count(), 0);
  assert.deepEqual(await db.$queryRawUnsafe("PRAGMA foreign_key_check"), []);
});

test("mailbox addresses are unique within a user and can be shared by different users", async (t) => {
  const { db } = await testDatabase(t);
  const alice = await db.user.create({
    data: { username: "Alice", usernameKey: "alice", passwordHash: "unused" },
  });
  const bob = await db.user.create({
    data: { username: "Bob", usernameKey: "bob", passwordHash: "unused" },
  });
  await db.mailbox.createMany({
    data: [
      { userId: alice.id, address: "shared@example.com" },
      { userId: alice.id, address: "other@example.com" },
      { userId: bob.id, address: "shared@example.com" },
    ],
  });

  await assert.rejects(
    db.mailbox.create({
      data: { userId: alice.id, address: "shared@example.com" },
    }),
    { code: "P2002" },
  );
  assert.equal(await db.mailbox.count({ where: { userId: alice.id } }), 2);
  assert.equal(await db.mailbox.count({ where: { userId: bob.id } }), 1);
});

test("deleting a user removes only their sessions and mailboxes", async (t) => {
  const { db } = await testDatabase(t);
  for (const username of ["alice", "bob"]) {
    await db.user.create({
      data: {
        id: username,
        username,
        usernameKey: username,
        passwordHash: "unused",
        mailboxes: { create: { address: `${username}@example.com` } },
        sessions: {
          create: {
            tokenHash: `${username}-token-hash`,
            credentialVersion: 0,
            expiresAt: new Date("2030-01-01T00:00:00Z"),
          },
        },
      },
    });
  }

  await db.user.delete({ where: { id: "alice" } });
  assert.deepEqual(
    (await db.mailbox.findMany()).map((mailbox) => mailbox.userId),
    ["bob"],
  );
  assert.deepEqual(
    (await db.session.findMany()).map((session) => session.userId),
    ["bob"],
  );
  assert.equal(await db.user.count(), 1);
});

test("the mail workflow migration preserves existing users, sessions and mailbox records", async (t) => {
  const { mkdtemp, readFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createDatabaseClient } = await import("../src/lib/db");
  const directory = await mkdtemp(join(tmpdir(), "mailbox-migration-"));
  const db = createDatabaseClient(`file:${join(directory, "mail.db")}`);
  t.after(async () => {
    await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  async function migrate(name: string) {
    const sql = await readFile(
      `prisma/migrations/${name}/migration.sql`,
      "utf8",
    );
    for (const statement of sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean))
      await db.$executeRawUnsafe(statement);
  }
  await migrate("20261030000000_local_auth");
  await db.$executeRaw`INSERT INTO "User" ("id", "username", "usernameKey", "passwordHash", "updatedAt") VALUES ('existing', 'Existing', 'existing', 'hash', CURRENT_TIMESTAMP)`;
  await db.$executeRaw`INSERT INTO "Session" ("tokenHash", "userId", "credentialVersion", "expiresAt") VALUES ('session-hash', 'existing', 0, '2030-01-01')`;
  await db.$executeRaw`INSERT INTO "Mailbox" ("id", "userId", "address", "updatedAt") VALUES ('mailbox', 'existing', 'existing@example.com', CURRENT_TIMESTAMP)`;
  await migrate("20261031000000_local_mail_workflow");
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: "existing" } }))
      .passwordHash,
    "hash",
  );
  assert.equal(await db.session.count(), 1);
  assert.equal(await db.mailbox.count(), 1);
  assert.equal(await db.folder.count({ where: { mailboxId: "mailbox" } }), 6);
  assert.equal(await db.message.count(), 0);
});
