import { ComposeError, fail, isRecord } from './errors';

/**
 * Safe value expressions for the compositional graphics Core.
 * No `eval`, no `Function`: a small tokenizer and recursive-descent parser over numbers, strings,
 * variables, arithmetic, comparisons, logical operators and a fixed set of deterministic functions.
 */

export interface Env {
  vars: Record<string, unknown>;
  parent?: Env;
  budget?: { values: number; chars: number };
}

export const childEnv = (parent: Env, vars: Record<string, unknown>): Env => ({ vars, parent });

export function lookup(env: Env | undefined, name: string): { found: boolean; value: unknown } {
  let cur = env;
  while (cur) {
    if (Object.prototype.hasOwnProperty.call(cur.vars, name)) return { found: true, value: cur.vars[name] };
    cur = cur.parent;
  }
  return { found: false, value: undefined };
}

const MAX_EXPR_LENGTH = 240;
const MAX_DEPTH = 24;

type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'id'; v: string } | { t: 'op'; v: string };

function tokenize(src: string, path: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const text = src.slice(i, j);
      if ((text.match(/\./g)?.length ?? 0) > 1) fail('COMPOSE_EXPR', path, `Invalid number "${text}" in expression`);
      out.push({ t: 'num', v: Number(text) });
      i = j; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) { s += src[j + 1]; j += 2; continue; }
        s += src[j++];
      }
      if (j >= src.length) fail('COMPOSE_EXPR', path, 'Unterminated string in expression');
      out.push({ t: 'str', v: s });
      i = j + 1; continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j++;
      out.push({ t: 'id', v: src.slice(i, j) });
      i = j; continue;
    }
    const two = src.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/%^<>!(),[].'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    fail('COMPOSE_EXPR', path, `Unexpected character "${c}" in expression`);
  }
  return out;
}

const num = (v: unknown, path: string, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('COMPOSE_EXPR', path, `${what} expects a finite number`);
  return v;
};

/** Deterministic hash in [0, 1) used for fixed-seed illustrative data. */
export function hash01(seed: number, ...rest: number[]): number {
  let h = (2166136261 ^ Math.imul(Math.floor(seed * 1000) | 0, 2654435761)) >>> 0;
  for (const value of rest) {
    h = (h ^ Math.imul(Math.floor(value * 1000) | 0, 2246822519)) >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function callFn(name: string, args: unknown[], path: string): unknown {
  const n = (i: number) => num(args[i], path, `${name}() argument ${i + 1}`);
  switch (name) {
    case 'min': return Math.min(...args.map((_, i) => n(i)));
    case 'max': return Math.max(...args.map((_, i) => n(i)));
    case 'abs': return Math.abs(n(0));
    case 'floor': return Math.floor(n(0));
    case 'ceil': return Math.ceil(n(0));
    case 'sqrt': return Math.sqrt(Math.max(0, n(0)));
    case 'sign': return Math.sign(n(0));
    case 'pow': return Math.pow(n(0), n(1));
    case 'clamp': return Math.min(n(2), Math.max(n(1), n(0)));
    case 'round': {
      const digits = args.length > 1 ? n(1) : 0;
      const f = Math.pow(10, Math.max(0, Math.min(6, Math.round(digits))));
      return Math.round(n(0) * f) / f;
    }
    case 'fmt': {
      const digits = args.length > 1 ? Math.max(0, Math.min(6, Math.round(n(1)))) : 2;
      const value = n(0);
      const text = value.toFixed(digits);
      return Object.is(parseFloat(text), -0) ? (0).toFixed(digits) : text;
    }
    case 'str': return args[0] === null || args[0] === undefined ? '' : formatScalar(args[0]);
    case 'len': {
      const v = args[0];
      if (Array.isArray(v)) return v.length;
      if (typeof v === 'string') return [...v].length;
      if (isRecord(v)) return Object.keys(v).length;
      return 0;
    }
    case 'hash': {
      if (!args.length) fail('COMPOSE_EXPR', path, 'hash() needs at least a seed');
      const [seed, ...rest] = args.map((_, i) => n(i));
      return hash01(seed, ...rest);
    }
    case 'if': return args[0] ? args[1] : args[2];
    default: fail('COMPOSE_EXPR', path, `Unknown function "${name}()" in expression`);
  }
}

function formatScalar(value: unknown): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    if (Number.isInteger(value)) return String(value);
    return String(Math.round(value * 10000) / 10000);
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value === null || value === undefined) return '';
  return JSON.stringify(value);
}

export function isTruthy(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  return v !== null && v !== undefined;
}

function equals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equals(v, b[i]));
  return false;
}

class Parser {
  private i = 0;
  constructor(private readonly toks: Tok[], private readonly env: Env | undefined, private readonly path: string, private depth = 0) {}

  private peek(): Tok | undefined { return this.toks[this.i]; }
  private eat(v: string): boolean {
    const t = this.peek();
    if (t && t.t === 'op' && t.v === v) { this.i++; return true; }
    return false;
  }
  private expect(v: string): void {
    if (!this.eat(v)) fail('COMPOSE_EXPR', this.path, `Expected "${v}" in expression`);
  }
  private enter(): void {
    if (++this.depth > MAX_DEPTH) fail('COMPOSE_EXPR', this.path, 'Expression nesting is too deep');
  }
  parse(): unknown {
    const value = this.or();
    if (this.i < this.toks.length) fail('COMPOSE_EXPR', this.path, `Unexpected token "${String(this.toks[this.i].v)}" in expression`);
    return value;
  }
  private or(): unknown {
    let left = this.and();
    while (this.eat('||')) { const right = this.and(); left = isTruthy(left) || isTruthy(right); }
    return left;
  }
  private and(): unknown {
    let left = this.cmp();
    while (this.eat('&&')) { const right = this.cmp(); left = isTruthy(left) && isTruthy(right); }
    return left;
  }
  private cmp(): unknown {
    const left = this.add();
    for (const op of ['==', '!=', '<=', '>=', '<', '>']) {
      if (this.eat(op)) {
        const right = this.add();
        if (op === '==') return equals(left, right);
        if (op === '!=') return !equals(left, right);
        const a = num(left, this.path, `"${op}"`), b = num(right, this.path, `"${op}"`);
        return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b;
      }
    }
    return left;
  }
  private add(): unknown {
    let left = this.mul();
    for (;;) {
      if (this.eat('+')) {
        const right = this.mul();
        left = typeof left === 'string' || typeof right === 'string'
          ? formatScalar(left) + formatScalar(right)
          : num(left, this.path, '"+"') + num(right, this.path, '"+"');
      } else if (this.eat('-')) left = num(left, this.path, '"-"') - num(this.mul(), this.path, '"-"');
      else return left;
    }
  }
  private mul(): unknown {
    let left = this.unary();
    for (;;) {
      if (this.eat('*')) left = num(left, this.path, '"*"') * num(this.unary(), this.path, '"*"');
      else if (this.eat('/')) {
        const d = num(this.unary(), this.path, '"/"');
        if (d === 0) fail('COMPOSE_EXPR', this.path, 'Division by zero in expression');
        left = num(left, this.path, '"/"') / d;
      } else if (this.eat('%')) {
        const d = num(this.unary(), this.path, '"%"');
        if (d === 0) fail('COMPOSE_EXPR', this.path, 'Modulo by zero in expression');
        left = num(left, this.path, '"%"') % d;
      } else return left;
    }
  }
  private unary(): unknown {
    if (this.eat('-')) return -num(this.unary(), this.path, 'unary "-"');
    if (this.eat('+')) return num(this.unary(), this.path, 'unary "+"');
    if (this.eat('!')) return !isTruthy(this.unary());
    return this.power();
  }
  private power(): unknown {
    const base = this.postfix();
    if (this.eat('^')) { this.enter(); const exp = this.unary(); return Math.pow(num(base, this.path, '"^"'), num(exp, this.path, '"^"')); }
    return base;
  }
  private postfix(): unknown {
    let value = this.primary();
    for (;;) {
      if (this.eat('.')) {
        const t = this.peek();
        if (!t || t.t !== 'id') fail('COMPOSE_EXPR', this.path, 'Expected a property name after "."');
        this.i++;
        value = isRecord(value) || Array.isArray(value) ? (value as Record<string, unknown>)[t.v] : undefined;
      } else if (this.eat('[')) {
        const key = this.or();
        this.expect(']');
        if (Array.isArray(value)) value = value[num(key, this.path, 'index')];
        else if (isRecord(value) && typeof key === 'string') value = value[key];
        else value = undefined;
      } else return value;
    }
  }
  private primary(): unknown {
    this.enter();
    const t = this.peek();
    if (!t) fail('COMPOSE_EXPR', this.path, 'Unexpected end of expression');
    if (t.t === 'num' || t.t === 'str') { this.i++; return t.v; }
    if (t.t === 'op' && t.v === '(') { this.i++; const v = this.or(); this.expect(')'); return v; }
    if (t.t === 'id') {
      this.i++;
      const name = t.v;
      if (this.eat('(')) {
        const args: unknown[] = [];
        if (!this.eat(')')) {
          do { args.push(this.or()); } while (this.eat(','));
          this.expect(')');
        }
        return callFn(name, args, this.path);
      }
      if (name === 'true') return true;
      if (name === 'false') return false;
      if (name === 'null') return null;
      const key = name.startsWith('$') ? name.slice(1) : name;
      const found = lookup(this.env, key);
      if (!found.found) fail('COMPOSE_EXPR', this.path, `Unknown variable "${name}" in expression`);
      return found.value;
    }
    fail('COMPOSE_EXPR', this.path, `Unexpected token "${String(t.v)}" in expression`);
  }
}

/** Evaluate a `= expr` body. */
export function evaluateExpression(src: string, env: Env | undefined, path: string): unknown {
  const text = src.trim();
  if (!text) fail('COMPOSE_EXPR', path, 'Empty expression');
  if (text.length > MAX_EXPR_LENGTH) fail('COMPOSE_EXPR', path, `Expression exceeds ${MAX_EXPR_LENGTH} characters`);
  return new Parser(tokenize(text, path), env, path).parse();
}

const REF_PATTERN = /^\$([A-Za-z_][A-Za-z0-9_]*)((?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*)$/;

function resolveRef(name: string, suffix: string, env: Env | undefined, path: string): unknown {
  const found = lookup(env, name);
  if (!found.found) fail('COMPOSE_VAR', path, `Unknown variable "$${name}"`);
  let value = found.value;
  const re = /\.([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(suffix))) {
    if (value === null || value === undefined) return undefined;
    value = m[1] !== undefined
      ? (isRecord(value) || Array.isArray(value) ? (value as Record<string, unknown>)[m[1]] : undefined)
      : (Array.isArray(value) ? value[Number(m[2])] : undefined);
  }
  return value;
}

function interpolate(text: string, env: Env | undefined, path: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '$' && text[i + 1] === '{') {
      const end = text.indexOf('}', i + 2);
      if (end < 0) fail('COMPOSE_TEMPLATE', path, `Unterminated "\${" in "${text}"`);
      out += formatScalar(evaluateExpression(text.slice(i + 2, end), env, path));
      i = end + 1; continue;
    }
    if (c === '$') {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i + 1));
      if (m) {
        const found = lookup(env, m[0]);
        if (!found.found) fail('COMPOSE_VAR', path, `Unknown variable "$${m[0]}" in "${text}"`);
        out += formatScalar(found.value);
        i += 1 + m[0].length; continue;
      }
    }
    out += c; i++;
  }
  return out;
}

/**
 * Resolve a declarative field value against the current scope.
 * `= expr` evaluates an expression, `$name` (optionally with `.field` / `[i]`) reads a raw value,
 * strings containing `$` are interpolated, arrays and objects resolve recursively.
 */
export function resolveValue(raw: unknown, env: Env | undefined, path: string): unknown {
  let root = env;
  while (root?.parent) root = root.parent;
  const budget = root ? (root.budget ??= { values: 0, chars: 0 }) : { values: 0, chars: 0 };
  return resolveBounded(raw, env, path, budget, 0);
}

function resolveBounded(raw: unknown, env: Env | undefined, path: string, budget: { values: number; chars: number }, depth: number): unknown {
  if (++budget.values > 200000 || depth > 48) fail('COMPOSE_LIMIT', path, 'Value structure exceeds resolution limits');
  if (typeof raw === 'string' && (raw.length > 16384 || (budget.chars += raw.length) > 4000000))
    fail('COMPOSE_LIMIT', path, 'Value text exceeds resolution limits');
  if (raw === null || raw === undefined || typeof raw === 'number' || typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    if (raw.startsWith('=')) return evaluateExpression(raw.slice(1), env, path);
    const ref = REF_PATTERN.exec(raw);
    if (ref) return resolveRef(ref[1], ref[2], env, path);
    if (raw.includes('$')) {
      const text = interpolate(raw, env, path);
      if (text.length > 16384) fail('COMPOSE_LIMIT', path, 'Interpolated text exceeds resolution limits');
      return text;
    }
    return raw;
  }
  if (Array.isArray(raw)) return raw.map((item, i) => resolveBounded(item, env, `${path}/${i}`, budget, depth + 1));
  if (isRecord(raw)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (['__proto__', 'constructor', 'prototype'].includes(k)) fail('COMPOSE_VALUE', path, 'Forbidden property');
      out[k] = resolveBounded(v, env, `${path}/${k}`, budget, depth + 1);
    }
    return out;
  }
  return fail('COMPOSE_VALUE', path, `Unsupported value type "${typeof raw}"`);
}

/** Resolve a field expected to be a finite number. */
export function resolveNumber(raw: unknown, env: Env | undefined, path: string, fallback?: number): number {
  if (raw === undefined || raw === null) {
    if (fallback !== undefined) return fallback;
    fail('COMPOSE_FIELD', path, 'Expected a number');
  }
  const v = resolveValue(raw, env, path);
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('COMPOSE_FIELD', path, `Expected a finite number, received ${JSON.stringify(v)}`);
  return v;
}

export function resolveString(raw: unknown, env: Env | undefined, path: string, fallback?: string): string {
  if (raw === undefined || raw === null) {
    if (fallback !== undefined) return fallback;
    fail('COMPOSE_FIELD', path, 'Expected a string');
  }
  const v = resolveValue(raw, env, path);
  if (typeof v !== 'string') fail('COMPOSE_FIELD', path, `Expected a string, received ${JSON.stringify(v)}`);
  return v;
}

export function resolveBool(raw: unknown, env: Env | undefined, path: string, fallback: boolean): boolean {
  if (raw === undefined || raw === null) return fallback;
  const v = resolveValue(raw, env, path);
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  fail('COMPOSE_FIELD', path, `Expected a boolean, received ${JSON.stringify(v)}`);
}

export { ComposeError, formatScalar };
