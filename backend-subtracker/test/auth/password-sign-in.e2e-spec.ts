import { Logger } from '@nestjs/common';
import argon2 from 'argon2';
import type { Response } from 'supertest';
import { Session } from '../../src/auth/entities/session.entity.js';
import { AuthService } from '../../src/auth/services/auth.service.js';
import { hashPassword } from '../../src/shared/security/password-hash.js';
import { User } from '../../src/users/entities/user.entity.js';
import { createE2eApp, setCookieOf } from '../support/e2e-app.js';
import { requestIdOf, spyOnDenials } from '../support/denial-lines.js';
import { authRequests } from './auth-e2e.js';

const PASSWORD = 'zielony rower 42';
const WRONG_PASSWORD = 'czerwony rower 42';

describe('Password sign-in (e2e)', () => {
  // Runs against the database from .env with a fake mail transport. Every row these tests create
  // hangs off a recognisable address and is removed at the end.
  const e2e = createE2eApp({ addressPrefix: 'e2e-auth-password-' });
  const { http, newAddress, repository, sent, cookiePairOf } = e2e;
  const {
    postRequestLink,
    postVerify,
    getMe,
    signIn,
    tokenFromMail,
    findUser,
  } = authRequests(e2e);

  const postSignIn = (email: string, password: unknown) =>
    http().post('/auth/sign-in').send({ email, password });

  const neutralShape = (response: Response) => ({
    status: response.status,
    text: response.text,
    setCookie: response.headers['set-cookie'] as unknown,
  });

  // An account with a confirmed address and PASSWORD, signed in once through its link.
  async function accountWithPassword(): Promise<string> {
    const address = newAddress();
    await signIn(address);
    await repository(User).update(
      { email: address },
      { passwordHash: await hashPassword(PASSWORD) },
    );
    return address;
  }

  beforeAll(() => e2e.start());

  afterAll(() => e2e.close());

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('the right password', () => {
    it('starts a session marked as started with the password', async () => {
      const address = await accountWithPassword();
      const user = await findUser(address);

      const response = await postSignIn(address, PASSWORD)
        .set('User-Agent', 'e2e-password')
        .expect(200);

      expect(response.body).toEqual({
        id: user.id,
        email: address,
        roles: ['USER'],
      });
      expect(setCookieOf(response)).toMatch(/HttpOnly; SameSite=Lax/);
      await getMe(cookiePairOf(response)).expect(200);
      const sessions = await repository(Session).findBy({ userId: user.id });
      expect(sessions.map(({ signInMethod }) => signInMethod).sort()).toEqual([
        'link',
        'password',
      ]);
      expect(
        sessions.find(({ signInMethod }) => signInMethod === 'password')
          ?.userAgent,
      ).toBe('e2e-password');
    });

    it('leaves the sign-in link of the same account working', async () => {
      const address = await accountWithPassword();
      await postSignIn(address, PASSWORD).expect(200);

      await postRequestLink(address).expect(202);

      await postVerify(await tokenFromMail(address, 2)).expect(200);
    });

    it('normalizes the address and the password like the stored ones', async () => {
      const address = newAddress();
      await signIn(address);
      await repository(User).update(
        { email: address },
        { passwordHash: await hashPassword('zażółć gęślą'.normalize('NFC')) },
      );

      await postSignIn(
        ` ${address.toUpperCase()} `,
        'zażółć gęślą'.normalize('NFD'),
      ).expect(200);
    });
  });

  describe('account privacy', () => {
    it('answers a wrong password, no password and an unknown address the same, after one check each', async () => {
      const withPassword = await accountWithPassword();
      const withoutPassword = newAddress();
      await signIn(withoutPassword);
      const verify = vi.spyOn(argon2, 'verify');

      const answers: ReturnType<typeof neutralShape>[] = [];
      for (const address of [withPassword, withoutPassword, newAddress()]) {
        verify.mockClear();
        answers.push(neutralShape(await postSignIn(address, WRONG_PASSWORD)));
        expect(verify).toHaveBeenCalledOnce();
      }

      expect(answers[0].status).toBe(401);
      expect(answers[0].setCookie).toBeUndefined();
      expect(answers[1]).toEqual(answers[0]);
      expect(answers[2]).toEqual(answers[0]);
    });

    it('tells about the block only after the right password, and mails nothing', async () => {
      const address = await accountWithPassword();
      await repository(User).update({ email: address }, { isActive: false });
      const user = await findUser(address);
      const mails = sent.filter((mail) => mail.to === address).length;
      const denials = spyOnDenials();

      const wrong = await postSignIn(address, WRONG_PASSWORD);
      const unknown = await postSignIn(newAddress(), WRONG_PASSWORD);
      const right = await postSignIn(address, PASSWORD);

      expect(neutralShape(wrong)).toEqual(neutralShape(unknown));
      expect(wrong.status).toBe(401);
      expect(right.status).toBe(403);
      expect(right.body).toEqual({
        statusCode: 403,
        code: 'account_blocked',
        contact: e2e.env.SUPPORT_EMAIL,
        message: 'Account blocked',
      });
      expect(right.headers['set-cookie']).toBeUndefined();
      expect(denials.lines()).toEqual([
        `signin_account_blocked 403 POST /auth/sign-in user=- req=${requestIdOf(right)} account=${user.id}`,
      ]);
      expect(sent.filter((mail) => mail.to === address)).toHaveLength(mails);
    });
  });

  describe('a change while the password is being checked', () => {
    // Runs `change` between the password check and the transaction that starts the session.
    function afterTheCheck(change: () => Promise<unknown>): void {
      const verify = argon2.verify;
      vi.spyOn(argon2, 'verify').mockImplementationOnce(async (hash, plain) => {
        const matches = await verify(hash, plain);
        await change();
        return matches;
      });
    }

    it('refuses a password that has just been changed', async () => {
      const address = await accountWithPassword();
      const newHash = await hashPassword(WRONG_PASSWORD);
      afterTheCheck(() =>
        repository(User).update({ email: address }, { passwordHash: newHash }),
      );

      const response = await postSignIn(address, PASSWORD).expect(401);

      expect(response.headers['set-cookie']).toBeUndefined();
    });

    it('refuses an account that has just been blocked', async () => {
      const address = await accountWithPassword();
      afterTheCheck(() =>
        repository(User).update({ email: address }, { isActive: false }),
      );

      await postSignIn(address, PASSWORD).expect(403);
    });

    it('refuses an account that has just been deleted', async () => {
      const address = await accountWithPassword();
      afterTheCheck(() => repository(User).delete({ email: address }));

      await postSignIn(address, PASSWORD).expect(401);
    });
  });

  // Login CSRF: a foreign page auto-posts the attacker's own password to sign the victim in.
  it('refuses a password posted from a foreign site', async () => {
    const address = await accountWithPassword();

    const forged = await postSignIn(address, PASSWORD)
      .set('Origin', 'https://example.com')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);

    expect(forged.headers['set-cookie']).toBeUndefined();
    await postSignIn(address, PASSWORD).expect(200);
  });

  describe('validation', () => {
    it.each([
      ['no password', undefined],
      ['an empty password', ''],
      ['a password of 51 characters', 'a'.repeat(51)],
      ['a password that is not a text', 123456789012],
      ['a password with U+0000', `${PASSWORD}\u0000`],
    ])('refuses %s', async (_name, password) => {
      await postSignIn(newAddress(), password).expect(400);
    });
  });

  describe('logs', () => {
    // Everything written by any logger since the spies were set.
    function spyOnAllLogs(): () => string {
      const spies = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
        vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
      );
      return () => JSON.stringify(spies.map((spy) => spy.mock.calls));
    }

    it('never hold the password, the hash or the address, and a wrong password is no denial', async () => {
      const address = await accountWithPassword();
      const hash = await hashPassword(PASSWORD);
      await repository(User).update({ email: address }, { passwordHash: hash });
      const denials = spyOnDenials();
      const logs = spyOnAllLogs();

      await postSignIn(address, WRONG_PASSWORD).expect(401);
      expect(denials.lines()).toEqual([]);

      await postSignIn(address, PASSWORD).expect(200);
      const overlong = `${PASSWORD}${'x'.repeat(50)}`;
      const refused = await postSignIn(address, overlong).expect(400);
      expect(refused.text).not.toContain(PASSWORD);

      for (const secret of [PASSWORD, WRONG_PASSWORD, hash, address]) {
        expect(logs()).not.toContain(secret);
      }
    });

    it('never hold the password or the hash when the check itself fails', async () => {
      const address = await accountWithPassword();
      vi.spyOn(argon2, 'verify').mockRejectedValue(new Error(PASSWORD));
      const logs = spyOnAllLogs();

      const response = await postSignIn(address, PASSWORD).expect(500);

      expect(response.text).not.toContain(PASSWORD);
      expect(logs()).toContain('Verifying a password failed');
      expect(logs()).not.toContain(PASSWORD);
    });

    it('never hold the password when the service fails', async () => {
      const address = newAddress();
      vi.spyOn(e2e.app.get(AuthService), 'signIn').mockRejectedValue(
        Object.assign(new Error('awaria bazy'), {
          code: '57P01',
          parameters: [address, PASSWORD],
        }),
      );
      const logs = spyOnAllLogs();

      await postSignIn(address, PASSWORD).expect(500);

      expect(logs()).toContain('awaria bazy');
      expect(logs()).not.toContain(PASSWORD);
      expect(logs()).not.toContain(address);
    });
  });
});
