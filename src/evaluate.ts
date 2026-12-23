import ts from "typescript";
import type { Static } from "./index.ts";

export class NotStatic extends Error {
  readonly node: ts.Node;
  constructor(node: ts.Node, message: string) {
    super(message);
    this.node = node;
  }
}

/**
 * Evaluates a closed expression. Identifiers are rejected on purpose: if an
 * assumption could mention `DEFAULT_TTL`, editing that constant would change an
 * approved decision without touching its declaration.
 */
export function evaluate(node: ts.Expression): Static {
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    return evaluate(node.expression);
  }
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return finite(node, Number(node.text));
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(node)) {
    const value = evaluate(node.operand);
    if (typeof value === "number" && node.operator === ts.SyntaxKind.MinusToken) return finite(node, -value);
  }
  if (ts.isBinaryExpression(node)) {
    const left = evaluate(node.left);
    const right = evaluate(node.right);
    if (typeof left === "number" && typeof right === "number") {
      switch (node.operatorToken.kind) {
        case ts.SyntaxKind.PlusToken: return finite(node, left + right);
        case ts.SyntaxKind.MinusToken: return finite(node, left - right);
        case ts.SyntaxKind.AsteriskToken: return finite(node, left * right);
        case ts.SyntaxKind.SlashToken: return finite(node, left / right);
      }
    }
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(evaluate);
  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries([...properties(node)].map(([key, value]) => [key, evaluate(value)]));
  }
  throw new NotStatic(node, `\`${node.getText()}\` is not a closed literal`);
}

/** The properties of an object literal that has only plain, unique `key: value` entries. */
export function properties(node: ts.ObjectLiteralExpression): Map<string, ts.Expression> {
  const result = new Map<string, ts.Expression>();
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) {
      throw new NotStatic(property, `\`${property.getText()}\` is not a plain \`key: value\` property`);
    }
    const key = property.name.text;
    if (key === "__proto__" || result.has(key)) throw new NotStatic(property, `\`${key}\` is not allowed here`);
    result.set(key, property.initializer);
  }
  return result;
}

function finite(node: ts.Node, value: number): number {
  if (!Number.isFinite(value)) throw new NotStatic(node, `\`${node.getText()}\` is not a finite number`);
  return value === 0 ? 0 : value;
}

/** JSON with sorted keys, so that equal values have equal text. */
export function canonical(value: Static): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
