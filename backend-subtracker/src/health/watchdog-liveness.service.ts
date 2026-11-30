import { stat } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type EnvConfig, envFromConfig } from '../config/env.js';
import type { JobRunReport } from '../jobs/job-run.types.js';
import { failureCodeOf } from '../shared/database/failure-code.js';

// The watchdog runs every 5 minutes and touches its heartbeat after each run, also while a deploy
// holds the lock; a heartbeat older than this means the watchdog has stopped (no .env, a broken
// cli/watchdog.js, its crontab line gone).
export const WATCHDOG_HEARTBEAT_MAX_AGE_MIN = 60;

const MINUTE_MS = 60 * 1000;

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

// Checks that the watchdog is alive by the age of its heartbeat file (WATCHDOG_HEARTBEAT_FILE).
// Without that setting it checks nothing (DEV, e2e). A dead watchdog is reported as a failed run,
// so JobRunService mails the operator; the code only, never the path.
@Injectable()
export class WatchdogLivenessService {
  private readonly heartbeatFile: string | undefined;

  constructor(config: ConfigService<EnvConfig, true>) {
    this.heartbeatFile = envFromConfig(config).WATCHDOG_HEARTBEAT_FILE;
  }

  async check(now: Date): Promise<JobRunReport> {
    if (this.heartbeatFile === undefined) {
      return { counters: { checked: 0 } };
    }
    let modifiedAt: Date;
    try {
      modifiedAt = (await stat(this.heartbeatFile)).mtime;
    } catch (error) {
      return {
        counters: { checked: 1 },
        failed: isMissing(error)
          ? 'heartbeat: missing'
          : `heartbeat: ${failureCodeOf(error)}`,
      };
    }
    // A clock step back gives a negative age; it counts as fresh.
    const ageMinutes = Math.max(
      0,
      Math.floor((now.getTime() - modifiedAt.getTime()) / MINUTE_MS),
    );
    const counters = { checked: 1, ageMinutes };
    return ageMinutes > WATCHDOG_HEARTBEAT_MAX_AGE_MIN
      ? { counters, failed: 'heartbeat: stale' }
      : { counters };
  }
}
