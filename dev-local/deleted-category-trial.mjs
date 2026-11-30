// Manual trial of saving a subscription whose category was deleted in another tab (S-N1,
// observability-audit-fixes phase 6): the form must show the field error "Ta kategoria została
// usunięta. Wybierz inną.", reload the categories without the deleted one and keep the panel open;
// the API logs an `unusable_category` denial line (check the API's own output).
//
// Run from backend-subtracker/ (so .env and node_modules/pg resolve), with the API on :3000 and the
// frontend on :4000 (`npm run build:e2e` + `node dist/frontend-subtracker-e2e/server/server.mjs`,
// or `ng serve` with TRIAL_FRONTEND_URL=http://localhost:4200):
//   node --env-file=.env ../dev-local/deleted-category-trial.mjs [email]
//
// [email] is an existing account in subtracker-db-dev; without it DEV_USER_EMAIL from .env is used.
// Runs once at desktop width (1280 px) and once at phone width (390 px) and saves a screenshot of
// each in dev-local/.deleted-category-trial/ (git-ignored). Each run makes its own category through
// the API, fills the form with it, deletes it through the API (the "other tab") and saves.
// Uses Chromium from frontend-subtracker's Playwright and a temporary session (user agent below);
// at the end the session, the categories and any subscription it made are removed.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { assertLocalDev } from './local-only.mjs';

assertLocalDev();

const requireBackend = createRequire(join(process.cwd(), 'package.json'));
const requireFrontend = createRequire(join(process.cwd(), '..', 'frontend-subtracker', 'package.json'));
const { Client } = requireBackend('pg');
const { chromium } = requireFrontend('@playwright/test');

const API = process.env.TEST_API_URL ?? 'http://localhost:3000';
const FRONTEND = process.env.TRIAL_FRONTEND_URL ?? 'http://localhost:4000';
const USER_AGENT = 'deleted-category-trial';
const SUBSCRIPTION_NAME = 'Próba usuniętej kategorii';
const FIELD_ERROR = 'Ta kategoria została usunięta. Wybierz inną.';
const SHOTS = join(import.meta.dirname, '.deleted-category-trial');
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'phone', width: 390, height: 844 },
];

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

// DD.MM.YYYY, 30 days from today (the form's date format).
function futureDay() {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

async function api(token, method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { Cookie: `subtracker_session=${token}`, 'Content-Type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    throw new Error(`${method} ${path} answered ${response.status}`);
  }
  return response.status === 204 ? undefined : response.json();
}

// Ids of the categories this run made, so the cleanup removes those and nothing else.
const createdCategoryIds = [];

async function trial(browser, token, viewport) {
  const categoryName = `Próba ${viewport.name} ${Date.now()}`;
  const category = await api(token, 'POST', '/categories', { name: categoryName });
  createdCategoryIds.push(category.id);
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: viewport.width, height: viewport.height },
  });
  await context.addCookies([
    { name: 'subtracker_session', value: token, domain: 'localhost', path: '/' },
  ]);
  const page = await context.newPage();
  await page.goto(`${FRONTEND}/subscriptions`);
  await page.getByRole('button', { name: 'Dodaj subskrypcję', exact: true }).first().click();
  const form = page.getByRole('region', { name: 'Nowa subskrypcja' });
  await form.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(SUBSCRIPTION_NAME);
  await form.getByRole('combobox', { name: 'Kategoria' }).click();
  await page.getByRole('option', { name: categoryName, exact: true }).click();
  await form.getByRole('textbox', { name: 'Kwota w PLN' }).fill('12,99');
  await form.getByRole('combobox', { name: 'Forma płatności' }).click();
  await page.getByRole('option', { name: 'BLIK', exact: true }).click();
  await form.getByRole('textbox', { name: 'Następne rozliczenie' }).fill(futureDay());

  // The "other tab": the category goes away while this form still offers it.
  await api(token, 'DELETE', `/categories/${category.id}`);

  await form.getByRole('button', { name: 'Zapisz subskrypcję', exact: true }).click();
  const shown = await form
    .getByText(FIELD_ERROR)
    .waitFor({ timeout: 10_000 })
    .then(() => true, () => false);
  // Material fades the error in; a shot taken at once can catch it still transparent.
  await page.waitForTimeout(600);
  const shot = join(SHOTS, `${viewport.name}.png`);
  await page.screenshot({ path: shot });

  // The reloaded list no longer offers the deleted category.
  await form.getByRole('combobox', { name: 'Kategoria' }).click();
  const options = await page.getByRole('option').allTextContents();
  await page.keyboard.press('Escape');
  await context.close();
  return {
    viewport: `${viewport.name} ${viewport.width}px`,
    fieldError: shown,
    deletedCategoryStillOffered: options.some((text) => text.trim() === categoryName),
    screenshot: shot,
  };
}

mkdirSync(SHOTS, { recursive: true });
await db.connect();
let browser;
let userId;
try {
  const found = await db.query('SELECT id FROM "user" WHERE email = $1', [email]);
  if (found.rowCount !== 1) {
    throw new Error('No account with that e-mail in subtracker-db-dev');
  }
  userId = found.rows[0].id;
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO session (user_id, token_hash, expires_at, user_agent)
     VALUES ($1, $2, now() + interval '1 hour', $3)`,
    [userId, createHash('sha256').update(token).digest('hex'), USER_AGENT],
  );
  browser = await chromium.launch();
  let pass = true;
  for (const viewport of VIEWPORTS) {
    const result = await trial(browser, token, viewport);
    console.log(JSON.stringify(result, null, 2));
    pass &&= result.fieldError && !result.deletedCategoryStillOffered;
  }
  console.log(pass ? 'PASS' : 'FAIL');
  process.exitCode = pass ? 0 : 1;
} finally {
  await browser?.close();
  if (userId !== undefined) {
    // Only what this run made. A subscription exists only if a save unexpectedly succeeded: it
    // has this run's name and one of its categories.
    const subscriptions = await db.query(
      'DELETE FROM subscription WHERE user_id = $1 AND name = $2 AND category_id = ANY($3::uuid[])',
      [userId, SUBSCRIPTION_NAME, createdCategoryIds],
    );
    // A finished trial deleted its category through the API; this removes one a run that stopped
    // half-way left behind. category_setting goes first (its foreign key has no cascade).
    await db.query('DELETE FROM category_setting WHERE category_id = ANY($1::uuid[])', [
      createdCategoryIds,
    ]);
    const categories = await db.query(
      'DELETE FROM category WHERE user_id = $1 AND id = ANY($2::uuid[])',
      [userId, createdCategoryIds],
    );
    const sessions = await db.query('DELETE FROM session WHERE user_agent = $1', [USER_AGENT]);
    console.log(
      `cleanup: ${subscriptions.rowCount} subscription(s), ${categories.rowCount} category(ies), ${sessions.rowCount} session(s) removed`,
    );
  }
  await db.end();
}
