import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { JobRunService } from '../jobs/job-run.service.js';
import type { JobTrigger } from '../jobs/job-run.types.js';
import { APP_TIME_ZONE } from '../shared/date/calendar-day.js';
import { WatchdogLivenessService } from './watchdog-liveness.service.js';

// Checks the watchdog's heartbeat once at startup and every 6 hours (at minute 20, away from the
// other jobs). A dead watchdog mails the operator at most 4 times a day through JobRunService.
@Injectable()
export class WatchdogLivenessScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(WatchdogLivenessScheduler.name);
  private running = false;

  constructor(
    private readonly liveness: WatchdogLivenessService,
    private readonly jobRuns: JobRunService,
  ) {}

  // Awaited: the check is one stat() call. Its alert goes in the background (JobRunService), so it
  // cannot delay the deploy health-check.
  async onApplicationBootstrap(): Promise<void> {
    await this.run('startup');
  }

  @Cron('20 */6 * * *', { timeZone: APP_TIME_ZONE })
  async periodic(): Promise<void> {
    await this.run('cron');
  }

  // Never rejects: track() and recordSkipped() catch everything.
  private async run(trigger: JobTrigger): Promise<void> {
    if (this.running) {
      // error, so the line goes to err.log (J13).
      this.logger.error('Skipped: the previous watchdog check is still going');
      await this.jobRuns.recordSkipped('watchdog-liveness', trigger);
      return;
    }
    this.running = true;
    try {
      await this.jobRuns.track('watchdog-liveness', trigger, () =>
        this.liveness.check(new Date()),
      );
    } finally {
      this.running = false;
    }
  }
}
