import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { MailService } from '../mail/services/mail.service.js';
import { failureCodeOf } from '../shared/database/failure-code.js';
import { APP_TIME_ZONE, calendarDayIn } from '../shared/date/calendar-day.js';
import { highlight, safeStack } from '../shared/logging/log-format.js';
import { JobRun } from './entities/job-run.entity.js';
import { jobRunAlert } from './job-run-alert.js';
import {
  JOB_FAILURE_MAX_LENGTH,
  JOB_NAMES,
  JOB_RUN_RETENTION_DAYS,
  JobStepError,
  type JobName,
  type JobOutcome,
  type JobRunReport,
  type JobTrigger,
  type LatestJobRun,
} from './job-run.types.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// The outcomes of a run that actually ran (latestFinished leaves out `skipped`).
const RAN_OUTCOMES: JobOutcome[] = ['success', 'partial', 'failed'];

// A row of the latestFinished queries: one run per job.
interface RanRunRow {
  job: string;
  finishedAt: Date | null;
  outcome: JobOutcome | null;
  alertSent: boolean | null;
}

// One run per job that ran ($1: the job names, $2: RAN_OUTCOMES), picked by DISTINCT ON over the
// (job, started_at) order of IDX_job_run_job_started_at. `ORDER BY job` only groups the rows for
// DISTINCT ON (equality, the result order is not used), so it needs no POLISH_COLLATION.
function ranRunPerJobSql(cronOnly: boolean, order: 'ASC' | 'DESC'): string {
  return [
    'SELECT DISTINCT ON (job) job, finished_at AS "finishedAt", outcome, alert_sent AS "alertSent"',
    'FROM job_run',
    `WHERE job = ANY($1) AND outcome = ANY($2)${cronOnly ? " AND trigger = 'cron'" : ''}`,
    `ORDER BY job, started_at ${order}`,
  ].join(' ');
}
const LATEST_RAN_RUN_SQL = ranRunPerJobSql(false, 'DESC');
const LATEST_RAN_CRON_RUN_SQL = ranRunPerJobSql(true, 'DESC');
const EARLIEST_RAN_RUN_SQL = ranRunPerJobSql(false, 'ASC');

// The cause of a failed run for job_run.failure, the log and the alert: the step and the code of
// the error, never its message (it can quote the parameters of a failed query).
function failureOf(error: unknown): string {
  const failure =
    error instanceof JobStepError
      ? `${error.step}: ${failureCodeOf(error.cause)}`
      : `unknown: ${failureCodeOf(error)}`;
  return failure.slice(0, JOB_FAILURE_MAX_LENGTH);
}

// The stack for the log: of the original error when a step failed.
function stackOf(error: unknown): string | undefined {
  const original = error instanceof JobStepError ? error.cause : error;
  return original instanceof Error && original.stack !== undefined
    ? safeStack(original.stack)
    : undefined;
}

function countersText(counters: Record<string, number> | null): string {
  if (counters === null) {
    return '';
  }
  return Object.entries(counters)
    .map(([name, value]) => `, ${name}=${value}`)
    .join('');
}

// Turns a run of a scheduled job into a job_run row, one summary line in the log and, when it
// failed or only partly succeeded, a mail to the operator. Neither method rejects: a failed write
// of the register is only logged and never stops or fails the job itself.
@Injectable()
export class JobRunService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(JobRunService.name);
  // Alerts of startup runs, sent without holding up the startup.
  private readonly pendingAlerts = new Set<Promise<boolean>>();

  constructor(
    @InjectRepository(JobRun) private readonly runs: Repository<JobRun>,
    private readonly mail: MailService,
  ) {}

  async track(
    job: JobName,
    trigger: JobTrigger,
    run: () => Promise<JobRunReport>,
  ): Promise<void> {
    const startedAt = new Date();
    const id = await this.recordStart(job, trigger, startedAt);

    let outcome: Exclude<JobOutcome, 'skipped'>;
    let counters: Record<string, number> | null = null;
    let lost = false;
    let failure: string | null = null;
    let stack: string | undefined;
    try {
      const report = await run();
      counters = report.counters;
      // Also for a failed run: the alert then says that part of the work will not be retried.
      lost = report.lost === true;
      if (report.failed !== undefined) {
        // The job ran to its end but did none of its work: failed, with its counters.
        outcome = 'failed';
        failure = report.failed.slice(0, JOB_FAILURE_MAX_LENGTH);
      } else {
        outcome = report.partial === true ? 'partial' : 'success';
      }
    } catch (error) {
      // The step and the code only in the register and the mail: the message can quote the
      // parameters of a failed query. The log also gets the stack.
      outcome = 'failed';
      failure = failureOf(error);
      stack = stackOf(error);
    }
    const finishedAt = new Date();

    // A run that needs an alert starts as not alerted; the alert's acceptance flips it to true.
    const finishedId = await this.recordFinish(id, {
      job,
      trigger,
      startedAt,
      finishedAt,
      outcome,
      counters,
      failure,
      alertSent: outcome === 'success' ? null : false,
    });

    // The day the run worked for (its start in APP_TIME_ZONE): what the jobs compare their dates
    // with, so a run started around midnight shows which day it handled.
    const day = calendarDayIn(APP_TIME_ZONE, startedAt);
    const summary =
      `Job ${job} (${trigger}) for ${day}: ${outcome} in ${finishedAt.getTime() - startedAt.getTime()} ms` +
      countersText(counters);
    // On a background in a terminal only (highlight): green for success, red otherwise.
    if (outcome === 'failed') {
      const line = highlight(`${summary} (${failure ?? ''})`, 'failure');
      // No stack for a run that reported its failure instead of throwing.
      if (stack === undefined) {
        this.logger.error(line);
      } else {
        this.logger.error(line, stack);
      }
    } else if (outcome === 'partial') {
      // error, not warn: a partial run goes to err.log next to the failures (J13).
      this.logger.error(highlight(summary, 'failure'));
    } else {
      this.logger.log(highlight(summary, 'success'));
    }

    if (outcome !== 'success') {
      // Neither notifyOperator nor recordAlertSent rejects. Only an accepted alert is recorded:
      // a lost one stays alert_sent = false, which /health reports as `unalerted`.
      const alert = this.mail
        .notifyOperator(
          jobRunAlert({
            job,
            trigger,
            outcome,
            day,
            counters,
            failure,
            lost,
          }),
        )
        .then(async (sent) => {
          if (sent) {
            await this.recordAlertSent(finishedId, job);
          }
          return sent;
        });
      if (trigger === 'startup') {
        // The startup runs are awaited before the app listens, and SMTP can take up to three
        // 30 s timeouts: longer than the deploy health-check, whose failure restores the database
        // from the dump. So the alert of a startup run goes in the background (alertsSent()).
        this.pendingAlerts.add(alert);
        void alert.finally(() => this.pendingAlerts.delete(alert));
      } else {
        await alert;
      }
    }
  }

  // Resolves when the alerts of startup runs still on the way have ended. Awaited before the
  // database connection closes (e2e app.close()); in production main.ts does not enable shutdown
  // hooks, so a stopped process loses an alert in flight, like any mail.
  async alertsSent(): Promise<void> {
    await Promise.all([...this.pendingAlerts]);
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.alertsSent();
  }

  // A run not started because the previous one was still going: a row that starts and ends now.
  async recordSkipped(job: JobName, trigger: JobTrigger): Promise<void> {
    const now = new Date();
    try {
      await this.runs.save(
        this.runs.create({
          job,
          trigger,
          startedAt: now,
          finishedAt: now,
          outcome: 'skipped',
          counters: null,
          failure: null,
          alertSent: null,
        }),
      );
    } catch (error) {
      this.logger.error(
        `Recording the skipped ${job} run failed (code: ${failureCodeOf(error)})`,
      );
    }
  }

  // The latest run of each job that ran (any outcome but `skipped`), with whether its alert was
  // accepted and when the latest cron run and the earliest run of the job ended; a job without a
  // run is absent. Three queries in all, whatever the number of jobs (/health is public).
  async latestFinished(): Promise<Map<JobName, LatestJobRun>> {
    const [latestRows, lastCronRows, firstRows] = await Promise.all([
      this.ranRunPerJob(LATEST_RAN_RUN_SQL),
      this.ranRunPerJob(LATEST_RAN_CRON_RUN_SQL),
      this.ranRunPerJob(EARLIEST_RAN_RUN_SQL),
    ]);
    const latest = new Map<JobName, LatestJobRun>();
    for (const job of JOB_NAMES) {
      const row = latestRows.get(job);
      if (row?.finishedAt == null || row.outcome === null) {
        continue;
      }
      latest.set(job, {
        finishedAt: row.finishedAt,
        outcome: row.outcome,
        alertSent: row.alertSent,
        lastCronFinishedAt: lastCronRows.get(job)?.finishedAt ?? null,
        firstFinishedAt: firstRows.get(job)?.finishedAt ?? null,
      });
    }
    return latest;
  }

  // One row per job (of JOB_NAMES) that has a run that ran, keyed by the job.
  private async ranRunPerJob(sql: string): Promise<Map<string, RanRunRow>> {
    const rows: RanRunRow[] = await this.runs.query(sql, [
      JOB_NAMES,
      RAN_OUTCOMES,
    ]);
    return new Map(rows.map((row) => [row.job, row]));
  }

  // Writes the started row and deletes the job's rows past the retention. Returns the row's id, or
  // undefined when it could not be written (recordFinish then writes the whole row).
  private async recordStart(
    job: JobName,
    trigger: JobTrigger,
    startedAt: Date,
  ): Promise<string | undefined> {
    let id: string | undefined;
    try {
      const row = await this.runs.save(
        this.runs.create({
          job,
          trigger,
          startedAt,
          finishedAt: null,
          outcome: null,
          counters: null,
          failure: null,
          alertSent: null,
        }),
      );
      id = row.id;
    } catch (error) {
      this.logger.error(
        `Recording the start of the ${job} run failed (code: ${failureCodeOf(error)})`,
      );
    }
    try {
      const limit = new Date(
        startedAt.getTime() - JOB_RUN_RETENTION_DAYS * DAY_MS,
      );
      // Per job, so the delete uses the (job, started_at) index.
      await this.runs.delete({ job, startedAt: LessThan(limit) });
    } catch (error) {
      this.logger.error(
        `Deleting old ${job} run rows failed (code: ${failureCodeOf(error)})`,
      );
    }
    return id;
  }

  // Completes the started row, or writes the whole row when the start could not be written.
  // Returns the row's id, or undefined when no row could be written.
  private async recordFinish(
    id: string | undefined,
    row: Omit<JobRun, 'id'>,
  ): Promise<string | undefined> {
    try {
      if (id === undefined) {
        return (await this.runs.save(this.runs.create(row))).id;
      }
      await this.runs.update(
        { id },
        {
          finishedAt: row.finishedAt,
          outcome: row.outcome,
          counters: row.counters,
          failure: row.failure,
          alertSent: row.alertSent,
        },
      );
      return id;
    } catch (error) {
      this.logger.error(
        `Recording the end of the ${row.job} run failed (code: ${failureCodeOf(error)})`,
      );
      // The started row (if any) is still there; an accepted alert may yet be recorded on it.
      return id;
    }
  }

  // Marks the run's alert as accepted by the mail server. Without a row there is nothing to mark.
  private async recordAlertSent(
    id: string | undefined,
    job: JobName,
  ): Promise<void> {
    if (id === undefined) {
      return;
    }
    try {
      await this.runs.update({ id }, { alertSent: true });
    } catch (error) {
      this.logger.error(
        `Recording the alert of the ${job} run failed (code: ${failureCodeOf(error)})`,
      );
    }
  }
}
