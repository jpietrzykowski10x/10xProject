import {
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { DataSource, IsNull, MoreThan, Not } from 'typeorm';
import { type EnvConfig, envFromConfig } from '../../config/env.js';
import { MailType } from '../../mail/mail.types.js';
import { MailService } from '../../mail/services/mail.service.js';
import { failureCodeOf } from '../../shared/database/failure-code.js';
import {
  hashPassword,
  verifyPassword,
} from '../../shared/security/password-hash.js';
import { User } from '../../users/entities/user.entity.js';
import type { AccountPasswordResponse } from '../account-password.types.js';
import { RECENT_LINK_SIGN_IN } from '../auth.constants.js';
import { isBannedPassword } from '../banned-password-list.js';
import {
  CURRENT_PASSWORD_REQUIRED,
  CURRENT_PASSWORD_WRONG,
  CurrentPasswordException,
} from '../current-password.exception.js';
import { MagicLinkToken } from '../entities/magic-link-token.entity.js';
import { Session } from '../entities/session.entity.js';
import { passwordChangedMail } from '../mail-templates.js';
import { PasswordBannedException } from '../password-banned.exception.js';
import { hashToken, SessionService } from './session.service.js';

// The account and the session of the request, as they were before the slow password work.
interface PasswordState {
  userId: string;
  sessionId: string;
  passwordHash: string | null;
  currentPasswordRequired: boolean;
}

interface PasswordStateRow {
  userId: string;
  sessionId: string;
  passwordHash: string | null;
  recentLink: boolean;
}

// Everything is found through the session of the request, so nobody reaches another account.
@Injectable()
export class AccountPasswordService {
  private readonly logger = new Logger(AccountPasswordService.name);
  private readonly signInLink: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    config: ConfigService<EnvConfig, true>,
  ) {
    this.signInLink = `${envFromConfig(config).FRONTEND_URL}/sign-in`;
  }

  async get(request: Request): Promise<AccountPasswordResponse> {
    const { passwordHash, currentPasswordRequired } =
      await this.stateOf(request);
    return { hasPassword: passwordHash !== null, currentPasswordRequired };
  }

  // Signs out every other session and drops the unused links, so whoever else had a way in loses
  // it. The password work is slow on purpose, so it runs before the transaction, and the state it
  // relied on is checked again under the row lock.
  async set(
    request: Request,
    newPassword: string,
    currentPassword: string | undefined,
  ): Promise<void> {
    const state = await this.stateOf(request);
    if (state.currentPasswordRequired) {
      if (currentPassword === undefined) {
        throw new CurrentPasswordException(CURRENT_PASSWORD_REQUIRED);
      }
      if (!(await verifyPassword(state.passwordHash, currentPassword))) {
        throw new CurrentPasswordException(CURRENT_PASSWORD_WRONG);
      }
    }
    if (await isBannedPassword(this.dataSource.manager, newPassword)) {
      throw new PasswordBannedException();
    }
    const passwordHash = await hashPassword(newPassword);

    const address = await this.dataSource.transaction(async (manager) => {
      const users = manager.getRepository(User);
      const sessions = manager.getRepository(Session);
      const user = await users.findOne({
        select: { id: true, email: true, isActive: true, passwordHash: true },
        where: { id: state.userId },
        lock: { mode: 'pessimistic_write' },
      });
      const sessionLives = await sessions.existsBy({
        id: state.sessionId,
        revokedAt: IsNull(),
        expiresAt: MoreThan(new Date()),
      });
      if (user === null || !user.isActive || !sessionLives) {
        throw new UnauthorizedException();
      }
      if (user.passwordHash !== state.passwordHash) {
        throw new ConflictException('The password has changed');
      }
      await users.update({ id: user.id }, { passwordHash });
      await sessions.update(
        { userId: user.id, id: Not(state.sessionId), revokedAt: IsNull() },
        { revokedAt: () => 'now()' },
      );
      await manager
        .getRepository(MagicLinkToken)
        .delete({ userId: user.id, usedAt: IsNull() });
      return user.email;
    });
    this.notify(address);
  }

  private async stateOf(request: Request): Promise<PasswordState> {
    const token = this.sessions.readToken(request);
    // The database clock decides about the age, the same one that stamped the session.
    // RECENT_LINK_SIGN_IN is a constant of the code, never input.
    const row =
      token === undefined
        ? undefined
        : await this.dataSource
            .getRepository(Session)
            .createQueryBuilder('session')
            .innerJoin('session.user', 'user')
            .select('session.id', 'sessionId')
            .addSelect('user.id', 'userId')
            .addSelect('user.password_hash', 'passwordHash')
            .addSelect(
              `session.sign_in_method = 'link' AND session.created_at >= now() - interval '${RECENT_LINK_SIGN_IN / 1000} seconds'`,
              'recentLink',
            )
            .where('session.token_hash = :tokenHash', {
              tokenHash: hashToken(token),
            })
            .getRawOne<PasswordStateRow>();
    if (row === undefined) {
      // Deleted since the guard let the request in.
      throw new UnauthorizedException();
    }
    const { userId, sessionId, passwordHash, recentLink } = row;
    return {
      userId,
      sessionId,
      passwordHash,
      currentPasswordRequired: passwordHash !== null && !recentLink,
    };
  }

  // After the commit and not awaited, so SMTP time does not hold up the caller. sendToUser never
  // rejects today; the catch keeps a future error from becoming an unhandled rejection. Only the
  // code is logged, never the address.
  private notify(address: string): void {
    this.mail
      .sendToUser(
        MailType.PASSWORD_CHANGED,
        address,
        passwordChangedMail({ signInLink: this.signInLink }),
      )
      .catch((error: unknown) => {
        this.logger.error(
          `Mail sending failed (code: ${failureCodeOf(error)})`,
        );
      });
  }
}
