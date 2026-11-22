import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAllowedImapHosts, validateImapConnectionInput } from "../src/lib/imap/config";

const connection = { host: "imap.example.com", login: " User@Example.COM ", password: " App Password \t" };

test("IMAP allowlists normalize IDNA, case and a trailing DNS dot", () => {
  const hosts = parseAllowedImapHosts(" IMAP.Example.COM., imap.例子.测试,imap.example.com ");
  assert.deepEqual([...hosts], ["imap.example.com", "imap.xn--fsqu00a.xn--0zwm56d"]);
  assert.deepEqual(validateImapConnectionInput({ ...connection, host: " IMAP.EXAMPLE.COM. " }, hosts), connection);
  assert.equal(validateImapConnectionInput({ ...connection, host: "IMAP.例子.测试." }, hosts).host, "imap.xn--fsqu00a.xn--0zwm56d");
});

test("IMAP connection validation fails closed when no exact host is allowed", () => {
  for (const value of [undefined, "", " \t "]) {
    const hosts = parseAllowedImapHosts(value);
    assert.equal(hosts.size, 0);
    assert.throws(() => validateImapConnectionInput(connection, hosts), { code: "invalid_configuration" });
  }
  assert.throws(() => validateImapConnectionInput({ ...connection, host: "sub.imap.example.com" }, parseAllowedImapHosts(connection.host)), { code: "invalid_configuration" });
});

test("IMAP host configuration rejects IPs, URLs, ports, wildcards and malformed DNS names", () => {
  const allowed = parseAllowedImapHosts(connection.host);
  for (const host of ["127.0.0.1", "127.1", "2130706433", "0x7f000001", "::1", "[::1]", "https://imap.example.com", "imap.example.com:993", "*.example.com", "imap.example.com/path", "imap.example.com?x", "imap.example.com#x", "a@imap.example.com", "imap%2eexample.com", "a..example.com", "-imap.example.com", "imap_.example.com", "imap.example.com..", "a".repeat(64) + ".com"]) {
    assert.throws(() => parseAllowedImapHosts(host), { code: "invalid_configuration" }, host);
    assert.throws(() => validateImapConnectionInput({ ...connection, host }, allowed), { code: "invalid_configuration" }, host);
  }
  assert.throws(() => parseAllowedImapHosts("imap.example.com,,other.example.com"), { code: "invalid_configuration" });
});

test("IMAP login and authorization code retain their exact content while enforcing nonempty bounded inputs", () => {
  const allowed = parseAllowedImapHosts(connection.host);
  assert.deepEqual(validateImapConnectionInput(connection, allowed), connection);
  assert.equal(validateImapConnectionInput({ ...connection, login: "a".repeat(1024), password: "x".repeat(4096) }, allowed).password.length, 4096);
  for (const input of [
    { ...connection, login: " \t " }, { ...connection, password: " \t " },
    { ...connection, login: "a".repeat(1025) }, { ...connection, password: "x".repeat(4097) },
    { ...connection, host: "a".repeat(254) }, { ...connection, login: undefined }, null,
  ]) assert.throws(() => validateImapConnectionInput(input as typeof connection, allowed), { code: "invalid_configuration" });
  const maxHost = ["a".repeat(63), "b".repeat(63), "c".repeat(63), "d".repeat(61)].join(".");
  assert.equal(validateImapConnectionInput({ ...connection, host: maxHost }, parseAllowedImapHosts(maxHost)).host.length, 253);
});
