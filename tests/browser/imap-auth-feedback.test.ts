import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { MailboxService } from "../../src/lib/mail/service";
import { encryptImapCredential, encryptMicrosoftCredential } from "../../src/lib/imap/credentials";
import { browserWorkspace } from "../helpers/browser-workspace";
import { startImapServer } from "../helpers/imap-server";

const messages = {
  microsoft_oauth: {
    authentication: "Microsoft 邮箱认证失败，请检查登录名和 IMAP 设置并重新登录。",
    credential_unavailable: "Microsoft 凭据不可用，请重新使用 Microsoft 登录，或联系管理员检查服务器加密配置。",
  },
  password: {
    authentication: "认证失败，请更新授权码。",
    credential_unavailable: "凭据不可用，请更新授权码或检查服务器加密配置。",
  },
};

for (const authType of ["microsoft_oauth", "password"] as const) {
  for (const code of ["authentication", "credential_unavailable"] as const) {
    test(`${authType} ${code} has appropriate immediate and persisted recovery guidance`, async (t) => {
      const fixture = await startImapServer({ oauthAccessToken: "fixture-access-token", authFailure: true });
      t.after(() => fixture.close());
      const { db, user, page, origin } = await browserWorkspace(t, { childEnv: {
        IMAP_ALLOWED_HOSTS: "outlook.office365.com", MICROSOFT_CLIENT_ID: "test-client",
        MAILBOX_TEST_IMAP_PORT: String(fixture.port), NODE_EXTRA_CA_CERTS: resolve("tests/fixtures/imap-tls/certificate.crt"),
        NODE_OPTIONS: `--import=${resolve("tests/helpers/microsoft-preload.mjs")}`,
      } });
      const files = await db.$queryRawUnsafe<Array<{ name: string; file: string }>>("PRAGMA database_list");
      const databaseFile = files.find((file) => file.name === "main")!.file;
      const key = Buffer.alloc(32, 9);
      await writeFile(join(dirname(databaseFile), "encryption.key"), key, { mode: 0o600 });
      const mailbox = await new MailboxService(db).createMailbox(user.id, { address: "feedback@outlook.com" });
      const owner = { userId: user.id, connectionId: "feedback-connection" };
      const encryptedCredential = code === "credential_unavailable" ? "invalid-envelope" : authType === "microsoft_oauth"
        ? encryptMicrosoftCredential({ version: 1, accessToken: "fixture-access-token", refreshToken: "fixture-refresh-token", expiresAt: Date.now() + 3600000 }, key, owner, "personal", "test-client")
        : encryptImapCredential("fixture-password", key, owner);
      await db.imapConnection.create({ data: { id: owner.connectionId, mailboxId: mailbox.id, host: "outlook.office365.com", login: mailbox.address, authType, microsoftAccountType: authType === "microsoft_oauth" ? "personal" : null, encryptedCredential } });
      await page.goto(`${origin}/settings/mailboxes?mailbox=${mailbox.id}`);
      const section = page.getByRole("region", { name: `IMAP：${mailbox.address}`, exact: true });
      assert.equal(await section.getByRole("alert").count(), 0);
      await section.getByRole("button", { name: "同步一批", exact: true }).click();
      await section.getByRole("alert").waitFor();
      assert.equal(await section.getByRole("alert").innerText(), messages[authType][code]);
      assert.equal((await db.imapConnection.findUniqueOrThrow({ where: { id: owner.connectionId } })).lastErrorCode, code);
      await page.reload();
      await section.getByRole("alert").waitFor();
      assert.equal(await section.getByRole("alert").innerText(), messages[authType][code]);
    });
  }
}
