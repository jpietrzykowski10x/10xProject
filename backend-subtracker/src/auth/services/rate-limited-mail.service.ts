import { Injectable, Logger } from '@nestjs/common';
import { DataSource, In, MoreThan } from 'typeorm';
import { Mail } from '../../mail/entities/mail.entity.js';
import {
  type MailContent,
  type MailOutcome,
  MailStatus,
  MailType,
} from '../../mail/mail.types.js';
import { MailService } from '../../mail/services/mail.service.js';
import { failureCodeOf } from '../../shared/database/failure-code.js';

const LOG_NAMES = {
  [MailType.ACCOUNT_BLOCKED]: 'Blocked-account',
  [MailType.ACCOUNT_EXISTS]: 'Account-exists',
  [MailType.PASSWORD_LOCKED]: 'Password-locked',
} as const;

// A mail anyone can cause by typing an address.
export interface RateLimitedMail {
  type: keyof typeof LOG_NAMES;
  userId: string;
  address: string;
  content: MailContent;
  // The shortest time between two attempts, in milliseconds.
  interval: number;
}

@Injectable()
export class RateLimitedMailService {
  private readonly logger = new Logger(RateLimitedMailService.name);
  // `type account-id` of the mails being attempted right now.
  private readonly mailInFlight = new Set<string>();

  constructor(
    private readonly dataSource: DataSource,
    private readonly mail: MailService,
  ) {}

  // For a caller whose answer must not wait even for the look into the mail audit.
  sendOnceInBackground(mail: RateLimitedMail): void {
    this.fireAndForget(this.sendOnce(mail));
  }

  // At most one attempt per `interval`, for each type and account apart. The audit row appears only
  // when the attempt ends (seconds with a refused SMTP login, up to three 30 s timeouts with a
  // hanging server), so an attempt in progress is held in memory: a request arriving meanwhile sends
  // nothing. The key is taken before the database is read, so two requests in the same moment cannot
  // both pass. One API process (MyDevil) makes this enough.
  async sendOnce(mail: RateLimitedMail): Promise<void> {
    const key = `${mail.type} ${mail.userId}`;
    if (this.mailInFlight.has(key)) {
      this.logMailSkipped(mail, 'in_flight');
      return;
    }
    this.mailInFlight.add(key);
    let sending: Promise<MailOutcome> | undefined;
    try {
      if (!(await this.mailAttemptedRecently(mail))) {
        // Not awaited, like the link.
        sending = this.mail.sendToUser(mail.type, mail.address, mail.content);
      } else {
        this.logMailSkipped(mail, 'recent');
      }
    } finally {
      if (sending === undefined) {
        this.mailInFlight.delete(key);
      }
    }
    if (sending !== undefined) {
      this.fireAndForget(sending.finally(() => this.mailInFlight.delete(key)));
    }
  }

  // The account id only, never the address (L-N11): why an owner got no mail this time.
  private logMailSkipped(
    mail: RateLimitedMail,
    reason: 'in_flight' | 'recent',
  ): void {
    this.logger.log(
      `${LOG_NAMES[mail.type]} mail for ${mail.userId} skipped: ${reason}`,
    );
  }

  // Attempted means an audit row of the mail, SENT or FAILED: a failed one closes the gate too, so
  // an SMTP outage does not bring a new try (and a new failure) with every request; the operator
  // already has the alert.
  private mailAttemptedRecently(mail: RateLimitedMail): Promise<boolean> {
    return this.dataSource.getRepository(Mail).exists({
      where: {
        type: mail.type,
        recipient: mail.address,
        status: In([MailStatus.SENT, MailStatus.FAILED]),
        createdAt: MoreThan(new Date(Date.now() - mail.interval)),
      },
    });
  }

  // sendToUser never rejects today; the catch keeps a future error from becoming an unhandled
  // rejection. Only the code is logged, never the address.
  private fireAndForget(sending: Promise<unknown>): void {
    sending.catch((error: unknown) => {
      this.logger.error(`Mail sending failed (code: ${failureCodeOf(error)})`);
    });
  }
}
