import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ValidateBy } from 'class-validator';

// The same letter can be typed as one code point or as base + combining mark; NFC makes both the
// same string. Nothing is trimmed.
export function normalizeText(value: string): string {
  return value.normalize('NFC');
}

// PostgreSQL refuses U+0000 in any text, so a value with it would end as a 500 in the first query.
const NUL = '\u0000';

// True for a string without U+0000 of min–max code points, so a character outside the BMP (e.g. an emoji) counts
// as one. Expects an already normalized value.
export function hasCodePointLength(
  value: unknown,
  min: number,
  max: number,
): value is string {
  if (typeof value !== 'string' || value.includes(NUL)) {
    return false;
  }
  const length = Array.from(value).length;
  return length >= min && length <= max;
}

// A text normalized to NFC, untrimmed, of min–max code points; anything but a string is refused.
// Fit for secrets: the message never quotes the value.
export const NormalizedText = (min: number, max: number) =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? normalizeText(value) : value,
    ),
    ValidateBy({
      name: 'normalizedText',
      validator: {
        validate: (value: unknown) => hasCodePointLength(value, min, max),
        defaultMessage: () =>
          `$property must be a text of ${min}-${max} characters`,
      },
    }),
  );
