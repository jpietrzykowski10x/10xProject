import { parseFrontendSource, readFrontendSource } from './frontend-source.js';

const FILE = 'subscriptions/example.ts';

function parse(text: string) {
  return parseFrontendSource(text, FILE);
}

describe('parseFrontendSource', () => {
  describe('stringUnion', () => {
    it('reads an exported union of string literals', () => {
      const source = parse(
        "export type Status = 'trial' | 'active' | \"cancelled\";",
      );
      expect(source.stringUnion('Status')).toEqual([
        'trial',
        'active',
        'cancelled',
      ]);
    });

    it('reads a union written over several lines with a leading bar', () => {
      const source = parse(
        "export type Cycle =\n  | 'monthly'\n  // a comment\n  | 'yearly';",
      );
      expect(source.stringUnion('Cycle')).toEqual(['monthly', 'yearly']);
    });

    it('throws on a member that is not a string literal', () => {
      const source = parse("export type Mixed = 'a' | number;");
      expect(() => source.stringUnion('Mixed')).toThrow(
        `Mixed in ${FILE}: expected a string literal type`,
      );
    });

    it('ignores a type that is not exported', () => {
      const source = parse("type Hidden = 'a' | 'b';");
      expect(() => source.stringUnion('Hidden')).toThrow(
        `Hidden in ${FILE}: no exported type of this name`,
      );
    });
  });

  describe('constArray', () => {
    it('reads an array of string literals with as const', () => {
      const source = parse(
        "export const SORTS = ['name_asc', 'name_desc'] as const;",
      );
      expect(source.constArray('SORTS')).toEqual(['name_asc', 'name_desc']);
    });

    it('reads a plain array of string literals', () => {
      const source = parse("export const NAMES: string[] = ['a', 'b'];");
      expect(source.constArray('NAMES')).toEqual(['a', 'b']);
    });

    it('throws on a value that is not an array literal', () => {
      const source = parse("export const NAMES = 'a';");
      expect(() => source.constArray('NAMES')).toThrow(
        `NAMES in ${FILE}: expected an array literal`,
      );
    });
  });

  describe('numberConst', () => {
    it('reads a number with separators', () => {
      const source = parse('export const MAX_AMOUNT = 99_999_999;');
      expect(source.numberConst('MAX_AMOUNT')).toBe(99_999_999);
    });

    it('reads a decimal and a negative number', () => {
      const source = parse(
        'export const SHARE = 0.25;\nexport const OFFSET = -3;',
      );
      expect(source.numberConst('SHARE')).toBe(0.25);
      expect(source.numberConst('OFFSET')).toBe(-3);
    });

    it('throws on a value that is not a number literal', () => {
      const source = parse("export const MAX_AMOUNT = '100';");
      expect(() => source.numberConst('MAX_AMOUNT')).toThrow(
        `MAX_AMOUNT in ${FILE}: expected a number literal`,
      );
    });
  });

  describe('stringRecord', () => {
    it('reads an annotated object with identifier and string keys and comments between entries', () => {
      const source = parse(
        [
          "export const LABELS: Record<Exclude<Alert, 'none'>, string> = {",
          "  near: 'Zbliżasz się do limitu',",
          '  // S-20: a comment between entries.',
          "  'alarm': 'Przekroczono próg alarmowy',",
          '};',
        ].join('\n'),
      );
      expect(source.stringRecord('LABELS')).toEqual({
        near: 'Zbliżasz się do limitu',
        alarm: 'Przekroczono próg alarmowy',
      });
    });

    it('unwraps satisfies and parentheses', () => {
      const source = parse(
        "export const LABELS = ({ a: 'x' }) satisfies Record<string, string>;",
      );
      expect(source.stringRecord('LABELS')).toEqual({ a: 'x' });
    });

    it('throws on a computed key', () => {
      const source = parse("export const LABELS = { [Alert.NEAR]: 'x' };");
      expect(() => source.stringRecord('LABELS')).toThrow(
        `LABELS in ${FILE}: unsupported key`,
      );
    });

    it('throws on a value that is not a string literal', () => {
      const source = parse("export const LABELS = { a: 'x', b: 2 };");
      expect(() => source.stringRecord('LABELS')).toThrow(
        `LABELS in ${FILE}: expected a string literal`,
      );
    });
  });

  describe('recordArray', () => {
    it('reads an array of objects with string and number fields', () => {
      const source = parse(
        [
          'export const VECTORS = [',
          "  { cycle: 'monthly', amount: '10.00', grosze: 1_000 },",
          "  { cycle: 'yearly', amount: '100.00', grosze: 833 },",
          '] as const;',
        ].join('\n'),
      );
      expect(source.recordArray('VECTORS')).toEqual([
        { cycle: 'monthly', amount: '10.00', grosze: 1000 },
        { cycle: 'yearly', amount: '100.00', grosze: 833 },
      ]);
    });

    it('throws on an element that is not an object literal', () => {
      const source = parse("export const VECTORS = [{ a: 'x' }, 'b'];");
      expect(() => source.recordArray('VECTORS')).toThrow(
        `VECTORS in ${FILE}: expected an object literal`,
      );
    });
  });

  describe('a missing or unsupported symbol', () => {
    // A frontend file moved or renamed: the contract spec fails with the path, never compares nothing.
    it('throws with the path of a frontend file that does not exist', () => {
      expect(() => readFrontendSource('subscriptions/no-such-file.ts')).toThrow(
        /^Cannot read the frontend source .*frontend-subtracker[\\/]src[\\/]app[\\/]subscriptions[\\/]no-such-file\.ts$/,
      );
    });

    it('throws with the name of a symbol the file does not have', () => {
      const source = parse("export const OTHER = 'x';");
      expect(() => source.stringRecord('LABELS')).toThrow(
        `LABELS in ${FILE}: no exported const of this name`,
      );
    });

    it('ignores a const that is not exported', () => {
      const source = parse("const LABELS = { a: 'x' };");
      expect(() => source.stringRecord('LABELS')).toThrow(
        `LABELS in ${FILE}: no exported const of this name`,
      );
    });

    it('throws on a function call as the value', () => {
      const source = parse("export const LABELS = buildLabels('pl');");
      expect(() => source.stringRecord('LABELS')).toThrow(
        `LABELS in ${FILE}: expected an object literal, found CallExpression`,
      );
      expect(() => source.numberConst('LABELS')).toThrow(
        `LABELS in ${FILE}: expected a number literal, found CallExpression`,
      );
    });
  });
});
