import { EventEmitter } from 'node:events';
import { QueryFailedError } from 'typeorm';
import { fatalLine, installFatalHandlers } from './fatal-handlers.js';

function setup() {
  const target = new EventEmitter();
  const log = vi.fn<(line: string) => void>();
  const exit = vi.fn<(code: number) => void>();
  installFatalHandlers(log, exit, target);
  return { target, log, exit };
}

describe('installFatalHandlers', () => {
  it('logs an uncaught exception as the fatal line and its indented frames, and exits with 1', () => {
    const { target, log, exit } = setup();
    const error = new TypeError('Cannot read properties of undefined');
    error.stack = [
      'TypeError: Cannot read properties of undefined',
      '    at SubscriptionsService.list (/app/dist/subscriptions/subscriptions.service.js:42:17)',
      '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
    ].join('\n');

    target.emit('uncaughtException', error);

    expect(log).toHaveBeenCalledExactlyOnceWith(
      [
        'Fatal uncaughtException: TypeError: Cannot read properties of undefined',
        '    at SubscriptionsService.list (/app/dist/subscriptions/subscriptions.service.js:42:17)',
        '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
      ].join('\n'),
    );
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('logs at most 10 frames', () => {
    const { target, log } = setup();
    const error = new Error('deep');
    error.stack = [
      'Error: deep',
      ...Array.from(
        { length: 15 },
        (_, i) => `    at f${i} (/app/x.js:${i}:1)`,
      ),
    ].join('\n');

    target.emit('uncaughtException', error);

    const lines = log.mock.calls[0][0].split('\n');
    expect(lines).toHaveLength(11);
    expect(lines[10]).toBe('    at f9 (/app/x.js:9:1)');
  });

  it('logs an unhandled rejection with its name, message and frames, never a multi-line header', () => {
    const { target, log, exit } = setup();
    const error = Object.assign(new Error('duplicate key value'), {
      parameters: ['jan@example.com'],
    });
    error.name = 'QueryFailedError';
    error.stack =
      'QueryFailedError: duplicate key value\n  DETAIL: Key (email)=(jan@example.com)\n    at UsersService.create (/app/dist/users.js:7:3)';

    target.emit('unhandledRejection', error, Promise.resolve());

    expect(log).toHaveBeenCalledExactlyOnceWith(
      'Fatal unhandledRejection: QueryFailedError: duplicate key value\n    at UsersService.create (/app/dist/users.js:7:3)',
    );
    expect(log.mock.calls[0][0]).not.toContain('jan@example.com');
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('logs only the fatal line for a value that is not an Error', () => {
    const { target, log } = setup();

    target.emit('unhandledRejection', 'jan@example.com', Promise.resolve());

    expect(log).toHaveBeenCalledExactlyOnceWith(
      'Fatal unhandledRejection: non-Error value (string)',
    );
  });

  it('logs only the code and the frames of a failed query', () => {
    const { target, log } = setup();
    const failure = new QueryFailedError(
      'INSERT INTO "user"',
      ['jan@example.com'],
      Object.assign(new Error('duplicate key jan@example.com'), {
        code: '23505',
      }),
    );

    target.emit('unhandledRejection', failure, Promise.resolve());

    const [first, ...frames] = log.mock.calls[0][0].split('\n');
    expect(first).toBe(
      'Fatal unhandledRejection: QueryFailedError (code: 23505)',
    );
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((frame) => frame.startsWith('    at '))).toBe(true);
    expect(log.mock.calls[0][0]).not.toContain('jan@example.com');
  });

  it('exits even when logging throws', () => {
    const { target, log, exit } = setup();
    log.mockImplementation(() => {
      throw new Error('stderr closed');
    });

    expect(() => target.emit('uncaughtException', new Error('x'))).toThrow(
      'stderr closed',
    );
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe('fatalLine', () => {
  it('does not print a value that is not an Error', () => {
    expect(fatalLine('unhandledRejection', 'jan@example.com')).toBe(
      'Fatal unhandledRejection: non-Error value (string)',
    );
    expect(fatalLine('uncaughtException', { token: 'secret' })).toBe(
      'Fatal uncaughtException: non-Error value (object)',
    );
  });

  it('gives the code of a failed query instead of its message', () => {
    const failure = new QueryFailedError(
      'INSERT INTO "user"',
      ['jan@example.com'],
      Object.assign(new Error('duplicate key jan@example.com'), {
        code: '23505',
      }),
    );

    const line = fatalLine('unhandledRejection', failure);

    expect(line).toBe(
      'Fatal unhandledRejection: QueryFailedError (code: 23505)',
    );
    expect(line).not.toContain('jan@example.com');
  });

  it('keeps a multi-line message on one line', () => {
    expect(fatalLine('uncaughtException', new Error('first\n  second'))).toBe(
      'Fatal uncaughtException: Error: first second',
    );
  });
});
