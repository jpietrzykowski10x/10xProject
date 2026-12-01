import { DEFAULT_CATEGORIES } from '../../src/subscriptions/default-categories.js';
import type {
  BudgetForecastResponse,
  CategoryResponse,
  SubscriptionResponse,
} from '../../src/subscriptions/subscription.types.js';
import { createE2eApp } from '../support/e2e-app.js';
import { subscriptionBody, subscriptionRequests } from './subscriptions-e2e.js';

const STREAMING_ID = DEFAULT_CATEGORIES[0].id;
const MUZYKA_ID = DEFAULT_CATEGORIES[1].id;

// The query of the form: a monthly active subscription in Streaming unless a test says otherwise.
const forecastQuery = (
  overrides: Record<string, string> = {},
): Record<string, string> => ({
  categoryId: STREAMING_ID,
  amount: '10.00',
  billingCycle: 'monthly',
  status: 'active',
  ...overrides,
});

describe('Subscriptions — budget forecast (e2e)', () => {
  // Runs against the database from .env (locally the dev database, in CI the C.UTF-8 database of
  // the backend-e2e job). Every row these tests create hangs off a recognisable address and is
  // removed at the end.
  const e2e = createE2eApp({ addressPrefix: 'e2e-subscriptions-forecast-' });
  const { http, signIn, twoAccounts } = e2e;
  const { postSubscription, postCategory, putBudget } =
    subscriptionRequests(e2e);

  const forecast = (cookie: string, query: Record<string, string>) =>
    http().get('/subscriptions/forecast').query(query).set('Cookie', cookie);

  const getForecast = async (cookie: string, query: Record<string, string>) =>
    (
      await forecast(cookie, query)
        .expect(200)
        .expect('Cache-Control', 'no-store')
    ).body as BudgetForecastResponse;

  beforeAll(() => e2e.start());

  afterAll(() => e2e.close());

  it('gives no forecast without limits', async () => {
    const { cookie } = await signIn();

    expect(await getForecast(cookie, forecastQuery())).toEqual({
      overall: null,
      category: null,
      budgetWarningPercent: '80.00',
      budgetAlarmPercent: '100.00',
    });
  });

  // S-20: the forecast uses the account's thresholds and gives them back for the form's text.
  // 85 zł counted plus 10 zł from the form = 95 of 100 zł: over the alarm threshold of 90%.
  it('forecasts by the account thresholds and gives them back', async () => {
    const { cookie } = await signIn();
    await postSubscription(
      cookie,
      subscriptionBody({ categoryId: STREAMING_ID, amount: 85 }),
    ).expect(201);
    await putBudget(cookie, {
      monthlyLimit: 100,
      budgetWarningPercent: 60,
      budgetAlarmPercent: 90,
      categories: [{ categoryId: STREAMING_ID, monthlyLimit: 100 }],
    }).expect(200);

    expect(await getForecast(cookie, forecastQuery())).toEqual({
      overall: {
        limit: '100.00',
        monthlyAfter: '95.00',
        alert: 'alarm',
        overBy: '0.00',
      },
      category: {
        limit: '100.00',
        monthlyAfter: '95.00',
        alert: 'alarm',
        overBy: '0.00',
      },
      budgetWarningPercent: '60.00',
      budgetAlarmPercent: '90.00',
    });
  });

  // The oracle is the S-19 plan (phase 3): 150 zł counted (Streaming 100, Muzyka 50) under an
  // overall limit of 200 zł and a Streaming limit of 100 zł.
  it('forecasts both limits after the save, reached and exceeded', async () => {
    const { cookie } = await signIn();
    await postSubscription(
      cookie,
      subscriptionBody({ categoryId: STREAMING_ID, amount: 100 }),
    ).expect(201);
    await postSubscription(
      cookie,
      subscriptionBody({ categoryId: MUZYKA_ID, amount: 50 }),
    ).expect(201);
    await putBudget(cookie, {
      monthlyLimit: 200,
      categories: [{ categoryId: STREAMING_ID, monthlyLimit: 100 }],
    }).expect(200);

    expect(
      await getForecast(cookie, forecastQuery({ amount: '50.00' })),
    ).toEqual({
      overall: {
        limit: '200.00',
        monthlyAfter: '200.00',
        alert: 'reached',
        overBy: '0.00',
      },
      category: {
        limit: '100.00',
        monthlyAfter: '150.00',
        alert: 'exceeded',
        overBy: '50.00',
      },
      budgetWarningPercent: '80.00',
      budgetAlarmPercent: '100.00',
    });
  });

  it('leaves the edited subscription out of the sums', async () => {
    const { cookie } = await signIn();
    const edited = (
      await postSubscription(
        cookie,
        subscriptionBody({ categoryId: STREAMING_ID, amount: 80 }),
      ).expect(201)
    ).body as SubscriptionResponse;
    await putBudget(cookie, { monthlyLimit: 100 }).expect(200);

    // Raised from 80 to 81 zł: the sum after the save is 81, not 80 + 81.
    const result = await getForecast(
      cookie,
      forecastQuery({ amount: '81.00', subscriptionId: edited.id }),
    );

    expect(result.overall).toMatchObject({
      monthlyAfter: '81.00',
      alert: 'near',
    });
  });

  it('moves the amount of an edited subscription to the limit of its new category', async () => {
    const { cookie } = await signIn();
    const edited = (
      await postSubscription(
        cookie,
        subscriptionBody({ categoryId: STREAMING_ID, amount: 80 }),
      ).expect(201)
    ).body as SubscriptionResponse;
    await putBudget(cookie, {
      categories: [
        { categoryId: STREAMING_ID, monthlyLimit: 100 },
        { categoryId: MUZYKA_ID, monthlyLimit: 50 },
      ],
    }).expect(200);

    // Moved from Streaming to Muzyka: the 80 zł now count only towards the Muzyka limit.
    const moved = await getForecast(
      cookie,
      forecastQuery({
        categoryId: MUZYKA_ID,
        amount: '80.00',
        subscriptionId: edited.id,
      }),
    );

    expect(moved.category).toEqual({
      limit: '50.00',
      monthlyAfter: '80.00',
      alert: 'exceeded',
      overBy: '30.00',
    });
    expect(moved.overall).toBeNull();
  });

  it('neither leaves out nor reveals a subscription or a category of another account', async () => {
    const { owner, other } = await twoAccounts();
    const foreign = (
      await postSubscription(
        owner.cookie,
        subscriptionBody({ categoryId: STREAMING_ID, amount: 30 }),
      ).expect(201)
    ).body as SubscriptionResponse;
    const foreignCategory = (
      await postCategory(owner.cookie, 'Praca').expect(201)
    ).body as CategoryResponse;
    await postSubscription(
      other.cookie,
      subscriptionBody({ categoryId: STREAMING_ID, amount: 20 }),
    ).expect(201);
    await putBudget(other.cookie, { monthlyLimit: 100 }).expect(200);

    const withForeignId = await getForecast(
      other.cookie,
      forecastQuery({ subscriptionId: foreign.id }),
    );
    // Only the other account's 20 zł plus the 10 zł of the form.
    expect(withForeignId.overall).toMatchObject({ monthlyAfter: '30.00' });

    const withForeignCategory = await getForecast(
      other.cookie,
      forecastQuery({ categoryId: foreignCategory.id }),
    );
    expect(withForeignCategory.category).toBeNull();
    expect(withForeignCategory.overall).toMatchObject({
      monthlyAfter: '30.00',
    });
  });

  it.each([
    ['an amount that is not a number', { amount: 'abc' }],
    ['an amount with three decimals', { amount: '1.234' }],
    ['an unknown status', { status: 'paused' }],
    ['a category that is not a UUID', { categoryId: 'streaming' }],
    ['an unknown parameter', { userId: STREAMING_ID }],
  ])('refuses %s with 400', async (_case, overrides) => {
    const { cookie } = await signIn();

    await forecast(cookie, forecastQuery(overrides)).expect(400);
  });

  it('answers 401 without a session', async () => {
    await http()
      .get('/subscriptions/forecast')
      .query(forecastQuery())
      .expect(401);
  });
});
