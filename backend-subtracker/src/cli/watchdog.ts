// The watchdog run: `deploy/mydevil/watchdog.sh` starts it from crontab every 5 minutes (on the
// server `cli/watchdog.js` with the API's .env exported). Checks the API, the frontend, the jobs
// reported by /health and how often the API restarted, and mails the operator by the policy in
// src/watchdog/. Uses no database and no Nest: it must work exactly when the API or the database
// is down. Exit code 1 only when it cannot run at all (bad env); every other problem is one line in
// its log. Every run that gets that far ends with the heartbeat the API's watchdog-liveness job
// checks.
import { existsSync } from 'node:fs';
import { type EnvConfig, validateEnv } from '../config/env.js';
import { createMailTransport } from '../mail/mail.transport.js';
import type { MailContent } from '../mail/mail.types.js';
import {
  type HttpAnswer,
  WATCHDOG_TIMEOUT_MS,
  type WatchdogConfig,
  readWatchdogConfig,
  runWatchdog,
} from '../watchdog/run-watchdog.js';
import {
  modifiedAt,
  readStateFile,
  writeHeartbeatFile,
  writeStateFile,
} from '../watchdog/watchdog-files.js';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function log(line: string): void {
  console.log(`[watchdog ${new Date().toISOString()}] ${line}`);
}

async function get(
  url: string,
  readJson: boolean,
): Promise<HttpAnswer | undefined> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(WATCHDOG_TIMEOUT_MS),
    });
    if (!readJson) {
      await response.body?.cancel();
      return { status: response.status };
    }
    try {
      const json: unknown = await response.json();
      return { status: response.status, json };
    } catch {
      return { status: response.status };
    }
  } catch {
    // Refused, reset or timed out: the target did not answer.
    return undefined;
  }
}

function mailSender(env: EnvConfig): (content: MailContent) => Promise<void> {
  const transport = createMailTransport(env);
  const to = env.NOTIFICATION_ADMINISTRATOR_MAIL;
  return async (content) => {
    if (to === undefined) {
      // Reachable only in DEV: validateEnv requires the address in PROD.
      log(
        `NOTIFICATION_ADMINISTRATOR_MAIL is not set, mail only logged: ${content.subject}`,
      );
      return;
    }
    // Straight through the operator transport: no MailService and no `mail` row, the database
    // may be the thing that is down.
    await transport.send({ channel: 'operator', to, ...content });
  };
}

function setup(): { env: EnvConfig; config: WatchdogConfig } | undefined {
  try {
    // Locally, like the role scripts; on the server watchdog.sh exports the variables, which a
    // .env file never overrides.
    if (existsSync('.env')) {
      process.loadEnvFile('.env');
    }
    return {
      env: validateEnv(process.env),
      config: readWatchdogConfig(process.env),
    };
  } catch (error) {
    log(`cannot run: ${errorText(error)}`);
    return undefined;
  }
}

const ready = setup();
if (ready === undefined) {
  process.exitCode = 1;
} else {
  const { env, config } = ready;
  await runWatchdog(config, {
    get,
    readState: () => readStateFile(config.stateFile),
    writeState: (state) => writeStateFile(config.stateFile, state),
    writeHeartbeat: (now) => writeHeartbeatFile(config.heartbeatFile, now),
    opsFinishedAt: () => modifiedAt(config.opsFinishedFile),
    sendMail: mailSender(env),
    log,
    now: () => new Date(),
  });
}
