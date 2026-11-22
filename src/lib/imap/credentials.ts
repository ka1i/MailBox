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
