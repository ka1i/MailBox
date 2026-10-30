import { hash, verify } from "@node-rs/argon2";

// A fixed dummy hash keeps unknown-user logins on the password-verification path.
export const DUMMY_PASSWORD_HASH = "$argon2id$v=19$m=19456,t=2,p=1$89/6R7ZrsUfOqLQWB83ydg$F4EKZDz2daCUeUk1mNkJtv06zrs0fYyslmXzfG0HIvo";

export function hashPassword(password: string) {
  return hash(password, {
    algorithm: 2, // Argon2id; the package's ambient const enum cannot be used with isolatedModules.
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
    outputLen: 32,
  });
}

export async function verifyPassword(encoded: string, password: string) {
  try {
    return await verify(encoded, password);
  } catch {
    return false;
  }
}
