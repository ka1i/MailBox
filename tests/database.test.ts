import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabase } from "./helpers/database";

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
    db.mailbox.create({ data: { userId: alice.id, address: "shared@example.com" } }),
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
  assert.deepEqual((await db.mailbox.findMany()).map((mailbox) => mailbox.userId), ["bob"]);
  assert.deepEqual((await db.session.findMany()).map((session) => session.userId), ["bob"]);
  assert.equal(await db.user.count(), 1);
});
