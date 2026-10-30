import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAuthForm } from "../src/lib/auth/validation";
import { LoginRateLimiter } from "../src/lib/auth/rate-limit";
import { sessionCookieOptions } from "../src/lib/auth/session";

function form(username: string, password: string, confirmation?: string) {
  const data = new FormData();
  data.set("username", username);
  data.set("password", password);
  if (confirmation !== undefined) data.set("confirmPassword", confirmation);
  return data;
}

test("setup rejects missing, invalid and mismatching fields", () => {
  for (const data of [new FormData(), form("ab", "a long enough password", "a long enough password"), form("local", "short", "short"), form("local", "a long enough password", "something else")]) {
    assert.ok(parseAuthForm(data, "setup").fieldErrors);
  }
});

test("setup enforces the 8–128 character password boundaries", () => {
  for (const length of [7, 8, 128, 129]) {
    const password = "p".repeat(length);
    const result = parseAuthForm(form("testuser", password, password), "setup");
    if (length === 8 || length === 128) {
      assert.deepEqual(result.credentials, { username: "testuser", password });
      assert.equal(result.fieldErrors, undefined);
    } else {
      assert.equal(result.credentials, undefined);
      assert.equal(result.fieldErrors?.password, "密码须为 8–128 个字符。");
    }
  }
});

test("form parsing preserves username case and password whitespace", () => {
  assert.deepEqual(parseAuthForm(form(" TestUser ", "  a long password  ", "  a long password  "), "setup").credentials, {
    username: "TestUser", password: "  a long password  ",
  });
  assert.deepEqual(parseAuthForm(form(" TESTUSER ", "incorrect"), "login").credentials, {
    username: "TESTUSER", password: "incorrect",
  });
  assert.ok(parseAuthForm(form("testuser", "p".repeat(129)), "login").fieldErrors);
});

test("rate limiting bounds login work and recovers without a permanent lockout", () => {
  const limiter = new LoginRateLimiter();
  for (let attempt = 0; attempt < 5; attempt++) assert.equal(limiter.consume(1000), true);
  assert.equal(limiter.consume(1001), false);
  assert.equal(limiter.consume(60999), false);
  assert.equal(limiter.consume(61000), true);
});

test("HTTP and HTTPS cookies retain HttpOnly, SameSite and host-only scope", () => {
  const expiry = new Date("2026-11-06T00:00:00Z");
  for (const secureCookies of [false, true]) {
    const options = sessionCookieOptions({ origin: "unused", secureCookies }, expiry);
    assert.equal(options.secure, secureCookies);
    assert.equal(options.httpOnly, true);
    assert.equal(options.sameSite, "lax");
    assert.equal(options.path, "/");
    assert.equal(options.expires, expiry);
    assert.equal("domain" in options, false);
  }
});
