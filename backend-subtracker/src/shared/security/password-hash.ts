import argon2 from 'argon2';

// argon2id with 19 MiB of memory, 2 passes and 1 lane. Verification reads the parameters from the
// hash itself, so changing them here leaves the stored hashes valid.
const HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

// The hash of a random value nobody kept, made with HASH_OPTIONS. Fixed, not computed on first use:
// an account without a password must take as long to check as one with a password, from the first
// request on. Regenerate it whenever HASH_OPTIONS change.
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$4BFpPVV3+xUj79MXZlWzFQ$f0zJyfcTDSm3dt3N45xEJXrpyivruhqeW1fU1ik6uWE';

// The caller normalizes the password first (see normalizeText): this hashes exactly what it gets.
// Returns a PHC string that carries the salt and the parameters.
// Errors have a fixed text and no cause, so neither a password nor a hash can reach a log.
export async function hashPassword(plain: string): Promise<string> {
  try {
    return await argon2.hash(plain, HASH_OPTIONS);
  } catch {
    throw new Error('Hashing a password failed');
  }
}

// A null hash (no such account, or one without a password) costs the same as a real check and is
// always refused.
export async function verifyPassword(
  hash: string | null,
  plain: string,
): Promise<boolean> {
  try {
    const matches = await argon2.verify(hash ?? DUMMY_PASSWORD_HASH, plain);
    return hash !== null && matches;
  } catch {
    throw new Error('Verifying a password failed');
  }
}
