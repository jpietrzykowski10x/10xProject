import { applyDecorators } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateBy,
  type ValidationArguments,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsAmount } from '../../shared/validation/amount.js';
import {
  BUDGET_ALERT_PERCENT_FRACTION_DIGITS,
  BUDGET_ALERT_PERCENT_MAX,
  BUDGET_ALERT_PERCENT_MIN,
} from '../budget-alert.js';
import {
  DUPLICATE_THRESHOLD_MAX,
  DUPLICATE_THRESHOLD_MIN,
} from '../duplicate-warning.js';
import { AMOUNT_MAX } from '../subscription.types.js';

// More than the defaults and the own categories of any real account.
export const BUDGET_CATEGORIES_MAX = 200;

// One category of PUT /budget: only the fields it names change. At least one of the two is
// required; a limit of null removes the limit, a threshold of null is refused.
export class CategoryBudgetDto {
  @IsUUID()
  categoryId: string;

  // Validated when present (so null is refused), and also when the limit is missing too: a
  // category naming neither field then fails here.
  @ValidateIf(
    (dto: CategoryBudgetDto) =>
      dto.duplicateThreshold !== undefined || dto.monthlyLimit === undefined,
  )
  @IsInt()
  @Min(DUPLICATE_THRESHOLD_MIN)
  @Max(DUPLICATE_THRESHOLD_MAX)
  duplicateThreshold?: number;

  // Null removes the category's limit (S-08).
  @IsOptional()
  @IsAmount(AMOUNT_MAX)
  monthlyLimit?: number | null;
}

// The alert thresholds (S-20) go as a pair: once either is present, both are validated, so a
// missing or null partner is refused. Checking the pair here means warning < alarm needs no read
// of the stored thresholds and cannot race another save.
const namesThresholds = (dto: UpdateBudgetDto): boolean =>
  dto.budgetWarningPercent !== undefined ||
  dto.budgetAlarmPercent !== undefined;

// A limit alert threshold (S-20): the same validators as @IsAmount, but with the percent bounds as
// named constants, which the contract spec compares with the frontend's copies.
const IsAlertPercent = () =>
  applyDecorators(
    IsNumber({
      allowNaN: false,
      allowInfinity: false,
      maxDecimalPlaces: BUDGET_ALERT_PERCENT_FRACTION_DIGITS,
    }),
    Min(BUDGET_ALERT_PERCENT_MIN),
    Max(BUDGET_ALERT_PERCENT_MAX),
  );

// The warning threshold strictly below the alarm one, so the orange stage never disappears. A
// threshold that is not a number has its own error.
const BelowAlarmPercent = () =>
  ValidateBy({
    name: 'belowAlarmPercent',
    validator: {
      validate: (value: unknown, args?: ValidationArguments) => {
        const alarm = (args?.object as Partial<UpdateBudgetDto> | undefined)
          ?.budgetAlarmPercent;
        return (
          typeof value !== 'number' ||
          typeof alarm !== 'number' ||
          value < alarm
        );
      },
      defaultMessage: () =>
        'budgetWarningPercent must be lower than budgetAlarmPercent',
    },
  });

// PUT /budget: only what the request names changes; the settings and the categories left out keep
// what they have. At least one field is required (the thresholds count as one, being a pair).
export class UpdateBudgetDto {
  // Validated whenever it is present, so null is refused rather than taken as "left out".
  @ValidateIf(
    (dto: UpdateBudgetDto) => dto.defaultDuplicateThreshold !== undefined,
  )
  @IsInt()
  @Min(DUPLICATE_THRESHOLD_MIN)
  @Max(DUPLICATE_THRESHOLD_MAX)
  defaultDuplicateThreshold?: number;

  // The overall monthly limit (S-08); null removes it, so null counts as present.
  @IsOptional()
  @IsAmount(AMOUNT_MAX)
  monthlyLimit?: number | null;

  // The limit alert thresholds (S-20) in percent of a limit, 0–100 with at most two decimals.
  @ValidateIf(namesThresholds)
  @IsAlertPercent()
  @BelowAlarmPercent()
  budgetWarningPercent?: number;

  @ValidateIf(namesThresholds)
  @IsAlertPercent()
  budgetAlarmPercent?: number;

  // Validated when present, and also when every other field is missing too: an empty body then
  // fails here as "categories must be an array".
  @ValidateIf(
    (dto: UpdateBudgetDto) =>
      dto.categories !== undefined ||
      (dto.defaultDuplicateThreshold === undefined &&
        dto.monthlyLimit === undefined &&
        !namesThresholds(dto)),
  )
  @IsArray()
  @ArrayMaxSize(BUDGET_CATEGORIES_MAX)
  @ArrayUnique((category: CategoryBudgetDto) => category.categoryId)
  @ValidateNested({ each: true })
  @Type(() => CategoryBudgetDto)
  categories?: CategoryBudgetDto[];
}
