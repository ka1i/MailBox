import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabase } from "./helpers/database";
import { ImapConnectionService } from "../src/lib/imap/connection-service";
import { decryptImapCredential } from "../src/lib/imap/credentials";
import { ImapTransportError } from "../src/lib/imap/transport";
import type { ImapTransport } from "../src/lib/imap/types";

const key = () => Buffer.alloc(32, 8);
const hosts = () => new Set(["imap.example.com"]);
const input = { address: " Élodie@EXAMPLE.COM ", name: " Work ", host: "IMAP.example.com.", login: " Remote Login ", password: " exact secret bytes 🔐 " };
const transport: ImapTransport = { async open() { return { uidValidity: "1", snapshotUpperUid: 0, async scanPage(c) { return { uids: [], scannedThrough: c, exhausted: true }; }, async read() { return { rejected: "vanished" }; }, async close() {} }; } };
async function fixture(t: Parameters<typeof testDatabase>[0]) {
  const { db } = await testDatabase(t);
  const user = await db.user.create({ data: { username: "Alice", usernameKey: "alice", passwordHash: "unused" } });
  return { db, user, service: new ImapConnectionService(db, transport, key, hosts) };
}

test("add verifies before committing a complete account with exact credential AAD and six folders", async (t) => {
  const { db, user } = await fixture(t);
  let closed = false;
  const service = new ImapConnectionService(db, { async open(value, signal) {
    assert.equal(await db.mailbox.count(), 0);
    assert.deepEqual(value, { host: "imap.example.com", login: input.login, password: input.password });
    const session = await transport.open(value, signal);
    return { ...session, async close() { closed = true; } };
  } }, () => { assert.equal(closed, true); return key(); }, hosts);
  const added = await service.addMailbox(user.id, input);
  const row = await db.mailbox.findUniqueOrThrow({ where: { id: added.mailboxId }, include: { folders: true, imapConnection: true } });
  assert.equal(row.address, "élodie@example.com"); assert.equal(row.name, "Work");
  assert.deepEqual(row.folders.map((f) => f.kind).sort(), ["archive", "drafts", "inbox", "sent", "spam", "trash"]);
  assert.equal(added.lastSuccessAt, null); assert.equal(added.connected, true);
  assert.equal(decryptImapCredential(row.imapConnection!.encryptedCredential!, key(), { userId: user.id, connectionId: added.id }), input.password);
  assert.throws(() => decryptImapCredential(row.imapConnection!.encryptedCredential!, key(), { userId: "foreign", connectionId: added.id }));
  assert.equal(await db.imapFolderState.count(), 0);
});

for (const code of ["authentication", "tls", "timeout"] as const) test(`add ${code} failure leaves no records`, async (t) => {
  const { db, user } = await fixture(t);
  const service = new ImapConnectionService(db, { async open() { throw new ImapTransportError(code); } }, key, hosts);
  await assert.rejects(service.addMailbox(user.id, input), { code });
  assert.equal(await db.mailbox.count(), 0); assert.equal(await db.folder.count(), 0); assert.equal(await db.imapConnection.count(), 0);
});

test("add key failure leaves no records", async (t) => {
  const { db, user } = await fixture(t);
  const service = new ImapConnectionService(db, transport, () => { throw Error("private key detail"); }, hosts);
  await assert.rejects(service.addMailbox(user.id, input), { code: "credential_unavailable" });
  assert.equal(await db.mailbox.count(), 0); assert.equal(await db.folder.count(), 0); assert.equal(await db.imapConnection.count(), 0);
});

test("add checks legacy Unicode duplicates and invalid input before network without normalizing writes", async (t) => {
  const { db, user } = await fixture(t);
  const legacy = await db.mailbox.create({ data: { userId: user.id, address: " ÉLODIE@EXAMPLE.COM " } });
  const service = new ImapConnectionService(db, { async open() { assert.fail("must not connect"); } }, key, hosts);
  await assert.rejects(service.addMailbox(user.id, input), { code: "duplicate_mailbox" });
  await assert.rejects(service.addMailbox(user.id, { ...input, address: "new@example.com", host: "denied.example.com" }), { code: "invalid_configuration" });
  await assert.rejects(service.addMailbox(user.id, { ...input, address: "bad-address" }));
  assert.deepEqual(await db.mailbox.findUniqueOrThrow({ where: { id: legacy.id } }), legacy);
});

test("add insertion failure rolls back folders, connection and legacy normalization", async (t) => {
  const { db, user, service } = await fixture(t);
  const legacy = await db.mailbox.create({ data: { userId: user.id, address: " LEGACY@example.com " } });
  await db.$executeRawUnsafe(`CREATE TRIGGER fail_connection BEFORE INSERT ON ImapConnection BEGIN SELECT RAISE(ABORT, 'injected failure'); END`);
  await assert.rejects(service.addMailbox(user.id, input), { code: "database" });
  assert.deepEqual(await db.mailbox.findUniqueOrThrow({ where: { id: legacy.id } }), legacy);
  assert.equal(await db.mailbox.count(), 1); assert.equal(await db.folder.count(), 0); assert.equal(await db.imapConnection.count(), 0);
});

test("concurrent add rejects the loser and preserves winner credentials", async (t) => {
  const { db, user, service } = await fixture(t);
  let release!: () => void, entered!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const delayed = new ImapConnectionService(db, { async open(value, signal) { entered(); await waiting; return transport.open(value, signal); } }, key, hosts);
  const stale = delayed.addMailbox(user.id, { ...input, password: "loser" }); await started;
  const winner = await service.addMailbox(user.id, input); release();
  await assert.rejects(stale, { code: "duplicate_mailbox" });
  assert.equal(await db.mailbox.count(), 1); assert.equal(await db.folder.count(), 6); assert.equal(await db.imapConnection.count(), 1);
  const row = await db.imapConnection.findFirstOrThrow(); assert.equal(row.id, winner.id);
  assert.equal(decryptImapCredential(row.encryptedCredential!, key(), { userId: user.id, connectionId: winner.id }), input.password);
});

test("add permits same address for different owners", async (t) => {
  const { db, user, service } = await fixture(t);
  const other = await db.user.create({ data: { username: "Bob", usernameKey: "bob", passwordHash: "unused" } });
  await service.addMailbox(user.id, input); await service.addMailbox(other.id, input);
  assert.equal(await db.mailbox.count(), 2); assert.equal(await db.folder.count(), 12);
});

test("owner removed during verification leaves no account", async (t) => {
  const { db, user } = await fixture(t);
  const service = new ImapConnectionService(db, { async open(value, signal) { await db.user.delete({ where: { id: user.id } }); return transport.open(value, signal); } }, key, hosts);
  await assert.rejects(service.addMailbox(user.id, input), { code: "not_found" });
  assert.equal(await db.mailbox.count(), 0); assert.equal(await db.folder.count(), 0); assert.equal(await db.imapConnection.count(), 0);
});
