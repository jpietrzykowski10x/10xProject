import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, type EntityManager } from 'typeorm';
import { type EnvConfig, envFromConfig } from '../../config/env.js';
import { MailType } from '../../mail/mail.types.js';
import { User } from '../../users/entities/user.entity.js';
import {
  PASSWORD_ATTEMPT_GRACE,
  PASSWORD_ATTEMPT_LIMIT,
  PASSWORD_ATTEMPT_WINDOW,
  PASSWORD_LOCKED_MAIL_INTERVAL,
} from '../auth.constants.js';
import { passwordLockedMail } from '../mail-templates.js';
import { RateLimitedMailService } from './rate-limited-mail.service.js';

// An attempt taken before its password is checked.
export interface PasswordAttempt {
  // Which attempt of the window it is, from 1 to PASSWORD_ATTEMPT_LIMIT.
  number: number;
  // The only hash this attempt may be checked against.
  passwordHash: string;
  // The start of the counting period the attempt belongs to, as the database wrote it (the text
  // keeps the microseconds a Date would cut). fail and succeed touch the count only while this
  // period stands, so an attempt that outlived it never locks or clears the next one.
  since: string;
}

interface ClaimedRow {
  failed_password_attempts: number;
  password_hash: string;
  attempts_since: string;
}

// The attempt still belongs to the current counting period (parameter :since).
const SAME_PERIOD = 'password_attempts_since = CAST(:since AS timestamptz)';

// Constants of the code, never input. The clock is always the database's.
const inThePast = (milliseconds: number) =>
  `password_attempts_since <= now() - interval '${milliseconds / 1000} seconds'`;
const STARTS_AGAIN = `(password_attempts_since IS NULL OR ${inThePast(PASSWORD_ATTEMPT_WINDOW)})`;
const HAS_FREE_ATTEMPT = `(failed_password_attempts < ${PASSWORD_ATTEMPT_LIMIT} OR password_attempts_since IS NULL OR ${inThePast(PASSWORD_ATTEMPT_WINDOW + PASSWORD_ATTEMPT_GRACE)})`;

// The limit of failed passwords of an account: claim, then the slow check outside any transaction,
// then fail, succeed or reset.
@Injectable()
export class PasswordAttemptsService {
  private readonly logger = new Logger(PasswordAttemptsService.name);
  private readonly signInLink: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly mail: RateLimitedMailService,
    config: ConfigService<EnvConfig, true>,
  ) {
    this.signInLink = `${envFromConfig(config).FRONTEND_URL}/sign-in`;
  }

  // One UPDATE, so parallel requests cannot share an attempt. null means there is nothing to check:
  // no account, no password, a locked password or no free attempt; with `expectedHash` also a
  // password changed since the caller read it.
  async claim(
    userId: string,
    expectedHash?: string,
  ): Promise<PasswordAttempt | null> {
    const query = this.dataSource
      .createQueryBuilder()
      .update(User)
      .set({
        failedPasswordAttempts: () =>
          `CASE WHEN ${STARTS_AGAIN} THEN 1 ELSE failed_password_attempts + 1 END`,
        passwordAttemptsSince: () =>
          `CASE WHEN ${STARTS_AGAIN} THEN now() ELSE password_attempts_since END`,
      })
      .where(
        `id = :userId AND password_hash IS NOT NULL AND NOT password_locked AND ${HAS_FREE_ATTEMPT}`,
        { userId },
      )
      .returning(
        'failed_password_attempts, password_hash, password_attempts_since::text AS attempts_since',
      );
    if (expectedHash !== undefined) {
      query.andWhere('password_hash = :expectedHash', { expectedHash });
    }
    const claimed = await query.execute();
    const [row] = claimed.raw as ClaimedRow[];
    return row === undefined
      ? null
      : {
          number: row.failed_password_attempts,
          passwordHash: row.password_hash,
          since: row.attempts_since,
        };
  }

  // Only the failure of the last attempt locks, and only while its count, password and counting
  // period still stand: a success, a new password or a new period in between has cleared them. true
  // for the one call that locked; it
  // logs the lock (the account id only) and mails the owner without waiting for the mail.
  async fail(userId: string, attempt: PasswordAttempt): Promise<boolean> {
    if (attempt.number < PASSWORD_ATTEMPT_LIMIT) {
      return false;
    }
    const locked = await this.dataSource
      .createQueryBuilder()
      .update(User)
      .set({ passwordLocked: true })
      .where(
        `id = :userId AND password_hash = :passwordHash AND failed_password_attempts = :limit AND NOT password_locked AND ${SAME_PERIOD}`,
        {
          userId,
          passwordHash: attempt.passwordHash,
          limit: PASSWORD_ATTEMPT_LIMIT,
          since: attempt.since,
        },
      )
      .returning('email')
      .execute();
    const [row] = locked.raw as { email: string }[];
    if (row === undefined) {
      return false;
    }
    this.logger.log(
      `Password of account ${userId} locked after failed attempts`,
    );
    this.mail.sendOnceInBackground({
      type: MailType.PASSWORD_LOCKED,
      userId,
      address: row.email,
      content: passwordLockedMail({ signInLink: this.signInLink }),
      interval: PASSWORD_LOCKED_MAIL_INTERVAL,
    });
    return true;
  }

  // For a right password that does not end in a transaction with reset yet: clears the count, unless
  // the password has been locked or changed since the check. Whether the password still stands;
  // the count of a newer counting period stays, it is not this attempt's to clear.
  async succeed(userId: string, attempt: PasswordAttempt): Promise<boolean> {
    const cleared = await this.dataSource
      .createQueryBuilder()
      .update(User)
      .set({
        failedPasswordAttempts: () =>
          `CASE WHEN ${SAME_PERIOD} THEN 0 ELSE failed_password_attempts END`,
        passwordAttemptsSince: () =>
          `CASE WHEN ${SAME_PERIOD} THEN NULL ELSE password_attempts_since END`,
      })
      .where(
        'id = :userId AND password_hash = :passwordHash AND NOT password_locked',
        { userId, passwordHash: attempt.passwordHash, since: attempt.since },
      )
      .execute();
    return cleared.affected === 1;
  }

  // In the transaction of the caller, which has locked the user row.
  async reset(manager: EntityManager, userId: string): Promise<void> {
    await manager.getRepository(User).update(
      { id: userId },
      {
        failedPasswordAttempts: 0,
        passwordAttemptsSince: null,
        passwordLocked: false,
      },
    );
  }
}
