import { JOB_NAMES, type JobName, type LatestJobRun } from './job-run.types.js';

// A job whose latest finished run ended longer ago than this is stale: it runs daily, so two
// hours of slack cover a slow run and a restart around the cron minute. The same holds for its
// latest cron run, so restarts alone (startup runs) cannot hide a cron that stopped.
export const JOB_STALE_AFTER_HOURS = 26;

const HOUR_MS = 60 * 60 * 1000;

// What /health reports per job. No dates and no counters: the endpoint is public. `unalerted`: the
// latest run failed or partly failed and its operator alert was not accepted by the mail server.
export type JobHealth = 'ok' | 'stale' | 'failed' | 'unalerted';

// The state of each job from its latest finished run (JobRunService.latestFinished), first match
// wins:
// - stale: no such run, the latest one is `skipped` (it does not prove the job ran), it ended over
//   26 h ago, or the latest cron run did (without any cron run: the earliest run, so a new job is
//   not stale for its first 26 h);
// - unalerted: the latest run is failed or partial and alert_sent is false;
// - failed: the latest run failed and the operator has its alert (or the row predates alert_sent);
// - ok: otherwise; `partial` with an accepted alert counts as ok.
export function jobHealth(
  latest: ReadonlyMap<JobName, LatestJobRun>,
  now: Date,
): Record<JobName, JobHealth> {
  const staleBefore = now.getTime() - JOB_STALE_AFTER_HOURS * HOUR_MS;
  const health = {} as Record<JobName, JobHealth>;
  for (const job of JOB_NAMES) {
    const run = latest.get(job);
    if (run === undefined || run.outcome === 'skipped') {
      health[job] = 'stale';
      continue;
    }
    const cronReference =
      run.lastCronFinishedAt ?? run.firstFinishedAt ?? run.finishedAt;
    if (
      run.finishedAt.getTime() < staleBefore ||
      cronReference.getTime() < staleBefore
    ) {
      health[job] = 'stale';
    } else if (
      (run.outcome === 'failed' || run.outcome === 'partial') &&
      run.alertSent === false
    ) {
      health[job] = 'unalerted';
    } else if (run.outcome === 'failed') {
      health[job] = 'failed';
    } else {
      health[job] = 'ok';
    }
  }
  return health;
}
