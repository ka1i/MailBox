import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir } from "node:fs/promises";
import { browserWorkspace } from "../helpers/browser-workspace";

test("empty mailbox manager goes straight to the add task", async (t) => {
  const { page, origin } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/mailboxes`);
  await page.getByRole("group", { name: "选择邮箱提供商" }).waitFor();
  assert.equal(await page.getByRole("navigation", { name: "邮箱账号" }).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "添加邮箱", exact: true }).count(), 1);
  assert.equal(await page.getByRole("heading", { name: "选择邮箱提供商" }).count(), 0);
});

test("provider entry focuses address and local back restores its row without changing history", async (t) => {
  const { page, origin } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/mailboxes?add=1`);
  const url = page.url();
  const historyLength = await page.evaluate(() => history.length);
  for (const name of ["iCloud", "QQ 邮箱", "其他邮箱"]) {
    const row = page.getByRole("button", { name, exact: true });
    await row.focus();
    await page.keyboard.press("Enter");
    const address = page.getByLabel("邮箱地址", { exact: true });
    await address.waitFor();
    assert.equal(await address.evaluate(node => node === document.activeElement), true);
    await page.getByRole("button", { name: "返回提供商" }).click();
    assert.equal(await row.evaluate(node => node === document.activeElement), true);
    assert.equal(page.url(), url);
    assert.equal(await page.evaluate(() => history.length), historyLength);
  }
});

for (const field of ["服务器主机名", "远程登录名"]) test(`invalid collapsed ${field} is revealed and focused`, async (t) => {
  const { page, origin, db } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/mailboxes?add=1`);
  await page.getByRole("button", { name: "QQ 邮箱", exact: true }).click();
  const form = page.getByRole("form", { name: "添加邮箱", exact: true });
  await form.getByLabel("邮箱地址").fill("alice@qq.com");
  assert.equal(await form.getByLabel(field).isVisible(), false);
  await form.getByText("服务器设置", { exact: true }).click();
  await form.getByLabel(field).fill("");
  await form.getByText("服务器设置", { exact: true }).click();
  await form.getByLabel("授权码或应用密码").fill("local-only-marker");
  await form.getByRole("button", { name: "添加并连接", exact: true }).click();
  await form.getByLabel(field).waitFor({ state: "visible" });
  assert.equal(await form.getByLabel(field).evaluate(node => node === document.activeElement), true);
  assert.equal(await db.mailbox.count(), 0);
});

test("server feedback opens the collapsed settings and preserves ordinary drafts", async (t) => {
  const { page, origin } = await browserWorkspace(t, { childEnv: { IMAP_ALLOWED_HOSTS: "localhost" } });
  await page.goto(`${origin}/settings/mailboxes?add=1`);
  await page.getByRole("button", { name: "QQ 邮箱", exact: true }).click();
  const form = page.getByRole("form", { name: "添加邮箱", exact: true });
  await form.getByLabel("邮箱地址").fill("alice@qq.com");
  await form.getByLabel("显示名称").fill("Ordinary draft");
  await form.getByLabel("授权码或应用密码").fill("local-only-marker");
  await form.getByRole("button", { name: "添加并连接", exact: true }).click();
  await form.getByRole("alert").waitFor();
  assert.equal(await form.getByLabel("服务器主机名").isVisible(), true);
  assert.equal(await form.getByLabel("服务器主机名").evaluate(node => node === document.activeElement), true);
  assert.equal(await form.getByLabel("显示名称").inputValue(), "Ordinary draft");
  assert.equal(await form.getByLabel("授权码或应用密码").inputValue(), "");
});

test("responsive mailbox surfaces preserve long identities, deep links, and 200 percent reflow", async (t) => {
  const { page: initialPage, origin, db, user } = await browserWorkspace(t);
  let page = initialPage;
  const captureRoot = ".superpowers/sdd/2026-12-02-mailbox-page-refinement";
  const theme = async (value: "浅色" | "深色") => {
    await page.getByRole("button", { name: /切换主题/ }).click();
    await page.getByRole("menuitemradio", { name: value, exact: true }).click();
    await page.waitForFunction(dark => document.documentElement.classList.contains("dark") === dark, value === "深色");
  };
  const capture = async (name: string) => {
    await page.locator("img:visible").evaluateAll(async nodes => { await Promise.all(nodes.map(node => (node as HTMLImageElement).decode())); });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name);
    const screenshot = await page.screenshot({ path: `${captureRoot}/${name}.png`, fullPage: true, animations: "disabled" });
    if (name.includes("200-percent")) assert.equal(screenshot.readUInt32BE(16), 1440);
  };
  await page.goto(`${origin}/settings/mailboxes`);
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const value of ["浅色", "深色"] as const) {
      await theme(value);
      const label = value === "浅色" ? "light" : "dark";
      await capture(`empty-${width}-${label}`);
      await page.getByRole("button", { name: "iCloud", exact: true }).click();
      await page.getByLabel("邮箱地址", { exact: true }).fill("long.person.with.multiple.roles@icloud.com");
      await capture(`icloud-${width}-${label}`);
      await page.getByRole("button", { name: "返回提供商" }).click();
    }
  }
  const address = "long.person.with.multiple.roles@organization.example.com";
  const first = await db.mailbox.create({ data: { userId: user.id, address, name: "同名工作邮箱 · 跨部门项目与客户服务" } });
  const second = await db.mailbox.create({ data: { userId: user.id, address: "support@organization.example.com", name: first.name } });
  await db.imapConnection.create({ data: { mailboxId: first.id, host: "imap.organization.example.com", login: "independent.login@organization.example.com", encryptedCredential: "display-only-fixture" } });
  await page.goto(`${origin}/settings/mailboxes?mailbox=invalid`);
  await page.getByRole("region", { name: `IMAP：${address}`, exact: true }).waitFor();
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const value of ["浅色", "深色"] as const) {
      await theme(value);
      await capture(`detail-${width}-${value === "浅色" ? "light" : "dark"}`);
    }
  }
  await page.setViewportSize({ width: 390, height: 900 });
  const selector = page.getByRole("combobox", { name: "选择邮箱账号" });
  assert.deepEqual(await selector.locator("option").allTextContents(), [`${first.name}（${address}）`, `${second.name}（${second.address}）`]);
  await selector.selectOption(second.id);
  await page.getByRole("region", { name: `IMAP：${second.address}`, exact: true }).waitFor();
  await page.goto(`${origin}/settings/mailboxes?add=1`);
  await page.getByRole("group", { name: "选择邮箱提供商" }).waitFor();
  // A dedicated 720 CSS-pixel context at 2× pixel density reproduces the
  // reflow of a 1440px desktop at 200% zoom, without changing browser UI zoom.
  const zoomContext = await page.context().browser()!.newContext({
    storageState: await page.context().storageState(),
    viewport: { width: 720, height: 450 }, deviceScaleFactor: 2,
  });
  page = await zoomContext.newPage();
  await page.goto(`${origin}/settings/mailboxes?add=1`);
  assert.deepEqual(await page.evaluate(() => [innerWidth, devicePixelRatio]), [720, 2]);
  for (const value of ["浅色", "深色"] as const) {
    await theme(value);
    await capture(`add-200-percent-${value === "浅色" ? "light" : "dark"}`);
    await page.getByRole("button", { name: "其他邮箱", exact: true }).click();
    assert.equal(await page.getByLabel("服务器主机名").isVisible(), true);
    await capture(`other-200-percent-${value === "浅色" ? "light" : "dark"}`);
    await page.getByRole("button", { name: "返回提供商" }).click();
  }
  await zoomContext.close();
});

for (const provider of ["QQ 邮箱", "其他邮箱"]) test(`native validation explains and clears missing server fields for ${provider}`, async (t) => {
  const { page, origin, db } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/mailboxes?add=1`);
  await page.getByRole("button", { name: provider, exact: true }).click();
  const form = page.getByRole("form", { name: "添加邮箱", exact: true });
  const host = form.getByLabel("服务器主机名");
  const login = form.getByLabel("远程登录名");
  await form.getByLabel("邮箱地址").fill("alice@example.com");
  await form.getByLabel("授权码或应用密码").fill("native-validation-fixture");
  if (provider === "QQ 邮箱") await form.getByText("服务器设置", { exact: true }).click();
  assert.equal(await host.isVisible(), true);
  await host.fill("");
  await login.fill("");
  if (provider === "QQ 邮箱") await form.getByText("服务器设置", { exact: true }).click();
  await form.evaluate(node => {
    const observed: { field: string; nativeFeedbackCancelled: boolean; message: string }[] = [];
    Object.assign(node, { observedInvalid: observed });
    node.addEventListener("invalid", event => {
      const input = event.target as HTMLInputElement;
      // Inspect after all handlers have run: cancelling invalid suppresses the
      // browser's visible, field-associated validation explanation.
      queueMicrotask(() => observed.push({ field: input.name, nativeFeedbackCancelled: event.defaultPrevented, message: input.validationMessage }));
    }, true);
  });
  await form.getByRole("button", { name: "添加并连接", exact: true }).click();
  assert.equal(await host.isVisible(), true);
  assert.equal(await host.evaluate(node => node === document.activeElement), true);
  const observed = await form.evaluate(node => (node as HTMLFormElement & { observedInvalid: { field: string; nativeFeedbackCancelled: boolean; message: string }[] }).observedInvalid);
  assert.deepEqual(observed.map(entry => entry.field), ["host", "login"]);
  assert.ok(observed.every(entry => !entry.nativeFeedbackCancelled && entry.message.length > 0), "native field explanations must remain available");
  assert.equal(await db.mailbox.count(), 0);

  await host.fill("localhost");
  assert.equal(await host.evaluate((node: HTMLInputElement) => node.validationMessage), "");
  await form.getByRole("button", { name: "添加并连接", exact: true }).click();
  assert.equal(await login.evaluate(node => node === document.activeElement), true);
  assert.ok(await login.evaluate((node: HTMLInputElement) => node.validationMessage.length > 0));
  await login.fill("independent-login");
  assert.equal(await login.evaluate((node: HTMLInputElement) => node.validationMessage), "");
  assert.equal(await form.evaluate((node: HTMLFormElement) => node.checkValidity()), true);
  assert.equal(await db.mailbox.count(), 0);
});

const screenshots=".superpowers/sdd/2026-12-02-mailbox-page-refinement";
test('password provider list, back/reset, mobile and dark themes',async t=>{
 const f=await browserWorkspace(t);
 await f.page.goto(`${f.origin}/settings/mailboxes?add=1`);
 const setTheme=async(theme:'浅色'|'深色')=>{
  await f.page.getByRole('button',{name:/切换主题/}).click();
  await f.page.getByRole('menuitemradio',{name:theme,exact:true}).click();
  await f.page.waitForFunction(dark=>document.documentElement.classList.contains('dark')===dark,theme==='深色');
 };
 const list=f.page.getByRole('group',{name:'选择邮箱提供商'});
 await list.waitFor();
 assert.deepEqual(await list.getByRole('button').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label'))),['iCloud','网易 163','网易 126','QQ 邮箱','其他邮箱']);
 await mkdir(screenshots,{recursive:true});
 const checkBrands=async()=>{
  const visible=list.locator('img:visible');
  for(const logo of await visible.all()){
   await logo.evaluate((image:HTMLImageElement)=>image.decode());
   const info=await logo.evaluate((image:HTMLImageElement)=>({local:new URL(image.currentSrc).origin===location.origin,width:image.naturalWidth,height:image.naturalHeight,rect:image.getBoundingClientRect().toJSON(),alt:image.alt}));
   assert.equal(info.local,true);assert.equal(info.alt,'');assert.ok(info.width>0 && info.height>0);assert.ok(Math.abs(info.rect.width/info.rect.height-info.width/info.height)<0.07);
  }
 };
 await checkBrands();
 await f.page.screenshot({path:`${screenshots}/providers-desktop.png`,fullPage:true,animations:"disabled"});
 await setTheme('深色');
 await checkBrands();
 await f.page.screenshot({path:`${screenshots}/providers-desktop-dark.png`,fullPage:true,animations:"disabled"});
 await setTheme('浅色');
 await f.page.getByRole('button',{name:'iCloud',exact:true}).focus();
 await f.page.keyboard.press('Enter');
 await f.page.getByRole('button',{name:'返回提供商'}).click();
 await f.page.getByRole('button',{name:'iCloud',exact:true}).click();
 await f.page.getByLabel('邮箱地址',{exact:true}).fill('alice@icloud.com');
 await f.page.getByText('服务器设置',{exact:true}).click();
 assert.equal(await f.page.getByLabel('服务器主机名',{exact:true}).inputValue(),'imap.mail.me.com');
 assert.equal(await f.page.getByLabel('远程登录名',{exact:true}).inputValue(),'alice');
 await f.page.getByText('App 专用密码',{exact:false}).first().waitFor();
 await f.page.getByLabel('远程登录名',{exact:true}).fill('independent-login');
 await f.page.getByLabel('邮箱地址',{exact:true}).fill('changed@icloud.com');
 assert.equal(await f.page.getByLabel('远程登录名',{exact:true}).inputValue(),'independent-login');
 await f.page.screenshot({path:`${screenshots}/icloud-desktop.png`,fullPage:true,animations:"disabled"});
 await f.page.getByRole('button',{name:'返回提供商'}).click();
 await f.page.getByRole('button',{name:'QQ 邮箱',exact:true}).click();
 await f.page.getByLabel('授权码或应用密码',{exact:true}).fill('private-draft');
 await f.page.getByRole('button',{name:'返回提供商'}).click();
 await f.page.getByRole('button',{name:'QQ 邮箱',exact:true}).click();
 assert.equal(await f.page.getByLabel('授权码或应用密码',{exact:true}).inputValue(),'');
 await f.page.getByRole('button',{name:'返回提供商'}).click();
 await f.page.setViewportSize({width:390,height:844});
 await checkBrands();
 await f.page.screenshot({path:`${screenshots}/providers-mobile.png`,fullPage:true,animations:"disabled"});
 assert.equal(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await f.page.emulateMedia({colorScheme:'dark'});
 await setTheme('深色');
 await checkBrands();
 await f.page.screenshot({path:`${screenshots}/providers-dark.png`,fullPage:true,animations:"disabled"});
 await f.page.getByRole('button',{name:'iCloud',exact:true}).click();
 await f.page.screenshot({path:`${screenshots}/icloud-mobile-dark.png`,fullPage:true,animations:"disabled"});
 await setTheme('浅色');
 await f.page.screenshot({path:`${screenshots}/icloud-mobile-light.png`,fullPage:true,animations:"disabled"});
 await f.page.getByRole('button',{name:'返回提供商'}).click();
});

test('iCloud submits official TLS host and independent login through real IMAP verification before atomic save',async t=>{
 const {resolve}=await import('node:path');const {startImapServer}=await import('../helpers/imap-server');
 const fixture=await startImapServer();t.after(()=>fixture.close());
 const f=await browserWorkspace(t,{childEnv:{IMAP_ALLOWED_HOSTS:'imap.mail.me.com',MAILBOX_TEST_IMAP_PORT:String(fixture.port),NODE_EXTRA_CA_CERTS:resolve('tests/fixtures/imap-tls/certificate.crt'),NODE_OPTIONS:`--import=${resolve('tests/helpers/imap-tls-preload.mjs')}`}});
 await f.page.goto(`${f.origin}/settings/mailboxes?add=1`);await f.page.getByRole('button',{name:'iCloud',exact:true}).click();
 await f.page.getByLabel('邮箱地址',{exact:true}).fill('alice@icloud.com');await f.page.getByText('服务器设置',{exact:true}).click();await f.page.getByLabel('远程登录名',{exact:true}).fill('independent-apple-login');await f.page.getByLabel('授权码或应用密码',{exact:true}).fill('test-only-app-password');await f.page.getByRole('button',{name:'添加并连接',exact:true}).click();
 await f.page.getByText('已连接',{exact:true}).waitFor();
 const row=await f.db.imapConnection.findFirstOrThrow();assert.equal(row.host,'imap.mail.me.com');assert.equal(row.login,'independent-apple-login');assert.equal(await f.db.folder.count(),6);assert.ok(fixture.commands.some(command=>command.startsWith('LOGIN ')));assert.doesNotMatch(await f.page.content(),/test-only-app-password/);assert.doesNotMatch(f.getOutput(),/test-only-app-password/);
});
