import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabase } from "./helpers/database";
import { MailboxService } from "../src/lib/mail/service";
import { normalizeMailboxAddresses } from "../src/lib/mail/mailbox-addresses";

async function legacyFixture(t: Parameters<typeof testDatabase>[0]) {
  const { db } = await testDatabase(t);
  const user = await db.user.create({
    data: { username: "Alice", usernameKey: "alice", passwordHash: "unused" },
  });
  const other = await db.user.create({
    data: { username: "Bob", usernameKey: "bob", passwordHash: "unused" },
  });
  const kinds = ["inbox", "sent", "drafts", "archive", "spam", "trash"];
  const primary = await db.mailbox.create({
    data: {
      id: "primary",
      userId: user.id,
      address: "\t Reader@EXAMPLE.com\u00a0",
      name: "保留的名称",
      createdAt: new Date("2024-01-01T01:00:00Z"),
      folders: { create: kinds.map((kind) => ({ id: `primary-${kind}`, kind })) },
    },
  });
  const alias = await db.mailbox.create({
    data: {
      id: "alias",
      userId: user.id,
      address: "reader@example.com",
      name: "较新的名称",
      folders: { create: [...kinds, "legacy-project"].map((kind) => ({ id: `alias-${kind}`, kind })) },
    },
  });
  // Legacy rows using SQLite CURRENT_TIMESTAMP store a space where Prisma stores 'T'.
  await db.$executeRaw`UPDATE "Mailbox" SET "createdAt" = '2024-01-01 23:00:00' WHERE "id" = ${alias.id}`;
  const otherMailbox = await db.mailbox.create({
    data: {
      userId: other.id,
      address: "READER@example.com",
      folders: { create: [{ kind: "inbox" }] },
    },
  });
  const common = {
    senderName: "发件人",
    senderEmail: "sender@example.com",
    recipientName: "Alice",
    recipientEmail: "reader@example.com",
    subject: "保留的邮件",
    preview: "摘要",
    body: ["原始正文"],
    receivedAt: new Date("2025-01-02T00:00:00Z"),
    updatedAt: new Date("2025-02-03T00:00:00Z"),
  };
  await db.message.createMany({
    data: [
      { ...common, id: "primary-copy", mailboxId: primary.id, folderId: "primary-archive", sourceKey: "shared-source", isRead: true },
      { ...common, id: "alias-copy", mailboxId: alias.id, folderId: "alias-trash", sourceKey: "shared-source", isStarred: true, restoreFolderKind: "spam" },
      { ...common, id: "alias-unique", mailboxId: alias.id, folderId: "alias-inbox", sourceKey: "unique", isRead: true, isStarred: true },
      { ...common, id: "alias-custom", mailboxId: alias.id, folderId: "alias-legacy-project", sourceKey: null },
      { ...common, id: "primary-null", mailboxId: primary.id, folderId: "primary-inbox", sourceKey: null },
      { ...common, id: "other-message", mailboxId: otherMailbox.id, folderId: (await db.folder.findFirstOrThrow({ where: { mailboxId: otherMailbox.id } })).id, sourceKey: "shared-source" },
    ],
  });
  return { db, user, other, primary, alias, otherMailbox };
}

test("adding a legacy address merges its aliases without losing messages, state or folder identity", async (t) => {
  const { db, user, primary, otherMailbox } = await legacyFixture(t);
  const before = await db.message.findMany({ orderBy: { id: "asc" } });
  await assert.rejects(
    new MailboxService(db).createMailbox(user.id, { address: " READER@example.com " }),
    { code: "P2002" },
  );
  const mailboxes = await db.mailbox.findMany({ where: { userId: user.id } });
  assert.equal(mailboxes.length, 1);
  assert.equal(mailboxes[0].id, primary.id);
  assert.equal(mailboxes[0].address, "reader@example.com");
  assert.equal(mailboxes[0].name, "保留的名称");
  const after = await db.message.findMany({ orderBy: { id: "asc" } });
  assert.equal(after.length, before.length);
  for (const original of before) {
    const message = after.find((row) => row.id === original.id)!;
    assert.deepEqual(message, {
      ...original,
      mailboxId: message.mailboxId,
      folderId: message.folderId,
      sourceKey: message.sourceKey,
    });
    if (original.mailboxId === otherMailbox.id) assert.deepEqual(message, original);
    else assert.equal(message.mailboxId, primary.id);
  }
  assert.equal(after.find((row) => row.id === "primary-copy")!.sourceKey, "shared-source");
  assert.equal(after.find((row) => row.id === "alias-copy")!.sourceKey, null);
  assert.equal(after.find((row) => row.id === "alias-copy")!.folderId, "primary-trash");
  assert.equal(after.find((row) => row.id === "alias-unique")!.folderId, "primary-inbox");
  assert.equal(after.find((row) => row.id === "alias-custom")!.folderId, "alias-legacy-project");
  assert.equal(await db.folder.count({ where: { mailboxId: primary.id } }), 7);
  assert.deepEqual(await db.$queryRawUnsafe("PRAGMA foreign_key_check"), []);
});

test("Unicode aliases at the same instant retain the lowest mailbox ID across timestamp formats", async (t) => {
  const { db } = await testDatabase(t);
  const user = await db.user.create({
    data: { username: "Unicode", usernameKey: "unicode", passwordHash: "unused" },
  });
  const primary = await db.mailbox.create({
    data: { id: "a-primary", userId: user.id, address: "\uFEFFÉLODIE@EXAMPLE.COM\u2028", name: null, createdAt: new Date("2024-01-01T00:00:00Z") },
  });
  await db.$executeRaw`INSERT INTO "Mailbox" ("id", "userId", "address", "name", "createdAt", "updatedAt")
    VALUES ('b-alias', ${user.id}, 'élodie@example.com', '备用名称', '2024-01-01 00:00:00', CURRENT_TIMESTAMP)`;
  await assert.rejects(new MailboxService(db).createMailbox(user.id, { address: "Élodie@example.com" }), { code: "P2002" });
  const rows = await db.mailbox.findMany({ where: { userId: user.id } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, primary.id);
  assert.equal(rows[0].address, "élodie@example.com");
  assert.equal(rows[0].name, "备用名称");
});

test("the default inbox uses creation instants and IDs after upgrading already normalized mailboxes", async (t) => {
  const { db } = await testDatabase(t, async (legacy, migration) => {
    if (migration !== "20261121010000_session_bound_enrollment") return;
    await legacy.user.create({
      data: { id: "owner", username: "Alice", usernameKey: "alice", passwordHash: "unused" },
    });
    for (const [id, storedTime] of [
      ["c-late", "2024-01-01 23:00:00"],
      ["b-tie", Date.parse("2024-01-01T01:00:00.123Z")],
      ["a-first", "2024-01-01T01:00:00.123+00:00"],
    ] as const) {
      await legacy.$executeRaw`
        INSERT INTO "Mailbox" ("id", "userId", "address", "addressNormalizationVersion", "createdAt", "updatedAt")
        VALUES (${id}, 'owner', ${id + "@example.com"}, 1, ${storedTime}, CURRENT_TIMESTAMP)`;
    }
  });
  const inbox = await new MailboxService(db).list("owner", {});
  assert.equal(inbox.selectedMailboxId, "a-first");
  assert.deepEqual(inbox.mailboxes.map((mailbox) => mailbox.id), ["a-first", "b-tie", "c-late"]);
});

test("Prisma deploy preserves old rows until the shared Unicode data migration runs", async (t) => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { cp, mkdtemp, mkdir, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join, resolve } = await import("node:path");
  const { createDatabaseClient } = await import("../src/lib/db");
  const directory = await mkdtemp(join(tmpdir(), "mailbox-address-upgrade-"));
  const databaseUrl = `file:${join(directory, "legacy.db")}`;
  const migrations = join(directory, "migrations");
  await mkdir(migrations);
  for (const entry of ["migration_lock.toml", "20261030000000_local_auth", "20261031000000_local_mail_workflow"]) {
    await cp(resolve("prisma/migrations", entry), join(migrations, entry), { recursive: true });
  }
  const config = join(directory, "prisma.config.ts");
  await writeFile(config, `export default ${JSON.stringify({ schema: resolve("prisma/schema.prisma"), migrations: { path: migrations }, datasource: { url: databaseUrl } })};\n`);
  const run = promisify(execFile);
  const prisma = resolve("node_modules/prisma/build/index.js");
  const options = {
    cwd: process.cwd(),
    // Prisma needs its missing-database diagnostic to create a fresh SQLite file.
    env: { ...process.env, DATABASE_URL: databaseUrl, RUST_LOG: "info" },
    timeout: 30_000,
  };
  const db = createDatabaseClient(databaseUrl);
  t.after(async () => {
    await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  await run(process.execPath, [prisma, "migrate", "deploy", "--config", config], options);
  await db.$executeRaw`INSERT INTO "User" ("id", "username", "usernameKey", "passwordHash", "updatedAt") VALUES ('old-user', 'Old', 'old', 'hash', CURRENT_TIMESTAMP)`;
  await db.$executeRaw`INSERT INTO "Session" ("tokenHash", "userId", "credentialVersion", "expiresAt") VALUES ('old-session', 'old-user', 0, '2030-01-01')`;
  await db.$executeRaw`INSERT INTO "Mailbox" ("id", "userId", "address", "updatedAt") VALUES ('old-primary', 'old-user', '\tÉLODIE@EXAMPLE.COM', CURRENT_TIMESTAMP)`;
  await db.$executeRaw`INSERT INTO "Mailbox" ("id", "userId", "address", "updatedAt") VALUES ('old-alias', 'old-user', 'élodie@example.com', CURRENT_TIMESTAMP)`;
  await run(process.execPath, [prisma, "migrate", "deploy"], options);
  assert.equal(await db.mailbox.count(), 2);
  assert.equal(await db.mailbox.count({ where: { addressNormalizationVersion: 0 } }), 2);
  await normalizeMailboxAddresses(db);
  assert.equal(await db.mailbox.count(), 1);
  assert.equal((await db.mailbox.findFirstOrThrow()).address, "élodie@example.com");
  assert.equal(await db.session.count(), 1);
  const beforeRepeat = await db.mailbox.findMany();
  await normalizeMailboxAddresses(db);
  assert.deepEqual(await db.mailbox.findMany(), beforeRepeat);
  assert.deepEqual(await db.$queryRawUnsafe("PRAGMA foreign_key_check"), []);
});

for (const connectedMailbox of ["primary", "alias"] as const) {
  test(`mailbox normalization preserves a connection on the ${connectedMailbox} and its import identities`, async (t) => {
    const { db, user, primary, alias } = await legacyFixture(t);
    assert.ok(db.imapConnection, "IMAP connections must survive mailbox normalization");
    const { encryptImapCredential, decryptImapCredential } = await import("../src/lib/imap/credentials");
    const owner = { userId: user.id, connectionId: "preserved-connection" };
    const encryptedCredential = encryptImapCredential("test-authorization-code", Buffer.alloc(32, 1), owner);
    const connection = await db.imapConnection.create({ data: { id: owner.connectionId, mailboxId: connectedMailbox === "primary" ? primary.id : alias.id, host: "imap.example.com", login: "Original@Example.com", encryptedCredential } });
    const state = await db.imapFolderState.create({ data: { connectionId: connection.id, uidValidity: "123", lastUid: BigInt(2) } });
    await db.imapImport.createMany({ data: [
      { connectionId: connection.id, folderPath: "INBOX", uidValidity: "123", uid: BigInt(1), messageId: "alias-unique" },
      { connectionId: connection.id, folderPath: "INBOX", uidValidity: "123", uid: BigInt(2), skipReason: "too_large" },
    ] });
    const identities = await db.imapImport.findMany({ orderBy: { uid: "asc" } });
    await normalizeMailboxAddresses(db, user.id);
    assert.deepEqual(await db.imapConnection.findUniqueOrThrow({ where: { id: connection.id } }), { ...connection, mailboxId: primary.id });
    assert.deepEqual(await db.imapFolderState.findFirstOrThrow(), state);
    assert.deepEqual(await db.imapImport.findMany({ orderBy: { uid: "asc" } }), identities);
    const moved = await db.imapConnection.findFirstOrThrow();
    assert.equal(decryptImapCredential(moved.encryptedCredential!, Buffer.alloc(32, 1), owner), "test-authorization-code");
    assert.deepEqual(await db.$queryRawUnsafe("PRAGMA foreign_key_check"), []);
  });
}

test("multiple connected aliases roll back the entire user's normalization", async (t) => {
  const { db, user, primary, alias } = await legacyFixture(t);
  assert.ok(db.imapConnection, "connected aliases must block normalization");
  // This separate group would normalize before the conflicting pair if conflict detection were late.
  await db.mailbox.create({ data: { id: "first-group", userId: user.id, address: " BEFORE@example.com ", createdAt: new Date("2020-01-01") } });
  for (const mailbox of [primary, alias]) {
    await db.imapConnection.create({ data: { mailboxId: mailbox.id, host: "imap.example.com", login: mailbox.id } });
  }
  const before = {
    mailboxes: await db.mailbox.findMany({ orderBy: { id: "asc" } }),
    folders: await db.folder.findMany({ orderBy: { id: "asc" } }),
    messages: await db.message.findMany({ orderBy: { id: "asc" } }),
    connections: await db.imapConnection.findMany({ orderBy: { id: "asc" } }),
  };
  await assert.rejects(normalizeMailboxAddresses(db, user.id), { code: "imap_connection_conflict" });
  assert.deepEqual(await db.mailbox.findMany({ orderBy: { id: "asc" } }), before.mailboxes);
  assert.deepEqual(await db.folder.findMany({ orderBy: { id: "asc" } }), before.folders);
  assert.deepEqual(await db.message.findMany({ orderBy: { id: "asc" } }), before.messages);
  assert.deepEqual(await db.imapConnection.findMany({ orderBy: { id: "asc" } }), before.connections);
});
