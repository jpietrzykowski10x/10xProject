import { Logger, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { type DataSource, In, IsNull, QueryFailedError } from 'typeorm';
import { type EnvConfig, validateEnv } from '../../config/env.js';
import { Mail } from '../../mail/entities/mail.entity.js';
import {
  type MailContent,
  type MailOutcome,
  MailStatus,
  MailType,
} from '../../mail/mail.types.js';
import type { MailService } from '../../mail/services/mail.service.js';
import { denialOf } from '../../shared/logging/denial.js';
import { RoleCode } from '../../shared/types/role-code.js';
import { Role } from '../../users/entities/role.entity.js';
import { UserRole } from '../../users/entities/user-role.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { AccountBlockedException } from '../account-blocked.exception.js';
import { PRIVACY_POLICY_VERSION } from '../auth.constants.js';
import { MagicLinkToken } from '../entities/magic-link-token.entity.js';
import { AuthService } from './auth.service.js';
import type { PasswordAttemptsService } from './password-attempts.service.js';
import { RateLimitedMailService } from './rate-limited-mail.service.js';
import { hashToken, type SessionService } from './session.service.js';

const FRONTEND_URL = 'https://app.example.com';
const SUPPORT_EMAIL = 'pomoc@example.com';
const ADDRESS = 'jan@example.com';
const USER_ROLE_ID = 'role-user';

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
    SUPPORT_EMAIL,
  });
  return {
    get: (key: keyof EnvConfig) => env[key],
  } as unknown as ConfigService<EnvConfig, true>;
}

function userWith(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    email: ADDRESS,
    isActive: true,
    emailVerifiedAt: null,
    userRoles: [
      { role: { code: RoleCode.USER, isActive: true } as Role } as UserRole,
    ],
    ...overrides,
  } as User;
}

interface SetupOptions {
  // What the locking lookup finds.
  found?: User | null;
  // Rows returned by the query builder's insert of a user.
  returned?: Record<string, string>[];
  // The owner of the unused token verify looks up, or null when there is none.
  tokenOwner?: string | null;
  // Rows the query builder's update reports, i.e. whether verify used the token up.
  affected?: number;
  // The row verify finds by the hash alone after a refusal, or undefined when there is none.
  refused?: RefusedRow;
}

interface RefusedRow {
  id: string;
  usedAt: Date | null;
  live: boolean;
}

const TOKEN_ID = 'token-1';

type RefusedQuery = ReturnType<typeof setup>['refusedQuery'];

function setup({
  found = null,
  returned = [],
  tokenOwner = null,
  affected = 1,
  refused,
}: SetupOptions = {}) {
  const calls: string[] = [];
  const users = {
    findOne: vi.fn((_options: object) => Promise.resolve(found)),
    findOneOrFail: vi.fn(() => Promise.resolve(found)),
    update: vi.fn(() => Promise.resolve()),
  };
  const roles = {
    findOneBy: vi.fn(() => Promise.resolve({ id: USER_ROLE_ID })),
  };
  const userRoles = { insert: vi.fn(() => Promise.resolve()) };
  const refusedQuery = {
    select: () => refusedQuery,
    addSelect: vi.fn((_selection: string, _alias: string) => refusedQuery),
    where: vi.fn((_condition: string, _params: object) => refusedQuery),
    getRawOne: vi.fn(() => Promise.resolve(refused)),
  };
  const tokens = {
    findOne: vi.fn((_options: object) =>
      Promise.resolve(
        tokenOwner === null ? null : { id: TOKEN_ID, userId: tokenOwner },
      ),
    ),
    createQueryBuilder: vi.fn(() => refusedQuery),
    delete: vi.fn(() => {
      calls.push('delete');
      return Promise.resolve();
    }),
    insert: vi.fn((_row: Partial<MagicLinkToken>) => {
      calls.push('insert');
      return Promise.resolve();
    }),
  };
  const repositories = new Map<unknown, unknown>([
    [User, users],
    [Role, roles],
    [UserRole, userRoles],
    [MagicLinkToken, tokens],
  ]);

  const query = {
    insert: () => query,
    into: () => query,
    values: vi.fn((_row: Partial<User>) => query),
    orIgnore: () => query,
    updateEntity: () => query,
    update: () => query,
    set: () => query,
    where: vi.fn((_condition: string, _params: object) => query),
    returning: () => query,
    execute: vi.fn(() => Promise.resolve({ raw: returned, affected })),
  };
  const manager = {
    getRepository: (entity: unknown) => repositories.get(entity),
    createQueryBuilder: () => query,
  };
  // The mail audit, read outside the transaction: was the mail about the block sent recently?
  const mails = {
    exists: vi.fn<
      (options: { where: Record<string, unknown> }) => Promise<boolean>
    >(() => Promise.resolve(false)),
  };
  const dataSource = {
    transaction: <T>(work: (entityManager: typeof manager) => Promise<T>) =>
      work(manager),
    getRepository: (entity: unknown) => (entity === Mail ? mails : undefined),
  } as unknown as DataSource;

  const sendToUser = vi.fn<
    (type: MailType, to: string, content: MailContent) => Promise<MailOutcome>
  >(() => Promise.resolve('sent'));
  const create = vi.fn(() => Promise.resolve('session-token'));
  const mail = { sendToUser } as unknown as MailService;
  const service = new AuthService(
    dataSource,
    mail,
    { create } as unknown as SessionService,
    {
      reset: vi.fn(() => Promise.resolve()),
    } as unknown as PasswordAttemptsService,
    new RateLimitedMailService(dataSource, mail),
    configStub(),
  );
  return {
    service,
    mails,
    calls,
    users,
    userRoles,
    tokens,
    refusedQuery,
    query,
    manager,
    sendToUser,
    create,
  };
}

describe('AuthService', () => {
  describe('requestLink', () => {
    it('logs only the code when sending the link rejects, never the address', async () => {
      const errors = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const { service, sendToUser } = setup({ found: userWith() });
      sendToUser.mockRejectedValueOnce(
        new QueryFailedError(
          'SELECT',
          [ADDRESS],
          Object.assign(new Error(`no account for ${ADDRESS}`), {
            code: '57P01',
          }),
        ),
      );

      await service.requestLink(ADDRESS);
      await new Promise((resolve) => setImmediate(resolve));

      expect(errors).toHaveBeenCalledExactlyOnceWith(
        'Mail sending failed (code: 57P01)',
      );
      expect(JSON.stringify(errors.mock.calls)).not.toContain(ADDRESS);
      errors.mockRestore();
    });

    it('sends nothing for an unknown address', async () => {
      const { service, tokens, sendToUser } = setup({ found: null });

      await expect(service.requestLink(ADDRESS)).resolves.toBeUndefined();

      expect(tokens.insert).not.toHaveBeenCalled();
      expect(sendToUser).not.toHaveBeenCalled();
    });

    it('refuses a blocked account with the contact address and mails it about the block', async () => {
      const { service, tokens, sendToUser } = setup({
        found: userWith({ isActive: false }),
      });

      const refusal = await service
        .requestLink(ADDRESS)
        .catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(AccountBlockedException);
      expect((refusal as AccountBlockedException).getResponse()).toEqual({
        statusCode: 403,
        code: 'account_blocked',
        contact: SUPPORT_EMAIL,
        message: 'Account blocked',
      });
      expect(denialOf(refusal)).toEqual({
        code: 'signin_account_blocked',
        ids: { account: 'user-1' },
      });
      expect(tokens.delete).not.toHaveBeenCalled();
      expect(tokens.insert).not.toHaveBeenCalled();
      expect(sendToUser).toHaveBeenCalledOnce();
      const [type, to, content] = sendToUser.mock.calls[0];
      expect(type).toBe(MailType.ACCOUNT_BLOCKED);
      expect(to).toBe(ADDRESS);
      expect(content.text).toContain(SUPPORT_EMAIL);
    });

    it('refuses a blocked account without a new mail when one went out within the hour', async () => {
      const logged = vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      const { service, mails, sendToUser } = setup({
        found: userWith({ isActive: false }),
      });
      mails.exists.mockResolvedValueOnce(true);

      const refusal = await service
        .requestLink(ADDRESS)
        .catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(AccountBlockedException);
      expect(sendToUser).not.toHaveBeenCalled();
      expect(logged).toHaveBeenCalledExactlyOnceWith(
        'Blocked-account mail for user-1 skipped: recent',
      );
      expect(JSON.stringify(logged.mock.calls)).not.toContain(ADDRESS);
      logged.mockRestore();
    });

    it('counts a failed mail about the block as an attempt, like a sent one', async () => {
      const { service, mails } = setup({
        found: userWith({ isActive: false }),
      });

      await expect(service.requestLink(ADDRESS)).rejects.toBeInstanceOf(
        AccountBlockedException,
      );

      expect(mails.exists).toHaveBeenCalledOnce();
      expect(mails.exists.mock.calls[0][0].where).toMatchObject({
        type: MailType.ACCOUNT_BLOCKED,
        recipient: ADDRESS,
        status: In([MailStatus.SENT, MailStatus.FAILED]),
      });
    });

    it('refuses a blocked account before the mail about the block has gone out', async () => {
      const { service, sendToUser } = setup({
        found: userWith({ isActive: false }),
      });
      sendToUser.mockReturnValueOnce(new Promise(() => undefined));

      await expect(service.requestLink(ADDRESS)).rejects.toBeInstanceOf(
        AccountBlockedException,
      );
    });

    it('sends no second mail about the block while the first attempt is still going', async () => {
      const { service, mails, sendToUser } = setup({
        found: userWith({ isActive: false }),
      });
      let finish: (outcome: MailOutcome) => void = () => undefined;
      sendToUser.mockReturnValueOnce(
        new Promise<MailOutcome>((resolve) => {
          finish = resolve;
        }),
      );

      await expect(service.requestLink(ADDRESS)).rejects.toBeInstanceOf(
        AccountBlockedException,
      );
      // The audit row of the first attempt does not exist yet.
      const logged = vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      await expect(service.requestLink(ADDRESS)).rejects.toBeInstanceOf(
        AccountBlockedException,
      );
      expect(sendToUser).toHaveBeenCalledOnce();
      expect(mails.exists).toHaveBeenCalledOnce();
      expect(logged).toHaveBeenCalledExactlyOnceWith(
        'Blocked-account mail for user-1 skipped: in_flight',
      );
      logged.mockRestore();

      // Once it ends, the gate is the audit row again.
      finish('send_failed');
      await new Promise((resolve) => setImmediate(resolve));
      await expect(service.requestLink(ADDRESS)).rejects.toBeInstanceOf(
        AccountBlockedException,
      );
      expect(mails.exists).toHaveBeenCalledTimes(2);
      expect(sendToUser).toHaveBeenCalledTimes(2);
    });

    it('normalizes the address before looking it up, under a row lock', async () => {
      const { service, users } = setup();

      await service.requestLink('  Jan@Example.COM ');

      expect(users.findOne).toHaveBeenCalledWith({
        where: { email: ADDRESS },
        lock: { mode: 'pessimistic_write' },
      });
    });

    it('deletes the unused tokens before inserting the new one', async () => {
      const { service, calls, tokens } = setup({ found: userWith() });

      await service.requestLink(ADDRESS);

      expect(tokens.delete).toHaveBeenCalledWith({
        userId: 'user-1',
        usedAt: IsNull(),
      });
      expect(calls).toEqual(['delete', 'insert']);
    });

    it('mails the token in the URL fragment and stores only its hash', async () => {
      const { service, tokens, sendToUser } = setup({ found: userWith() });

      await service.requestLink(ADDRESS);

      const [type, to, content] = sendToUser.mock.calls[0];
      expect(type).toBe(MailType.MAGIC_LINK);
      expect(to).toBe(ADDRESS);
      const token = /#token=([\w-]+)/.exec(content.text)?.[1] ?? '';
      expect(content.text).toContain(
        `${FRONTEND_URL}/auth/verify#token=${token}`,
      );
      expect(content.html).toContain(
        `${FRONTEND_URL}/auth/verify#token=${token}`,
      );
      expect(tokens.insert.mock.calls[0][0].tokenHash).toBe(hashToken(token));
    });

    it('sets the expiry by the database clock, MAGIC_LINK_TTL from now()', async () => {
      const { service, tokens } = setup({ found: userWith() });

      await service.requestLink(ADDRESS);

      const { expiresAt } = tokens.insert.mock.calls[0][0] as {
        expiresAt: unknown;
      };
      expect(typeof expiresAt).toBe('function');
      expect((expiresAt as () => string)()).toBe(
        "now() + interval '900 seconds'",
      );
    });

    it('tells an unconfirmed account that the link confirms the consents', async () => {
      const { service, sendToUser } = setup({ found: userWith() });

      await service.requestLink(ADDRESS);

      const content = sendToUser.mock.calls[0][2];
      expect(content.text).toContain('18 lat');
      expect(content.html).toContain('18 lat');
    });

    it('does not mention consents to a confirmed account', async () => {
      const { service, sendToUser } = setup({
        found: userWith({ emailVerifiedAt: new Date() }),
      });

      await service.requestLink(ADDRESS);

      const content = sendToUser.mock.calls[0][2];
      expect(content.text).not.toContain('18 lat');
      expect(content.html).not.toContain('18 lat');
    });

    it('answers before the mail has gone out', async () => {
      const { service, sendToUser } = setup({ found: userWith() });
      sendToUser.mockReturnValueOnce(new Promise(() => undefined));

      await expect(service.requestLink(ADDRESS)).resolves.toBeUndefined();
    });
  });

  describe('register', () => {
    it('creates a normalized user with the USER role', async () => {
      const { service, query, userRoles, sendToUser } = setup({
        found: userWith(),
        returned: [{ id: 'user-1' }],
      });

      await service.register(' Jan@Example.COM');

      expect(query.values).toHaveBeenCalledWith(
        expect.objectContaining({
          email: ADDRESS,
          privacyPolicyVersion: PRIVACY_POLICY_VERSION,
        }),
      );
      expect(userRoles.insert).toHaveBeenCalledWith({
        userId: 'user-1',
        roleId: USER_ROLE_ID,
      });
      expect(sendToUser).toHaveBeenCalledOnce();
    });

    it('adds no role when the address is taken, and refreshes unconfirmed consents', async () => {
      const { service, users, userRoles, sendToUser } = setup({
        found: userWith(),
        returned: [],
      });

      await service.register(ADDRESS);

      expect(userRoles.insert).not.toHaveBeenCalled();
      expect(users.update).toHaveBeenCalledWith(
        { id: 'user-1' },
        {
          consentsAcceptedAt: expect.any(Date) as Date,
          privacyPolicyVersion: PRIVACY_POLICY_VERSION,
        },
      );
      expect(sendToUser).toHaveBeenCalledOnce();
    });

    it('does not change a confirmed account', async () => {
      const { service, users, sendToUser } = setup({
        found: userWith({ emailVerifiedAt: new Date() }),
        returned: [],
      });

      await service.register(ADDRESS);

      expect(users.update).not.toHaveBeenCalled();
      expect(sendToUser).toHaveBeenCalledOnce();
    });

    it('refuses a blocked account without changing its consents or mailing it', async () => {
      const { service, users, tokens, sendToUser } = setup({
        found: userWith({ isActive: false }),
        returned: [],
      });

      const refusal = await service
        .register(ADDRESS)
        .catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(AccountBlockedException);
      expect(denialOf(refusal)).toEqual({
        code: 'signin_account_blocked',
        ids: { account: 'user-1' },
      });
      expect(users.update).not.toHaveBeenCalled();
      expect(tokens.insert).not.toHaveBeenCalled();
      expect(sendToUser).not.toHaveBeenCalled();
    });
  });

  describe('verify', () => {
    it('answers 401 when no unused token has this hash', async () => {
      const { service, tokens, users, create } = setup({ tokenOwner: null });

      await expect(service.verify('token', null)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      expect(tokens.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tokenHash: hashToken('token'),
          }) as object,
        }),
      );
      expect(users.findOne).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });

    describe('reason of a refused link', () => {
      async function refusalOf(
        options: SetupOptions,
      ): Promise<{ error: unknown; refusedQuery: RefusedQuery }> {
        const { service, refusedQuery } = setup(options);
        const error = await service
          .verify('token', null)
          .catch((caught: unknown) => caught);
        return { error, refusedQuery };
      }

      it('is link_unknown without a row of this hash, without ids', async () => {
        const { error, refusedQuery } = await refusalOf({ refused: undefined });

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect(denialOf(error)).toEqual({ code: 'link_unknown' });
        expect(refusedQuery.where).toHaveBeenCalledWith(expect.any(String), {
          tokenHash: hashToken('token'),
        });
      });

      it('is link_used for a used token, with the token id', async () => {
        const { error } = await refusalOf({
          refused: { id: TOKEN_ID, usedAt: new Date(), live: true },
        });

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect(denialOf(error)).toEqual({
          code: 'link_used',
          ids: { token: TOKEN_ID },
        });
      });

      it('is link_used for a token both used and expired', async () => {
        const { error } = await refusalOf({
          refused: { id: TOKEN_ID, usedAt: new Date(), live: false },
        });

        expect(denialOf(error)).toEqual({
          code: 'link_used',
          ids: { token: TOKEN_ID },
        });
      });

      it('is link_expired for an unused token the database sees as expired', async () => {
        const { error, refusedQuery } = await refusalOf({
          refused: { id: TOKEN_ID, usedAt: null, live: false },
        });

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect(denialOf(error)).toEqual({
          code: 'link_expired',
          ids: { token: TOKEN_ID },
        });
        expect(refusedQuery.addSelect).toHaveBeenCalledWith(
          'token.expires_at > now()',
          'live',
        );
      });

      it('is link_race for a token unused and valid again by the second read', async () => {
        const { error } = await refusalOf({
          refused: { id: TOKEN_ID, usedAt: null, live: true },
        });

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect(denialOf(error)).toEqual({
          code: 'link_race',
          ids: { token: TOKEN_ID },
        });
      });

      it('is link_user_missing when the owner is gone by the lock', async () => {
        const { error } = await refusalOf({
          tokenOwner: 'user-1',
          found: null,
        });

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect(denialOf(error)).toEqual({
          code: 'link_user_missing',
          ids: { token: TOKEN_ID, account: 'user-1' },
        });
      });

      it('is link_account_blocked on the same 403 for a blocked account', async () => {
        const { error } = await refusalOf({
          tokenOwner: 'user-1',
          found: userWith({ isActive: false }),
        });

        expect(error).toBeInstanceOf(AccountBlockedException);
        expect(denialOf(error)).toEqual({
          code: 'link_account_blocked',
          ids: { token: TOKEN_ID, account: 'user-1' },
        });
      });

      it('is link_race when a parallel request used the token up first', async () => {
        const { error } = await refusalOf({
          tokenOwner: 'user-1',
          found: userWith(),
          affected: 0,
        });

        expect(error).toBeInstanceOf(UnauthorizedException);
        expect(denialOf(error)).toEqual({
          code: 'link_race',
          ids: { token: TOKEN_ID, account: 'user-1' },
        });
      });
    });

    it('locks the owner row before using the token up', async () => {
      const { service, users, query } = setup({
        found: userWith(),
        tokenOwner: 'user-1',
      });
      const order: string[] = [];
      users.findOne.mockImplementationOnce(() => {
        order.push('lock user');
        return Promise.resolve(userWith());
      });
      query.execute.mockImplementationOnce(() => {
        order.push('use token');
        return Promise.resolve({ raw: [], affected: 1 });
      });

      await service.verify('token', null);

      expect(users.findOne).toHaveBeenCalledWith({
        where: { id: 'user-1' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(order).toEqual(['lock user', 'use token']);
      expect(query.where).toHaveBeenCalledWith(expect.any(String), {
        tokenHash: hashToken('token'),
        userId: 'user-1',
      });
    });

    it('answers 403 for a blocked account and leaves its token unused', async () => {
      const { service, query, create } = setup({
        found: userWith({ isActive: false }),
        tokenOwner: 'user-1',
      });

      await expect(service.verify('token', null)).rejects.toBeInstanceOf(
        AccountBlockedException,
      );

      expect(query.execute).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });

    it('answers 401 when a parallel request used the token up first', async () => {
      const { service, create } = setup({
        found: userWith(),
        tokenOwner: 'user-1',
        affected: 0,
      });

      await expect(service.verify('token', null)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      expect(create).not.toHaveBeenCalled();
    });

    it('confirms the address and creates the session in the same transaction', async () => {
      const { service, users, create, manager } = setup({
        found: userWith(),
        tokenOwner: 'user-1',
      });

      await expect(service.verify('token', 'agent')).resolves.toEqual({
        user: { id: 'user-1', email: ADDRESS, roles: [RoleCode.USER] },
        sessionToken: 'session-token',
      });

      expect(users.update).toHaveBeenCalledWith(
        { id: 'user-1', emailVerifiedAt: IsNull() },
        { emailVerifiedAt: expect.any(Date) as Date },
      );
      expect(create).toHaveBeenCalledWith('user-1', 'agent', 'link', manager);
    });
  });
});
