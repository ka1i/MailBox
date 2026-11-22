import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabase } from "./helpers/database";

async function fixture(t: Parameters<typeof testDatabase>[0]) {
  const { db } = await testDatabase(t);
  const user = await db.user.create({ data: { username: "Alice", usernameKey: "alice", passwordHash: "unused" } });
  const mailbox = await db.mailbox.create({ data: { userId: user.id, address: "alice@example.com", folders: { create: { kind: "inbox" } } }, include: { folders: true } });
  assert.ok(db.imapConnection, "the generated client must expose persisted IMAP connections");
  const connection = await db.imapConnection.create({ data: { mailboxId: mailbox.id, host: "imap.example.com", login: "Alice", encryptedCredential: "test-ciphertext" } });
  return { db, user, mailbox, connection };
}

test("each mailbox can retain only one IMAP connection, even while disconnected", async (t) => {
  const { db, mailbox, connection } = await fixture(t);
  await db.imapConnection.update({ where: { id: connection.id }, data: { encryptedCredential: null } });
  await assert.rejects(db.imapConnection.create({ data: { mailboxId: mailbox.id, host: "other.example.com", login: "Other" } }), { code: "P2002" });
  assert.equal((await db.imapConnection.findUniqueOrThrow({ where: { id: connection.id } })).encryptedCredential, null);
});

test("remote identities reject duplicates but preserve equal UIDs in separate generations", async (t) => {
  const { db, connection } = await fixture(t);
  const identity = { connectionId: connection.id, folderPath: "INBOX", uidValidity: "1", uid: BigInt(7), skipReason: "too_large" };
  await db.imapImport.create({ data: identity });
  await assert.rejects(db.imapImport.create({ data: identity }), { code: "P2002" });
  await db.imapImport.create({ data: { ...identity, uidValidity: "2" } });
  assert.equal(await db.imapImport.count(), 2);
});

test("imports require exactly one local message or a recognized skip reason", async (t) => {
  const { db, mailbox, connection } = await fixture(t);
  const message = await db.message.create({ data: { mailboxId: mailbox.id, folderId: mailbox.folders[0].id, senderName: "", senderEmail: "a@example.com", recipientName: "", recipientEmail: mailbox.address, subject: "IMAP", preview: "", body: [], receivedAt: new Date() } });
  const identity = { connectionId: connection.id, folderPath: "INBOX", uidValidity: "1", uid: BigInt(1) };
  await assert.rejects(db.imapImport.create({ data: identity }));
  await assert.rejects(db.imapImport.create({ data: { ...identity, messageId: message.id, skipReason: "too_large" } }));
  await assert.rejects(db.imapImport.create({ data: { ...identity, skipReason: "unknown" } }));
  await db.imapImport.create({ data: { ...identity, messageId: message.id } });
  for (const [index, skipReason] of ["too_large", "invalid_mime", "vanished"].entries()) {
    await db.imapImport.create({ data: { ...identity, uid: BigInt(index + 2), skipReason } });
  }
  assert.equal(await db.imapImport.count(), 4);
});

test("connection leases require both token and expiration", async (t) => {
  const { db, connection } = await fixture(t);
  await assert.rejects(db.imapConnection.update({ where: { id: connection.id }, data: { leaseToken: "token" } }));
  await assert.rejects(db.imapConnection.update({ where: { id: connection.id }, data: { leaseExpiresAt: new Date() } }));
  await db.imapConnection.update({ where: { id: connection.id }, data: { leaseToken: "token", leaseExpiresAt: new Date() } });
  await db.imapConnection.update({ where: { id: connection.id }, data: { leaseToken: null, leaseExpiresAt: null } });
});

test("INBOX state is unique per connection and round trips full unsigned 32-bit UIDs", async (t) => {
  const { db, connection } = await fixture(t);
  const data = { connectionId: connection.id, folderPath: "INBOX", uidValidity: "4294967295", lastUid: BigInt(4294967295), pendingUidValidity: "2" };
  await db.imapFolderState.create({ data });
  await assert.rejects(db.imapFolderState.create({ data }), { code: "P2002" });
  const state = await db.imapFolderState.findFirstOrThrow();
  assert.equal(state.lastUid, BigInt(4294967295));
  assert.equal(state.uidValidity, "4294967295");
  await db.imapImport.create({ data: { connectionId: connection.id, folderPath: "INBOX", uidValidity: "4294967295", uid: BigInt(4294967295), skipReason: "vanished" } });
  assert.equal((await db.imapImport.findFirstOrThrow()).uid, BigInt(4294967295));
});

test("database rejects invalid remote UID ranges, generations and folders", async (t) => {
  const { db, connection } = await fixture(t);
  const identity = { connectionId: connection.id, folderPath: "INBOX", uidValidity: "1", uid: BigInt(1), skipReason: "vanished" };
  for (const uid of [BigInt(-1), BigInt(0), BigInt(4294967296)]) {
    await assert.rejects(db.imapImport.create({ data: { ...identity, uid } }));
  }
  for (const uidValidity of ["", "0", "01", "+1", "1.0", "1e2", " 1", "1 ", "4294967296", "abc"]) {
    await assert.rejects(db.imapImport.create({ data: { ...identity, uidValidity } }));
    await assert.rejects(db.imapFolderState.create({ data: { connectionId: connection.id, uidValidity } }));
    await assert.rejects(db.imapFolderState.create({ data: { connectionId: connection.id, pendingUidValidity: uidValidity } }));
  }
  await assert.rejects(db.imapImport.create({ data: { ...identity, folderPath: "Sent" } }));
  await assert.rejects(db.imapFolderState.create({ data: { connectionId: connection.id, folderPath: "Sent" } }));
  for (const lastUid of [BigInt(-1), BigInt(4294967296)]) {
    await assert.rejects(db.imapFolderState.create({ data: { connectionId: connection.id, lastUid } }));
  }
  await db.imapFolderState.create({ data: { connectionId: connection.id } });
  assert.equal((await db.imapFolderState.findFirstOrThrow()).lastUid, BigInt(0));
});

test("deleting a mailbox cascades through its remote state and import history", async (t) => {
  const { db, mailbox, connection } = await fixture(t);
  await db.imapFolderState.create({ data: { connectionId: connection.id } });
  await db.imapImport.create({ data: { connectionId: connection.id, folderPath: "INBOX", uidValidity: "1", uid: BigInt(1), skipReason: "vanished" } });
  await db.mailbox.delete({ where: { id: mailbox.id } });
  assert.equal(await db.imapConnection.count(), 0);
  assert.equal(await db.imapFolderState.count(), 0);
  assert.equal(await db.imapImport.count(), 0);
  assert.deepEqual(await db.$queryRawUnsafe("PRAGMA foreign_key_check"), []);
});
