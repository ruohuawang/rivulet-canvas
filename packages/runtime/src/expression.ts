import { DANGEROUS_KEYS } from '@rcp/protocol';

export type NumericValue = number;
export type RuntimeValue = number | boolean | string | number[];

export type AstNode =
  | { kind: 'lit'; value: RuntimeValue }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: string; arg: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'cond'; cond: AstNode; then: AstNode; else: AstNode }
  | { kind: 'call'; name: string; args: AstNode[] }
  | { kind: 'array'; items: AstNode[] }
  | { kind: 'index'; target: AstNode; index: AstNode }
  | { kind: 'field'; target: AstNode; field: 'x' | 'y' };

export class ExpressionError extends Error {
  constructor(message: string, public readonly code = 'EXPRESSION_ERROR') {
    super(message);
    this.name = 'ExpressionError';
  }
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'str'; value: string }
  | { type: 'ident'; value: string }
  | { type: 'op' | 'punct'; value: string };

const FORBIDDEN_IDENTIFIERS = new Set(['eval', 'Function', 'import', 'require', 'constructor', 'prototype', '__proto__', 'window', 'globalThis', 'process', 'this', 'NaN', 'Infinity']);

export function tokenize(source: string): Token[] {
  if (source.length > 8192) throw new ExpressionError('Expression exceeds 8192 character limit', 'EXPR_TOO_LONG');
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let value = '';
      i++;
      let closed = false;
      while (i < source.length) {
        const c = source[i++];
        if (c === quote) { closed = true; break; }
        if (c === '\\') {
          const esc = source[i++];
          if (esc === 'n') value += '\n';
          else if (esc === 't') value += '\t';
          else if (esc === 'r') value += '\r';
          else if (esc === '"' || esc === "'" || esc === '\\') value += esc;
          else throw new ExpressionError(`Unsupported escape sequence \\${esc}`, 'INVALID_ESCAPE');
        } else value += c;
      }
      if (!closed) throw new ExpressionError('Unterminated string literal');
      tokens.push({ type: 'str', value });
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(source[i + 1] ?? ''))) {
      const start = i;
      while (i < source.length && /[\d.eE+-]/.test(source[i])) {
        if ((source[i] === '+' || source[i] === '-') && !/[eE]/.test(source[i - 1])) break;
        i++;
      }
      const raw = source.slice(start, i);
      const num = Number(raw);
      if (!Number.isFinite(num)) throw new ExpressionError(`Invalid numeric literal "${raw}"`);
      tokens.push({ type: 'num', value: num });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) i++;
      const word = source.slice(start, i);
      if (DANGEROUS_KEYS.has(word) || FORBIDDEN_IDENTIFIERS.has(word) || word.startsWith('__')) {
        throw new ExpressionError(`Identifier "${word}" is forbidden by sandbox policy`, 'FORBIDDEN_IDENTIFIER');
      }
      tokens.push({ type: 'ident', value: word });
      continue;
    }
    const two = source.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '&&', '||', '**'].includes(two)) {
      tokens.push({ type: 'op', value: two === '**' ? '^' : two });
      i += 2;
      continue;
    }
    if ('+-*/^%<>=!?:'.includes(ch)) {
      if (ch === '=' && source[i + 1] !== '=') throw new ExpressionError('Assignment "=" is not allowed; use "==" for comparison');
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if ('(),[].'.includes(ch)) {
      tokens.push({ type: 'punct', value: ch });
      i++;
      continue;
    }
    throw new ExpressionError(`Unexpected character "${ch}" in expression`);
  }
  return tokens;
}

export const FUNCTION_NAMES = new Set([
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt', 'abs', 'exp', 'ln', 'log', 'log10', 'pow',
  'floor', 'ceil', 'round', 'min', 'max', 'clamp', 'lerp', 'hypot', 'sigmoid', 'relu',
  'vec', 'dot', 'length', 'normalize', 'range', 'sum', 'mean', 'first', 'last',
]);

export interface ParseLimits { maxDepth: number; maxNodes: number; maxArrayItems: number }
const DEFAULT_LIMITS: ParseLimits = { maxDepth: 32, maxNodes: 512, maxArrayItems: 1024 };

export function parseExpression(source: string, limits: Partial<ParseLimits> = {}): AstNode {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const tokens = tokenize(source);
  let pos = 0;
  let count = 0;

  const peek = (): Token => tokens[pos] ?? { type: 'op', value: '\0' };
  const consume = (): Token => tokens[pos++] as Token;
  const matchOp = (val: string): boolean => {
    const t = peek();
    if (t.value === val) { pos++; return true; }
    return false;
  };

  function node<T extends AstNode>(n: T, depth: number): T {
    count++;
    if (count > lim.maxNodes) throw new ExpressionError(`AST node limit exceeded (${lim.maxNodes})`, 'AST_LIMIT');
    if (depth > lim.maxDepth) throw new ExpressionError(`AST depth exceeds ${lim.maxDepth}`, 'AST_LIMIT');
    return n;
  }

  function parsePrimary(depth: number): AstNode {
    const t = peek();
    if (t.type === 'num') { consume(); return node({ kind: 'lit', value: t.value }, depth); }
    if (t.type === 'str') { consume(); return node({ kind: 'lit', value: t.value }, depth); }
    if (t.type === 'ident') {
      consume();
      if (t.value === 'true') return node({ kind: 'lit', value: true }, depth);
      if (t.value === 'false') return node({ kind: 'lit', value: false }, depth);
      if (matchOp('(')) {
        if (!FUNCTION_NAMES.has(t.value)) throw new ExpressionError(`Function "${t.value}" is not in the whitelist`, 'UNAUTHORIZED_FUNCTION');
        const args: AstNode[] = [];
        if (!matchOp(')')) {
          do { args.push(parseExpressionInner(depth + 1)); } while (matchOp(','));
          if (!matchOp(')')) throw new ExpressionError('Expected ")" after function arguments');
        }
        return node({ kind: 'call', name: t.value, args }, depth);
      }
      if (['and', 'or', 'not', 'in', 'new', 'while', 'for', 'function'].includes(t.value)) {
        throw new ExpressionError(`Unexpected keyword "${t.value}"`);
      }
      return parsePostfix(node({ kind: 'var', name: t.value }, depth), depth);
    }
    if (t.type === 'punct' && t.value === '(') {
      consume();
      const inner = parseExpressionInner(depth + 1);
      if (!matchOp(')')) throw new ExpressionError('Missing closing ")"');
      return inner;
    }
    if (t.type === 'punct' && t.value === '[') {
      consume();
      const items: AstNode[] = [];
      if (!matchOp(']')) {
        do {
          if (items.length >= lim.maxArrayItems) throw new ExpressionError('Array literal item limit exceeded');
          items.push(parseExpressionInner(depth + 1));
        } while (matchOp(','));
        if (!matchOp(']')) throw new ExpressionError('Missing closing "]"');
      }
      return node({ kind: 'array', items }, depth);
    }
    throw new ExpressionError(`Unexpected token "${t.value}"`);
  }

  function parsePostfix(base: AstNode, depth: number): AstNode {
    let cur = base;
    for (;;) {
      if (matchOp('.')) {
        const field = consume();
        if (field.type !== 'ident' || (field.value !== 'x' && field.value !== 'y')) {
          throw new ExpressionError(`Only .x and .y vector fields are allowed (got "${field.value}")`, 'PROPERTY_ACCESS_DENIED');
        }
        cur = node({ kind: 'field', target: cur, field: field.value }, depth + 1);
      } else if (matchOp('[')) {
        const index = parseExpressionInner(depth + 1);
        if (index.kind === 'lit' && typeof index.value === 'string') {
          throw new ExpressionError('String property indexing is forbidden', 'PROPERTY_ACCESS_DENIED');
        }
        if (!matchOp(']')) throw new ExpressionError('Missing closing "]" for index');
        cur = node({ kind: 'index', target: cur, index }, depth + 1);
      } else {
        break;
      }
    }
    return cur;
  }

  function parseUnary(depth: number): AstNode {
    if (matchOp('-') || matchOp('+') || matchOp('!') || matchOp('not')) {
      const t = tokens[pos - 1];
      const op = String(t.value);
      return node({ kind: 'unary', op: op === 'not' ? '!' : op, arg: parseUnary(depth + 1) }, depth);
    }
    return parsePower(depth);
  }

  function parsePower(depth: number): AstNode {
    const left = parsePrimary(depth);
    if (matchOp('^')) {
      const right = parseUnary(depth + 1); // right-associative; supports negative exponents
      return node({ kind: 'binary', op: '^', left, right }, depth);
    }
    return left;
  }

  function parseBinary(minPrec: number, depth: number): AstNode {
    let left = parseUnary(depth);
    const prec: Record<string, number> = {
      '||': 1, or: 1, '&&': 2, and: 2, '==': 3, '!=': 3,
      '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6,
    };
    for (;;) {
      const t = peek();
      const op = String(t.value);
      const p = (t.type === 'op' || t.type === 'ident') ? prec[op] : undefined;
      if (p === undefined || p < minPrec) break;
      consume();
      const right = parseBinary(p + 1, depth + 1);
      left = node({ kind: 'binary', op, left, right }, depth + 1);
    }
    return left;
  }

  function parseExpressionInner(depth: number): AstNode {
    const cond = parseBinary(1, depth);
    if (matchOp('?')) {
      const thenBranch = parseExpressionInner(depth + 1);
      if (!matchOp(':')) throw new ExpressionError('Expected ":" in conditional expression');
      const elseBranch = parseExpressionInner(depth + 1);
      return node({ kind: 'cond', cond, then: thenBranch, else: elseBranch }, depth);
    }
    return cond;
  }

  const ast = parseExpressionInner(1);
  if (pos < tokens.length) throw new ExpressionError(`Unexpected trailing token "${tokens[pos].value}"`);
  return ast;
}

export function collectIdentifiers(ast: AstNode): Set<string> {
  const out = new Set<string>();
  function walk(n: AstNode) {
    switch (n.kind) {
      case 'var': out.add(n.name); break;
      case 'unary': walk(n.arg); break;
      case 'binary': walk(n.left); walk(n.right); break;
      case 'cond': walk(n.cond); walk(n.then); walk(n.else); break;
      case 'call': n.args.forEach(walk); break;
      case 'array': n.items.forEach(walk); break;
      case 'index': walk(n.target); walk(n.index); break;
      case 'field': walk(n.target); break;
      default: break;
    }
  }
  walk(ast);
  return out;
}

const MAX_ARRAY = 100000;

function assertFinite(n: number): number {
  if (!Number.isFinite(n)) throw new ExpressionError('Non-finite numeric result (NaN or Infinity)', 'NON_FINITE_RESULT');
  return n;
}

function toNum(v: RuntimeValue): number {
  if (typeof v !== 'number') throw new ExpressionError(`Expected number, got ${Array.isArray(v) ? 'array' : typeof v}`);
  return assertFinite(v);
}

function toBool(v: RuntimeValue): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  throw new ExpressionError('Expected boolean value in condition');
}

function vecOp(a: RuntimeValue, b: RuntimeValue, fn: (x: number, y: number) => number, scalarRight: boolean): number[] {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length || a.length > MAX_ARRAY) throw new ExpressionError('Vector length mismatch');
    return a.map((x, i) => assertFinite(fn(x, b[i])));
  }
  if (Array.isArray(a) && typeof b === 'number') return a.map(x => assertFinite(fn(x, b)));
  if (scalarRight && !Array.isArray(a) && Array.isArray(b)) return b.map(y => assertFinite(fn(a as number, y)));
  throw new ExpressionError('Unsupported operand types for vector arithmetic');
}

export interface EvalBudget { ops: number; maxOps: number }

export function evaluateAst(ast: AstNode, scope: Record<string, RuntimeValue>, budget: EvalBudget = { ops: 0, maxOps: 200000 }): RuntimeValue {
  budget.ops++;
  if (budget.ops > budget.maxOps) throw new ExpressionError('Expression evaluation budget exceeded', 'EVAL_BUDGET');

  switch (ast.kind) {
    case 'lit': return ast.value;
    case 'var': {
      if (!Object.prototype.hasOwnProperty.call(scope, ast.name)) throw new ExpressionError(`Unknown variable "${ast.name}"`, 'UNKNOWN_VARIABLE');
      return scope[ast.name];
    }
    case 'unary': {
      const v = evaluateAst(ast.arg, scope, budget);
      if (ast.op === '-') {
        if (Array.isArray(v)) return v.map(x => assertFinite(-x));
        return assertFinite(-toNum(v));
      }
      if (ast.op === '+') return toNum(v);
      return !toBool(v);
    }
    case 'binary': {
      if (ast.op === 'and' || ast.op === '&&') {
        const l = evaluateAst(ast.left, scope, budget);
        return toBool(l) ? toBool(evaluateAst(ast.right, scope, budget)) : false;
      }
      if (ast.op === 'or' || ast.op === '||') {
        const l = evaluateAst(ast.left, scope, budget);
        return toBool(l) ? true : toBool(evaluateAst(ast.right, scope, budget));
      }
      const l = evaluateAst(ast.left, scope, budget);
      const r = evaluateAst(ast.right, scope, budget);
      switch (ast.op) {
        case '+':
          if (typeof l === 'string' && typeof r === 'string') return l + r;
          if (Array.isArray(l) || Array.isArray(r)) return vecOp(l, r, (x, y) => x + y, true);
          return assertFinite(toNum(l) + toNum(r));
        case '-':
          if (Array.isArray(l) || Array.isArray(r)) return vecOp(l, r, (x, y) => x - y, false);
          return assertFinite(toNum(l) - toNum(r));
        case '*':
          if (Array.isArray(l) || Array.isArray(r)) return vecOp(l, r, (x, y) => x * y, true);
          return assertFinite(toNum(l) * toNum(r));
        case '/': {
          const rn = toNum(r);
          if (rn === 0) throw new ExpressionError('Division by zero', 'NON_FINITE_RESULT');
          if (Array.isArray(l)) return l.map(x => assertFinite(x / rn));
          return assertFinite(toNum(l) / rn);
        }
        case '^': return assertFinite(Math.pow(toNum(l), toNum(r)));
        case '%': return assertFinite(toNum(l) % toNum(r));
        case '==': return l === r;
        case '!=': return l !== r;
        case '<': return toNum(l) < toNum(r);
        case '<=': return toNum(l) <= toNum(r);
        case '>': return toNum(l) > toNum(r);
        case '>=': return toNum(l) >= toNum(r);
        default: throw new ExpressionError(`Unknown operator "${ast.op}"`);
      }
    }
    case 'cond': return toBool(evaluateAst(ast.cond, scope, budget)) ? evaluateAst(ast.then, scope, budget) : evaluateAst(ast.else, scope, budget);
    case 'array': {
      const arr = ast.items.map(i => evaluateAst(i, scope, budget));
      if (arr.some(Array.isArray)) throw new ExpressionError('Nested arrays are not supported in vector runtime');
      return arr as number[];
    }
    case 'index': {
      const target = evaluateAst(ast.target, scope, budget);
      const idx = toNum(evaluateAst(ast.index, scope, budget));
      if (!Array.isArray(target) || !Number.isInteger(idx) || idx < 0 || idx >= target.length) throw new ExpressionError('Array index out of bounds or non-array target');
      return target[idx];
    }
    case 'field': {
      const target = evaluateAst(ast.target, scope, budget);
      if (!Array.isArray(target) || target.length !== 2) throw new ExpressionError('Property .x/.y requires a vector2');
      return target[ast.field === 'x' ? 0 : 1];
    }
    case 'call': return callFunction(ast.name, ast.args.map(a => evaluateAst(a, scope, budget)), budget);
  }
}

function charge(budget: EvalBudget, amount: number): void {
  budget.ops += amount;
  if (budget.ops > budget.maxOps) throw new ExpressionError('Evaluation operation budget exceeded', 'EVAL_BUDGET');
}

function callFunction(name: string, args: RuntimeValue[], budget: EvalBudget): RuntimeValue {
  const nums = () => args.map(toNum);
  switch (name) {
    case 'sin': return assertFinite(Math.sin(toNum(args[0])));
    case 'cos': return assertFinite(Math.cos(toNum(args[0])));
    case 'tan': return assertFinite(Math.tan(toNum(args[0])));
    case 'asin': return assertFinite(Math.asin(toNum(args[0])));
    case 'acos': return assertFinite(Math.acos(toNum(args[0])));
    case 'atan': return assertFinite(Math.atan(toNum(args[0])));
    case 'atan2': return assertFinite(Math.atan2(toNum(args[0]), toNum(args[1])));
    case 'sqrt': return assertFinite(Math.sqrt(toNum(args[0])));
    case 'abs': {
      const a = args[0];
      if (Array.isArray(a)) return a.map(x => Math.abs(x));
      return assertFinite(Math.abs(toNum(a)));
    }
    case 'exp': return assertFinite(Math.exp(toNum(args[0])));
    case 'ln': return assertFinite(Math.log(toNum(args[0])));
    case 'log': return assertFinite(Math.log(toNum(args[0])));
    case 'log10': return assertFinite(Math.log10(toNum(args[0])));
    case 'pow': return assertFinite(Math.pow(toNum(args[0]), toNum(args[1])));
    case 'min': {
      const vals = args.length === 1 && Array.isArray(args[0]) ? args[0] : nums();
      return assertFinite(Math.min(...vals));
    }
    case 'max': {
      const vals = args.length === 1 && Array.isArray(args[0]) ? args[0] : nums();
      return assertFinite(Math.max(...vals));
    }
    case 'clamp': return assertFinite(Math.min(Math.max(toNum(args[0]), toNum(args[1])), toNum(args[2])));
    case 'lerp': { const a = toNum(args[0]); return assertFinite(a + (toNum(args[1]) - a) * toNum(args[2])); }
    case 'hypot': return assertFinite(Math.hypot(...nums()));
    case 'floor': return assertFinite(Math.floor(toNum(args[0])));
    case 'ceil': return assertFinite(Math.ceil(toNum(args[0])));
    case 'round': return assertFinite(Math.round(toNum(args[0])));
    case 'sigmoid': return assertFinite(1 / (1 + Math.exp(-toNum(args[0]))));
    case 'relu': return assertFinite(Math.max(0, toNum(args[0])));
    case 'vec': return [assertFinite(toNum(args[0])), assertFinite(toNum(args[1]))];
    case 'dot': {
      const a = args[0], b = args[1];
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length > MAX_ARRAY) throw new ExpressionError('dot() expects equal-length arrays');
      charge(budget, a.length);
      return assertFinite(a.reduce((acc, x, i) => acc + x * b[i], 0));
    }
    case 'length': {
      const a = args[0];
      if (!Array.isArray(a)) throw new ExpressionError('length() expects a vector/array');
      charge(budget, a.length);
      return assertFinite(Math.sqrt(a.reduce((s, x) => s + x * x, 0)));
    }
    case 'normalize': {
      const a = args[0];
      if (!Array.isArray(a)) throw new ExpressionError('normalize() expects a vector');
      charge(budget, a.length);
      const len = Math.sqrt(a.reduce((s, x) => s + x * x, 0));
      if (len === 0) throw new ExpressionError('Cannot normalize zero vector');
      return a.map(x => assertFinite(x / len));
    }
    case 'range': {
      const start = toNum(args[0]);
      const end = args.length > 1 ? toNum(args[1]) : start;
      const step = args.length > 2 ? toNum(args[2]) : 1;
      const from = args.length > 1 ? start : 0;
      if (step === 0) throw new ExpressionError('range() step cannot be 0');
      const len = Math.ceil((end - from) / step);
      if (!Number.isFinite(len) || len < 0 || len > MAX_ARRAY) throw new ExpressionError(`range() exceeds ${MAX_ARRAY} item limit or negative length`);
      charge(budget, len);
      return Array.from({ length: len }, (_, i) => assertFinite(from + i * step));
    }
    case 'sum': { const a = args[0]; if (!Array.isArray(a)) throw new ExpressionError('sum() expects array'); charge(budget, a.length); return assertFinite(a.reduce((s, x) => s + x, 0)); }
    case 'mean': { const a = args[0]; if (!Array.isArray(a) || !a.length) throw new ExpressionError('mean() expects non-empty array'); charge(budget, a.length); return assertFinite(a.reduce((s, x) => s + x, 0) / a.length); }
    case 'first': {
      const a = args[0];
      if (!Array.isArray(a) || a.length === 0) throw new ExpressionError('first() expects a non-empty array');
      return a[0];
    }
    case 'last': {
      const a = args[0];
      if (!Array.isArray(a) || a.length === 0) throw new ExpressionError('last() expects a non-empty array');
      return a[a.length - 1];
    }
    default: throw new ExpressionError(`Function "${name}" not allowed`, 'UNAUTHORIZED_FUNCTION');
  }
}
