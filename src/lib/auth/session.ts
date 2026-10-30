import { createHash, randomBytes } from "node:crypto";
import type { AppConfig } from "@/lib/config";

export const SESSION_COOKIE_NAME = "mailbox_session";
export const SESSION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;

export function newSession(now: Date) {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: hashSessionToken(token),
    expiresAt: new Date(now.getTime() + SESSION_LIFETIME_SECONDS * 1000),
  };
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function isSessionToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function sessionCookieOptions(config: AppConfig, expires: Date) {
  return {
    secure: config.secureCookies,
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    expires,
  };
}
