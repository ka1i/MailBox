import { readFileSync } from "node:fs";
import { createServer, type TLSSocket } from "node:tls";

export const fixtureCertificate = readFileSync(new URL("../fixtures/imap-tls/certificate.crt", import.meta.url));
const key = readFileSync(new URL("../fixtures/imap-tls/private.key", import.meta.url));

export type FixtureMessage = { source: Buffer; size?: number; flags?: string[] };
export type FixtureOptions = {
  messages?: Map<number, FixtureMessage>;
  uidNext?: number;
  uidValidity?: string;
  authFailure?: boolean;
  oauthAccessToken?: string;
  pauseOn?: RegExp;
  disconnectOn?: RegExp;
  searchResult?: number[];
  searchResponse?: string | false;
  literalSize?: number;
  wrongOffset?: boolean;
  onCommand?: (command: string, messages: Map<number, FixtureMessage>, socket: TLSSocket) => void;
};

/** Minimal IMAP4rev1 fixture. No mutation command is implemented. */
export async function startImapServer(options: FixtureOptions = {}) {
  const messages = options.messages ?? new Map<number, FixtureMessage>();
  const commands: string[] = [];
  const sockets = new Set<TLSSocket>();
  const server = createServer({ key, cert: fixtureCertificate }, (socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    socket.setNoDelay(true);
    socket.write("* OK local fixture ready\r\n");
    let pending = "";
    socket.on("data", (bytes) => {
      pending += bytes.toString();
      let end: number;
      while ((end = pending.indexOf("\r\n")) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 2);
        const space = line.indexOf(" ");
        const tag = line.slice(0, space);
        const command = line.slice(space + 1);
        commands.push(command);
        options.onCommand?.(command, messages, socket);
        if (socket.destroyed) return;
        if (options.disconnectOn?.test(command)) { socket.destroy(); return; }
        if (options.pauseOn?.test(command)) continue;
        const done = (result = "OK completed") => socket.write(`${tag} ${result}\r\n`);
        if (/^CAPABILITY$/i.test(command)) socket.write(`* CAPABILITY IMAP4rev1${options.oauthAccessToken ? " AUTH=XOAUTH2 SASL-IR" : ""}\r\n`);
        else if (/^AUTHENTICATE XOAUTH2 /i.test(command)) {
          const value = Buffer.from(command.split(" ")[2], "base64").toString();
          if (options.authFailure || !options.oauthAccessToken || !value.includes(`\x01auth=Bearer ${options.oauthAccessToken}\x01`)) { done("NO [AUTHENTICATIONFAILED] rejected"); continue; }
        } else if (/^LOGIN /i.test(command)) {
          if (options.authFailure) { done("NO [AUTHENTICATIONFAILED] secret diagnostic"); continue; }
        } else if (/^LIST /i.test(command)) socket.write(`* LIST () "/" "${/INBOX/i.test(command) ? "INBOX" : ""}"\r\n`);
        else if (/^LSUB /i.test(command)) socket.write('* LSUB () "/" "INBOX"\r\n');
        else if (/^EXAMINE /i.test(command)) {
          const next = options.uidNext ?? Math.max(0, ...messages.keys()) + 1;
          socket.write(`* FLAGS (\\Seen \\Flagged)\r\n* ${messages.size} EXISTS\r\n* OK [UIDVALIDITY ${options.uidValidity ?? "123"}] stable\r\n* OK [UIDNEXT ${next}] next\r\n`);
          done("OK [READ-ONLY] selected"); continue;
        } else if (/^UID SEARCH /i.test(command)) {
          if (options.searchResponse !== undefined) {
            if (options.searchResponse !== false) socket.write(`${options.searchResponse}\r\n`);
            done(); continue;
          }
          const range = command.match(/UID (\d+)(?::(\d+))?$/i);
          if (!range) { done("BAD expected numeric UID search"); continue; }
          const lower = Number(range[1]);
          const upper = Number(range[2] ?? range[1]);
          const found = options.searchResult ?? [...messages.keys()].filter((uid) => uid >= lower && uid <= upper);
          socket.write(`* SEARCH${found.length ? ` ${found.join(" ")}` : ""}\r\n`);
        } else if (/^UID FETCH /i.test(command)) {
          const uid = Number(command.match(/^UID FETCH (\d+)/i)?.[1]);
          const message = messages.get(uid);
          if (message) {
            const partial = command.match(/BODY\.PEEK\[\]<(\d+)\.(\d+)>/i);
            if (partial) {
              const offset = Number(partial[1]);
              const body = message.source.subarray(offset, offset + Number(partial[2]));
              socket.write(`* 1 FETCH (UID ${uid} RFC822.SIZE ${message.size ?? message.source.length} BODY[]<${options.wrongOffset ? offset + 1 : offset}> {${options.literalSize ?? body.length}}\r\n`);
              if (options.literalSize) continue;
              // Separate writes exercise byte-fragment assembly without per-chunk timers.
              const mid = Math.floor(body.length / 2);
              socket.write(body.subarray(0, mid)); socket.write(body.subarray(mid)); socket.write(")\r\n");
            } else {
              socket.write(`* 1 FETCH (UID ${uid} RFC822.SIZE ${message.size ?? message.source.length} INTERNALDATE "01-Dec-2026 12:00:00 +0000" FLAGS (${(message.flags ?? []).join(" ")}))\r\n`);
            }
          }
        } else if (/^LOGOUT$/i.test(command)) {
          socket.write("* BYE logging out\r\n"); done(); socket.end(); continue;
        } else if (!/^NOOP$/i.test(command)) { done("BAD unsupported command"); continue; }
        done();
      }
    });
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture address");
  return {
    port: address.port, commands, messages, sockets,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}
