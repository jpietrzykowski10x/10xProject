import { BadRequestException, ParseUUIDPipe } from '@nestjs/common';
import { withDenial } from '../logging/denial.js';

// Code of the `warn` line for an id in the path that is not a UUID (SafeLoggingExceptionFilter).
// The frontend only builds such paths from ids the API gave it, so a jump of these lines points at
// a broken link or client rather than at a user's typo.
export const INVALID_ID_DENIAL = 'invalid_id';

// The path parameter `id` as a UUID: `@Param('id', uuidParam())`. The 400 and its body are the ones
// ParseUUIDPipe gives by default ("Validation failed (uuid is expected)"); only the denial is added,
// with the field name and never the value.
export function uuidParam(): ParseUUIDPipe {
  return new ParseUUIDPipe({
    exceptionFactory: (error: string) =>
      withDenial(new BadRequestException(error), {
        code: INVALID_ID_DENIAL,
        fields: ['id'],
      }),
  });
}
