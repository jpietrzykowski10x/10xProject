// The files of the watchdog (state, heartbeat, ops-finished), apart from cli/watchdog.ts so they
// can be tested on a temporary directory. Errors carry the errno code only (fileErrorCode).
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import {
  type StateRead,
  fileErrorCode,
  parseWatchdogState,
} from './run-watchdog.js';
import type { WatchdogState } from './watchdog-policy.js';

// No file yet (first run) is an empty state and fine; any other read error or a file that is not
// JSON is an empty state with `ok: false`, which the run reports to the operator.
export async function readStateFile(file: string): Promise<StateRead> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    const code = fileErrorCode(error);
    return code === 'ENOENT'
      ? { state: {}, ok: true }
      : { state: {}, ok: false, error: code };
  }
  try {
    return { state: parseWatchdogState(JSON.parse(text)), ok: true };
  } catch {
    return { state: {}, ok: false, error: 'damaged' };
  }
}

// Written next to the target (0600) and renamed over it, so a run cut short never leaves half a
// file. Rejects when either step fails.
async function writeAtomically(file: string, text: string): Promise<void> {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, text, { mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function writeStateFile(
  file: string,
  state: WatchdogState,
): Promise<void> {
  await writeAtomically(file, `${JSON.stringify(state, null, 2)}\n`);
}

// The API's watchdog-liveness job reads only its mtime; the time inside is for a human.
export async function writeHeartbeatFile(
  file: string,
  now: Date,
): Promise<void> {
  await writeAtomically(file, `${now.toISOString()}\n`);
}

// The mtime of a marker file, undefined when it does not exist or cannot be read: a missing
// ops-finished only means no deploy has touched it yet.
export async function modifiedAt(file: string): Promise<Date | undefined> {
  try {
    return (await stat(file)).mtime;
  } catch {
    return undefined;
  }
}
