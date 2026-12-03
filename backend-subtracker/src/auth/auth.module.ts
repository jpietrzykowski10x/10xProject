import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JobsModule } from '../jobs/jobs.module.js';
import { MailModule } from '../mail/mail.module.js';
import { RolesGuard } from '../shared/guards/roles.guard.js';
import { AuthCleanupScheduler } from './auth-cleanup.scheduler.js';
import { AccountPasswordController } from './controllers/account-password.controller.js';
import { AuthController } from './controllers/auth.controller.js';
import { BannedPassword } from './entities/banned-password.entity.js';
import { MagicLinkToken } from './entities/magic-link-token.entity.js';
import { Session } from './entities/session.entity.js';
import { SessionAuthGuard } from './guards/session-auth.guard.js';
import { AccountAccessService } from './services/account-access.service.js';
import { AccountDeletionService } from './services/account-deletion.service.js';
import { AccountPasswordService } from './services/account-password.service.js';
import { AuthCleanupService } from './services/auth-cleanup.service.js';
import { PasswordAttemptsService } from './services/password-attempts.service.js';
import { AuthService } from './services/auth.service.js';
import { BannedPasswordsSeeder } from './services/banned-passwords-seeder.js';
import { RateLimitedMailService } from './services/rate-limited-mail.service.js';
import { SessionService } from './services/session.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Session, MagicLinkToken, BannedPassword]),
    MailModule,
    JobsModule,
  ],
  controllers: [AuthController, AccountPasswordController],
  providers: [
    SessionService,
    AuthService,
    PasswordAttemptsService,
    RateLimitedMailService,
    AccountAccessService,
    AccountDeletionService,
    AccountPasswordService,
    AuthCleanupService,
    AuthCleanupScheduler,
    BannedPasswordsSeeder,
    // Global guards run in this order: RolesGuard reads the request.user set by SessionAuthGuard.
    { provide: APP_GUARD, useClass: SessionAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  // For the admin routes, which add their audit row to each change.
  exports: [AccountAccessService],
})
export class AuthModule {}
