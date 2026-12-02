import { expect, type Page, test } from '@playwright/test';
import { API_ORIGIN, createE2eAccounts, sessionCookie } from '../support/accounts';

// Roadmap S-21: the monthly alert summary switch on /account in a real browser against the real
// API. A new account has it on; every change is saved at once (PUT /account/settings) and comes
// back after a reload. The loading and saving states, the failed save and the read error are
// covered by the component test; the default, the refusals and the isolation of accounts by the
// API e2e tests. Here the whole path and the panel at three widths.
const accounts = createE2eAccounts({ addressPrefix: 'e2e-browser-account-settings-' });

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

function notificationsSwitch(page: Page) {
  return page.getByRole('switch', { name: 'Powiadomienia mailowe', exact: true });
}

// Clicks the switch and waits for its PUT, which must succeed with the clicked value.
async function toggleAndSave(page: Page, expected: boolean): Promise<void> {
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        response.url() === `${API_ORIGIN}/account/settings`,
    ),
    notificationsSwitch(page).click(),
  ]);
  expect(saved.status()).toBe(200);
  expect(saved.request().postDataJSON()).toStrictEqual({ alertSummaryEmails: expected });
  await expect(page.getByRole('status').filter({ hasText: 'Zapisano.' })).toBeVisible();
}

test('the alert summary switch is on for a new account and keeps every change after a reload', async ({
  context,
  page,
}) => {
  const account = await accounts.newAccount();
  const token = await accounts.sessionFor(account);

  await context.addCookies([sessionCookie(token)]);
  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'Powiadomienia', exact: true })).toBeVisible();
  const toggle = notificationsSwitch(page);
  // Enabled only once the settings are read, so the checked state below is the stored one.
  await expect(toggle).toBeEnabled();
  await expect(toggle).toBeChecked();

  await toggleAndSave(page, false);
  await expect(toggle).not.toBeChecked();
  await page.reload();
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();

  await toggleAndSave(page, true);
  await expect(toggle).toBeChecked();
  await page.reload();
  await expect(toggle).toBeEnabled();
  await expect(toggle).toBeChecked();
});

// lessons.md: three widths. The notifications panel stands above the deletion, the switch and its
// hint inside it, and the page never scrolls sideways.
for (const width of [390, 900, 1400]) {
  test(`the notifications panel fits /account at ${width}px`, async ({
    context,
    page,
  }, testInfo) => {
    const account = await accounts.newAccount();
    const token = await accounts.sessionFor(account);

    await page.setViewportSize({ width, height: 900 });
    await context.addCookies([sessionCookie(token)]);
    await page.goto('/account');
    const notifications = page.getByRole('region', { name: 'Powiadomienia', exact: true });
    const deletion = page.getByRole('region', { name: 'Usuń konto', exact: true });
    await expect(notificationsSwitch(page)).toBeEnabled();

    const panelBox = await notifications.boundingBox();
    const deletionBox = await deletion.boundingBox();
    const switchBox = await notificationsSwitch(page).boundingBox();
    const hintBox = await notifications
      .getByText('Raz w miesiącu, na początku miesiąca')
      .boundingBox();
    expect(panelBox).not.toBeNull();
    expect(deletionBox).not.toBeNull();
    expect(switchBox).not.toBeNull();
    expect(hintBox).not.toBeNull();
    if (panelBox !== null && deletionBox !== null) {
      expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(deletionBox.y);
    }
    for (const box of [switchBox, hintBox]) {
      if (box !== null && panelBox !== null) {
        expect(box.x).toBeGreaterThanOrEqual(panelBox.x);
        expect(box.x + box.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
      }
    }
    if (switchBox !== null && hintBox !== null) {
      expect(hintBox.y).toBeGreaterThanOrEqual(switchBox.y + switchBox.height - 1);
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // After a save, with the "Zapisano." message in the panel.
    await toggleAndSave(page, false);
    await page.screenshot({ path: testInfo.outputPath(`account-${width}.png`) });
  });
}
