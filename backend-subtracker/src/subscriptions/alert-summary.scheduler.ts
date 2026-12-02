import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { JobRunService } from '../jobs/job-run.service.js';
import type { JobTrigger } from '../jobs/job-run.types.js';
import { APP_TIME_ZONE, calendarDayIn } from '../shared/date/calendar-day.js';
import { alertSummaryReport } from './alert-summary.js';
import { AlertSummaryService } from './services/alert-summary.service.js';

// Every day at 09:00 in Warsaw, an hour that exists on both DST change days. The mail goes out
// once a month (the marker), so a daily run only catches up a missed 1st and keeps /health from
// calling the job stale.
export const ALERT_SUMMARY_CRON = '0 9 * * *';

// Runs the monthly alert summary job once at startup (catching up the deploy window or a restart)
// and every day at 09:00 in Warsaw. The logic lives in the service; this only picks "today" and
// hands the run to JobRunService, which records it, logs the summary and alerts the operator when
// the run fails or some accounts got no summary (partial; failed when nobody got one,
// alertSummaryReport).
@Injectable()
export class AlertSummaryScheduler
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(AlertSummaryScheduler.name);
  private running = false;
  private currentRun: Promise<void> = Promise.resolve();

  constructor(
    private readonly summaries: AlertSummaryService,
    private readonly jobRuns: JobRunService,
  ) {}

  // Not awaited: sending mail (many users, a hanging SMTP server) must not delay the startup and
  // the deploy health-check. run() never rejects.
  onApplicationBootstrap(): void {
    void this.run('startup');
  }

  // Lets a run in progress finish before app.close() closes the database connection (e2e tests).
  // In production main.ts does not enable shutdown hooks, so a stopped process ends the run as is.
  async beforeApplicationShutdown(): Promise<void> {
    await this.idle();
  }

  @Cron(ALERT_SUMMARY_CRON, { timeZone: APP_TIME_ZONE })
  async daily(): Promise<void> {
    await this.run('cron');
  }

  // Resolves when the run in progress (if any) has ended, e.g. the startup run in an e2e test.
  idle(): Promise<void> {
    return this.currentRun;
  }

  // Never rejects: track() and recordSkipped() catch everything.
  private run(trigger: JobTrigger): Promise<void> {
    if (this.running) {
      // error, so the line goes to err.log (J13).
      this.logger.error(
        'Skipped: the previous alert summary run is still going',
      );
      const running = this.currentRun;
      return this.jobRuns
        .recordSkipped('alert-summary', trigger)
        .then(() => running);
    }
    this.running = true;
    this.currentRun = this.jobRuns
      .track('alert-summary', trigger, async () => {
        const today = calendarDayIn(APP_TIME_ZONE, new Date());
        return alertSummaryReport(await this.summaries.sendDue(today));
      })
      .finally(() => {
        this.running = false;
      });
    return this.currentRun;
  }
}
