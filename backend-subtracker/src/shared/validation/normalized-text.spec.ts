import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  hasCodePointLength,
  NormalizedText,
  normalizeText,
} from './normalized-text.js';

const MIN_LENGTH = 2;
const MAX_LENGTH = 4;
const ASTRAL = '\u{1F600}';

class Sample {
  @NormalizedText(MIN_LENGTH, MAX_LENGTH)
  value: string;
}

const parse = (value: unknown) => plainToInstance(Sample, { value });

const failedProperties = async (value: unknown) =>
  (await validate(parse(value))).map((error) => error.property);

describe('normalizeText', () => {
  it('joins a letter and its combining mark and keeps the spaces', () => {
    expect(normalizeText(' Ślub ')).toBe(' Ślub ');
  });
});

describe('hasCodePointLength', () => {
  it('holds only for a string within the limits', () => {
    expect(hasCodePointLength('ab', MIN_LENGTH, MAX_LENGTH)).toBe(true);
    expect(hasCodePointLength(ASTRAL, MIN_LENGTH, MAX_LENGTH)).toBe(false);
    expect(hasCodePointLength(['a', 'b'], MIN_LENGTH, MAX_LENGTH)).toBe(false);
  });
});

describe('NormalizedText', () => {
  it('normalizes to NFC before validating, without trimming', async () => {
    expect(parse(' Ś ').value).toBe(' Ś ');
    // Five code points before NFC, four after.
    expect(await failedProperties('abcŚ')).toEqual([]);
  });

  it.each([
    ['one character too short', 'a', ['value']],
    ['exactly the minimum', 'ab', []],
    ['exactly the maximum', 'abcd', []],
    ['one character too long', 'abcde', ['value']],
    ['the maximum of astral characters', ASTRAL.repeat(MAX_LENGTH), []],
    ['only spaces', '  ', []],
  ])('checks a value that is %s', async (_case, value, failed) => {
    expect(await failedProperties(value)).toEqual(failed);
  });

  it.each([42, true, null, undefined, [['abc']], { length: 3 }])(
    'refuses the non-string %s',
    async (value) => {
      expect(await failedProperties(value)).toEqual(['value']);
    },
  );

  it('does not quote the value in the message', async () => {
    const [error] = await validate(parse('secret'));

    expect(Object.values(error.constraints ?? {})).toEqual([
      'value must be a text of 2-4 characters',
    ]);
  });
});

describe('U+0000', () => {
  it('is refused whatever the length, because PostgreSQL cannot store it', () => {
    expect(hasCodePointLength('abc\u0000', 1, 10)).toBe(false);
    expect(hasCodePointLength('abcd', 1, 10)).toBe(true);
  });
});
