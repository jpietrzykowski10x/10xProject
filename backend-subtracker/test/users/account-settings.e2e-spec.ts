import type { AccountSettingsResponse } from '../../src/users/account-settings.types.js';
import { User } from '../../src/users/entities/user.entity.js';
import { createE2eApp } from '../support/e2e-app.js';

describe('Account settings (e2e)', () => {
  // Runs against the database from .env with a fake mail transport. Every account these tests
  // create hangs off a recognisable address and is removed at the end.
  const e2e = createE2eApp({ addressPrefix: 'e2e-account-settings-' });
  const { http, repository, signIn, twoAccounts, userIdOf } = e2e;

  beforeAll(() => e2e.start());

  afterAll(() => e2e.close());

  const getSettings = async (cookie: string) =>
    (
      await http()
        .get('/account/settings')
        .set('Cookie', cookie)
        .expect(200)
        .expect('Cache-Control', 'no-store')
    ).body as AccountSettingsResponse;

  const putSettings = (cookie: string, body: Record<string, unknown>) =>
    http().put('/account/settings').set('Cookie', cookie).send(body);

  const storedOf = async (address: string) =>
    (
      await repository(User).findOneByOrFail({
        id: await userIdOf(address),
      })
    ).alertSummaryEmails;

  it('turns the alert summary on for a new account', async () => {
    const { cookie, address } = await signIn();

    expect(await getSettings(cookie)).toEqual({ alertSummaryEmails: true });
    expect(await storedOf(address)).toBe(true);
  });

  it('saves the switch and returns it', async () => {
    const { cookie, address } = await signIn();

    const saved = (
      await putSettings(cookie, { alertSummaryEmails: false })
        .expect(200)
        .expect('Cache-Control', 'no-store')
    ).body as unknown;

    expect(saved).toEqual({ alertSummaryEmails: false });
    expect(await getSettings(cookie)).toEqual({ alertSummaryEmails: false });
    expect(await storedOf(address)).toBe(false);

    await putSettings(cookie, { alertSummaryEmails: true }).expect(200);
    expect(await getSettings(cookie)).toEqual({ alertSummaryEmails: true });
  });

  it.each<[string, Record<string, unknown>]>([
    ['a string instead of a boolean', { alertSummaryEmails: 'false' }],
    ['a number instead of a boolean', { alertSummaryEmails: 0 }],
    ['null', { alertSummaryEmails: null }],
    ['no field', {}],
    ['an extra field', { alertSummaryEmails: false, userId: 'x' }],
  ])('refuses %s with 400 and keeps the setting', async (_, body) => {
    const { cookie, address } = await signIn();

    await putSettings(cookie, body).expect(400);

    expect(await getSettings(cookie)).toEqual({ alertSummaryEmails: true });
    expect(await storedOf(address)).toBe(true);
  });

  it('answers 401 without a session', async () => {
    await http().get('/account/settings').expect(401);
    await http()
      .put('/account/settings')
      .send({ alertSummaryEmails: false })
      .expect(401);
  });

  it("changes only the signed-in account's setting", async () => {
    const { owner, other } = await twoAccounts();

    await putSettings(owner.cookie, { alertSummaryEmails: false }).expect(200);

    expect(await getSettings(owner.cookie)).toEqual({
      alertSummaryEmails: false,
    });
    expect(await getSettings(other.cookie)).toEqual({
      alertSummaryEmails: true,
    });
    expect(await storedOf(other.address)).toBe(true);
  });
});
