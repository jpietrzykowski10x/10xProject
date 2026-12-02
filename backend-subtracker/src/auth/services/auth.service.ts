import { randomBytes } from 'node:crypto';
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DataSource,
  type EntityManager,
  In,
  IsNull,
  MoreThan,
  Raw,
} from 'typeorm';
import { type EnvConfig, envFromConfig } from '../../config/env.js';
import { Mail } from '../../mail/entities/mail.entity.js';
import {
  type MailOutcome,
  MailStatus,
  MailType,
  type MailContent,
} from '../../mail/mail.types.js';
import { MailService } from '../../mail/services/mail.service.js';
import { failureCodeOf } from '../../shared/database/failure-code.js';
import type { AuthUser } from '../../shared/types/auth-user.js';
import {
  hashPassword,
  verifyPassword,
} from '../../shared/security/password-hash.js';
import { RoleCode } from '../../shared/types/role-code.js';
import { Role } from '../../users/entities/role.entity.js';
import { UserRole } from '../../users/entities/user-role.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { normalizeEmail } from '../../users/normalize-email.js';
import { withDenial } from '../../shared/logging/denial.js';
import { AccountBlockedException } from '../account-blocked.exception.js';
import { LinkDenial, SIGNIN_ACCOUNT_BLOCKED_DENIAL } from '../auth-denials.js';
import {
  ACCOUNT_EXISTS_MAIL_INTERVAL,
  BLOCKED_MAIL_RESEND_INTERVAL,
  MAGIC_LINK_TTL,
  PRIVACY_POLICY_VERSION,
} from '../auth.constants.js';
import { MagicLinkToken } from '../entities/magic-link-token.entity.js';
import { isBannedPassword } from '../banned-password-list.js';
import {
  accountBlockedMail,
  accountExistsMail,
  magicLinkMail,
  passwordActivationMail,
} from '../mail-templates.js';
import { PasswordBannedException } from '../password-banned.exception.js';
import { hashToken, SessionService, toAuthUser } from './session.service.js';

const MAGIC_LINK_TOKEN_BYTES = 32;

interface IssuedLink {
  address: string;
  token: string;
  needsConsentConfirmation: boolean;
  // Whether using the link turns on a password chosen at registration.
  activatesPassword: boolean;
}

// What a registration found under the row lock of the address.
type RegistrationOutcome =
  | { kind: 'issued'; link: IssuedLink }
  | { kind: 'taken'; userId: string; address: string }
  | { kind: 'none' };

// A mail anyone can cause by typing an address.
interface RateLimitedMail {
  type: MailType.ACCOUNT_BLOCKED | MailType.ACCOUNT_EXISTS;
  userId: string;
  address: string;
  content: MailContent;
  // The shortest time between two attempts, in milliseconds.
  interval: number;
}

// A token verify could not use, as the database sees it.
interface RefusedTokenRow {
  id: string;
  usedAt: Date | null;
  live: boolean;
}

// What a link request found under the row lock of the address.
type LinkRequestOutcome =
  | { kind: 'issued'; link: IssuedLink }
  | { kind: 'blocked'; userId: string; address: string }
  | { kind: 'none' };

export interface SignIn {
  user: AuthUser;
  sessionToken: string;
}

// Callers answer the same way whether or not an address has an account, so register and
// requestLink return nothing and mail goes out only after the transaction has committed. The one
// exception is a blocked account: an administrator's decision its owner has to learn about, so it
// gets a 403 with the contact address (AccountBlockedException).
//
// Lock order: the user row first, then its tokens and sessions. Issuing a link, verifying one and
// AccountAccessService all keep it, so they cannot deadlock, and a block that commits first is
// seen by each of them.
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  // `type account-id` of the rate-limited mails being attempted right now (sendMailOnce).
  private readonly mailInFlight = new Set<string>();
  private readonly frontendUrl: string;
  private readonly supportEmail: string;

  constructor(
    private readonly dataSource: DataSource,
    private readonly mail: MailService,
    private readonly sessions: SessionService,
    config: ConfigService<EnvConfig, true>,
  ) {
    const env = envFromConfig(config);
    this.frontendUrl = env.FRONTEND_URL;
    this.supportEmail = env.SUPPORT_EMAIL;
  }

  // With a password, the account gets it only when the link of this very registration is used. The
  // password is checked and hashed before the address is looked at, so neither the answer nor its
  // time tells whether the address is taken. A confirmed account is never registered again: its
  // owner gets a mail instead, and sets a password on the account page.
  async register(email: string, password?: string): Promise<void> {
    const address = normalizeEmail(email);
    const passwordHash =
      password === undefined ? null : await this.newPasswordHash(password);
    const outcome = await this.dataSource.transaction(
      async (manager): Promise<RegistrationOutcome> => {
        await this.createUserIfAbsent(manager, address);
        const user = await this.lockUser(manager, address);
        if (user === null) {
          return { kind: 'none' };
        }
        // Before the consents below: a blocked account keeps the ones it has.
        if (!user.isActive) {
          throw withDenial(new AccountBlockedException(this.supportEmail), {
            code: SIGNIN_ACCOUNT_BLOCKED_DENIAL,
            ids: { account: user.id },
          });
        }
        // Whoever filled in the form may not own the mailbox, so until the address is confirmed the
        // latest consents count. A confirmed account keeps those its owner gave.
        if (user.emailVerifiedAt === null) {
          await manager.getRepository(User).update(
            { id: user.id },
            {
              consentsAcceptedAt: new Date(),
              privacyPolicyVersion: PRIVACY_POLICY_VERSION,
            },
          );
        }
        if (passwordHash !== null && user.emailVerifiedAt !== null) {
          return { kind: 'taken', userId: user.id, address: user.email };
        }
        return {
          kind: 'issued',
          link: await this.issueLink(manager, user, passwordHash),
        };
      },
    );
    if (outcome.kind === 'taken') {
      // Not awaited, like the link.
      this.fireAndForget(
        this.sendMailOnce({
          type: MailType.ACCOUNT_EXISTS,
          userId: outcome.userId,
          address: outcome.address,
          content: accountExistsMail({
            signInLink: `${this.frontendUrl}/sign-in`,
          }),
          interval: ACCOUNT_EXISTS_MAIL_INTERVAL,
        }),
      );
    }
    this.sendLink(outcome.kind === 'issued' ? outcome.link : null);
  }

  private async newPasswordHash(password: string): Promise<string> {
    if (await isBannedPassword(this.dataSource.manager, password)) {
      throw new PasswordBannedException();
    }
    return hashPassword(password);
  }

  // A blocked account gets the mail about the block again, in case the first one went missing, but
  // at most one attempt per BLOCKED_MAIL_RESEND_INTERVAL.
  async requestLink(email: string): Promise<void> {
    const address = normalizeEmail(email);
    const outcome = await this.dataSource.transaction(
      async (manager): Promise<LinkRequestOutcome> => {
        const user = await this.lockUser(manager, address);
        if (user === null) {
          return { kind: 'none' };
        }
        if (!user.isActive) {
          return { kind: 'blocked', userId: user.id, address: user.email };
        }
        return {
          kind: 'issued',
          link: await this.issueLink(manager, user, null),
        };
      },
    );
    if (outcome.kind === 'blocked') {
      await this.sendMailOnce({
        type: MailType.ACCOUNT_BLOCKED,
        userId: outcome.userId,
        address: outcome.address,
        content: accountBlockedMail({ contact: this.supportEmail }),
        interval: BLOCKED_MAIL_RESEND_INTERVAL,
      });
      throw withDenial(new AccountBlockedException(this.supportEmail), {
        code: SIGNIN_ACCOUNT_BLOCKED_DENIAL,
        ids: { account: outcome.userId },
      });
    }
    this.sendLink(outcome.kind === 'issued' ? outcome.link : null);
  }

  // Throwing rolls the transaction back, so a refused token creates nothing. Every failure but a
  // blocked account is the same 401; the token of a blocked account stays unused. Each refusal
  // carries its reason (LinkDenial) for the log line, with ids only, never the token or its hash.
  verify(token: string, userAgent: string | null): Promise<SignIn> {
    return this.dataSource.transaction(async (manager) => {
      const tokenHash = hashToken(token);
      // Only to learn whose row to lock; the UPDATE below decides whether the token is used up.
      const unused = await manager.getRepository(MagicLinkToken).findOne({
        select: { id: true, userId: true, pendingPasswordHash: true },
        where: {
          tokenHash,
          usedAt: IsNull(),
          expiresAt: Raw((column) => `${column} > now()`),
        },
      });
      if (unused === null) {
        throw await this.refusedLink(manager, tokenHash);
      }
      // `account`, not `user`: the filter's own user= is the signed-in caller, here nobody.
      const ids = { token: unused.id, account: unused.userId };

      // A query of its own, without relations, so the lock covers only the user row.
      const users = manager.getRepository(User);
      const locked = await users.findOne({
        where: { id: unused.userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (locked === null) {
        throw withDenial(new UnauthorizedException(), {
          code: LinkDenial.USER_MISSING,
          ids,
        });
      }
      if (!locked.isActive) {
        throw withDenial(new AccountBlockedException(this.supportEmail), {
          code: LinkDenial.ACCOUNT_BLOCKED,
          ids,
        });
      }

      const consumed = await manager
        .createQueryBuilder()
        .update(MagicLinkToken)
        .set({ usedAt: () => 'now()', pendingPasswordHash: null })
        .where(
          'token_hash = :tokenHash AND user_id = :userId AND used_at IS NULL AND expires_at > now()',
          { tokenHash, userId: locked.id },
        )
        .execute();
      if (consumed.affected !== 1) {
        throw withDenial(new UnauthorizedException(), {
          code: LinkDenial.RACE,
          ids,
        });
      }

      // Only the first use of a link confirms the address, and only then a waiting password is taken.
      await users.update(
        { id: locked.id, emailVerifiedAt: IsNull() },
        {
          emailVerifiedAt: new Date(),
          ...(typeof unused.pendingPasswordHash === 'string' && {
            passwordHash: unused.pendingPasswordHash,
          }),
        },
      );
      const user = await users.findOneOrFail({
        where: { id: locked.id },
        relations: { userRoles: { role: true } },
      });
      const sessionToken = await this.sessions.create(
        user.id,
        userAgent,
        'link',
        manager,
      );
      return { user: toAuthUser(user), sessionToken };
    });
  }

  // An unknown address, an account without a password and a wrong password give the same 401 after
  // one password check each, and leave no denial: a typo says nothing about the system. Only the
  // right password learns about a block. The check is slow on purpose, so it runs before the
  // transaction, and the state it relied on is checked again under the row lock.
  async signIn(
    email: string,
    password: string,
    userAgent: string | null,
  ): Promise<SignIn> {
    const address = normalizeEmail(email);
    const found = await this.dataSource.getRepository(User).findOne({
      select: { id: true, passwordHash: true },
      where: { email: address },
    });
    const checkedHash = found?.passwordHash ?? null;
    const matches = await verifyPassword(checkedHash, password);
    if (found === null || checkedHash === null || !matches) {
      throw new UnauthorizedException();
    }

    return this.dataSource.transaction(async (manager) => {
      const users = manager.getRepository(User);
      const locked = await users.findOne({
        select: { id: true, isActive: true, passwordHash: true },
        where: { id: found.id },
        lock: { mode: 'pessimistic_write' },
      });
      // Deleted, or the password changed, since the check.
      if (locked === null || locked.passwordHash !== checkedHash) {
        throw new UnauthorizedException();
      }
      if (!locked.isActive) {
        throw withDenial(new AccountBlockedException(this.supportEmail), {
          code: SIGNIN_ACCOUNT_BLOCKED_DENIAL,
          ids: { account: locked.id },
        });
      }
      const user = await users.findOneOrFail({
        where: { id: locked.id },
        relations: { userRoles: { role: true } },
      });
      const sessionToken = await this.sessions.create(
        user.id,
        userAgent,
        'password',
        manager,
      );
      return { user: toAuthUser(user), sessionToken };
    });
  }

  // Why no usable token has this hash, decided by the database clock like the lookup in verify. A
  // used token counts as used even when it has also expired: the use is the fact worth knowing.
  private async refusedLink(
    manager: EntityManager,
    tokenHash: string,
  ): Promise<UnauthorizedException> {
    const row = await manager
      .getRepository(MagicLinkToken)
      .createQueryBuilder('token')
      .select('token.id', 'id')
      .addSelect('token.used_at', 'usedAt')
      .addSelect('token.expires_at > now()', 'live')
      .where('token.token_hash = :tokenHash', { tokenHash })
      .getRawOne<RefusedTokenRow>();
    if (row === undefined) {
      return withDenial(new UnauthorizedException(), {
        code: LinkDenial.UNKNOWN,
      });
    }
    const code =
      row.usedAt !== null
        ? LinkDenial.USED
        : !row.live
          ? LinkDenial.EXPIRED
          : // Unused and live now, yet not found a moment ago: it changed in between.
            LinkDenial.RACE;
    return withDenial(new UnauthorizedException(), {
      code,
      ids: { token: row.id },
    });
  }

  // ON CONFLICT instead of a prior lookup: losing the race for the unique address is then not an
  // error, and the insert waits for the winner to commit, so the caller sees its row.
  private async createUserIfAbsent(
    manager: EntityManager,
    address: string,
  ): Promise<void> {
    const inserted = await manager
      .createQueryBuilder()
      .insert()
      .into(User)
      .values({
        email: address,
        consentsAcceptedAt: new Date(),
        privacyPolicyVersion: PRIVACY_POLICY_VERSION,
      })
      .orIgnore()
      .returning('id')
      .updateEntity(false)
      .execute();
    const [row] = inserted.raw as { id: string }[];
    if (row === undefined) {
      return;
    }

    const role = await manager
      .getRepository(Role)
      .findOneBy({ code: RoleCode.USER });
    if (role === null) {
      throw new Error(`Role ${RoleCode.USER} does not exist in this database`);
    }
    await manager
      .getRepository(UserRole)
      .insert({ userId: row.id, roleId: role.id });
  }

  // The row lock serializes token issuing per user, so exactly one unused token survives, and
  // makes the request wait for a block in progress. null means no account; whether the account is
  // blocked is the caller's decision.
  private lockUser(
    manager: EntityManager,
    address: string,
  ): Promise<User | null> {
    return manager.getRepository(User).findOne({
      where: { email: address },
      lock: { mode: 'pessimistic_write' },
    });
  }

  // Expects the user's row to be locked by lockUser. Only the newest link works.
  private async issueLink(
    manager: EntityManager,
    user: User,
    pendingPasswordHash: string | null,
  ): Promise<IssuedLink> {
    const tokens = manager.getRepository(MagicLinkToken);
    await tokens.delete({ userId: user.id, usedAt: IsNull() });

    const token = randomBytes(MAGIC_LINK_TOKEN_BYTES).toString('base64url');
    await tokens.insert({
      userId: user.id,
      tokenHash: hashToken(token),
      pendingPasswordHash,
      // The database clock, the same one verify checks the expiry with. MAGIC_LINK_TTL is a
      // constant of the code, never input.
      expiresAt: () => `now() + interval '${MAGIC_LINK_TTL / 1000} seconds'`,
    });
    return {
      address: user.email,
      token,
      needsConsentConfirmation: user.emailVerifiedAt === null,
      activatesPassword: pendingPasswordHash !== null,
    };
  }

  // Not awaited, so SMTP time does not show in the response and an SMTP failure cannot affect it.
  // Database work still differs by branch, a timing signal accepted in plan-brief.md for the MVP.
  // sendToUser never rejects: failures go to the audit and the logs.
  private sendLink(link: IssuedLink | null): void {
    if (link === null) {
      return;
    }
    const verifyUrl = `${this.frontendUrl}/auth/verify#token=${link.token}`;
    this.fireAndForget(
      this.mail.sendToUser(
        MailType.MAGIC_LINK,
        link.address,
        // In the fragment, so the token reaches neither proxy logs nor the Referer header.
        // `activation` only changes what the page says.
        link.activatesPassword
          ? passwordActivationMail({
              link: `${verifyUrl}&activation=password`,
            })
          : magicLinkMail({
              link: verifyUrl,
              needsConsentConfirmation: link.needsConsentConfirmation,
            }),
      ),
    );
  }

  // At most one attempt per `interval`, for each type and account apart. The audit row appears only
  // when the attempt ends (seconds with a refused SMTP login, up to three 30 s timeouts with a
  // hanging server), so an attempt in progress is held in memory: a request arriving meanwhile sends
  // nothing. The key is taken before the database is read, so two requests in the same moment cannot
  // both pass. One API process (MyDevil) makes this enough.
  private async sendMailOnce(mail: RateLimitedMail): Promise<void> {
    const key = `${mail.type} ${mail.userId}`;
    if (this.mailInFlight.has(key)) {
      this.logMailSkipped(mail, 'in_flight');
      return;
    }
    this.mailInFlight.add(key);
    let sending: Promise<MailOutcome> | undefined;
    try {
      if (!(await this.mailAttemptedRecently(mail))) {
        // Not awaited, like the link.
        sending = this.mail.sendToUser(mail.type, mail.address, mail.content);
      } else {
        this.logMailSkipped(mail, 'recent');
      }
    } finally {
      if (sending === undefined) {
        this.mailInFlight.delete(key);
      }
    }
    if (sending !== undefined) {
      this.fireAndForget(sending.finally(() => this.mailInFlight.delete(key)));
    }
  }

  // The account id only, never the address (L-N11): why an owner got no mail this time.
  private logMailSkipped(
    mail: RateLimitedMail,
    reason: 'in_flight' | 'recent',
  ): void {
    const name =
      mail.type === MailType.ACCOUNT_BLOCKED
        ? 'Blocked-account'
        : 'Account-exists';
    this.logger.log(`${name} mail for ${mail.userId} skipped: ${reason}`);
  }

  // Attempted means an audit row of the mail, SENT or FAILED: a failed one closes the gate too, so
  // an SMTP outage does not bring a new try (and a new failure) with every request; the operator
  // already has the alert.
  private mailAttemptedRecently(mail: RateLimitedMail): Promise<boolean> {
    return this.dataSource.getRepository(Mail).exists({
      where: {
        type: mail.type,
        recipient: mail.address,
        status: In([MailStatus.SENT, MailStatus.FAILED]),
        createdAt: MoreThan(new Date(Date.now() - mail.interval)),
      },
    });
  }

  // sendToUser never rejects today; the catch keeps a future error from becoming an unhandled
  // rejection. Only the code is logged, never the address.
  private fireAndForget(sending: Promise<unknown>): void {
    sending.catch((error: unknown) => {
      this.logger.error(`Mail sending failed (code: ${failureCodeOf(error)})`);
    });
  }
}
