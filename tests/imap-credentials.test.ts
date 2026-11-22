import assert from "node:assert/strict";
import { test } from "node:test";
import { decryptImapCredential, encryptImapCredential } from "../src/lib/imap/credentials";
import { decryptSecret, encryptSecret } from "../src/lib/auth/encryption";

const key = Buffer.alloc(32, 1);
const owner = { userId: "alice", connectionId: "connection-a" };

test("IMAP credentials round trip exact content with randomized encryption", () => {
  const secret = " App 密码 \t";
  const encrypted = encryptImapCredential(secret, key, owner);
  assert.equal(decryptImapCredential(encrypted, key, owner), secret);
  assert.notEqual(encryptImapCredential(secret, key, owner), encrypted);
  assert.ok(!encrypted.includes(secret));
});

test("IMAP credential authentication binds user, connection, key and purpose", () => {
  const encrypted = encryptImapCredential("app-secret", key, owner);
  for (const changedOwner of [{ ...owner, userId: "bob" }, { ...owner, connectionId: "connection-b" }]) {
    assert.throws(() => decryptImapCredential(encrypted, key, changedOwner));
  }
  // Delimiters in IDs must not make distinct owner tuples share an AAD value.
  const ambiguous = encryptImapCredential("app-secret", key, { userId: "a:b", connectionId: "c" });
  assert.throws(() => decryptImapCredential(ambiguous, key, { userId: "a", connectionId: "b:c" }));
  assert.throws(() => decryptImapCredential(encrypted, Buffer.alloc(32, 2), owner));
  assert.throws(() => decryptSecret(encrypted, key, owner.userId));
  assert.throws(() => decryptImapCredential(encryptSecret("totp-secret", key, owner.userId), key, owner));
});

test("IMAP credential authentication rejects altered or truncated ciphertext", () => {
  const encrypted = Buffer.from(encryptImapCredential("secret", key, owner), "base64url");
  for (const index of [0, 12, 28]) {
    const tampered = Buffer.from(encrypted);
    tampered[index] ^= 1;
    assert.throws(() => decryptImapCredential(tampered.toString("base64url"), key, owner));
  }
  for (const value of ["", encrypted.subarray(0, 27).toString("base64url"), encrypted.subarray(0, -1).toString("base64url")]) {
    assert.throws(() => decryptImapCredential(value, key, owner));
  }
});
