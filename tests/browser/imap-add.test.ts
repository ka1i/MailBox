import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { browserWorkspace } from "../helpers/browser-workspace";
import { startImapServer } from "../helpers/imap-server";

const captures = ".superpowers/sdd/2026-12-02-mailbox-page-refinement";
test("full add form preserves failed drafts, commits connected retry once and clears secrets", async (t) => {
  const options = { authFailure: true };
  const fixture = await startImapServer(options); t.after(() => fixture.close());
  const { page, db, user, origin, getOutput } = await browserWorkspace(t, { childEnv: {
    IMAP_ALLOWED_HOSTS: "localhost", MAILBOX_TEST_IMAP_PORT: String(fixture.port),
    NODE_EXTRA_CA_CERTS: resolve("tests/fixtures/imap-tls/certificate.crt"),
    NODE_OPTIONS: `--import=${resolve("tests/helpers/imap-tls-preload.mjs")}`,
  } });
  await page.goto(`${origin}/settings/mailboxes`);
  await page.getByRole("button", {name:"QQ 邮箱",exact:true}).click();
  const form = page.getByRole("form", { name: "添加邮箱", exact: true });
  await form.getByText("服务器设置", { exact: true }).click();
  await form.getByLabel("服务器主机名").waitFor({ timeout: 1500 });
  assert.equal(await form.getByRole("button").count(), 1);
  await form.getByLabel("邮箱地址").fill("Élodie@EXAMPLE.COM");
  await form.getByLabel("显示名称").fill("旅行");
  await form.getByLabel("服务器主机名").fill("localhost");
  await form.getByLabel("远程登录名").fill("IndependentLogin");
  assert.equal(await form.getByLabel("服务器主机名").inputValue(), "localhost");
  assert.equal(await form.getByLabel("远程登录名").inputValue(), "IndependentLogin");
  await page.screenshot({ path: `${captures}/add-desktop.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: `${captures}/add-mobile390.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: `${captures}/add-dark.png`, fullPage: true });
  await page.emulateMedia({ colorScheme: "light" });
  const secret = "new-add-authorization-marker";
  const responses: Promise<string>[] = [];
  page.on("response", (response) => { if (response.url().startsWith(origin) && /text\/|json/.test(response.headers()["content-type"] ?? "")) responses.push(response.text().catch(() => "")); });
  await form.getByLabel("授权码或应用密码").fill(secret);
  await form.getByRole("button", { name: "添加并连接", exact: true }).click();
  await form.getByText("认证失败，请检查远程登录名和授权码。", { exact: true }).waitFor();
  assert.equal(await form.getByLabel("授权码或应用密码").inputValue(), "");
  assert.equal(await page.getByRole("heading", {name:"QQ 邮箱",exact:true}).count(), 1);
  assert.equal(await form.getByLabel("邮箱地址").inputValue(), "Élodie@EXAMPLE.COM");
  assert.equal(await form.getByLabel("显示名称").inputValue(), "旅行");
  assert.equal(await form.getByLabel("服务器主机名").inputValue(), "localhost");
  assert.equal(await form.getByLabel("远程登录名").inputValue(), "IndependentLogin");
  assert.equal(await db.mailbox.count(), 0); assert.equal(await db.folder.count(), 0); assert.equal(await db.imapConnection.count(), 0);
  await page.screenshot({ path: `${captures}/add-failure.png`, fullPage: true });
  options.authFailure = false;
  await form.getByLabel("授权码或应用密码").fill(secret);
  await form.getByRole("button", { name: "添加并连接", exact: true }).click();
  const section = page.getByRole("region", { name: "IMAP：élodie@example.com", exact: true });
  await section.getByText("已连接", { exact: true }).waitFor();
  await section.getByText("尚未同步", { exact: true }).waitFor();
  assert.equal(await db.mailbox.count({ where: { userId: user.id } }), 1);
  assert.equal(await db.folder.count(), 6); assert.equal(await db.imapConnection.count(), 1);
  const row = await db.imapConnection.findFirstOrThrow(); assert.ok(row.encryptedCredential); assert.equal(row.lastSuccessAt, null);
  await page.screenshot({ path: `${captures}/add-success.png`, fullPage: true });
  await page.getByRole("link", { name: "添加邮箱", exact: true }).click();
  await page.getByRole("button", {name:"QQ 邮箱",exact:true}).click();
  assert.equal(await form.getByLabel("邮箱地址").inputValue(), "");
  assert.equal(await form.getByLabel("授权码或应用密码").inputValue(), "");
  assert.doesNotMatch((await Promise.all(responses)).join(""), new RegExp(secret)); assert.doesNotMatch(getOutput(), new RegExp(secret));
});
