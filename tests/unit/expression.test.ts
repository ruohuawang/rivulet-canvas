import { describe, expect, it } from 'vitest';
import { evaluateAst, parseExpression } from '@rcp/runtime';

describe('safe expression AST', () => {
  it('evaluates arithmetic, vector, range and aggregate functions', () => {
    expect(evaluateAst(parseExpression('2 + 3 * 4'), {})).toBe(14);
    expect(evaluateAst(parseExpression('sum(range(1, 5))'), {})).toBe(10);
    expect(evaluateAst(parseExpression('mean([2, 4, 6])'), {})).toBe(4);
    expect(evaluateAst(parseExpression('sqrt(9) + abs(-2)'), {})).toBe(5);
    expect(evaluateAst(parseExpression('p.x + p.y'), { p: [3, 4] })).toBe(7);
  });

  it('rejects eval, Function, globals, imports and arbitrary property access', () => {
    for (const src of [
      'eval("1+1")', 'Function("return 1")()', 'globalThis', 'window', 'process',
      'constructor', '__proto__', 'import("fs")', 'require("fs")', 'a.constructor', 'a["x"]',
    ]) {
      expect(() => parseExpression(src), src).toThrow();
    }
  });

  it('enforces AST depth, node count and evaluation budgets', () => {
    expect(() => parseExpression('('.repeat(12) + '1' + ')'.repeat(12), { maxDepth: 8 })).toThrow();
    expect(() => evaluateAst(parseExpression('sum(range(1, 100000))'), {}, { ops: 0, maxOps: 50 })).toThrow();
  });
});
