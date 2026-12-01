import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { API_ORIGIN, createE2eAccounts, SESSION_COOKIE, sessionCookie } from '../support/accounts';
import {
  createCategoryThroughApi,
  createSubscriptionThroughApi,
  futureDay,
} from '../support/subscriptions';

// Risk: #7 (the add form works end to end) — context/foundation/test-plan.md §2; S-19 (FR-012).
// The budget forecast in a real browser against the real API: while the amount is typed the form
// says the state of the limit after the save, orange from 80% up to exactly the limit and red above
// it, the save is never blocked and the alert after the save agrees; an edit that lowers the amount
// too little still warns. The texts and the rules in detail are covered by the component and API
// tests; here the whole path (debounce, request, answer, rendering) and the layout at three widths.
const accounts = createE2eAccounts({ addressPrefix: 'e2e-browser-forecast-' });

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

async function putBudget(
  request: APIRequestContext,
  token: string,
  data: Record<string, unknown>,
): Promise<void> {
  const saved = await request.put(`${API_ORIGIN}/budget`, {
    headers: { Cookie: `${SESSION_COOKIE}=${token}` },
    data,
  });
  expect(saved.status()).toBe(200);
}

async function openAddForm(page: Page, categoryName: string | null = null): Promise<void> {
  await page
    .getByRole('button', { name: 'Dodaj subskrypcję', exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByRole('region', { name: 'Nowa subskrypcja' })
    .getByRole('combobox', { name: 'Kategoria' })
    .click();
  const options = page.getByRole('option').filter({ hasNotText: 'Dodaj własną' });
  await (
    categoryName === null
      ? options.first()
      : page.getByRole('option', { name: categoryName, exact: true })
  ).click();
}

// The add form; the list next to it has its own "Kategoria" and "Status" filters.
function addForm(page: Page) {
  return page.getByRole('region', { name: 'Nowa subskrypcja' });
}

function forecastNote(page: Page, text: string | RegExp) {
  return page.locator('.form__forecast').filter({ hasText: text });
}

test('the form forecasts the overall limit while the amount is typed and the save agrees', async ({
  context,
  page,
  request,
}) => {
  const stamp = Date.now();
  const name = `E2E forecast ${stamp}`;
  const account = await accounts.newAccount();
  const token = await accounts.sessionFor(account);
  // 150 of 200 zł spent before the form.
  await createSubscriptionThroughApi(request, token, `E2E forecast base ${stamp}`, {
    amount: 150,
  });
  await putBudget(request, token, { monthlyLimit: 200 });

  await context.addCookies([sessionCookie(token)]);
  await page.goto('/subscriptions');
  await openAddForm(page);
  const amount = page.getByRole('textbox', { name: 'Kwota w PLN' });

  // 4.4: 170 of 200 is 85% (orange), exactly 200 is 100% (still orange), 200,01 is red.
  await amount.fill('20,00');
  await expect(
    forecastNote(page, 'Po zapisie wykorzystasz 85% limitu całościowego'),
  ).toHaveAttribute('data-warning', 'reached');
  await amount.fill('50,00');
  await expect(
    forecastNote(page, 'Po zapisie wykorzystasz 100% limitu całościowego'),
  ).toHaveAttribute('data-warning', 'reached');
  await amount.fill('50,01');
  await expect(
    forecastNote(page, /Po zapisie przekroczysz limit całościowy o 0,01/),
  ).toHaveAttribute('data-warning', 'exceeded');

  // 4.6: a yearly 50,01 is 4,17 a month (154,17 of 200 = 77%), a cancelled one costs nothing:
  // no forecast in either case.
  await page.getByRole('radio', { name: 'Rok', exact: true }).click();
  await expect(page.locator('.form__forecast')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Miesiąc', exact: true }).click();
  await expect(forecastNote(page, /przekroczysz/)).toHaveCount(1);
  await addForm(page).getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Anulowana', exact: true }).click();
  await expect(page.locator('.form__forecast')).toHaveCount(0);
  await addForm(page).getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Aktywna', exact: true }).click();
  await expect(forecastNote(page, /przekroczysz/)).toHaveCount(1);

  // The forecast never blocks the save; the alert after it says the same.
  await amount.fill('60,00');
  await expect(forecastNote(page, /przekroczysz limit całościowy o 10,00/)).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(name);
  await page.getByRole('combobox', { name: 'Forma płatności' }).click();
  await page.getByRole('option', { name: 'BLIK', exact: true }).click();
  await page.getByRole('textbox', { name: 'Następne rozliczenie' }).fill(futureDay().polish);
  await page.getByRole('button', { name: 'Zapisz subskrypcję', exact: true }).click();
  const list = page.getByRole('region', { name: 'Lista subskrypcji', exact: true });
  await expect(list.getByText(name)).toBeVisible();
  await expect(
    page.getByText('Przekroczono limit').filter({ visible: true }).first(),
  ).toBeVisible();

  // 4.5: lowering 60 to 55 zł is not enough (205 of 200): the edit still warns, with 5 zł.
  await page.getByRole('button', { name: `Edytuj ${name}`, exact: true }).click();
  await expect(forecastNote(page, /przekroczysz limit całościowy o 10,00/)).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Kwota w PLN' }).fill('55,00');
  await expect(forecastNote(page, /przekroczysz limit całościowy o 5,00/)).toHaveAttribute(
    'data-warning',
    'exceeded',
  );
});

// 4.7 (lessons.md: three widths, the longest realistic text): both notes at once with a long
// category name fit the form; the page never scrolls sideways.
for (const width of [390, 900, 1400]) {
  test(`two forecast notes with a long category name fit the form at ${width}px`, async ({
    context,
    page,
    request,
  }, testInfo) => {
    const stamp = Date.now();
    const account = await accounts.newAccount();
    const token = await accounts.sessionFor(account);
    const categoryName = `Bardzo długa kategoria subskrypcji ${String(stamp).slice(-8)}`;
    const categoryId = await createCategoryThroughApi(request, token, categoryName);
    await createSubscriptionThroughApi(request, token, `E2E forecast wide ${stamp}`, {
      categoryId,
      amount: 90,
    });
    await putBudget(request, token, {
      monthlyLimit: 100,
      categories: [{ categoryId, monthlyLimit: 95 }],
    });

    await page.setViewportSize({ width, height: 900 });
    await context.addCookies([sessionCookie(token)]);
    await page.goto('/subscriptions');
    await openAddForm(page, categoryName);
    await page.getByRole('textbox', { name: 'Kwota w PLN' }).fill('20,00');

    const notes = page.locator('.form__forecast');
    await expect(notes).toHaveCount(2);
    await expect(notes.nth(1)).toContainText(categoryName);
    const form = await page.locator('app-subscription-form').boundingBox();
    for (const box of [await notes.nth(0).boundingBox(), await notes.nth(1).boundingBox()]) {
      expect(box).not.toBeNull();
      expect(form).not.toBeNull();
      if (box !== null && form !== null) {
        expect(box.x).toBeGreaterThanOrEqual(form.x);
        expect(box.x + box.width).toBeLessThanOrEqual(form.x + form.width + 1);
      }
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    // The save button sticks to the bottom on the phone: with the form scrolled to its end, as the
    // user scrolls it, the last note stands above the button, not under it.
    await notes.nth(1).evaluate((element) => {
      for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
        if (parent.scrollHeight > parent.clientHeight) {
          parent.scrollTop = parent.scrollHeight;
        }
      }
    });
    const note = await notes.nth(1).boundingBox();
    const actions = await page.locator('.form__actions').boundingBox();
    expect(note).not.toBeNull();
    expect(actions).not.toBeNull();
    if (note !== null && actions !== null) {
      expect(note.y + note.height).toBeLessThanOrEqual(actions.y + 1);
    }
    await page.screenshot({ path: testInfo.outputPath(`forecast-${width}.png`) });
  });
}
