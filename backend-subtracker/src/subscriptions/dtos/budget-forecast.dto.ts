import { Type } from 'class-transformer';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { IsAmount } from '../../shared/validation/amount.js';
import {
  AMOUNT_MAX,
  BillingCycle,
  SubscriptionStatus,
} from '../subscription.types.js';

// GET /subscriptions/forecast?categoryId=&amount=&billingCycle=&status=[&subscriptionId=] (S-19):
// the fields of the form that change the sums, with the rules of POST/PUT /subscriptions (the same
// range and two decimals for the amount, the same enums). A query value arrives as a string, so the
// amount goes through @Type(() => Number) before IsAmount; that also lets through strings Number()
// reads ("" as 0, "1e2" as 100), harmless here because nothing is written and the form sends only
// amounts its own validator took. `subscriptionId` is the subscription being edited; one of
// another account (or none at all) is not refused here, the query is scoped to the account.
export class BudgetForecastDto {
  @IsUUID()
  categoryId: string;

  @Type(() => Number)
  @IsAmount(AMOUNT_MAX)
  amount: number;

  @IsEnum(BillingCycle)
  billingCycle: BillingCycle;

  @IsEnum(SubscriptionStatus)
  status: SubscriptionStatus;

  @IsOptional()
  @IsUUID()
  subscriptionId?: string;
}
