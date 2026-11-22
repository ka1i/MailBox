import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabase } from "./helpers/database";
import { ImapSyncService } from "../src/lib/imap/sync-service";
import { ImapConnectionService } from "../src/lib/imap/connection-service";
import { encryptImapCredential } from "../src/lib/imap/credentials";
import { ImapTransportError } from "../src/lib/imap/transport";
import type { ImapReadResult, ImapSession, ImapTransport } from "../src/lib/imap/types";

const key = () => Buffer.alloc(32, 8);
const hosts = () => new Set(["imap.example.com"]);
const mail = (seen = false, flagged = false): ImapReadResult => ({ source: Buffer.from("From: Alice <a@example.com>\r\nTo: b@example.com\r\nMessage-ID: <same@example.com>\r\nSubject: Imported\r\n\r\nHello"), internalDate: new Date("2026-01-01"), seen, flagged });
class Remote implements ImapTransport {
  version = "1";
  upper = 3;
  uids = [1, 2, 3];
  width = 4096;
  opens = 0;
  scans: number[] = [];
  reads: number[] = [];
  beforeRead: (uid: number) => Promise<void> = async () => {};
  beforeScan: (cursor: number) => Promise<void> = async () => {};
  content: (uid: number) => ImapReadResult = () => mail();
  async open(): Promise<ImapSession> {
    this.opens++;
    return { uidValidity: this.version, snapshotUpperUid: this.upper,
      scanPage: async (cursor, limit) => {
        this.scans.push(cursor); await this.beforeScan(cursor);
        const end = Math.max(cursor, Math.min(this.upper, cursor + this.width));
        const found = this.uids.filter((uid) => uid > cursor && uid <= end);
        const uids = found.slice(0, limit);
        const scannedThrough = found.length > limit ? uids[uids.length - 1] : end;
        return { uids, scannedThrough, exhausted: scannedThrough >= this.upper };
      },
      read: async (uid) => { this.reads.push(uid); await this.beforeRead(uid); return this.content(uid); },
      close: async () => {},
    };
  }
}
async function fixture(t: Parameters<typeof testDatabase>[0]) {
  const { db } = await testDatabase(t);
  const user = await db.user.create({ data: { username: "Alice", usernameKey: "alice", passwordHash: "unused" } });
  const other = await db.user.create({ data: { username: "Bob", usernameKey: "bob", passwordHash: "unused" } });
  const mailbox = await db.mailbox.create({ data: { userId: user.id, address: "a@example.com", folders: { create: [{ kind: "inbox" }, { kind: "archive" }, { kind: "trash" }] } }, include: { folders: true } });
  const connection = await db.imapConnection.create({ data: { id: "connection", mailboxId: mailbox.id, host: "imap.example.com", login: "Alice", encryptedCredential: encryptImapCredential("secret", key(), { userId: user.id, connectionId: "connection" }) } });
  const remote = new Remote();
  let time = Date.parse("2026-12-01T00:00:00Z"), token = 0;
  const now = () => new Date(time);
  const service = new ImapSyncService(db, remote, key, now, () => `token-${++token}`, hosts);
  const run = () => service.runBatch(user.id, connection.id);
  const state = () => db.imapFolderState.findFirstOrThrow();
  return { db, user, other, mailbox, connection, remote, now, service, run, state, advance: (ms: number) => { time += ms; } };
}
const progress = (imported: number, skipped = 0, hasMore = false, skippedByReason = {}) => ({ status: "progress", imported, skipped, hasMore, skippedByReason });

test("imports identities once, retains same Message-ID across UIDs and preserves every local state on replay", async (t) => {
  const f = await fixture(t);
  f.remote.content = () => mail(true, true);
  assert.deepEqual(await f.run(), progress(3));
  const initial = await f.db.message.findMany({ orderBy: { id: "asc" } });
  assert.equal(initial.length, 3); assert.ok(initial.every((row) => row.isRead && row.isStarred && row.sourceKey === null));
  const inbox = f.mailbox.folders.find((folder) => folder.kind === "inbox")!;
  const demo = await f.db.message.create({ data: { mailboxId: f.mailbox.id, folderId: inbox.id, sourceKey: "demo", senderName: "", senderEmail: "", recipientName: "", recipientEmail: "", subject: "demo", preview: "", body: [], receivedAt: f.now() } });
  for (const kind of ["inbox", "archive", "trash", "inbox"]) {
    await f.db.message.updateMany({ where: { id: { in: initial.map((row) => row.id) } }, data: { folderId: f.mailbox.folders.find((folder) => folder.kind === kind)!.id, isRead: false, isStarred: false, restoreFolderKind: kind === "trash" ? "archive" : null } });
    const before = await f.db.message.findMany({ orderBy: { id: "asc" } });
    await f.db.imapFolderState.updateMany({ data: { lastUid: BigInt(0) } });
    f.remote.content = () => mail(true, true);
    assert.deepEqual(await f.run(), progress(0));
    assert.deepEqual(await f.db.message.findMany({ orderBy: { id: "asc" } }), before);
  }
  assert.equal(await f.db.imapImport.count(), 3);
  assert.ok(await f.db.message.findUnique({ where: { id: demo.id } }));
});

test("interruption checkpoints only committed UIDs and resumes the rest of a partial page", async (t) => {
  const f = await fixture(t);
  f.remote.uids = [4, 90]; f.remote.upper = 100;
  f.remote.beforeRead = async (uid) => { if (uid === 90) throw new ImapTransportError("connection"); };
  assert.deepEqual(await f.run(), { status: "failed", code: "connection" });
  assert.equal((await f.state()).lastUid, BigInt(4)); assert.equal(await f.db.message.count(), 1);
  f.remote.beforeRead = async () => {};
  assert.deepEqual(await f.run(), progress(1));
  assert.deepEqual(f.remote.scans, [0, 4]); assert.equal((await f.state()).lastUid, BigInt(100));
});

test("empty nonterminal pages persist progress across budget boundary before later dense mail", async (t) => {
  const f = await fixture(t);
  f.remote.upper = 9000; f.remote.uids = [8200, 8201];
  f.remote.beforeScan = async (cursor) => { if (cursor === 4096) f.advance(20000); };
  assert.deepEqual(await f.run(), progress(0, 0, true));
  assert.equal((await f.state()).lastUid, BigInt(4096));
  f.remote.beforeScan = async () => {};
  assert.deepEqual(await f.run(), progress(2));
  assert.equal((await f.state()).lastUid, BigInt(9000));
  assert.deepEqual(f.remote.scans, [0, 4096, 4096, 8192]);
});

test("50 handled identities cap the batch including duplicates; proven tail is checkpointed", async (t) => {
  const f = await fixture(t);
  f.remote.uids = Array.from({ length: 51 }, (_, i) => i + 1); f.remote.upper = 100;
  assert.deepEqual(await f.run(), progress(50, 0, true));
  assert.equal((await f.state()).lastUid, BigInt(50)); assert.equal(f.remote.reads.length, 50);
  await f.db.imapFolderState.updateMany({ data: { lastUid: BigInt(0) } });
  assert.deepEqual(await f.run(), progress(0, 0, true));
  assert.equal((await f.state()).lastUid, BigInt(50));
  assert.deepEqual(await f.run(), progress(1)); assert.equal((await f.state()).lastUid, BigInt(100));
});

test("exactly 50 messages include a proven empty tail without a 51st probe", async (t) => {
  const f = await fixture(t); f.remote.uids = Array.from({ length: 50 }, (_, i) => i + 1); f.remote.upper = 100;
  assert.deepEqual(await f.run(), progress(50)); assert.equal((await f.state()).lastUid, BigInt(100)); assert.deepEqual(f.remote.scans, [0]);
});

test("typed bad-message outcomes skip individually; arbitrary context errors stop safely", async (t) => {
  const f = await fixture(t); f.remote.uids = [1, 2, 3, 4]; f.remote.upper = 4;
  f.remote.content = (uid) => uid === 2 ? { rejected: "too_large" } : uid === 3 ? { rejected: "vanished" } : mail();
  assert.deepEqual(await f.run(), progress(2, 2, false, { too_large: 1, vanished: 1 }));
  f.remote.uids.push(5); f.remote.upper = 5;
  f.remote.content = () => ({ ...mail(), internalDate: new Date(NaN) }) as ImapReadResult;
  assert.deepEqual(await f.run(), { status: "failed", code: "connection" }); assert.equal((await f.state()).lastUid, BigInt(4));
});

test("transaction failure after message insertion rolls back both message and cursor, then retries", async (t) => {
  const f = await fixture(t);
  await f.db.$executeRawUnsafe("CREATE TRIGGER fail_import BEFORE INSERT ON ImapImport BEGIN SELECT RAISE(ABORT, 'injected private diagnostic'); END");
  assert.deepEqual(await f.run(), { status: "failed", code: "database" });
  assert.equal(await f.db.message.count(), 0); assert.equal(await f.db.imapImport.count(), 0); assert.equal((await f.state()).lastUid, BigInt(0));
  await f.db.$executeRawUnsafe("DROP TRIGGER fail_import");
  assert.deepEqual(await f.run(), progress(3));
});

test("live lease returns busy and ownership prevents all foreign work", async (t) => {
  const f = await fixture(t);
  await f.db.imapConnection.update({ where: { id: f.connection.id }, data: { leaseToken: "other", leaseExpiresAt: new Date(f.now().getTime() + 60000) } });
  assert.deepEqual(await f.run(), { status: "busy" });
  assert.deepEqual(await f.service.runBatch(f.other.id, f.connection.id), { status: "disconnected" });
  assert.deepEqual(await f.service.runBatch(f.user.id, "missing"), { status: "disconnected" });
  await assert.rejects(f.service.acceptRebuild(f.other.id, f.connection.id), { code: "not_found" });
  assert.equal(f.remote.opens, 0);
});

for (const kind of ["disconnect", "replace", "reparent", "reclaim"] as const) test(`${kind} during download fences old commit and release`, async (t) => {
  const f = await fixture(t);
  f.remote.beforeRead = async () => {
    if (kind === "disconnect") await new ImapConnectionService(f.db, f.remote, key, hosts).disconnect(f.user.id, f.connection.id);
    if (kind === "replace") await new ImapConnectionService(f.db, f.remote, key, hosts).replaceCredential(f.user.id, f.connection.id, "new");
    if (kind === "reparent") {
      const mailbox = await f.db.mailbox.create({ data: { userId: f.user.id, address: "new@example.com", folders: { create: { kind: "inbox" } } } });
      await f.db.imapConnection.update({ where: { id: f.connection.id }, data: { mailboxId: mailbox.id } });
    }
    if (kind === "reclaim") f.advance(60001);
    if (kind !== "disconnect") await f.db.imapConnection.update({ where: { id: f.connection.id }, data: { leaseToken: "successor", leaseExpiresAt: new Date(f.now().getTime() + 60000) } });
  };
  assert.deepEqual(await f.run(), { status: kind === "disconnect" ? "disconnected" : "busy" });
  assert.equal(await f.db.message.count(), 0); assert.equal((await f.state()).lastUid, BigInt(0));
  const connection = await f.db.imapConnection.findFirstOrThrow();
  assert.equal(connection.leaseToken, kind === "disconnect" ? null : "successor"); assert.equal(connection.lastSuccessAt, null);
});

test("generation changes require explicit acceptance, retain old copies and repeated acceptance preserves cursor", async (t) => {
  const f = await fixture(t); assert.deepEqual(await f.run(), progress(3));
  f.remote.version = "2";
  assert.deepEqual(await f.run(), { status: "rebuild_required" }); assert.equal(await f.db.message.count(), 3);
  await f.service.acceptRebuild(f.user.id, f.connection.id);
  assert.equal((await f.state()).uidValidity, "2"); assert.equal((await f.state()).lastUid, BigInt(0));
  assert.deepEqual(await f.run(), progress(3));
  await f.service.acceptRebuild(f.user.id, f.connection.id); assert.equal((await f.state()).lastUid, BigInt(3));
  assert.equal(await f.db.message.count(), 6);
  f.remote.version = "3"; assert.deepEqual(await f.run(), { status: "rebuild_required" });
  f.remote.version = "2"; assert.deepEqual(await f.run(), progress(0)); assert.equal((await f.state()).pendingUidValidity, null);
});

test("empty mailbox preserves historical cursor and all holes create no fake skipped records", async (t) => {
  const f = await fixture(t); f.remote.uids = []; f.remote.upper = 9000;
  assert.deepEqual(await f.run(), progress(0)); assert.equal((await f.state()).lastUid, BigInt(9000)); assert.equal(await f.db.imapImport.count(), 0);
  f.remote.upper = 0; assert.deepEqual(await f.run(), progress(0)); assert.equal((await f.state()).lastUid, BigInt(9000));
});

test("budget cancellation discards the late download and marks committed progress; independent timeout fails", async (t) => {
  const f = await fixture(t);
  f.remote.beforeRead = async (uid) => { if (uid === 2) f.advance(20000); };
  assert.deepEqual(await f.run(), progress(1, 0, true)); assert.equal((await f.state()).lastUid, BigInt(1));
  assert.ok((await f.db.imapConnection.findFirstOrThrow()).lastSuccessAt);
  f.remote.beforeRead = async () => { throw new ImapTransportError("timeout"); };
  assert.deepEqual(await f.run(), { status: "failed", code: "timeout" }); assert.equal((await f.state()).lastUid, BigInt(1));
});

test("saved credentials obey current host policy and unavailable keys never reach transport", async (t) => {
  const f = await fixture(t);
  const denied = new ImapSyncService(f.db, f.remote, key, f.now, () => "denied", () => new Set());
  assert.deepEqual(await denied.runBatch(f.user.id, f.connection.id), { status: "failed", code: "invalid_configuration" });
  const badKey = new ImapSyncService(f.db, f.remote, () => { throw Error("key secret"); }, f.now, () => "bad-key", hosts);
  assert.deepEqual(await badKey.runBatch(f.user.id, f.connection.id), { status: "failed", code: "credential_unavailable" });
  assert.equal(f.remote.opens, 0);
});

test("actual overlapping batches allow only the lease owner to open a session", async (t) => {
  const f = await fixture(t);
  let entered!: () => void, release!: () => void;
  const reading = new Promise<void>((resolve) => { entered = resolve; });
  const resume = new Promise<void>((resolve) => { release = resolve; });
  f.remote.beforeRead = async () => { entered(); await resume; };
  const first = f.run(); await reading;
  assert.deepEqual(await f.run(), { status: "busy" }); assert.equal(f.remote.opens, 1);
  release(); assert.deepEqual(await first, progress(3));
});

test("lease loss during an empty scan cannot commit its range or claim success", async (t) => {
  const f = await fixture(t); f.remote.uids = []; f.remote.upper = 9000;
  f.remote.beforeScan = async () => {
    await f.db.imapConnection.update({ where: { id: f.connection.id }, data: { leaseToken: "successor", leaseExpiresAt: new Date(f.now().getTime() + 60000) } });
  };
  assert.deepEqual(await f.run(), { status: "busy" }); assert.equal((await f.state()).lastUid, BigInt(0));
  const connection = await f.db.imapConnection.findFirstOrThrow();
  assert.equal(connection.leaseToken, "successor"); assert.equal(connection.lastSuccessAt, null);
});

for (const expiry of ["budget", "lease"] as const) test(`${expiry} crossing inside checkpoint rolls back the inserted message and cursor`, async (t) => {
  const f = await fixture(t);
  let advanced = false;
  const observed = f.db.$extends({ query: { imapImport: { async create({ args, query }) {
    const value = await query(args);
    if (!advanced) { advanced = true; f.advance(expiry === "lease" ? 60001 : 20000); }
    return value;
  } } } });
  const service = new ImapSyncService(observed as unknown as typeof f.db, f.remote, key, f.now, () => "observed", hosts);
  assert.deepEqual(await service.runBatch(f.user.id, f.connection.id), expiry === "lease" ? { status: "busy" } : progress(0, 0, true));
  assert.equal(await f.db.message.count(), 0); assert.equal(await f.db.imapImport.count(), 0); assert.equal((await f.state()).lastUid, BigInt(0));
});

test("lease expiry inside the terminal status transaction rolls back success and lease release", async (t) => {
  const f = await fixture(t); f.remote.upper = 0; f.remote.uids = [];
  const observed = f.db.$extends({ query: { imapConnection: { async update({ args, query }) {
    const value = await query(args);
    if (args.data.lastSuccessAt) f.advance(60001);
    return value;
  } } } });
  const service = new ImapSyncService(observed as unknown as typeof f.db, f.remote, key, f.now, () => "observed", hosts);
  assert.deepEqual(await service.runBatch(f.user.id, f.connection.id), { status: "busy" });
  const stored = await f.db.imapConnection.findFirstOrThrow(); assert.equal(stored.lastSuccessAt, null); assert.equal(stored.leaseToken, "observed");
});

test("accepting a detected replacement invalidates in-flight work, and another generation needs new consent", async (t) => {
  const f = await fixture(t); await f.run();
  f.remote.version = "2"; assert.deepEqual(await f.run(), { status: "rebuild_required" });
  await f.db.imapConnection.update({ where: { id: f.connection.id }, data: { leaseToken: "old", leaseExpiresAt: new Date(f.now().getTime() + 60000) } });
  await f.service.acceptRebuild(f.user.id, f.connection.id);
  const stored = await f.db.imapConnection.findFirstOrThrow(); assert.equal(stored.leaseToken, null); assert.equal(stored.configVersion, 1);
  f.remote.version = "3"; assert.deepEqual(await f.run(), { status: "rebuild_required" }); assert.equal(await f.db.message.count(), 3);
  assert.equal((await f.state()).uidValidity, "2"); assert.equal((await f.state()).pendingUidValidity, "3");
});

test("mocked budget timer cancels a hanging read; a late completion has no persistence continuation", async (t) => {
  const f = await fixture(t);
  let entered!: () => void, release!: () => void;
  const reading = new Promise<void>((resolve) => { entered = resolve; });
  const resume = new Promise<void>((resolve) => { release = resolve; });
  f.remote.beforeRead = async () => { entered(); await resume; };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const running = f.run(); await reading;
  t.mock.timers.tick(20000);
  assert.deepEqual(await running, progress(0, 0, true));
  release(); await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await f.db.message.count(), 0); assert.equal((await f.state()).lastUid, BigInt(0));
});

test("invalid MIME is a committed skip between good messages", async (t) => {
  const f = await fixture(t);
  f.remote.content = (uid) => uid === 2 ? { source: Buffer.from("Content-Type: text/html\r\n\r\n" + "<div>".repeat(101) + "deep" + "</div>".repeat(101)), internalDate: f.now(), seen: false, flagged: false } : mail();
  assert.deepEqual(await f.run(), progress(2, 1, false, { invalid_mime: 1 }));
  assert.equal((await f.state()).lastUid, BigInt(3));
});

test("mailbox reparent without a token change cancels the old destination and the next batch imports into the new one", async (t) => {
  const f = await fixture(t);
  const mailbox = await f.db.mailbox.create({ data: { userId: f.user.id, address: "destination@example.com", folders: { create: { kind: "inbox" } } } });
  f.remote.beforeRead = async () => { await f.db.imapConnection.update({ where: { id: f.connection.id }, data: { mailboxId: mailbox.id } }); };
  assert.deepEqual(await f.run(), { status: "busy" }); assert.equal(await f.db.message.count(), 0);
  f.remote.beforeRead = async () => {}; f.advance(60001);
  assert.deepEqual(await f.run(), progress(3));
  assert.equal(await f.db.message.count({ where: { mailboxId: mailbox.id } }), 3);
});

test("budget abort wins over the transport timeout caused by that same abort signal", async (t) => {
  const f = await fixture(t);
  let entered!: () => void;
  const reading = new Promise<void>((resolve) => { entered = resolve; });
  const transport: ImapTransport = { async open(_input, signal) {
    return { uidValidity: "1", snapshotUpperUid: 1,
      async scanPage() { return { uids: [1], scannedThrough: 1, exhausted: true }; },
      read() { return new Promise((_resolve, reject) => { signal.addEventListener("abort", () => reject(new ImapTransportError("timeout")), { once: true }); entered(); }); },
      async close() {},
    };
  } };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const service = new ImapSyncService(f.db, transport, key, f.now, () => "abort-test", hosts);
  const running = service.runBatch(f.user.id, f.connection.id); await reading; t.mock.timers.tick(20000);
  assert.deepEqual(await running, progress(0, 0, true));
});
