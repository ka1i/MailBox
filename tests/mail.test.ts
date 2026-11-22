import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabase } from "./helpers/database";
import { MailboxService } from "../src/lib/mail/service";

async function fixture(t: Parameters<typeof testDatabase>[0]) {
  const { db } = await testDatabase(t);
  const alice = await db.user.create({
    data: { username: "Alice", usernameKey: "alice", passwordHash: "unused" },
  });
  const bob = await db.user.create({
    data: { username: "Bob", usernameKey: "bob", passwordHash: "unused" },
  });
  const service = new MailboxService(db);
  return { db, alice, bob, service };
}

async function seedMailboxes(db: Awaited<ReturnType<typeof testDatabase>>["db"], userId: string) {
  const service = new MailboxService(db);
  const mailbox = await service.createMailbox(userId, { address: "reader@example.com" });
  await service.createMailbox(userId, { address: "other@example.com" });
  const inbox = await db.folder.findUniqueOrThrow({
    where: { mailboxId_kind: { mailboxId: mailbox.id, kind: "inbox" } },
  });
  await db.message.createMany({
    data: ["First notice", "Second notice", "Unrelated message"].map((subject, index) => ({
      mailboxId: mailbox.id,
      folderId: inbox.id,
      senderName: "Sender",
      senderEmail: "sender@example.com",
      recipientName: "Reader",
      recipientEmail: mailbox.address,
      subject,
      preview: subject,
      body: ["Test message body"],
      receivedAt: new Date(Date.UTC(2026, 0, 1 + index)),
      isRead: index === 0,
    })),
  });
}

test("empty workspaces remain usable and mailbox creation includes folders atomically", async (t) => {
  const { alice, service } = await fixture(t);
  const empty = await service.list(alice.id, {});
  assert.equal(empty.selectedMailboxId, null);
  assert.deepEqual(empty.messages, []);
  assert.equal(empty.selectedMessage, null);
  const mailbox = await service.createMailbox(alice.id, {
    address: "  Work@Example.com ",
    name: "工作",
  });
  assert.equal(mailbox.address, "work@example.com");
  const data = await service.list(alice.id, {});
  assert.equal(data.selectedMailboxId, mailbox.id);
  assert.equal(data.folders.length, 7);
  await assert.rejects(
    service.createMailbox(alice.id, { address: "work@example.com" }),
  );
  await assert.rejects(service.createMailbox(alice.id, { address: "invalid" }));
});

test("the workspace returns list summaries and the full contents of only the selected message", async (t) => {
  const { db, alice, service } = await fixture(t);
  const mailbox = await service.createMailbox(alice.id, { address: "reader@example.com" });
  const inbox = await db.folder.findUniqueOrThrow({
    where: { mailboxId_kind: { mailboxId: mailbox.id, kind: "inbox" } },
  });
  const attachments = [{ name: "invoice.pdf", size: "20 KB" }];
  const links = [{ label: "Order", href: "https://example.com/order" }];
  const message = {
    mailboxId: mailbox.id,
    folderId: inbox.id,
    senderName: "Sender",
    senderEmail: "sender@example.com",
    recipientName: "Reader",
    recipientEmail: mailbox.address,
    preview: "Summary",
    receivedAt: new Date("2026-11-01T00:00:00Z"),
  };
  await db.message.createMany({
    data: [
      { ...message, id: "first", subject: "Order", body: ["Receipt body"], attachments, links },
      { ...message, id: "second", subject: "Another order", body: ["Another body"] },
    ],
  });
  const data = await service.list(alice.id, { message: "first" });
  assert.ok(!JSON.stringify(data).includes("Another body"));
  assert.deepEqual(
    data.messages.map((row) => [row.id, row.attachmentCount]),
    [["second", 0], ["first", 1]],
  );
  assert.ok(data.messages.every((row) => !("body" in row) && !("attachments" in row) && !("links" in row)));
  assert.deepEqual(data.selectedMessage?.body, ["Receipt body"]);
  assert.deepEqual(data.selectedMessage?.links, links);
  assert.deepEqual(data.selectedMessage?.attachments, attachments);
  const initial = await service.list(alice.id, {});
  assert.deepEqual(initial.selectedMessage?.body, ["Another body"]);
  assert.ok(!JSON.stringify(initial).includes("invoice.pdf"));
});

test("all mail reads and mutations enforce user and mailbox ownership", async (t) => {
  const { db, alice, bob, service } = await fixture(t);
  await seedMailboxes(db, alice.id);
  const data = await service.list(alice.id, {});
  assert.ok(data.selectedMailboxId);
  assert.ok(data.selectedMessage);
  await assert.rejects(
    service.list(bob.id, { mailbox: data.selectedMailboxId }),
  );
  await assert.rejects(
    service.list(alice.id, {
      mailbox: data.mailboxes[1].id,
      message: data.selectedMessage.id,
    }),
  );
  await assert.rejects(
    service.updateMessage(bob.id, data.selectedMessage.id, { read: true }),
  );
  await assert.rejects(
    service.renameMailbox(bob.id, data.selectedMailboxId, "other"),
  );
  assert.equal((await service.list(bob.id, {})).messages.length, 0);
  const foreignFolder = await db.folder.findFirstOrThrow({
    where: { mailboxId: data.mailboxes[1].id },
  });
  await assert.rejects(
    db.message.update({
      where: { id: data.selectedMessage.id },
      data: { folderId: foreignFolder.id },
    }),
  );
});

test("mail search, unread and starred filters use persisted state", async (t) => {
  const { db, alice, service } = await fixture(t);
  await seedMailboxes(db, alice.id);
  const all = await service.list(alice.id, {});
  const found = await service.list(alice.id, { q: "NOTICE" });
  assert.ok(found.messages.length > 0);
  assert.ok(
    found.messages.every((m) =>
      /notice/i.test(m.sender.name + m.sender.email + m.subject + m.preview),
    ),
  );
  const message = found.messages[0];
  await service.updateMessage(alice.id, message.id, {
    read: false,
    starred: true,
  });
  const unread = await service.list(alice.id, { unread: "1" });
  assert.ok(unread.messages.every((m) => m.unread));
  assert.ok(unread.messages.some((m) => m.id === message.id));
  assert.ok(
    (await service.list(alice.id, { folder: "starred" })).messages.some(
      (m) => m.id === message.id,
    ),
  );
  await service.updateMessage(alice.id, message.id, {
    read: true,
    starred: false,
  });
  assert.ok(
    !(await service.list(alice.id, { unread: "1" })).messages.some(
      (m) => m.id === message.id,
    ),
  );
  assert.ok(
    !(await service.list(alice.id, { folder: "starred" })).messages.some(
      (m) => m.id === message.id,
    ),
  );
  assert.ok(all.total > 0);
  assert.equal(
    (await service.list(alice.id, { q: "no-such-message" })).selectedMessage,
    null,
  );
});

test("post-mutation selection follows the persisted mailbox, folder, read, star and search filters", async (t) => {
  const { db, alice, service } = await fixture(t);
  await seedMailboxes(db, alice.id);
  const search = await service.list(alice.id, { q: "notice" });
  assert.ok(search.selectedMailboxId && search.selectedMessage);
  const id = search.selectedMessage.id;
  const origin = { mailbox: search.selectedMailboxId, folder: "inbox", message: id, q: "notice" };
  assert.equal(await service.updateMessage(alice.id, id, { read: true }, origin), id);
  assert.equal(await service.updateMessage(alice.id, id, { starred: true }, { ...origin, unread: "1" }), null);
  assert.equal(await service.updateMessage(alice.id, id, { moveTo: "archive" }, { ...origin, folder: "starred" }), id);
  assert.equal(await service.updateMessage(alice.id, id, { starred: true }, origin), null);
  const archive = { ...origin, folder: "archive" };
  assert.equal(await service.updateMessage(alice.id, id, { read: false }, { ...archive, q: "other subject" }), null);
  assert.equal(await service.updateMessage(alice.id, id, { read: false }, { ...archive, mailbox: search.mailboxes[1].id }), null);
  assert.equal(await service.updateMessage(alice.id, id, { moveTo: "trash" }, { ...origin, folder: "starred" }), null);
  assert.equal(await service.updateMessage(alice.id, id, { restore: true }, { ...origin, folder: "trash" }), null);
  assert.equal(await service.updateMessage(alice.id, id, { starred: false }, { ...origin, folder: "starred" }), null);
});

test("mail search treats punctuation literally across all four searchable fields", async (t) => {
  const { db, alice, service } = await fixture(t);
  const mailbox = await service.createMailbox(alice.id, {
    address: "work@example.com",
  });
  const inbox = await db.folder.findUniqueOrThrow({
    where: { mailboxId_kind: { mailboxId: mailbox.id, kind: "inbox" } },
  });
  const message = {
    mailboxId: mailbox.id,
    folderId: inbox.id,
    senderName: "News",
    senderEmail: "news@example.com",
    recipientName: "Alice",
    recipientEmail: mailbox.address,
    subject: "Newsletter",
    preview: "",
    body: [],
    receivedAt: new Date(),
  };
  await db.message.createMany({
    data: [
      { ...message, id: "subject-match", subject: "折扣 20% OFF" },
      { ...message, id: "sender-match", senderName: "TEAM_A" },
      { ...message, id: "address-match", senderEmail: "team_a@example.com" },
      { ...message, id: "preview-match", preview: "path\\100%_done" },
      { ...message, id: "decoy", subject: "折扣 200 OFF", senderName: "TEAM-A" },
    ],
  });

  for (const [q, expected] of [
    ["20% off", ["subject-match"]],
    ["team_a", ["address-match", "sender-match"]],
    ["\\100%_", ["preview-match"]],
    ["%", ["preview-match", "subject-match"]],
  ] as const) {
    const data = await service.list(alice.id, { q });
    assert.equal(data.total, expected.length, q);
    assert.deepEqual(data.messages.map((row) => row.id).sort(), expected, q);
    const selected = await service.list(alice.id, { q, message: expected[0] });
    assert.equal(selected.selectedMessage?.id, expected[0]);
  }
  await assert.rejects(
    service.list(alice.id, { q: "team_a", message: "decoy" }),
  );
});

test("archive, spam and trash have distinct semantics and trash restores the previous folder", async (t) => {
  const { db, alice, service } = await fixture(t);
  await seedMailboxes(db, alice.id);
  const message = (await service.list(alice.id, {})).messages[0];
  await service.updateMessage(alice.id, message.id, { moveTo: "archive" });
  assert.ok(
    !(await service.list(alice.id, {})).messages.some(
      (m) => m.id === message.id,
    ),
  );
  assert.ok(
    (await service.list(alice.id, { folder: "archive" })).messages.some(
      (m) => m.id === message.id,
    ),
  );
  await service.updateMessage(alice.id, message.id, { moveTo: "trash" });
  await service.updateMessage(alice.id, message.id, { moveTo: "trash" });
  assert.ok(
    !(await service.list(alice.id, { folder: "archive" })).messages.some(
      (m) => m.id === message.id,
    ),
  );
  await service.updateMessage(alice.id, message.id, { restore: true });
  assert.ok(
    (await service.list(alice.id, { folder: "archive" })).messages.some(
      (m) => m.id === message.id,
    ),
  );
  await service.updateMessage(alice.id, message.id, { moveTo: "spam" });
  assert.ok(
    (await service.list(alice.id, { folder: "spam" })).messages.some(
      (m) => m.id === message.id,
    ),
  );
});

test("pagination has stable ordering and invalid or oversized query values are bounded", async (t) => {
  const { db, alice, service } = await fixture(t);
  const mailbox = await service.createMailbox(alice.id, {
    address: "many@example.com",
  });
  const folder = await db.folder.findFirstOrThrow({
    where: { mailboxId: mailbox.id, kind: "inbox" },
  });
  for (let n = 0; n < 55; n++) {
    await db.message.create({
      data: {
        mailboxId: mailbox.id,
        folderId: folder.id,
        senderName: "Sender",
        senderEmail: "s@example.com",
        recipientName: "Alice",
        recipientEmail: mailbox.address,
        subject: `Mail 100% #${n}`,
        preview: "",
        body: [],
        receivedAt: new Date("2026-10-30T00:00:00Z"),
      },
    });
  }
  const first = await service.list(alice.id, {});
  const second = await service.list(alice.id, { page: "2" });
  assert.equal(first.messages.length, 50);
  assert.equal(second.messages.length, 5);
  const offPageId = second.messages[0].id;
  const explicitSelection = await service.list(alice.id, {
    q: "100%",
    unread: "1",
    message: offPageId,
  });
  assert.equal(explicitSelection.page, 1);
  assert.equal(explicitSelection.total, 55);
  assert.equal(explicitSelection.selectedMessage?.id, offPageId);
  assert.ok(
    !explicitSelection.messages.some((message) => message.id === offPageId),
  );
  await service.updateMessage(alice.id, offPageId, { read: true });
  await assert.rejects(
    service.list(alice.id, { q: "100%", unread: "1", message: offPageId }),
  );
  assert.equal(
    new Set([...first.messages, ...second.messages].map((m) => m.id)).size,
    55,
  );
  assert.equal((await service.list(alice.id, { page: "-5" })).page, 1);
  assert.equal(
    (await service.list(alice.id, { page: "99999999999999" })).page,
    2,
  );
  await assert.rejects(service.list(alice.id, { folder: "unknown" }));
});

test("message details default legacy metadata and normalize imported attachments without expanding list summaries", async (t) => {
  const { db, alice, service } = await fixture(t);
  const mailbox = await service.createMailbox(alice.id, { address: "reader@example.com" });
  const folder = await db.folder.findFirstOrThrow({ where: { mailboxId: mailbox.id, kind: "inbox" } });
  const message = await db.message.create({
    data: {
      mailboxId: mailbox.id, folderId: folder.id, senderName: "Sender", senderEmail: "sender@example.com",
      recipientName: "Reader", recipientEmail: mailbox.address, subject: "Metadata", preview: "Text",
      body: ["Text"], receivedAt: new Date("2026-12-01T00:00:00Z"),
      attachments: [{ name: "archive.zip", contentType: "application/zip", sizeBytes: 2048 }],
    },
  });
  const legacy = await service.list(alice.id, { message: message.id });
  assert.deepEqual(legacy.selectedMessage?.to, []);
  assert.deepEqual(legacy.selectedMessage?.cc, []);
  assert.equal(legacy.selectedMessage?.bodyTruncated, false);
  assert.deepEqual(legacy.selectedMessage?.attachments, [
    { name: "archive.zip", contentType: "application/zip", sizeBytes: 2048, size: "2 KB" },
  ]);
  await db.message.update({ where: { id: message.id }, data: {
    to: [{ name: "Reader", email: mailbox.address }, { name: "Other", email: "other@example.com" }],
    cc: [{ name: "Copy", email: "copy@example.com" }], bodyTruncated: true,
  } });
  const detail = await service.list(alice.id, { message: message.id });
  assert.deepEqual(detail.selectedMessage?.to, [{ name: "Reader", email: mailbox.address }, { name: "Other", email: "other@example.com" }]);
  assert.deepEqual(detail.selectedMessage?.cc, [{ name: "Copy", email: "copy@example.com" }]);
  assert.equal(detail.selectedMessage?.bodyTruncated, true);
  assert.ok(detail.messages.every((row) => !("to" in row) && !("cc" in row) && !("bodyTruncated" in row)));
});
