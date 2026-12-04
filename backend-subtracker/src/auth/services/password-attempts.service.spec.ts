import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { DataSource, EntityManager } from 'typeorm';
import { type EnvConfig, validateEnv } from '../../config/env.js';
import { MailType } from '../../mail/mail.types.js';
import { User } from '../../users/entities/user.entity.js';
import {
  PASSWORD_ATTEMPT_GRACE,
  PASSWORD_ATTEMPT_LIMIT,
  PASSWORD_ATTEMPT_WINDOW,
  PASSWORD_LOCKED_MAIL_INTERVAL,
} from '../auth.constants.js';
import { PasswordAttemptsService } from './password-attempts.service.js';
import type {
  RateLimitedMail,
  RateLimitedMailService,
} from './rate-limited-mail.service.js';

// Risk: #8 (context/foundation/test-plan.md §2); roadmap S-23.
// The rules the service sends to the database and what it does with the answer. The clock is the
// database's (now()), so the 15 minutes, the grace minute and parallel attempts against a real
// row are proven by test/auth/password-lockout.e2e-spec.ts; here: the boundaries written into the
// SQL, the conditions that keep a stale or changed attempt away from the count, and the lock's
// mail and log.

const FRONTEND_URL = 'https://app.example.com';
const USER_ID = '6f1c2a4e-0000-4000-8000-000000000001';
const HASH = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA';
const SINCE = '2026-12-04 14:00:00.123456+01';
const ADDRESS = 'jan@example.com';

function configStub() {
  const env = validateEnv({
    MODE: 'DEV',
    POSTGRES_HOST: 'localhost',
    POSTGRES_USER: 'subtracker-adm',
    POSTGRES_PASSWORD: 'secret',
    POSTGRES_DATABASE: 'subtracker-db',
    POSTGRES_DATABASE_DEV: 'subtracker-db-dev',
    CORS_ORIGINS: 'http://localhost:4200',
    FRONTEND_URL,
  });
  return {
    get: (key: keyof EnvConfig) => env[key],
  } as unknown as ConfigService<EnvConfig, true>;
}

// What one UPDATE built by the service looks like, with the raw SET expressions evaluated.
interface BuiltUpdate {
  entity: unknown;
  set: Record<string, unknown>;
  where: string[];
  params: Record<string, unknown>;
  returning?: string;
}

function setup(answer: { raw?: unknown[]; affected?: number } = {}) {
  const updates: BuiltUpdate[] = [];
  const createQueryBuilder = vi.fn(() => {
    const built: BuiltUpdate = {
      entity: undefined,
      set: {},
      where: [],
      params: {},
    };
    updates.push(built);
    const query = {
      update: (entity: unknown) => {
        built.entity = entity;
        return query;
      },
      set: (values: Record<string, unknown>) => {
        for (const [key, value] of Object.entries(values)) {
          built.set[key] =
            typeof value === 'function' ? (value as () => string)() : value;
        }
        return query;
      },
      where: (condition: string, params: Record<string, unknown>) => {
        built.where.push(condition);
        Object.assign(built.params, params);
        return query;
      },
      andWhere: (condition: string, params: Record<string, unknown>) => {
        built.where.push(condition);
        Object.assign(built.params, params);
        return query;
      },
      returning: (columns: string) => {
        built.returning = columns;
        return query;
      },
      execute: () =>
        Promise.resolve({ raw: answer.raw ?? [], affected: answer.affected }),
    };
    return query;
  });
  const sendOnceInBackground = vi.fn((_mail: RateLimitedMail) => undefined);
  const service = new PasswordAttemptsService(
    { createQueryBuilder } as unknown as DataSource,
    { sendOnceInBackground } as unknown as RateLimitedMailService,
    configStub(),
  );
  const log = vi
    .spyOn(Logger.prototype, 'log')
    .mockImplementation(() => undefined);
  return { service, updates, createQueryBuilder, sendOnceInBackground, log };
}

const attempt = (number: number) => ({
  number,
  passwordHash: HASH,
  since: SINCE,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PasswordAttemptsService.claim', () => {
  it('writes the 15 minutes as the start of a new period, inclusive', async () => {
    const { service, updates } = setup();

    await service.claim(USER_ID);

    const window = `password_attempts_since <= now() - interval '${PASSWORD_ATTEMPT_WINDOW / 1000} seconds'`;
    expect(PASSWORD_ATTEMPT_WINDOW / 1000).toBe(900);
    expect(updates[0].set).toEqual({
      failedPasswordAttempts: `CASE WHEN (password_attempts_since IS NULL OR ${window}) THEN 1 ELSE failed_password_attempts + 1 END`,
      passwordAttemptsSince: `CASE WHEN (password_attempts_since IS NULL OR ${window}) THEN now() ELSE password_attempts_since END`,
    });
  });

  it('gives no attempt after the third until the 15 minutes and the grace minute have passed', async () => {
    const { service, updates } = setup();

    await service.claim(USER_ID);

    expect(PASSWORD_ATTEMPT_LIMIT).toBe(3);
    expect((PASSWORD_ATTEMPT_WINDOW + PASSWORD_ATTEMPT_GRACE) / 1000).toBe(960);
    expect(updates[0].entity).toBe(User);
    expect(updates[0].where).toEqual([
      "id = :userId AND password_hash IS NOT NULL AND NOT password_locked AND (failed_password_attempts < 3 OR password_attempts_since IS NULL OR password_attempts_since <= now() - interval '960 seconds')",
    ]);
    expect(updates[0].params).toEqual({ userId: USER_ID });
  });

  it('returns the number, the hash and the period of the claimed attempt', async () => {
    const { service, updates } = setup({
      raw: [
        {
          failed_password_attempts: 2,
          password_hash: HASH,
          attempts_since: SINCE,
        },
      ],
    });

    expect(await service.claim(USER_ID)).toEqual({
      number: 2,
      passwordHash: HASH,
      since: SINCE,
    });
    // As text: a Date would cut the microseconds the period is compared with.
    expect(updates[0].returning).toContain('password_attempts_since::text');
  });

  it('returns null when the row did not match: no account, no password, a lock or no free attempt', async () => {
    const { service } = setup({ raw: [] });

    expect(await service.claim(USER_ID)).toBeNull();
  });

  it('claims only for the password the caller read when one is expected', async () => {
    const { service, updates } = setup();

    await service.claim(USER_ID, HASH);

    expect(updates[0].where).toHaveLength(2);
    expect(updates[0].where[1]).toBe('password_hash = :expectedHash');
    expect(updates[0].params).toEqual({ userId: USER_ID, expectedHash: HASH });
  });
});

describe('PasswordAttemptsService.fail', () => {
  it.each([1, 2])('does nothing after attempt %i', async (number) => {
    const { service, createQueryBuilder, sendOnceInBackground, log } = setup();

    expect(await service.fail(USER_ID, attempt(number))).toBe(false);

    expect(createQueryBuilder).not.toHaveBeenCalled();
    expect(sendOnceInBackground).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('locks after the third only while its count, hash and period still stand', async () => {
    const { service, updates } = setup({ raw: [{ email: ADDRESS }] });

    await service.fail(USER_ID, attempt(3));

    expect(updates[0].set).toEqual({ passwordLocked: true });
    expect(updates[0].where).toEqual([
      'id = :userId AND password_hash = :passwordHash AND failed_password_attempts = :limit AND NOT password_locked AND password_attempts_since = CAST(:since AS timestamptz)',
    ]);
    expect(updates[0].params).toEqual({
      userId: USER_ID,
      passwordHash: HASH,
      limit: 3,
      since: SINCE,
    });
  });

  it('logs the account id only and mails the owner once an hour, when it locked', async () => {
    const { service, sendOnceInBackground, log } = setup({
      raw: [{ email: ADDRESS }],
    });

    expect(await service.fail(USER_ID, attempt(3))).toBe(true);

    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain(USER_ID);
    expect(line).not.toContain(ADDRESS);
    expect(line).not.toContain(HASH);
    expect(sendOnceInBackground).toHaveBeenCalledTimes(1);
    const mail = sendOnceInBackground.mock.calls[0][0];
    expect(mail).toMatchObject({
      type: MailType.PASSWORD_LOCKED,
      userId: USER_ID,
      address: ADDRESS,
      interval: PASSWORD_LOCKED_MAIL_INTERVAL,
    });
    expect(PASSWORD_LOCKED_MAIL_INTERVAL).toBe(60 * 60 * 1000);
    expect(mail.content.text).toContain(`${FRONTEND_URL}/sign-in`);
  });

  it('neither logs nor mails when another request got there first or the period moved on', async () => {
    const { service, sendOnceInBackground, log } = setup({ raw: [] });

    expect(await service.fail(USER_ID, attempt(3))).toBe(false);

    expect(log).not.toHaveBeenCalled();
    expect(sendOnceInBackground).not.toHaveBeenCalled();
  });
});

describe('PasswordAttemptsService.succeed', () => {
  it('clears the count of its own period only, and only for an unlocked, unchanged password', async () => {
    const { service, updates } = setup({ affected: 1 });

    expect(await service.succeed(USER_ID, attempt(2))).toBe(true);

    const samePeriod = 'password_attempts_since = CAST(:since AS timestamptz)';
    expect(updates[0].set).toEqual({
      failedPasswordAttempts: `CASE WHEN ${samePeriod} THEN 0 ELSE failed_password_attempts END`,
      passwordAttemptsSince: `CASE WHEN ${samePeriod} THEN NULL ELSE password_attempts_since END`,
    });
    expect(updates[0].where).toEqual([
      'id = :userId AND password_hash = :passwordHash AND NOT password_locked',
    ]);
    expect(updates[0].params).toEqual({
      userId: USER_ID,
      passwordHash: HASH,
      since: SINCE,
    });
  });

  it('says the password no longer stands when it was locked or changed meanwhile', async () => {
    const { service } = setup({ affected: 0 });

    expect(await service.succeed(USER_ID, attempt(1))).toBe(false);
  });
});

describe('PasswordAttemptsService.reset', () => {
  it('clears the count, the period and the lock in the transaction of the caller', async () => {
    const { service, createQueryBuilder } = setup();
    const update = vi.fn((_where: object, _values: object) =>
      Promise.resolve(),
    );
    const getRepository = vi.fn((_entity: unknown) => ({ update }));

    await service.reset({ getRepository } as unknown as EntityManager, USER_ID);

    expect(getRepository).toHaveBeenCalledWith(User);
    expect(update).toHaveBeenCalledWith(
      { id: USER_ID },
      {
        failedPasswordAttempts: 0,
        passwordAttemptsSince: null,
        passwordLocked: false,
      },
    );
    expect(createQueryBuilder).not.toHaveBeenCalled();
  });
});
