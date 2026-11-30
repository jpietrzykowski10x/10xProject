import { dirname, join } from 'node:path';
import type { JobHealth } from '../jobs/job-health.js';
import { JOB_NAMES } from '../jobs/job-run.types.js';
import type { MailContent } from '../mail/mail.types.js';
import { APP_TIME_ZONE } from '../shared/date/calendar-day.js';
import {
  type JobsProblem,
  persistFailureMail,
  watchdogMail,
} from './watchdog-mail.js';
import {
  type Decision,
  RESTARTS_FAILURES_BEFORE_ALERT,
  type RestartLog,
  type RestartsState,
  type TargetState,
  WATCHDOG_TARGETS,
  type WatchdogState,
  type WatchdogTarget,
  countRestarts,
  decide,
  keepUnsent,
  restartsHealthy,
} from './watchdog-policy.js';

// A check that gets no answer within this time counts as a failure.
export const WATCHDOG_TIMEOUT_MS = 5_000;

// The mail about a state file that cannot be read or written goes out only from a run in the first
// minutes (below PERSIST_MAIL_BEFORE_MINUTE) of these hours in APP_TIME_ZONE: with a run every 5
// minutes, 4 mails a day at most. The run cannot remember that it mailed (storing is what fails),
// so the clock decides; the API's watchdog-liveness job does not depend on this state.
export const PERSIST_MAIL_BEFORE_MINUTE = 5;
export const PERSIST_MAIL_HOURS: readonly number[] = [0, 6, 12, 18];

export interface WatchdogConfig {
  apiPort: number;
  frontendPort: number;
  stateFile: string;
  // Touched at the start and the end of every run; the API's watchdog-liveness job checks its age.
  heartbeatFile: string;
  // Touched by deploy.sh, rollback.sh and restore-db.sh when they release the lock: a restart
  // before its mtime was planned and does not count.
  opsFinishedFile: string;
}

// The answer to a GET, or undefined when there was none (refused, timed out). `json` is the
// parsed body when asked for and readable.
export interface HttpAnswer {
  status: number;
  json?: unknown;
}

// The stored state, or the empty state and `ok: false` when the file exists but cannot be read
// (`error`: the errno code, or `damaged` for a file that is not valid JSON).
export interface StateRead {
  state: WatchdogState;
  ok: boolean;
  error?: string;
}

// Everything the run touches outside itself, so the tests can replace it.
export interface WatchdogDeps {
  get(url: string, readJson: boolean): Promise<HttpAnswer | undefined>;
  readState(): Promise<StateRead>;
  // Rejects when the state cannot be written.
  writeState(state: WatchdogState): Promise<void>;
  writeHeartbeat(now: Date): Promise<void>;
  // The mtime of ops-finished, undefined when there is none.
  opsFinishedAt(): Promise<Date | undefined>;
  sendMail(content: MailContent): Promise<void>;
  log(line: string): void;
  now(): Date;
}

function readPort(raw: Record<string, unknown>, key: string): number {
  const value = raw[key];
  const port = typeof value === 'string' ? Number(value.trim()) : Number.NaN;
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    throw new Error(`${key} must be a TCP port, got "${String(value)}"`);
  }
  return port;
}

// The settings watchdog.sh passes next to the API's .env. The heartbeat goes to
// WATCHDOG_HEARTBEAT_FILE (the same key the API reads), else next to the state file.
export function readWatchdogConfig(
  raw: Record<string, unknown>,
): WatchdogConfig {
  const stateFile = raw.WATCHDOG_STATE_FILE;
  if (typeof stateFile !== 'string' || stateFile.trim().length === 0) {
    throw new Error(
      'Missing required environment variable WATCHDOG_STATE_FILE',
    );
  }
  const stateDir = dirname(stateFile.trim());
  const heartbeat = raw.WATCHDOG_HEARTBEAT_FILE;
  return {
    apiPort: readPort(raw, 'WATCHDOG_API_PORT'),
    frontendPort: readPort(raw, 'WATCHDOG_FRONTEND_PORT'),
    stateFile: stateFile.trim(),
    heartbeatFile:
      typeof heartbeat === 'string' && heartbeat.trim().length > 0
        ? heartbeat.trim()
        : join(stateDir, 'heartbeat'),
    opsFinishedFile: join(stateDir, 'ops-finished'),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTargetState(value: unknown): value is TargetState {
  return (
    isRecord(value) &&
    typeof value.failures === 'number' &&
    Number.isInteger(value.failures) &&
    value.failures >= 0 &&
    typeof value.alerted === 'boolean' &&
    (value.lastMailAt === undefined || typeof value.lastMailAt === 'string') &&
    (value.firstFailureAt === undefined ||
      typeof value.firstFailureAt === 'string')
  );
}

function restartsStateOf(value: TargetState): RestartsState {
  const raw = value as TargetState & Record<string, unknown>;
  const changes = Array.isArray(raw.changes)
    ? raw.changes.filter((at): at is string => typeof at === 'string')
    : [];
  return {
    failures: value.failures,
    alerted: value.alerted,
    ...(value.lastMailAt !== undefined && { lastMailAt: value.lastMailAt }),
    ...(value.firstFailureAt !== undefined && {
      firstFailureAt: value.firstFailureAt,
    }),
    ...(typeof raw.lastBootId === 'string' && { lastBootId: raw.lastBootId }),
    changes,
    ...(typeof raw.lastProbeAt === 'string' && {
      lastProbeAt: raw.lastProbeAt,
    }),
  };
}

// The stored state from the parsed file. Anything unexpected counts as no state for that target,
// so a damaged file costs at most a delayed alert, never a crash.
export function parseWatchdogState(raw: unknown): WatchdogState {
  const state: WatchdogState = {};
  if (!isRecord(raw)) {
    return state;
  }
  for (const target of WATCHDOG_TARGETS) {
    const entry = raw[target];
    if (!isTargetState(entry)) {
      continue;
    }
    if (target === 'restarts') {
      state.restarts = restartsStateOf(entry);
    } else {
      state[target] = entry;
    }
  }
  return state;
}

const JOB_HEALTH_VALUES: readonly JobHealth[] = [
  'ok',
  'stale',
  'failed',
  'unalerted',
];

// What /health says about the jobs: undefined when all is well. A `failed` job is not a problem
// here, the API has mailed the operator about it itself; an `unalerted` one is, its alert did not
// reach the mail server. So is a missing or malformed `jobs` field: /health leaves it out when the
// job register cannot be read. Unreadable before stale before unalerted.
export function jobsProblemOf(
  body: Record<string, unknown>,
): JobsProblem | undefined {
  const jobs = body.jobs;
  if (!isRecord(jobs)) {
    return { kind: 'unreadable' };
  }
  const stale: string[] = [];
  const unalerted: string[] = [];
  for (const job of JOB_NAMES) {
    const health = jobs[job];
    if (!JOB_HEALTH_VALUES.some((value) => value === health)) {
      return { kind: 'unreadable' };
    }
    if (health === 'stale') {
      stale.push(job);
    } else if (health === 'unalerted') {
      unalerted.push(job);
    }
  }
  if (stale.length > 0) {
    return { kind: 'stale', jobs: stale };
  }
  return unalerted.length > 0
    ? { kind: 'unalerted', jobs: unalerted }
    : undefined;
}

function is2xx(answer: HttpAnswer | undefined): answer is HttpAnswer {
  return answer !== undefined && answer.status >= 200 && answer.status < 300;
}

interface Checks {
  // undefined = not judged this time (the `jobs` target while the API is down).
  healthy: Partial<Record<WatchdogTarget, boolean>>;
  jobsProblem?: JobsProblem;
  // The API answered but /health says the database is down (503 with `db: 'error'`): still an
  // `api` failure, but the mail names the database instead of a dead process.
  databaseDown?: boolean;
  // From any /health answer that has them, 503 included.
  bootId?: string;
  version?: string;
}

async function check(
  config: WatchdogConfig,
  deps: WatchdogDeps,
): Promise<Checks> {
  const [api, frontend] = await Promise.all([
    deps.get(`http://localhost:${config.apiPort}/health`, true),
    deps.get(`http://localhost:${config.frontendPort}/`, false),
  ]);
  const apiBody =
    is2xx(api) && isRecord(api.json) && api.json.status === 'ok'
      ? api.json
      : undefined;
  const checks: Checks = {
    healthy: { api: apiBody !== undefined, frontend: is2xx(frontend) },
  };
  if (isRecord(api?.json)) {
    if (apiBody === undefined && api.json.db === 'error') {
      checks.databaseDown = true;
    }
    if (typeof api.json.bootId === 'string' && api.json.bootId.length > 0) {
      checks.bootId = api.json.bootId;
    }
    if (typeof api.json.version === 'string') {
      checks.version = api.json.version;
    }
  }
  if (apiBody !== undefined) {
    checks.jobsProblem = jobsProblemOf(apiBody);
    checks.healthy.jobs = checks.jobsProblem === undefined;
  }
  return checks;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'non-error value thrown';
}

// The errno code of a file error (EACCES, ENOSPC…), else the error class: never the message, which
// names the path.
export function fileErrorCode(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'unknown';
  }
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : error.name;
}

function minuteIn(timeZone: string, at: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', { timeZone, minute: 'numeric' }).format(
      at,
    ),
  );
}

function hourIn(timeZone: string, at: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(at),
  );
}

function store(
  next: WatchdogState,
  target: WatchdogTarget,
  value: TargetState,
  restartLog: RestartLog,
): void {
  if (target === 'restarts') {
    next.restarts = { ...value, ...restartLog };
  } else {
    next[target] = value;
  }
}

// Check the targets, decide per target, mail the operator, store the state.
async function checkAndAlert(
  config: WatchdogConfig,
  deps: WatchdogDeps,
  now: Date,
): Promise<void> {
  const [read, checks, opsFinishedAt] = await Promise.all([
    deps.readState(),
    check(config, deps),
    deps.opsFinishedAt(),
  ]);
  const state = read.state;

  // A trial write first: a state that cannot be stored would silence every alert for good (each
  // run would start from zero failures), so the operator hears about it (J-N3).
  let persistError = read.ok ? undefined : (read.error ?? 'unknown');
  try {
    await deps.writeState(state);
  } catch (error) {
    persistError ??= fileErrorCode(error);
  }
  if (persistError !== undefined) {
    deps.log(`cannot persist the state: ${persistError}`);
  }

  const restartLog = countRestarts(
    state.restarts,
    checks.bootId,
    now,
    opsFinishedAt,
  );
  checks.healthy.restarts = restartsHealthy(restartLog);

  const next: WatchdogState = { ...state };
  for (const target of WATCHDOG_TARGETS) {
    const healthy = checks.healthy[target];
    if (healthy === undefined) {
      continue;
    }
    const previous: TargetState | undefined = state[target];
    const decision: Decision =
      target === 'restarts'
        ? decide(previous, healthy, now, RESTARTS_FAILURES_BEFORE_ALERT)
        : decide(previous, healthy, now);
    store(next, target, decision.next, restartLog);
    if (decision.action === 'none') {
      continue;
    }

    const failed = decision.action === 'recovered' ? previous : decision.next;
    const mail = watchdogMail({
      target,
      action: decision.action,
      failures: failed?.failures ?? 0,
      firstFailureAt: failed?.firstFailureAt,
      now,
      ...(target === 'jobs' &&
        checks.jobsProblem !== undefined && { jobs: checks.jobsProblem }),
      ...(target === 'api' &&
        checks.databaseDown === true && { databaseDown: true }),
      ...(target === 'restarts' && {
        restarts: { count: restartLog.changes.length, version: checks.version },
      }),
    });
    try {
      await deps.sendMail(mail);
      deps.log(`${target}: ${decision.action}, mail sent: ${mail.subject}`);
    } catch (error) {
      store(next, target, keepUnsent(previous, decision), restartLog);
      deps.log(
        `${target}: ${decision.action}, mail FAILED (retried on the next run): ${errorText(error)}`,
      );
    }
  }

  if (
    persistError !== undefined &&
    PERSIST_MAIL_HOURS.includes(hourIn(APP_TIME_ZONE, now)) &&
    minuteIn(APP_TIME_ZONE, now) < PERSIST_MAIL_BEFORE_MINUTE
  ) {
    const down = WATCHDOG_TARGETS.filter(
      (target) => checks.healthy[target] === false,
    );
    const mail = persistFailureMail({ error: persistError, down, now });
    try {
      await deps.sendMail(mail);
      deps.log(`state: mail sent: ${mail.subject}`);
    } catch (error) {
      deps.log(`state: mail FAILED: ${errorText(error)}`);
    }
  }

  try {
    await deps.writeState(next);
  } catch (error) {
    deps.log(`cannot write the state: ${fileErrorCode(error)}`);
  }
}

// A heartbeat that cannot be written is logged with its code and does not stop the run.
async function touchHeartbeat(deps: WatchdogDeps, now: Date): Promise<void> {
  try {
    await deps.writeHeartbeat(now);
  } catch (error) {
    deps.log(`cannot write the heartbeat: ${fileErrorCode(error)}`);
  }
}

// One watchdog run. Logs one line per mail (sent or not) and per own error; a quiet run logs
// nothing. Touches the heartbeat before the checks and the mails, so a run that watchdog.sh's
// timeout kills (slow SMTP) still shows the watchdog alive, and again at the end, also after an
// own error. Never throws.
export async function runWatchdog(
  config: WatchdogConfig,
  deps: WatchdogDeps,
): Promise<void> {
  const now = deps.now();
  await touchHeartbeat(deps, now);
  try {
    await checkAndAlert(config, deps, now);
  } catch (error) {
    deps.log(`watchdog run failed: ${errorText(error)}`);
  }
  await touchHeartbeat(deps, now);
}
