import {
  budgetAlertLevel,
  budgetBarFill,
  budgetUsagePercent,
  categoryAlertLevel,
  mostSevereAlertLevel,
} from './budget-alert';
import {
  budgetAlertNote,
  budgetAlertsSummary,
  budgetUsageText,
  categoryAlertsSummary,
  categoryLimitNote,
  forecastNote,
} from './subscription-labels';
import type {
  BudgetAlert,
  CategoryCostTotal,
  DuplicateWarning,
  LimitForecast,
} from './subscription.types';

const forecastOf = (
  alert: BudgetAlert,
  monthlyAfter: string,
  limit = '200.00',
  overBy = '0.00',
): LimitForecast => ({ limit, monthlyAfter, alert, overBy });

// The oracle is the S-19 plan (phase 4): orange from 80% up to exactly the limit with the share,
// red above it with the whole excess after the save, nothing below 80%.
describe('forecastNote', () => {
  it.each([
    [
      'overall',
      forecastOf('exceeded', '230.00', '200.00', '30.00'),
      null,
      'exceeded',
      'Po zapisie przekroczysz limit całościowy o 30,00 zł (230,00 z 200,00 zł).',
    ],
    [
      'category',
      forecastOf('exceeded', '200.01', '200.00', '0.01'),
      'Rozrywka',
      'exceeded',
      'Po zapisie przekroczysz limit kategorii Rozrywka o 0,01 zł (200,01 z 200,00 zł).',
    ],
    [
      'overall',
      forecastOf('near', '170.00'),
      null,
      'reached',
      'Po zapisie wykorzystasz 85% limitu całościowego (170,00 z 200,00 zł).',
    ],
    [
      'category',
      forecastOf('reached', '200.00'),
      'Rozrywka',
      'reached',
      'Po zapisie wykorzystasz 100% limitu kategorii Rozrywka (200,00 z 200,00 zł).',
    ],
  ] as const)('says a %s limit %j as %j', (kind, forecast, name, level, text) => {
    expect(forecastNote(kind, forecast, name, '100.00', 'pl-PL')).toEqual({ level, text });
  });

  it('says nothing below the warning threshold of the limit', () => {
    expect(
      forecastNote('overall', forecastOf('none', '100.00'), null, '100.00', 'pl-PL'),
    ).toBeNull();
  });

  // The oracle is the S-20 plan (phase 2): red above the alarm threshold, with the threshold in the
  // Polish format without trailing zeros, and the share up to two decimals rounded up (F1 of the
  // review: it always reads above the threshold, at most 99,99% below the limit) and a no-break
  // space before "zł".
  it.each([
    [
      'overall',
      forecastOf('alarm', '95.00', '100.00'),
      null,
      '90.00',
      'Po zapisie przekroczysz próg alarmowy (90%) limitu całościowego: wykorzystasz 95% (95,00 z 100,00 zł).',
    ],
    [
      'category',
      forecastOf('alarm', '185.01', '200.00'),
      'Rozrywka',
      '92.50',
      // 18501 × 10000 / 20000 = 9250.5 → 9251 hundredths
      'Po zapisie przekroczysz próg alarmowy (92,5%) limitu kategorii Rozrywka: wykorzystasz 92,51% (185,01 z 200,00 zł).',
    ],
    [
      'overall',
      forecastOf('alarm', '1999.99', '2000.00'),
      null,
      '92.25',
      // 199999 × 10000 / 200000 = 9999.95 → 10000, below the limit capped at 9999
      'Po zapisie przekroczysz próg alarmowy (92,25%) limitu całościowego: wykorzystasz 99,99% (1 999,99 z 2 000,00 zł).',
    ],
    [
      'overall',
      forecastOf('alarm', '90.01', '100.00'),
      null,
      '90.00',
      // just over the threshold: 9001 hundredths, never 90%
      'Po zapisie przekroczysz próg alarmowy (90%) limitu całościowego: wykorzystasz 90,01% (90,01 z 100,00 zł).',
    ],
  ] as const)(
    'says a %s alarm %j of %j at the threshold %j',
    (kind, forecast, name, alarm, text) => {
      expect(forecastNote(kind, forecast, name, alarm, 'pl-PL')).toEqual({
        level: 'exceeded',
        text,
      });
    },
  );
});

function category(
  duplicateWarning: DuplicateWarning,
  budgetAlert: BudgetAlert,
  monthly = '10.00',
  monthlyLimit: string | null = null,
): CategoryCostTotal {
  return {
    category: {
      id: `category-${duplicateWarning}-${budgetAlert}`,
      name: 'Streaming',
      isDefault: true,
    },
    monthly,
    yearly: '120.00',
    subscriptionCount: 1,
    duplicateThreshold: 2,
    duplicateWarning,
    monthlyLimit,
    budgetAlert,
  };
}

// The oracle is the plan of S-19 (phase 1): from 80% up to exactly the limit is orange like a
// reached duplicate threshold, only above the limit red like an exceeded one.
describe('budgetAlertLevel', () => {
  it.each([
    ['none', 'none'],
    ['near', 'reached'],
    // S-20: above the alarm threshold, red like an exceeded limit.
    ['alarm', 'exceeded'],
    ['reached', 'reached'],
    ['exceeded', 'exceeded'],
  ] as const)('shows %j at the icon level %j', (alert, expected) => {
    expect(budgetAlertLevel(alert)).toBe(expected);
  });
});

// The oracle is the plan of S-08 (phase 2): a category takes the worse of its two states, ordered
// red > orange > none.
describe('categoryAlertLevel', () => {
  it.each([
    ['none', 'none', 'none'],
    ['reached', 'none', 'reached'],
    ['none', 'near', 'reached'],
    ['reached', 'near', 'reached'],
    ['reached', 'reached', 'reached'],
    ['exceeded', 'near', 'exceeded'],
    ['none', 'exceeded', 'exceeded'],
    ['reached', 'alarm', 'exceeded'],
  ] as const)('takes duplicates %j and limit %j as %j', (duplicate, budget, expected) => {
    expect(categoryAlertLevel(category(duplicate, budget))).toBe(expected);
  });
});

// The oracle is the plan of S-07 (exceeded > reached > none) extended by S-08 to both kinds.
describe('mostSevereAlertLevel', () => {
  it.each([
    [[], 'none'],
    [[['none', 'none']], 'none'],
    [
      [
        ['none', 'none'],
        ['reached', 'none'],
      ],
      'reached',
    ],
    [
      [
        ['reached', 'none'],
        ['exceeded', 'none'],
        ['none', 'none'],
      ],
      'exceeded',
    ],
    [
      [
        ['none', 'near'],
        ['none', 'none'],
      ],
      'reached',
    ],
    [
      [
        ['reached', 'none'],
        ['none', 'reached'],
      ],
      'reached',
    ],
    [
      [
        ['none', 'exceeded'],
        ['reached', 'near'],
      ],
      'exceeded',
    ],
  ] as const)('picks %j as %j', (states, expected) => {
    expect(
      mostSevereAlertLevel(states.map(([duplicate, budget]) => category(duplicate, budget))),
    ).toBe(expected);
  });
});

// The oracle is the plan of S-08: the share in whole percent rounded down, worked out by hand.
describe('budgetUsagePercent', () => {
  it.each([
    // 17000 × 100 / 20000 = 85
    ['170.00', '200.00', 85],
    // 7999 × 100 / 10000 = 79.99 → 79
    ['79.99', '100.00', 79],
    // 19999 × 100 / 20000 = 99.995 → 99, never 100 below the limit
    ['199.99', '200.00', 99],
    ['100.00', '100.00', 100],
    // 10001 × 100 / 10000 = 100.01 → 100
    ['100.01', '100.00', 100],
    ['250.00', '200.00', 125],
    ['0.00', '100.00', 0],
    // no share of a limit of 0
    ['5.00', '0.00', null],
    ['0.00', '0.00', null],
  ])('gives %j of %j as %j%', (spent, limit, expected) => {
    expect(budgetUsagePercent(spent, limit)).toBe(expected);
  });
});

describe('budgetBarFill', () => {
  it.each([
    ['170.00', '200.00', 85],
    ['199.99', '200.00', 99],
    ['100.00', '100.00', 100],
    // over the limit the bar stays full
    ['250.00', '200.00', 100],
    ['0.00', '100.00', 0],
    // a limit of 0: full from the first grosz (exceeded), empty with nothing spent
    ['0.01', '0.00', 100],
    ['0.00', '0.00', 0],
  ])('fills the bar of %j against %j to %j%', (spent, limit, expected) => {
    expect(budgetBarFill(spent, limit)).toBe(expected);
  });
});

// The oracle is the plan of S-08 and the Polish number format (no-break space between thousands
// and before "zł").
describe('budgetUsageText', () => {
  it.each([
    ['170.00', '200.00', '170,00 z 200,00 zł (85%)'],
    ['199.99', '200.00', '199,99 z 200,00 zł (99%)'],
    ['1233.87', '2000.00', '1 233,87 z 2 000,00 zł (61%)'],
    ['250.00', '200.00', '250,00 z 200,00 zł (125%)'],
    ['5.00', '0.00', '5,00 z 0,00 zł'],
  ])('says %j of %j as %j', (spent, limit, expected) => {
    expect(budgetUsageText(spent, limit, 'pl-PL')).toBe(expected);
  });
});

describe('categoryLimitNote', () => {
  it('says the monthly sum against the limit', () => {
    expect(categoryLimitNote(category('none', 'exceeded', '90.00', '80.00'), 'pl-PL')).toBe(
      'Limit: 90,00 z 80,00 zł',
    );
  });

  it('says nothing without a limit', () => {
    expect(categoryLimitNote(category('none', 'none'), 'pl-PL')).toBeNull();
  });
});

describe('budgetAlertNote', () => {
  it.each([
    ['none', null],
    ['near', 'Zbliżasz się do limitu'],
    ['alarm', 'Przekroczono próg alarmowy'],
    ['reached', 'Wykorzystano limit'],
    ['exceeded', 'Przekroczono limit'],
  ] as const)('describes %j as %j', (alert, expected) => {
    expect(budgetAlertNote(alert)).toBe(expected);
  });
});

// The oracle is the plan of S-08 and the Polish plural forms of "kategoria".
describe('budgetAlertsSummary', () => {
  it.each([
    [[], null],
    [['none'], null],
    [['exceeded'], '1 kategoria przekroczyła limit'],
    [['reached', 'reached'], '2 kategorie wykorzystały limit'],
    [Array(5).fill('near'), '5 kategorii zbliża się do limitu'],
    [
      ['near', 'exceeded', 'none', 'near', 'reached'],
      '1 kategoria przekroczyła limit, 1 kategoria wykorzystała limit, 2 kategorie zbliżają się do limitu',
    ],
    // S-20: the alarm threshold between an exceeded and a reached limit.
    [['alarm'], '1 kategoria przekroczyła próg alarmowy'],
    [['alarm', 'alarm'], '2 kategorie przekroczyły próg alarmowy'],
    [Array(5).fill('alarm'), '5 kategorii przekroczyło próg alarmowy'],
    [
      ['near', 'reached', 'alarm', 'exceeded'],
      '1 kategoria przekroczyła limit, 1 kategoria przekroczyła próg alarmowy, 1 kategoria wykorzystała limit, 1 kategoria zbliża się do limitu',
    ],
  ] as const)('says %j as %j', (alerts, expected) => {
    expect(budgetAlertsSummary(alerts.map((alert: BudgetAlert) => category('none', alert)))).toBe(
      expected,
    );
  });
});

describe('categoryAlertsSummary', () => {
  it.each([
    [[['none', 'none']], null],
    [[['exceeded', 'none']], '1 kategoria przekroczyła próg'],
    [[['none', 'near']], '1 kategoria zbliża się do limitu'],
    // Two categories, one of each kind: duplicates first, then limits.
    [
      [
        ['none', 'near'],
        ['exceeded', 'none'],
      ],
      '1 kategoria przekroczyła próg, 1 kategoria zbliża się do limitu',
    ],
    // One category with both alerts counts once for each kind.
    [[['reached', 'exceeded']], '1 kategoria osiągnęła próg, 1 kategoria przekroczyła limit'],
  ] as const)('says %j as %j', (states, expected) => {
    expect(
      categoryAlertsSummary(states.map(([duplicate, budget]) => category(duplicate, budget))),
    ).toBe(expected);
  });
});
