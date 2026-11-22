import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { ImapFlow } from "imapflow";
import { fixtureCertificate, startImapServer, type FixtureOptions } from "./helpers/imap-server";

const input = { host: "localhost", login: "fixture-user", password: "fixture-secret" };
const CAP = 10 * 1024 * 1024;
// Dynamic lookup gives an assertion failure, rather than an import crash, for the initial RED.
const transportModule = import("../src/lib/imap/transport").catch(() => undefined);
async function transport(factory?: (options: ConstructorParameters<typeof ImapFlow>[0]) => ImapFlow) {
  const loaded = await transportModule;
  assert.equal(typeof loaded?.createImapTransport, "function", "bounded IMAP transport must exist");
  return loaded!.createImapTransport(factory);
}
async function fixture(t: TestContext, options: FixtureOptions = {}, trusted = true) {
  const server = await startImapServer(options);
  t.after(() => server.close());
  const adapter = await transport((config = {}) => new ImapFlow({ ...config, host: "127.0.0.1", servername: "localhost", port: server.port,
    tls: { ...config.tls, ...(trusted ? { ca: fixtureCertificate } : {}) },
  }));
  const controller = new AbortController();
  return { ...server, adapter, controller, open: () => adapter.open(input, controller.signal) };
}
function safeCode(code: string) {
  return (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.equal((error as Error & { code: string }).code, code);
    assert.equal(error.message, code);
    assert.equal("cause" in error, false);
    assert.doesNotMatch(JSON.stringify(error), /fixture-secret|secret diagnostic/);
    return true;
  };
}

test("dense history after a large UID gap must allow persisted progress", async (t) => {
  const source = Buffer.from("a");
  const messages = new Map(Array.from({ length: 12_000 }, (_, index) => [1_000_000 + index, { source }] as const));
  const f = await fixture(t, { messages });
  const session = await f.open(); t.after(() => session.close());
  assert.equal(typeof session.scanPage, "function", "transport must expose bounded scan progress");
  let active = session;
  let cursor = 0;
  let scannedPages = 0;
  const received: number[] = [];
  while (true) {
    const page = await active.scanPage(cursor, received.length ? 1024 : 1);
    scannedPages++;
    assert.ok(page.scannedThrough > cursor);
    received.push(...page.uids);
    cursor = page.scannedThrough;
    if (scannedPages === 1) {
      assert.deepEqual(page, { uids: [], scannedThrough: 4096, exhausted: false });
      await active.close();
      active = await f.open(); t.after(() => active.close());
    }
    if (page.exhausted) break;
  }
  assert.deepEqual(received, Array.from({ length: 12_000 }, (_, index) => 1_000_000 + index));
  assert.equal(cursor, 1_011_999);
  const searches = f.commands.filter((command) => command.startsWith("UID SEARCH "));
  assert.equal(searches.length, scannedPages);
  for (const command of searches) {
    const range = command.match(/UID SEARCH UID (\d+):(\d+)$/);
    assert.ok(range, command);
    assert.ok(Number(range[2]) - Number(range[1]) < 4096, command);
  }
});

test("TLS remains verified and refuses an untrusted certificate before login", async (t) => {
  const f = await fixture(t, {}, false);
  await assert.rejects(f.open(), safeCode("tls"));
  assert.equal(f.commands.some((command) => command.startsWith("LOGIN ")), false);
});

test("read-only snapshot uses UID operations and streams unchanged bytes without writing flags", async (t) => {
  const source = Buffer.concat([Buffer.from("Subject: café\r\n\r\n"), Buffer.alloc(140_000, 97)]);
  const f = await fixture(t, { messages: new Map([[42, { source, flags: ["\\Seen", "\\Flagged"] }]]), uidNext: 90 });
  const session = await f.open();
  t.after(() => session.close());
  assert.equal(session.uidValidity, "123"); assert.equal(session.snapshotUpperUid, 89);
  assert.deepEqual(await session.scanPage(0, 5), { uids: [42], scannedThrough: 89, exhausted: true });
  f.messages.set(90, { source: Buffer.from("new arrival") });
  assert.deepEqual(await session.scanPage(42, 5), { uids: [], scannedThrough: 89, exhausted: true });
  const result = await session.read(42);
  assert.ok("source" in result);
  assert.deepEqual(result.source, source);
  assert.equal(result.internalDate.toISOString(), "2026-12-01T12:00:00.000Z");
  assert.equal(result.seen, true); assert.equal(result.flagged, true);
  await session.close(); await session.close();
  assert.ok(f.commands.some((command) => /^EXAMINE /i.test(command)));
  assert.ok(f.commands.filter((command) => /BODY\.PEEK\[\]</i.test(command)).length >= 3);
  assert.equal(f.commands.some((command) => /^(SELECT|STORE|MOVE|COPY|EXPUNGE|APPEND|DELETE|UID (?:STORE|MOVE|COPY|EXPUNGE))\b/i.test(command)), false);
  assert.equal(f.commands.filter((command) => command === "LOGOUT").length, 1);
});

test("empty mailbox sends no descending or wildcard UID search", async (t) => {
  const f = await fixture(t); const session = await f.open(); t.after(() => session.close());
  assert.deepEqual(await session.scanPage(0, 5), { uids: [], scannedThrough: 0, exhausted: true });
  assert.equal(f.commands.some((command) => command.startsWith("UID SEARCH")), false);
});

test("system flags preserve Seen and Flagged state regardless of letter case", async (t) => {
  const f = await fixture(t, { messages: new Map([
    [1, { source: Buffer.from("Subject: flags\r\n\r\nbody"), flags: ["\\seen", "\\FLAGGED", "custom-keyword"] }],
    [2, { source: Buffer.from("Subject: no flags\r\n\r\nbody"), flags: ["\\Answered", "custom-keyword"] }],
  ]) });
  const session = await f.open(); t.after(() => session.close());
  const flagged = await session.read(1);
  assert.ok("source" in flagged);
  assert.equal(flagged.seen, true);
  assert.equal(flagged.flagged, true);
  const other = await session.read(2);
  assert.ok("source" in other);
  assert.equal(other.seen, false);
  assert.equal(other.flagged, false);
});

test("empty scan pages advance one fixed range and only the final page is exhausted", async (t) => {
  const f = await fixture(t, { uidNext: 10_001 });
  const session = await f.open(); t.after(() => session.close());
  assert.deepEqual(await session.scanPage(0, 1), { uids: [], scannedThrough: 4096, exhausted: false });
  assert.deepEqual(await session.scanPage(4096, 1), { uids: [], scannedThrough: 8192, exhausted: false });
  assert.deepEqual(await session.scanPage(8192, 1), { uids: [], scannedThrough: 10_000, exhausted: true });
  assert.deepEqual(await session.scanPage(10_000, 1), { uids: [], scannedThrough: 10_000, exhausted: true });
  assert.deepEqual(await session.scanPage(20_000, 1), { uids: [], scannedThrough: 20_000, exhausted: true });
  assert.deepEqual(f.commands.filter((command) => command.startsWith("UID SEARCH ")), [
    "UID SEARCH UID 1:4096", "UID SEARCH UID 4097:8192", "UID SEARCH UID 8193:10000",
  ]);
});

test("page limits never skip unreturned matching UIDs or imply early exhaustion", async (t) => {
  const source = Buffer.from("a");
  const f = await fixture(t, { messages: new Map([[3, { source }], [7, { source }], [4096, { source }], [4097, { source }]]) });
  const session = await f.open(); t.after(() => session.close());
  assert.deepEqual(await session.scanPage(0, 1), { uids: [3], scannedThrough: 3, exhausted: false });
  assert.deepEqual(await session.scanPage(3, 2), { uids: [7, 4096], scannedThrough: 4096, exhausted: false });
  assert.deepEqual(await session.scanPage(4096, 1), { uids: [4097], scannedThrough: 4097, exhausted: true });
  assert.deepEqual(await session.scanPage(4097, 1), { uids: [], scannedThrough: 4097, exhausted: true });
  assert.equal(f.commands.some((command) => command.includes("*")), false);
});

test("a full result page with no withheld matches advances through the proven empty tail", async (t) => {
  const source = Buffer.from("a");
  const f = await fixture(t, { uidNext: 5001, messages: new Map([[3, { source }], [7, { source }]]) });
  const session = await f.open(); t.after(() => session.close());
  assert.deepEqual(await session.scanPage(0, 2), { uids: [3, 7], scannedThrough: 4096, exhausted: false });
  assert.deepEqual(await session.scanPage(4096, 2), { uids: [], scannedThrough: 5000, exhausted: true });
});

test("a full 4096-UID window of ten-digit UIDs fits protocol limits near uint32 maximum", async (t) => {
  const source = Buffer.from("a");
  const messages = new Map(Array.from({ length: 4096 }, (_, index) => [4_294_963_200 + index, { source }] as const));
  const f = await fixture(t, { messages });
  const session = await f.open(); t.after(() => session.close());
  assert.equal(session.snapshotUpperUid, 4_294_967_295);
  const page = await session.scanPage(4_294_963_199, 1024);
  assert.deepEqual(page, {
    uids: Array.from({ length: 1024 }, (_, index) => 4_294_963_200 + index),
    scannedThrough: 4_294_964_223, exhausted: false,
  });
  assert.deepEqual(await session.scanPage(4_294_963_199, 4096), {
    uids: Array.from({ length: 4096 }, (_, index) => 4_294_963_200 + index),
    scannedThrough: 4_294_967_295, exhausted: true,
  });
  assert.deepEqual(await session.scanPage(4_294_967_294, 1), { uids: [4_294_967_295], scannedThrough: 4_294_967_295, exhausted: true });
  assert.deepEqual(await session.scanPage(4_294_967_295, 1), { uids: [], scannedThrough: 4_294_967_295, exhausted: true });
});

test("UID results are sorted, deduplicated, and arguments are validated", async (t) => {
  const f = await fixture(t, { uidNext: 50, searchResult: [49, 42, 42, 41] });
  const session = await f.open(); t.after(() => session.close());
  assert.deepEqual(await session.scanPage(40, 1), { uids: [41], scannedThrough: 41, exhausted: false });
  await assert.rejects(session.scanPage(-1, 1), RangeError);
  await assert.rejects(session.scanPage(0, 0), RangeError);
  await assert.rejects(session.scanPage(0, Number.MAX_SAFE_INTEGER + 1), RangeError);
  await assert.rejects(session.read(50), RangeError);
});

test("declared oversize rejects before downloading", async (t) => {
  const f = await fixture(t, { messages: new Map([[1, { source: Buffer.from("a"), size: CAP + 1 }]]) });
  const session = await f.open(); t.after(() => session.close());
  assert.deepEqual(await session.read(1), { rejected: "too_large" });
  assert.equal(f.commands.some((command) => command.includes("BODY.PEEK")), false);
});

test("exact byte cap succeeds; a forged smaller size cannot hide the extra byte", async (t) => {
  const f = await fixture(t, { messages: new Map([[1, { source: Buffer.alloc(CAP, 97) }], [2, { source: Buffer.alloc(CAP + 1, 98), size: CAP }]]) });
  const session = await f.open(); t.after(() => session.close());
  const atCap = await session.read(1); assert.ok("source" in atCap); assert.equal(atCap.source.length, CAP);
  assert.deepEqual(await session.read(2), { rejected: "too_large" });
});

test("parser rejects an oversized literal announcement as a connection failure", async (t) => {
  const f = await fixture(t, { messages: new Map([[1, { source: Buffer.from("a") }]]), literalSize: CAP + 2 });
  const session = await f.open(); t.after(() => session.close());
  await assert.rejects(session.read(1), safeCode("connection"));
});

test("parser bounds non-literal search lines", async (t) => {
  const f = await fixture(t, { uidNext: 2, searchResult: Array.from({ length: 40_000 }, () => 1) });
  const session = await f.open(); t.after(() => session.close());
  await assert.rejects(session.scanPage(0, 1), safeCode("connection"));
});

test("UID listed then explicitly missing is vanished on a healthy generation", async (t) => {
  const f = await fixture(t, { messages: new Map([[7, { source: Buffer.from("a") }]]) });
  const session = await f.open(); t.after(() => session.close());
  assert.deepEqual(await session.scanPage(0, 1), { uids: [7], scannedThrough: 7, exhausted: true }); f.messages.clear();
  assert.deepEqual(await session.read(7), { rejected: "vanished" });
  assert.ok(f.commands.some((command) => /^UID SEARCH UID 7$/i.test(command)));
});

test("DownloadIncomplete for a wrong partial offset is not classified as vanished", async (t) => {
  const f = await fixture(t, { messages: new Map([[7, { source: Buffer.from("a") }]]), wrongOffset: true });
  const session = await f.open(); t.after(() => session.close());
  await assert.rejects(session.read(7), safeCode("connection"));
});

test("mid-download disappearance needs explicit UID absence confirmation", async (t) => {
  const f = await fixture(t, { messages: new Map([[7, { source: Buffer.alloc(140_000, 97) }]]), onCommand(command, messages) {
    if (/BODY\.PEEK\[\]<65536\./i.test(command)) messages.clear();
  } });
  const session = await f.open(); t.after(() => session.close());
  assert.deepEqual(await session.read(7), { rejected: "vanished" });
  assert.ok(f.commands.some((command) => /^UID SEARCH UID 7$/i.test(command)));
});

test("disconnect during fetch is a safe failure, never vanished", async (t) => {
  const f = await fixture(t, { uidNext: 8, disconnectOn: /^UID FETCH/i });
  const session = await f.open(); t.after(() => session.close());
  await assert.rejects(session.read(7), safeCode("connection"));
});

test("authentication errors contain only a safe code", async (t) => {
  const f = await fixture(t, { authFailure: true });
  await assert.rejects(f.open(), safeCode("authentication"));
});

for (const stage of ["connect", "examine", "search", "metadata", "stream", "logout"] as const) {
  test(`shared AbortSignal promptly closes a stalled ${stage}`, { timeout: 3000 }, async (t) => {
    const pauseOn = { connect: /^CAPABILITY$/, examine: /^EXAMINE /, search: /^UID SEARCH /, metadata: /^UID FETCH /, stream: /BODY\.PEEK\[\]<65536\./, logout: /^LOGOUT$/ }[stage];
    const f = await fixture(t, { pauseOn, messages: new Map([[7, { source: Buffer.alloc(140_000, 97) }]]) });
    let action: Promise<unknown>;
    if (stage === "connect" || stage === "examine") action = f.open();
    else {
      const session = await f.open(); t.after(() => session.close());
      action = stage === "search" ? session.scanPage(0, 1) : stage === "logout" ? session.close() : session.read(7);
    }
    const assertion = stage === "logout" ? action : assert.rejects(action, safeCode("timeout"));
    setTimeout(() => f.controller.abort(new Error("fixture-secret")), 30);
    await assertion;
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(f.sockets.size, 0);
  });
}

test("closing a stalled command is bounded without requiring caller cancellation", { timeout: 3000 }, async (t) => {
  const f = await fixture(t, { uidNext: 8, pauseOn: /^UID SEARCH / });
  const session = await f.open();
  const command = assert.rejects(session.scanPage(0, 1), safeCode("connection"));
  await session.close();
  await command;
});

test("changed mailbox generation cannot establish that an absent UID vanished", async (t) => {
  const server = await startImapServer({ uidNext: 8 }); t.after(() => server.close());
  const adapter = await transport((config) => {
    const client = new ImapFlow({ ...config, host: "127.0.0.1", servername: "localhost", port: server.port, tls: { ca: fixtureCertificate, rejectUnauthorized: true } });
    const original = client.search.bind(client);
    client.search = async (...args) => {
      const result = await original(...args);
      // Simulate a library-observed generation transition at the dependency boundary.
      if (client.mailbox) client.mailbox.uidValidity = BigInt(999);
      return result;
    };
    return client;
  });
  const session = await adapter.open(input, new AbortController().signal); t.after(() => session.close());
  await assert.rejects(session.read(7), safeCode("connection"));
});

test("client construction errors cannot leak third-party diagnostics", async () => {
  const adapter = await transport(() => { throw new Error("fixture-secret"); });
  await assert.rejects(adapter.open(input, new AbortController().signal), safeCode("connection"));
});

test("opening has a hard ten-second deadline independent of socket inactivity", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let closed = false;
  const adapter = await transport((config) => {
    const client = new ImapFlow(config);
    client.connect = () => new Promise(() => {});
    client.close = () => { closed = true; };
    return client;
  });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const opening = assert.rejects(adapter.open(input, controller.signal), safeCode("timeout"));
  t.mock.timers.tick(10_000);
  await Promise.resolve();
  assert.equal(closed, true);
  await opening;
});

test("UIDVALIDITY outside the protocol uint32 range fails before returning a session", async (t) => {
  const f = await fixture(t, { uidValidity: "4294967296" });
  await assert.rejects(f.open(), safeCode("connection"));
});

for (const searchResponse of [false, "* SEARCH 1 broken", "* SEARCH 0", "* SEARCH 999"] as const) {
  test(`incomplete or invalid SEARCH cannot establish exhaustion: ${searchResponse}`, async (t) => {
    const f = await fixture(t, { uidNext: 8, searchResponse });
    const session = await f.open(); t.after(() => session.close());
    await assert.rejects(session.scanPage(0, 1), safeCode("connection"));
  });
}
