import { randomUUID } from 'node:crypto';

// Nest token of the id of this process run, for /health.
export const BOOT_ID = Symbol('BOOT_ID');

// A random id drawn once when the module loads: a new value means a new process. The watchdog
// counts restarts by it. Random rather than the start time or the pid, so the public /health tells
// nobody how long the process has been up or which pid it has.
export const PROCESS_BOOT_ID: string = randomUUID();
