import assert from "node:assert/strict";
import { test } from "node:test";
import { browserWorkspace } from "../helpers/browser-workspace";
import { MailboxService } from "../../src/lib/mail/service";

test("mail toolbar exposes only implemented actions at every layout width", async (t) => {
  const { page, db, user, origin } = await browserWorkspace(t);
  const mailbox = await new MailboxService(db).createMailbox(user.id, { address: "reader@example.com" });
  const inbox = await db.folder.findUniqueOrThrow({
    where: { mailboxId_kind: { mailboxId: mailbox.id, kind: "inbox" } },
  });
  await db.message.create({ data: {
    mailboxId: mailbox.id, folderId: inbox.id,
    senderName: "Sender", senderEmail: "sender@example.com",
    recipientName: "Reader", recipientEmail: mailbox.address,
    subject: "Toolbar test", preview: "", body: ["Test body"], receivedAt: new Date(),
  } });
  await page.goto(`${origin}/inbox?mailbox=${mailbox.id}`);
  const toolbar = page.getByRole("group", { name: "邮件搜索与操作", exact: true });
  const more = toolbar.getByRole("button", { name: "更多邮件操作", exact: true });
  await more.waitFor();
  for (const width of [320, 520, 800]) {
    await toolbar.evaluate((element, width) => {
      element.style.flex = `0 0 ${width}px`;
    }, width);
    await page.waitForFunction((width) => {
      const toolbar = document.querySelector('[aria-label="邮件搜索与操作"]');
      return toolbar?.getBoundingClientRect().width === width;
    }, width);
    for (const name of ["回复", "回复全部", "转发", "稍后处理"]) {
      assert.equal(await toolbar.getByRole("button", { name, exact: true }).count(), 0, name);
    }
    await more.click();
    const menu = page.getByRole("menu", { name: "更多邮件操作", exact: true });
    await menu.waitFor();
    for (const name of ["回复", "回复全部", "转发", "稍后处理", "添加标签", "静音会话"]) {
      assert.equal(await menu.getByRole("menuitem", { name, exact: true }).count(), 0, name);
    }
    for (const name of ["归档邮件", "移至垃圾邮件", "移至垃圾箱"]) {
      const action = width < 400 || (width < 704 && name === "移至垃圾邮件")
        ? menu.getByRole("menuitem", { name, exact: true })
        : toolbar.getByRole("button", { name, exact: true });
      assert.equal(await action.isVisible(), true, `${width}: ${name}`);
      assert.equal(await action.isEnabled(), true, `${width}: ${name}`);
    }
    assert.equal(await menu.getByRole("menuitem", { name: "标记为已读", exact: true }).isEnabled(), true);
    assert.equal(await menu.getByRole("menuitem", { name: "添加星标", exact: true }).isEnabled(), true);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
  }
});
