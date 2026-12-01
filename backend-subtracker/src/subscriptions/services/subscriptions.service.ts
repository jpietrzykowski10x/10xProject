import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Repository,
  type QueryDeepPartialEntity,
  type SelectQueryBuilder,
} from 'typeorm';
import type { BudgetForecastDto } from '../dtos/budget-forecast.dto.js';
import type { CreateSubscriptionDto } from '../dtos/create-subscription.dto.js';
import type { ListSubscriptionsDto } from '../dtos/list-subscriptions.dto.js';
import { budgetForecast } from '../budget-forecast.js';
import { COUNTED_STATUSES, costTotals } from '../cost-totals.js';
import type { Category } from '../entities/category.entity.js';
import { isForeignKeyViolation } from '../../shared/database/foreign-key-violation.js';
import { withDenial } from '../../shared/logging/denial.js';
import {
  Subscription,
  SUBSCRIPTION_CATEGORY_FK,
} from '../entities/subscription.entity.js';
import {
  CANCELLABLE_STATUSES,
  CANCELLED_STATUS,
  RESUMABLE_STATUSES,
  RESUMED_STATUS,
} from '../subscription-lifecycle.js';
import {
  unusableCategory,
  WRONG_STATUS_DENIAL,
} from '../subscription-denials.js';
import { subscriptionOrder } from '../subscription-order.js';
import {
  type BudgetForecastResponse,
  type CostTotalsResponse,
  type SubscriptionPageResponse,
  SubscriptionSort,
  type SubscriptionResponse,
  SubscriptionStatus,
} from '../subscription.types.js';
import { BudgetService } from './budget.service.js';
import { CategoriesService, toCategoryResponse } from './categories.service.js';

const LIST_ALIAS = 'subscription';

// The same for another account's id and for an id no row has.
const NOT_FOUND_MESSAGE = 'Subscription not found';

const UNUSABLE_CATEGORY_MESSAGE = 'categoryId does not name a usable category';

// An action (cancel, resume) on a subscription whose status does not allow it.
const WRONG_STATUS_MESSAGE =
  'The subscription status does not allow this action';

type SubscriptionFields = Pick<
  Subscription,
  | 'categoryId'
  | 'name'
  | 'amount'
  | 'billingCycle'
  | 'paymentMethod'
  | 'status'
  | 'trialEndDate'
  | 'nextBillingDate'
>;

// The columns a create or an edit writes from the request, the amount already in the
// numeric(10,2) form the list reads back ("43.00").
function subscriptionFields(
  dto: CreateSubscriptionDto,
  category: Category,
): SubscriptionFields {
  return {
    categoryId: category.id,
    name: dto.name,
    amount: dto.amount.toFixed(2),
    billingCycle: dto.billingCycle,
    paymentMethod: dto.paymentMethod,
    status: dto.status,
    trialEndDate:
      dto.status === SubscriptionStatus.TRIAL
        ? (dto.trialEndDate ?? null)
        : null,
    nextBillingDate: dto.nextBillingDate,
  };
}

function toSubscriptionResponse(
  subscription: Subscription,
  category: Category,
): SubscriptionResponse {
  return {
    id: subscription.id,
    name: subscription.name,
    category: toCategoryResponse(category),
    amount: subscription.amount,
    billingCycle: subscription.billingCycle,
    paymentMethod: subscription.paymentMethod,
    status: subscription.status,
    trialEndDate: subscription.trialEndDate,
    nextBillingDate: subscription.nextBillingDate,
    createdAt: subscription.createdAt,
  };
}

// Every query is scoped to the current user; userId never comes from the request body.
@Injectable()
export class SubscriptionsService {
  constructor(
    @InjectRepository(Subscription)
    private readonly subscriptions: Repository<Subscription>,
    private readonly categories: CategoriesService,
    private readonly budget: BudgetService,
  ) {}

  // The whole list of the account, for the admin's account view.
  async list(
    userId: string,
    sort: SubscriptionSort = SubscriptionSort.STATUS_THEN_DATE,
  ): Promise<SubscriptionResponse[]> {
    const rows = await this.listQuery(userId, sort).getMany();
    return rows.map((row) => toSubscriptionResponse(row, row.category));
  }

  // GET /subscriptions: one page of the account's list with its filters. A category of another
  // account or an unknown one finds nothing, since the query stays scoped to the account.
  async page(
    userId: string,
    query: ListSubscriptionsDto,
  ): Promise<SubscriptionPageResponse> {
    const { sort, category, status, page, pageSize } = query;
    const builder = this.listQuery(userId, sort);
    if (category !== undefined) {
      builder.andWhere('category.id = :category', { category });
    }
    if (status !== undefined) {
      builder.andWhere(`${LIST_ALIAS}.status = :status`, { status });
    }
    // offset/limit, not skip/take: the only join is many-to-one, so every row of the result is one
    // subscription, and skip/take would wrap the query in a DISTINCT subquery that does not keep
    // ORDER BY terms written as expressions. The count query drops the limit and the order.
    const [rows, total] = await builder
      .offset((page - 1) * pageSize)
      .limit(pageSize)
      .getManyAndCount();
    return {
      items: rows.map((row) => toSubscriptionResponse(row, row.category)),
      total,
      page,
      pageSize,
    };
  }

  private listQuery(
    userId: string,
    sort: SubscriptionSort,
  ): SelectQueryBuilder<Subscription> {
    const query = this.subscriptions
      .createQueryBuilder(LIST_ALIAS)
      .innerJoinAndSelect(`${LIST_ALIAS}.category`, 'category')
      .where(`${LIST_ALIAS}.userId = :userId`, { userId });
    for (const term of subscriptionOrder(sort, LIST_ALIAS)) {
      query.addOrderBy(term.expression, term.direction);
    }
    return query;
  }

  // Summed in JS on whole grosze (cost-totals.ts); SQL only picks the counted rows of the account,
  // so there is no SUM and no ORDER BY here. The duplicate warnings and limit alerts are worked out
  // on every read from the user's budget settings, so no warning or alert state is stored.
  async totals(userId: string): Promise<CostTotalsResponse> {
    const [rows, settings] = await Promise.all([
      this.subscriptions
        .createQueryBuilder(LIST_ALIAS)
        .innerJoinAndSelect(`${LIST_ALIAS}.category`, 'category')
        .where(`${LIST_ALIAS}.userId = :userId`, { userId })
        .andWhere(`${LIST_ALIAS}.status IN (:...statuses)`, {
          statuses: COUNTED_STATUSES,
        })
        .getMany(),
      this.budget.budgetSettings(userId),
    ]);
    return costTotals(
      rows.map((row) => ({
        amount: row.amount,
        billingCycle: row.billingCycle,
        category: toCategoryResponse(row.category),
      })),
      settings,
    );
  }

  // S-19: the state of the limits after the save the form describes. The counted rows of the
  // account, without the edited one (matched by id and the account, so another account's id leaves
  // nothing out), go into budgetForecast with the form's values. A category the account cannot use
  // gets no category forecast; the save itself will refuse it. Nothing is written.
  async forecast(
    userId: string,
    dto: BudgetForecastDto,
  ): Promise<BudgetForecastResponse> {
    const query = this.subscriptions
      .createQueryBuilder(LIST_ALIAS)
      .select([
        `${LIST_ALIAS}.amount`,
        `${LIST_ALIAS}.billingCycle`,
        `${LIST_ALIAS}.categoryId`,
      ])
      .where(`${LIST_ALIAS}.userId = :userId`, { userId })
      .andWhere(`${LIST_ALIAS}.status IN (:...statuses)`, {
        statuses: COUNTED_STATUSES,
      });
    if (dto.subscriptionId !== undefined) {
      query.andWhere(`${LIST_ALIAS}.id <> :subscriptionId`, {
        subscriptionId: dto.subscriptionId,
      });
    }
    const [rows, settings, unusable] = await Promise.all([
      query.getMany(),
      this.budget.budgetSettings(userId),
      this.categories.firstUnusable(userId, [dto.categoryId]),
    ]);
    return budgetForecast(rows, settings, {
      categoryId: unusable === undefined ? dto.categoryId : null,
      amount: dto.amount.toFixed(2),
      billingCycle: dto.billingCycle,
      status: dto.status,
    });
  }

  async create(
    userId: string,
    dto: CreateSubscriptionDto,
  ): Promise<SubscriptionResponse> {
    const category = await this.usableCategory(userId, dto.categoryId);

    // save() fills id and createdAt from RETURNING; the rest is what was written.
    const saved = await refuseDeletedCategory(category.id, () =>
      this.subscriptions.save(
        this.subscriptions.create({
          userId,
          ...subscriptionFields(dto, category),
        }),
      ),
    );
    return toSubscriptionResponse(saved, category);
  }

  // Replaces every field the request sets; userId and createdAt never change.
  async update(
    userId: string,
    id: string,
    dto: CreateSubscriptionDto,
  ): Promise<SubscriptionResponse> {
    const subscription = await this.subscriptions.findOneBy({ id, userId });
    if (subscription === null) {
      throw new NotFoundException(NOT_FOUND_MESSAGE);
    }
    const category = await this.usableCategory(userId, dto.categoryId);

    // update(), not save(): save() would INSERT the row again if a DELETE (e.g. from another
    // tab) removed it after the read above.
    const fields = subscriptionFields(dto, category);
    const result = await refuseDeletedCategory(category.id, () =>
      this.subscriptions.update({ id, userId }, fields),
    );
    if (!result.affected) {
      throw new NotFoundException(NOT_FOUND_MESSAGE);
    }
    return toSubscriptionResponse(
      this.subscriptions.merge(subscription, fields),
      category,
    );
  }

  async remove(userId: string, id: string): Promise<void> {
    const result = await this.subscriptions.delete({ id, userId });
    if (!result.affected) {
      throw new NotFoundException(NOT_FOUND_MESSAGE);
    }
  }

  // Dates stay as they are, except that a cancelled trial ends with the trial: Postgres evaluates
  // every SET expression on the old row, so COALESCE reads trial_end_date before it is cleared.
  cancel(userId: string, id: string): Promise<SubscriptionResponse> {
    return this.transition(userId, id, 'cancel', CANCELLABLE_STATUSES, {
      status: CANCELLED_STATUS,
      nextBillingDate: () => 'COALESCE(trial_end_date, next_billing_date)',
      trialEndDate: null,
    });
  }

  resume(userId: string, id: string): Promise<SubscriptionResponse> {
    return this.transition(userId, id, 'resume', RESUMABLE_STATUSES, {
      status: RESUMED_STATUS,
    });
  }

  // One conditional UPDATE, so an action and the lifecycle job never overwrite each other: the row
  // changes only while it belongs to the account and is still in one of the allowed statuses.
  private async transition(
    userId: string,
    id: string,
    action: 'cancel' | 'resume',
    from: readonly SubscriptionStatus[],
    changes: QueryDeepPartialEntity<Subscription>,
  ): Promise<SubscriptionResponse> {
    const result = await this.subscriptions
      .createQueryBuilder()
      .update(Subscription)
      .set(changes)
      .where('id = :id', { id })
      .andWhere('user_id = :userId', { userId })
      .andWhere('status IN (:...from)', { from })
      .execute();
    if (!result.affected) {
      const exists = await this.subscriptions.existsBy({ id, userId });
      // The 409 is logged: after a lifecycle job run a status the list still showed can be gone.
      throw exists
        ? withDenial(new ConflictException(WRONG_STATUS_MESSAGE), {
            code: WRONG_STATUS_DENIAL,
            ids: { subscription: id, action },
          })
        : new NotFoundException(NOT_FOUND_MESSAGE);
    }

    const subscription = await this.subscriptions.findOne({
      where: { id, userId },
      relations: { category: true },
    });
    // Deleted (e.g. from another tab) right after the update.
    if (subscription === null) {
      throw new NotFoundException(NOT_FOUND_MESSAGE);
    }
    return toSubscriptionResponse(subscription, subscription.category);
  }

  private async usableCategory(
    userId: string,
    categoryId: string,
  ): Promise<Category> {
    const category = await this.categories.findUsable(userId, categoryId);
    if (category === null) {
      throw unusableCategory(UNUSABLE_CATEGORY_MESSAGE, categoryId);
    }
    return category;
  }
}

// The category is checked before the write, outside a transaction; one deleted in between (e.g.
// from another tab) fails the write on its foreign key and gets the same 400 as an unknown one.
async function refuseDeletedCategory<T>(
  categoryId: string,
  write: () => Promise<T>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isForeignKeyViolation(error, SUBSCRIPTION_CATEGORY_FK)) {
      throw unusableCategory(UNUSABLE_CATEGORY_MESSAGE, categoryId);
    }
    throw error;
  }
}
