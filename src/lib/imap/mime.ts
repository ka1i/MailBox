import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { convert } from "html-to-text";
import { Parser as HtmlParser } from "htmlparser2";
import { MailParser, type AddressObject, type EmailAddress, type MessageText } from "mailparser";
import type { ImportedMailContent } from "@/lib/imap/types";
import type { MailAddress } from "@/lib/mail/types";

import { RAW_MESSAGE_LIMIT } from "./limits";
export { RAW_MESSAGE_LIMIT } from "./limits";
const DISPLAY_TEXT_LIMIT = 1024 * 1024;
const HTML_NESTING_LIMIT = 100;

/** Safe per-message rejections. Raw parser diagnostics must not reach UI or logs. */
export class ImportedMessageError extends Error {
  constructor(public readonly reason: "too_large" | "invalid_mime") {
    super(reason === "too_large" ? "邮件超过大小限制。" : "无法解析邮件内容。");
    this.name = "ImportedMessageError";
  }
}

function addresses(header: AddressObject | AddressObject[] | undefined): MailAddress[] {
  const flatten = (entries: EmailAddress[]): MailAddress[] => entries.flatMap((entry) =>
    entry.group ? flatten(entry.group) : entry.address ? [{ name: entry.name, email: entry.address }] : [],
  );
  return (Array.isArray(header) ? header : header ? [header] : []).flatMap((value) => flatten(value.value));
}

function boundText(text: string) {
  const bytes = Buffer.from(text);
  if (bytes.length <= DISPLAY_TEXT_LIMIT) return { text, truncated: false };
  let end = DISPLAY_TEXT_LIMIT;
  // The first excluded byte identifies whether the boundary splits a code point.
  while ((bytes[end] & 0xc0) === 0x80) end--;
  return { text: bytes.subarray(0, end).toString("utf8"), truncated: true };
}

function assertBoundedHtmlNesting(html: string) {
  let depth = 0;
  let exceeded = false;
  // Use the converter's own parser semantics without building a DOM. Its DOM parse
  // has quadratic cost for deep nesting; the converter's traversal limit is too late.
  const parser = new HtmlParser({
    onopentag() {
      if (++depth > HTML_NESTING_LIMIT) {
        exceeded = true;
        parser.pause();
      }
    },
    onclosetag() {
      depth--;
    },
  });
  parser.end(html);
  if (exceeded) throw new ImportedMessageError("invalid_mime");
}

/** INTERNALDATE and flags are trusted protocol metadata; message headers never override them. */
export async function parseImportedMessage(
  source: Buffer,
  context: { internalDate: Date; seen: boolean; flagged: boolean; mailboxAddress: string },
): Promise<ImportedMailContent> {
  if (source.length > RAW_MESSAGE_LIMIT) throw new ImportedMessageError("too_large");
  if (!Number.isFinite(context.internalDate.getTime())) throw new RangeError("Invalid IMAP INTERNALDATE");

  const parser = new MailParser({
    skipHtmlToText: true,
    skipTextToHtml: true,
    skipImageLinks: true,
    checksumAlgo: false,
  });
  const attachments: ImportedMailContent["attachments"] = [];
  let text: MessageText = { type: "text" };
  let activeAttachment: Readable | undefined;
  parser.on("error", () => activeAttachment?.destroy());
  const parsing = pipeline(Readable.from([source]), parser);
  const consuming = (async () => {
    try {
      for await (const part of parser) {
        if (part.type === "text") {
          text = part;
          continue;
        }
        activeAttachment = part.content;
        let sizeBytes = 0;
        // Drain before release: early release disables the parser's attachment backpressure.
        for await (const chunk of part.content) sizeBytes += Buffer.byteLength(chunk);
        attachments.push({ name: part.filename || "未命名附件", contentType: part.contentType, sizeBytes });
        part.release?.();
        activeAttachment = undefined;
      }
    } catch (error) {
      parser.destroy(error instanceof Error ? error : new Error("MIME stream failed"));
      throw error;
    }
  })();
  try {
    await Promise.all([parsing, consuming]);
    const plain = text.text?.trim();
    if (!plain && text.html) assertBoundedHtmlNesting(text.html);
    const displayed = plain || (text.html ? convert(text.html, {
      wordwrap: false,
      selectors: [
        { selector: "script", format: "skip" },
        { selector: "style", format: "skip" },
        { selector: "img", format: "skip" },
        { selector: "a", options: { ignoreHref: true } },
        ...["h1", "h2", "h3", "h4", "h5", "h6"].map((selector) => ({ selector, options: { uppercase: false } })),
      ],
      // Input size and nesting are checked before DOM parsing. Do not silently
      // truncate traversal of content accepted by the nesting guard.
      limits: { maxInputLength: Infinity },
    }).trim() : "") || "此邮件没有可显示的文本正文";
    const bounded = boundText(displayed);
    const to = addresses(parser.to);
    const cc = addresses(parser.cc);
    const sender = addresses(parser.from)[0] || { name: "", email: "" };
    const recipient = to[0] || { name: "", email: context.mailboxAddress };
    return {
      senderName: sender.name,
      senderEmail: sender.email,
      recipientName: recipient.name,
      recipientEmail: recipient.email,
      to,
      cc,
      subject: parser.subject?.trim() || "（无主题）",
      preview: Array.from(bounded.text.replace(/\s+/g, " ")).slice(0, 200).join(""),
      body: bounded.text.split(/\n\s*\n/),
      bodyTruncated: bounded.truncated,
      attachments,
      receivedAt: new Date(context.internalDate),
      isRead: context.seen,
      isStarred: context.flagged,
    };
  } catch {
    activeAttachment?.destroy();
    parser.destroy();
    await Promise.allSettled([parsing, consuming]);
    throw new ImportedMessageError("invalid_mime");
  }
}
