import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { dirname, join, resolve } from "node:path";
import { TOTP } from "otpauth";
import { AuthService } from "../../src/lib/auth/service";
import { AccountService } from "../../src/lib/auth/account-service";
import { testDatabase } from "../helpers/database";
import { startTestServer } from "../helpers/test-server";
import { startImapServer } from "../helpers/imap-server";

async function submitForm(
  origin: string,
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
) {
  const page = await fetch(`${origin}${path}`, { headers });
  assert.equal(page.status, 200);
  const html = await page.text();
  const data = new FormData();
  for (const [input] of html.matchAll(/<input\b[^>]*\btype="hidden"[^>]*>/g)) {
    const name = /\bname="([^"]*)"/.exec(input)?.[1];
    const value = /\bvalue="([^"]*)"/.exec(input)?.[1] ?? "";
    assert.ok(name);
    data.append(name, value.replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
  }
  assert.ok([...data.keys()].some((name) => name.startsWith("$ACTION_")));
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return fetch(`${origin}${path}`, {
    method: "POST",
    headers: { origin, ...headers },
    body: data,
    redirect: "manual",
  });
}


async function submitAddMailbox(origin: string, fields: Record<string,string>, headers: Record<string,string>) {
  const manifest=JSON.parse(await readFile(".next/server/server-reference-manifest.json","utf8")) as {node:Record<string,{exportedName:string}>};
  const action=Object.entries(manifest.node).find(([,value])=>value.exportedName === "addImapMailboxAction")?.[0];
  assert.ok(action);
  const data=new FormData();
  for(const [name,value] of Object.entries(fields)) data.set(`_1_${name}`,value);
  data.set("0",JSON.stringify([null,"$K1"]));
  return fetch(`${origin}/settings/mailboxes`,{method:"POST",headers:{origin,"next-action":action,...headers},body:data,redirect:"manual"});
}

async function expectRedirect(response: Response, path: string) {
  const html = await response.text();
  if (response.headers.has("location")) {
    assert.equal(response.headers.get("location"), path);
  } else {
    assert.match(
      html,
      new RegExp(`<meta[^>]*http-equiv="refresh"[^>]*url=${path}`),
    );
  }
  assert.doesNotMatch(html, /aria-label="邮箱工作台"/);
}

test(
  "setup and login enforce request-time authentication without exposing the inbox",
  { timeout: 30_000 },
  async (t) => {
    const { db, url } = await testDatabase(t);
    const fixture = await startImapServer(); t.after(() => fixture.close());
    const { origin, getOutput } = await startTestServer(t, url, {
      IMAP_ALLOWED_HOSTS: "localhost", MAILBOX_TEST_IMAP_PORT: String(fixture.port),
      NODE_EXTRA_CA_CERTS: resolve("tests/fixtures/imap-tls/certificate.crt"),
      NODE_OPTIONS: `--import=${resolve("tests/helpers/imap-tls-preload.mjs")}`,
    });

    await expectRedirect(
      await fetch(`${origin}/login`, { redirect: "manual" }),
      "/setup",
    );
    await expectRedirect(
      await fetch(`${origin}/inbox`, { redirect: "manual" }),
      "/setup",
    );
    const credentials = {
      username: "Local-Test",
      password: "test correct horse battery",
    };
    const invalidSetup = await submitForm(origin, "/setup", {
      ...credentials,
      confirmPassword: "a different password",
    });
    assert.equal(invalidSetup.status, 200);
    assert.match(await invalidSetup.text(), /两次输入的密码不一致/);
    assert.equal(await db.user.count(), 0);
    assert.equal(await db.appState.count(), 0);

    const setup = await submitForm(origin, "/setup", {
      ...credentials,
      confirmPassword: credentials.password,
    });
    assert.equal(setup.status, 303);
    assert.equal(setup.headers.get("location"), "/login");
    assert.equal(setup.headers.get("set-cookie"), null);
    assert.equal(await db.user.count(), 1);
    assert.equal(await db.session.count(), 0);
    const account = await db.user.findFirstOrThrow();
    assert.equal(account.username, "Local-Test");
    assert.equal(account.usernameKey, "local-test");
    await expectRedirect(
      await fetch(`${origin}/setup`, { redirect: "manual" }),
      "/login",
    );
    await expectRedirect(
      await fetch(`${origin}/inbox`, { redirect: "manual" }),
      "/login",
    );

    const badPassword = await submitForm(origin, "/login", {
      ...credentials,
      password: "incorrect password",
    });
    assert.equal(badPassword.status, 200);
    assert.match(await badPassword.text(), /用户名或密码不正确/);
    assert.equal(await db.session.count(), 0);
    const badOrigin = await submitForm(origin, "/login", credentials, {
      origin: "https://other.home",
      "x-forwarded-host": "other.home",
    });
    assert.equal(badOrigin.status, 200);
    assert.match(await badOrigin.text(), /访问地址与站点配置不一致/);
    assert.equal(await db.session.count(), 0);

    const login = await submitForm(origin, "/login", {
      ...credentials,
      username: "LOCAL-TEST",
    });
    assert.equal(login.status, 303);
    assert.equal(login.headers.get("location"), "/inbox");
    const setCookie = login.headers.get("set-cookie");
    assert.ok(setCookie);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=lax/i);
    assert.doesNotMatch(setCookie, /;\s*Secure(?:;|$)/i);
    const cookie = login.headers
      .getSetCookie()
      .find((value) => value.startsWith("mailbox_session="))!
      .split(";")[0];
    assert.match(cookie, /^mailbox_session=/);
    assert.equal(await db.session.count(), 1);
    const session = await db.session.findFirstOrThrow();
    assert.equal(session.userId, account.id);
    const emptyInbox = await fetch(`${origin}/inbox`, { headers: { cookie } });
    const emptyInboxHtml = await emptyInbox.text();
    assert.match(emptyInboxHtml, /还没有邮箱/);
    const addMailboxLink = /(<a\b[^>]*>)添加邮箱<\/a>/.exec(emptyInboxHtml)?.[1];
    assert.ok(addMailboxLink, "The empty inbox must link to mailbox settings");
    assert.match(addMailboxLink, /\bhref="\/settings\/mailboxes"/);
    assert.doesNotMatch(addMailboxLink, /\b(?:role|type)="button"/);
    assert.equal(await db.mailbox.count(), 0);
    const added = await submitAddMailbox(
      origin,
      { address: "reader@example.com", name: "测试邮箱", host: "localhost", login: "remote@example.com", password: "local fixture secret" },
      { cookie },
    );
    assert.equal(added.status, 200);
    assert.match(added.headers.get("x-action-redirect") ?? "", /^\/settings\/mailboxes\?mailbox=/);
    const savedMailbox = await db.mailbox.findFirstOrThrow({
      where: { userId: account.id },
    });
    assert.equal(savedMailbox.address, "reader@example.com");
    assert.equal(savedMailbox.name, "测试邮箱");
    assert.equal(added.headers.get("x-action-redirect")?.split(";")[0], `/settings/mailboxes?mailbox=${savedMailbox.id}`);
    assert.equal(await db.imapConnection.count(), 1);
    const inboxFolder = await db.folder.findUniqueOrThrow({
      where: { mailboxId_kind: { mailboxId: savedMailbox.id, kind: "inbox" } },
    });
    await db.message.create({ data: {
      mailboxId: savedMailbox.id, folderId: inboxFolder.id,
      senderName: "Test sender", senderEmail: "sender@example.com",
      recipientName: "Reader", recipientEmail: savedMailbox.address,
      subject: "Test message", preview: "Test preview", body: ["Test body"],
      receivedAt: new Date("2026-01-01T00:00:00Z"),
    } });
    await db.message.updateMany({
      where: { mailbox: { userId: account.id } },
      data: { isRead: true },
    });
    const unread = await fetch(`${origin}/inbox?unread=1`, {
      headers: { cookie },
    });
    assert.equal(unread.status, 200);
    const unreadHtml = await unread.text();
    assert.match(unreadHtml, /没有未读邮件/);
    assert.doesNotMatch(unreadHtml, /此文件夹中还没有邮件/);
    const response = await fetch(`${origin}/inbox`, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("cache-control") ?? "",
      /private.*no-store/,
    );
    const inbox = await response.text();
    assert.match(inbox, /Test message/);
    assert.match(inbox, /aria-label="用户菜单：Local-Test"/);
    for (const path of ["/login", "/setup"]) {
      await expectRedirect(
        await fetch(`${origin}${path}`, {
          headers: { cookie },
          redirect: "manual",
        }),
        "/inbox",
      );
    }
    // The closed menu mounts its form on demand; use the build's public action ID for HTTP requests.
    const manifest = JSON.parse(
      await readFile(".next/server/server-reference-manifest.json", "utf8"),
    ) as {
      node: Record<string, { exportedName: string }>;
    };
    const logoutId = Object.entries(manifest.node).find(
      ([, entry]) => entry.exportedName === "logoutAction",
    )?.[0];
    assert.ok(
      logoutId,
      "logoutAction must be included in the production build",
    );
    const logout = (headers: Record<string, string>) =>
      fetch(`${origin}/inbox`, {
        method: "POST",
        body: "[]",
        redirect: "manual",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "next-action": logoutId,
          origin,
          cookie,
          ...headers,
        },
      });
    const rejectedLogout = await logout({
      origin: "https://other.home",
      "x-forwarded-host": "other.home",
    });
    assert.match(await rejectedLogout.text(), /访问地址与站点配置不一致/);
    assert.equal(rejectedLogout.headers.get("set-cookie"), null);
    assert.equal(await db.session.count(), 1);

    const secondLogin = await submitForm(origin, "/login", credentials);
    assert.equal(secondLogin.status, 303);
    const secondCookie = secondLogin.headers
      .getSetCookie()
      .find((value) => value.startsWith("mailbox_session="))
      ?.split(";")[0];
    assert.ok(secondCookie);
    assert.equal(await db.session.count(), 2);
    const signedOut = await logout({});
    // Next.js fetch actions carry redirects in the response header with HTTP 200.
    assert.equal(signedOut.status, 200);
    assert.match(signedOut.headers.get("x-action-redirect") ?? "", /^\/login;/);
    assert.match(
      signedOut.headers.get("set-cookie") ?? "",
      /mailbox_session=;.*Expires=Thu, 01 Jan 1970/i,
    );
    assert.equal(
      await db.session.findUnique({ where: { tokenHash: session.tokenHash } }),
      null,
    );
    assert.equal(await db.session.count(), 1);
    await expectRedirect(
      await fetch(`${origin}/inbox`, {
        headers: { cookie },
        redirect: "manual",
      }),
      "/login",
    );
    const remainingInbox = await fetch(`${origin}/inbox`, {
      headers: { cookie: secondCookie },
    });
    assert.match(
      await remainingInbox.text(),
      /aria-label="用户菜单：Local-Test"/,
    );
    const remainingSession = await db.session.findFirstOrThrow();
    await db.session.update({
      where: { tokenHash: remainingSession.tokenHash },
      data: { expiresAt: new Date(0) },
    });
    await expectRedirect(
      await fetch(`${origin}/inbox`, {
        headers: { cookie: secondCookie },
        redirect: "manual",
      }),
      "/login",
    );
    const actions = Object.entries(manifest.node);
    async function invoke(
      name: string,
      args: unknown[],
      headers: Record<string, string> = {},
    ) {
      const id = actions.find(([, entry]) => entry.exportedName === name)?.[0];
      assert.ok(id, `${name} must be included in the build`);
      return fetch(`${origin}/inbox`, {
        method: "POST",
        redirect: "manual",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "next-action": id,
          origin,
          cookie: activeCookie,
          ...headers,
        },
        body: JSON.stringify(args),
      });
    }
    const key = Buffer.alloc(32, 8);
    await writeFile(join(dirname(url.slice(5)), "encryption.key"), key, {
      mode: 0o600,
    });
    const authService = new AuthService(
      db,
      () => new Date(),
      () => key,
    );
    const accountService = new AccountService(
      db,
      () => new Date(),
      () => key,
    );
    const fresh = await authService.login(
      credentials.username,
      credentials.password,
    );
    assert.ok(fresh);
    let activeCookie = `mailbox_session=${fresh.token}`;
    const message = await db.message.findFirstOrThrow({
      where: { mailbox: { userId: account.id } },
    });
    const rejectedMutation = await invoke(
      "updateMailAction",
      [message.id, { starred: true }],
      { origin: "https://other.home", "x-forwarded-host": "other.home" },
    );
    assert.match(await rejectedMutation.text(), /访问地址与站点配置不一致/);
    assert.equal(
      (await db.message.findUniqueOrThrow({ where: { id: message.id } }))
        .isStarred,
      false,
    );
    await invoke("updateMailAction", [message.id, { starred: true }]);
    assert.equal(
      (await db.message.findUniqueOrThrow({ where: { id: message.id } }))
        .isStarred,
      true,
    );
    const mailbox = await db.mailbox.findFirstOrThrow({
      where: { id: message.mailboxId },
    });
    const starredPage = await fetch(
      `${origin}/inbox?mailbox=${mailbox.id}&folder=starred`,
      { headers: { cookie: activeCookie } },
    );
    assert.match(
      await starredPage.text(),
      new RegExp(message.subject.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
    const settings = await fetch(`${origin}/settings/account`, {
      headers: { cookie: activeCookie },
    });
    assert.match(await settings.text(), /账户与安全/);
    const other = await db.user.create({
      data: {
        username: "Other",
        usernameKey: "other",
        passwordHash: account.passwordHash,
      },
    });
    const otherMailbox = await db.mailbox.create({
      data: { userId: other.id, address: "other@example.com" },
    });
    const foreignRead = await fetch(
      `${origin}/inbox?mailbox=${otherMailbox.id}`,
      { headers: { cookie: activeCookie } },
    );
    assert.doesNotMatch(await foreignRead.text(), /other@example.com/);
    const enrollment = await accountService.beginEnrollment(
      fresh.token,
      credentials.password,
    );
    const { codes } = await accountService.confirmEnrollment(
      fresh.token,
      new TOTP({ secret: enrollment.secret }).generate(),
    );
    const partial = await submitForm(origin, "/login", credentials);
    assert.equal(partial.headers.get("location"), "/login/verify");
    const challengeCookie = partial.headers
      .get("set-cookie")
      ?.match(/mailbox_login_challenge=([^;]+)/)?.[0];
    assert.ok(challengeCookie);
    await expectRedirect(
      await fetch(`${origin}/inbox`, {
        headers: { cookie: challengeCookie },
        redirect: "manual",
      }),
      "/login",
    );
    const verify = await submitForm(
      origin,
      "/login/verify",
      { code: codes[0], recovery: "on" },
      { cookie: challengeCookie },
    );
    assert.equal(verify.status, 303);
    assert.equal(verify.headers.get("location"), "/inbox");
    assert.match(verify.headers.get("set-cookie") || "", /mailbox_session=/);
    assert.equal(
      await db.recoveryCode.count({ where: { userId: account.id } }),
      9,
    );
    activeCookie = verify.headers
      .get("set-cookie")!
      .match(/mailbox_session=([^;]+)/)![0];
    await expectRedirect(
      await fetch(`${origin}/settings/account`, { redirect: "manual" }),
      "/login",
    );
    assert.doesNotMatch(
      getOutput(),
      /unstable value|blocking-prerender-current-time|outside of.*Suspense/,
    );
  },
);
