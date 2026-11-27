import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { type EnvConfig, envFromConfig } from '../config/env.js';
import {
  OPERATOR_ALERTS,
  type OperatorAlerts,
} from '../shared/alerts/operator-alerts.js';
import { User } from '../users/entities/user.entity.js';
import { escapeHtml } from './escape-html.js';
import { Mail } from './entities/mail.entity.js';
import { createMailTransport, MAIL_TRANSPORT } from './mail.transport.js';
import { MailService } from './services/mail.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Mail, User])],
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvConfig, true>) =>
        createMailTransport(envFromConfig(config)),
    },
    MailService,
    // The operator alert channel for code in shared/, which cannot import this module.
    {
      provide: OPERATOR_ALERTS,
      inject: [MailService],
      useFactory: (mail: MailService): OperatorAlerts => ({
        notify: ({ subject, text }) =>
          mail.notifyOperator({
            subject,
            text,
            html: `<p>${text.split('\n').map(escapeHtml).join('<br>')}</p>`,
          }),
      }),
    },
  ],
  exports: [MailService, OPERATOR_ALERTS],
})
export class MailModule {}
