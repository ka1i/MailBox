import { createHash, randomBytes, randomUUID } from "node:crypto";
import { TOTP, Secret } from "otpauth";
import type { Prisma, User } from "@/generated/prisma/client";
import { decryptSecret, type EncryptionKey } from "./encryption";

export const CHALLENGE_COOKIE_NAME = "mailbox_login_challenge";
export function newTotp(username: string) {
  const totp = new TOTP({
    issuer: "Mailbox",
    label: username,
    secret: new Secret({ size: 20 }),
  });
  return { secret: totp.secret.base32, uri: totp.toString() };
}
export function totpCounter(
  secret: string,
  code: string,
  now: Date,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const delta = new TOTP({ secret }).validate({
    token: code,
    timestamp: now.getTime(),
    window: 1,
  });
  return delta === null ? null : Math.floor(now.getTime() / 30_000) + delta;
}
export function recoveryHash(userId: string, code: string) {
  return createHash("sha256")
    .update(`${userId}:${code.replace(/[-\s]/g, "").toUpperCase()}`)
    .digest("hex");
}
export async function createRecoveryCodes(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  const id = randomUUID();
  const codes = Array.from({ length: 10 }, () =>
    randomBytes(10).toString("hex").toUpperCase().match(/.{5}/g)!.join("-"),
  );
  await tx.recoveryCode.deleteMany({ where: { userId } });
  await tx.recoveryCode.createMany({
    data: codes.map((code) => ({
      userId,
      batchId: id,
      codeHash: recoveryHash(userId, code),
    })),
  });
  return { id, codes };
}
export async function consumeSecondFactor(
  tx: Prisma.TransactionClient,
  user: User,
  code: string,
  recovery: boolean,
  now: Date,
  key: EncryptionKey,
): Promise<boolean> {
  if (!user.twoFactorSecret || code.length > 100) return false;
  if (recovery) {
    const result = await tx.recoveryCode.deleteMany({
      where: { userId: user.id, codeHash: recoveryHash(user.id, code) },
    });
    return result.count === 1;
  }
  const counter = totpCounter(
    decryptSecret(user.twoFactorSecret, key(), user.id),
    code.trim(),
    now,
  );
  if (counter === null || counter <= user.twoFactorCounter) return false;
  const result = await tx.user.updateMany({
    where: {
      id: user.id,
      credentialVersion: user.credentialVersion,
      twoFactorCounter: { lt: counter },
    },
    data: { twoFactorCounter: counter },
  });
  return result.count === 1;
}
