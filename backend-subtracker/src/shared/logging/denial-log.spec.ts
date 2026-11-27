import { Logger } from '@nestjs/common';
import type { RequestFailureMonitor } from '../alerts/request-failure-monitor.js';
import type { Denial } from './denial.js';
import {
  DENIAL_LOG_LIMIT,
  DENIAL_LOG_WINDOW_MS,
  DenialLog,
} from './denial-log.js';
import type { RequestWithContext } from './request-context.js';

const ADDRESS = 'ktos@example.com';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const START = Date.parse('2026-11-23T10:00:00.000Z');

function request(method: string, path: string): RequestWithContext {
  return {
    method,
    originalUrl: `${path}?email=${ADDRESS}`,
    route: { path },
    user: { id: USER_ID, email: ADDRESS, roles: [] },
    requestId: REQUEST_ID,
  } as unknown as RequestWithContext;
}

const ADMIN_USERS = request('GET', '/admin/users');
const ADMIN_USER = request('GET', '/admin/users/:id');
const ROLE_MISSING: Denial = { code: 'role_missing', ids: { actor: USER_ID } };
const roleLine = (route: string) =>
  `role_missing 403 GET ${route} user=${USER_ID} req=${REQUEST_ID} actor=${USER_ID}`;

describe('DenialLog', () => {
  let warned: ReturnType<typeof vi.spyOn>;
  const monitor = { denial: vi.fn<RequestFailureMonitor['denial']>() };
  let denials: DenialLog;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    monitor.denial.mockReset();
    warned = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    denials = new DenialLog(monitor as unknown as RequestFailureMonitor);
  });

  afterEach(() => {
    denials.onApplicationShutdown();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function lines(): string[] {
    return warned.mock.calls.map((call: unknown[]) => String(call[0]));
  }

  it('writes one warn line in the Denials context and counts the denial for the alert', () => {
    denials.record(ROLE_MISSING, ADMIN_USERS, 403);

    expect(lines()).toEqual([roleLine('/admin/users')]);
    expect(warned.mock.contexts[0]).toMatchObject({ context: 'Denials' });
    expect(monitor.denial).toHaveBeenCalledExactlyOnceWith('role_missing');
    expect(JSON.stringify(warned.mock.calls)).not.toContain(ADDRESS);
  });

  it('writes a line without a request', () => {
    denials.record({ code: 'validation' }, undefined, 400);

    expect(lines()).toEqual(['validation 400 (no http request)']);
  });

  it('writes at most 10 lines per code and route a minute, and counts every denial for the alert', () => {
    for (let i = 0; i < DENIAL_LOG_LIMIT + 2; i++) {
      denials.record(ROLE_MISSING, ADMIN_USERS, 403);
    }
    // The same code on another route and another code have their own limits.
    denials.record(ROLE_MISSING, ADMIN_USER, 403);
    denials.record({ code: 'validation' }, ADMIN_USERS, 400);

    expect(lines()).toHaveLength(DENIAL_LOG_LIMIT + 2);
    expect(
      lines().filter((line) => line === roleLine('/admin/users')),
    ).toHaveLength(DENIAL_LOG_LIMIT);
    expect(lines()).toContain(roleLine('/admin/users/:id'));
    expect(monitor.denial).toHaveBeenCalledTimes(DENIAL_LOG_LIMIT + 4);
  });

  it('reports the suppressed lines of a key when its window ends, without the earlier suffix', async () => {
    for (let i = 0; i < DENIAL_LOG_LIMIT + 3; i++) {
      denials.record(ROLE_MISSING, ADMIN_USERS, 403);
    }

    await vi.advanceTimersByTimeAsync(DENIAL_LOG_WINDOW_MS - 1);
    expect(lines()).toHaveLength(DENIAL_LOG_LIMIT);

    await vi.advanceTimersByTimeAsync(1);
    expect(lines().slice(DENIAL_LOG_LIMIT)).toEqual([
      'role_missing GET /admin/users suppressed 3 in the last window',
    ]);
    expect(warned.mock.contexts.at(-1)).toMatchObject({ context: 'Denials' });

    // The next window starts clean: its first line has no suffix, and nothing is reported twice.
    denials.record(ROLE_MISSING, ADMIN_USERS, 403);
    await vi.advanceTimersByTimeAsync(DENIAL_LOG_WINDOW_MS);
    expect(lines().slice(DENIAL_LOG_LIMIT + 1)).toEqual([
      roleLine('/admin/users'),
    ]);
  });

  it('writes no end-of-window line for a window without suppressed lines', async () => {
    for (let i = 0; i < DENIAL_LOG_LIMIT; i++) {
      denials.record(ROLE_MISSING, ADMIN_USERS, 403);
    }

    await vi.advanceTimersByTimeAsync(DENIAL_LOG_WINDOW_MS * 2);

    expect(lines()).toHaveLength(DENIAL_LOG_LIMIT);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears its timers on shutdown', async () => {
    for (let i = 0; i < DENIAL_LOG_LIMIT + 1; i++) {
      denials.record(ROLE_MISSING, ADMIN_USERS, 403);
    }

    denials.onApplicationShutdown();
    await vi.advanceTimersByTimeAsync(DENIAL_LOG_WINDOW_MS);

    expect(lines()).toHaveLength(DENIAL_LOG_LIMIT);
  });
});
