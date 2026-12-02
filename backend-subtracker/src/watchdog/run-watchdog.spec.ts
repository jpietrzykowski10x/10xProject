import type { MailContent } from '../mail/mail.types.js';
import { join } from 'node:path';
import {
  type HttpAnswer,
  type StateRead,
  type WatchdogConfig,
  type WatchdogDeps,
  jobsProblemOf,
  parseWatchdogState,
  readWatchdogConfig,
  runWatchdog,
} from './run-watchdog.js';
import type { WatchdogState } from './watchdog-policy.js';

const CONFIG: WatchdogConfig = {
  apiPort: 3000,
  frontendPort: 4000,
  stateFile: 'state.json',
  heartbeatFile: 'heartbeat',
  opsFinishedFile: 'ops-finished',
};
const API_URL = 'http://localhost:3000/health';
const FRONTEND_URL = 'http://localhost:4000/';
// 11:00 in Warsaw: not an hour of the mail about a state that cannot be stored.
const NOW = new Date('2026-11-22T10:00:00.000Z');
const BOOT_ID = 'boot-1';
// 12:00 in Warsaw: minute 0 of an hour in which a state that cannot be stored is mailed about.
const PERSIST_NOW = new Date('2026-11-22T11:00:00.000Z');

const ALL_OK = {
  'subscription-lifecycle': 'ok',
  'auth-cleanup': 'ok',
  'trial-reminder': 'ok',
  'watchdog-liveness': 'ok',
  'alert-summary': 'ok',
};

function apiAnswer(jobs: unknown = ALL_OK, bootId = BOOT_ID): HttpAnswer {
  return {
    status: 200,
    json: { status: 'ok', db: 'ok', version: 'abc1234', bootId, jobs },
  };
}

interface Fake {
  deps: WatchdogDeps;
  mails: MailContent[];
  lines: string[];
  written: () => WatchdogState | undefined;
  heartbeats: Date[];
}

function fake(options: {
  api?: HttpAnswer;
  frontend?: HttpAnswer;
  state?: WatchdogState;
  read?: StateRead;
  mailFails?: boolean;
  opsFinishedAt?: Date;
  now?: Date;
}): Fake {
  const mails: MailContent[] = [];
  const lines: string[] = [];
  const heartbeats: Date[] = [];
  let written: WatchdogState | undefined;
  const deps: WatchdogDeps = {
    get: (url) =>
      Promise.resolve(url === API_URL ? options.api : options.frontend),
    readState: () =>
      Promise.resolve(options.read ?? { state: options.state ?? {}, ok: true }),
    writeState: (state) => {
      written = state;
      return Promise.resolve();
    },
    writeHeartbeat: (now) => {
      heartbeats.push(now);
      return Promise.resolve();
    },
    opsFinishedAt: () => Promise.resolve(options.opsFinishedAt),
    sendMail: (content) => {
      if (options.mailFails) {
        return Promise.reject(new Error('SMTP down'));
      }
      mails.push(content);
      return Promise.resolve();
    },
    log: (line) => lines.push(line),
    now: () => options.now ?? NOW,
  };
  return { deps, mails, lines, written: () => written, heartbeats };
}

const HEALTHY_RESTARTS = {
  failures: 0,
  alerted: false,
  lastBootId: BOOT_ID,
  changes: [],
  lastProbeAt: NOW.toISOString(),
};

const DOWN_TWICE = {
  failures: 2,
  alerted: false,
  firstFailureAt: '2026-11-22T09:50:00.000Z',
};

describe('runWatchdog', () => {
  it('stays quiet and stores a clean state when everything is healthy', async () => {
    const run = fake({ api: apiAnswer(), frontend: { status: 200 } });

    await runWatchdog(CONFIG, run.deps);

    expect(run.mails).toEqual([]);
    expect(run.lines).toEqual([]);
    expect(run.written()).toEqual({
      api: { failures: 0, alerted: false },
      frontend: { failures: 0, alerted: false },
      jobs: { failures: 0, alerted: false },
      restarts: HEALTHY_RESTARTS,
    });
    expect(run.heartbeats).toEqual([NOW, NOW]);
  });

  it('checks the API health and the frontend root on localhost', async () => {
    const run = fake({ api: apiAnswer(), frontend: { status: 200 } });
    const get = vi.spyOn(run.deps, 'get');

    await runWatchdog(CONFIG, run.deps);

    expect(get).toHaveBeenCalledWith(API_URL, true);
    expect(get).toHaveBeenCalledWith(FRONTEND_URL, false);
  });

  it('mails "API nie odpowiada" on the third failure without an answer', async () => {
    const run = fake({ frontend: { status: 200 }, state: { api: DOWN_TWICE } });

    await runWatchdog(CONFIG, run.deps);

    expect(run.mails.map((mail) => mail.subject)).toEqual([
      'SubTracker: API nie odpowiada',
    ]);
    expect(run.mails[0].text).toContain('kolejne nieudane sprawdzenia: 3');
    expect(run.lines).toHaveLength(1);
    expect(run.written()?.api).toMatchObject({ failures: 3, alerted: true });
  });

  it.each<[string, HttpAnswer]>([
    ['a 503', { status: 503, json: { status: 'error', db: 'error' } }],
    ['a 200 that is not JSON', { status: 200 }],
    ['a 200 without status ok', { status: 200, json: { status: 'error' } }],
  ])('counts %s from /health as an API failure', async (_name, answer) => {
    const run = fake({ api: answer, frontend: { status: 200 } });

    await runWatchdog(CONFIG, run.deps);

    expect(run.written()?.api).toMatchObject({ failures: 1 });
  });

  it('counts a non-2xx frontend answer as a failure', async () => {
    const run = fake({ api: apiAnswer(), frontend: { status: 502 } });

    await runWatchdog(CONFIG, run.deps);

    expect(run.written()?.frontend).toMatchObject({ failures: 1 });
  });

  it('leaves the jobs target untouched while the API is down', async () => {
    const jobsDown = {
      failures: 7,
      alerted: true,
      lastMailAt: '2026-11-22T09:00:00.000Z',
      firstFailureAt: '2026-11-22T08:00:00.000Z',
    };
    const run = fake({ frontend: { status: 200 }, state: { jobs: jobsDown } });

    await runWatchdog(CONFIG, run.deps);

    expect(run.written()?.jobs).toEqual(jobsDown);
    expect(run.mails).toEqual([]);
  });

  it('alerts about a stale job on its third failed check', async () => {
    const run = fake({
      api: apiAnswer({ ...ALL_OK, 'trial-reminder': 'stale' }),
      frontend: { status: 200 },
      state: { jobs: DOWN_TWICE },
    });

    await runWatchdog(CONFIG, run.deps);

    expect(run.mails.map((mail) => mail.subject)).toEqual([
      'SubTracker: zadanie cykliczne nie ruszyło od 26 h',
    ]);
    expect(run.mails[0].text).toContain('trial-reminder');
  });

  it('does not count a failed job: the API mails about it itself', async () => {
    const run = fake({
      api: apiAnswer({ ...ALL_OK, 'auth-cleanup': 'failed' }),
      frontend: { status: 200 },
      state: { jobs: DOWN_TWICE },
    });

    await runWatchdog(CONFIG, run.deps);

    expect(run.written()?.jobs).toEqual({ failures: 0, alerted: false });
    expect(run.mails).toEqual([]);
  });

  it('alerts about a job whose alert from the API did not arrive on its third failed check', async () => {
    const run = fake({
      api: apiAnswer({ ...ALL_OK, 'subscription-lifecycle': 'unalerted' }),
      frontend: { status: 200 },
      state: { jobs: DOWN_TWICE },
    });

    await runWatchdog(CONFIG, run.deps);

    expect(run.mails.map((mail) => mail.subject)).toEqual([
      'SubTracker: zadanie cykliczne się nie udało, a alarm z API nie dotarł',
    ]);
    expect(run.mails[0].text).toContain(
      'przebieg subscription-lifecycle się nie udał, a alarm z API nie dotarł; szczegóły w job_run i err.log',
    );
  });

  it('counts a 200 from /health without a readable jobs field as a jobs failure', async () => {
    const run = fake({
      api: { status: 200, json: { status: 'ok', db: 'ok' } },
      frontend: { status: 200 },
      state: { jobs: DOWN_TWICE },
    });

    await runWatchdog(CONFIG, run.deps);

    expect(run.written()?.api).toEqual({ failures: 0, alerted: false });
    expect(run.mails.map((mail) => mail.subject)).toEqual([
      'SubTracker: stan zadań cyklicznych nieczytelny',
    ]);
  });

  it('keeps the state unsent when the mail fails, so the next run tries again', async () => {
    const run = fake({
      frontend: { status: 200 },
      state: { api: DOWN_TWICE },
      mailFails: true,
    });

    await runWatchdog(CONFIG, run.deps);

    expect(run.written()?.api).toEqual({ ...DOWN_TWICE, failures: 3 });
    expect(run.lines).toEqual([
      'api: alert-down, mail FAILED (retried on the next run): SMTP down',
    ]);
  });

  it('mails "API działa ponownie" once the API answers after an alert', async () => {
    const run = fake({
      api: apiAnswer(),
      frontend: { status: 200 },
      state: {
        api: {
          failures: 5,
          alerted: true,
          lastMailAt: '2026-11-22T09:45:00.000Z',
          firstFailureAt: '2026-11-22T09:35:00.000Z',
        },
      },
    });

    await runWatchdog(CONFIG, run.deps);

    expect(run.mails.map((mail) => mail.subject)).toEqual([
      'SubTracker: API działa ponownie',
    ]);
    expect(run.mails[0].text).toContain('kolejne nieudane sprawdzenia: 5');
    expect(run.written()?.api).toEqual({ failures: 0, alerted: false });
  });

  it('retries a failed recovery mail with the failure count it had', async () => {
    const apiDown = {
      failures: 5,
      alerted: true,
      lastMailAt: '2026-11-22T09:45:00.000Z',
      firstFailureAt: '2026-11-22T09:35:00.000Z',
    };
    const failing = fake({
      api: apiAnswer(),
      frontend: { status: 200 },
      state: { api: apiDown },
      mailFails: true,
    });
    await runWatchdog(CONFIG, failing.deps);
    expect(failing.written()?.api).toEqual(apiDown);

    const retry = fake({
      api: apiAnswer(),
      frontend: { status: 200 },
      state: failing.written(),
    });
    await runWatchdog(CONFIG, retry.deps);

    expect(retry.mails.map((mail) => mail.subject)).toEqual([
      'SubTracker: API działa ponownie',
    ]);
    expect(retry.mails[0].text).toContain('kolejne nieudane sprawdzenia: 5');
  });

  it('names the database when /health answers 503 with db error', async () => {
    const run = fake({
      api: { status: 503, json: { status: 'error', db: 'error' } },
      frontend: { status: 200 },
      state: { api: DOWN_TWICE },
    });

    await runWatchdog(CONFIG, run.deps);

    expect(run.mails.map((mail) => mail.subject)).toEqual([
      'SubTracker: API bez bazy danych',
    ]);
    expect(run.mails[0].text).toContain('db: error');
    expect(run.written()?.api).toMatchObject({ failures: 3, alerted: true });
  });

  it('keeps "API nie odpowiada" when there is no answer at all', async () => {
    const run = fake({ frontend: { status: 200 }, state: { api: DOWN_TWICE } });

    await runWatchdog(CONFIG, run.deps);

    expect(run.mails[0].text).not.toContain('baz');
  });

  it('logs its own error, writes the heartbeat and does not throw when a check throws', async () => {
    const run = fake({ api: apiAnswer(), frontend: { status: 200 } });
    run.deps.get = () => Promise.reject(new Error('boom'));

    await expect(runWatchdog(CONFIG, run.deps)).resolves.toBeUndefined();

    expect(run.lines).toEqual(['watchdog run failed: boom']);
    expect(run.heartbeats).toEqual([NOW, NOW]);
  });

  it('logs the code when the heartbeat cannot be written', async () => {
    const run = fake({ api: apiAnswer(), frontend: { status: 200 } });
    run.deps.writeHeartbeat = () =>
      Promise.reject(
        Object.assign(new Error('EACCES: /home/x/heartbeat'), {
          code: 'EACCES',
        }),
      );

    await runWatchdog(CONFIG, run.deps);

    // Once at the start, once at the end.
    expect(run.lines).toEqual([
      'cannot write the heartbeat: EACCES',
      'cannot write the heartbeat: EACCES',
    ]);
  });

  it('writes the heartbeat before the checks and the mails, and again at the end', async () => {
    const run = fake({
      api: undefined,
      frontend: { status: 200 },
      state: { api: DOWN_TWICE },
    });
    const order: string[] = [];
    const original = { ...run.deps };
    run.deps.writeHeartbeat = (now) => {
      order.push('heartbeat');
      return original.writeHeartbeat(now);
    };
    run.deps.get = (url, readJson) => {
      order.push('check');
      return original.get(url, readJson);
    };
    run.deps.sendMail = (content) => {
      order.push('mail');
      return original.sendMail(content);
    };

    await runWatchdog(CONFIG, run.deps);

    expect(order).toEqual(['heartbeat', 'check', 'check', 'mail', 'heartbeat']);
    expect(run.heartbeats).toEqual([NOW, NOW]);
  });

  it('carries on with the run when the first heartbeat cannot be written', async () => {
    const run = fake({
      api: undefined,
      frontend: { status: 200 },
      state: { api: DOWN_TWICE },
    });
    const original = { ...run.deps };
    let calls = 0;
    run.deps.writeHeartbeat = (now) => {
      calls += 1;
      return calls === 1
        ? Promise.reject(
            Object.assign(new Error('ENOSPC: /home/x/heartbeat'), {
              code: 'ENOSPC',
            }),
          )
        : original.writeHeartbeat(now);
    };

    await expect(runWatchdog(CONFIG, run.deps)).resolves.toBeUndefined();

    expect(run.lines[0]).toBe('cannot write the heartbeat: ENOSPC');
    expect(run.mails).toHaveLength(1);
    expect(run.written()?.api?.alerted).toBe(true);
    expect(run.heartbeats).toEqual([NOW]);
    expect(run.lines.join('\n')).not.toContain('/home/x');
  });

  describe('restarts', () => {
    const restartsAt = (...changes: string[]) => ({
      ...HEALTHY_RESTARTS,
      lastBootId: 'boot-0',
      lastProbeAt: '2026-11-22T09:55:00.000Z',
      changes,
    });

    it('counts a new bootId as a restart without mailing below the threshold', async () => {
      const run = fake({
        api: apiAnswer(),
        frontend: { status: 200 },
        state: { restarts: restartsAt('2026-11-22T09:30:00.000Z') },
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.mails).toEqual([]);
      expect(run.written()?.restarts).toEqual({
        ...HEALTHY_RESTARTS,
        changes: ['2026-11-22T09:30:00.000Z', NOW.toISOString()],
      });
    });

    it('mails at once on the third restart within an hour, with the count and the version', async () => {
      const run = fake({
        api: apiAnswer(),
        frontend: { status: 200 },
        state: {
          restarts: restartsAt(
            '2026-11-22T09:20:00.000Z',
            '2026-11-22T09:40:00.000Z',
          ),
        },
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.mails.map((mail) => mail.subject)).toEqual([
        'SubTracker: API restartuje się w pętli',
      ]);
      expect(run.mails[0].text).toContain(
        'restarty API w ostatniej godzinie: 3',
      );
      expect(run.mails[0].text).toContain('wersja: abc1234');
      expect(run.mails[0].text).toContain('err.log (linie Fatal)');
      expect(run.written()?.restarts).toMatchObject({
        alerted: true,
        failures: 1,
        lastBootId: BOOT_ID,
      });
    });

    it('does not count a restart after a deploy, rollback or restore finished', async () => {
      const run = fake({
        api: apiAnswer(),
        frontend: { status: 200 },
        state: {
          restarts: restartsAt(
            '2026-11-22T09:20:00.000Z',
            '2026-11-22T09:40:00.000Z',
          ),
        },
        opsFinishedAt: new Date('2026-11-22T09:58:00.000Z'),
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.mails).toEqual([]);
      expect(run.written()?.restarts?.changes).toHaveLength(2);
    });

    it('still counts a restart when ops-finished is older than the previous check', async () => {
      const run = fake({
        api: apiAnswer(),
        frontend: { status: 200 },
        state: { restarts: restartsAt() },
        opsFinishedAt: new Date('2026-11-22T09:50:00.000Z'),
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.written()?.restarts?.changes).toEqual([NOW.toISOString()]);
    });

    it('mails the recovery once the restarts drop out of the hour', async () => {
      const run = fake({
        api: apiAnswer(),
        frontend: { status: 200 },
        state: {
          restarts: {
            ...HEALTHY_RESTARTS,
            failures: 4,
            alerted: true,
            lastMailAt: '2026-11-22T08:40:00.000Z',
            firstFailureAt: '2026-11-22T08:40:00.000Z',
            changes: [
              '2026-11-22T08:20:00.000Z',
              '2026-11-22T08:30:00.000Z',
              '2026-11-22T08:40:00.000Z',
            ],
          },
        },
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.mails.map((mail) => mail.subject)).toEqual([
        'SubTracker: API przestało się restartować',
      ]);
      expect(run.written()?.restarts).toEqual(HEALTHY_RESTARTS);
    });

    it('keeps the restart log while the API does not answer', async () => {
      const stored = restartsAt('2026-11-22T09:30:00.000Z');
      const run = fake({
        frontend: { status: 200 },
        state: { restarts: stored },
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.written()?.restarts).toEqual(stored);
    });

    it('counts the bootId of a 503 answer too', async () => {
      const run = fake({
        api: {
          status: 503,
          json: { status: 'error', db: 'error', bootId: BOOT_ID },
        },
        frontend: { status: 200 },
        state: { restarts: restartsAt() },
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.written()?.restarts?.changes).toEqual([NOW.toISOString()]);
    });
  });

  describe('a state that cannot be stored', () => {
    const readFailed: StateRead = { state: {}, ok: false, error: 'EACCES' };

    it('mails the error code and the targets down in a run at minute < 5 of 0, 6, 12 or 18 h', async () => {
      const run = fake({
        now: PERSIST_NOW,
        frontend: { status: 502 },
        read: readFailed,
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.mails.map((mail) => mail.subject)).toEqual([
        'SubTracker: watchdog nie może zapisać stanu',
      ]);
      expect(run.mails[0].text).toContain('błąd: EACCES');
      expect(run.mails[0].text).toContain(
        'cele, które teraz nie działają: api, frontend',
      );
      expect(run.lines).toEqual([
        'cannot persist the state: EACCES',
        'state: mail sent: SubTracker: watchdog nie może zapisać stanu',
      ]);
    });

    it('only logs it at minute 0 of another hour', async () => {
      const run = fake({
        frontend: { status: 502 },
        read: readFailed,
        now: NOW,
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.mails).toEqual([]);
    });

    it('only logs it in a run at minute 5 or later', async () => {
      const run = fake({
        api: apiAnswer(),
        frontend: { status: 200 },
        read: readFailed,
        now: new Date('2026-11-22T11:07:00.000Z'),
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.mails).toEqual([]);
      expect(run.lines).toEqual(['cannot persist the state: EACCES']);
    });

    it('notices a state that reads but cannot be written, before any decision', async () => {
      const run = fake({
        now: PERSIST_NOW,
        api: apiAnswer(),
        frontend: { status: 200 },
      });
      run.deps.writeState = () =>
        Promise.reject(
          Object.assign(new Error('ENOSPC: /home/x'), { code: 'ENOSPC' }),
        );

      await expect(runWatchdog(CONFIG, run.deps)).resolves.toBeUndefined();

      expect(run.mails.map((mail) => mail.subject)).toEqual([
        'SubTracker: watchdog nie może zapisać stanu',
      ]);
      expect(run.lines).toEqual([
        'cannot persist the state: ENOSPC',
        'state: mail sent: SubTracker: watchdog nie może zapisać stanu',
        'cannot write the state: ENOSPC',
      ]);
      expect(run.heartbeats).toEqual([PERSIST_NOW, PERSIST_NOW]);
    });

    it('still sends the alerts of the run', async () => {
      const run = fake({
        now: PERSIST_NOW,
        frontend: { status: 200 },
        read: { state: { api: DOWN_TWICE }, ok: false, error: 'damaged' },
      });

      await runWatchdog(CONFIG, run.deps);

      expect(run.mails.map((mail) => mail.subject)).toEqual([
        'SubTracker: API nie odpowiada',
        'SubTracker: watchdog nie może zapisać stanu',
      ]);
    });
  });
});

describe('jobsProblemOf', () => {
  it('reports nothing when every job is ok or failed', () => {
    expect(
      jobsProblemOf({ jobs: { ...ALL_OK, 'auth-cleanup': 'failed' } }),
    ).toBeUndefined();
  });

  it('lists the unalerted jobs', () => {
    expect(
      jobsProblemOf({
        jobs: {
          ...ALL_OK,
          'auth-cleanup': 'failed',
          'trial-reminder': 'unalerted',
        },
      }),
    ).toEqual({ kind: 'unalerted', jobs: ['trial-reminder'] });
  });

  it('puts stale jobs before unalerted ones', () => {
    expect(
      jobsProblemOf({
        jobs: {
          ...ALL_OK,
          'auth-cleanup': 'stale',
          'trial-reminder': 'unalerted',
        },
      }),
    ).toEqual({ kind: 'stale', jobs: ['auth-cleanup'] });
  });

  it('puts an unreadable jobs field before an unalerted job', () => {
    expect(
      jobsProblemOf({
        jobs: { 'trial-reminder': 'unalerted', 'auth-cleanup': 'ok' },
      }),
    ).toEqual({ kind: 'unreadable' });
  });

  it('lists the stale jobs', () => {
    expect(
      jobsProblemOf({
        jobs: { ...ALL_OK, 'auth-cleanup': 'stale', 'trial-reminder': 'stale' },
      }),
    ).toEqual({ kind: 'stale', jobs: ['auth-cleanup', 'trial-reminder'] });
  });

  it.each([
    ['missing', {}],
    ['not an object', { jobs: 'ok' }],
    ['missing a job', { jobs: { 'auth-cleanup': 'ok' } }],
    [
      'with an unknown value',
      { jobs: { ...ALL_OK, 'auth-cleanup': 'broken' } },
    ],
  ])('reports an unreadable jobs field when it is %s', (_name, body) => {
    expect(jobsProblemOf(body)).toEqual({ kind: 'unreadable' });
  });
});

describe('parseWatchdogState', () => {
  it('keeps valid targets and drops anything else', () => {
    expect(
      parseWatchdogState({
        api: { failures: 2, alerted: false },
        frontend: { failures: 'two', alerted: false },
        jobs: null,
        other: { failures: 1, alerted: false },
      }),
    ).toEqual({ api: { failures: 2, alerted: false } });
  });

  it('keeps the restart log and drops anything in it that is not a time', () => {
    expect(
      parseWatchdogState({
        restarts: {
          failures: 0,
          alerted: false,
          lastBootId: 'b',
          changes: ['2026-11-22T09:00:00.000Z', 7, null],
          lastProbeAt: '2026-11-22T09:55:00.000Z',
          extra: true,
        },
      }),
    ).toEqual({
      restarts: {
        failures: 0,
        alerted: false,
        lastBootId: 'b',
        changes: ['2026-11-22T09:00:00.000Z'],
        lastProbeAt: '2026-11-22T09:55:00.000Z',
      },
    });
  });

  it.each([null, [], 'text', 42])('treats %j as an empty state', (raw) => {
    expect(parseWatchdogState(raw)).toEqual({});
  });
});

describe('readWatchdogConfig', () => {
  it('reads the ports and the state file, with the heartbeat and ops-finished next to it', () => {
    expect(
      readWatchdogConfig({
        WATCHDOG_API_PORT: '3000',
        WATCHDOG_FRONTEND_PORT: ' 4000 ',
        WATCHDOG_STATE_FILE: '/home/x/state.json',
      }),
    ).toEqual({
      apiPort: 3000,
      frontendPort: 4000,
      stateFile: '/home/x/state.json',
      heartbeatFile: join('/home/x', 'heartbeat'),
      opsFinishedFile: join('/home/x', 'ops-finished'),
    });
  });

  it('takes the heartbeat path from WATCHDOG_HEARTBEAT_FILE', () => {
    expect(
      readWatchdogConfig({
        WATCHDOG_API_PORT: '3000',
        WATCHDOG_FRONTEND_PORT: '4000',
        WATCHDOG_STATE_FILE: '/home/x/state.json',
        WATCHDOG_HEARTBEAT_FILE: ' /home/y/beat ',
      }).heartbeatFile,
    ).toBe('/home/y/beat');
  });

  it.each([
    [
      { WATCHDOG_FRONTEND_PORT: '4000', WATCHDOG_STATE_FILE: 's' },
      /WATCHDOG_API_PORT/,
    ],
    [
      {
        WATCHDOG_API_PORT: 'x',
        WATCHDOG_FRONTEND_PORT: '4000',
        WATCHDOG_STATE_FILE: 's',
      },
      /WATCHDOG_API_PORT/,
    ],
    [
      {
        WATCHDOG_API_PORT: '3000',
        WATCHDOG_FRONTEND_PORT: '0',
        WATCHDOG_STATE_FILE: 's',
      },
      /WATCHDOG_FRONTEND_PORT/,
    ],
    [
      {
        WATCHDOG_API_PORT: '3000',
        WATCHDOG_FRONTEND_PORT: '4000',
        WATCHDOG_STATE_FILE: ' ',
      },
      /WATCHDOG_STATE_FILE/,
    ],
  ])('refuses a bad setting', (raw, message) => {
    expect(() => readWatchdogConfig(raw)).toThrow(message);
  });
});
