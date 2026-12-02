import { ImapFlow, type ImapFlowOptions } from "imapflow";
import type { Readable } from "node:stream";
import { RAW_MESSAGE_LIMIT } from "./limits";
import type { ImapTransportInput, ImapReadResult, ImapSession, ImapTransport } from "./types";

const MAX_UID = 0xffff_ffff;
const CHUNK_BYTES = 64 * 1024;
const RESPONSE_LINE_LIMIT = 64 * 1024;
// 4096 uint32 UIDs need at most 45,056 decimal/separator bytes, below the
// 64 KiB line and 10,000-token parser limits even at the largest protocol UID.
const UID_SCAN_WIDTH = 4096;
const OPEN_DEADLINE_MS = 10_000;
const SESSION_DEADLINE_MS = 60_000;
const CLEANUP_DEADLINE_MS = 1_000;
type TransportErrorCode = "authentication" | "connection" | "tls" | "timeout";

/** Deliberately retains neither the server diagnostic nor its Error cause. */
export class ImapTransportError extends Error {
  constructor(readonly code: TransportErrorCode) {
    super(code);
    this.name = "ImapTransportError";
  }
}

function classify(error: unknown): ImapTransportError {
  if (error instanceof ImapTransportError) return error;
  const detail = error && typeof error === "object" ? error as { code?: string; authenticationFailed?: boolean; tlsFailed?: boolean } : {};
  if (detail.authenticationFailed) return new ImapTransportError("authentication");
  if (detail.tlsFailed || /^(?:ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$|UNABLE_TO_VERIFY_LEAF_SIGNATURE$)/u.test(detail.code ?? "")) return new ImapTransportError("tls");
  if (["CONNECT_TIMEOUT", "GREETING_TIMEOUT", "ETIMEOUT", "ETIMEDOUT"].includes(detail.code ?? "")) return new ImapTransportError("timeout");
  return new ImapTransportError("connection");
}

/** Factory injection is for alternate transports/tests; product callers use the default. */
export function createImapTransport(factory: (options: ImapFlowOptions) => ImapFlow = (options) => new ImapFlow(options)): ImapTransport {
  return {
    async open(input: ImapTransportInput, signal: AbortSignal): Promise<ImapSession> {
      if (signal.aborted) throw new ImapTransportError("timeout");
      let client: ImapFlow;
      try { client = factory({
        host: input.host, port: 993, secure: true,
        auth: "authType" in input ? { user: input.login, accessToken: input.accessToken } : { user: input.login, pass: input.password },
        tls: { rejectUnauthorized: true }, logger: false,
        disableAutoIdle: true, disableCompression: true,
        connectionTimeout: OPEN_DEADLINE_MS, greetingTimeout: OPEN_DEADLINE_MS, socketTimeout: 30_000,
        maxLiteralSize: RAW_MESSAGE_LIMIT + 1,
        maxResponseSize: RAW_MESSAGE_LIMIT + 1 + RESPONSE_LINE_LIMIT,
        maxLineLength: RESPONSE_LINE_LIMIT, maxResponseTokens: 10_000,
      }); } catch (error) { throw classify(error); }
      let failure: ImapTransportError | undefined;
      let closing = false;
      let release: (() => void) | undefined;
      let content: Readable | undefined;
      let cancel: (reason: ImapTransportError) => void = () => {};
      const interrupted = new Promise<never>((_, reject) => { cancel = reject; });
      // The signal may fire while no public method is awaiting interruption.
      void interrupted.catch(() => {});
      const fail = (error: unknown) => {
        if (failure) return;
        failure = classify(error);
        cancel(failure);
        content?.destroy(failure);
        client.close();
      };
      const abort = () => fail(new ImapTransportError("timeout"));
      client.on("error", fail);
      client.on("close", () => { if (!closing) fail(new ImapTransportError("connection")); });
      signal.addEventListener("abort", abort, { once: true });
      const deadline = setTimeout(abort, SESSION_DEADLINE_MS);
      deadline.unref();
      // Covers the entire handshake and EXAMINE, including dependencies that clamp timeouts.
      const openDeadline = setTimeout(abort, OPEN_DEADLINE_MS);
      openDeadline.unref();
      const dispose = () => {
        clearTimeout(deadline);
        clearTimeout(openDeadline);
        signal.removeEventListener("abort", abort);
        release?.(); release = undefined;
      };
      const wait = async <T>(work: Promise<T>): Promise<T> => {
        try { return await Promise.race([work, interrupted]); }
        catch (error) { throw failure ?? error; }
      };
      let uidValidity: string;
      let snapshotUpperUid: number;
      try {
        await wait(client.connect());
        const lock = await wait(client.getMailboxLock("INBOX", { readOnly: true, acquireTimeout: 10_000 }));
        release = () => lock.release();
        const mailbox = client.mailbox;
        if (!mailbox || !mailbox.readOnly || mailbox.path !== "INBOX" || typeof mailbox.uidValidity !== "bigint" || mailbox.uidValidity <= BigInt(0) || mailbox.uidValidity > BigInt(MAX_UID) || !Number.isInteger(mailbox.uidNext) || mailbox.uidNext < 1 || mailbox.uidNext > MAX_UID + 1) throw new ImapTransportError("connection");
        uidValidity = mailbox.uidValidity.toString();
        snapshotUpperUid = mailbox.uidNext - 1;
        clearTimeout(openDeadline);
      } catch (error) {
        fail(error); dispose(); throw failure;
      }
      const healthy = () => {
        if (failure) throw failure;
        if (closing || !client.usable || !client.mailbox || client.mailbox.path !== "INBOX" || !client.mailbox.readOnly || client.mailbox.uidValidity.toString() !== uidValidity) throw new ImapTransportError("connection");
      };
      const search = async (lower: number, upper: number) => {
        healthy();
        const found = await wait(client.search({ uid: lower === upper ? String(lower) : `${lower}:${upper}` }, { uid: true, strict: true }));
        healthy();
        if (!Array.isArray(found) || found.some((uid) => !Number.isInteger(uid) || uid < lower || uid > upper)) throw new ImapTransportError("connection");
        return [...new Set(found)].sort((a, b) => a - b);
      };
      const absent = async (uid: number) => (await search(uid, uid)).length === 0;
      // Serialize operations so a download owns the command stream through its final chunk.
      let tail: Promise<unknown> = Promise.resolve();
      const operation = <T>(work: () => Promise<T>): Promise<T> => {
        const result = tail.then(async () => {
          try { healthy(); return await work(); }
          catch (error) { fail(error); throw failure; }
        });
        tail = result.catch(() => {});
        return result;
      };
      let closePromise: Promise<void> | undefined;
      return {
        uidValidity, snapshotUpperUid,
        scanPage(afterUid, limit) {
          if (!Number.isInteger(afterUid) || afterUid < 0 || afterUid > MAX_UID || !Number.isSafeInteger(limit) || limit < 1) return Promise.reject(new RangeError("Invalid UID page"));
          return operation(async () => {
            if (afterUid >= snapshotUpperUid) return { uids: [], scannedThrough: afterUid, exhausted: true };
            const upper = Math.min(snapshotUpperUid, afterUid + UID_SCAN_WIDTH);
            const found = await search(afterUid + 1, upper);
            const uids = found.slice(0, limit);
            // Never checkpoint past a matching UID withheld by the page limit.
            const scannedThrough = found.length > limit ? uids[uids.length - 1] : upper;
            return { uids, scannedThrough, exhausted: scannedThrough >= snapshotUpperUid };
          });
        },
        read(uid): Promise<ImapReadResult> {
          if (!Number.isInteger(uid) || uid < 1 || uid > snapshotUpperUid) return Promise.reject(new RangeError("Invalid message UID"));
          return operation(async () => {
            const metadata = await wait(client.fetchOne(uid, { uid: true, size: true, internalDate: true, flags: true }, { uid: true }));
            healthy();
            if (!metadata) {
              if (await absent(uid)) return { rejected: "vanished" };
              throw new ImapTransportError("connection");
            }
            if (metadata.uid !== uid || !(metadata.internalDate instanceof Date) || !Number.isFinite(metadata.internalDate.getTime()) || !metadata.flags || !Number.isFinite(metadata.size) || metadata.size! < 0) throw new ImapTransportError("connection");
            if (metadata.size! > RAW_MESSAGE_LIMIT) return { rejected: "too_large" };
            let bytes = 0;
            const chunks: Buffer[] = [];
            try {
              const download = await wait(client.download(String(uid), undefined, { uid: true, chunkSize: CHUNK_BYTES, maxBytes: RAW_MESSAGE_LIMIT + 1 }));
              if (!download.content) {
                if (await absent(uid)) return { rejected: "vanished" };
                throw new ImapTransportError("connection");
              }
              content = download.content;
              // Keep an observer even when abort wins the outer race.
              content.on("error", () => {});
              await wait((async () => {
                for await (const chunk of content!) {
                  const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                  bytes += buffer.length;
                  if (bytes <= RAW_MESSAGE_LIMIT) chunks.push(buffer);
                }
              })());
              healthy();
              if (bytes > RAW_MESSAGE_LIMIT) return { rejected: "too_large" };
              const flags = new Set([...metadata.flags].map((flag) => flag.toLowerCase()));
              return { source: Buffer.concat(chunks, bytes), internalDate: metadata.internalDate, seen: flags.has("\\seen"), flagged: flags.has("\\flagged") };
            } catch (error) {
              if (error && typeof error === "object" && "code" in error && error.code === "DownloadIncomplete" && await absent(uid)) return { rejected: "vanished" };
              throw error;
            } finally { content?.destroy(); content = undefined; }
          });
        },
        close() {
          closePromise ??= (async () => {
            const timer = setTimeout(() => client.close(), CLEANUP_DEADLINE_MS);
            try {
              await tail;
              closing = true;
              release?.(); release = undefined;
              if (!failure && client.usable) await wait(client.logout());
            } catch { /* Cleanup cannot replace an operation's safe failure. */ }
            finally { closing = true; client.close(); clearTimeout(timer); dispose(); }
          })();
          return closePromise;
        },
      };
    },
  };
}
