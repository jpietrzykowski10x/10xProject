import { FormControl } from '@angular/forms';
import {
  newPasswordValidators,
  notBannedPassword,
  notWrongPassword,
  samePassword,
  signInPasswordValidators,
} from './password-validators';

function errors(value: string, validators: typeof newPasswordValidators) {
  return new FormControl(value, { nonNullable: true, validators }).errors;
}

// One character for the reader, two UTF-16 units.
const EMOJI = '\u{1F600}';
// "ó" typed as "o" and a combining accent: one code point in the NFC form.
const DECOMPOSED = 'ó';

// The oracle is the API rule (backend password-policy.ts): 12–50 code points of the NFC form,
// nothing trimmed, no U+0000.
describe('newPasswordValidators', () => {
  it.each([
    ['12 characters', 'a'.repeat(12)],
    ['50 characters', 'a'.repeat(50)],
    ['12 spaces', ' '.repeat(12)],
    ['12 emoji', EMOJI.repeat(12)],
    ['50 emoji', EMOJI.repeat(50)],
    ['50 letters typed in two code points', DECOMPOSED.repeat(50)],
  ])('accepts %s', (_, value) => {
    expect(errors(value, newPasswordValidators)).toBeNull();
  });

  it.each([
    ['11 characters', 'a'.repeat(11)],
    ['51 characters', 'a'.repeat(51)],
    ['11 emoji', EMOJI.repeat(11)],
    ['51 emoji', EMOJI.repeat(51)],
    ['11 letters typed in two code points', DECOMPOSED.repeat(11)],
    ['a character U+0000', 'a'.repeat(12) + '\u0000'],
  ])('refuses %s', (_, value) => {
    expect(errors(value, newPasswordValidators)).toEqual({ passwordLength: { min: 12, max: 50 } });
  });

  it('asks for an empty password only once', () => {
    expect(errors('', newPasswordValidators)).toEqual({ required: true });
  });
});

// The oracle is the API rule of POST /auth/sign-in: 1–50 characters, the minimum of 12 belongs to
// setting a password.
describe('signInPasswordValidators', () => {
  it.each(['a', ' ', 'a'.repeat(11), 'a'.repeat(50)])('accepts %j', (value) => {
    expect(errors(value, signInPasswordValidators)).toBeNull();
  });

  it('refuses an empty password and one of 51 characters', () => {
    expect(errors('', signInPasswordValidators)).toEqual({ required: true });
    expect(errors('a'.repeat(51), signInPasswordValidators)).toEqual({
      passwordLength: { min: 1, max: 50 },
    });
  });
});

// The oracle is the API: two spellings with the same NFC form are one password.
describe('samePassword', () => {
  it.each([
    ['the same text', 'zażółć', 'zażółć', null],
    ['another spelling of the same text', DECOMPOSED, 'ó', null],
    ['an empty field, left to the required validator', '', 'abc', null],
    ['another case', 'Abc', 'abc', { samePassword: true }],
    ['a trailing space', 'abc ', 'abc', { samePassword: true }],
  ])('checks %s', (_, repeated, password, expected) => {
    expect(errors(repeated, [samePassword(() => password)])).toEqual(expected);
  });
});

describe('notBannedPassword', () => {
  it('refuses only the value the API refused', () => {
    expect(errors('password1234', [notBannedPassword(() => 'password1234')])).toEqual({
      bannedPassword: true,
    });
    expect(errors('password1235', [notBannedPassword(() => 'password1234')])).toBeNull();
    expect(errors('password1234', [notBannedPassword(() => null)])).toBeNull();
  });
});

describe('notWrongPassword', () => {
  it('refuses only the value the API refused', () => {
    expect(errors('stare', [notWrongPassword(() => 'stare')])).toEqual({ wrongPassword: true });
    expect(errors('inne', [notWrongPassword(() => 'stare')])).toBeNull();
    expect(errors('stare', [notWrongPassword(() => null)])).toBeNull();
  });
});
