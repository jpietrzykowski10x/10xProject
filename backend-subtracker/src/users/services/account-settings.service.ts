import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AccountSettingsResponse } from '../account-settings.types.js';
import { User } from '../entities/user.entity.js';

// The signed-in account's own preferences; userId always comes from the session, never the body.
@Injectable()
export class AccountSettingsService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async get(userId: string): Promise<AccountSettingsResponse> {
    const user = await this.users.findOne({
      where: { id: userId },
      select: { id: true, alertSummaryEmails: true },
    });
    // The session guard has just found the account; it can only be gone after a concurrent deletion.
    if (user === null) {
      throw new NotFoundException();
    }
    return { alertSummaryEmails: user.alertSummaryEmails };
  }

  async update(
    userId: string,
    settings: AccountSettingsResponse,
  ): Promise<AccountSettingsResponse> {
    const result = await this.users.update(
      { id: userId },
      { alertSummaryEmails: settings.alertSummaryEmails },
    );
    if (result.affected === 0) {
      throw new NotFoundException();
    }
    return { alertSummaryEmails: settings.alertSummaryEmails };
  }
}
