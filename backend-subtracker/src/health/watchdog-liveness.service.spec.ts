import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import type { AppMode, EnvConfig } from '../config/env.js';
import {
  WATCHDOG_HEARTBEAT_MAX_AGE_MIN,
  WatchdogLivenessService,
} from './watchdog-liveness.service.js';

const NOW = new Date('2026-11-22T10:00:00.000Z');

function serviceFor(
  file: string | undefined,
  mode: AppMode = 'DEV',
): WatchdogLivenessService {
  return new WatchdogLivenessService(
    new ConfigService({
      MODE: mode,
      WATCHDOG_HEARTBEAT_FILE: file,
    }) as ConfigService<EnvConfig, true>,
  );
}

describe('WatchdogLivenessService', () => {
  let dir: string;
  let heartbeat: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'watchdog-liveness-'));
    heartbeat = join(dir, 'heartbeat');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function touchMinutesAgo(minutes: number): Promise<void> {
    await writeFile(heartbeat, 'x', 'utf8');
    const time = new Date(NOW.getTime() - minutes * 60 * 1000);
    await utimes(heartbeat, time, time);
  }

  it('checks nothing without WATCHDOG_HEARTBEAT_FILE in DEV', async () => {
    await expect(serviceFor(undefined).check(NOW)).resolves.toEqual({
      counters: { checked: 0 },
    });
  });

  // One forgotten line in shared/.env must not switch the check off unseen.
  it('fails with not_configured without WATCHDOG_HEARTBEAT_FILE in PROD', async () => {
    await expect(serviceFor(undefined, 'PROD').check(NOW)).resolves.toEqual({
      counters: { checked: 0 },
      failed: 'heartbeat: not_configured',
    });
  });

  it('checks the heartbeat in PROD as in DEV', async () => {
    await touchMinutesAgo(4);

    await expect(serviceFor(heartbeat, 'PROD').check(NOW)).resolves.toEqual({
      counters: { checked: 1, ageMinutes: 4 },
    });
  });

  it('succeeds with a fresh heartbeat and reports its age', async () => {
    await touchMinutesAgo(4);

    await expect(serviceFor(heartbeat).check(NOW)).resolves.toEqual({
      counters: { checked: 1, ageMinutes: 4 },
    });
  });

  it(`succeeds at exactly ${WATCHDOG_HEARTBEAT_MAX_AGE_MIN} minutes and fails after`, async () => {
    await touchMinutesAgo(WATCHDOG_HEARTBEAT_MAX_AGE_MIN);
    expect((await serviceFor(heartbeat).check(NOW)).failed).toBeUndefined();

    await touchMinutesAgo(WATCHDOG_HEARTBEAT_MAX_AGE_MIN + 1);
    await expect(serviceFor(heartbeat).check(NOW)).resolves.toEqual({
      counters: { checked: 1, ageMinutes: WATCHDOG_HEARTBEAT_MAX_AGE_MIN + 1 },
      failed: 'heartbeat: stale',
    });
  });

  it('fails with "missing" when the watchdog never wrote it', async () => {
    await expect(serviceFor(heartbeat).check(NOW)).resolves.toEqual({
      counters: { checked: 1 },
      failed: 'heartbeat: missing',
    });
  });

  it('fails with the code of another error, never the path', async () => {
    // A path through a file: ENOTDIR on Linux, ENOENT-like codes elsewhere; always a code.
    await writeFile(join(dir, 'file'), 'x', 'utf8');

    const report = await serviceFor(join(dir, 'file', 'heartbeat')).check(NOW);

    expect(report.failed).toMatch(/^heartbeat: (missing|E[A-Z]+)$/);
    expect(report.failed).not.toContain(dir);
  });

  it('counts a heartbeat from the future as fresh', async () => {
    await touchMinutesAgo(-10);

    await expect(serviceFor(heartbeat).check(NOW)).resolves.toEqual({
      counters: { checked: 1, ageMinutes: 0 },
    });
  });
});
