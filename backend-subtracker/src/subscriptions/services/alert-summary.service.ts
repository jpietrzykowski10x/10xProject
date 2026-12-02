import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, type WhereExpressionBuilder } from 'typeorm';
import { type EnvConfig, envFromConfig } from '../../config/env.js';
import { inStep, JobStepError } from '../../jobs/job-run.types.js';
import { type MailOutcome, MailType } from '../../mail/mail.types.js';
import { MailService } from '../../mail/services/mail.service.js';
import { failureCodeOf } from '../../shared/database/failure-code.js';
import { APP_TIME_ZONE } from '../../shared/date/calendar-day.js';
import { User } from '../../users/entities/user.entity.js';
import {
  activeAlerts,
  ALERT_SUMMARY_RETRY_DAYS,
  alertSummaryMail,
  type AlertSummaryRunResult,
  retriesFailedSummary,
  summaryMonth,
} from '../alert-summary.js';
import { SubscriptionsService } from './subscriptions.service.js';

// How one account ended up in a run (null: another run got to it first).
type UserSummary =
  'mailed' | 'without_alerts' | 'opted_out' | 'skipped' | 'failed' | 'lost';

interface DueUser {
  userId: string;
}

// A row of the claim's RETURNING; the address and the switch as they are at the claim.
interface ClaimedRow {
  id: string;
  email: string;
  alert_summary_emails: boolean;
}

// The rule of an account due for the month (alert-summary.ts), shared by the read of the queue and
// the claim, so both see the same rows: an active account created before midnight of the month's
// 1st in APP_TIME_ZONE and not yet handled for that month. Columns are qualified by the table
// name, which works both in the aliased SELECT and in the UPDATE.
function whereDue<T extends WhereExpressionBuilder>(
  query: T,
  month: string,
): T {
  query
    .andWhere('"user"."is_active" = true')
    .andWhere(
      '"user"."created_at" < (CAST(:month AS timestamp) AT TIME ZONE :timeZone)',
      { month, timeZone: APP_TIME_ZONE },
    )
    .andWhere(
      '"user"."alert_summary_sent_for" IS DISTINCT FROM CAST(:month AS date)',
      { month },
    );
  return query;
}

// The monthly summary of active alerts (S-21, FR-015) over every account. Per account due for the
// month: claim it (marker set to the month), then nothing when the mail is turned off or there is
// no active alert (the account stays handled for the month), else one mail. When the mail did not
// go out, the claim is released through the 7th day of the month (ALERT_SUMMARY_RETRY_DAYS), so the
// next run tries again; from the 8th it stays and the summary is lost for the month, which bounds
// the operator alerts of a lasting failure to one week. An account blocked after the claim is
// released, so it gets the summary once unblocked; an address the server refused as nonexistent,
// and an account deleted after the claim, keep the claim. A claim is a conditional UPDATE, so two overlapping runs never mail
// an account twice for a month; a crash between the claim and the send loses only that account's
// summary for the month.
@Injectable()
export class AlertSummaryService {
  private readonly logger = new Logger(AlertSummaryService.name);
  private readonly frontendUrl: string;

  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly subscriptions: SubscriptionsService,
    private readonly mail: MailService,
    config: ConfigService<EnvConfig, true>,
  ) {
    this.frontendUrl = envFromConfig(config).FRONTEND_URL;
  }

  // today: the calendar day (YYYY-MM-DD in APP_TIME_ZONE) the run counts as today; the run handles
  // the month it falls in.
  async sendDue(today: string): Promise<AlertSummaryRunResult> {
    const month = summaryMonth(today);
    const users = await whereDue(
      this.users.createQueryBuilder('user').select('user.id', 'userId'),
      month,
    ).getRawMany<DueUser>();

    const result: AlertSummaryRunResult = {
      usersQueued: users.length,
      usersMailed: 0,
      usersWithoutAlerts: 0,
      usersOptedOut: 0,
      usersSkipped: 0,
      usersFailed: 0,
      usersLost: 0,
    };
    for (const user of users) {
      try {
        switch (await this.summarize(user.userId, today, month)) {
          case null:
            break;
          case 'mailed':
            result.usersMailed += 1;
            break;
          case 'without_alerts':
            result.usersWithoutAlerts += 1;
            break;
          case 'opted_out':
            result.usersOptedOut += 1;
            break;
          case 'skipped':
            result.usersSkipped += 1;
            break;
          case 'failed':
            result.usersFailed += 1;
            break;
          case 'lost':
            result.usersLost += 1;
            break;
        }
      } catch (error) {
        // Only errors before anything was claimed reach this: nothing is reserved, so the next run
        // tries again.
        this.logStepFailure(user.userId, error);
        result.usersFailed += 1;
      }
    }
    return result;
  }

  private async summarize(
    userId: string,
    today: string,
    month: string,
  ): Promise<UserSummary | null> {
    const claim = await inStep('reserve', () =>
      whereDue(
        this.users
          .createQueryBuilder()
          .update(User)
          .set({ alertSummarySentFor: month })
          .where('"user"."id" = :userId', { userId }),
        month,
      )
        .returning('id, email, alert_summary_emails')
        .execute(),
    );
    const [row] = claim.raw as ClaimedRow[];
    if (row === undefined) {
      return null;
    }
    if (!row.alert_summary_emails) {
      return 'opted_out';
    }

    let outcome: MailOutcome;
    try {
      const totals = await inStep('totals', () =>
        this.subscriptions.totals(userId),
      );
      const items = activeAlerts(totals);
      if (items.length === 0) {
        return 'without_alerts';
      }
      outcome = await inStep('send', () =>
        this.mail.sendToUser(
          MailType.ALERT_SUMMARY,
          row.email,
          alertSummaryMail({ items, frontendUrl: this.frontendUrl }),
        ),
      );
    } catch (error) {
      // The account is claimed, so it is handled like a failed mail.
      this.logStepFailure(userId, error);
      return this.afterFailure(userId, today, month);
    }
    switch (outcome) {
      case 'sent':
        return 'mailed';
      case 'recipient_typo':
        // The claim stays: the address does not exist, so the next run would only fail again.
        this.logger.warn(
          `Alert summary for user ${userId} skipped: the server refused the address as nonexistent; the month stays marked as handled`,
        );
        return 'skipped';
      case 'no_account':
        // Deleted after the claim: the claim goes with the account.
        return 'skipped';
      case 'blocked':
        // Blocked after the claim: released, so an unblocked account gets it later.
        return (await this.release(userId, month)) ? 'skipped' : 'lost';
      case 'send_failed':
      case 'lookup_failed':
        return this.afterFailure(userId, today, month);
    }
  }

  // A claimed account whose summary did not go out: released for a retry through the 7th day of the
  // month (failed), kept as handled from the 8th (lost), so a lasting failure stops alerting.
  private async afterFailure(
    userId: string,
    today: string,
    month: string,
  ): Promise<UserSummary> {
    if (!retriesFailedSummary(today)) {
      this.logger.error(
        `Alert summary for user ${userId} not retried after day ${ALERT_SUMMARY_RETRY_DAYS} of the month; the summary for ${month} is lost`,
      );
      return 'lost';
    }
    return (await this.release(userId, month)) ? 'failed' : 'lost';
  }

  // The user's id, the step and the code only: no address and no query parameters.
  private logStepFailure(userId: string, error: unknown): void {
    const step = error instanceof JobStepError ? error.step : 'unknown';
    const cause = error instanceof JobStepError ? error.cause : error;
    this.logger.error(
      `Alert summary for user ${userId} failed in step ${step} (code: ${failureCodeOf(cause)})`,
    );
  }

  // Releases the claim so the next run tries again; false (and an error line) when it could not be
  // released, so the account gets no summary for this month. Released only while the marker still
  // holds the claimed month.
  private async release(userId: string, month: string): Promise<boolean> {
    try {
      await this.users
        .createQueryBuilder()
        .update(User)
        .set({ alertSummarySentFor: null })
        .where('"user"."id" = :userId', { userId })
        .andWhere('"user"."alert_summary_sent_for" = CAST(:month AS date)', {
          month,
        })
        .execute();
      return true;
    } catch (error) {
      this.logger.error(
        `Releasing the alert summary of user ${userId} failed (code: ${failureCodeOf(error)}); the summary for ${month} is lost`,
      );
      return false;
    }
  }
}
