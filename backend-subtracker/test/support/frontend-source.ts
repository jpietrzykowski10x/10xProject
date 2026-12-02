import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

// The contract specs compare backend values with the frontend's own copies. A frontend file
// imports Angular, so it cannot be imported here: it is read as text and its literals are taken
// from the TypeScript AST, which does not care about formatting or comments.

// Every CI job checks out the whole repository, so the frontend sources are there next to the
// backend.
const FRONTEND_APP_DIR = resolve(
  import.meta.dirname,
  '../../../frontend-subtracker/src/app',
);

export type RecordFieldValue = string | number;

export interface FrontendSource {
  // `export type Name = 'a' | 'b'` → ['a', 'b'].
  stringUnion(typeName: string): string[];
  // `export const NAME = ['a', 'b'] as const` → ['a', 'b'].
  constArray(name: string): string[];
  // `export const NAME = 1_000` → 1000.
  numberConst(name: string): number;
  // `export const NAME: Record<…> = { a: 'x', 'b-c': 'y' }` → { a: 'x', 'b-c': 'y' }.
  stringRecord(name: string): Record<string, string>;
  // `export const NAME = [{ a: 'x', n: 1 }, …]` → [{ a: 'x', n: 1 }, …].
  recordArray(name: string): Record<string, RecordFieldValue>[];
}

// Reads a file of frontend-subtracker/src/app; a missing file throws with its path.
export function readFrontendSource(relativePath: string): FrontendSource {
  const path = resolve(FRONTEND_APP_DIR, relativePath);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read the frontend source ${path}`, {
      cause: error,
    });
  }
  return parseFrontendSource(
    text,
    `frontend-subtracker/src/app/${relativePath}`,
  );
}

// The same over a given text, so the helper's own spec needs no real frontend file. Only exported
// declarations count; a missing symbol or a shape other than the expected one throws with the
// symbol's name and the file's, never an empty result that would compare nothing with nothing.
export function parseFrontendSource(
  text: string,
  fileName: string,
): FrontendSource {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest);

  const fail = (name: string, problem: string): never => {
    throw new Error(`${name} in ${fileName}: ${problem}`);
  };

  const initializer = (name: string): ts.Expression => {
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement) || !isExported(statement)) {
        continue;
      }
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === name
        ) {
          return declaration.initializer === undefined
            ? fail(name, 'the exported const has no value')
            : unwrap(declaration.initializer);
        }
      }
    }
    return fail(name, 'no exported const of this name');
  };

  const stringOf = (name: string, node: ts.Node): string =>
    ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
      ? node.text
      : fail(name, `expected a string literal, found ${kindOf(node)}`);

  const numberOf = (name: string, node: ts.Node): number => {
    if (ts.isNumericLiteral(node)) {
      return Number(node.text.replaceAll('_', ''));
    }
    if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(node.operand)
    ) {
      return -numberOf(name, node.operand);
    }
    return fail(name, `expected a number literal, found ${kindOf(node)}`);
  };

  const elementsOf = (name: string): readonly ts.Expression[] => {
    const value = initializer(name);
    return ts.isArrayLiteralExpression(value)
      ? value.elements.map(unwrap)
      : fail(name, `expected an array literal, found ${kindOf(value)}`);
  };

  // `{ key: value }` with identifier or string keys; the values are left to `read`.
  const objectOf = <T>(
    name: string,
    node: ts.Node,
    read: (value: ts.Expression) => T,
  ): Record<string, T> => {
    if (!ts.isObjectLiteralExpression(node)) {
      return fail(name, `expected an object literal, found ${kindOf(node)}`);
    }
    const result: Record<string, T> = {};
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property)) {
        return fail(name, `unsupported member ${kindOf(property)}`);
      }
      const key = property.name;
      if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) {
        return fail(name, `unsupported key ${kindOf(key)}`);
      }
      result[key.text] = read(unwrap(property.initializer));
    }
    return result;
  };

  return {
    stringUnion(typeName) {
      for (const statement of source.statements) {
        if (
          ts.isTypeAliasDeclaration(statement) &&
          isExported(statement) &&
          statement.name.text === typeName
        ) {
          let type = statement.type;
          while (ts.isParenthesizedTypeNode(type)) {
            type = type.type;
          }
          const members = ts.isUnionTypeNode(type) ? type.types : [type];
          return members.map((member) =>
            ts.isLiteralTypeNode(member)
              ? stringOf(typeName, member.literal)
              : fail(
                  typeName,
                  `expected a string literal type, found ${kindOf(member)}`,
                ),
          );
        }
      }
      return fail(typeName, 'no exported type of this name');
    },
    constArray(name) {
      return elementsOf(name).map((element) => stringOf(name, element));
    },
    numberConst(name) {
      return numberOf(name, initializer(name));
    },
    stringRecord(name) {
      return objectOf(name, initializer(name), (value) =>
        stringOf(name, value),
      );
    },
    recordArray(name) {
      return elementsOf(name).map((element) =>
        objectOf(name, element, (value) =>
          ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)
            ? value.text
            : numberOf(name, value),
        ),
      );
    },
  };
}

function isExported(statement: ts.Statement): boolean {
  return (
    ts.canHaveModifiers(statement) &&
    (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    )
  );
}

// `x as const`, `x satisfies T`, `(x)` and `<T>x` all hold the literal x.
function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function kindOf(node: ts.Node): string {
  return ts.SyntaxKind[node.kind];
}
