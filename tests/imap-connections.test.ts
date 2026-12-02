import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabase } from "./helpers/database";
import { ImapConnectionService } from "../src/lib/imap/connection-service";
import { decryptImapCredential } from "../src/lib/imap/credentials";
import { ImapTransportError } from "../src/lib/imap/transport";
import type { ImapTransport } from "../src/lib/imap/types";

const key = () => Buffer.alloc(32, 8);
const hosts = () => new Set(["imap.example.com", "other.example.com"]);
const input = { host: " IMAP.example.com. ", login: " Alice ", password: " secret " };
const transport: ImapTransport = { async open() { return { uidValidity: "1", snapshotUpperUid: 0, async scanPage(c) { return { uids: [], scannedThrough: c, exhausted: true }; }, async read() { return { rejected: "vanished" }; }, async close() {} }; } };
async function fixture(t: Parameters<typeof testDatabase>[0]) {
  const { db } = await testDatabase(t);
  const user = await db.user.create({ data: { username: "Alice", usernameKey: "alice", passwordHash: "unused" } });
  const other = await db.user.create({ data: { username: "Bob", usernameKey: "bob", passwordHash: "unused" } });
  const mailbox = await db.mailbox.create({ data: { userId: user.id, address: "a@example.com", folders: { create: { kind: "inbox" } } } });
  return { db, user, other, mailbox, service: new ImapConnectionService(db, transport, key, hosts) };
}

test("test is ephemeral; save retests, encrypts exact bytes and exposes only safe summary fields", async (t) => {
  const { db, user, mailbox } = await fixture(t);
  let opens = 0;
  const service = new ImapConnectionService(db, { async open(value, signal) { opens++; assert.deepEqual(value, { ...input, host: "imap.example.com" }); return transport.open(value, signal); } }, key, hosts);
  await service.test(user.id, mailbox.id, input);
  assert.equal(await db.imapConnection.count(), 0);
  const saved = await service.save(user.id, mailbox.id, input);
  assert.equal(opens, 2);
  assert.deepEqual(Object.keys(saved).sort(), ["authType", "configVersion", "connected", "host", "id", "lastErrorCode", "lastSuccessAt", "login", "mailboxId", "microsoftAccountType"]);
  assert.equal(saved.lastSuccessAt, null);
  assert.equal(saved.configVersion, 1);
  assert.equal(saved.microsoftAccountType, null);
  const row = await db.imapConnection.findUniqueOrThrow({ where: { id: saved.id } });
  assert.equal(decryptImapCredential(row.encryptedCredential!, key(), { userId: user.id, connectionId: saved.id }), input.password);
  const noKey = new ImapConnectionService(db, transport, () => { throw Error("secret key detail"); }, hosts);
  assert.deepEqual(await noKey.list(user.id), [saved]);
});

test("all lifecycle operations reject foreign targets before network access", async (t) => {
  const { db, user, other, mailbox, service } = await fixture(t);
  const saved = await service.save(user.id, mailbox.id, input);
  let opened = false;
  const foreign = new ImapConnectionService(db, { async open() { opened = true; throw Error("private diagnostic"); } }, key, hosts);
  await assert.rejects(foreign.test(other.id, mailbox.id, input), { code: "not_found" });
  await assert.rejects(foreign.save(other.id, mailbox.id, input), { code: "not_found" });
  await assert.rejects(foreign.replaceCredential(other.id, saved.id, "new"), { code: "not_found" });
  await assert.rejects(foreign.disconnect(other.id, saved.id), { code: "not_found" });
  assert.deepEqual(await foreign.list(other.id), []);
  assert.equal(opened, false);
});

test("failed credential validation preserves state; disconnect retains identity and invalidates lease", async (t) => {
  const { db, user, mailbox, service } = await fixture(t);
  const saved = await service.save(user.id, mailbox.id, input);
  const before = await db.imapConnection.findUniqueOrThrow({ where: { id: saved.id } });
  const failing = new ImapConnectionService(db, { async open() { throw new ImapTransportError("authentication"); } }, key, hosts);
  await assert.rejects(failing.replaceCredential(user.id, saved.id, "bad"), { code: "authentication" });
  assert.deepEqual(await db.imapConnection.findUniqueOrThrow({ where: { id: saved.id } }), before);
  await db.imapConnection.update({ where: { id: saved.id }, data: { leaseToken: "lease", leaseExpiresAt: new Date(Date.now() + 60000) } });
  await service.disconnect(user.id, saved.id);
  const disconnected = await db.imapConnection.findUniqueOrThrow({ where: { id: saved.id } });
  assert.equal(disconnected.encryptedCredential, null); assert.equal(disconnected.leaseToken, null); assert.equal(disconnected.configVersion, 2);
  await assert.rejects(service.save(user.id, mailbox.id, { ...input, login: "other" }), { code: "configuration_changed" });
  await assert.rejects(service.save(user.id, mailbox.id, { ...input, host: "other.example.com" }), { code: "configuration_changed" });
  const reconnected = await service.replaceCredential(user.id, saved.id, "new");
  assert.equal(reconnected.connected, true);
  assert.equal(reconnected.configVersion, 3);
  assert.equal((await db.imapConnection.findUniqueOrThrow({ where: { id: saved.id } })).configVersion, 3);
});

for (const operation of ["save", "replace"] as const) test(`disconnect fences stale ${operation} credential validation`, async (t) => {
  const { db, user, mailbox, service } = await fixture(t);
  const saved = await service.save(user.id, mailbox.id, input);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let started!: () => void;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const racing = new ImapConnectionService(db, { async open(value, signal) { started(); await pending; return transport.open(value, signal); } }, key, hosts);
  const result = operation === "save" ? racing.save(user.id, mailbox.id, input) : racing.replaceCredential(user.id, saved.id, "new");
  await entered; await service.disconnect(user.id, saved.id); release();
  await assert.rejects(result, { code: "configuration_changed" });
  assert.equal((await db.imapConnection.findUniqueOrThrow({ where: { id: saved.id } })).encryptedCredential, null);
});

test("every fresh connection revalidates the current allowlist and hides unknown errors", async (t) => {
  const { db, user, mailbox, service } = await fixture(t);
  const saved = await service.save(user.id, mailbox.id, input);
  const denied = new ImapConnectionService(db, transport, key, () => new Set());
  await assert.rejects(denied.replaceCredential(user.id, saved.id, "new"), { code: "invalid_configuration" });
  const unknown = new ImapConnectionService(db, { async open() { throw Object.assign(Error("password secret"), { code: "authentication" }); } }, key, hosts);
  await assert.rejects(unknown.test(user.id, mailbox.id, input), (error: unknown) => error instanceof Error && error.message === "connection" && (error as { code?: string }).code === "connection");
});

test("competing first saves cannot overwrite the winning connection", async (t) => {
  const { db, user, mailbox, service } = await fixture(t);
  let release!: () => void, entered!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const delayed = new ImapConnectionService(db, { async open(value, signal) { entered(); await waiting; return transport.open(value, signal); } }, key, hosts);
  const stale = delayed.save(user.id, mailbox.id, { ...input, password: "loser" }); await started;
  const winner = await service.save(user.id, mailbox.id, input); release();
  await assert.rejects(stale, { code: "configuration_changed" });
  const row = await db.imapConnection.findFirstOrThrow(); assert.equal(row.id, winner.id);
  assert.equal(decryptImapCredential(row.encryptedCredential!, key(), { userId: user.id, connectionId: winner.id }), input.password);
});
