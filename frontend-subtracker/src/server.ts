import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  accessMessage,
  deployedVersionFrom,
  type FatalKind,
  fatalMessage,
  renderErrorLines,
  serverLine,
  stackFrameLines,
} from './server-log';

/**
 * Browser assets live in ../browser in the dist layout, and in ./public in the
 * flattened MyDevil package (see scripts/prepare-mydevil.mjs).
 */
const mydevilBrowserFolder = join(import.meta.dirname, 'public');
const browserDistFolder = existsSync(mydevilBrowserFolder)
  ? mydevilBrowserFolder
  : join(import.meta.dirname, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

/**
 * True when this process serves HTTP itself (the main module, or run via PM2): not in `ng serve`
 * and not while the build prerenders routes, which both use reqHandler without listening.
 */
const listening = isMainModule(import.meta.url) || Boolean(process.env['pm_id']);

/**
 * No Content-Security-Policy yet: Angular's inline state and event-replay scripts need a nonce or
 * hashes, which is worth doing with its own browser testing.
 */
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

/**
 * Example Express Rest API endpoints can be defined here.
 * Uncomment and define endpoints as necessary.
 *
 * Example:
 * ```ts
 * app.get('/api/{*splat}', (req, res) => {
 *   // Handle API request
 * });
 * ```
 */

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/**
 * Access log: one line per request that did not hit a static file (registered after
 * express.static), once the response is done, or with status `aborted` when the client closed the
 * connection first. The path goes without its query (accessMessage), so a searched address or a
 * token never reaches the log. Only when the server listens, so the build and `ng serve` stay quiet.
 */
if (listening) {
  app.use((req, res, next) => {
    const startedAt = performance.now();
    let logged = false;
    const write = (status: number | 'aborted') => {
      if (logged) {
        return;
      }
      logged = true;
      const ms = Math.round(performance.now() - startedAt);
      console.log(serverLine('LOG', 'Access', accessMessage(req, status, ms)));
    };
    res.once('finish', () => write(res.statusCode));
    // `close` follows `finish` on every completed response; without it the connection closed before
    // the response was done: the client gave up, a handler never answered (requestTimeout), or a
    // streamed page failed half-way and the error handler below destroyed it (its ERROR [Render]
    // line gives the cause).
    res.once('close', () => write('aborted'));
    next();
  });
}

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) => (response ? writeResponseToNodeResponse(response, res) : next()))
    .catch(next);
});

/**
 * A render that failed (handle() rejected): one ERROR line in the log format above, with the
 * method and the path without its query, and the stack frames on the following lines, instead of
 * Express's bare stack. The client gets a short 500 without the stack. A client that gave up
 * (AbortError) leaves no line: the access log already shows `aborted`. Registered last, so the
 * access log above still writes its line. Written also without `listening` (`ng serve`, the build's
 * prerender): unlike the access log, a failed render is never noise. When the headers are already
 * out (a streamed page failed half-way), the response is destroyed instead of ended, so the client
 * and any proxy see a broken response rather than a complete, truncated page. Four parameters, or
 * Express does not treat it as an error handler.
 */
app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  const lines = renderErrorLines(req, error);
  if (lines !== null) {
    const [first, ...frames] = lines;
    console.error(serverLine('ERROR', 'Render', first ?? ''));
    for (const frame of frames) {
      console.error(frame);
    }
  }
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.status(500).type('text/plain').send('Internal server error.');
});

/**
 * The text of a file in the release directory (the working directory under forever), or null
 * when there is none: `.deploy-info` (written by deploy.sh; absent in local runs and e2e) and
 * `package.json` (copied by prepare-mydevil.mjs).
 */
function readReleaseFile(name: string): string | null {
  try {
    return readFileSync(join(process.cwd(), name), 'utf8');
  } catch {
    return null;
  }
}

/**
 * A crash of the SSR process (an uncaught exception or an unhandled rejection) leaves one FATAL
 * line in the log format above, with the frames of its stack on the following lines, and ends the
 * process with code 1, as the API does; forever starts it again (P-N3). Only in a process that
 * serves HTTP itself: under `ng serve` or the build's prerender the CLI owns the process.
 */
function installFatalHandlers(): void {
  const handle = (kind: FatalKind) => (reason: unknown) => {
    try {
      console.error(serverLine('FATAL', 'Process', fatalMessage(kind, reason)));
      for (const frame of stackFrameLines(reason)) {
        console.error(frame);
      }
    } finally {
      process.exit(1);
    }
  };
  process.on('uncaughtException', handle('uncaughtException'));
  process.on('unhandledRejection', handle('unhandledRejection'));
}

/**
 * Start the server if this module is the main entry point, or it is ran via PM2.
 * The server listens on the port defined by the `PORT` environment variable, or defaults to 4000.
 */
if (listening) {
  installFatalHandlers();
  const port = process.env['PORT'] || 4000;
  const version = deployedVersionFrom(
    readReleaseFile('.deploy-info'),
    readReleaseFile('package.json'),
  );
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }

    console.log(
      serverLine(
        'LOG',
        'Bootstrap',
        `Started subtracker-frontend version ${version} on port ${port}`,
      ),
    );
  });
}

/**
 * Request handler used by the Angular CLI (for dev-server and during build) or Firebase Cloud Functions.
 */
export const reqHandler = createNodeRequestHandler(app);
