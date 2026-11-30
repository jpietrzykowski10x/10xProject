import { Global, Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module.js';
import { RequestFailureMonitor } from '../shared/alerts/request-failure-monitor.js';
import {
  DEPLOYED_VERSION,
  readDeployedVersion,
} from '../shared/deploy/deploy-info.js';
import { DenialLog } from '../shared/logging/denial-log.js';
import { BOOT_ID, PROCESS_BOOT_ID } from '../shared/process/boot-id.js';

// What every part of the API may need to report about itself: the deployed version and the id of
// this process run (start line, /health), the one writer of denial lines (DenialLog) and the
// operator alert about a series of 5xx answers or denials (RequestFailureMonitor). Global, so a
// feature module can record a denial that is not an exception (e.g. GET /auth/session answering
// `user: null` to a refused cookie). Not in shared/: it imports MailModule for OPERATOR_ALERTS.
@Global()
@Module({
  imports: [MailModule],
  providers: [
    // Read once at startup, for the start line in main.ts and /health.
    { provide: DEPLOYED_VERSION, useFactory: () => readDeployedVersion() },
    // The id of this process run, for /health (the watchdog counts restarts by it).
    { provide: BOOT_ID, useValue: PROCESS_BOOT_ID },
    RequestFailureMonitor,
    DenialLog,
  ],
  exports: [DEPLOYED_VERSION, BOOT_ID, RequestFailureMonitor, DenialLog],
})
export class ObservabilityModule {}
