import assert from "node:assert/strict";
import { test } from "node:test";
import { TOTP } from "otpauth";
import { browserWorkspace } from "../helpers/browser-workspace";

test("account secrets survive a tab switch and are cleared when leaving settings", async (t) => {
  const { page, password, origin } = await browserWorkspace(t);
  await page.goto(`${origin}/settings/account`);
  await page.locator("#enroll-password").fill(password);
  await page.getByRole("button", { name: "设置两步验证" }).click();
  await page.getByText("无法扫码？手动输入密钥").click();
  const secret = await page.locator("details code").innerText();
  await page.locator("#enroll-code").fill(new TOTP({ secret }).generate());
  await page.getByRole("button", { name: "验证并开启" }).click();
  const recoveryCodes = page.getByRole("region", { name: "恢复码" });
  await recoveryCodes.waitFor();

  const passwordForm = page.getByRole("form", { name: "修改密码" });
  const passwordInputs = passwordForm.locator('input[type="password"]');
  for (const input of await passwordInputs.all()) {
    await input.fill("unsent test password");
  }
  const regenerate = page.getByRole("button", { name: "重新生成恢复码" });
  await regenerate.click();
  const factorPassword = page.locator("#factor-password");
  const factorCode = page.locator("#factor-code");
  const useRecovery = page.getByRole("checkbox", { name: "使用恢复码" });
  await factorPassword.fill(password);
  await factorCode.fill("unsent test recovery code");
  await useRecovery.check();

  const otherTab = await page.context().newPage();
  await otherTab.bringToFront();
  await page.bringToFront();
  await otherTab.close();
  assert.equal(await factorCode.inputValue(), "unsent test recovery code");
  assert.equal(await passwordInputs.first().inputValue(), "unsent test password");
  assert.equal(await recoveryCodes.isVisible(), true);

  await page.getByRole("link", { name: "邮箱管理" }).click();
  await page.waitForURL("**/settings/mailboxes");
  await page.goBack();
  await passwordForm.waitFor();
  if (!(await factorCode.isVisible())) await regenerate.click();
  const passwordLengths = await passwordInputs.evaluateAll((inputs) =>
    inputs.map((input) => (input as HTMLInputElement).value.length),
  );
  assert.deepEqual(passwordLengths, [0, 0, 0]);
  assert.equal(await factorPassword.inputValue(), "");
  assert.equal(await factorCode.inputValue(), "");
  assert.equal(await useRecovery.isChecked(), false);
  assert.equal(await recoveryCodes.isVisible(), false);

  await factorCode.fill("unsent second draft");
  await passwordInputs.first().fill("unsent password");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  assert.equal(await passwordInputs.first().inputValue(), "");
  if (await factorCode.isVisible()) assert.equal(await factorCode.inputValue(), "");
});
