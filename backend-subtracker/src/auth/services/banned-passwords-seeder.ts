import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import {
  type EnvConfig,
  envFromConfig,
  isAutoSynchronization,
} from '../../config/env.js';
import { BANNED_PASSWORD_KEYS } from '../banned-passwords.js';
import { BannedPassword } from '../entities/banned-password.entity.js';

// Synchronization builds the dev database from entities without running migrations, so the seed
// migration does not reach it. Every other database gets the list from the migration. Runs after
// synchronization, which happens while the connection is set up.
@Injectable()
export class BannedPasswordsSeeder implements OnApplicationBootstrap {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!isAutoSynchronization(envFromConfig(this.config))) {
      return;
    }
    await this.dataSource
      .createQueryBuilder()
      .insert()
      .into(BannedPassword)
      .values(BANNED_PASSWORD_KEYS.map((passwordKey) => ({ passwordKey })))
      .orIgnore()
      .execute();
  }
}
