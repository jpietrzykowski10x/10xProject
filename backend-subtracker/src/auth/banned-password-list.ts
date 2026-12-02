import type { DataSource, EntityManager } from 'typeorm';
import { failureCodeOf } from '../shared/database/failure-code.js';
import { BannedPassword } from './entities/banned-password.entity.js';
import {
  isNewPasswordLength,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  toPasswordKey,
} from './password-policy.js';

// What a script did; `already_banned` and `not_banned` changed nothing.
export type BanResult = 'banned' | 'already_banned';
export type UnbanResult = 'unbanned' | 'not_banned';

// A mistake of whoever runs a script. Its message is safe to print: it never holds the password.
export class BannedPasswordInputError extends Error {}

function keyOf(plain: string): string {
  if (!isNewPasswordLength(plain)) {
    throw new BannedPasswordInputError(
      `A banned password must have ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters: any other length cannot be set as a password anyway`,
    );
  }
  return toPasswordKey(plain);
}

export function isBannedPassword(
  manager: EntityManager,
  plain: string,
): Promise<boolean> {
  return manager
    .getRepository(BannedPassword)
    .existsBy({ passwordKey: toPasswordKey(plain) });
}

// Idempotent: a password already on the list stays as it is. A row comes back only when one was
// inserted.
export async function addBannedPassword(
  dataSource: DataSource,
  plain: string,
): Promise<BanResult> {
  const inserted = await dataSource.query<{ id: string }[]>(
    `INSERT INTO "banned_password" ("password_key") VALUES ($1)
     ON CONFLICT ("password_key") DO NOTHING
     RETURNING "id"`,
    [keyOf(plain)],
  );
  return inserted.length === 0 ? 'already_banned' : 'banned';
}

// Idempotent: removing a password that is not on the list changes nothing.
export async function removeBannedPassword(
  dataSource: DataSource,
  plain: string,
): Promise<UnbanResult> {
  const { affected } = await dataSource
    .getRepository(BannedPassword)
    .delete({ passwordKey: keyOf(plain) });
  return (affected ?? 0) === 0 ? 'not_banned' : 'unbanned';
}

// The one password of a script's arguments. A password with spaces that was not quoted comes as
// several arguments; banning only its first word would be a silent mistake.
export function passwordArgument(
  args: readonly string[],
  script: string,
): string {
  const [password] = args;
  if (password === undefined || args.length > 1) {
    throw new BannedPasswordInputError(
      `Usage: npm run ${script} -- '<password>' (exactly one argument, quoted when it has spaces)`,
    );
  }
  return password;
}

// What the console says about a failure: a database or driver message can quote the password, so
// anything but the operator's own mistake is reduced to a code.
export function bannedPasswordFailureText(error: unknown): string {
  return error instanceof BannedPasswordInputError
    ? error.message
    : `The script failed (code: ${failureCodeOf(error)})`;
}
