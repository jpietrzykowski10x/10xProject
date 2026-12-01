import { expect, type Page, type Request, test } from '@playwright/test';
import { API_ORIGIN, createE2eAccounts, sessionCookie } from '../support/accounts';
import { createCategoryThroughApi, createSubscriptionThroughApi } from '../support/subscriptions';

// Roadmap S-20 (FR-017, FR-011): the account's limit alert thresholds in a real browser against the
// real API. Thresholds set on /budget move the alert of the overall limit: above the alarm
// threshold the dashboard shows the red "Przekroczono próg alarmowy" and the add form forecasts it
// with the threshold; a pair with the warning not below the alarm never leaves the page. The rule
// on its boundaries, the validation of the pair and the texts in detail are covered by the API and
// component tests; here the whole path (form, save, totals, forecast) and the panel at three widths.
const accounts = createE2eAccounts({ addressPrefix: 'e2e-browser-thresholds-' });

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

function isBudgetPut(request: Request): boolean {
  return request.method() === 'PUT' && request.url() === `${API_ORIGIN}/budget`;
}

function thresholdsPanel(page: Page) {
  return page.getByRole('group', { name: 'Progi alertu limitu', exact: true });
}

function forecastNote(page: Page, text: string | RegExp) {
  return page.locator('.form__forecast').filter({ hasText: text });
}

test('thresholds set on /budget turn the overall limit red above the alarm threshold', async ({
  context,
  page,
  request,
}) => {
  const stamp = Date.now();
  const account = await accounts.newAccount();
  const token = await accounts.sessionFor(account);

  await context.addCookies([sessionCookie(token)]);
  await page.goto('/budget');
  const warning = page.getByRole('textbox', { name: 'Próg ostrzeżenia (%)' });
  const alarm = page.getByRole('textbox', { name: 'Próg alarmowy (%)' });
  const save = page.getByRole('button', { name: 'Zapisz', exact: true });

  // 1. The overall limit of 100 zł and the thresholds 60 / 90 go in one save.
  await page.getByRole('textbox', { name: 'Miesięczny limit całościowy (zł)' }).fill('100');
  await warning.fill('60');
  await alarm.fill('90');
  const [saved] = await Promise.all([
    page.waitForResponse((response) => isBudgetPut(response.request())),
    save.click(),
  ]);
  expect(saved.status()).toBe(200);
  expect(saved.request().postDataJSON()).toMatchObject({
    monthlyLimit: 100,
    budgetWarningPercent: 60,
    budgetAlarmPercent: 90,
  });
  await expect(
    page.getByRole('status').filter({ hasText: 'Zapisano ustawienia budżetu.' }),
  ).toBeVisible();

  // 2. A warning threshold not below the alarm one: the error at the field, nothing sent.
  const puts: Request[] = [];
  page.on('request', (sent) => {
    if (isBudgetPut(sent)) {
      puts.push(sent);
    }
  });
  await warning.fill('90');
  await save.click();
  await expect(page.getByText('Próg ostrzeżenia musi być niższy niż próg alarmowy.')).toBeVisible();
  await expect(warning).toHaveAttribute('aria-invalid', 'true');
  expect(puts).toHaveLength(0);

  // The saved pair comes back from the API.
  await page.reload();
  await expect(warning).toHaveValue(/^60/);
  await expect(alarm).toHaveValue(/^90/);

  // 3. 95 of 100 zł is above 90%, still within the limit: the alarm state, red.
  await createSubscriptionThroughApi(request, token, `E2E thresholds ${stamp}`, { amount: 95 });
  await page.goto('/dashboard');
  const overall = page.locator('.dashboard__budget');
  await expect(overall).toHaveAttribute('data-alert', 'alarm');
  await expect(overall.locator('.dashboard__budget-note')).toHaveText('Przekroczono próg alarmowy');
  await expect(overall.locator('app-duplicate-warning-icon')).toHaveAttribute(
    'data-warning',
    'exceeded',
  );

  // 4. The add form: 98 of 100 zł is the alarm with the threshold, 105 is over the limit.
  await page.goto('/subscriptions');
  await page
    .getByRole('button', { name: 'Dodaj subskrypcję', exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByRole('region', { name: 'Nowa subskrypcja' })
    .getByRole('combobox', { name: 'Kategoria' })
    .click();
  await page.getByRole('option').filter({ hasNotText: 'Dodaj własną' }).first().click();
  const amount = page.getByRole('textbox', { name: 'Kwota w PLN' });
  await amount.fill('3,00');
  await expect(
    forecastNote(page, 'Po zapisie przekroczysz próg alarmowy (90%) limitu całościowego'),
  ).toHaveAttribute('data-warning', 'exceeded');
  await amount.fill('10,00');
  // "5,00 zł" with a no-break space before the currency.
  await expect(forecastNote(page, /przekroczysz limit całościowy o 5,00/)).toHaveAttribute(
    'data-warning',
    'exceeded',
  );
  await expect(page.locator('.form__forecast')).toHaveCount(1);
});

// lessons.md: three widths, the longest realistic text. The thresholds panel stands between the
// defaults and the category list, its fields inside it, and the page never scrolls sideways.
for (const width of [390, 900, 1400]) {
  test(`the thresholds panel with a long category name fits /budget at ${width}px`, async ({
    context,
    page,
    request,
  }, testInfo) => {
    const account = await accounts.newAccount();
    const token = await accounts.sessionFor(account);
    // 50 characters, the longest name a category can have.
    const categoryName = `Bardzo długa kategoria subskrypcji rodzinnych ${String(Date.now()).slice(-4)}`;
    await createCategoryThroughApi(request, token, categoryName);

    await page.setViewportSize({ width, height: 900 });
    await context.addCookies([sessionCookie(token)]);
    await page.goto('/budget');
    const panel = thresholdsPanel(page);
    const categoryRow = page.getByRole('group', { name: categoryName, exact: true });
    await expect(panel).toBeVisible();
    await expect(categoryRow).toBeVisible();

    // Order: the defaults panel, the thresholds, then the categories.
    const defaults = page.locator('.budget__box').filter({
      has: page.getByRole('textbox', { name: 'Domyślny próg ilościowy dla kategorii' }),
    });
    const categories = page.locator('.budget__fieldset');
    const defaultsBox = await defaults.boundingBox();
    const panelBox = await panel.boundingBox();
    const categoriesBox = await categories.boundingBox();
    expect(defaultsBox).not.toBeNull();
    expect(panelBox).not.toBeNull();
    expect(categoriesBox).not.toBeNull();
    if (defaultsBox !== null && panelBox !== null && categoriesBox !== null) {
      expect(defaultsBox.y + defaultsBox.height).toBeLessThanOrEqual(panelBox.y);
      expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(categoriesBox.y);
    }

    // Both fields inside the panel; side by side from 840px, one under the other below it.
    const fields = [
      await panel.getByRole('textbox', { name: 'Próg ostrzeżenia (%)' }).boundingBox(),
      await panel.getByRole('textbox', { name: 'Próg alarmowy (%)' }).boundingBox(),
    ];
    for (const box of fields) {
      expect(box).not.toBeNull();
      if (box !== null && panelBox !== null) {
        expect(box.x).toBeGreaterThanOrEqual(panelBox.x);
        expect(box.x + box.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
      }
    }
    const [warningBox, alarmBox] = fields;
    if (warningBox !== null && alarmBox !== null) {
      if (width >= 840) {
        expect(Math.abs(warningBox.y - alarmBox.y)).toBeLessThanOrEqual(1);
      } else {
        expect(alarmBox.y).toBeGreaterThan(warningBox.y + warningBox.height);
      }
    }

    // The long name stays inside the list.
    const nameBox = await categoryRow.locator('.budget__category-name').boundingBox();
    expect(nameBox).not.toBeNull();
    if (nameBox !== null && categoriesBox !== null) {
      expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(
        categoriesBox.x + categoriesBox.width + 1,
      );
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // The panel in the middle of the view, then the long name (the page scrolls in its region).
    await panel.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: testInfo.outputPath(`thresholds-${width}.png`) });
    await categoryRow.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: testInfo.outputPath(`thresholds-${width}-category.png`) });
  });
}
