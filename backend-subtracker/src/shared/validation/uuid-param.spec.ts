import { BadRequestException } from '@nestjs/common';
import { denialOf } from '../logging/denial.js';
import { INVALID_ID_DENIAL, uuidParam } from './uuid-param.js';

const ID = '11111111-1111-4111-8111-111111111111';
const METADATA = { type: 'param', data: 'id' } as const;

describe('uuidParam', () => {
  it('passes a UUID through', async () => {
    await expect(uuidParam().transform(ID, METADATA)).resolves.toBe(ID);
  });

  it('refuses another value with the default 400, marked as invalid_id without the value', async () => {
    const refused: unknown = await uuidParam()
      .transform('not-a-uuid', METADATA)
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(BadRequestException);
    expect((refused as BadRequestException).getResponse()).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Validation failed (uuid is expected)',
    });
    expect(denialOf(refused)).toEqual({
      code: INVALID_ID_DENIAL,
      fields: ['id'],
    });
    expect(JSON.stringify(denialOf(refused))).not.toContain('not-a-uuid');
  });
});
