import { Logger } from '@nestjs/common';
import argon2 from 'argon2';
import type { Response } from 'supertest';
import { Mail } from '../../src/mail/entities/mail.entity.js';
import { MailType } from '../../src/mail/mail.types.js';
import { hashPassword } from '../../src/shared/security/password-hash.js';
import { User } from '../../src/users/entities/user.entity.js';
import { createE2eApp, tokenIn } from '../support/e2e-app.js';
import { spyOnDenials } from '../support/denial-lines.js';
import { authRequests } from './auth-e2e.js';

const PASSWORD = 'zielony rower 42';
const WRONG_PASSWORD = 'czerwony rower 42';

describe('Password lockout (e2e)', () => {
  // Runs against the database from .env with a fake mail transport. Every row these tests create
  // hangs off a recognisable address and is removed at the end.
  const e2e = createE2eApp({ addressPrefix: 'e2e-auth-lockout-' });
  const { http, newAddress, repository, sent, cookiePairOf } = e2e;
  const { postRequestLink, postVerify, getMe, signIn, findUser } =
    authRequests(e2e);

  const postSignIn = (email: string, password: string) =>
    http().post('/auth/sign-in').send({ email, password });

  const neutralShape = (response: Response) => ({
    status: response.status,
    text: response.text,
    setCookie: response.headers['set-cookie'] as unknown,
  });

  interface TestAccount {
    address: string;
    // Of the session started with the link.
    cookie: string;
    hash: string;
  }

  async function accountWithPassword(): Promise<TestAccount> {
    const address = newAddress();
    const cookie = await signIn(address);
    const hash = await hashPassword(PASSWORD);
    await repository(User).update({ email: address }, { passwordHash: hash });
    return { address, cookie, hash };
  }

  async function failTimes(address: string, times: number): Promise<void> {
    for (let i = 0; i < times; i++) {
      await postSignIn(address, WRONG_PASSWORD).expect(401);
    }
  }

  // As if the first counted failure had happened this many seconds ago.
  async function firstFailureAgo(
    address: string,
    seconds: number,
  ): Promise<void> {
    await repository(User).update(
      { email: address },
      {
        passwordAttemptsSince: () => `now() - interval '${seconds} seconds'`,
      },
    );
  }

  async function isLocked(address: string): Promise<boolean | undefined> {
    const user = await repository(User).findOneOrFail({
      select: { id: true, passwordLocked: true },
      where: { email: address },
    });
    return user.passwordLocked;
  }

  // Waits until exactly this many mails about a lock of the account are in the audit.
  async function lockMails(address: string, count: number): Promise<void> {
    await vi.waitFor(async () => {
      expect(
        await repository(Mail).countBy({
          recipient: address,
          type: MailType.PASSWORD_LOCKED,
        }),
      ).toBe(count);
    });
  }

  // Asks for a link after the mail about the lock, so the latest mail with a token is the new one.
  async function newLinkToken(address: string): Promise<string> {
    const before = sent.length;
    await postRequestLink(address).expect(202);
    return vi.waitFor(() => {
      const mail = sent.slice(before).find(({ to }) => to === address);
      if (mail === undefined) {
        throw new Error('No link sent yet');
      }
      return tokenIn(mail);
    });
  }

  async function unlock(address: string): Promise<void> {
    await repository(User).update(
      { email: address },
      {
        failedPasswordAttempts: 0,
        passwordAttemptsSince: null,
        passwordLocked: false,
      },
    );
  }

  beforeAll(() => e2e.start());

  afterAll(() => e2e.close());

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('the limit', () => {
    it('locks at the third failure in 15 minutes', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 2);
      expect(await isLocked(address)).toBe(false);
      await firstFailureAgo(address, 14 * 60);

      await failTimes(address, 1);

      expect(await isLocked(address)).toBe(true);
      await postSignIn(address, PASSWORD).expect(401);
    });

    it('counts from zero after the right password', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 2);
      await postSignIn(address, PASSWORD).expect(200);

      await failTimes(address, 2);

      await postSignIn(address, PASSWORD).expect(200);
    });

    it('counts from one 15 minutes after the first failure', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 2);
      await firstFailureAgo(address, 15 * 60);

      await failTimes(address, 2);

      expect(await isLocked(address)).toBe(false);
      await postSignIn(address, PASSWORD).expect(200);
    });

    it('keeps a lock however long ago it was set', async () => {
      const { address, hash } = await accountWithPassword();
      await failTimes(address, 3);
      await firstFailureAgo(address, 30 * 24 * 60 * 60);
      const verify = vi.spyOn(argon2, 'verify');

      await postSignIn(address, PASSWORD).expect(401);

      expect(await isLocked(address)).toBe(true);
      // The real hash is not even checked.
      expect(verify).toHaveBeenCalledOnce();
      expect(verify.mock.calls[0][0]).not.toBe(hash);
    });

    it('does not lock a password changed during the third check', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 2);
      const newHash = await hashPassword(WRONG_PASSWORD);
      const verify = argon2.verify;
      vi.spyOn(argon2, 'verify').mockImplementationOnce(async (hash, plain) => {
        const matches = await verify(hash, plain);
        await repository(User).update(
          { email: address },
          { passwordHash: newHash },
        );
        return matches;
      });

      await failTimes(address, 1);

      expect(await isLocked(address)).toBe(false);
    });

    it('waits a minute longer after three attempts that did not lock', async () => {
      const { address } = await accountWithPassword();
      await repository(User).update(
        { email: address },
        { failedPasswordAttempts: 3 },
      );

      await firstFailureAgo(address, 15 * 60 + 30);
      await postSignIn(address, PASSWORD).expect(401);
      await firstFailureAgo(address, 16 * 60);
      await postSignIn(address, PASSWORD).expect(200);
    });

    it('locks at a third failure that ends after the 15 minutes', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 2);
      // The third attempt is taken a second before the 15 minutes end and its check ends after
      // them: real time passes, the period itself is not moved, because the attempt belongs to it.
      await firstFailureAgo(address, 15 * 60 - 1);
      const verify = argon2.verify;
      vi.spyOn(argon2, 'verify').mockImplementationOnce(async (hash, plain) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await postSignIn(address, WRONG_PASSWORD).expect(401);
        return verify(hash, plain);
      });

      await failTimes(address, 1);

      expect(await isLocked(address)).toBe(true);
    });

    it('a third attempt that outlived its period does not lock the next one', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 2);
      const verify = argon2.verify;
      // The check of the third attempt hangs past the grace minute; meanwhile a new period starts
      // and reaches its own third attempt, still in its check.
      vi.spyOn(argon2, 'verify').mockImplementationOnce(async (hash, plain) => {
        await firstFailureAgo(address, 17 * 60);
        await failTimes(address, 2);
        await repository(User).update(
          { email: address },
          { failedPasswordAttempts: 3 },
        );
        return verify(hash, plain);
      });

      await failTimes(address, 1);

      expect(await isLocked(address)).toBe(false);
    });

    it('does not lock when another attempt succeeded during the third one', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 2);
      const verify = argon2.verify;
      // What the success of an earlier attempt, still in its check, leaves behind.
      vi.spyOn(argon2, 'verify').mockImplementationOnce(async (hash, plain) => {
        await repository(User).update(
          { email: address },
          { failedPasswordAttempts: 0, passwordAttemptsSince: null },
        );
        return verify(hash, plain);
      });

      await failTimes(address, 1);

      expect(await isLocked(address)).toBe(false);
      await postSignIn(address, PASSWORD).expect(200);
    });

    it('checks the real hash at most three times for parallel attempts', async () => {
      const { address, hash } = await accountWithPassword();
      const verify = vi.spyOn(argon2, 'verify');

      const answers = await Promise.all(
        Array.from({ length: 12 }, () => postSignIn(address, WRONG_PASSWORD)),
      );

      expect(answers.map(({ status }) => status)).toEqual(
        Array.from({ length: 12 }, () => 401),
      );
      expect(verify).toHaveBeenCalledTimes(12);
      expect(
        verify.mock.calls.filter(([checked]) => checked === hash),
      ).toHaveLength(3);
      expect(await isLocked(address)).toBe(true);
    });

    it('refuses the right password when the lock came during its check', async () => {
      const { address } = await accountWithPassword();
      const verify = argon2.verify;
      vi.spyOn(argon2, 'verify').mockImplementationOnce(async (hash, plain) => {
        await failTimes(address, 2);
        await repository(User).update(
          { email: address },
          { passwordLocked: true },
        );
        return verify(hash, plain);
      });

      await postSignIn(address, PASSWORD).expect(401);

      expect(await isLocked(address)).toBe(true);
    });
  });

  describe('privacy', () => {
    it('answers the right, a wrong password and an unknown address the same, after one check each', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 3);
      const verify = vi.spyOn(argon2, 'verify');

      const answers: ReturnType<typeof neutralShape>[] = [];
      for (const [email, password] of [
        [address, PASSWORD],
        [address, WRONG_PASSWORD],
        [newAddress(), PASSWORD],
      ]) {
        verify.mockClear();
        answers.push(neutralShape(await postSignIn(email, password)));
        expect(verify).toHaveBeenCalledOnce();
      }

      expect(answers[0].status).toBe(401);
      expect(answers[0].setCookie).toBeUndefined();
      expect(answers[1]).toEqual(answers[0]);
      expect(answers[2]).toEqual(answers[0]);
    });

    it('answers an account blocked by an administrator with 401 after three attempts, also right ones', async () => {
      const { address } = await accountWithPassword();
      await repository(User).update({ email: address }, { isActive: false });

      await postSignIn(address, PASSWORD).expect(403);
      await postSignIn(address, WRONG_PASSWORD).expect(401);
      await postSignIn(address, PASSWORD).expect(403);

      await postSignIn(address, PASSWORD).expect(401);
    });
  });

  describe('the link from a mail', () => {
    it('works with the open sessions and unlocks the password', async () => {
      const { address, cookie } = await accountWithPassword();
      await failTimes(address, 3);
      await lockMails(address, 1);

      await getMe(cookie).expect(200);
      const response = await postVerify(await newLinkToken(address)).expect(
        200,
      );

      await getMe(cookiePairOf(response)).expect(200);
      expect(await isLocked(address)).toBe(false);
      await postSignIn(address, PASSWORD).expect(200);
    });

    it('unlocks only when it is used', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 3);
      await lockMails(address, 1);

      await newLinkToken(address);
      await postVerify('wrong-token').expect(401);

      expect(await isLocked(address)).toBe(true);
    });

    it('lifts neither the block of an administrator nor the lock under it', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 3);
      await lockMails(address, 1);
      const token = await newLinkToken(address);
      await repository(User).update({ email: address }, { isActive: false });

      await postVerify(token).expect(403);

      expect((await findUser(address)).isActive).toBe(false);
      expect(await isLocked(address)).toBe(true);
    });
  });

  describe('the mail about a lock', () => {
    it('goes out once, also after parallel attempts, and links to the sign-in page', async () => {
      const { address } = await accountWithPassword();

      await Promise.all(
        Array.from({ length: 12 }, () => postSignIn(address, WRONG_PASSWORD)),
      );

      await lockMails(address, 1);
      const [mail] = sent.filter(
        ({ to, subject }) => to === address && subject.includes('zablokowane'),
      );
      expect(mail.text).toContain(`${e2e.env.FRONTEND_URL}/sign-in`);
      expect(mail.text).not.toContain(WRONG_PASSWORD);
    });

    it('goes out at most once an hour', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 3);
      await lockMails(address, 1);
      const logged = vi.spyOn(Logger.prototype, 'log');

      await unlock(address);
      await failTimes(address, 3);
      await vi.waitFor(async () => {
        expect(logged).toHaveBeenCalledWith(
          `Password-locked mail for ${(await findUser(address)).id} skipped: recent`,
        );
      });
      await lockMails(address, 1);

      await repository(Mail).update(
        { recipient: address, type: MailType.PASSWORD_LOCKED },
        { createdAt: new Date(Date.now() - 61 * 60 * 1000) },
      );
      await unlock(address);
      await failTimes(address, 3);
      await lockMails(address, 2);
    });

    it('holds up no other rate-limited mail', async () => {
      const { address } = await accountWithPassword();
      await failTimes(address, 3);
      await lockMails(address, 1);

      await http()
        .post('/auth/register')
        .send({
          email: address,
          password: 'niebieski rower 42',
          confirmedAdult: true,
          acceptedPrivacyPolicy: true,
        })
        .expect(202);

      await vi.waitFor(async () => {
        expect(
          await repository(Mail).countBy({
            recipient: address,
            type: MailType.ACCOUNT_EXISTS,
          }),
        ).toBe(1);
      });
    });
  });

  it('logs one line with the account id at a lock, and no denial', async () => {
    const { address, hash } = await accountWithPassword();
    const { id } = await findUser(address);
    const denials = spyOnDenials();
    const logs = (['log', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );

    await failTimes(address, 5);
    await lockMails(address, 1);

    const lines = logs.flatMap(({ mock }) =>
      mock.calls.map((call: unknown[]) => String(call[0])),
    );
    expect(lines.filter((line) => line.includes(id))).toEqual([
      `Password of account ${id} locked after failed attempts`,
    ]);
    expect(denials.lines()).toEqual([]);
    for (const secret of [address, WRONG_PASSWORD, hash]) {
      expect(lines.join()).not.toContain(secret);
      expect(denials.allWarnings()).not.toContain(secret);
    }
  });
});
