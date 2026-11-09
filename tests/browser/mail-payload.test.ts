import assert from "node:assert/strict";
import { test } from "node:test";
import { MailboxService } from "../../src/lib/mail/service";
import { browserWorkspace } from "../helpers/browser-workspace";

test("selecting another message transfers only its body to the reading pane", async (t) => {
  const { db, origin, page, user } = await browserWorkspace(t);
  const mailbox = await new MailboxService(db).createMailbox(user.id, { address: "payload@example.com" });
  const folder = await db.folder.findUniqueOrThrow({
    where: { mailboxId_kind: { mailboxId: mailbox.id, kind: "inbox" } },
  });
  const messages = Array.from({ length: 50 }, (_, index) => ({
    id: `mail-${index}`,
    mailboxId: mailbox.id,
    folderId: folder.id,
    senderName: "Sender",
    senderEmail: "sender@example.com",
    recipientName: "Reader",
    recipientEmail: mailbox.address,
    receivedAt: new Date(2026, 0, index + 1),
    subject: `Subject ${index}`,
    preview: "Preview",
    body: [`body-marker-${index}/${"x".repeat(32 * 1024)}`],
  }));
  await db.message.createMany({ data: messages });
  await page.goto(origin + "/inbox");
  const selection = page.waitForResponse((response) =>
    new URL(response.url()).searchParams.get("message") === "mail-48" &&
    response.headers()["content-type"]?.includes("text/x-component")
  );
  await page.getByRole("button", { name: /Subject 48$/ }).click();
  await page.locator("#mail-reader").getByRole("heading", { name: "Subject 48" }).waitFor();
  const payload = await (await selection).text();
  assert.deepEqual([...new Set(payload.match(/body-marker-\d+\//g))], ["body-marker-48/"]);
});

test("reader preserves plain text, empty-name avatars and repeated attachment names", async (t) => {
  const { db, origin, page, user } = await browserWorkspace(t);
  const mailbox = await new MailboxService(db).createMailbox(user.id, { address: "reader@example.com" });
  const folder = await db.folder.findUniqueOrThrow({ where: { mailboxId_kind: { mailboxId: mailbox.id, kind: "inbox" } } });
  await db.message.create({ data: { mailboxId: mailbox.id, folderId: folder.id, senderName: "", senderEmail: "sender@example.com", recipientName: "First", recipientEmail: "first@example.com", subject: "Complete metadata", preview: "plain", body: ["line one\nline two <script>literal</script>"], attachments: [{ name: "same-name", size: "123 B" }, { name: "same-name", size: "2 KB" }], receivedAt: new Date() } });
  await page.goto(origin + "/inbox");
  const reader = page.locator("#mail-reader");
  await reader.getByText("Complete metadata", { exact: true }).waitFor();
  assert.equal(await reader.locator('[data-slot="avatar-fallback"]').innerText(), "s");
  assert.equal(await reader.getByRole("listitem").count(), 2);
  const body = reader.getByText("line one\nline two <script>literal</script>", { exact: true });
  assert.equal(await body.evaluate((node) => getComputedStyle(node).whiteSpace), "pre-wrap");
  assert.equal(await reader.locator("script").count(), 0);
  await page.screenshot({ path: ".superpowers/sdd/2026-12-02-mailbox-page-refinement/reader-regression.png", fullPage: true });
});
