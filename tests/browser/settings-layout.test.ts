import assert from "node:assert/strict";
import { test } from "node:test";
import type { Locator, Page } from "playwright";
import { browserWorkspace } from "../helpers/browser-workspace";

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();
  assert.ok(box);
  return box;
}

async function noOverflow(page: Page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

test("settings navigation precedes a shared content grid and retains mailbox route semantics", async (t) => {
  const { page, origin } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/mailboxes`);
  const navigation = page.getByRole("navigation", { name: "设置导航" });
  const mailboxes = navigation.getByRole("link", { name: "邮箱管理" });
  for (const width of [390, 720, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const mailBox = await bounds(mailboxes);
    const heading = await bounds(page.getByRole("heading", { name: "邮箱管理", exact: true }));
    assert.ok(heading.y >= mailBox.y + mailBox.height, "category navigation precedes the page");
    assert.equal(await mailboxes.getAttribute("aria-current"), "page");
    assert.equal(await navigation.getByRole("link", { name: "返回邮箱" }).getAttribute("href"), "/inbox");
    await noOverflow(page);
  }
  assert.equal(await page.getByRole("button", { name: /切换主题/ }).isVisible(), true);
  await page.getByRole("link", { name: "跳过导航，进入设置" }).focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("main").evaluate(node => node === document.activeElement), true);
});

test("settings fields use focus-safe type on mobile and coarse pointers and readable desktop type", async (t) => {
  const { page, origin } = await browserWorkspace(t);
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
        for (const input of await target.getByRole("form", { name: "添加邮箱", exact: true }).locator("input:not([type=hidden])").all()) {
          assert.equal(await input.evaluate(node => getComputedStyle(node).fontSize), scenario.fontSize, "mailbox input type");
        }
      } finally {
        await context.close();
      }
    });
  }
});
