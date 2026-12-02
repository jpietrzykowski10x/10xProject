import argon2 from 'argon2';
import type { Response } from 'supertest';
import { BANNED_PASSWORD_KEYS } from '../../src/auth/banned-passwords.js';
import { MagicLinkToken } from '../../src/auth/entities/magic-link-token.entity.js';
import { Mail } from '../../src/mail/entities/mail.entity.js';
import { type MailOutcome, MailType } from '../../src/mail/mail.types.js';
import { MailService } from '../../src/mail/services/mail.service.js';
import { hashPassword } from '../../src/shared/security/password-hash.js';
import { User } from '../../src/users/entities/user.entity.js';
import { createE2eApp, PAST } from '../support/e2e-app.js';
import { authRequests } from './auth-e2e.js';

const PASSWORD = 'zielony rower 42';
const OTHER_PASSWORD = 'czerwony rower 42';

describe('Registration with a password (e2e)', () => {
  // Runs against the database from .env with a fake mail transport. Every row these tests create
  // hangs off a recognisable address and is removed at the end.
  const e2e = createE2eApp({ addressPrefix: 'e2e-auth-pwreg-' });
  const { http, newAddress, repository, sent } = e2e;
  const {
    postRegister,
    postRequestLink,
    postVerify,
    mailsTo,
    tokenFromMail,
    signIn,
    findUser,
  } = authRequests(e2e);

  const postWithPassword = (email: string, password: unknown = PASSWORD) =>
    http().post('/auth/register').send({
      email,
      confirmedAdult: true,
      acceptedPrivacyPolicy: true,
      password,
    });

  const postSignIn = (email: string, password: string) =>
    http().post('/auth/sign-in').send({ email, password });

  const neutralShape = (response: Response) => ({
    status: response.status,
    text: response.text,
    setCookie: response.headers['set-cookie'] as unknown,
  });

  const passwordHashOf = async (address: string) =>
    (
      await repository(User).findOneOrFail({
        select: { id: true, passwordHash: true },
        where: { email: address },
      })
    ).passwordHash;

  const pendingHashesOf = async (address: string) =>
    (
      await repository(MagicLinkToken).find({
        select: { id: true, pendingPasswordHash: true },
        where: { userId: (await findUser(address)).id },
      })
    ).map(({ pendingPasswordHash }) => pendingPasswordHash);

  const mailRowsOf = (address: string, type: MailType) =>
    repository(Mail).countBy({ recipient: address, type });

  beforeAll(() => e2e.start());

  afterAll(() => e2e.close());

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('a new address', () => {
    it('gets a password that works only after its link is used', async () => {
      const address = newAddress();
      await postWithPassword(address).expect(202);

      expect(await passwordHashOf(address)).toBeNull();
      await postSignIn(address, PASSWORD).expect(401);

      await postVerify(await tokenFromMail(address)).expect(200);

      await postSignIn(address, PASSWORD).expect(200);
      await postSignIn(address, OTHER_PASSWORD).expect(401);
      // The used token keeps no copy of the hash.
      expect(await pendingHashesOf(address)).toEqual([null]);
    });

    it('gets a mail that says what the link turns on, without the password', async () => {
      const address = newAddress();
      await postWithPassword(address).expect(202);

      const [mail] = await mailsTo(address);

      expect(mail.text).toContain('&activation=password');
      for (const body of [mail.text, mail.html]) {
        expect(body).toContain('hasło podane przy rejestracji');
        expect(body).toContain('nie klikaj');
        expect(body).toContain('18 lat');
        expect(body).not.toContain(PASSWORD);
      }
      await vi.waitFor(async () => {
        expect(await mailRowsOf(address, MailType.MAGIC_LINK)).toBe(1);
      });
    });

    it('gets only the password of the newest registration', async () => {
      const address = newAddress();
      await postWithPassword(address).expect(202);
      const older = await tokenFromMail(address);
      await postWithPassword(address, OTHER_PASSWORD).expect(202);
      const newer = await tokenFromMail(address, 2);

      await postVerify(older).expect(401);
      await postVerify(newer).expect(200);

      await postSignIn(address, PASSWORD).expect(401);
      await postSignIn(address, OTHER_PASSWORD).expect(200);
    });

    it.each([
      ['a plain sign-in link', postRequestLink],
      ['a registration without a password', postRegister],
    ])('loses the waiting password to %s', async (_name, request) => {
      const address = newAddress();
      await postWithPassword(address).expect(202);
      const older = await tokenFromMail(address);

      await request(address).expect(202);
      const newer = await tokenFromMail(address, 2);

      await postVerify(older).expect(401);
      const [, plain] = await mailsTo(address, 2);
      expect(plain.text).not.toContain('activation=password');
      await postVerify(newer).expect(200);
      expect((await findUser(address)).emailVerifiedAt).not.toBeNull();
      expect(await passwordHashOf(address)).toBeNull();
      await postSignIn(address, PASSWORD).expect(401);
    });

    it('keeps the password off when the link has expired', async () => {
      const address = newAddress();
      await postWithPassword(address).expect(202);
      const token = await tokenFromMail(address);
      await repository(MagicLinkToken).update(
        { userId: (await findUser(address)).id },
        { expiresAt: PAST },
      );

      await postVerify(token).expect(401);

      expect(await passwordHashOf(address)).toBeNull();
    });

    // Not reachable through the API (a registration on a confirmed account issues no token), so the
    // row is made by hand: a waiting password never replaces anything on a confirmed account.
    it('never changes the password of an account confirmed in the meantime', async () => {
      const address = newAddress();
      await postWithPassword(address).expect(202);
      const token = await tokenFromMail(address);
      await repository(User).update(
        { email: address },
        { emailVerifiedAt: new Date() },
      );

      await postVerify(token).expect(200);

      expect(await passwordHashOf(address)).toBeNull();
      expect(await pendingHashesOf(address)).toEqual([null]);
    });

    it('leaves no waiting password without one in the form', async () => {
      const address = newAddress();
      await postRegister(address).expect(202);

      expect(await pendingHashesOf(address)).toEqual([null]);
    });
  });

  describe('a taken address', () => {
    async function confirmedAccount(): Promise<string> {
      const address = newAddress();
      await signIn(address);
      await repository(User).update(
        { email: address },
        { passwordHash: await hashPassword(PASSWORD) },
      );
      return address;
    }

    it('changes nothing on the account and tells its owner', async () => {
      const address = await confirmedAccount();
      await postRequestLink(address).expect(202);
      const link = await tokenFromMail(address, 2);
      const before = await findUser(address);

      await postWithPassword(address, OTHER_PASSWORD).expect(202);

      const [, , mail] = await mailsTo(address, 3);
      for (const body of [mail.text, mail.html]) {
        expect(body).toContain('próbował zarejestrować konto');
        expect(body).toContain('w zakładce Konto');
        expect(body).not.toContain('token=');
        expect(body).not.toContain(OTHER_PASSWORD);
      }
      expect(await findUser(address)).toEqual(before);
      await postSignIn(address, OTHER_PASSWORD).expect(401);
      await postSignIn(address, PASSWORD).expect(200);
      await postVerify(link).expect(200);
    });

    it('answers like a free address and like a registration without a password', async () => {
      const taken = await confirmedAccount();

      const answers = [
        await postWithPassword(taken),
        await postWithPassword(newAddress()),
        await postRegister(taken),
        await postRegister(newAddress()),
      ].map(neutralShape);

      expect(answers[0].status).toBe(202);
      for (const answer of answers) {
        expect(answer).toEqual(answers[0]);
      }
    });

    it('hashes the password also when nothing will keep it', async () => {
      const taken = await confirmedAccount();
      const hash = vi.spyOn(argon2, 'hash');

      await postWithPassword(taken).expect(202);
      expect(hash).toHaveBeenCalledTimes(1);

      await postWithPassword(newAddress()).expect(202);
      expect(hash).toHaveBeenCalledTimes(2);
    });

    it('mails the owner at most once an hour, also for parallel attempts', async () => {
      const address = await confirmedAccount();

      await Promise.all(
        [1, 2, 3].map(() => postWithPassword(address).expect(202)),
      );
      await mailsTo(address, 2);
      await vi.waitFor(async () => {
        expect(await mailRowsOf(address, MailType.ACCOUNT_EXISTS)).toBe(1);
      });
      await postWithPassword(address).expect(202);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(sent.filter((mail) => mail.to === address)).toHaveLength(2);

      await repository(Mail).update(
        { recipient: address, type: MailType.ACCOUNT_EXISTS },
        { createdAt: PAST },
      );
      await postWithPassword(address).expect(202);
      await mailsTo(address, 3);
    });

    it('has an hourly limit of its own, apart from the mail about a block', async () => {
      const address = await confirmedAccount();
      await postWithPassword(address).expect(202);
      await mailsTo(address, 2);
      await repository(User).update({ email: address }, { isActive: false });

      await postRequestLink(address).expect(403);

      const [, , blocked] = await mailsTo(address, 3);
      expect(blocked.text).toContain('zablokowane');

      // The other way round: only the mail about the block is recent now.
      await vi.waitFor(async () => {
        expect(await mailRowsOf(address, MailType.ACCOUNT_BLOCKED)).toBe(1);
      });
      await repository(User).update({ email: address }, { isActive: true });
      await repository(Mail).update(
        { recipient: address, type: MailType.ACCOUNT_EXISTS },
        { createdAt: PAST },
      );
      await postWithPassword(address).expect(202);
      await mailsTo(address, 4);
    });

    it('does not hold back the mail about a block while its own is still being sent', async () => {
      const address = await confirmedAccount();
      let finish: (outcome: MailOutcome) => void = () => undefined;
      const sendToUser = vi
        .spyOn(e2e.app.get(MailService), 'sendToUser')
        .mockImplementationOnce(
          () => new Promise((resolve) => (finish = resolve)),
        )
        .mockResolvedValue('sent');
      await postWithPassword(address).expect(202);
      await vi.waitFor(() => expect(sendToUser).toHaveBeenCalledOnce());
      await repository(User).update({ email: address }, { isActive: false });

      await postRequestLink(address).expect(403);

      expect(sendToUser.mock.calls.map(([type]) => type)).toEqual([
        MailType.ACCOUNT_EXISTS,
        MailType.ACCOUNT_BLOCKED,
      ]);
      finish('sent');
    });

    it('answers a blocked account with 403 and mails nothing', async () => {
      const address = await confirmedAccount();
      await repository(User).update({ email: address }, { isActive: false });

      const response = await postWithPassword(address).expect(403);

      expect(response.body).toMatchObject({ code: 'account_blocked' });
      expect(sent.filter((mail) => mail.to === address)).toHaveLength(1);
    });
  });

  describe('a refused password', () => {
    it('gets the same 400 for a banned one whatever the address, and creates nothing', async () => {
      const taken = newAddress();
      await signIn(taken);
      const free = newAddress();

      const onFree = await postWithPassword(free, 'password1234');
      const onTaken = await postWithPassword(taken, 'password1234');
      const otherCase = await postWithPassword(free, 'PassWord1234');

      expect(BANNED_PASSWORD_KEYS).toContain('password1234');
      expect(onFree.status).toBe(400);
      expect(onFree.body).toEqual({
        statusCode: 400,
        code: 'password_banned',
        message: 'Password banned',
      });
      expect(neutralShape(onTaken)).toEqual(neutralShape(onFree));
      expect(neutralShape(otherCase)).toEqual(neutralShape(onFree));
      expect(await repository(User).countBy({ email: free })).toBe(0);
      expect(sent.filter((mail) => mail.to === taken)).toHaveLength(1);
    });

    it.each([
      ['11 characters', 'a'.repeat(11)],
      ['51 characters', 'a'.repeat(51)],
      ['null', null],
      ['a number', 123456789012],
      ['U+0000', `${PASSWORD}\u0000`],
    ])('gets 400 for %s', async (_name, password) => {
      const address = newAddress();

      const response = await postWithPassword(address, password).expect(400);

      expect(response.text).not.toContain(PASSWORD);
      expect(await repository(User).countBy({ email: address })).toBe(0);
    });
  });
});
