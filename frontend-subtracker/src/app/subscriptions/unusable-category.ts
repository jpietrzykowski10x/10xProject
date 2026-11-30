import { HttpErrorResponse } from '@angular/common/http';

// Must match UNUSABLE_CATEGORY_DENIAL in backend-subtracker/src/subscriptions/subscription-denials.ts.
export const UNUSABLE_CATEGORY_CODE = 'unusable_category';

// POST/PUT /subscriptions and PUT /budget answer a category the account can no longer use (e.g.
// deleted in another tab) with 400 and `code: 'unusable_category'`. Any other 400 (a field the API
// refused) is not this case.
export function isUnusableCategory(error: HttpErrorResponse): boolean {
  if (error.status !== 400) {
    return false;
  }
  const body: unknown = error.error;
  return (
    typeof body === 'object' &&
    body !== null &&
    (body as { code?: unknown }).code === UNUSABLE_CATEGORY_CODE
  );
}
