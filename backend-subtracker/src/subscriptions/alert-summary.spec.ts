import {
  activeAlerts,
  type AlertSummaryItem,
  alertSummaryMail,
  alertSummaryReport,
  type AlertSummaryRunResult,
  retriesFailedSummary,
  summaryMonth,
} from './alert-summary.js';
import { BudgetAlert } from './budget-alert.js';
import { DuplicateWarning } from './duplicate-warning.js';
import type {
  CategoryCostTotal,
  CostTotalsResponse,
} from './subscription.types.js';

type LimitAlert = Exclude<BudgetAlert, BudgetAlert.NONE>;

function category(
  name: string,
  overrides: Partial<CategoryCostTotal> = {},
): CategoryCostTotal {
  return {
    category: { id: `id-${name}`, name, isDefault: false },
    monthly: '90.00',
    yearly: '1080.00',
    subscriptionCount: 1,
    duplicateThreshold: 3,
    duplicateWarning: DuplicateWarning.NONE,
    monthlyLimit: null,
    budgetAlert: BudgetAlert.NONE,
    ...overrides,
  };
}

function totals(
  overrides: Partial<CostTotalsResponse> = {},
): CostTotalsResponse {
  return {
    monthly: '130.00',
    yearly: '1560.00',
    monthlyLimit: null,
    budgetAlert: BudgetAlert.NONE,
    categories: [],
    ...overrides,
  };
}

describe('summaryMonth', () => {
  // Oracle: the calendar.
  it.each([
    ['2026-12-01', '2026-12-01'],
    ['2026-12-31', '2026-12-01'],
    ['2027-01-01', '2027-01-01'],
    ['2028-02-29', '2028-02-01'],
    ['2026-11-30', '2026-11-01'],
  ])('on %s is the month starting %s', (today, month) => {
    expect(summaryMonth(today)).toBe(month);
  });

  it('refuses anything that is not a day', () => {
    expect(() => summaryMonth('2026-12')).toThrow();
    expect(() => summaryMonth('2026-02-30')).toThrow();
  });
});

describe('retriesFailedSummary', () => {
  // Oracle: the rule "retried through the 7th day of the month".
  it.each([
    ['2026-12-01', true],
    ['2026-12-07', true],
    ['2026-12-08', false],
    ['2026-12-31', false],
  ])('on %s retries a failed summary: %s', (today, retried) => {
    expect(retriesFailedSummary(today)).toBe(retried);
  });

  it('refuses anything that is not a day', () => {
    expect(() => retriesFailedSummary('2026-12')).toThrow();
  });
});

describe('activeAlerts', () => {
  it('is empty for an account without any alert', () => {
    expect(
      activeAlerts(
        totals({
          monthlyLimit: '500.00',
          categories: [
            category('Muzyka'),
            category('Wideo', { monthlyLimit: '200.00' }),
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('is empty for an account without counted subscriptions', () => {
    expect(activeAlerts(totals({ monthly: '0.00', yearly: '0.00' }))).toEqual(
      [],
    );
  });

  it.each([
    BudgetAlert.NEAR,
    BudgetAlert.ALARM,
    BudgetAlert.REACHED,
    BudgetAlert.EXCEEDED,
  ])(
    'lists the overall limit in state %s with the spend and the limit',
    (alert) => {
      expect(
        activeAlerts(totals({ monthlyLimit: '120.00', budgetAlert: alert })),
      ).toEqual([
        {
          category: null,
          limit: { alert, spent: '130.00', limit: '120.00' },
          duplicates: null,
        },
      ]);
    },
  );

  it.each([
    BudgetAlert.NEAR,
    BudgetAlert.ALARM,
    BudgetAlert.REACHED,
    BudgetAlert.EXCEEDED,
  ])('lists a category limit in state %s', (alert) => {
    expect(
      activeAlerts(
        totals({
          categories: [
            category('Wideo', { monthlyLimit: '100.00', budgetAlert: alert }),
          ],
        }),
      ),
    ).toEqual([
      {
        category: 'Wideo',
        limit: { alert, spent: '90.00', limit: '100.00' },
        duplicates: null,
      },
    ]);
  });

  it.each([DuplicateWarning.REACHED, DuplicateWarning.EXCEEDED])(
    'lists a duplicate warning in state %s with the count and the threshold',
    (warning) => {
      expect(
        activeAlerts(
          totals({
            categories: [
              category('Muzyka', {
                subscriptionCount: 4,
                duplicateThreshold: 3,
                duplicateWarning: warning,
              }),
            ],
          }),
        ),
      ).toEqual([
        {
          category: 'Muzyka',
          limit: null,
          duplicates: { warning, count: 4, threshold: 3 },
        },
      ]);
    },
  );

  it('keeps a category with both a limit alert and a duplicate warning as one item', () => {
    expect(
      activeAlerts(
        totals({
          categories: [
            category('Wideo', {
              monthlyLimit: '80.00',
              budgetAlert: BudgetAlert.EXCEEDED,
              subscriptionCount: 3,
              duplicateWarning: DuplicateWarning.REACHED,
            }),
          ],
        }),
      ),
    ).toEqual([
      {
        category: 'Wideo',
        limit: { alert: BudgetAlert.EXCEEDED, spent: '90.00', limit: '80.00' },
        duplicates: {
          warning: DuplicateWarning.REACHED,
          count: 3,
          threshold: 3,
        },
      },
    ]);
  });

  it('lists the overall limit first, then the alerting categories in the order of the totals', () => {
    const items = activeAlerts(
      totals({
        monthlyLimit: '120.00',
        budgetAlert: BudgetAlert.EXCEEDED,
        categories: [
          category('Wideo', {
            monthlyLimit: '50.00',
            budgetAlert: BudgetAlert.EXCEEDED,
          }),
          category('Bez alertu'),
          category('Muzyka', {
            subscriptionCount: 3,
            duplicateWarning: DuplicateWarning.REACHED,
          }),
        ],
      }),
    );

    expect(items.map((item) => item.category)).toEqual([
      null,
      'Wideo',
      'Muzyka',
    ]);
  });
});

describe('alertSummaryMail', () => {
  const FRONTEND = 'https://subtracker.example.com';

  const mailFor = (items: AlertSummaryItem[]) =>
    alertSummaryMail({ items, frontendUrl: FRONTEND });

  const overall = (
    alert: LimitAlert,
    spent = '130.00',
    limit = '120.00',
  ): AlertSummaryItem => ({
    category: null,
    limit: { alert, spent, limit },
    duplicates: null,
  });

  it('has the summary subject', () => {
    expect(mailFor([overall(BudgetAlert.EXCEEDED)]).subject).toBe(
      'SubTracker: podsumowanie alertów',
    );
  });

  // Oracle: BUDGET_ALERT_LABELS in frontend-subtracker/src/app/subscriptions/subscription-labels.ts.
  // test/contract/alert-labels.contract.spec.ts pins the two copies together.
  it.each([
    [BudgetAlert.NEAR, 'Zbliżasz się do limitu'],
    [BudgetAlert.ALARM, 'Przekroczono próg alarmowy'],
    [BudgetAlert.REACHED, 'Wykorzystano limit'],
    [BudgetAlert.EXCEEDED, 'Przekroczono limit'],
  ] as const)(
    'names the overall limit state %s as the frontend does',
    (alert, words) => {
      const mail = mailFor([overall(alert)]);

      expect(mail.text).toContain(
        `- Limit całościowy: ${words} (130,00 zł z 120,00 zł)`,
      );
      expect(mail.html).toContain(
        `<li><strong>Limit całościowy</strong>: ${words} (130,00 zł z 120,00 zł)</li>`,
      );
    },
  );

  // Oracle: duplicateWarningNote in the frontend's subscription-labels.ts.
  it.each([
    [DuplicateWarning.REACHED, 3, 'Osiągnięto próg: 3 z 3'],
    [DuplicateWarning.EXCEEDED, 4, 'Przekroczono próg: 4 z 3'],
  ] as const)(
    'describes a duplicate warning %s like the frontend',
    (warning, count, note) => {
      const mail = mailFor([
        {
          category: 'Muzyka',
          limit: null,
          duplicates: { warning, count, threshold: 3 },
        },
      ]);

      expect(mail.text).toContain(`- Muzyka: ${note}`);
      expect(mail.html).toContain(`<li><strong>Muzyka</strong>: ${note}</li>`);
    },
  );

  it('puts a category limit alert and its duplicate warning on one line', () => {
    const mail = mailFor([
      {
        category: 'Wideo',
        limit: { alert: BudgetAlert.NEAR, spent: '85.50', limit: '100.00' },
        duplicates: {
          warning: DuplicateWarning.REACHED,
          count: 3,
          threshold: 3,
        },
      },
    ]);

    expect(mail.text).toContain(
      '- Wideo: Zbliżasz się do limitu (85,50 zł z 100,00 zł); Osiągnięto próg: 3 z 3',
    );
  });

  it('lists every item in the given order', () => {
    const mail = mailFor([
      overall(BudgetAlert.EXCEEDED),
      {
        category: 'Wideo',
        limit: { alert: BudgetAlert.ALARM, spent: '95.00', limit: '100.00' },
        duplicates: null,
      },
      {
        category: 'Muzyka',
        limit: null,
        duplicates: {
          warning: DuplicateWarning.EXCEEDED,
          count: 4,
          threshold: 3,
        },
      },
    ]);

    const listed = mail.text
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line) => line.slice(2, line.indexOf(':')));
    expect(listed).toEqual(['Limit całościowy', 'Wideo', 'Muzyka']);
    expect(mail.html.match(/<li>/g)).toHaveLength(3);
  });

  it('links to the dashboard and to the account settings, in both versions', () => {
    const mail = mailFor([overall(BudgetAlert.EXCEEDED)]);

    // The page is called „Podsumowanie” in the app's menu (S-21), so the link says so too.
    expect(mail.text).toContain(
      `Otwórz podsumowanie w SubTrackerze:\n${FRONTEND}/dashboard`,
    );
    expect(mail.text).toContain(
      `Wyłącz te maile w ustawieniach konta: ${FRONTEND}/account`,
    );
    expect(mail.html).toContain(
      `<a href="${FRONTEND}/dashboard">Otwórz podsumowanie w SubTrackerze</a>`,
    );
    expect(mail.html).toContain(
      `Wyłącz te maile w ustawieniach konta: <a href="${FRONTEND}/account">`,
    );
  });

  it('escapes a category name in HTML only', () => {
    const name = '<b>Gry</b> & "spółka"';
    const mail = mailFor([
      {
        category: name,
        limit: null,
        duplicates: {
          warning: DuplicateWarning.REACHED,
          count: 3,
          threshold: 3,
        },
      },
    ]);

    expect(mail.html).toContain(
      '<strong>&lt;b&gt;Gry&lt;/b&gt; &amp; &quot;spółka&quot;</strong>',
    );
    expect(mail.html).not.toContain('<b>Gry</b>');
    expect(mail.text).toContain(`- ${name}: Osiągnięto próg: 3 z 3`);
  });

  it('refuses an empty list', () => {
    expect(() => mailFor([])).toThrow();
  });
});

describe('alertSummaryReport', () => {
  function result(
    overrides: Partial<AlertSummaryRunResult> = {},
  ): AlertSummaryRunResult {
    return {
      usersQueued: 0,
      usersMailed: 0,
      usersWithoutAlerts: 0,
      usersOptedOut: 0,
      usersSkipped: 0,
      usersFailed: 0,
      usersLost: 0,
      ...overrides,
    };
  }

  it('reports a run without failures as a plain success with its counters', () => {
    const counters = result({
      usersQueued: 4,
      usersMailed: 2,
      usersWithoutAlerts: 1,
      usersOptedOut: 1,
    });

    expect(alertSummaryReport(counters)).toEqual({
      counters,
      partial: false,
      lost: false,
    });
  });

  it('counts accounts without alerts, opted out or skipped as no failure, also when nobody was mailed', () => {
    const counters = result({
      usersQueued: 3,
      usersWithoutAlerts: 1,
      usersOptedOut: 1,
      usersSkipped: 1,
    });

    expect(alertSummaryReport(counters)).toEqual({
      counters,
      partial: false,
      lost: false,
    });
  });

  it('reports a run in which some users were mailed and some failed as partial', () => {
    const report = alertSummaryReport(
      result({ usersQueued: 3, usersMailed: 1, usersFailed: 2 }),
    );

    expect(report.partial).toBe(true);
    expect(report.failed).toBeUndefined();
  });

  it('reports a run with failures in which nobody was mailed as failed, keeping the counters', () => {
    const counters = result({
      usersQueued: 3,
      usersFailed: 2,
      usersWithoutAlerts: 1,
    });

    expect(alertSummaryReport(counters)).toEqual({
      counters,
      partial: true,
      lost: false,
      failed: 'send: all_users_failed',
    });
  });

  it('marks lost summaries as partial and lost', () => {
    const report = alertSummaryReport(
      result({ usersQueued: 2, usersMailed: 1, usersLost: 1 }),
    );

    expect(report).toMatchObject({ partial: true, lost: true });
    expect(report.failed).toBeUndefined();
  });
});
