import assert from "node:assert/strict";
import { test } from "node:test";
import { browserWorkspace } from "../helpers/browser-workspace";
import { MailboxService } from "../../src/lib/mail/service";

test("adding a mailbox retains a rejected draft and clears it after a Unicode address succeeds", async (t) => {
  const { page, db, user, origin } = await browserWorkspace(t);
  await new MailboxService(db).createMailbox(user.id, { address: "work@example.com" });
  await page.goto(`${origin}/settings/mailboxes`);
  const form = page.getByRole("form", { name: "添加邮箱", exact: true });
  const address = form.getByLabel("邮箱地址");
  const name = form.getByLabel("显示名称");
  const save = form.getByRole("button", { name: "添加邮箱" });

  await address.fill("WORK@example.com");
  await name.fill("旅行");
  await save.click();
  await form.getByText("此邮箱已添加。", { exact: true }).waitFor();
  assert.equal(await address.inputValue(), "WORK@example.com");
  assert.equal(await name.inputValue(), "旅行");

  for (const invalidAddress of ["mailto:alice@example.com", "alice@example..com"]) {
    await address.fill(invalidAddress);
    await Promise.all([
      page.waitForResponse((response) =>
        response.url() === `${origin}/settings/mailboxes` && response.request().method() === "POST"),
      save.click(),
    ]);
    await save.waitFor();
    assert.equal(await form.getByRole("alert").innerText(), "请填写有效的邮箱地址，名称不超过 80 个字符。");
    assert.equal(await address.inputValue(), invalidAddress);
    assert.equal(await name.inputValue(), "旅行");
    assert.equal(await db.mailbox.count({ where: { userId: user.id, address: invalidAddress } }), 0);
  }

  await address.fill("Élodie@EXAMPLE.COM");
  assert.ok(await address.evaluate((input: HTMLInputElement) => input.validity.valid));
  await save.click();
  await form.getByText("邮箱已添加。", { exact: true }).waitFor();
  assert.equal(await address.inputValue(), "");
  assert.equal(await name.inputValue(), "");
  const mailbox = await db.mailbox.findUniqueOrThrow({
    where: { userId_address: { userId: user.id, address: "élodie@example.com" } },
  });
  assert.equal(mailbox.name, "旅行");
});

test("editing a mailbox retains a rejected name and shows the stored name after retry", async (t) => {
  const { page, db, user, origin } = await browserWorkspace(t);
  const mailbox = await new MailboxService(db).createMailbox(user.id, { address: "edit@example.com", name: "旧名称" });
  await page.goto(`${origin}/settings/mailboxes`);
  const form = page.getByRole("form", { name: "编辑邮箱：edit@example.com" });
  const name = form.getByLabel("显示名称");
  const save = form.getByRole("button", { name: "保存名称" });

  // Exercise the server's length check independently of the browser's input limit.
  const rejected = "长".repeat(81);
  await name.evaluate((input: HTMLInputElement, value) => { input.value = value; }, rejected);
  await save.click();
  await form.getByRole("alert").waitFor();
  assert.equal(await name.inputValue(), rejected);
  assert.equal((await db.mailbox.findUniqueOrThrow({ where: { id: mailbox.id } })).name, "旧名称");

  await name.fill("  新名称  ");
  await save.click();
  await form.getByText("邮箱名称已保存。").waitFor();
  assert.equal(await name.inputValue(), "新名称");
  assert.equal((await db.mailbox.findUniqueOrThrow({ where: { id: mailbox.id } })).name, "新名称");
});
