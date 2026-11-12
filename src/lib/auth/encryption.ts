import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveDatabaseUrl } from "@/lib/config";

export type EncryptionKey = () => Buffer;

export function loadEncryptionKey(): Buffer {
  const directory = dirname(
    resolveDatabaseUrl(process.env.DATABASE_URL).slice(5),
  );
  const path = join(directory, "encryption.key");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    const key = readFileSync(path);
    if (key.length !== 32) throw new Error("Invalid encryption key");
    return key;
  } catch (error) {
    if (
      !(
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      )
    )
      throw error;
  }
  try {
    writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (
      !(
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "EEXIST"
      )
    )
      throw error;
  }
  const key = readFileSync(path);
  if (key.length !== 32) throw new Error("Invalid encryption key");
  return key;
}

export function encryptSecret(
  secret: string,
  key: Buffer,
  userId: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`mailbox:totp:${userId}`));
  const value = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), value]).toString("base64url");
}

export function decryptSecret(
  value: string,
  key: Buffer,
  userId: string,
): string {
  const data = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(`mailbox:totp:${userId}`));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([
    decipher.update(data.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
}
