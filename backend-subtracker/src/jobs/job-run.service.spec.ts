import { Logger } from '@nestjs/common';
import { type FindOperator, QueryFailedError, type Repository } from 'typeorm';
import type { MailContent } from '../mail/mail.types.js';
import { safeStack } from '../shared/logging/log-format.js';
import type { MailService } from '../mail/services/mail.service.js';
import type { JobRun } from './entities/job-run.entity.js';
import { JobRunService } from './job-run.service.js';
import {
  inStep,
  JOB_RUN_RETENTION_DAYS,
  JobStepError,
} from './job-run.types.js';

type RunRow = Omit<JobRun, 'id'>;

interface DeleteCriteria {
  job: string;
  startedAt: FindOperator<Date>;
}

// A row of the latestFinished queries.
interface RanRunRow {
  job: string;
  finishedAt: Date | null;
  outcome: string | null;
  alertSent: boolean | null;
}

const NOW = new Date('2026-11-22T10:00:00.000Z');

function setup() {
  const saved: RunRow[] = [];
  const runs = {
    create: vi.fn((row: RunRow) => row),
    save: vi.fn((row: RunRow) => {
      saved.push(row);
      return Promise.resolve({ ...row, id: `run-${saved.length}` });
    }),
    update: vi.fn<
      (where: { id: string }, row: Partial<RunRow>) => Promise<void>
    >(() => Promise.resolve()),
    delete: vi.fn<(criteria: DeleteCriteria) => Promise<void>>(() =>
      Promise.resolve(),
    ),
    query: vi.fn<(sql: string, parameters: unknown[]) => Promise<RanRunRow[]>>(
      () => Promise.resolve([]),
    ),
  };
  // true = the mail server accepted the alert.
  const notifyOperator = vi.fn<(content: MailContent) => Promise<boolean>>(() =>
    Promise.resolve(true),
  );
  const service = new JobRunService(
    runs as unknown as Repository<JobRun>,
    { notifyOperator } as unknown as MailService,
  );
  return { service, runs, saved, notifyOperator };
}

describe('JobRunService', () => {
  let logLog: ReturnType<typeof vi.spyOn>;
  let logWarn: ReturnType<typeof vi.spyOn>;
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    logLog = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    logWarn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('track', () => {
    it('records the start before the run and the success with the counters after it', async () => {
      const { service, runs, saved, notifyOperator } = setup();
      const run = vi.fn(() => {
        // The started row is already there while the job runs.
        expect(saved).toEqual([
          {
            job: 'subscription-lifecycle',
            trigger: 'startup',
            startedAt: NOW,
            finishedAt: null,
            outcome: null,
            counters: null,
            failure: null,
            alertSent: null,
          },
        ]);
        return Promise.resolve({ counters: { trialsActivated: 2 } });
      });

      await service.track('subscription-lifecycle', 'startup', run);

      expect(run).toHaveBeenCalledOnce();
      expect(runs.update).toHaveBeenCalledExactlyOnceWith(
        { id: 'run-1' },
        {
          finishedAt: NOW,
          outcome: 'success',
          counters: { trialsActivated: 2 },
          failure: null,
          alertSent: null,
        },
      );
      expect(notifyOperator).not.toHaveBeenCalled();
    });

    it('logs one summary line even when the run changed nothing', async () => {
      const { service } = setup();

      await service.track('auth-cleanup', 'cron', () =>
        Promise.resolve({ counters: { tokens: 0, sessions: 0 } }),
      );

      expect(logLog).toHaveBeenCalledExactlyOnceWith(
        'Job auth-cleanup (cron) for 2026-11-22: success in 0 ms, tokens=0, sessions=0',
      );
      expect(logWarn).not.toHaveBeenCalled();
      expect(logError).not.toHaveBeenCalled();
    });

    it('records a partial run, logs it as an error and mails the operator', async () => {
      const { service, runs, notifyOperator } = setup();
      const counters = { usersNotified: 1, remindersSent: 1, usersFailed: 2 };

      await service.track('trial-reminder', 'cron', () =>
        Promise.resolve({ counters, partial: true }),
      );

      expect(runs.update).toHaveBeenNthCalledWith(
        1,
        { id: 'run-1' },
        {
          finishedAt: NOW,
          outcome: 'partial',
          counters,
          failure: null,
          alertSent: false,
        },
      );
      // The accepted alert is recorded after the end of the run.
      expect(runs.update).toHaveBeenNthCalledWith(
        2,
        { id: 'run-1' },
        { alertSent: true },
      );
      expect(runs.update).toHaveBeenCalledTimes(2);
      // error, so the line goes to err.log (J13).
      expect(logError).toHaveBeenCalledExactlyOnceWith(
        'Job trial-reminder (cron) for 2026-11-22: partial in 0 ms, usersNotified=1, remindersSent=1, usersFailed=2',
      );
      expect(logWarn).not.toHaveBeenCalled();
      expect(notifyOperator).toHaveBeenCalledOnce();
      const mail = notifyOperator.mock.calls[0][0];
      expect(mail.subject).toBe('SubTracker: zadanie trial-reminder — partial');
      // The day of the run in Warsaw.
      expect(mail.text).toContain('dzień: 2026-11-22');
      expect(mail.text).toContain('usersFailed=2');
      expect(mail.text).toContain('zostanie ponowiona');
    });

    it('does not hold up a startup run for its alert, which alertsSent awaits', async () => {
      const { service, runs, notifyOperator } = setup();
      let accept: (sent: boolean) => void = () => undefined;
      notifyOperator.mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          accept = resolve;
        }),
      );
      let tracked = false;
      let sent = false;

      await service
        .track('subscription-lifecycle', 'startup', () =>
          Promise.resolve({
            counters: { billingRollFailed: 1 },
            partial: true,
          }),
        )
        .then(() => {
          tracked = true;
        });
      const waiting = service.alertsSent().then(() => {
        sent = true;
      });
      await Promise.resolve();

      // The run ended (row, log line) while the alert is still on the way.
      expect(tracked).toBe(true);
      expect(notifyOperator).toHaveBeenCalledOnce();
      expect(sent).toBe(false);
      // Only the end of the run so far: alert_sent stays false while the alert is on the way.
      expect(runs.update).toHaveBeenCalledOnce();
      expect(runs.update.mock.calls[0][1].alertSent).toBe(false);

      accept(true);
      await waiting;
      expect(sent).toBe(true);
      // alertsSent() also waits for recording the accepted alert.
      expect(runs.update).toHaveBeenLastCalledWith(
        { id: 'run-1' },
        { alertSent: true },
      );
    });

    it('waits for the alert of a cron run', async () => {
      const { service, notifyOperator } = setup();
      let accepted = false;
      notifyOperator.mockImplementationOnce(async () => {
        await Promise.resolve();
        accepted = true;
        return true;
      });

      await service.track('subscription-lifecycle', 'cron', () =>
        Promise.resolve({ counters: { billingRollFailed: 1 }, partial: true }),
      );

      expect(accepted).toBe(true);
    });

    it('tells the operator that part of the work of a partial run was lost', async () => {
      const { service, notifyOperator } = setup();

      await service.track('trial-reminder', 'cron', () =>
        Promise.resolve({
          counters: { remindersLost: 1 },
          partial: true,
          lost: true,
        }),
      );

      const mail = notifyOperator.mock.calls[0][0];
      expect(mail.text).toContain('część pracy przepadła, szczegóły w err.log');
      expect(mail.text).not.toContain('ponowiona');
    });

    it('tells the operator that part of the work of a failed run was lost', async () => {
      const { service, notifyOperator } = setup();

      await service.track('trial-reminder', 'cron', () =>
        Promise.resolve({
          counters: { usersFailed: 2, remindersLost: 1 },
          failed: 'send: all_failed',
          lost: true,
        }),
      );

      const mail = notifyOperator.mock.calls[0][0];
      expect(mail.subject).toBe('SubTracker: zadanie trial-reminder — failed');
      expect(mail.text).toContain(
        'Część pracy przepadła i nie zostanie ponowiona; szczegóły w err.log.',
      );
    });

    it('says nothing about lost work of a failed run that lost none', async () => {
      const { service, notifyOperator } = setup();

      await service.track('trial-reminder', 'cron', () =>
        Promise.resolve({
          counters: { usersFailed: 2 },
          failed: 'send: all_failed',
        }),
      );

      expect(notifyOperator.mock.calls[0][0].text).not.toContain('przepadła');
    });

    it('records the step and the code of a failed step, never the message', async () => {
      const { service, runs, notifyOperator } = setup();
      const cause = new QueryFailedError(
        'UPDATE subscription SET …',
        ['jan@example.com'],
        Object.assign(new Error('value violated by jan@example.com'), {
          code: '57014',
        }),
      );

      await expect(
        service.track('subscription-lifecycle', 'cron', () =>
          inStep('roll_billing_dates', () => Promise.reject(cause)),
        ),
      ).resolves.toBeUndefined();

      expect(runs.update).toHaveBeenNthCalledWith(
        1,
        { id: 'run-1' },
        {
          finishedAt: NOW,
          outcome: 'failed',
          counters: null,
          failure: 'roll_billing_dates: 57014',
          alertSent: false,
        },
      );
      // The stack of the original error goes to the log as the second argument, without the
      // message of the failed query.
      expect(logError).toHaveBeenCalledExactlyOnceWith(
        'Job subscription-lifecycle (cron) for 2026-11-22: failed in 0 ms (roll_billing_dates: 57014)',
        safeStack(cause.stack ?? ''),
      );
      expect(JSON.stringify(logError.mock.calls)).not.toContain(
        'jan@example.com',
      );
      expect(JSON.stringify(logError.mock.calls)).toContain(
        'QueryFailedError: <message omitted>',
      );
      expect(notifyOperator).toHaveBeenCalledOnce();
      const mail = notifyOperator.mock.calls[0][0];
      expect(mail.subject).toBe(
        'SubTracker: zadanie subscription-lifecycle — failed',
      );
      expect(mail.text).toContain('przyczyna: roll_billing_dates: 57014');
      // Neither the error text nor the user data it quotes reaches the mail.
      for (const part of [mail.subject, mail.text, mail.html]) {
        expect(part).not.toContain('jan@example.com');
        expect(part).not.toContain('violated');
      }
    });

    it('records a failure outside a named step as unknown with the error class', async () => {
      const { service, runs, notifyOperator } = setup();
      const error = new Error('relation "x" violated by jan@example.com');

      await service.track('subscription-lifecycle', 'cron', () =>
        Promise.reject(error),
      );

      expect(runs.update).toHaveBeenNthCalledWith(
        1,
        { id: 'run-1' },
        {
          finishedAt: NOW,
          outcome: 'failed',
          counters: null,
          failure: 'unknown: Error',
          alertSent: false,
        },
      );
      expect(logError).toHaveBeenCalledExactlyOnceWith(
        'Job subscription-lifecycle (cron) for 2026-11-22: failed in 0 ms (unknown: Error)',
        error.stack,
      );
      const mail = notifyOperator.mock.calls[0][0];
      expect(mail.text).toContain('przyczyna: unknown: Error');
      expect(mail.text).not.toContain('violated');
    });

    it('reports the duration of the run in the summary', async () => {
      const { service } = setup();

      await service.track('auth-cleanup', 'startup', () => {
        vi.setSystemTime(NOW.getTime() + 1234);
        return Promise.resolve({ counters: { tokens: 1, sessions: 0 } });
      });

      expect(logLog).toHaveBeenCalledExactlyOnceWith(
        'Job auth-cleanup (startup) for 2026-11-22: success in 1234 ms, tokens=1, sessions=0',
      );
    });

    it('names the day of the start in Warsaw, not in UTC', async () => {
      const { service } = setup();
      // 23:05 UTC on 22 November is 00:05 on 23 November in Warsaw (the daily cron).
      vi.setSystemTime(new Date('2026-11-22T23:05:00.000Z'));

      await service.track('subscription-lifecycle', 'cron', () =>
        Promise.resolve({ counters: {} }),
      );

      expect(logLog).toHaveBeenCalledExactlyOnceWith(
        'Job subscription-lifecycle (cron) for 2026-11-23: success in 0 ms',
      );
    });

    it(`deletes the job's rows started more than ${JOB_RUN_RETENTION_DAYS} days ago`, async () => {
      const { service, runs } = setup();

      await service.track('trial-reminder', 'startup', () =>
        Promise.resolve({ counters: {} }),
      );

      expect(runs.delete).toHaveBeenCalledOnce();
      const { job, startedAt } = runs.delete.mock.calls[0][0];
      expect(job).toBe('trial-reminder');
      expect(startedAt.type).toBe('lessThan');
      expect(startedAt.value).toEqual(new Date('2026-08-24T10:00:00.000Z'));
    });

    it('still runs the job and records its end when the start cannot be written', async () => {
      const { service, runs, saved, notifyOperator } = setup();
      runs.save.mockRejectedValueOnce(new Error('database down'));
      const run = vi.fn(() => Promise.resolve({ counters: { tokens: 3 } }));

      await expect(
        service.track('auth-cleanup', 'cron', run),
      ).resolves.toBeUndefined();

      expect(run).toHaveBeenCalledOnce();
      expect(logError).toHaveBeenCalledWith(
        'Recording the start of the auth-cleanup run failed (code: Error)',
      );
      // No id to update, so the whole row is written at the end.
      expect(runs.update).not.toHaveBeenCalled();
      expect(saved).toEqual([
        {
          job: 'auth-cleanup',
          trigger: 'cron',
          startedAt: NOW,
          finishedAt: NOW,
          outcome: 'success',
          counters: { tokens: 3 },
          failure: null,
          alertSent: null,
        },
      ]);
      expect(notifyOperator).not.toHaveBeenCalled();
    });

    it('leaves alert_sent false when the alert was not accepted', async () => {
      const { service, runs, notifyOperator } = setup();
      notifyOperator.mockResolvedValueOnce(false);

      await service.track('subscription-lifecycle', 'cron', () =>
        Promise.reject(new Error('job failed')),
      );

      expect(runs.update).toHaveBeenCalledOnce();
      expect(runs.update.mock.calls[0][1].alertSent).toBe(false);
    });

    it('leaves alert_sent false when the background alert of a startup run was not accepted', async () => {
      const { service, runs, notifyOperator } = setup();
      notifyOperator.mockResolvedValueOnce(false);

      await service.track('trial-reminder', 'startup', () =>
        Promise.resolve({ counters: { usersFailed: 1 }, partial: true }),
      );
      await service.alertsSent();

      expect(runs.update).toHaveBeenCalledOnce();
      expect(runs.update.mock.calls[0][1].alertSent).toBe(false);
    });

    it('records the accepted alert on the row written at the end when the start could not be written', async () => {
      const { service, runs } = setup();
      runs.save.mockRejectedValueOnce(new Error('database down'));

      await service.track('auth-cleanup', 'cron', () =>
        Promise.reject(new Error('job failed')),
      );

      // The row saved at the end is run-1 (the failed start pushed nothing).
      expect(runs.update).toHaveBeenCalledExactlyOnceWith(
        { id: 'run-1' },
        { alertSent: true },
      );
    });

    it('only logs the code when recording the accepted alert fails', async () => {
      const { service, runs, notifyOperator } = setup();
      runs.update.mockResolvedValueOnce(undefined).mockRejectedValueOnce(
        new QueryFailedError(
          'UPDATE "job_run"',
          [],
          Object.assign(new Error('violated by jan@example.com'), {
            code: '57014',
          }),
        ),
      );

      await expect(
        service.track('auth-cleanup', 'cron', () =>
          Promise.reject(new Error('job failed')),
        ),
      ).resolves.toBeUndefined();

      expect(notifyOperator).toHaveBeenCalledOnce();
      expect(logError).toHaveBeenCalledWith(
        'Recording the alert of the auth-cleanup run failed (code: 57014)',
      );
      expect(JSON.stringify(logError.mock.calls)).not.toContain(
        'jan@example.com',
      );
    });

    it('records a run that reports its failure as failed with its counters and code, and mails the operator', async () => {
      const { service, runs, notifyOperator } = setup();
      const counters = {
        usersNotified: 0,
        remindersSent: 0,
        usersSkipped: 0,
        usersFailed: 3,
        remindersLost: 0,
      };

      await service.track('trial-reminder', 'cron', () =>
        Promise.resolve({
          counters,
          partial: true,
          failed: 'send: all_users_failed',
        }),
      );

      expect(runs.update).toHaveBeenNthCalledWith(
        1,
        { id: 'run-1' },
        {
          finishedAt: NOW,
          outcome: 'failed',
          counters,
          failure: 'send: all_users_failed',
          alertSent: false,
        },
      );
      // Reported, not thrown: no stack.
      expect(logError).toHaveBeenCalledExactlyOnceWith(
        'Job trial-reminder (cron) for 2026-11-22: failed in 0 ms, usersNotified=0, remindersSent=0, usersSkipped=0, usersFailed=3, remindersLost=0 (send: all_users_failed)',
      );
      const mail = notifyOperator.mock.calls[0][0];
      expect(mail.subject).toBe('SubTracker: zadanie trial-reminder — failed');
      expect(mail.text).toContain('przyczyna: send: all_users_failed');
      expect(mail.text).toContain('usersFailed=3');
    });

    it('neither rejects nor stops the job when the retention delete or the end write fails', async () => {
      const { service, runs, notifyOperator } = setup();
      runs.delete.mockRejectedValueOnce(new Error('delete failed'));
      runs.update.mockRejectedValueOnce(new Error('update failed'));
      const run = vi.fn(() => Promise.reject(new Error('job failed')));

      await expect(
        service.track('subscription-lifecycle', 'startup', run),
      ).resolves.toBeUndefined();

      expect(run).toHaveBeenCalledOnce();
      expect(logError).toHaveBeenCalledWith(
        'Deleting old subscription-lifecycle run rows failed (code: Error)',
      );
      expect(logError).toHaveBeenCalledWith(
        'Recording the end of the subscription-lifecycle run failed (code: Error)',
      );
      // The alert still goes out.
      expect(notifyOperator).toHaveBeenCalledOnce();
    });
  });

  it('logs only the code when writing the register fails on a query quoting an address', async () => {
    const { service, runs } = setup();
    const failure = new QueryFailedError(
      'INSERT INTO "job_run"',
      ['jan@example.com'],
      Object.assign(new Error('value violated by jan@example.com'), {
        code: '23514',
      }),
    );
    runs.save.mockRejectedValue(failure);
    runs.delete.mockRejectedValue(failure);

    await service.track('auth-cleanup', 'cron', () =>
      Promise.resolve({ counters: {} }),
    );
    await service.recordSkipped('auth-cleanup', 'cron');

    expect(logError).toHaveBeenCalledWith(
      'Recording the start of the auth-cleanup run failed (code: 23514)',
    );
    expect(logError).toHaveBeenCalledWith(
      'Deleting old auth-cleanup run rows failed (code: 23514)',
    );
    expect(logError).toHaveBeenCalledWith(
      'Recording the end of the auth-cleanup run failed (code: 23514)',
    );
    expect(logError).toHaveBeenCalledWith(
      'Recording the skipped auth-cleanup run failed (code: 23514)',
    );
    const logged = JSON.stringify([
      ...logError.mock.calls,
      ...logLog.mock.calls,
      ...logWarn.mock.calls,
    ]);
    expect(logged).not.toContain('jan@example.com');
    expect(logged).not.toContain('violated');
  });

  describe('recordSkipped', () => {
    it('writes a skipped row that starts and ends now', async () => {
      const { service, saved } = setup();

      await service.recordSkipped('trial-reminder', 'cron');

      expect(saved).toEqual([
        {
          job: 'trial-reminder',
          trigger: 'cron',
          startedAt: NOW,
          finishedAt: NOW,
          outcome: 'skipped',
          counters: null,
          failure: null,
          alertSent: null,
        },
      ]);
    });

    it('only logs a failed write', async () => {
      const { service, runs } = setup();
      runs.save.mockRejectedValueOnce(new Error('database down'));

      await expect(
        service.recordSkipped('auth-cleanup', 'cron'),
      ).resolves.toBeUndefined();

      expect(logError).toHaveBeenCalledExactlyOnceWith(
        'Recording the skipped auth-cleanup run failed (code: Error)',
      );
    });
  });

  describe('latestFinished', () => {
    // Which of the three queries an SQL text is.
    function queryKind(sql: string): 'latest' | 'cron' | 'first' {
      if (sql.includes("trigger = 'cron'")) {
        return 'cron';
      }
      return sql.includes('started_at ASC') ? 'first' : 'latest';
    }

    it('maps each job to its latest run that ran, leaving out jobs without one', async () => {
      const { service, runs } = setup();
      const finishedAt = new Date('2026-11-22T00:05:01.000Z');
      runs.query.mockResolvedValue([
        {
          job: 'subscription-lifecycle',
          finishedAt,
          outcome: 'failed',
          alertSent: false,
        },
      ]);

      const latest = await service.latestFinished();

      expect([...latest]).toEqual([
        [
          'subscription-lifecycle',
          {
            finishedAt,
            outcome: 'failed',
            alertSent: false,
            // The mock answers every query with the same row.
            lastCronFinishedAt: finishedAt,
            firstFinishedAt: finishedAt,
          },
        ],
      ]);
    });

    it('asks three queries in all, whatever the number of jobs', async () => {
      const { service, runs } = setup();

      await service.latestFinished();

      expect(runs.query).toHaveBeenCalledTimes(3);
      expect(
        runs.query.mock.calls.map(([sql]) => queryKind(sql)).sort(),
      ).toEqual(['cron', 'first', 'latest']);
    });

    it('adds when the latest cron run and the earliest run of the job ended', async () => {
      const { service, runs } = setup();
      const latestAt = new Date('2026-11-22T09:00:00.000Z');
      const cronAt = new Date('2026-11-20T23:05:00.000Z');
      const firstAt = new Date('2026-09-01T23:05:00.000Z');
      const at = { latest: latestAt, cron: cronAt, first: firstAt };
      runs.query.mockImplementation((sql) =>
        Promise.resolve([
          {
            job: 'auth-cleanup',
            finishedAt: at[queryKind(sql)],
            outcome: 'success',
            alertSent: null,
          },
        ]),
      );

      const latest = await service.latestFinished();

      expect(latest.get('auth-cleanup')).toEqual({
        finishedAt: latestAt,
        outcome: 'success',
        alertSent: null,
        lastCronFinishedAt: cronAt,
        firstFinishedAt: firstAt,
      });
    });

    it('leaves the cron and earliest times null when those queries find no row', async () => {
      const { service, runs } = setup();
      const latestAt = new Date('2026-11-22T09:00:00.000Z');
      runs.query.mockImplementation((sql) =>
        Promise.resolve(
          queryKind(sql) === 'latest'
            ? [
                {
                  job: 'trial-reminder',
                  finishedAt: latestAt,
                  outcome: 'partial',
                  alertSent: true,
                },
              ]
            : [],
        ),
      );

      const latest = await service.latestFinished();

      expect(latest.get('trial-reminder')).toEqual({
        finishedAt: latestAt,
        outcome: 'partial',
        alertSent: true,
        lastCronFinishedAt: null,
        firstFinishedAt: null,
      });
    });

    it('picks one run per job among the runs that ran (not skipped), in (job, started_at) order', async () => {
      const { service, runs } = setup();

      await service.latestFinished();

      for (const [sql, parameters] of runs.query.mock.calls) {
        expect(sql).toContain('DISTINCT ON (job)');
        expect(sql).toContain('WHERE job = ANY($1) AND outcome = ANY($2)');
        expect(sql).toMatch(/ORDER BY job, started_at (ASC|DESC)$/);
        expect(parameters).toEqual([
          [
            'subscription-lifecycle',
            'auth-cleanup',
            'trial-reminder',
            'watchdog-liveness',
            'alert-summary',
          ],
          ['success', 'partial', 'failed'],
        ]);
      }
      const latestSql = runs.query.mock.calls
        .map(([sql]) => sql)
        .find((sql) => queryKind(sql) === 'latest');
      expect(latestSql).toMatch(/started_at DESC$/);
    });
  });
});

describe('inStep', () => {
  it('returns the result of the step', async () => {
    await expect(
      inStep('expired_sessions', () => Promise.resolve(3)),
    ).resolves.toBe(3);
  });

  it('wraps a failure in a JobStepError naming the step, with the original as the cause', async () => {
    const cause = new Error('boom');

    const error: unknown = await inStep('magic_link_tokens', () =>
      Promise.reject(cause),
    ).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(JobStepError);
    expect((error as JobStepError).step).toBe('magic_link_tokens');
    expect((error as JobStepError).cause).toBe(cause);
    // The message names the step only, not the cause's text.
    expect((error as JobStepError).message).not.toContain('boom');
  });

  it('keeps the step of a failure that already names one', async () => {
    const inner = new JobStepError('trial_to_active', new Error('boom'));

    await expect(inStep('outer', () => Promise.reject(inner))).rejects.toBe(
      inner,
    );
  });
});
