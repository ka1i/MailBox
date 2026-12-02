import { parseMicrosoftAccountType, type MicrosoftAccountType, validateMicrosoftTokens } from "./microsoft-oauth";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export type ImapCredentialOwner = { userId: string; connectionId: string };

function credentialContext(owner: ImapCredentialOwner): Buffer {
  // Tuple encoding avoids ambiguity when either ID contains a delimiter.
  return Buffer.from(JSON.stringify(["mailbox:imap:credential:v1", owner.userId, owner.connectionId]));
}

/** Uses the same key supplied by loadEncryptionKey as TOTP, with a separate purpose. */
export function encryptImapCredential(secret: string, key: Buffer, owner: ImapCredentialOwner): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(credentialContext(owner));
  const value = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), value]).toString("base64url");
}

export function decryptImapCredential(value: string, key: Buffer, owner: ImapCredentialOwner): string {
  const data = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(credentialContext(owner));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

/** Distinct purposes ensure OAuth envelopes cannot be used as legacy passwords. */
export function encryptPurpose(value: unknown, key: Buffer, context: readonly string[]): string {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(context)));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}
export function decryptPurpose(value: string, key: Buffer, context: readonly string[]): unknown {
  if (value.length > 200000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("Invalid credential");
  const data = Buffer.from(value, "base64url");
  if (data.length < 29) throw new Error("Invalid credential");
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0,12));
  decipher.setAAD(Buffer.from(JSON.stringify(context))); decipher.setAuthTag(data.subarray(12,28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)),decipher.final()]).toString("utf8"));
}
export function encryptMicrosoftCredential(value: import("./microsoft-oauth").MicrosoftTokens, key: Buffer, owner: ImapCredentialOwner, accountType: MicrosoftAccountType, clientId: string): string {
  if (typeof clientId !== "string" || !clientId.trim() || clientId.length > 256) throw new Error("Invalid credential");
  return encryptPurpose({version: 3, accountType: parseMicrosoftAccountType(accountType), clientId, tokens: validateMicrosoftTokens(value)}, key, ["mailbox:imap:microsoft:v3",owner.userId,owner.connectionId,accountType]);
}
export function decryptMicrosoftCredential(value: string, key: Buffer, owner: ImapCredentialOwner, accountType: MicrosoftAccountType = "personal"): {tokens: import("./microsoft-oauth").MicrosoftTokens; clientId: string | null} {
  parseMicrosoftAccountType(accountType);
  let envelope: unknown;
  let legacy = false;
  try { envelope = decryptPurpose(value,key,["mailbox:imap:microsoft:v3",owner.userId,owner.connectionId,accountType]); }
  catch {
    legacy = true;
    try { envelope = decryptPurpose(value,key,["mailbox:imap:microsoft:v2",owner.userId,owner.connectionId,accountType]); }
    catch (error) {
      // Legacy personal envelopes remain readable so callers can require reauthorization.
      if (accountType !== "personal") throw error;
      return {tokens: validateMicrosoftTokens(decryptPurpose(value,key,["mailbox:imap:microsoft:v1",owner.userId,owner.connectionId])), clientId: null};
    }
  }
  const v = envelope as {version: number; accountType: unknown; clientId: unknown; tokens: unknown};
  if (v?.version !== (legacy ? 2 : 3) || v.accountType !== accountType) throw new Error("Invalid credential");
  if (!legacy && (typeof v.clientId !== "string" || !v.clientId.trim() || v.clientId.length > 256)) throw new Error("Invalid credential");
  return {tokens: validateMicrosoftTokens(v.tokens), clientId: legacy ? null : v.clientId as string};
}
