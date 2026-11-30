import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { type EnvConfig, envFromConfig } from '../../config/env.js';
import { failureCodeOf } from '../../shared/database/failure-code.js';
import { doublingBackoff } from '../../shared/rate-limit/backoff.js';
import { User } from '../../users/entities/user.entity.js';
import {
  Mail,
  MAIL_ERROR_MESSAGE_MAX_LENGTH,
} from '../entities/mail.entity.js';
import { escapeHtml } from '../escape-html.js';
import { MAIL_TRANSPORT, type MailTransport } from '../mail.transport.js';
import {
  ACCOUNT_ACCESS_MAIL_TYPES,
  ANONYMIZED_RECIPIENT,
  type MailChannel,
  type MailContent,
  type MailOutcome,
  MailStatus,
  MailType,
  type UserMailType,
} from '../mail.types.js';
import { isRecipientTypo, smtpFailureDetails } from '../smtp-error.js';

// Quiet time for one mail type after an accepted failure alert.
export const OPERATOR_ALERT_INTERVAL_MS = 15 * 60 * 1000;
// Reserved while an alert or a summary is on the way (and kept after a summary that was not
// accepted), so failures arriving meanwhile only count as skipped.
export const OPERATOR_ALERT_RETRY_MS = 60 * 1000;
// Back-off after an operator mail that was not accepted: 15 min, then twice as long each time, at
// most 6 h (summaryRetryDelay). An alert and a summary each keep their own counter (alertFailures,
// summaryFailures), both back to 0 once an alert or a summary of the type is accepted. User traffic
// is a loop of its own (every failed sign-in mail tries an alert), so a fixed retry delay is not
// enough. Worst case per mail type during a day-long outage of both the user SMTP and the alert
// mailbox: ~8 alert attempts per day (15+30+60+120+240 min, then one per 6 h) instead of 1440, plus
// at most ~8 summary attempts when an alert accepted before the outage opened a summary chain;
// each attempt is a FAILED `mail` row and an SMTP login (MyDevil bans an IP after failed logins).
// Nothing reaches the operator meanwhile anyway, and the counts are kept. The first failure after
// a calm period (blockedUntil passed) still alerts at once.
export const SUMMARY_RETRY_FIRST_MS = 15 * 60 * 1000;
export const SUMMARY_RETRY_MAX_MS = 6 * 60 * 60 * 1000;

// The delay before the next attempt at an alert or a summary that has failed `failedAttempts`
// times in a row (≥ 1).
export function summaryRetryDelay(failedAttempts: number): number {
  return doublingBackoff(failedAttempts - 1, {
    firstMs: SUMMARY_RETRY_FIRST_MS,
    maxMs: SUMMARY_RETRY_MAX_MS,
  });
}

// The error_message of the FAILED row of a mail whose recipient could not be checked.
export const ACCOUNT_LOOKUP_FAILED_MESSAGE = 'account lookup failed';

interface OperatorAlertState {
  // Until then a failure of this type sends no alert and only counts as skipped.
  blockedUntil: number;
  // Failures not reported yet; the next alert names them.
  skipped: number;
  // An alert of this type is being sent. The reservation alone is not enough: a send can outlast
  // it (three nodemailer timeouts of 30 s each), and a second alert would then go out in parallel.
  inFlight: boolean;
  // Set after an accepted alert, for blockedUntil: then the failures skipped in the window go out
  // in a summary, instead of waiting for the next failure. After a summary that was not accepted,
  // set again for summaryRetryDelay(summaryFailures).
  summaryTimer?: NodeJS.Timeout;
  // Summaries not accepted in a row; back to 0 once any alert or summary of the type is accepted.
  summaryFailures: number;
  // Alerts not accepted in a row, for blockedUntil = now + summaryRetryDelay(alertFailures); back
  // to 0 once any alert or summary of the type is accepted.
  alertFailures: number;
}

type AccountLookup =
  | { kind: 'present'; isActive: boolean }
  | { kind: 'missing' }
  | { kind: 'lookup_failed'; error: unknown };

// The text of a FAILED row. An SMTP message can quote the address, so it goes together with the
// address of a deleted account; a fixed text of ours stays.
interface AuditFailure {
  message: string;
  mayQuoteAddress: boolean;
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Neither public method rejects: callers fire mail after their response or transaction, and a
// mail problem must not change their outcome. Failures end up in the audit row and in the logs.
// sendToUser resolves to a MailOutcome; only 'sent' means the transport accepted the mail ('sent'
// even when the audit row could not be saved), so a caller that keeps a "sent" marker can release
// it after anything else. It mails only addresses that still have an account: a deleted account
// gets nothing, and one deleted while its mail was on the way leaves an audit row without its
// address. Each outcome leaves one log line with the type and the reason, never the address.
@Injectable()
export class MailService
  implements BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger(MailService.name);
  private readonly operatorMail: string | undefined;
  private readonly operatorAlerts = new Map<MailType, OperatorAlertState>();
  // The failure alerts and summaries on the way (alertsSent()).
  private readonly pendingAlerts = new Set<Promise<unknown>>();

  constructor(
    @InjectRepository(Mail) private readonly mails: Repository<Mail>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    config: ConfigService<EnvConfig, true>,
  ) {
    this.operatorMail = envFromConfig(config).NOTIFICATION_ADMINISTRATOR_MAIL;
  }

  async sendToUser(
    type: UserMailType,
    to: string,
    content: MailContent,
  ): Promise<MailOutcome> {
    const account = await this.lookUpAccount(to);
    if (account.kind === 'lookup_failed') {
      // A database problem, not a missing account: a FAILED row (if the database takes it) and
      // an alert, like a failed send.
      this.logger.error(
        `Checking the recipient of ${type} mail failed (code: ${failureCodeOf(account.error)})`,
      );
      const rowId = await this.saveAudit('user', type, to, MailStatus.FAILED, {
        message: ACCOUNT_LOOKUP_FAILED_MESSAGE,
        mayQuoteAddress: false,
      });
      await this.alertOperatorAboutFailure(type, rowId);
      return 'lookup_failed';
    }
    // Nothing to audit or alert about in the two skips, and no address in the log, as everywhere
    // here.
    if (account.kind === 'missing') {
      this.logger.warn(`Skipped ${type} mail: no account with this address`);
      return 'no_account';
    }
    // A blocked account gets only the mail about the access to it; the rest waits until it is
    // unblocked (the jobs catch up) or is lost, like a sign-in link it could not use anyway.
    if (!account.isActive && !ACCOUNT_ACCESS_MAIL_TYPES.includes(type)) {
      this.logger.log(`Skipped ${type} mail: the account is blocked`);
      return 'blocked';
    }
    const { outcome, rowId } = await this.deliver('user', type, to, content);
    if (outcome === 'send_failed') {
      await this.alertOperatorAboutFailure(type, rowId);
    }
    return outcome;
  }

  // Resolves to whether the transport accepted the mail; false without an operator address.
  async notifyOperator(content: MailContent): Promise<boolean> {
    if (this.operatorMail === undefined) {
      this.logger.warn(
        `NOTIFICATION_ADMINISTRATOR_MAIL is not set, operator notification only logged: ${content.subject}`,
      );
      return false;
    }
    // A failed alert is only logged and audited by deliver(), so it cannot trigger another alert.
    const { outcome } = await this.deliver(
      'operator',
      MailType.OPERATOR_ALERT,
      this.operatorMail,
      content,
    );
    return outcome === 'sent';
  }

  // Resolves when the failure alerts and summaries on the way have ended (e2e start()/close(),
  // shutdown).
  async alertsSent(): Promise<void> {
    await Promise.all(this.pendingAlerts);
  }

  // An alert writes its audit row: it has to end before the database connection closes.
  async beforeApplicationShutdown(): Promise<void> {
    await this.alertsSent();
  }

  onApplicationShutdown(): void {
    for (const state of this.operatorAlerts.values()) {
      clearTimeout(state.summaryTimer);
      state.summaryTimer = undefined;
    }
  }

  // send_failed needs an alert (sendToUser's job); recipient_typo, a refused address, does not.
  private async deliver(
    channel: MailChannel,
    type: MailType,
    to: string,
    content: MailContent,
  ): Promise<{
    outcome: 'sent' | 'send_failed' | 'recipient_typo';
    rowId: string | null;
  }> {
    try {
      await this.transport.send({ channel, to, ...content });
    } catch (error) {
      const rowId = await this.saveAudit(channel, type, to, MailStatus.FAILED, {
        message: errorMessageOf(error).slice(0, MAIL_ERROR_MESSAGE_MAX_LENGTH),
        mayQuoteAddress: true,
      });
      const recipientTypo = isRecipientTypo(error);
      this.logFailure(type, error, rowId, recipientTypo);
      return {
        outcome: recipientTypo ? 'recipient_typo' : 'send_failed',
        rowId,
      };
    }
    const rowId = await this.saveAudit(
      channel,
      type,
      to,
      MailStatus.SENT,
      null,
    );
    return { outcome: 'sent', rowId };
  }

  // Logs nothing itself: sendToUser logs a failed lookup, and saveAudit only anonymizes after one.
  private async lookUpAccount(address: string): Promise<AccountLookup> {
    try {
      const user = await this.users.findOne({
        select: { id: true, isActive: true },
        where: { email: address },
      });
      return user === null
        ? { kind: 'missing' }
        : { kind: 'present', isActive: user.isActive };
    } catch (error) {
      return { kind: 'lookup_failed', error };
    }
  }

  // SMTP messages can quote the address, so the full text stays in the audit row, next to it; the
  // log gets the enhanced status only.
  private logFailure(
    type: MailType,
    error: unknown,
    rowId: string | null,
    recipientTypo: boolean,
  ): void {
    const details = `${smtpFailureDetails(error)}, audit row: ${rowId ?? 'none'}`;
    if (recipientTypo) {
      this.logger.warn(`Recipient of ${type} mail rejected (${details})`);
    } else {
      this.logger.error(`Sending ${type} mail failed (${details})`);
    }
  }

  // A user's account is checked again here: if it was deleted while the mail was on the way, its
  // mail rows have already been anonymized, so this row must not bring the address back, nor an
  // SMTP message quoting it. A check that fails counts as a deleted account. It is logged, except
  // after a failed lookup in sendToUser, which has logged it already (one failed lookup, one error
  // line).
  private async saveAudit(
    channel: MailChannel,
    type: MailType,
    to: string,
    status: MailStatus,
    failure: AuditFailure | null,
  ): Promise<string | null> {
    let accountGone = false;
    if (channel === 'user') {
      const account = await this.lookUpAccount(to);
      accountGone = account.kind !== 'present';
      if (
        account.kind === 'lookup_failed' &&
        failure?.message !== ACCOUNT_LOOKUP_FAILED_MESSAGE
      ) {
        this.logger.error(
          `Checking the recipient of the ${type} mail audit row failed (code: ${failureCodeOf(account.error)}); the row is anonymized`,
        );
      }
    }
    const errorMessage =
      failure === null || (accountGone && failure.mayQuoteAddress)
        ? null
        : failure.message;
    try {
      const row = await this.mails.save(
        this.mails.create({
          type,
          recipient: accountGone ? ANONYMIZED_RECIPIENT : to,
          status,
          errorMessage,
          sentAt: status === MailStatus.SENT ? new Date() : null,
        }),
      );
      return row.id;
    } catch (error) {
      this.logger.error(
        `Saving the ${type} mail audit row failed (code: ${failureCodeOf(error)})`,
      );
      return null;
    }
  }

  // The alert names the audit row only: never the mail body, which can hold a sign-in link.
  // Each mail type has its own window. While an alert is on the way, the type is reserved for the
  // retry delay, so failures arriving meanwhile (parallel sign-in requests) count as skipped
  // instead of sending a second alert. An accepted alert extends the window to the full interval
  // from its acceptance and takes the number it reported off the counter; after a failed one the
  // type is blocked for summaryRetryDelay(alertFailures) (15 min, doubling, at most 6 h) and the
  // counter keeps that number plus this failure.
  // When the window of an accepted alert ends, the failures it skipped go out in a summary.
  private async alertOperatorAboutFailure(
    type: MailType,
    rowId: string | null,
  ): Promise<void> {
    const state = this.alertStateOf(type);
    if (state.inFlight || Date.now() < state.blockedUntil) {
      state.skipped += 1;
      return;
    }
    const id = rowId ?? 'brak (nie zapisano wiersza audytu)';
    await this.track(
      this.sendOperatorAlert(type, state, 'alert', (reported) => {
        const skippedLine = `pominięte od poprzedniego alarmu: ${reported}`;
        return {
          subject: 'SubTracker: nieudana wysyłka maila',
          text: `Nie udało się wysłać maila.\nid: ${id}\ntyp: ${type}\n${skippedLine}`,
          html: `<p>Nie udało się wysłać maila.</p><p>id: ${escapeHtml(id)}<br>typ: ${escapeHtml(type)}<br>${escapeHtml(skippedLine)}</p>`,
        };
      }),
    );
  }

  // At the end of the window of an accepted alert: the failures skipped in it, unless none were or
  // an alert of the type is on the way. The same path as an alert: reservation, inFlight and, once
  // accepted, a new window. One that is not accepted is retried after summaryRetryDelay() with
  // the count kept: nothing else would report it unless another mail of the type fails. While an
  // alert is on the way, the summary is tried again after the same delay: that alert may fail and
  // then schedules nothing (an accepted one replaces this timer with its own).
  private sendFailureSummary(type: MailType): void {
    const state = this.alertStateOf(type);
    state.summaryTimer = undefined;
    if (state.inFlight) {
      this.scheduleSummary(
        type,
        state,
        state.summaryFailures === 0
          ? OPERATOR_ALERT_INTERVAL_MS
          : summaryRetryDelay(state.summaryFailures),
      );
      return;
    }
    if (state.skipped === 0) {
      return;
    }
    void this.track(
      this.sendOperatorAlert(type, state, 'summary', (reported) => {
        const sentence =
          'Po poprzednim alarmie kolejne maile nie zostały wysłane.';
        const lines = [
          `typ: ${type}`,
          `porażki od poprzedniego alarmu: ${reported}`,
          'Szczegóły w wierszach mail i err.log.',
        ];
        return {
          subject: 'SubTracker: nieudane wysyłki maili (podsumowanie)',
          text: [sentence, ...lines].join('\n'),
          html: `<p>${escapeHtml(sentence)}</p><p>${lines.map(escapeHtml).join('<br>')}</p>`,
        };
      }),
    );
  }

  // Kept until it ends, for alertsSent().
  private track(alert: Promise<void>): Promise<void> {
    this.pendingAlerts.add(alert);
    void alert.finally(() => this.pendingAlerts.delete(alert));
    return alert;
  }

  private alertStateOf(type: MailType): OperatorAlertState {
    let state = this.operatorAlerts.get(type);
    if (state === undefined) {
      state = {
        blockedUntil: 0,
        skipped: 0,
        inFlight: false,
        summaryFailures: 0,
        alertFailures: 0,
      };
      this.operatorAlerts.set(type, state);
    }
    return state;
  }

  // An 'alert' that is not accepted adds the failure that triggered it to the counter and blocks
  // the type for summaryRetryDelay(alertFailures); a 'summary' adds nothing and is sent again after
  // summaryRetryDelay(summaryFailures) (both growing, at most 6 h). A failed summary never shortens
  // the block left by failed alerts.
  private async sendOperatorAlert(
    type: MailType,
    state: OperatorAlertState,
    kind: 'alert' | 'summary',
    contentFor: (reported: number) => MailContent,
  ): Promise<void> {
    const blockedBefore = state.blockedUntil;
    state.blockedUntil = Date.now() + OPERATOR_ALERT_RETRY_MS;
    state.inFlight = true;
    const reported = state.skipped;

    let sent: boolean;
    try {
      sent = await this.notifyOperator(contentFor(reported));
    } finally {
      state.inFlight = false;
    }
    if (sent) {
      state.blockedUntil = Date.now() + OPERATOR_ALERT_INTERVAL_MS;
      state.skipped -= reported;
      state.summaryFailures = 0;
      state.alertFailures = 0;
      this.scheduleSummary(type, state, OPERATOR_ALERT_INTERVAL_MS);
    } else if (kind === 'alert') {
      state.skipped += 1;
      state.alertFailures += 1;
      state.blockedUntil = Date.now() + summaryRetryDelay(state.alertFailures);
    } else {
      state.summaryFailures += 1;
      state.blockedUntil = Math.max(
        blockedBefore,
        Date.now() + OPERATOR_ALERT_RETRY_MS,
      );
      this.scheduleSummary(
        type,
        state,
        summaryRetryDelay(state.summaryFailures),
      );
    }
  }

  // Replaces the summary timer of the type.
  private scheduleSummary(
    type: MailType,
    state: OperatorAlertState,
    delayMs: number,
  ): void {
    clearTimeout(state.summaryTimer);
    state.summaryTimer = setTimeout(
      () => this.sendFailureSummary(type),
      delayMs,
    );
    state.summaryTimer.unref();
  }
}
