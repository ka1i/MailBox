import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { browserWorkspace } from "../helpers/browser-workspace";
import { startImapServer } from "../helpers/imap-server";
import { MailboxService } from "../../src/lib/mail/service";

test("successful credential replacement clears an earlier sync failure", async (t) => {
  const fixture = await startImapServer();
  t.after(() => fixture.close());
  const { db, user, page, origin } = await browserWorkspace(t, {
    childEnv: {
      IMAP_ALLOWED_HOSTS: "localhost",
      MAILBOX_TEST_IMAP_PORT: String(fixture.port),
      NODE_EXTRA_CA_CERTS: resolve("tests/fixtures/imap-tls/certificate.crt"),
      NODE_OPTIONS: `--import=${resolve("tests/helpers/imap-tls-preload.mjs")}`,
    },
  });
  const mailbox = await new MailboxService(db).createMailbox(user.id, {
    address: "stale@example.com",
  });
  const connection = await db.imapConnection.create({
    data: {
      mailboxId: mailbox.id,
      host: "localhost",
      login: mailbox.address,
      encryptedCredential: "invalid-envelope",
    },
  });

  await page.goto(`${origin}/settings/mailboxes`);
  const region = page.getByRole("region", {
    name: `IMAP：${mailbox.address}`,
    exact: true,
  });
  const mailboxForm = page.getByRole("form", {
    name: `编辑邮箱：${mailbox.address}`,
    exact: true,
  });
  const displayName = mailboxForm.getByLabel("显示名称", { exact: true });
  await displayName.fill("Unsaved name");
  await region.getByRole("button", { name: "同步一批", exact: true }).click();
  await region.getByRole("alert").waitFor();
  assert.equal(
    (await db.imapConnection.findUniqueOrThrow({ where: { id: connection.id } })).lastErrorCode,
    "credential_unavailable",
  );

  const credentialForm = region.getByRole("form", {
    name: `更新 IMAP 授权码：${mailbox.address}`,
    exact: true,
  });
  await credentialForm.getByLabel("授权码或应用密码", { exact: true }).fill("new-fixture-password");
  await credentialForm.getByRole("button", { name: "更新授权码并连接", exact: true }).click();
  await credentialForm.getByText("授权码已更新，连接已启用。", { exact: true }).waitFor();

  const updated = await db.imapConnection.findUniqueOrThrow({ where: { id: connection.id } });
  assert.equal(updated.lastErrorCode, null);
  assert.deepEqual(
    await region.getByRole("alert").allTextContents(),
    [],
    "a successful credential replacement must clear stale sync errors",
  );
  assert.equal(await displayName.inputValue(), "Unsaved name");
});
