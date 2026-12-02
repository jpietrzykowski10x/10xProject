// Boundary cases of the monthly amount rule, shared by both sides: the frontend's
// `subscription-amounts.spec.ts` checks `monthlyAmount` against them, and
// `backend-subtracker/test/contract/monthly-amount.contract.spec.ts` reads this literal as text
// and checks the backend's `monthlyGrosze`. Production code never imports this file.
//
// The oracle is the rule from test-plan.md §2 (risk #4), never the code: a yearly amount in grosze
// is divided by 12 and rounded to the grosz, a half grosz up (also above an even grosz, where
// rounding half to even or `toFixed` would go down). A monthly amount stays unchanged. Every
// expected value was worked out by hand; the arithmetic is in the comment next to it. Amounts are
// in the API's format ("1233.87"). Keep the literal plain (object literals with string fields),
// so the backend spec can read it.
export const MONTHLY_AMOUNT_VECTORS: readonly {
  amount: string;
  cycle: 'monthly' | 'yearly';
  monthly: string;
}[] = [
  // monthly: 1299 gr stays 1299 gr
  { amount: '12.99', cycle: 'monthly', monthly: '12.99' },
  // 12000 gr / 12 = 1000 gr exactly (12 × 1000 = 12000)
  { amount: '120.00', cycle: 'yearly', monthly: '10.00' },
  // 9593 gr / 12 = 799.4166… (12 × 799 = 9588, remainder 5) → 799 gr, under a half grosz goes down
  { amount: '95.93', cycle: 'yearly', monthly: '7.99' },
  // 9594 gr / 12 = 799.5 (remainder 6) → 800 gr, a half grosz above an odd 799 goes up
  { amount: '95.94', cycle: 'yearly', monthly: '8.00' },
  // 9606 gr / 12 = 800.5 (12 × 800 = 9600, remainder 6) → 801 gr, a half grosz above an even 800
  // also goes up (half to even would give 800 gr = "8.00")
  { amount: '96.06', cycle: 'yearly', monthly: '8.01' },
  // 123387 gr / 12 = 10282.25 (12 × 10282 = 123384, remainder 3) → 10282 gr
  { amount: '1233.87', cycle: 'yearly', monthly: '102.82' },
  // the smallest amount: 1 gr / 12 = 0.0833… → 0 gr
  { amount: '0.01', cycle: 'yearly', monthly: '0.00' },
  // AMOUNT_MAX: 9999999 gr / 12 = 833333.25 (12 × 833333 = 9999996, remainder 3) → 833333 gr
  { amount: '99999.99', cycle: 'yearly', monthly: '8333.33' },
];
