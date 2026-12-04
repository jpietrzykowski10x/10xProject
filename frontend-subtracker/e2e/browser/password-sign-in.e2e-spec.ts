import { randomUUID } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { API_ORIGIN, createE2eAccounts, sessionCookie } from '../support/accounts';

// Risk: #8 (context/foundation/test-plan.md §2); roadmap S-22, S-23.
// The whole way of a password in a real browser against the real API: set on /account, sign out,
// sign in with it, a change that signs out another browser, and the lock after 3 wrong passwords.
// The codes, limits, races and privacy of the answers are covered by the API e2e tests, the forms'
// states by component tests.
const accounts = createE2eAccounts({ addressPrefix: 'e2e-browser-password-' });

// Random, so it is on no list of common passwords and in no other test.
const newPassword = () => `e2e-${randomUUID()}`;

// The answer to every 401, a wrong password and a locked one alike (S-23).
const WRONG_PAIR = 'Nieprawidłowy e-mail lub hasło. Możesz zalogować się linkiem z maila.';

test.beforeAll(async () => {
  // Leftovers of a run that was killed before its cleanup.
  await accounts.removeTestData();
});

test.afterAll(async () => {
  try {
    await accounts.removeTestData();
  } finally {
    await accounts.close();
  }
});

// Opens the dialog on /account with `action`, types the password twice and saves it.
async function savePassword(
  page: Page,
  action: 'Ustaw hasło' | 'Zmień hasło',
  password: string,
  currentPassword?: string,
): Promise<void> {
  await page.goto('/account');
  const panel = page.getByRole('region', { name: 'Hasło', exact: true });
  await panel.getByRole('button', { name: action, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: action, exact: true });
  const current = dialog.getByLabel('Obecne hasło', { exact: true });
  await expect(current).toHaveCount(currentPassword === undefined ? 0 : 1);
  if (currentPassword !== undefined) {
    await current.fill(currentPassword);
  }
  await dialog.getByLabel('Nowe hasło', { exact: true }).fill(password);
  await dialog.getByLabel('Powtórz nowe hasło', { exact: true }).fill(password);
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        response.url() === `${API_ORIGIN}/account/password`,
    ),
    dialog.getByRole('button', { name: action, exact: true }).click(),
  ]);
  expect(saved.status()).toBe(204);
  await expect(dialog).toBeHidden();
  await expect(
    panel.getByRole('status').filter({ hasText: 'Inne urządzenia zostały wylogowane.' }),
  ).toBeVisible();
  // The panel knows about the password from now on.
  await expect(panel.getByRole('button', { name: 'Zmień hasło', exact: true })).toBeVisible();
}

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/sign-in');
  await page.getByRole('radio', { name: 'Hasło', exact: true }).click();
  await page.getByLabel('Adres e-mail', { exact: true }).fill(email);
  await page.getByLabel('Hasło', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Zaloguj się', exact: true }).click();
}

test('a password set on /account signs in after a sign-out, and a wrong one does not', async ({
  context,
  page,
}) => {
  const account = await accounts.newAccount();
  const password = newPassword();
  await context.addCookies([sessionCookie(await accounts.sessionFor(account))]);
  await savePassword(page, 'Ustaw hasło', password);

  await page
    .getByRole('button', { name: 'Wyloguj', exact: true })
    .filter({ visible: true })
    .click();
  // The page leaves only after the API ended the session.
  await expect(page).not.toHaveURL(/\/account$/);
  // The guard decides from the real session, so this proves the cookie no longer signs in.
  await page.goto('/subscriptions');
  await expect(page).toHaveURL(/\/sign-in$/);

  await signIn(page, account.email, newPassword());
  await expect(page.getByRole('alert')).toHaveText(WRONG_PAIR);
  await expect(page).toHaveURL(/\/sign-in$/);

  await signIn(page, account.email, password);
  await expect(page).toHaveURL(/\/subscriptions$/);
  await page.reload();
  await expect(page).toHaveURL(/\/subscriptions$/);
  // The column names the account that is signed in.
  await expect(
    page
      .getByRole('link', { name: `${account.email}, konto`, exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
});

test('a changed password signs out another browser and replaces the old one', async ({
  browser,
  page,
  context,
}) => {
  const account = await accounts.newAccount();
  const first = newPassword();
  const second = newPassword();
  await context.addCookies([sessionCookie(await accounts.sessionFor(account))]);
  await savePassword(page, 'Ustaw hasło', first);

  const other = await browser.newContext();
  try {
    const otherPage = await other.newPage();
    await signIn(otherPage, account.email, first);
    await expect(otherPage).toHaveURL(/\/subscriptions$/);

    // A session made with a password has to give the current one.
    await savePassword(otherPage, 'Zmień hasło', second, first);

    await page.goto('/account');
    await expect(page).toHaveURL(/\/sign-in$/);
    await otherPage.reload();
    await expect(otherPage).toHaveURL(/\/account$/);

    await signIn(page, account.email, first);
    await expect(page.getByRole('alert')).toHaveText(WRONG_PAIR);
    await signIn(page, account.email, second);
    await expect(page).toHaveURL(/\/subscriptions$/);
  } finally {
    await other.close();
  }
});

// S-23. The lift by a sign-in with a link alone is proven by the API e2e tests: the browser has
// no access to the mail. sessionFor makes a fresh link session, which sets a password without the
// current one, also while it is locked.
test('3 wrong passwords lock the sign-in, an open session works, and a new password lifts the lock', async ({
  browser,
  page,
  context,
}) => {
  const account = await accounts.newAccount();
  const password = newPassword();
  const replaced = newPassword();
  await context.addCookies([sessionCookie(await accounts.sessionFor(account))]);
  await savePassword(page, 'Ustaw hasło', password);

  const other = await browser.newContext();
  try {
    const otherPage = await other.newPage();
    for (let attempt = 1; attempt <= 3; attempt++) {
      await signIn(otherPage, account.email, newPassword());
      await expect(otherPage.getByRole('alert')).toHaveText(WRONG_PAIR);
    }
    // The right password gets the same answer while the lock holds.
    await signIn(otherPage, account.email, password);
    await expect(otherPage.getByRole('alert')).toHaveText(WRONG_PAIR);
    await expect(otherPage).toHaveURL(/\/sign-in$/);

    // The session opened before the lock still works.
    await page.goto('/account');
    await expect(page).toHaveURL(/\/account$/);

    await savePassword(page, 'Zmień hasło', replaced);

    await signIn(otherPage, account.email, replaced);
    await expect(otherPage).toHaveURL(/\/subscriptions$/);
  } finally {
    await other.close();
  }
});
