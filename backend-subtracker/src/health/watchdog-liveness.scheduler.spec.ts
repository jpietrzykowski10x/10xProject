import { Logger } from '@nestjs/common';
import type { JobRunService } from '../jobs/job-run.service.js';
import type { JobRunReport } from '../jobs/job-run.types.js';
import { WatchdogLivenessScheduler } from './watchdog-liveness.scheduler.js';
import type { WatchdogLivenessService } from './watchdog-liveness.service.js';

const REPORT: JobRunReport = { counters: { checked: 1, ageMinutes: 4 } };

function setup() {
  const check = vi.fn<WatchdogLivenessService['check']>(() =>
    Promise.resolve(REPORT),
  );
  // Runs the job like JobRunService does, so the test sees what it was given.
  const track = vi.fn<JobRunService['track']>(async (_job, _trigger, run) => {
    await run();
  });
  const recordSkipped = vi.fn<JobRunService['recordSkipped']>(() =>
    Promise.resolve(),
  );
  const scheduler = new WatchdogLivenessScheduler(
    { check } as unknown as WatchdogLivenessService,
    { track, recordSkipped } as unknown as JobRunService,
  );
  return { scheduler, check, track, recordSkipped };
}

describe('WatchdogLivenessScheduler', () => {
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs the check at startup through JobRunService.track', async () => {
    const { scheduler, check, track } = setup();

    await scheduler.onApplicationBootstrap();

    expect(track).toHaveBeenCalledOnce();
    expect(track.mock.calls[0][0]).toBe('watchdog-liveness');
    expect(track.mock.calls[0][1]).toBe('startup');
    expect(check).toHaveBeenCalledOnce();
    expect(check.mock.calls[0][0]).toBeInstanceOf(Date);
    await expect(track.mock.calls[0][2]()).resolves.toBe(REPORT);
  });

  it('runs the periodic check with the cron trigger', async () => {
    const { scheduler, track } = setup();

    await scheduler.periodic();

    expect(track).toHaveBeenCalledOnce();
    expect(track.mock.calls[0][0]).toBe('watchdog-liveness');
    expect(track.mock.calls[0][1]).toBe('cron');
  });

  it('records a skipped run and logs an error while the previous one is still going', async () => {
    const { scheduler, track, recordSkipped } = setup();
    let finish: () => void = () => undefined;
    track.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    const first = scheduler.onApplicationBootstrap();
    await scheduler.periodic();

    expect(track).toHaveBeenCalledOnce();
    expect(recordSkipped).toHaveBeenCalledExactlyOnceWith(
      'watchdog-liveness',
      'cron',
    );
    expect(logError).toHaveBeenCalledExactlyOnceWith(
      'Skipped: the previous watchdog check is still going',
    );

    finish();
    await first;
    // Once the first run has ended, the next one goes ahead.
    await scheduler.periodic();
    expect(track).toHaveBeenCalledTimes(2);
    expect(recordSkipped).toHaveBeenCalledOnce();
  });

  it('runs again after a check that failed', async () => {
    const { scheduler, track } = setup();
    track.mockRejectedValueOnce(new Error('boom'));

    await expect(scheduler.periodic()).rejects.toThrow('boom');
    await scheduler.periodic();

    expect(track).toHaveBeenCalledTimes(2);
  });
});
