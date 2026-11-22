import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { TransformCallback } from "node:stream";
import { MailParser } from "mailparser";
import { ImportedMessageError, parseImportedMessage } from "../src/lib/imap/mime";

const context = {
  internalDate: new Date("2026-12-01T08:09:10Z"),
  seen: true,
  flagged: false,
  mailboxAddress: "reader@example.com",
};
const fixture = (name: string) => readFile(new URL(`./fixtures/mail/${name}.eml`, import.meta.url));

test("decodes Chinese headers and charset, preserves grouped To/Cc recipients and IMAP state", async () => {
  const mail = await parseImportedMessage(await fixture("encoded-addresses"), context);
  assert.equal(mail.senderName, "张三");
  assert.equal(mail.senderEmail, "zhang@example.com");
  assert.equal(mail.subject, "你好，世界");
  assert.deepEqual(mail.to, [
    { name: "李四", email: "li@example.com" },
    { name: "", email: "second@example.com" },
    { name: "", email: "third@example.com" },
  ]);
  assert.deepEqual(mail.cc, [
    { name: "Copy", email: "copy@example.com" },
    { name: "", email: "other@example.com" },
  ]);
  assert.equal(mail.recipientName, "李四");
  assert.equal(mail.recipientEmail, "li@example.com");
  assert.deepEqual(mail.body, ["中文正在测试"]);
  assert.equal(mail.preview, "中文正在测试");
  assert.equal(mail.receivedAt.toISOString(), "2026-12-01T08:09:10.000Z");
  assert.equal(mail.isRead, true);
  assert.equal(mail.isStarred, false);
  assert.equal(mail.bodyTruncated, false);
});

test("HTML-only messages become text without scripts, image data or remote links", async () => {
  const mail = await parseImportedMessage(await fixture("html-only"), context);
  assert.match(mail.body.join("\n"), /Hello 世界/);
  assert.match(mail.body.join("\n"), /Read the update\./);
  assert.doesNotMatch(JSON.stringify(mail), /MIME_SCRIPT_EXECUTED|tracking.invalid|Tracking secret|cid:|color: red|<html>/);
});

test("empty content gets display fallbacks and absent recipients use the mailbox", async () => {
  const mail = await parseImportedMessage(await fixture("missing-content"), { ...context, seen: false, flagged: true });
  assert.equal(mail.subject, "（无主题）");
  assert.deepEqual(mail.body, ["此邮件没有可显示的文本正文"]);
  assert.deepEqual(mail.cc, []);
  assert.equal(mail.isRead, false);
  assert.equal(mail.isStarred, true);
  const absent = await parseImportedMessage(Buffer.from("\r\n"), context);
  assert.deepEqual(absent.to, []);
  assert.equal(absent.recipientEmail, "reader@example.com");
});

test("attachment bytes are discarded while decoded byte sizes and MIME types survive", async () => {
  const mail = await parseImportedMessage(await fixture("attachments"), context);
  assert.deepEqual(mail.attachments, [
    { name: "pixel.png", contentType: "image/png", sizeBytes: 5 },
    { name: "data.csv", contentType: "text/csv", sizeBytes: 4 },
  ]);
  assert.deepEqual(mail.body, ["See attached."]);
});

test("malformed MIME is recovered when the underlying parser accepts it", async () => {
  const mail = await parseImportedMessage(await fixture("malformed"), context);
  assert.equal(mail.subject, "Recovered");
  assert.deepEqual(mail.body, ["Recovered 中文"]);
});

test("display text stops at one MiB without splitting UTF-8 characters", async () => {
  const mail = await parseImportedMessage(await fixture("large-text"), context);
  const text = mail.body.join("\n");
  assert.equal(Buffer.byteLength(text), 1048575);
  assert.equal(text, "文😀".repeat(149796) + "文");
  assert.equal(mail.bodyTruncated, true);
  assert.ok(Array.from(mail.preview).length <= 200);
  assert.doesNotMatch(text, /\uFFFD/);
});

test("prefers nonempty plain text and falls back to HTML for whitespace-only plain text", async () => {
  const source = (plain: string) => Buffer.from(`Content-Type: multipart/alternative; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\n${plain}\r\n--x\r\nContent-Type: text/html\r\n\r\n<p>HTML body</p>\r\n--x--\r\n`);
  assert.deepEqual((await parseImportedMessage(source("Plain body"), context)).body, ["Plain body"]);
  assert.deepEqual((await parseImportedMessage(source("   "), context)).body, ["HTML body"]);
});

test("raw input over ten MiB is rejected without parsing; exact limit is accepted", async () => {
  await assert.rejects(parseImportedMessage(Buffer.alloc(10 * 1024 * 1024 + 1), context), (error: unknown) =>
    error instanceof ImportedMessageError && error.reason === "too_large");
  const source = Buffer.concat([Buffer.from("Content-Type: text/plain\r\n\r\n"), Buffer.alloc(10 * 1024 * 1024 - 28, 97)]);
  assert.equal(source.length, 10 * 1024 * 1024);
  assert.equal((await parseImportedMessage(source, context)).bodyTruncated, true);
});

test("true parser failures reject with a safe typed error without leaking raw diagnostics", async (t) => {
  t.mock.method(MailParser.prototype, "_transform", function (_chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
    callback(new Error("private raw server data and credentials"));
  });
  await assert.rejects(parseImportedMessage(await fixture("attachments"), context), (error: unknown) => {
    assert.ok(error instanceof ImportedMessageError);
    assert.equal(error.reason, "invalid_mime");
    assert.doesNotMatch(error.message, /private|credentials|server/);
    assert.equal(error.cause, undefined);
    return true;
  });
});

test("invalid INTERNALDATE is rejected instead of trusting the message Date header", async () => {
  await assert.rejects(parseImportedMessage(await fixture("encoded-addresses"), { ...context, internalDate: new Date(NaN) }), RangeError);
});

const htmlSource = (html: string) => Buffer.from(`Content-Type: text/html; charset=UTF-8\r\n\r\n${html}`);

test("HTML at the 100-element nesting boundary preserves its complete text", async () => {
  const html = "<b>".repeat(100) + "Complete boundary text" + "</b>".repeat(100);
  const mail = await parseImportedMessage(htmlSource(html), context);
  assert.deepEqual(mail.body, ["Complete boundary text"]);
  assert.equal(mail.bodyTruncated, false);
});

test("HTML beyond 100 nested elements rejects before DOM conversion", async () => {
  const html = "<b>".repeat(101) + "Too deep" + "</b>".repeat(101);
  await assert.rejects(parseImportedMessage(htmlSource(html), context), (error: unknown) =>
    error instanceof ImportedMessageError && error.reason === "invalid_mime");
});

test("HTML nesting follows parser semantics for unmatched closing tags, void tags and comments", async () => {
  await assert.rejects(parseImportedMessage(htmlSource("<b></b.x>".repeat(101)), context), (error: unknown) =>
    error instanceof ImportedMessageError && error.reason === "invalid_mime");
  const mail = await parseImportedMessage(htmlSource("<br>".repeat(101) + "<!--" + "<b>".repeat(101) + "-->Visible text"), context);
  assert.deepEqual(mail.body, ["Visible text"]);
  assert.equal(mail.bodyTruncated, false);
});
