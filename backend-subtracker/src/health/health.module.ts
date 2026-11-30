import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module.js';
import { WatchdogLivenessScheduler } from './watchdog-liveness.scheduler.js';
import { WatchdogLivenessService } from './watchdog-liveness.service.js';

// The watchdog-liveness job: the API checks the watchdog that checks the API. HealthController
// stays in AppModule, next to the DEPLOYED_VERSION and BOOT_ID providers it reads.
@Module({
  imports: [JobsModule],
  providers: [WatchdogLivenessService, WatchdogLivenessScheduler],
})
export class HealthModule {}
