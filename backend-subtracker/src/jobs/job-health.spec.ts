import { JOB_STALE_AFTER_HOURS, jobHealth } from './job-health.js';
import type { JobName, LatestJobRun } from './job-run.types.js';

const NOW = new Date('2026-11-22T10:00:00.000Z');
const MINUTE_MS = 60 * 1000;

function finishedAgo(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * MINUTE_MS);
}

function latestOf(
  runs: Partial<Record<JobName, LatestJobRun>>,
): Map<JobName, LatestJobRun> {
  return new Map(Object.entries(runs) as [JobName, LatestJobRun][]);
}

// A latest run that is itself a recent cron run, with whatever the test changes.
function run(overrides: Partial<LatestJobRun> = {}): LatestJobRun {
  const finishedAt = overrides.finishedAt ?? finishedAgo(60);
  return {
    finishedAt,
    outcome: 'success',
    alertSent: null,
    lastCronFinishedAt: finishedAt,
    firstFinishedAt: finishedAgo(30 * 24 * 60),
    ...overrides,
  };
}

const RECENT = run();

describe('jobHealth', () => {
  it('reports ok for each job whose latest run succeeded recently', () => {
    expect(
      jobHealth(
        latestOf({
          'subscription-lifecycle': RECENT,
          'auth-cleanup': RECENT,
          'trial-reminder': RECENT,
          'watchdog-liveness': RECENT,
          'alert-summary': RECENT,
        }),
        NOW,
      ),
    ).toEqual({
      'subscription-lifecycle': 'ok',
      'auth-cleanup': 'ok',
      'trial-reminder': 'ok',
      'watchdog-liveness': 'ok',
      'alert-summary': 'ok',
    });
  });

  it('reports a job without a finished run as stale', () => {
    expect(jobHealth(latestOf({ 'auth-cleanup': RECENT }), NOW)).toEqual({
      'subscription-lifecycle': 'stale',
      'auth-cleanup': 'ok',
      'trial-reminder': 'stale',
      'watchdog-liveness': 'stale',
      'alert-summary': 'stale',
    });
  });

  it(`keeps a run finished 25 h 59 min ago ok (threshold ${JOB_STALE_AFTER_HOURS} h)`, () => {
    const health = jobHealth(
      latestOf({
        'auth-cleanup': run({ finishedAt: finishedAgo(25 * 60 + 59) }),
      }),
      NOW,
    );

    expect(health['auth-cleanup']).toBe('ok');
  });

  it(`reports a run finished 26 h 1 min ago as stale (threshold ${JOB_STALE_AFTER_HOURS} h)`, () => {
    const health = jobHealth(
      latestOf({
        'auth-cleanup': run({ finishedAt: finishedAgo(26 * 60 + 1) }),
      }),
      NOW,
    );

    expect(health['auth-cleanup']).toBe('stale');
  });

  it('reports a recent failed run whose alert was accepted as failed', () => {
    const health = jobHealth(
      latestOf({
        'subscription-lifecycle': run({
          finishedAt: finishedAgo(5),
          outcome: 'failed',
          alertSent: true,
        }),
      }),
      NOW,
    );

    expect(health['subscription-lifecycle']).toBe('failed');
  });

  it('reports a failed run from before alert_sent (null) as failed, not unalerted', () => {
    const health = jobHealth(
      latestOf({
        'subscription-lifecycle': run({
          finishedAt: finishedAgo(5),
          outcome: 'failed',
          alertSent: null,
        }),
      }),
      NOW,
    );

    expect(health['subscription-lifecycle']).toBe('failed');
  });

  it.each(['failed', 'partial'] as const)(
    'reports a recent %s run whose alert was not accepted as unalerted',
    (outcome) => {
      const health = jobHealth(
        latestOf({
          'trial-reminder': run({
            finishedAt: finishedAgo(5),
            outcome,
            alertSent: false,
          }),
        }),
        NOW,
      );

      expect(health['trial-reminder']).toBe('unalerted');
    },
  );

  it('reports an old failed run as stale', () => {
    const health = jobHealth(
      latestOf({
        'subscription-lifecycle': run({
          finishedAt: finishedAgo(27 * 60),
          outcome: 'failed',
          alertSent: true,
        }),
      }),
      NOW,
    );

    expect(health['subscription-lifecycle']).toBe('stale');
  });

  it('puts stale before unalerted', () => {
    const health = jobHealth(
      latestOf({
        'subscription-lifecycle': run({
          finishedAt: finishedAgo(27 * 60),
          outcome: 'failed',
          alertSent: false,
        }),
      }),
      NOW,
    );

    expect(health['subscription-lifecycle']).toBe('stale');
  });

  it('counts a partial run with an accepted alert as ok: the operator has heard of it', () => {
    const health = jobHealth(
      latestOf({
        'trial-reminder': run({
          finishedAt: finishedAgo(5),
          outcome: 'partial',
          alertSent: true,
        }),
      }),
      NOW,
    );

    expect(health['trial-reminder']).toBe('ok');
  });

  it('ignores a skipped run: it does not prove the job ran', () => {
    const health = jobHealth(
      latestOf({
        'trial-reminder': run({
          finishedAt: finishedAgo(5),
          outcome: 'skipped',
        }),
      }),
      NOW,
    );

    expect(health['trial-reminder']).toBe('stale');
  });

  describe('a cron that stopped (only startup runs since)', () => {
    it('keeps a job whose latest cron run ended 25 h 59 min ago ok', () => {
      const health = jobHealth(
        latestOf({
          'auth-cleanup': run({
            finishedAt: finishedAgo(5),
            lastCronFinishedAt: finishedAgo(25 * 60 + 59),
          }),
        }),
        NOW,
      );

      expect(health['auth-cleanup']).toBe('ok');
    });

    it('reports a job whose latest cron run ended 26 h 1 min ago as stale, though a startup run is fresh', () => {
      const health = jobHealth(
        latestOf({
          'auth-cleanup': run({
            finishedAt: finishedAgo(5),
            lastCronFinishedAt: finishedAgo(26 * 60 + 1),
          }),
        }),
        NOW,
      );

      expect(health['auth-cleanup']).toBe('stale');
    });

    it('keeps a job without any cron run ok while its earliest run ended 25 h 59 min ago (a new job)', () => {
      const health = jobHealth(
        latestOf({
          'auth-cleanup': run({
            finishedAt: finishedAgo(5),
            lastCronFinishedAt: null,
            firstFinishedAt: finishedAgo(25 * 60 + 59),
          }),
        }),
        NOW,
      );

      expect(health['auth-cleanup']).toBe('ok');
    });

    it('reports a job without any cron run as stale once its earliest run ended 26 h 1 min ago', () => {
      const health = jobHealth(
        latestOf({
          'auth-cleanup': run({
            finishedAt: finishedAgo(5),
            lastCronFinishedAt: null,
            firstFinishedAt: finishedAgo(26 * 60 + 1),
          }),
        }),
        NOW,
      );

      expect(health['auth-cleanup']).toBe('stale');
    });
  });
});
