import assert from "node:assert/strict";
import { test } from "node:test";
import { TOTP } from "otpauth";
import { AccountService } from "../../src/lib/auth/account-service";
import { SESSION_COOKIE_NAME } from "../../src/lib/auth/session";
import { browserWorkspace } from "../helpers/browser-workspace";

test("two-factor settings show feedback for the latest operation", async (t) => {
  const { page, origin, password } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/account`);
  await page.locator("#enroll-password").fill(password);
  await page.getByRole("button", { name: "设置两步验证" }).click();
  await page.getByText("无法扫码？手动输入密钥").click();
  const secret = await page.locator("details code").innerText();
  await page.locator("#enroll-code").fill(new TOTP({ secret }).generate());
  await page.getByRole("button", { name: "验证并开启" }).click();
  const codes = page.getByRole("region", { name: "恢复码" });
  await codes.waitFor();

  await t.test("a failed export check can be retried without losing the current codes", async () => {
    const firstCode = await codes.getByRole("listitem").first().innerText();
    await page.route("**/settings/account/recovery-batch", (route) => route.abort("failed"));
    try {
      await codes.getByRole("button", { name: "下载恢复码" }).click();
      await codes.getByText("暂时无法核对恢复码，请重试。").waitFor();
    } finally {
      await page.unroute("**/settings/account/recovery-batch");
    }
    await codes.getByRole("button", { name: "重新核对" }).click();
    assert.equal(await codes.getByRole("listitem").first().innerText(), firstCode);
    const pendingDownload = page.waitForEvent("download");
    await codes.getByRole("button", { name: "下载恢复码" }).click();
    assert.equal((await pendingDownload).suggestedFilename(), "mailbox-recovery-codes.txt");
  });

  await t.test("a rejected clipboard write replaces a prior successful copy", async () => {
    await page.evaluate(() => {
      let attempts = 0;
      navigator.clipboard.write = async (items) => {
        await items[0].getType("text/plain");
        if (++attempts === 2) throw new DOMException("Permission denied", "NotAllowedError");
      };
    });
    const copy = codes.getByRole("button", { name: "复制恢复码" });
    const copied = codes.getByRole("button", { name: "已复制" });
    await copy.click();
    await copied.click();
    await codes.getByRole("alert").waitFor();
    assert.equal(await copy.isVisible(), true);
    await copy.click();
    await copied.waitFor();
    assert.equal(await codes.getByRole("alert").count(), 0);
  });

  await t.test("switching between disable and regenerate clears earlier feedback", async () => {
    const disable = page.getByRole("button", { name: "关闭两步验证", exact: true });
    const regenerate = page.getByRole("button", { name: "重新生成恢复码" });
    const code = await codes.getByRole("listitem").first().innerText();
    await disable.click();
    await page.locator("#factor-password").fill("incorrect password");
    await page.locator("#factor-code").fill(code);
    await page.getByRole("checkbox", { name: "使用恢复码" }).check();
    await page.getByRole("button", { name: "确认关闭" }).click();
    const error = page.getByText("当前密码不正确。", { exact: true });
    await error.waitFor();
    await regenerate.click();
    await page.locator("#factor-password").fill(password);
    await page.locator("#factor-code").fill(code);
    await page.getByRole("checkbox", { name: "使用恢复码" }).check();
    await page.getByRole("button", { name: "生成新恢复码" }).click();
    const success = page.getByText("恢复码已重新生成，旧恢复码已失效。", { exact: true });
    await success.waitFor();
    assert.equal(await error.count(), 0);
    await disable.click();
    assert.equal(await error.count(), 0);
    assert.equal(await success.count(), 0);
  });

  await t.test("the successful disable confirmation survives the enrollment form replacing management", async () => {
    await page.locator("#factor-password").fill(password);
    await page.locator("#factor-code").fill(await codes.getByRole("listitem").first().innerText());
    await page.getByRole("checkbox", { name: "使用恢复码" }).check();
    await page.getByRole("button", { name: "确认关闭" }).click();
    await page.getByRole("button", { name: "设置两步验证" }).waitFor();
    assert.equal(await page.getByRole("status").filter({ hasText: "两步验证已关闭，其他会话已退出。" }).count(), 1);
  });
});

test("open recovery panels track rotations in another tab and on another device", async (t) => {
  const { page, origin, password, db } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/account`);
  await page.locator("#enroll-password").fill(password);
  await page.getByRole("button", { name: "设置两步验证" }).click();
  await page.getByText("无法扫码？手动输入密钥").click();
  const secret = await page.locator("details code").innerText();
  await page.locator("#enroll-code").fill(new TOTP({ secret }).generate());
  await page.getByRole("button", { name: "验证并开启" }).click();
  const first = page.getByRole("region", { name: "恢复码" });
  const code = await first.getByRole("listitem").first().innerText();

  const otherTab = await page.context().newPage();
  await otherTab.goto(`${origin}/settings/account`);
  await otherTab.getByRole("button", { name: "重新生成恢复码" }).click();
  await otherTab.locator("#factor-password").fill(password);
  await otherTab.locator("#factor-code").fill(code);
  await otherTab.getByRole("checkbox", { name: "使用恢复码" }).check();
  await otherTab.getByRole("button", { name: "生成新恢复码" }).click();
  const second = otherTab.getByRole("region", { name: "恢复码" });
  const secondCode = await second.getByRole("listitem").first().innerText();
  await t.test("the issuing tab discards a superseded batch without navigation", async () => {
    await first.waitFor({ state: "detached", timeout: 4000 });
    assert.equal(await page.getByRole("button", { name: "下载恢复码" }).count(), 0);
  });

  await t.test("focus verifies the batch even when the issuing browser received no change notification", async () => {
    const session = (await page.context().cookies(origin)).find((cookie) => cookie.name === SESSION_COOKIE_NAME);
    assert.ok(session);
    await new AccountService(db).regenerateRecoveryCodes(session.value, password, secondCode, true);
    await otherTab.evaluate(() => window.dispatchEvent(new Event("focus")));
    await second.waitFor({ state: "detached", timeout: 4000 });
    assert.equal(await otherTab.getByRole("button", { name: "复制恢复码" }).count(), 0);
  });
});
