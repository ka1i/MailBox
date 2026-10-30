import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { getAppConfig, isTrustedOrigin, resolveDatabaseUrl } from "../src/lib/config";

test("cookie security follows the external URL, including a custom HTTPS port", () => {
  assert.deepEqual(getAppConfig({ APP_URL: "https://mail.home:8443/" }), {
    origin: "https://mail.home:8443",
    secureCookies: true,
  });
  assert.equal(getAppConfig({ APP_URL: "http://192.168.1.20:3000" }).secureCookies, false);
});

test("origin validation rejects other sites, ports and missing origins", () => {
  const config = getAppConfig({ APP_URL: "https://mail.home:8443" });
  assert.equal(isTrustedOrigin("https://mail.home:8443", config), true);
  for (const origin of [null, "null", "https://evil.home", "https://mail.home", "http://mail.home:8443", "https://mail.home:8443.evil.test"]) {
    assert.equal(isTrustedOrigin(origin, config), false);
  }
});

test("invalid deployment URLs fail instead of silently weakening cookies", () => {
  for (const url of ["invalid", "ftp://mail.home", "https://user:pass@mail.home", "https://mail.home/inbox", "https://mail.home/?test=1", "https://mail.home/#fragment"]) {
    assert.throws(() => getAppConfig({ APP_URL: url }), /APP_URL|Invalid URL/);
  }
});

test("database paths resolve from the project root", () => {
  assert.equal(resolveDatabaseUrl(), `file:${resolve("data/mailbox.db")}`);
  assert.equal(resolveDatabaseUrl("file:./data/example.db"), `file:${resolve("data/example.db")}`);
  const absolutePath = resolve("data/mailbox with spaces.db");
  assert.equal(resolveDatabaseUrl(`file:${absolutePath}`), `file:${absolutePath}`);
  assert.equal(resolveDatabaseUrl(pathToFileURL(absolutePath).href), `file:${absolutePath}`);
});

test("invalid database URLs fail before opening a database", () => {
  for (const value of ["", "postgresql://localhost/mailbox", "file:", "file:./mailbox.db?mode=memory", "file:./mailbox.db#fragment"]) {
    assert.throws(() => resolveDatabaseUrl(value));
  }
});

for (const character of ["?", "#"]) {
  test(`file URLs containing encoded ${character} are rejected`, () => {
    const url = pathToFileURL(resolve(`data/mail${character}box.db`)).href;
    assert.throws(() => resolveDatabaseUrl(url), /DATABASE_URL/);
  });
}
