import { HttpErrorResponse } from '@angular/common/http';
import { isUnusableCategory } from './unusable-category';

function failure(status: number, error: unknown): HttpErrorResponse {
  return new HttpErrorResponse({ status, error });
}

// The oracle is the API contract of an unusable category (backend UnusableCategoryResponse): 400
// with `code: 'unusable_category'`. Any other error is something else.
describe('isUnusableCategory', () => {
  it('recognises the 400 of an unusable category', () => {
    expect(
      isUnusableCategory(
        failure(400, {
          statusCode: 400,
          code: 'unusable_category',
          message: 'categoryId does not name a usable category',
          error: 'Bad Request',
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ['a validation 400', failure(400, { statusCode: 400, message: ['amount must be a number'] })],
    ['a 400 with another code', failure(400, { code: 'other' })],
    ['a 400 with a text body', failure(400, 'Bad Request')],
    ['a 400 without a body', failure(400, null)],
    ['a 409 with the code', failure(409, { code: 'unusable_category' })],
    ['a network error', failure(0, new ProgressEvent('error'))],
  ])('is false for %s', (_case, error) => {
    expect(isUnusableCategory(error)).toBe(false);
  });
});
