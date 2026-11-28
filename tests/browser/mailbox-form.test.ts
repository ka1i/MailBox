import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { startImapServer } from "../helpers/imap-server";
import { browserWorkspace } from "../helpers/browser-workspace";
import { MailboxService } from "../../src/lib/mail/service";

test("adding a mailbox retains a rejected draft and clears it after a Unicode address succeeds", async (t) => {
  const fixture = await startImapServer(); t.after(() => fixture.close());
  const { page, db, user, origin } = await browserWorkspace(t, { childEnv: {
    IMAP_ALLOWED_HOSTS: "localhost", MAILBOX_TEST_IMAP_PORT: String(fixture.port),
    NODE_EXTRA_CA_CERTS: resolve("tests/fixtures/imap-tls/certificate.crt"),
    NODE_OPTIONS: `--import=${resolve("tests/helpers/imap-tls-preload.mjs")}`,
  } });
  await new MailboxService(db).createMailbox(user.id, { address: "work@example.com" });
  await page.goto(`${origin}/settings/mailboxes`);
  await page.getByRole("link", { name: "添加邮箱", exact: true }).click();
  await page.getByRole("button", {name:"其他邮箱",exact:true}).click();
  const form = page.getByRole("form", { name: "添加邮箱", exact: true });
  const address = form.getByLabel("邮箱地址");
  const name = form.getByLabel("显示名称");
  const save = form.getByRole("button", { name: "添加并连接" });

  await address.fill("WORK@example.com");
  await name.fill("旅行");
  await form.getByLabel("服务器主机名").fill("localhost");
  await form.getByLabel("授权码或应用密码").fill("fixture secret");
  await save.click();
  await form.getByText("此邮箱已添加。", { exact: true }).waitFor();
  assert.equal(await address.inputValue(), "WORK@example.com");
  assert.equal(await name.inputValue(), "旅行");

  for (const invalidAddress of ["mailto:alice@example.com", "alice@example..com"]) {
    await address.fill(invalidAddress);
    await form.getByLabel("授权码或应用密码").fill("fixture secret");
    await Promise.all([
      page.waitForResponse((response) =>
        response.url().startsWith(`${origin}/settings/mailboxes`) && response.request().method() === "POST"),
      save.click(),
    ]);
    await save.waitFor();
    assert.equal(await form.getByRole("alert").innerText(), "请填写有效的邮箱地址，名称不超过 80 个字符。");
    assert.equal(await address.inputValue(), invalidAddress);
    assert.equal(await name.inputValue(), "旅行");
    assert.equal(await db.mailbox.count({ where: { userId: user.id, address: invalidAddress } }), 0);
  }

  await address.fill("Élodie@EXAMPLE.COM");
  await form.getByLabel("授权码或应用密码").fill("fixture secret");
  assert.ok(await address.evaluate((input: HTMLInputElement) => input.validity.valid));
  await save.click();
  await page.getByRole("region", { name: "IMAP：élodie@example.com", exact: true }).getByText("已连接", { exact: true }).waitFor();
  await page.getByRole("link", { name: "添加邮箱", exact: true }).click();
  await page.getByRole("button", {name:"其他邮箱",exact:true}).click();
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
  await page.getByText("修改显示名称", { exact: true }).click();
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
