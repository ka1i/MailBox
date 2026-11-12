import assert from "node:assert/strict";
import { test } from "node:test";
import { encryptSecret, decryptSecret } from "../src/lib/auth/encryption";
test("encrypted TOTP secrets detect tampering, wrong keys and cross-user substitution", () => {
  const key = Buffer.alloc(32, 1);
  const encrypted = encryptSecret("EXAMPLESECRET", key, "alice");
  assert.equal(decryptSecret(encrypted, key, "alice"), "EXAMPLESECRET");
  assert.notEqual(encrypted, encryptSecret("EXAMPLESECRET", key, "alice"));
  assert.throws(() => decryptSecret(encrypted, key, "bob"));
  assert.throws(() => decryptSecret(encrypted, Buffer.alloc(32, 2), "alice"));
  const tampered = Buffer.from(encrypted, "base64url");
  tampered[30] ^= 1;
  assert.throws(() =>
    decryptSecret(tampered.toString("base64url"), key, "alice"),
  );
});

test("existing TOTP ciphertext remains decryptable without a format or AAD migration", () => {
  const legacyCiphertext = "AwMDAwMDAwMDAwMDFIpIa42kHDphm4C1X6XvqLQkU9u83WMm-ay1Io9LYfw";
  assert.equal(decryptSecret(legacyCiphertext, Buffer.alloc(32, 1), "alice"), "LEGACYTOTPSECRET");
});
