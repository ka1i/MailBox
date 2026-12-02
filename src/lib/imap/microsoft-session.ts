import type { Prisma } from "@/generated/prisma/client";
import { hashSessionToken, isSessionToken } from "@/lib/auth/session";
import { MicrosoftOAuthError } from "./microsoft-oauth";
export type MicrosoftSession = { sessionHash: string; userId: string; credentialVersion: number };
/** Called under the owner write lock at the final commit as well as before network work. */
export async function requireMicrosoftSession(db: Pick<Prisma.TransactionClient, "session">, token: string, now: Date, expected?: MicrosoftSession): Promise<MicrosoftSession> {
  if (!isSessionToken(token)) throw new MicrosoftOAuthError("oauth_invalid");
  const row = await db.session.findUnique({ where: { tokenHash: hashSessionToken(token) }, include: { user: { select: { credentialVersion: true } } } });
  if (!row || row.expiresAt <= now || row.credentialVersion !== row.user.credentialVersion || (expected && (expected.sessionHash !== row.tokenHash || expected.userId !== row.userId || expected.credentialVersion !== row.credentialVersion))) throw new MicrosoftOAuthError("oauth_invalid");
  return { sessionHash: row.tokenHash, userId: row.userId, credentialVersion: row.credentialVersion };
}
