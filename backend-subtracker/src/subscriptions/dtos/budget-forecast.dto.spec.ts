// @Type() reads design-time metadata; in the app Nest loads this polyfill.
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BudgetForecastDto } from './budget-forecast.dto.js';

const CATEGORY_ID = '8312d1ba-9f14-4fe2-b611-ebd2538c2721';
const SUBSCRIPTION_ID = '0d6e5c1a-2b3f-4a5e-9c7d-1e2f3a4b5c6d';

// Query values as the request carries them (strings), with the options of the global
// ValidationPipe (app.module.ts).
async function parse(query: Record<string, string>) {
  const dto = plainToInstance(BudgetForecastDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { dto, failed: errors.map((error) => error.property) };
}

const VALID = {
  categoryId: CATEGORY_ID,
  amount: '12.50',
  billingCycle: 'monthly',
  status: 'active',
};

// The oracle is the S-19 plan (phase 3): the forecast takes what a save takes (CreateSubscriptionDto).
describe('BudgetForecastDto', () => {
  it('reads the amount of the query as a number, with or without the edited subscription', async () => {
    const { dto, failed } = await parse({
      ...VALID,
      subscriptionId: SUBSCRIPTION_ID,
    });

    expect(failed).toEqual([]);
    expect(dto.amount).toBe(12.5);
    expect(dto.subscriptionId).toBe(SUBSCRIPTION_ID);
    expect((await parse(VALID)).failed).toEqual([]);
  });

  it.each([
    ['amount', { amount: '1.234' }],
    ['amount', { amount: '100000' }],
    ['amount', { amount: '-1' }],
    ['amount', { amount: 'abc' }],
    ['categoryId', { categoryId: 'streaming' }],
    ['billingCycle', { billingCycle: 'weekly' }],
    ['status', { status: 'paused' }],
    ['subscriptionId', { subscriptionId: '42' }],
    ['userId', { userId: CATEGORY_ID }],
  ])('refuses %s in %j', async (property, overrides) => {
    const { failed } = await parse({ ...VALID, ...overrides });

    expect(failed).toEqual([property]);
  });
});
