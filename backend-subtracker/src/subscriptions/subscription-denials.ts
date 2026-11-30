import { BadRequestException, HttpStatus } from '@nestjs/common';
import { withDenial } from '../shared/logging/denial.js';

// Codes of the `warn` lines (SafeLoggingExceptionFilter) for refusals of the subscription domain
// whose jump says more than a user's mistake: a category deleted in another tab, a lifecycle job
// that changed the status under the user's action, a delete the UI should not have offered.

// A subscription or the budget names a category the account cannot use (unknown, another
// account's, or deleted between the check and the write). Also the `code` of the 400 body, so the
// frontend can tell it apart from other 400s; `ids.category` only when the id is known.
export const UNUSABLE_CATEGORY_DENIAL = 'unusable_category';

// cancel or resume on a subscription whose status does not allow it (409), with
// `subscription=<uuid> action=cancel|resume`.
export const WRONG_STATUS_DENIAL = 'wrong_status';

// Deleting a category that still has subscriptions (409), with `category=<uuid>`.
export const CATEGORY_IN_USE_DENIAL = 'category_in_use';

export interface UnusableCategoryResponse {
  statusCode: HttpStatus.BAD_REQUEST;
  code: typeof UNUSABLE_CATEGORY_DENIAL;
  message: string;
  error: 'Bad Request';
}

// The 400 of an unusable category: the body of a plain BadRequestException with the message,
// plus `code` (the pattern of AccountBlockedException).
export class UnusableCategoryException extends BadRequestException {
  constructor(message: string) {
    const body: UnusableCategoryResponse = {
      statusCode: HttpStatus.BAD_REQUEST,
      code: UNUSABLE_CATEGORY_DENIAL,
      message,
      error: 'Bad Request',
    };
    super(body);
  }
}

// The marked 400 for an unusable category; `categoryId` is left out when the refusal cannot say
// which one (a budget write failing on its foreign key).
export function unusableCategory(
  message: string,
  categoryId?: string,
): UnusableCategoryException {
  return withDenial(new UnusableCategoryException(message), {
    code: UNUSABLE_CATEGORY_DENIAL,
    ...(categoryId !== undefined && { ids: { category: categoryId } }),
  });
}
