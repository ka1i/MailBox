import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { test } from "node:test";
import { testDatabase } from "../helpers/database";

async function availablePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

async function submitAuthForm(
  origin: string,
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
) {
  const page = await fetch(`${origin}${path}`);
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
    method: "POST", headers: { origin, ...headers }, body: data, redirect: "manual",
  });
}

async function expectRedirect(response: Response, path: string) {
  const html = await response.text();
  if (response.headers.has("location")) {
    assert.equal(response.headers.get("location"), path);
  } else {
    assert.match(html, new RegExp(`<meta[^>]*http-equiv="refresh"[^>]*url=${path}`));
  }
  assert.doesNotMatch(html, /aria-label="邮箱工作台"/);
}

test("setup and login enforce request-time authentication without exposing the inbox", { timeout: 30_000 }, async (t) => {
  const { db, url } = await testDatabase(t);
  const origin = `http://127.0.0.1:${await availablePort()}`;
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", new URL(origin).port], {
    env: { ...process.env, APP_URL: origin, DATABASE_URL: url, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  server.stdout.on("data", (part) => { output += part.toString(); });
  server.stderr.on("data", (part) => { output += part.toString(); });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, "exit");
      server.kill("SIGTERM");
      await exited;
    }
  });
  const readyDeadline = Date.now() + 10_000;
  while (!output.includes("Ready in")) {
    if (server.exitCode !== null || Date.now() > readyDeadline) throw new Error(output || "Next.js did not start");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  await expectRedirect(await fetch(`${origin}/login`, { redirect: "manual" }), "/setup");
  await expectRedirect(await fetch(`${origin}/inbox`, { redirect: "manual" }), "/setup");
  const credentials = { username: "Local-Test", password: "test correct horse battery" };
  const invalidSetup = await submitAuthForm(origin, "/setup", {
    ...credentials, confirmPassword: "a different password",
  });
  assert.equal(invalidSetup.status, 200);
  assert.match(await invalidSetup.text(), /两次输入的密码不一致/);
  assert.equal(await db.user.count(), 0);
  assert.equal(await db.appState.count(), 0);

  const setup = await submitAuthForm(origin, "/setup", { ...credentials, confirmPassword: credentials.password });
  assert.equal(setup.status, 303);
  assert.equal(setup.headers.get("location"), "/login");
  assert.equal(setup.headers.get("set-cookie"), null);
  assert.equal(await db.user.count(), 1);
  assert.equal(await db.session.count(), 0);
  const account = await db.user.findFirstOrThrow();
  assert.equal(account.username, "Local-Test");
  assert.equal(account.usernameKey, "local-test");
  await expectRedirect(await fetch(`${origin}/setup`, { redirect: "manual" }), "/login");
  await expectRedirect(await fetch(`${origin}/inbox`, { redirect: "manual" }), "/login");

  const badPassword = await submitAuthForm(origin, "/login", { ...credentials, password: "incorrect password" });
  assert.equal(badPassword.status, 200);
  assert.match(await badPassword.text(), /用户名或密码不正确/);
  assert.equal(await db.session.count(), 0);
  const badOrigin = await submitAuthForm(origin, "/login", credentials, {
    origin: "https://other.home", "x-forwarded-host": "other.home",
  });
  assert.equal(badOrigin.status, 200);
  assert.match(await badOrigin.text(), /访问地址与站点配置不一致/);
  assert.equal(await db.session.count(), 0);

  const login = await submitAuthForm(origin, "/login", { ...credentials, username: "LOCAL-TEST" });
  assert.equal(login.status, 303);
  assert.equal(login.headers.get("location"), "/inbox");
  const setCookie = login.headers.get("set-cookie");
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=lax/i);
  assert.doesNotMatch(setCookie, /;\s*Secure(?:;|$)/i);
  const cookie = setCookie.split(";")[0];
  assert.match(cookie, /^mailbox_session=/);
  assert.equal(await db.session.count(), 1);
  const session = await db.session.findFirstOrThrow();
  assert.equal(session.userId, account.id);
  const response = await fetch(`${origin}/inbox`, { headers: { cookie } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/);
  const inbox = await response.text();
  assert.match(inbox, /还没有邮件/);
  assert.match(inbox, /aria-label="用户菜单：Local-Test"/);
  for (const path of ["/login", "/setup"]) {
    await expectRedirect(await fetch(`${origin}${path}`, { headers: { cookie }, redirect: "manual" }), "/inbox");
  }
  // The closed menu mounts its form on demand; use the build's public action ID for HTTP requests.
  const manifest = JSON.parse(await readFile(".next/server/server-reference-manifest.json", "utf8")) as {
    node: Record<string, { exportedName: string }>;
  };
  const logoutId = Object.entries(manifest.node).find(([, entry]) => entry.exportedName === "logoutAction")?.[0];
  assert.ok(logoutId, "logoutAction must be included in the production build");
  const logout = (headers: Record<string, string>) => fetch(`${origin}/inbox`, {
    method: "POST", body: "[]", redirect: "manual",
    headers: { "content-type": "text/plain;charset=UTF-8", "next-action": logoutId, origin, cookie, ...headers },
  });
  const rejectedLogout = await logout({ origin: "https://other.home", "x-forwarded-host": "other.home" });
  assert.match(await rejectedLogout.text(), /访问地址与站点配置不一致/);
  assert.equal(rejectedLogout.headers.get("set-cookie"), null);
  assert.equal(await db.session.count(), 1);

  const secondLogin = await submitAuthForm(origin, "/login", credentials);
  assert.equal(secondLogin.status, 303);
  const secondCookie = secondLogin.headers.get("set-cookie")?.split(";")[0];
  assert.ok(secondCookie);
  assert.equal(await db.session.count(), 2);
  const signedOut = await logout({});
  // Next.js fetch actions carry redirects in the response header with HTTP 200.
  assert.equal(signedOut.status, 200);
  assert.match(signedOut.headers.get("x-action-redirect") ?? "", /^\/login;/);
  assert.match(signedOut.headers.get("set-cookie") ?? "", /mailbox_session=;.*Expires=Thu, 01 Jan 1970/i);
  assert.equal(await db.session.findUnique({ where: { tokenHash: session.tokenHash } }), null);
  assert.equal(await db.session.count(), 1);
  await expectRedirect(await fetch(`${origin}/inbox`, { headers: { cookie }, redirect: "manual" }), "/login");
  const remainingInbox = await fetch(`${origin}/inbox`, { headers: { cookie: secondCookie } });
  assert.match(await remainingInbox.text(), /aria-label="用户菜单：Local-Test"/);
  const remainingSession = await db.session.findFirstOrThrow();
  await db.session.update({ where: { tokenHash: remainingSession.tokenHash }, data: { expiresAt: new Date(0) } });
  await expectRedirect(await fetch(`${origin}/inbox`, { headers: { cookie: secondCookie }, redirect: "manual" }), "/login");
  assert.doesNotMatch(output, /unstable value|blocking-prerender-current-time|outside of.*Suspense/);
});
