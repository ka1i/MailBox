import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import type { ImapConnectionInput } from "./types";

export class ImapConfigurationError extends Error {
  readonly code = "invalid_configuration";

  constructor() {
    super("Invalid IMAP configuration");
    this.name = "ImapConfigurationError";
  }
}

function normalizeHost(value: string): string {
  if (typeof value !== "string" || value.length > 253) throw new ImapConfigurationError();
  const host = value.trim().replace(/[\u3002\uff0e\uff61]/gu, ".").replace(/\.$/u, "");
  // Accept DNS names only, before invoking the more permissive URL host parser.
  if (!host || !/^[\p{L}\p{N}\p{M}.-]+$/u.test(host)) throw new ImapConfigurationError();
  const ascii = domainToASCII(host).toLowerCase();
  const labels = ascii.split(".");
  if (!ascii || ascii.length > 253 || isIP(ascii) || labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))) {
    throw new ImapConfigurationError();
  }
  return ascii;
}

/** Comma-separated, exact DNS hostnames. Missing configuration denies all hosts. */
export function parseAllowedImapHosts(value: string | undefined): ReadonlySet<string> {
  if (value === undefined || value.trim() === "") return new Set();
  return new Set(value.split(",").map(normalizeHost));
}

export function validateImapConnectionInput(input: ImapConnectionInput, allowedHosts: ReadonlySet<string>): ImapConnectionInput {
  if (!input || typeof input !== "object") throw new ImapConfigurationError();
  const host = normalizeHost(input.host);
  if (!allowedHosts.has(host)) throw new ImapConfigurationError();
  for (const [value, limit] of [[input.login, 1024], [input.password, 4096]] as const) {
    if (typeof value !== "string" || !value.trim() || value.length > limit) throw new ImapConfigurationError();
  }
  return { host, login: input.login, password: input.password };
}
