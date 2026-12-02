import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  isNewPasswordLength,
  NewPassword,
  SignInPassword,
  toPasswordKey,
} from './password-policy.js';

class Sample {
  @NewPassword()
  newPassword: string;

  @SignInPassword()
  signInPassword: string;
}

const failedProperties = async (value: unknown) =>
  (
    await validate(
      plainToInstance(Sample, { newPassword: value, signInPassword: value }),
    )
  ).map((error) => error.property);

// "ż" written as "z" + combining dot above: two code points before NFC, one after.
const DECOMPOSED = 'ż';
const ASTRAL = '\u{1F600}';

describe('password policy', () => {
  it.each([
    ['11 characters', 'a'.repeat(11), ['newPassword']],
    ['12 characters', 'a'.repeat(12), []],
    ['50 characters', 'a'.repeat(50), []],
    ['51 characters', 'a'.repeat(51), ['newPassword', 'signInPassword']],
    ['11 astral characters', ASTRAL.repeat(11), ['newPassword']],
    ['50 astral characters', ASTRAL.repeat(50), []],
    ['11 letters after NFC', DECOMPOSED.repeat(11), ['newPassword']],
    ['50 letters after NFC', DECOMPOSED.repeat(50), []],
    ['12 with outer spaces', ` ${'a'.repeat(10)} `, []],
    ['1 character', 'a', ['newPassword']],
    ['no characters', '', ['newPassword', 'signInPassword']],
  ])('checks a password of %s', async (_case, value, failed) => {
    expect(await failedProperties(value)).toEqual(failed);
    expect(isNewPasswordLength(value)).toBe(!failed.includes('newPassword'));
  });

  it.each([123456789012, null, undefined, [['aaaaaaaaaaaa']], {}])(
    'refuses the non-string %s',
    async (value) => {
      expect(await failedProperties(value)).toEqual([
        'newPassword',
        'signInPassword',
      ]);
    },
  );
});

describe('toPasswordKey', () => {
  it('does not depend on the letter case', () => {
    expect(toPasswordKey('ZażółćGęśląJaźń')).toBe(
      toPasswordKey('zAŻÓŁĆgĘŚLĄjAŹŃ'),
    );
  });

  it('is the same for both Unicode forms of a letter', () => {
    expect(toPasswordKey(DECOMPOSED)).toBe('ż');
  });

  it('keeps spaces', () => {
    expect(toPasswordKey(' Ala Ma Kota ')).toBe(' ala ma kota ');
  });
});
