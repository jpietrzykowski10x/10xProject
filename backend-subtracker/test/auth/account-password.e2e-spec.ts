import { Logger } from '@nestjs/common';
import argon2 from 'argon2';
import { Session } from '../../src/auth/entities/session.entity.js';
import { PasswordAttemptsService } from '../../src/auth/services/password-attempts.service.js';
import { hashToken } from '../../src/auth/services/session.service.js';
import { Mail } from '../../src/mail/entities/mail.entity.js';
import { MailType } from '../../src/mail/mail.types.js';
import { hashPassword } from '../../src/shared/security/password-hash.js';
import { User } from '../../src/users/entities/user.entity.js';
import { createE2eApp } from '../support/e2e-app.js';
import { spyOnDenials } from '../support/denial-lines.js';
import { authRequests } from './auth-e2e.js';

const PASSWORD = 'zielony rower 42';
const NEW_PASSWORD = 'czerwony rower 42';
const MINUTE = 60 * 1000;

describe('The password of the signed-in account (e2e)', () => {
  // Runs against the database from .env with a fake mail transport. Every row these tests create
  // hangs off a recognisable address and is removed at the end.
  const e2e = createE2eApp({ addressPrefix: 'e2e-account-password-' });
  const { http, newAddress, repository, cookiePairOf, sent } = e2e;
  const { postRequestLink, postVerify, getMe, mailsTo, signIn, tokenFromMail } =
    authRequests(e2e);

  const getPassword = (cookie: string) =>
    http().get('/account/password').set('Cookie', cookie);

  const putPassword = (
    cookie: string,
    newPassword: unknown,
    currentPassword?: unknown,
  ) =>
    http()
      .put('/account/password')
      .set('Cookie', cookie)
      .send({ newPassword, currentPassword });

  const postSignIn = (email: string, password: string) =>
    http().post('/auth/sign-in').send({ email, password });

  const signInWithPassword = async (address: string, password = PASSWORD) =>
    cookiePairOf(await postSignIn(address, password).expect(200));

  const sessionWhere = (cookie: string) => ({
    tokenHash: hashToken(cookie.slice(cookie.indexOf('=') + 1)),
  });

  const ageSession = (cookie: string, age: number) =>
    repository(Session).update(sessionWhere(cookie), {
      createdAt: new Date(Date.now() - age),
    });

  // `linkCookie`: a session started with the link just now.
  async function accountWithPassword() {
    const address = newAddress();
    const linkCookie = await signIn(address);
    await repository(User).update(
      { email: address },
      { passwordHash: await hashPassword(PASSWORD) },
    );
    return { address, linkCookie };
  }

  beforeAll(() => e2e.start());

  afterAll(() => e2e.close());

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('an account without a password', () => {
    it('sets one without giving a current one, whatever the age of the session', async () => {
      const address = newAddress();
      const cookie = await signIn(address);
      await ageSession(cookie, 20 * MINUTE);

      await getPassword(cookie)
        .expect(200)
        .expect('Cache-Control', 'no-store')
        .expect({ hasPassword: false, currentPasswordRequired: false });
      const response = await putPassword(cookie, NEW_PASSWORD).expect(204);

      expect(response.text).toBe('');
      await postSignIn(address, NEW_PASSWORD).expect(200);
      await getPassword(cookie).expect({
        hasPassword: true,
        currentPasswordRequired: true,
      });
    });
  });

  describe('the current password', () => {
    it('is required in a session started with the password', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);

      await getPassword(cookie).expect({
        hasPassword: true,
        currentPasswordRequired: true,
      });
      const missing = await putPassword(cookie, NEW_PASSWORD).expect(400);
      const wrong = await putPassword(
        cookie,
        NEW_PASSWORD,
        'niebieski rower 42',
      ).expect(400);

      expect(missing.body).toMatchObject({ code: 'current_password_required' });
      expect(wrong.body).toMatchObject({ code: 'current_password_wrong' });
      await postSignIn(address, PASSWORD).expect(200);

      await putPassword(cookie, NEW_PASSWORD, PASSWORD).expect(204);
      await postSignIn(address, NEW_PASSWORD).expect(200);
      await postSignIn(address, PASSWORD).expect(401);
    });

    it('is not required within 15 minutes of signing in with a link', async () => {
      const { address, linkCookie } = await accountWithPassword();
      await ageSession(linkCookie, 14 * MINUTE);

      await getPassword(linkCookie).expect({
        hasPassword: true,
        currentPasswordRequired: false,
      });
      await putPassword(linkCookie, NEW_PASSWORD).expect(204);

      await postSignIn(address, NEW_PASSWORD).expect(200);
    });

    it('is required later than 15 minutes after signing in with a link', async () => {
      const { linkCookie } = await accountWithPassword();
      await ageSession(linkCookie, 16 * MINUTE);

      await getPassword(linkCookie).expect({
        hasPassword: true,
        currentPasswordRequired: true,
      });
      const response = await putPassword(linkCookie, NEW_PASSWORD).expect(400);

      expect(response.body).toMatchObject({
        code: 'current_password_required',
      });
    });

    it('may be set again as the new one', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);

      await putPassword(cookie, PASSWORD, PASSWORD).expect(204);

      await postSignIn(address, PASSWORD).expect(200);
    });
  });

  describe('other devices', () => {
    it('are signed out with their unused links, and this one stays', async () => {
      const { address, linkCookie } = await accountWithPassword();
      const cookie = await signInWithPassword(address);
      await postRequestLink(address).expect(202);
      const link = await tokenFromMail(address, 2);
      const other = await signIn(newAddress());

      await putPassword(cookie, NEW_PASSWORD, PASSWORD).expect(204);

      await getMe(cookie).expect(200);
      await getMe(linkCookie).expect(401);
      await postVerify(link).expect(401);
      // Somebody else's session is not touched.
      await getMe(other).expect(200);
    });

    it('stay signed in after a refused change', async () => {
      const { address, linkCookie } = await accountWithPassword();
      const cookie = await signInWithPassword(address);

      await putPassword(cookie, NEW_PASSWORD, 'niebieski rower 42').expect(400);

      await getMe(linkCookie).expect(200);
    });
  });

  describe('the mail to the owner', () => {
    it('goes out once after a change, without the password', async () => {
      const { address, linkCookie } = await accountWithPassword();

      await putPassword(linkCookie, NEW_PASSWORD).expect(204);

      const [, mail] = await mailsTo(address, 2);
      for (const body of [mail.text, mail.html]) {
        expect(body).toContain('zostało ustawione lub zmienione');
        expect(body).toContain('/sign-in');
        expect(body).not.toContain(NEW_PASSWORD);
      }
      await vi.waitFor(async () => {
        expect(
          await repository(Mail).countBy({
            recipient: address,
            type: MailType.PASSWORD_CHANGED,
          }),
        ).toBe(1);
      });
    });

    it('does not go out after a refused change', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);

      await putPassword(cookie, NEW_PASSWORD).expect(400);
      await putPassword(cookie, 'password1234', PASSWORD).expect(400);

      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(sent.filter((mail) => mail.to === address)).toHaveLength(1);
    });
  });

  describe('a refused new password', () => {
    it('is refused with its code when it is banned', async () => {
      const { linkCookie } = await accountWithPassword();

      const response = await putPassword(linkCookie, 'PassWord1234').expect(
        400,
      );

      expect(response.body).toEqual({
        statusCode: 400,
        code: 'password_banned',
        message: 'Password banned',
      });
    });

    it.each([
      ['no new password', undefined, undefined],
      ['11 characters', 'a'.repeat(11), undefined],
      ['51 characters', 'a'.repeat(51), undefined],
      ['a null current password', NEW_PASSWORD, null],
      ['an overlong current password', NEW_PASSWORD, 'a'.repeat(51)],
    ])('gets 400 for %s', async (_name, newPassword, currentPassword) => {
      const { address, linkCookie } = await accountWithPassword();

      await putPassword(linkCookie, newPassword, currentPassword).expect(400);

      await postSignIn(address, PASSWORD).expect(200);
    });
  });

  describe('a change in the meantime', () => {
    // Runs `change` between hashing the new password and the transaction that saves it.
    function afterTheHash(change: () => Promise<unknown>): void {
      const hash = argon2.hash;
      vi.spyOn(argon2, 'hash').mockImplementationOnce((async (
        plain: string,
      ) => {
        const result = await hash(plain);
        await change();
        return result;
      }) as typeof argon2.hash);
    }

    it('refuses with 409 when the password has just been changed', async () => {
      const { address, linkCookie } = await accountWithPassword();
      const otherHash = await hashPassword('niebieski rower 42');
      afterTheHash(() =>
        repository(User).update(
          { email: address },
          { passwordHash: otherHash },
        ),
      );

      await putPassword(linkCookie, NEW_PASSWORD).expect(409);

      await postSignIn(address, 'niebieski rower 42').expect(200);
    });

    it('refuses with 401 when the account has just been blocked', async () => {
      const { address, linkCookie } = await accountWithPassword();
      afterTheHash(() =>
        repository(User).update({ email: address }, { isActive: false }),
      );

      await putPassword(linkCookie, NEW_PASSWORD).expect(401);
    });

    it('refuses with 401 when this session has just been ended', async () => {
      const { address, linkCookie } = await accountWithPassword();
      afterTheHash(() =>
        repository(Session).update(sessionWhere(linkCookie), {
          revokedAt: new Date(),
        }),
      );

      await putPassword(linkCookie, NEW_PASSWORD).expect(401);

      await postSignIn(address, PASSWORD).expect(200);
    });

    it('lets only one of two parallel changes win, with its session', async () => {
      const { address } = await accountWithPassword();
      const cookies = [
        await signInWithPassword(address),
        await signInWithPassword(address),
      ];
      const passwords = [NEW_PASSWORD, 'niebieski rower 42'];

      const statuses = (
        await Promise.all(
          cookies.map((cookie, index) =>
            putPassword(cookie, passwords[index], PASSWORD),
          ),
        )
      ).map(({ status }) => status);

      const winner = statuses.indexOf(204);
      expect(winner).toBeGreaterThanOrEqual(0);
      expect(statuses.filter((status) => status === 204)).toHaveLength(1);
      await getMe(cookies[winner]).expect(200);
      await getMe(cookies[1 - winner]).expect(401);
      await postSignIn(address, passwords[winner]).expect(200);
      await postSignIn(address, passwords[1 - winner]).expect(401);
    });
  });

  describe('the limit of attempts', () => {
    const WRONG = 'niebieski rower 42';

    const lockStateOf = (address: string) =>
      repository(User).findOneOrFail({
        select: {
          id: true,
          failedPasswordAttempts: true,
          passwordLocked: true,
        },
        where: { email: address },
      });

    const lock = (address: string) =>
      repository(User).update({ email: address }, { passwordLocked: true });

    // The lock mails its owner; close() counts the audit rows, so wait for it.
    const lockMailed = (address: string) =>
      vi.waitFor(async () => {
        expect(
          await repository(Mail).countBy({
            recipient: address,
            type: MailType.PASSWORD_LOCKED,
          }),
        ).toBe(1);
      });

    // Runs `change` between the check of the current password and what follows.
    function afterTheCheck(change: () => Promise<unknown>): void {
      const verify = argon2.verify;
      vi.spyOn(argon2, 'verify').mockImplementationOnce(async (hash, plain) => {
        const matches = await verify(hash, plain);
        await change();
        return matches;
      });
    }

    it('is shared with the sign-in, and a lock leaves the session alone', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);
      await postSignIn(address, WRONG).expect(401);
      const denials = spyOnDenials();

      for (let i = 0; i < 2; i++) {
        const wrong = await putPassword(cookie, NEW_PASSWORD, WRONG).expect(
          400,
        );
        expect(wrong.body).toMatchObject({ code: 'current_password_wrong' });
      }

      const locked = await putPassword(cookie, NEW_PASSWORD, PASSWORD).expect(
        400,
      );
      expect(locked.body).toEqual({
        statusCode: 400,
        code: 'password_locked',
        message: 'Password locked',
      });
      expect(denials.lines()).toEqual([]);
      await getMe(cookie).expect(200);
      await postSignIn(address, PASSWORD).expect(401);
      await lockMailed(address);
    });

    it('does not count a missing current password or a refused new one', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);

      for (let i = 0; i < 4; i++) {
        await putPassword(cookie, NEW_PASSWORD).expect(400);
        const banned = await putPassword(
          cookie,
          'password1234',
          PASSWORD,
        ).expect(400);
        expect(banned.body).toMatchObject({ code: 'password_banned' });
      }

      expect(await lockStateOf(address)).toMatchObject({
        failedPasswordAttempts: 0,
        passwordLocked: false,
      });
    });

    it('lets a fresh link session set a new password, which unlocks', async () => {
      const { address, linkCookie } = await accountWithPassword();
      await lock(address);

      await putPassword(linkCookie, NEW_PASSWORD).expect(204);

      expect((await lockStateOf(address)).passwordLocked).toBe(false);
      await postSignIn(address, NEW_PASSWORD).expect(200);
    });

    it('clears the failures after a change with the current password', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);
      await putPassword(cookie, NEW_PASSWORD, WRONG).expect(400);

      await putPassword(cookie, NEW_PASSWORD, PASSWORD).expect(204);

      expect((await lockStateOf(address)).failedPasswordAttempts).toBe(0);
    });

    it('holds for parallel changes', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);
      const verify = vi.spyOn(argon2, 'verify');

      const answers = await Promise.all(
        Array.from({ length: 8 }, () =>
          putPassword(cookie, NEW_PASSWORD, WRONG),
        ),
      );

      expect(answers.map(({ status }) => status)).toEqual(
        Array.from({ length: 8 }, () => 400),
      );
      const codes = answers.map(({ body }) => (body as { code: string }).code);
      expect(
        codes.filter((code) => code === 'current_password_wrong'),
      ).toHaveLength(3);
      expect(codes.filter((code) => code === 'password_locked')).toHaveLength(
        5,
      );
      expect(verify).toHaveBeenCalledTimes(3);
      expect((await lockStateOf(address)).passwordLocked).toBe(true);
      await lockMailed(address);
    });

    it.each([
      ['right after the check', afterTheCheck],
      [
        'while the new password is hashed',
        (change: () => Promise<unknown>) => {
          const hash = argon2.hash;
          vi.spyOn(argon2, 'hash').mockImplementationOnce((async (
            plain: string,
          ) => {
            const result = await hash(plain);
            await change();
            return result;
          }) as typeof argon2.hash);
        },
      ],
    ])('keeps a lock that came %s', async (_name, during) => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);
      during(() => lock(address));

      const response = await putPassword(cookie, NEW_PASSWORD, PASSWORD).expect(
        400,
      );

      expect(response.body).toMatchObject({ code: 'password_locked' });
      expect((await lockStateOf(address)).passwordLocked).toBe(true);
    });

    it('tells about a lock that came during the check before a banned new password', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);
      afterTheCheck(() => lock(address));

      const response = await putPassword(
        cookie,
        'password1234',
        PASSWORD,
      ).expect(400);

      expect(response.body).toMatchObject({ code: 'password_locked' });
      expect((await lockStateOf(address)).failedPasswordAttempts).toBe(1);
    });

    it('answers 409 when the password changed during the check, with no attempt counted', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);
      const otherHash = await hashPassword(WRONG);
      afterTheCheck(() =>
        repository(User).update(
          { email: address },
          { passwordHash: otherHash, failedPasswordAttempts: 0 },
        ),
      );

      await putPassword(cookie, NEW_PASSWORD, PASSWORD).expect(409);

      expect((await lockStateOf(address)).failedPasswordAttempts).toBe(0);
    });

    it('answers 409 when the password changed before the attempt, with no attempt taken', async () => {
      const { address } = await accountWithPassword();
      const cookie = await signInWithPassword(address);
      const otherHash = await hashPassword(WRONG);
      const attempts = e2e.app.get(PasswordAttemptsService);
      const claim = attempts.claim.bind(attempts);
      vi.spyOn(attempts, 'claim').mockImplementationOnce(async (...args) => {
        await repository(User).update(
          { email: address },
          { passwordHash: otherHash },
        );
        return claim(...args);
      });

      await putPassword(cookie, NEW_PASSWORD, PASSWORD).expect(409);

      expect((await lockStateOf(address)).failedPasswordAttempts).toBe(0);
    });
  });

  it('refuses a change sent from a foreign site', async () => {
    const { address, linkCookie } = await accountWithPassword();

    await putPassword(linkCookie, NEW_PASSWORD)
      .set('Origin', 'https://example.com')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);

    await postSignIn(address, PASSWORD).expect(200);
  });

  it('needs a session', async () => {
    await http().get('/account/password').expect(401);
    await http()
      .put('/account/password')
      .send({ newPassword: NEW_PASSWORD })
      .expect(401);
  });

  it('leaves no password in any log, and a wrong one is no denial', async () => {
    const { address } = await accountWithPassword();
    const cookie = await signInWithPassword(address);
    const denials = spyOnDenials();
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );

    await putPassword(cookie, NEW_PASSWORD, 'niebieski rower 42').expect(400);
    expect(denials.lines()).toEqual([]);
    await putPassword(cookie, NEW_PASSWORD, PASSWORD).expect(204);

    const logs = JSON.stringify(spies.map((spy) => spy.mock.calls));
    for (const secret of [PASSWORD, NEW_PASSWORD, 'niebieski rower 42']) {
      expect(logs).not.toContain(secret);
    }
  });

  // The route itself is covered by account-deletion.e2e-spec.ts; it would also take the address off
  // the mail rows this file counts at the end.
  it('is gone with the account', async () => {
    const { address } = await accountWithPassword();

    await repository(User).delete({ email: address });

    await postSignIn(address, PASSWORD).expect(401);
  });
});
