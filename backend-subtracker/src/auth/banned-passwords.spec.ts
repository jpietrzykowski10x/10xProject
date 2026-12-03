import type { QueryRunner } from 'typeorm';
import { SeedBannedPasswords1796244131010 } from '../database/migrations/1796244131010-SeedBannedPasswords.js';
import { BANNED_PASSWORD_KEYS } from './banned-passwords.js';
import { isNewPasswordLength, toPasswordKey } from './password-policy.js';

// Runs one direction of the migration and gives back the parameters of its only query.
async function keysOf(direction: 'up' | 'down'): Promise<unknown> {
  const query = vi.fn((_sql: string, _parameters: unknown[]) =>
    Promise.resolve(),
  );
  await new SeedBannedPasswords1796244131010()[direction]({
    query,
  } as unknown as QueryRunner);
  expect(query).toHaveBeenCalledOnce();
  return query.mock.calls[0][1][0];
}

describe('BANNED_PASSWORD_KEYS', () => {
  it('holds only keys, as toPasswordKey() makes them', () => {
    expect(
      BANNED_PASSWORD_KEYS.filter((key) => toPasswordKey(key) !== key),
    ).toEqual([]);
  });

  it('holds only passwords of a length somebody could set', () => {
    expect(
      BANNED_PASSWORD_KEYS.filter((key) => !isNewPasswordLength(key)),
    ).toEqual([]);
  });

  it('holds about 100 keys, each once', () => {
    expect(new Set(BANNED_PASSWORD_KEYS).size).toBe(
      BANNED_PASSWORD_KEYS.length,
    );
    expect(BANNED_PASSWORD_KEYS.length).toBeGreaterThanOrEqual(100);
  });

  // The dev database is seeded from the constant, every other one by the migration.
  it.each(['up', 'down'] as const)(
    'is exactly the list of SeedBannedPasswords, %s',
    async (direction) => {
      expect(await keysOf(direction)).toEqual(BANNED_PASSWORD_KEYS);
    },
  );
});
