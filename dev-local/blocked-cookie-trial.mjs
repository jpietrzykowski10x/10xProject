// Manual trial of the sign-in link in a browser that does not store the session cookie (L-N3,
// observability-audit-fixes phase 5): the verify page must explain it and report `[VerifyLink]`.
//
// Run from backend-subtracker/ (so .env and node_modules/pg resolve), with the API on :3000 and the
// frontend on :4000 (`npm run build:e2e` + `node dist/frontend-subtracker-e2e/server/server.mjs`,
// or `ng serve` with TRIAL_FRONTEND_URL=http://localhost:4200):
//   node --env-file=.env ../dev-local/blocked-cookie-trial.mjs [email]
//
// [email] is an existing account in subtracker-db-dev; without it DEV_USER_EMAIL from .env is used.
// Two runs, each with a fresh sign-in link written straight to magic_link_token:
//   1. blocked: Set-Cookie is cut out of the POST /auth/verify answer (what a browser blocking
//      cookies for the API does) -> the page shows the "nie zapisała ciasteczka" notice and the
//      console has a [VerifyLink] line;
//   2. control: the cookie is stored -> the page goes on to /subscriptions.
// Uses Chromium from frontend-subtracker's Playwright. The tokens exist only in memory; at the end
// the script deletes both link rows and the sessions the verify created (user agent below).
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { assertLocalDev } from './local-only.mjs';

assertLocalDev();

const requireBackend = createRequire(join(process.cwd(), 'package.json'));
const requireFrontend = createRequire(join(process.cwd(), '..', 'frontend-subtracker', 'package.json'));
const { Client } = requireBackend('pg');
const { chromium, request } = requireFrontend('@playwright/test');

const FRONTEND = process.env.TRIAL_FRONTEND_URL ?? 'http://localhost:4000';
const USER_AGENT = 'blocked-cookie-trial';
const NOTICE = 'przeglądarka nie zapisała ciasteczka sesji';

const email = process.argv[2] ?? process.env.DEV_USER_EMAIL;
if (!email) {
  console.error('Give an account e-mail as the argument or set DEV_USER_EMAIL in .env.');
  process.exit(1);
}

const db = new Client({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT),
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DATABASE_DEV,
});

const hashOf = (token) => createHash('sha256').update(token).digest('hex');

async function newLink(userId) {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO magic_link_token (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + interval '15 minutes')`,
    [userId, hashOf(token)],
  );
  return token;
}

async function trial(browser, token, blockCookie) {
  const context = await browser.newContext({ userAgent: USER_AGENT });
  const page = await context.newPage();
  const console_ = [];
  page.on('console', (message) => console_.push(message.text()));
  // route.fetch() would store the answer's cookies in the browser context's jar, so the request goes
  // through a separate request context whose jar the page never sees, and the answer reaches the
  // page without Set-Cookie.
  const outside = blockCookie ? await request.newContext() : undefined;
  if (outside !== undefined) {
    await page.route('**/auth/verify', async (route) => {
      const response = await outside.fetch(route.request());
      const headers = { ...response.headers() };
      delete headers['set-cookie'];
      await route.fulfill({ response, headers });
    });
  }
  // The answers the page got from the API (status only), to explain a run that went another way.
  const answers = [];
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (pathname.startsWith('/auth/')) {
      answers.push(`${response.request().method()} ${pathname} ${response.status()}`);
    }
  });
  await page.goto(`${FRONTEND}/auth/verify#token=${token}`);
  await page.getByRole('button', { name: 'Zaloguj' }).click();
  const settled = blockCookie
    ? page.getByText(NOTICE).waitFor({ timeout: 10_000 })
    : page.waitForURL('**/subscriptions', { timeout: 10_000 });
  const timedOut = await settled.then(
    () => false,
    () => true,
  );
  const cookies = await context.cookies('http://localhost:3000');
  const result = {
    timedOut,
    url: new URL(page.url()).pathname,
    notice: await page.getByText(NOTICE).isVisible(),
    sessionCookieStored: cookies.some((cookie) => cookie.name === 'subtracker_session'),
    verifyLinkLines: console_.filter((line) => line.includes('[VerifyLink]')),
    apiAnswers: answers,
    ...(timedOut && { consoleLines: console_ }),
  };
  await context.close();
  await outside?.dispose();
  return result;
}

await db.connect();
const tokens = [];
let browser;
try {
  const found = await db.query('SELECT id FROM "user" WHERE email = $1', [email]);
  if (found.rowCount !== 1) {
    throw new Error('No account with that e-mail in subtracker-db-dev');
  }
  const userId = found.rows[0].id;
  // Without this flag Chromium refuses the page's next call to the API once /auth/verify was
  // intercepted ("Local Network Access", loopback): an artefact of the interception, not of the app.
  browser = await chromium.launch({ args: ['--disable-features=LocalNetworkAccessChecks'] });

  const blockedToken = await newLink(userId);
  tokens.push(blockedToken);
  const blocked = await trial(browser, blockedToken, true);
  console.log('1. blocked cookie:', JSON.stringify(blocked, null, 2));

  const controlToken = await newLink(userId);
  tokens.push(controlToken);
  const control = await trial(browser, controlToken, false);
  console.log('2. control:', JSON.stringify(control, null, 2));

  const pass =
    blocked.notice &&
    !blocked.sessionCookieStored &&
    blocked.url === '/auth/verify' &&
    blocked.verifyLinkLines.length > 0 &&
    control.url === '/subscriptions' &&
    control.sessionCookieStored &&
    control.verifyLinkLines.length === 0;
  console.log(pass ? 'PASS' : 'FAIL');
  process.exitCode = pass ? 0 : 1;
} finally {
  await browser?.close();
  await db.query('DELETE FROM magic_link_token WHERE token_hash = ANY($1)', [tokens.map(hashOf)]);
  const sessions = await db.query('DELETE FROM session WHERE user_agent = $1', [USER_AGENT]);
  console.log(`cleanup: ${tokens.length} link row(s), ${sessions.rowCount} session(s) removed`);
  await db.end();
}
