import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { AuthService } from "../../src/lib/auth/service";
import { MailboxService } from "../../src/lib/mail/service";
import { testDatabase } from "../helpers/database";
import { startTestServer } from "../helpers/test-server";

test("IMAP actions reject unauthenticated, cross-owner, untrusted and invalid requests without leaking secrets", async (t) => {
  const { db, url } = await testDatabase(t);
  const auth = new AuthService(db);
  const owner = await auth.setup("ImapOwner", "temporary request password");
  const login = await auth.login(owner.username, "temporary request password");
  assert.ok(login);
  const mailbox = await new MailboxService(db).createMailbox(owner.id, { address: "local@example.com" });
  const other = await db.user.create({ data: { username: "Other", usernameKey: "other", passwordHash: (await db.user.findUniqueOrThrow({ where: { id: owner.id } })).passwordHash } });
  const foreign = await new MailboxService(db).createMailbox(other.id, { address: "other@example.com" });
  const ciphertext = "secret-ciphertext-marker";
  const connection = await db.imapConnection.create({ data: { mailboxId: foreign.id, host: "imap.qq.com", login: "RemoteUser", encryptedCredential: ciphertext } });
  const { origin, getOutput } = await startTestServer(t, url, { IMAP_ALLOWED_HOSTS: "imap.qq.com" });
  const manifest = JSON.parse(await readFile(".next/server/server-reference-manifest.json", "utf8")) as { node: Record<string, { exportedName: string }> };
  const password = "authorization-code-marker";
  async function invoke(name: string, fields: Record<string, string | string[]>, headers: Record<string, string> = {}) {
    const id = Object.entries(manifest.node).find(([, item]) => item.exportedName === name)?.[0];
    assert.ok(id, `${name} must be included in the build`);
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) for (const entry of Array.isArray(value) ? value : [value]) body.append(`_1_${key}`, entry);
    body.set("0", JSON.stringify([null, "$K1"]));
    const response = await fetch(`${origin}/settings/mailboxes`, { method: "POST", redirect: "manual", headers: { "next-action": id, origin, cookie: `mailbox_session=${login!.token}`, ...headers }, body });
    const text = await response.text();
    assert.doesNotMatch(text, new RegExp(`${password}|${ciphertext}`));
    return text;
  }
  const input = { mailboxId: mailbox.id, host: "imap.qq.com", login: "RemoteUser", password };
  for (const name of ["testImapConnectionAction", "saveImapConnectionAction"]) {
    assert.match(await invoke(name, input, { cookie: "" }), /登录已失效/);
    assert.match(await invoke(name, input, { origin: "https://other.home", "x-forwarded-host": "other.home" }), /访问地址与站点配置不一致/);
    assert.match(await invoke(name, { ...input, mailboxId: foreign.id }), /连接或邮箱不存在/);
    assert.match(await invoke(name, { ...input, host: "not-allowed.example.com" }), /配置无效/);
    for (const [key, value] of Object.entries({ mailboxId: "x".repeat(101), host: "x".repeat(254), login: "x".repeat(1025), password: "x".repeat(4097) })) {
      assert.match(await invoke(name, { ...input, [key]: value }), /配置无效/);
    }
  }
  for (const name of ["replaceImapCredentialAction", "disconnectImapConnectionAction", "acceptImapRebuildAction", "syncImapBatchAction"]) {
    const fields = { connectionId: connection.id, password, confirmRebuild: "yes" };
    assert.match(await invoke(name, fields), name === "syncImapBatchAction" ? /disconnected/ : /连接或邮箱不存在/);
    assert.match(await invoke(name, fields, { cookie: "" }), name === "syncImapBatchAction" ? /invalid_configuration/ : /登录已失效/);
    assert.match(await invoke(name, fields, { origin: "https://other.home", "x-forwarded-host": "other.home" }), name === "syncImapBatchAction" ? /invalid_configuration/ : /访问地址与站点配置不一致/);
    assert.match(await invoke(name, { ...fields, connectionId: "x".repeat(101) }), /配置无效|invalid_configuration/);
  }
  const addInput = { address: "new@example.com", name: "New", host: "imap.qq.com", login: "Remote", password };
  assert.match(await invoke("addImapMailboxAction", addInput, { cookie: "" }), /登录已失效/);
  assert.match(await invoke("addImapMailboxAction", addInput, { origin: "https://other.home", "x-forwarded-host": "other.home" }), /访问地址与站点配置不一致/);
  assert.match(await invoke("addImapMailboxAction", { ...addInput, address: "LOCAL@EXAMPLE.COM" }), /此邮箱已添加/);
  assert.match(await invoke("addImapMailboxAction", { ...addInput, host: "denied.example.com" }), /配置无效/);
  for (const [key, value] of Object.entries({ address: "x".repeat(255), name: "x".repeat(81), host: "x".repeat(254), login: "x".repeat(1025), password: "x".repeat(4097) })) {
    assert.match(await invoke("addImapMailboxAction", { ...addInput, [key]: value }), /配置无效/);
    assert.match(await invoke("addImapMailboxAction", { ...addInput, [key]: [addInput[key as keyof typeof addInput], "duplicate"] }), /配置无效/);
  }
  assert.match(await invoke("renameMailboxAction", { address: "bypass@example.com", name: "Bypass" }), /请检查邮箱和名称后重试/);
  assert.match(await invoke("renameMailboxAction", { mailboxId: foreign.id, name: "Stolen" }), /暂时无法保存/);
  assert.match(await invoke("renameMailboxAction", { mailboxId: [mailbox.id, foreign.id], name: "Bad" }), /请检查邮箱/);
  assert.equal(await db.mailbox.count(), 2);
  assert.ok(!Object.values(manifest.node).some((item) => item.exportedName === "saveMailboxAction"));
  assert.equal((await db.imapConnection.findUniqueOrThrow({ where: { id: connection.id } })).encryptedCredential, ciphertext);
  assert.equal(await db.imapConnection.count(), 1);
  assert.doesNotMatch(getOutput(), new RegExp(`${password}|${ciphertext}`));
});
