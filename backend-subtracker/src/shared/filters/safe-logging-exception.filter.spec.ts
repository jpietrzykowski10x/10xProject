import {
  type ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  HttpException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { EntityNotFoundError, QueryFailedError } from 'typeorm';
import { type EnvConfig, validateEnv } from '../../config/env.js';
import type { RequestFailureMonitor } from '../alerts/request-failure-monitor.js';
import { withDenial } from '../logging/denial.js';
import type { DenialLog } from '../logging/denial-log.js';
import type { RequestWithContext } from '../logging/request-context.js';
import { SafeLoggingExceptionFilter } from './safe-logging-exception.filter.js';

const ADDRESS = 'ktos@example.com';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const SUBSCRIPTION_ID = '33333333-3333-4333-8333-333333333333';
// What every line logged for `request` below starts with.
const CONTEXT = `PUT /subscriptions/:id user=${USER_ID} req=${REQUEST_ID}`;

function configStub(logStacks: boolean) {
  const env = validateEnv({
    MODE: 'DEV',
    POSTGRES_HOST: 'localhost',
    POSTGRES_USER: 'subtracker-adm',
    POSTGRES_PASSWORD: 'secret',
    POSTGRES_DATABASE: 'subtracker-db',
    POSTGRES_DATABASE_DEV: 'subtracker-db-dev',
    CORS_ORIGINS: 'http://localhost:4200',
    LOG_ERROR_STACKS: String(logStacks),
  });
  return {
    get: (key: keyof EnvConfig) => env[key],
  } as unknown as ConfigService<EnvConfig, true>;
}

function queryFailure(): Error {
  return Object.assign(new Error('value too long'), {
    code: '22001',
    query: 'INSERT INTO "user"',
    parameters: [ADDRESS],
  });
}

// A routed request of a signed-in user whose URL carries the id and an address in the query.
function routedRequest(): RequestWithContext {
  return {
    method: 'PUT',
    originalUrl: `/subscriptions/${SUBSCRIPTION_ID}?email=${ADDRESS}`,
    url: `/subscriptions/${SUBSCRIPTION_ID}?email=${ADDRESS}`,
    route: { path: '/subscriptions/:id' },
    user: { id: USER_ID, email: ADDRESS, roles: [] },
    requestId: REQUEST_ID,
    headers: { origin: 'https://app.example.com' },
  } as unknown as RequestWithContext;
}

// A request refused by Nest's CSRF check, before routing, with these headers.
function csrfRequest(headers: Record<string, string>): RequestWithContext {
  return {
    method: 'POST',
    originalUrl: `/auth/logout?email=${ADDRESS}`,
    requestId: REQUEST_ID,
    headers,
  } as unknown as RequestWithContext;
}

const CSRF_SEC_FETCH_SITE =
  'Cross-origin request detected from Sec-Fetch-Site header';
const CSRF_ORIGIN =
  'Cross-origin request detected, and/or browser is out of date: Sec-Fetch-Site is missing, and Origin does not match Host';

function hostFor(request: RequestWithContext, response: object): ArgumentsHost {
  return {
    getType: () => 'http',
    getArgByIndex: () => response,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
}

describe('SafeLoggingExceptionFilter', () => {
  const response = {};
  const host = hostFor(routedRequest(), response);
  const reply = vi.fn();
  let logged: ReturnType<typeof vi.spyOn>;
  let warned: ReturnType<typeof vi.spyOn>;
  // DenialLog writes the denial lines (its own spec); the filter only hands the denial over.
  const denialLog = {
    record: vi.fn<DenialLog['record']>(),
  };
  const monitor = {
    serverError: vi.fn<RequestFailureMonitor['serverError']>(),
    denial: vi.fn<RequestFailureMonitor['denial']>(),
  };

  function createFilter(logStacks: boolean): SafeLoggingExceptionFilter {
    return Object.assign(
      new SafeLoggingExceptionFilter(
        configStub(logStacks),
        denialLog as unknown as DenialLog,
        monitor as unknown as RequestFailureMonitor,
      ),
      {
        httpAdapterHost: { httpAdapter: { reply, isHeadersSent: () => false } },
      },
    );
  }

  beforeEach(() => {
    reply.mockReset();
    denialLog.record.mockReset();
    monitor.serverError.mockReset();
    monitor.denial.mockReset();
    logged = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    warned = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('logs the request context, message, code and stack of a failed query but not its parameters', () => {
    const failure = queryFailure();

    createFilter(true).catch(failure, host);

    expect(logged.mock.calls).toEqual([
      [`${CONTEXT}: value too long (code: 22001)`, failure.stack],
    ]);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(ADDRESS);
    expect(reply).toHaveBeenCalledWith(
      response,
      { statusCode: 500, message: 'Internal server error' },
      500,
    );
  });

  it('logs a QueryFailedError by its code, with a stack without its message', () => {
    const failure = new QueryFailedError(
      'INSERT INTO "user"',
      [ADDRESS],
      Object.assign(new Error(`duplicate key (email)=(${ADDRESS})`), {
        code: '23505',
      }),
    );

    createFilter(true).catch(failure, host);

    expect(logged).toHaveBeenCalledOnce();
    const [line, stack] = logged.mock.calls[0] as [string, string];
    expect(line).toBe(`${CONTEXT}: QueryFailedError (code: 23505)`);
    expect(stack).toMatch(/^QueryFailedError: <message omitted>\n\s+at /);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(ADDRESS);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('duplicate key');
  });

  it('keeps the details of another error but writes them on one line', () => {
    const failure = new EntityNotFoundError('User', { where: { id: 'u-1' } });

    createFilter(false).catch(failure, host);

    const [line] = logged.mock.calls[0] as [string];
    expect(line).toContain('Could not find any entity of type "User"');
    expect(line).toContain('"id": "u-1"');
    expect(line).not.toContain('\n');
  });

  it('adds the cause of a wrapped error, a failed query by its code only', () => {
    const query = new QueryFailedError(
      'INSERT INTO "user"',
      [ADDRESS],
      Object.assign(new Error(`duplicate key ${ADDRESS}`), { code: '23505' }),
    );
    const failure = new Error('Saving the account failed', { cause: query });

    createFilter(false).catch(failure, host);

    const [line] = logged.mock.calls[0] as [string];
    expect(line).toMatch(
      /: Saving the account failed caused by: QueryFailedError \(code: 23505\)$/,
    );
    expect(line).not.toContain(ADDRESS);
  });

  it('follows at most 3 levels of cause and names a cause that is not an object by its type', () => {
    const deepest = new Error('level 4');
    const chain = new Error('top', {
      cause: new Error('level 1', {
        cause: new Error('level 2', {
          cause: new Error('level 3', { cause: deepest }),
        }),
      }),
    });

    createFilter(false).catch(chain, host);
    createFilter(false).catch(new Error('wrapped', { cause: ADDRESS }), host);

    const [[first], [second]] = logged.mock.calls as [[string], [string]];
    expect(first).toMatch(
      /: top caused by: level 1 caused by: level 2 caused by: level 3$/,
    );
    expect(second).toMatch(/: wrapped caused by: non-Error value \(string\)$/);
    expect(second).not.toContain(ADDRESS);
  });

  it('keeps the URL, the query and the id from the path out of the line', () => {
    createFilter(false).catch(queryFailure(), host);

    const line = JSON.stringify(logged.mock.calls);
    expect(line).not.toContain(SUBSCRIPTION_ID);
    expect(line).not.toContain('?');
    expect(line).not.toContain(ADDRESS);
  });

  it('marks a request without a route or a user', () => {
    const unrouted = {
      method: 'POST',
      originalUrl: `/nowhere?email=${ADDRESS}`,
      requestId: REQUEST_ID,
    } as unknown as RequestWithContext;

    createFilter(false).catch(queryFailure(), hostFor(unrouted, response));

    expect(logged.mock.calls).toEqual([
      [
        `POST (unrouted) user=- req=${REQUEST_ID}: value too long (code: 22001)`,
      ],
    ]);
  });

  it('leaves the stack out when LOG_ERROR_STACKS is off', () => {
    createFilter(false).catch(queryFailure(), host);

    expect(logged.mock.calls).toEqual([
      [`${CONTEXT}: value too long (code: 22001)`],
    ]);
    expect(reply).toHaveBeenCalledWith(
      response,
      { statusCode: 500, message: 'Internal server error' },
      500,
    );
  });

  it('logs a middleware server error without its raw body', () => {
    const failure = Object.assign(new Error('bad gateway'), {
      expose: false,
      statusCode: 502,
      status: 502,
      body: ADDRESS,
    });

    createFilter(true).catch(failure, host);

    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0][0]).toBe(`${CONTEXT}: bad gateway`);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(ADDRESS);
    expect(reply).toHaveBeenCalledWith(
      response,
      { statusCode: 502, message: 'bad gateway' },
      502,
    );
  });

  it('keeps the status of a client error from middleware and does not log it', () => {
    const failure = Object.assign(new Error('request entity too large'), {
      expose: true,
      statusCode: 413,
      status: 413,
      body: ADDRESS,
    });

    createFilter(true).catch(failure, host);

    expect(logged).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledWith(
      response,
      { statusCode: 413, message: 'request entity too large' },
      413,
    );
  });

  it('passes a client HttpException through without logging it', () => {
    createFilter(true).catch(new BadRequestException('zly adres'), host);

    expect(logged).not.toHaveBeenCalled();
    expect(warned).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledWith(
      response,
      expect.objectContaining({ statusCode: 400, message: 'zly adres' }),
      400,
    );
  });

  it('logs a server HttpException and keeps its response', () => {
    const failure = new ServiceUnavailableException('mail down');

    createFilter(false).catch(failure, host);

    expect(logged.mock.calls).toEqual([[`${CONTEXT}: mail down`]]);
    expect(reply).toHaveBeenCalledWith(response, failure.getResponse(), 503);
  });

  it('logs a plain 500 HttpException with its stack', () => {
    const failure = new HttpException('broken', 500);

    createFilter(true).catch(failure, host);

    expect(logged.mock.calls).toEqual([[`${CONTEXT}: broken`, failure.stack]]);
  });

  it('logs an error from a context other than HTTP without a request', () => {
    const rpcHost = {
      getType: () => 'rpc',
      getArgByIndex: () => response,
      switchToHttp: () => {
        throw new Error('not an HTTP context');
      },
    } as unknown as ArgumentsHost;

    createFilter(false).catch(queryFailure(), rpcHost);

    expect(logged.mock.calls).toEqual([
      ['(no http request): value too long (code: 22001)'],
    ]);
  });

  it('handles a thrown value that is not an error', () => {
    createFilter(true).catch('awaria', host);

    expect(logged.mock.calls).toEqual([[`${CONTEXT}: Non-error value thrown`]]);
    expect(reply).toHaveBeenCalledWith(
      response,
      { statusCode: 500, message: 'Internal server error' },
      500,
    );
  });

  describe('operator alert', () => {
    it('counts a server error by method and route template', () => {
      createFilter(false).catch(queryFailure(), host);
      createFilter(false).catch(new ServiceUnavailableException(), host);

      expect(monitor.serverError.mock.calls).toEqual([
        ['PUT', '/subscriptions/:id'],
        ['PUT', '/subscriptions/:id'],
      ]);
    });

    it('counts a server error of a request without a route as unrouted', () => {
      const unrouted = {
        method: 'POST',
        originalUrl: `/nowhere?email=${ADDRESS}`,
        requestId: REQUEST_ID,
      } as unknown as RequestWithContext;

      createFilter(false).catch(queryFailure(), hostFor(unrouted, response));

      expect(monitor.serverError).toHaveBeenCalledExactlyOnceWith(
        'POST',
        '(unrouted)',
      );
    });

    it('does not count a client error', () => {
      createFilter(false).catch(new BadRequestException('zly adres'), host);

      expect(monitor.serverError).not.toHaveBeenCalled();
    });
  });

  describe('denials', () => {
    const roleDenial = () =>
      withDenial(new ForbiddenException(), {
        code: 'role_missing',
        ids: { actor: USER_ID },
      });

    it('hands a marked client error to DenialLog and keeps its response', () => {
      const denied = roleDenial();

      createFilter(true).catch(denied, host);

      expect(logged).not.toHaveBeenCalled();
      expect(denialLog.record).toHaveBeenCalledExactlyOnceWith(
        { code: 'role_missing', ids: { actor: USER_ID } },
        routedRequest(),
        403,
      );
      expect(reply).toHaveBeenCalledWith(response, denied.getResponse(), 403);
    });

    it('hands over the denial of a middleware error, read before the error is replaced', () => {
      const failure = withDenial(
        Object.assign(new Error('payload too large'), {
          expose: true,
          statusCode: 413,
          status: 413,
        }) as unknown as HttpException,
        { code: 'body_too_large' },
      );

      createFilter(true).catch(failure, host);

      expect(denialLog.record).toHaveBeenCalledExactlyOnceWith(
        { code: 'body_too_large' },
        routedRequest(),
        413,
      );
      expect(reply).toHaveBeenCalledWith(
        response,
        { statusCode: 413, message: 'payload too large' },
        413,
      );
    });

    it('recognises a CSRF refusal by Sec-Fetch-Site with the origin of the request', () => {
      const request = csrfRequest({
        origin: 'https://Evil.Example:8443',
        'sec-fetch-site': 'cross-site',
      });

      createFilter(false).catch(
        new ForbiddenException(CSRF_SEC_FETCH_SITE),
        hostFor(request, response),
      );

      expect(denialLog.record).toHaveBeenCalledExactlyOnceWith(
        {
          code: 'csrf_sec_fetch_site',
          ids: { origin: 'https://evil.example:8443' },
        },
        request,
        403,
      );
    });

    it('recognises a CSRF refusal by Origin and keeps only scheme, host and port', () => {
      const request = csrfRequest({
        origin: `https://evil.example/path?email=${ADDRESS}`,
      });

      createFilter(false).catch(
        new ForbiddenException(CSRF_ORIGIN),
        hostFor(request, response),
      );

      expect(denialLog.record).toHaveBeenCalledExactlyOnceWith(
        { code: 'csrf_origin', ids: { origin: 'https://evil.example' } },
        request,
        403,
      );
    });

    it.each([
      [{}, 'none'],
      [{ origin: 'not a url' }, 'invalid'],
      [{ origin: 'null' }, 'invalid'],
    ])('marks the origin of %j as %s', (headers, origin) => {
      createFilter(false).catch(
        new ForbiddenException(CSRF_ORIGIN),
        hostFor(csrfRequest(headers), response),
      );

      expect(denialLog.record.mock.calls[0][0]).toEqual({
        code: 'csrf_origin',
        ids: { origin },
      });
    });

    it('cuts a long origin to 100 characters', () => {
      const longOrigin = `https://${'a'.repeat(200)}.example`;

      createFilter(false).catch(
        new ForbiddenException(CSRF_SEC_FETCH_SITE),
        hostFor(csrfRequest({ origin: longOrigin }), response),
      );

      expect(denialLog.record.mock.calls[0][0]).toEqual({
        code: 'csrf_sec_fetch_site',
        ids: { origin: longOrigin.slice(0, 100) },
      });
    });

    it('does not log another 403 or a CSRF text with another status', () => {
      const filter = createFilter(false);

      filter.catch(new ForbiddenException('Cannot manage this account'), host);
      filter.catch(new BadRequestException(CSRF_ORIGIN), host);

      expect(denialLog.record).not.toHaveBeenCalled();
      expect(warned).not.toHaveBeenCalled();
    });
  });
});
