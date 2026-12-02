import { MoreThanOrEqual } from 'typeorm';
import { JobRun } from '../../src/jobs/entities/job-run.entity.js';
import { Mail } from '../../src/mail/entities/mail.entity.js';
import { MailStatus, MailType } from '../../src/mail/mail.types.js';
import {
  addDays,
  addMonthsClamped,
  APP_TIME_ZONE,
  calendarDayIn,
} from '../../src/shared/date/calendar-day.js';
import { AlertSummaryScheduler } from '../../src/subscriptions/alert-summary.scheduler.js';
import { summaryMonth } from '../../src/subscriptions/alert-summary.js';
import { AlertSummaryService } from '../../src/subscriptions/services/alert-summary.service.js';
import { SubscriptionsService } from '../../src/subscriptions/services/subscriptions.service.js';
import type { CostTotalsResponse } from '../../src/subscriptions/subscription.types.js';
import { User } from '../../src/users/entities/user.entity.js';
import { createE2eApp, type SignedIn } from '../support/e2e-app.js';
import {
  OTHER_CATEGORY_ID,
  subscriptionBody,
  subscriptionRequests,
} from './subscriptions-e2e.js';

describe('Subscriptions — monthly alert summary job (e2e)', () => {
  // Runs against the database from .env (locally the dev database, in CI the C.UTF-8 database of
  // the backend-e2e job). The job sees every account, so "today" is the real day in Warsaw and the
  // assertions look only at the rows and mail of this file's accounts. Accounts are created now,
  // i.e. in the current month, so a test that wants one due moves its created_at into the
  // previous month.
  const e2e = createE2eApp({
    addressPrefix: 'e2e-subscriptions-alert-summary-',
  });
  const { repository, signIn, sent, failMailTo, isFileAddress } = e2e;
  const { postSubscription, putBudget } = subscriptionRequests(e2e);

  const today = calendarDayIn(APP_TIME_ZONE, new Date());
  const month = summaryMonth(today);
  const previousMonth = addMonthsClamped(month, -1);
  // Days of the current month that may lie ahead of (or behind) today; the run treats each as
  // today. A failed summary is retried through the 7th and lost from the 8th.
  const seventh = `${month.slice(0, 8)}07`;
  const eighth = `${month.slice(0, 8)}08`;
  const fifteenth = `${month.slice(0, 8)}15`;

  const sendDue = (day = today) =>
    e2e.app.get(AlertSummaryService).sendDue(day);

  // Mail to the address sent from the given position of `sent` on.
  const mailTo = (address: string, from: number) =>
    sent.slice(from).filter((message) => message.to === address);

  const fileMailFrom = (from: number) =>
    sent.slice(from).filter((message) => isFileAddress(message.to));

  const markerOf = async (account: SignedIn) =>
    (await repository(User).findOneByOrFail({ email: account.address }))
      .alertSummarySentFor;

  // Hands the account's first totals() call of the run to `intercept` (which may call through with
  // `proceed`); every other call goes through as is. Restore the returned spy afterwards.
  async function interceptFirstTotals(
    account: SignedIn,
    intercept: (
      proceed: () => Promise<CostTotalsResponse>,
    ) => Promise<CostTotalsResponse>,
  ) {
    const { id } = await repository(User).findOneByOrFail({
      email: account.address,
    });
    const service = e2e.app.get(SubscriptionsService);
    const totals = service.totals.bind(service);
    let intercepted = false;
    return vi.spyOn(service, 'totals').mockImplementation((userId) => {
      if (userId !== id || intercepted) {
        return totals(userId);
      }
      intercepted = true;
      return intercept(() => totals(userId));
    });
  }

  // created_at in the previous month, two days before the 1st whatever the time zone.
  const createdLastMonth = (account: SignedIn) =>
    e2e.dataSource.query('UPDATE "user" SET created_at = $1 WHERE email = $2', [
      new Date(`${addDays(month, -2)}T12:00:00.000Z`),
      account.address,
    ]);

  const addSubscription = (account: SignedIn, amount: number) =>
    postSubscription(
      account.cookie,
      subscriptionBody({ amount, nextBillingDate: addDays(today, 10) }),
    ).expect(201);

  // An account with an overall limit of 120 zł and 130 zł a month spent, so the overall limit is
  // exceeded; created last month unless told otherwise.
  async function accountWithAlert({
    createdBefore = true,
  }: { createdBefore?: boolean } = {}): Promise<SignedIn> {
    const account = await signIn();
    await addSubscription(account, 130);
    await putBudget(account.cookie, { monthlyLimit: 120 }).expect(200);
    if (createdBefore) {
      await createdLastMonth(account);
    }
    return account;
  }

  let owner: SignedIn;
  let quiet: SignedIn;
  let optedOut: SignedIn;
  let fresh: SignedIn;
  let blocked: SignedIn;
  let firstRunFrom: number;

  beforeAll(async () => {
    // start() also waits for the background startup run of the job.
    await e2e.start();

    // Over the overall limit and, with three subscriptions in one category (the default threshold
    // of 3), at the duplicate threshold.
    owner = await signIn();
    await addSubscription(owner, 43);
    await addSubscription(owner, 43);
    await addSubscription(owner, 44);
    await putBudget(owner.cookie, { monthlyLimit: 120 }).expect(200);
    await createdLastMonth(owner);

    quiet = await signIn();
    await addSubscription(quiet, 50);
    await createdLastMonth(quiet);

    optedOut = await accountWithAlert();
    await e2e
      .http()
      .put('/account/settings')
      .set('Cookie', optedOut.cookie)
      .send({ alertSummaryEmails: false })
      .expect(200);

    fresh = await accountWithAlert({ createdBefore: false });

    blocked = await accountWithAlert();
    await repository(User).update(
      { email: blocked.address },
      { isActive: false },
    );

    firstRunFrom = sent.length;
    await sendDue();
  });

  afterAll(() => e2e.close());

  it('sends one summary listing the overall limit and the duplicate warning, with the links', () => {
    const mails = mailTo(owner.address, firstRunFrom);

    expect(mails).toHaveLength(1);
    const [mail] = mails;
    expect(mail.subject).toBe('SubTracker: podsumowanie alertów');
    expect(mail.text).toContain(
      '- Limit całościowy: Przekroczono limit (130,00 zł z 120,00 zł)',
    );
    expect(mail.text).toContain('Osiągnięto próg: 3 z 3');
    expect(mail.text).toContain(`${e2e.env.FRONTEND_URL}/dashboard`);
    expect(mail.text).toContain(
      `Wyłącz te maile w ustawieniach konta: ${e2e.env.FRONTEND_URL}/account`,
    );
  });

  it('marks the mailed account with the month and audits the mail as ALERT_SUMMARY', async () => {
    expect(await markerOf(owner)).toBe(month);
    expect(
      await repository(Mail).findBy({
        recipient: owner.address,
        type: MailType.ALERT_SUMMARY,
      }),
    ).toEqual([expect.objectContaining({ status: MailStatus.SENT })]);
  });

  it('sends nothing to an account without alerts, yet marks it as handled for the month', async () => {
    expect(mailTo(quiet.address, firstRunFrom)).toEqual([]);
    expect(await markerOf(quiet)).toBe(month);
  });

  it('sends nothing to an account that turned the mail off, yet marks it as handled', async () => {
    expect(mailTo(optedOut.address, firstRunFrom)).toEqual([]);
    expect(await markerOf(optedOut)).toBe(month);
  });

  it('leaves out an account created in the current month', async () => {
    expect(mailTo(fresh.address, firstRunFrom)).toEqual([]);
    expect(await markerOf(fresh)).toBeNull();
  });

  it('leaves out a blocked account', async () => {
    expect(mailTo(blocked.address, firstRunFrom)).toEqual([]);
    expect(await markerOf(blocked)).toBeNull();
  });

  it('sends nothing more in a second run on the same day or on the 15th', async () => {
    const from = sent.length;

    await sendDue();
    await sendDue(fifteenth);

    expect(fileMailFrom(from)).toEqual([]);
  });

  it('sends no summary this month for an alert that appeared after the account was handled', async () => {
    await putBudget(quiet.cookie, { monthlyLimit: 40 }).expect(200);
    const from = sent.length;

    await sendDue(fifteenth);

    expect(mailTo(quiet.address, from)).toEqual([]);
    expect(await markerOf(quiet)).toBe(month);
  });

  it('sends the summary again in the next month', async () => {
    // The account as it stands a month later: handled for the previous month only.
    await repository(User).update(
      { email: owner.address },
      { alertSummarySentFor: previousMonth },
    );
    const from = sent.length;

    await sendDue();

    expect(mailTo(owner.address, from)).toHaveLength(1);
    expect(await markerOf(owner)).toBe(month);
  });

  // created_at compares with midnight of the 1st in Warsaw, not in UTC or the process's zone.
  it('queues an account created a second before midnight of the 1st in Warsaw, not one created at midnight', async () => {
    const before = await accountWithAlert({ createdBefore: false });
    const atMidnight = await accountWithAlert({ createdBefore: false });
    const midnight = `(CAST($1 AS timestamp) AT TIME ZONE '${APP_TIME_ZONE}')`;
    await e2e.dataSource.query(
      `UPDATE "user" SET created_at = ${midnight} - interval '1 second' WHERE email = $2`,
      [month, before.address],
    );
    await e2e.dataSource.query(
      `UPDATE "user" SET created_at = ${midnight} WHERE email = $2`,
      [month, atMidnight.address],
    );
    const from = sent.length;

    await sendDue();

    expect(mailTo(before.address, from)).toHaveLength(1);
    expect(mailTo(atMidnight.address, from)).toEqual([]);
    expect(await markerOf(atMidnight)).toBeNull();
  });

  it('releases the month when the mail fails through the 7th day and sends the summary on the next run', async () => {
    const failing = await accountWithAlert();
    failMailTo(failing.address, true);

    const failedRun = await sendDue(seventh);

    expect(failedRun.usersFailed).toBeGreaterThanOrEqual(1);
    expect(await markerOf(failing)).toBeNull();
    expect(
      await repository(Mail).findBy({
        recipient: failing.address,
        type: MailType.ALERT_SUMMARY,
      }),
    ).toEqual([expect.objectContaining({ status: MailStatus.FAILED })]);

    failMailTo(failing.address, false);
    const from = sent.length;

    await sendDue();

    expect(mailTo(failing.address, from)).toHaveLength(1);
    expect(await markerOf(failing)).toBe(month);
  });

  it('keeps the month and loses the summary when the mail fails after the 7th day', async () => {
    const failing = await accountWithAlert();
    failMailTo(failing.address, true);

    const failedRun = await sendDue(eighth);

    expect(failedRun.usersLost).toBeGreaterThanOrEqual(1);
    expect(await markerOf(failing)).toBe(month);
    expect(
      await repository(Mail).findBy({
        recipient: failing.address,
        type: MailType.ALERT_SUMMARY,
      }),
    ).toEqual([expect.objectContaining({ status: MailStatus.FAILED })]);

    failMailTo(failing.address, false);
    const from = sent.length;

    await sendDue(eighth);

    expect(mailTo(failing.address, from)).toEqual([]);
    expect(await markerOf(failing)).toBe(month);
  });

  it('releases the month when reading the totals fails after the claim and sends the summary on the next run', async () => {
    const account = await accountWithAlert();
    const spy = await interceptFirstTotals(account, () =>
      Promise.reject(new Error('totals failed')),
    );
    try {
      const failedRun = await sendDue(seventh);

      expect(failedRun.usersFailed).toBeGreaterThanOrEqual(1);
      expect(await markerOf(account)).toBeNull();
    } finally {
      spy.mockRestore();
    }
    const from = sent.length;

    await sendDue(seventh);

    expect(mailTo(account.address, from)).toHaveLength(1);
    expect(await markerOf(account)).toBe(month);
  });

  it('releases the month of an account blocked after the claim, so it gets the summary once unblocked', async () => {
    const account = await accountWithAlert();
    const spy = await interceptFirstTotals(account, async (proceed) => {
      await repository(User).update(
        { email: account.address },
        { isActive: false },
      );
      return proceed();
    });
    const from = sent.length;
    try {
      const run = await sendDue();

      expect(run.usersSkipped).toBeGreaterThanOrEqual(1);
      expect(mailTo(account.address, from)).toEqual([]);
      expect(await markerOf(account)).toBeNull();
    } finally {
      spy.mockRestore();
    }
    await repository(User).update(
      { email: account.address },
      { isActive: true },
    );

    await sendDue();

    expect(mailTo(account.address, from)).toHaveLength(1);
    expect(await markerOf(account)).toBe(month);
  });

  it('mails an account once when two runs overlap', async () => {
    const first = await accountWithAlert();
    const second = await accountWithAlert();
    const from = sent.length;

    await Promise.all([sendDue(), sendDue()]);

    expect(mailTo(first.address, from)).toHaveLength(1);
    expect(mailTo(second.address, from)).toHaveLength(1);
    const recipients = fileMailFrom(from).map((message) => message.to);
    expect(new Set(recipients).size).toBe(recipients.length);
  });

  // S-20: the account's thresholds apply in the mail as on the dashboard.
  it('names a category limit over the account alarm threshold as the frontend does', async () => {
    const account = await signIn();
    await addSubscription(account, 95);
    await putBudget(account.cookie, {
      budgetWarningPercent: 60,
      budgetAlarmPercent: 90,
      categories: [{ categoryId: OTHER_CATEGORY_ID, monthlyLimit: 100 }],
    }).expect(200);
    await createdLastMonth(account);
    const from = sent.length;

    await sendDue();

    const mails = mailTo(account.address, from);
    expect(mails).toHaveLength(1);
    expect(mails[0].text).toContain(
      ': Przekroczono próg alarmowy (95,00 zł z 100,00 zł)',
    );
    expect(mails[0].text).not.toContain('Limit całościowy');
  });

  it('records a run of the scheduler as alert-summary in the job register', async () => {
    await accountWithAlert();
    const since = new Date();

    await e2e.app.get(AlertSummaryScheduler).daily();

    const runs = await repository(JobRun).find({
      where: { job: 'alert-summary', startedAt: MoreThanOrEqual(since) },
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ trigger: 'cron', outcome: 'success' });
    expect(runs[0].counters?.usersMailed).toBeGreaterThanOrEqual(1);
    expect(runs[0].counters?.usersFailed).toBe(0);
  });
});
