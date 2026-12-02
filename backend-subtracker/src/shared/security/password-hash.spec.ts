import argon2 from 'argon2';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  verifyPassword,
} from './password-hash.js';

const PASSWORD = 'poprawne hasło 1';
const PARAMETERS = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/;

const errorOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

describe('password hash', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hashes with argon2id and the agreed parameters', async () => {
    expect(await hashPassword(PASSWORD)).toMatch(PARAMETERS);
  });

  it('salts every hash', async () => {
    expect(await hashPassword(PASSWORD)).not.toBe(await hashPassword(PASSWORD));
  });

  it('accepts the right password and refuses another one', async () => {
    const hash = await hashPassword(PASSWORD);

    expect(await verifyPassword(hash, PASSWORD)).toBe(true);
    expect(await verifyPassword(hash, 'inne hasło 12')).toBe(false);
  });

  it('tells apart two 50-character passwords that differ only in the last character', async () => {
    const common = 'ż'.repeat(49);
    const hash = await hashPassword(`${common}a`);

    expect(await verifyPassword(hash, `${common}a`)).toBe(true);
    expect(await verifyPassword(hash, `${common}b`)).toBe(false);
  });

  it('gives the dummy hash the same parameters and length as a real one', async () => {
    const real = await hashPassword(PASSWORD);

    expect(DUMMY_PASSWORD_HASH).toMatch(PARAMETERS);
    expect(DUMMY_PASSWORD_HASH).toHaveLength(real.length);
  });

  it('refuses a null hash, after checking the password against the dummy one', async () => {
    const verify = vi.spyOn(argon2, 'verify');

    expect(await verifyPassword(null, PASSWORD)).toBe(false);
    expect(verify).toHaveBeenCalledExactlyOnceWith(
      DUMMY_PASSWORD_HASH,
      PASSWORD,
    );
  });

  it('refuses a null hash even when the password matches the dummy one', async () => {
    vi.spyOn(argon2, 'verify').mockResolvedValue(true);

    expect(await verifyPassword(null, PASSWORD)).toBe(false);
  });

  it('throws a fixed text, without a cause, when a stored hash is malformed', async () => {
    const error = await errorOf(verifyPassword('not-a-hash', PASSWORD));

    expect(error).toEqual(new Error('Verifying a password failed'));
    expect((error as Error).cause).toBeUndefined();
  });

  it('throws a fixed text, without a cause, when hashing fails', async () => {
    vi.spyOn(argon2, 'hash').mockRejectedValue(new Error(PASSWORD));

    const error = await errorOf(hashPassword(PASSWORD));

    expect(error).toEqual(new Error('Hashing a password failed'));
    expect((error as Error).cause).toBeUndefined();
  });
});
