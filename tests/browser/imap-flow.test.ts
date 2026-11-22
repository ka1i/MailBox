import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { MailboxService } from "../../src/lib/mail/service";
import { browserWorkspace } from "../helpers/browser-workspace";
import { startImapServer } from "../helpers/imap-server";

test("built actions import read-only TLS batches, resume committed progress and preserve local state after disconnect", async (t) => {
  const messages = new Map(Array.from({ length: 53 }, (_, index) => {
    const uid = index + 1;
    const headers = [
      "From: =?UTF-8?B?5byg5LiJ?= <sender@example.com>",
      "To: =?UTF-8?B?5p2O5Zub?= <li@example.com>, second@example.com",
      "Cc: Copy <copy@example.com>",
      `Subject: Imported TLS ${uid}`,
      "Message-ID: <repeated@example.com>",
      "MIME-Version: 1.0",
    ];
    const body = uid === 1 ? [
      "Content-Type: multipart/mixed; boundary=files", "", "--files",
      "Content-Type: text/html; charset=UTF-8", "",
      "<p>Visible HTML body</p><script>hiddenScriptMarker()</script>", "--files",
      "Content-Type: image/png", 'Content-Disposition: attachment; filename="pixel.png"',
      "Content-Transfer-Encoding: base64", "", "aGVsbG8=", "--files--", "",
    ] : ["Content-Type: text/plain; charset=UTF-8", "", `Body for UID ${uid}`, ""];
    return [uid, { source: Buffer.from([...headers, ...body].join("\r\n")), ...(uid === 2 ? { size: 10 * 1024 * 1024 + 1 } : {}) }] as const;
  }));
  let dropped = false;
  const fixture = await startImapServer({ messages, onCommand(command, _messages, socket) {
    if (!dropped && /^UID FETCH 52 /i.test(command)) { dropped = true; socket.destroy(); }
  } });
  t.after(() => fixture.close());
  const secret = "tls-fixture-authorization-marker";
  const { page, db, user, password, origin, getOutput } = await browserWorkspace(t, {
    authenticate: false,
    childEnv: {
      IMAP_ALLOWED_HOSTS: "localhost",
      MAILBOX_TEST_IMAP_PORT: String(fixture.port),
      NODE_EXTRA_CA_CERTS: resolve("tests/fixtures/imap-tls/certificate.crt"),
      NODE_OPTIONS: `--import=${resolve("tests/helpers/imap-tls-preload.mjs")}`,
    },
  });
  const responses: Promise<string>[] = [];
  page.on("response", (response) => {
    if (response.url().startsWith(origin) && /text\/|json/.test(response.headers()["content-type"] ?? "")) {
      responses.push(response.text().catch(() => ""));
    }
  });
  await page.goto(`${origin}/login`);
  await page.getByLabel("用户名", { exact: true }).fill(user.username);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL("**/inbox");
  const verificationMailbox = await new MailboxService(db).createMailbox(user.id, { address: "verify@different.example" });
  await page.goto(`${origin}/settings/mailboxes`);
  const form = page.getByRole("form", { name: "连接 IMAP：verify@different.example", exact: true });
  await form.getByLabel("服务器主机名").fill("localhost");
  await form.getByLabel("远程登录名").fill("remote@example.com");
  await form.getByLabel("授权码或应用密码").fill(secret);
  await form.getByRole("button", { name: "测试连接", exact: true }).click();
  await form.getByText("连接测试成功，尚未保存。", { exact: true }).waitFor({ timeout: 5_000 });
  assert.equal(await db.imapConnection.count(), 0);
  assert.equal(await form.getByLabel("授权码或应用密码").inputValue(), "");
  const add = page.getByRole("form", { name: "添加邮箱", exact: true });
  await add.getByLabel("邮箱地址").fill("local@different.example");
  await add.getByRole("button", { name: "添加邮箱", exact: true }).click();
  const connect = page.getByRole("form", {name: "连接 IMAP：local@different.example", exact: true});
  await connect.getByLabel("服务器主机名").fill("localhost");
  await connect.getByLabel("远程登录名").fill("remote@example.com");
  await connect.getByLabel("授权码或应用密码").fill(secret);
  await connect.getByRole("button", {name: "连接邮箱", exact: true}).click();
  await page.getByRole("region", { name: "IMAP：local@different.example", exact: true }).getByText("已连接", {exact: true}).waitFor();
  const mailbox = await db.mailbox.findUniqueOrThrow({ where: { userId_address: { userId: user.id, address: "local@different.example" } } });
  // Remove the disposable legacy fixture; the rest of this flow navigates the newly added account.
  await db.mailbox.delete({ where: { id: verificationMailbox.id } });
  const section = page.getByRole("region", { name: "IMAP：local@different.example", exact: true });
  await section.getByText("已连接", { exact: true }).waitFor();
  const connection = await db.imapConnection.findUniqueOrThrow({ where: { mailboxId: mailbox.id } });
  assert.ok(connection.encryptedCredential);
  assert.ok(!connection.encryptedCredential.includes(secret));
  await section.getByRole("button", { name: "同步一批", exact: true }).click();
  await section.getByText("已导入 49 封，跳过 1 封。", { exact: true }).waitFor();
  await section.getByText("邮件过大：1 封", { exact: true }).waitFor();
  await section.getByRole("button", { name: "继续同步", exact: true }).waitFor();
  assert.equal(await db.message.count(), 49);
  assert.equal((await db.imapFolderState.findFirstOrThrow()).lastUid, BigInt(50));
  assert.equal((await db.imapImport.findFirstOrThrow({ where: { uid: BigInt(2) } })).skipReason, "too_large");
  assert.ok(!fixture.commands.some((command) => /^UID FETCH 2 .*BODY/i.test(command)));

  const first = await db.message.findFirstOrThrow({ where: { subject: "Imported TLS 1" } });
  const inboxPath = `/inbox?mailbox=${mailbox.id}&folder=inbox`;
  await page.goto(`${origin}${inboxPath}&message=${first.id}`);
  const reader = page.locator("#mail-reader");
  await reader.getByRole("heading", { name: "Imported TLS 1", exact: true }).waitFor();
  const readerText = await reader.innerText();
  for (const value of ["李四", "li@example.com", "second@example.com", "copy@example.com", "Visible HTML body", "pixel.png", "image/png"]) assert.ok(readerText.includes(value), value);
  assert.ok(!readerText.includes("hiddenScriptMarker"));
  assert.equal(first.isRead, false);
  await page.getByRole("button", { name: "更多邮件操作" }).click();
  await page.getByRole("menuitem", { name: "标记为已读", exact: true }).click();
  await page.getByRole("button", { name: "更多邮件操作" }).click();
  await page.getByRole("menuitem", { name: "添加星标", exact: true }).click();
  await page.getByLabel("已加星标").waitFor();
  await page.getByRole("button", { name: "归档邮件", exact: true }).click();
  await page.waitForURL(origin + inboxPath);

  // Prime the inbox cache before a batch that commits UID51 then loses its socket.
  await page.getByRole("link", { name: "管理邮箱", exact: true }).click();
  await section.getByRole("button", { name: "同步一批", exact: true }).click();
  await section.getByText("无法连接服务器，请稍后重试。", { exact: true }).waitFor();
  assert.equal(dropped, true);
  assert.equal(await db.message.count(), 50);
  assert.equal((await db.imapFolderState.findFirstOrThrow()).lastUid, BigInt(51));
  await page.goBack();
  await page.waitForURL(origin + inboxPath);
  await page.getByRole("heading", { name: "Imported TLS 51", exact: true }).first().waitFor();
  await page.getByRole("link", { name: "管理邮箱", exact: true }).click();
  await section.getByRole("button", { name: "同步一批", exact: true }).click();
  await section.getByText("已导入 2 封，跳过 0 封。", { exact: true }).waitFor();
  await section.getByText("已同步到最新", { exact: true }).waitFor();
  assert.equal(await db.message.count(), 52);
  const retries = fixture.commands.filter((command) => /^UID SEARCH /i.test(command));
  assert.ok(retries.some((command) => /UID 52:53$/.test(command)));
  await section.getByRole("button", { name: "同步一批", exact: true }).click();
  await section.getByText("已导入 0 封，跳过 0 封。", { exact: true }).waitFor();
  await section.getByText("已同步到最新", { exact: true }).waitFor();
  assert.equal(await db.message.count(), 52);
  assert.equal(await db.imapImport.count(), 53);
  const local = await db.message.findUniqueOrThrow({ where: { id: first.id }, include: { folder: true } });
  assert.equal(local.isRead, true);
  assert.equal(local.isStarred, true);
  assert.equal(local.folder.kind, "archive");
  assert.equal((await db.imapFolderState.findFirstOrThrow()).lastUid, BigInt(53));
  await section.getByRole("button", { name: "断开连接", exact: true }).click();
  await section.getByText("连接已断开", { exact: true }).waitFor();
  assert.equal((await db.imapConnection.findUniqueOrThrow({ where: { id: connection.id } })).encryptedCredential, null);
  assert.equal(await db.message.count(), 52);
  await page.goto(`${origin}/inbox?mailbox=${mailbox.id}&folder=archive&message=${first.id}`);
  await reader.getByRole("heading", { name: "Imported TLS 1", exact: true }).waitFor();

  assert.ok(fixture.commands.some((command) => /^EXAMINE "?INBOX"?$/i.test(command)));
  for (const command of fixture.commands) {
    assert.match(command, /^(CAPABILITY|LOGIN|LIST|LSUB|EXAMINE|UID SEARCH|UID FETCH|LOGOUT|NOOP)\b/i);
    assert.doesNotMatch(command, /^(?:UID )?(?:SELECT|STORE|MOVE|COPY|EXPUNGE|APPEND|DELETE|CREATE|RENAME)\b/i);
  }
  assert.equal(fixture.messages.size, 53);
  assert.ok([...fixture.messages.values()].every((message) => !message.flags?.length));
  const captured = [...await Promise.all(responses), await page.content(), getOutput()];
  for (const output of captured) {
    for (const sensitive of [secret, password, connection.encryptedCredential]) assert.ok(!output.includes(sensitive), "Responses and logs must not disclose credentials");
  }
});
