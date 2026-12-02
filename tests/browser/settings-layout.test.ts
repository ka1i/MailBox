import assert from "node:assert/strict";
import { test } from "node:test";
import type { Locator, Page } from "playwright";
import { TOTP } from "otpauth";
import { AuthService } from "../../src/lib/auth/service";
import { browserWorkspace } from "../helpers/browser-workspace";

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();
  assert.ok(box);
  return box;
}

async function noOverflow(page: Page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

test("settings category links stay horizontal above a shared content grid and retain route semantics", async (t) => {
  const { page, origin } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/mailboxes`);
  const navigation = page.getByRole("navigation", { name: "设置导航" });
  const mailboxes = navigation.getByRole("link", { name: "邮箱管理" });
  const account = navigation.getByRole("link", { name: "账户与安全" });
  for (const width of [390, 720, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const mailBox = await bounds(mailboxes);
    const accountBox = await bounds(account);
    const heading = await bounds(page.getByRole("heading", { name: "邮箱管理", exact: true }));
    assert.ok(Math.abs(mailBox.y - accountBox.y) < 1, "categories share a row");
    assert.ok(heading.y >= mailBox.y + mailBox.height, "category navigation precedes the page");
    assert.equal(await mailboxes.getAttribute("aria-current"), "page");
    assert.equal(await navigation.getByRole("link", { name: "返回邮箱" }).getAttribute("href"), "/inbox");
    await noOverflow(page);
  }
  await account.click();
  await page.waitForURL("**/settings/account");
  assert.equal(await account.getAttribute("aria-current"), "page");
  assert.equal(await mailboxes.getAttribute("aria-current"), null);
  assert.equal(await page.getByRole("button", { name: /切换主题/ }).isVisible(), true);
  await page.getByRole("link", { name: "跳过导航，进入设置" }).focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("main").evaluate(node => node === document.activeElement), true);
});

test("empty and existing-account addition share the heading alignment and a bounded single task", async (t) => {
  const { page, origin, db, user } = await browserWorkspace(t);
  for (const existing of [false, true]) {
    if (existing) await db.mailbox.create({ data: { userId: user.id, address: "existing@example.com" } });
    await page.goto(`${origin}/settings/mailboxes?add=1`);
    const providers = page.getByRole("group", { name: "选择邮箱提供商" });
    await providers.waitFor();
    const heading = await bounds(page.getByRole("heading", { name: "邮箱管理", exact: true }));
    const rows = await bounds(providers);
    const main = await bounds(page.locator("main"));
    assert.ok(Math.abs(main.width - 880) < 1, "desktop content is 880px wide");
    assert.ok(Math.abs(main.x - 280) < 1, "desktop content is centered once");
    assert.ok(Math.abs(heading.x - rows.x) < 1, "task aligns with the page heading");
    assert.ok(Math.abs(rows.width - 560) < 1, "addition has a 560px form measure");
    assert.equal(await page.getByRole("navigation", { name: "邮箱账号" }).count(), 0);
    for (const row of await providers.getByRole("button").all()) {
      const box = await bounds(row);
      assert.ok(box.height >= 52 && box.height <= 56, "provider rows retain usable density");
    }
    await page.getByRole("button", { name: "其他邮箱", exact: true }).click();
    assert.ok(Math.abs((await bounds(page.getByLabel("邮箱地址", { exact: true }))).width - 560) < 1);
    if (existing) {
      await page.getByRole("link", { name: "返回已添加的邮箱" }).click();
      await page.getByRole("region", { name: "IMAP：existing@example.com", exact: true }).waitFor();
    }
  }
});

test("account switching adapts to content width and preserves duplicate-name identities and deep links", async (t) => {
  const { page, origin, db, user } = await browserWorkspace(t);
  const name = "同名工作邮箱 · 跨部门项目与客户服务";
  const first = await db.mailbox.create({ data: { userId: user.id, name, address: "long.person.with.multiple.roles@organization.example.com" } });
  const second = await db.mailbox.create({ data: { userId: user.id, name, address: "support@organization.example.com" } });
  await page.goto(`${origin}/settings/mailboxes?mailbox=${first.id}`);
  const selector = page.getByRole("combobox", { name: "选择邮箱账号" });
  const accounts = page.getByRole("navigation", { name: "邮箱账号", exact: true });
  for (const width of [390, 720, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await selector.isVisible(), width < 1440);
    assert.equal(await accounts.isVisible(), width === 1440);
    await noOverflow(page);
  }
  const firstLink = accounts.getByRole("link").filter({ hasText: first.address });
  assert.equal(await firstLink.getAttribute("aria-current"), "page");
  assert.equal(await firstLink.getByText(first.address, { exact: true }).evaluate(node => node.scrollWidth <= node.clientWidth), true, "full address wraps within the account list");
  await accounts.getByRole("link").filter({ hasText: second.address }).click();
  await page.getByRole("region", { name: `IMAP：${second.address}`, exact: true }).waitFor();
  for (const contentWidth of [720, 719]) {
    await page.locator("main").evaluate((node, width) => { node.style.width = `${width}px`; }, contentWidth);
    assert.equal(await selector.isVisible(), contentWidth < 720, "switching depends on content width");
    assert.equal(await accounts.isVisible(), contentWidth >= 720);
  }
  await selector.selectOption(first.id);
  await page.getByRole("region", { name: `IMAP：${first.address}`, exact: true }).waitFor();
  assert.deepEqual(await selector.locator("option").allTextContents(), [`${name}（${first.address}）`, `${name}（${second.address}）`]);
  await page.getByRole("link", { name: "添加邮箱", exact: true }).click();
  await page.waitForURL("**/settings/mailboxes?add=1");
  await page.getByRole("group", { name: "选择邮箱提供商" }).waitFor();
});

test("security uses readable bounds and mobile controls remain usable", async (t) => {
  const { page, origin, db, user, password: currentPassword } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/account`);
  const password = page.getByRole("form", { name: "修改密码", exact: true });
  await password.waitFor();
  assert.ok(Math.abs((await bounds(password)).width - 560) < 1);
  assert.ok(Math.abs((await bounds(page.locator("main > div"))).width - 640) < 1);
  for (const width of [320, 390, 720, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const input of await password.locator("input:not([type=hidden])").all()) assert.equal(await input.isVisible(), true);
    assert.equal(await page.getByLabel("当前密码", { exact: true }).count(), 2);
    await noOverflow(page);
  }
  await page.locator("#enroll-password").fill(currentPassword);
  await page.getByRole("button", { name: "设置两步验证" }).click();
  await page.getByText("无法扫码？手动输入密钥").click();
  const secret = await page.locator("details code").innerText();
  await page.locator("#enroll-code").fill(new TOTP({ secret }).generate());
  await page.getByRole("button", { name: "验证并开启" }).click();
  await page.getByRole("region", { name: "恢复码" }).waitFor();
  const auth = new AuthService(db);
  const login = await auth.startLogin(user.username, currentPassword);
  assert.ok(login?.challenge);
  const recoveryCode = await page.getByRole("region", { name: "恢复码" }).getByRole("listitem").first().innerText();
  assert.ok(await auth.completeLogin(login.challenge.token, recoveryCode, true));
  await page.reload();
  await page.getByRole("button", { name: "重新生成恢复码" }).click();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of ["重新生成恢复码", "关闭两步验证", "退出其他会话"]) {
      assert.equal(await page.getByRole("button", { name, exact: true }).isVisible(), true);
    }
    assert.equal(await page.locator("#factor-password").isVisible(), true);
    await noOverflow(page);
  }
});


test("settings fields use focus-safe type on mobile and coarse pointers and readable desktop type", async (t) => {
  const { page, origin, db, user } = await browserWorkspace(t);
  const mailbox = await db.mailbox.create({ data: { userId: user.id, address: "type-check@example.com" } });
  for (const scenario of [
    { name: "mobile", width: 390, coarse: false, fontSize: "16px" },
    { name: "desktop fine pointer", width: 1440, coarse: false, fontSize: "14px" },
    { name: "desktop coarse pointer", width: 1440, coarse: true, fontSize: "16px" },
  ]) {
    await t.test(scenario.name, async () => {
      const context = await page.context().browser()!.newContext({
        storageState: await page.context().storageState(),
        viewport: { width: scenario.width, height: 900 },
        hasTouch: scenario.coarse,
      });
      try {
        const target = await context.newPage();
        await target.goto(`${origin}/settings/mailboxes?add=1`);
        assert.equal(await target.evaluate(() => matchMedia("(pointer: coarse)").matches), scenario.coarse);
        await target.getByRole("button", { name: "其他邮箱", exact: true }).click();
        for (const input of await target.getByRole("form", { name: "添加邮箱", exact: true }).locator("input:not([type=hidden])").all()) {
          assert.equal(await input.evaluate(node => getComputedStyle(node).fontSize), scenario.fontSize, "mailbox input type");
        }
        await target.goto(`${origin}/settings/mailboxes?mailbox=${mailbox.id}`);
        await target.locator("main").evaluate(node => { node.style.width = "min(100%, 680px)"; });
        const selector = target.getByRole("combobox", { name: "选择邮箱账号" });
        await selector.waitFor({ state: "visible" });
        assert.equal(await selector.evaluate(node => getComputedStyle(node).fontSize), scenario.fontSize, "native account selector type");
        const method = target.getByRole("combobox", { name: "连接方式" });
        assert.equal(await method.evaluate(node => getComputedStyle(node).fontSize), scenario.fontSize, "native connection selector type");
        await target.goto(`${origin}/settings/account`);
        const password = target.getByRole("form", { name: "修改密码", exact: true });
        await password.waitFor();
        for (const input of await password.locator("input:not([type=hidden])").all()) {
          assert.equal(await input.evaluate(node => getComputedStyle(node).fontSize), scenario.fontSize, "security input type");
        }
      } finally {
        await context.close();
      }
    });
  }
});
