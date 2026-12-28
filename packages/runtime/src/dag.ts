import type { Computation, Json, RcpDocument, Variable } from '@rcp/protocol';
import { collectIdentifiers, evaluateAst, ExpressionError, parseExpression, type AstNode, type RuntimeValue } from './expression';

export class DagError extends Error {
  constructor(message: string, public readonly code: string = 'DAG_ERROR') {
    super(message);
    this.name = 'DagError';
  }
}

export interface Point {
  x: number;
  y: number;
}

type DynamicsPlan =
  | { op: 'dynamics.recurrence'; initial: AstNode | number; update: AstNode; iterations: AstNode | number }
  | { op: 'dynamics.expression'; expression: AstNode; bind: Record<string, AstNode | number> }
  | { op: 'dynamics.series'; source: string; expression: AstNode; variable: string }
  | { op: 'dynamics.sample'; expression: AstNode; variable: string; domain: [AstNode | number, AstNode | number]; samples: AstNode | number };

interface CompiledComputation {
  comp: Computation;
  dependencies: Set<string>;
  expressions: { output: string; ast: AstNode }[];
  specialInputs?: Record<string, AstNode | number>;
  dynamics?: DynamicsPlan;
}

const RECURRENCE_LOCAL = 'x';
const MAX_SERIES_POINTS = 2048;
const DEFAULT_SAMPLE_COUNT = 120;

function compileNumberInput(input: Json | undefined, variables: Record<string, Variable>, label: string): AstNode | number {
  if (input === undefined) throw new DagError(`Input "${label}" is required`);
  return compileInput(input, variables, label);
}

function addAstDependencies(ast: AstNode | number, into: Set<string>, ignore?: Set<string>): void {
  if (typeof ast === 'number') return;
  for (const id of collectIdentifiers(ast)) {
    if (!ignore || !ignore.has(id)) into.add(id);
  }
}

function isIdentifierKey(key: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key);
}

export interface PlanResult {
  order: CompiledComputation[];
  producers: Map<string, string>;
  dependents: Map<string, Set<string>>; // variable -> computation ids consuming it
  dependenciesByComp: Map<string, Set<string>>;
  reverseClosure: (changedVars: string[]) => Set<string>;
}

function toScope(doc: RcpDocument): Record<string, RuntimeValue> {
  const scope: Record<string, RuntimeValue> = Object.create(null);
  for (const [k, v] of Object.entries(doc.variables)) scope[k] = v.value as RuntimeValue;
  return scope;
}

function compileInput(input: Json, variables: Record<string, Variable>, label: string): AstNode | number {
  if (typeof input === 'number' && Number.isFinite(input)) return input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const direct = Number(trimmed);
    if (trimmed !== '' && Number.isFinite(direct) && Object.prototype.hasOwnProperty.call(variables, trimmed) === false) return direct;
    return parseExpression(trimmed);
  }
  throw new DagError(`Input "${label}" must be a number or numeric expression string`);
}

export function buildPlan(doc: RcpDocument): PlanResult {
  const producers = new Map<string, string>();
  for (const comp of Object.values(doc.computations)) {
    for (const out of comp.outputs) {
      if (producers.has(out)) throw new DagError(`Variable "${out}" has more than one producer ("${producers.get(out)}" and "${comp.id}")`, 'MULTIPLE_PRODUCERS');
      producers.set(out, comp.id);
    }
  }

  const compiled: CompiledComputation[] = [];
  for (const comp of Object.values(doc.computations)) {
    const dependencies = new Set<string>();
    const exprs: { output: string; ast: AstNode }[] = [];
    let specialInputs: Record<string, AstNode | number> | undefined;
    let dynamics: DynamicsPlan | undefined;
    if (comp.op === 'math.expression') {
      const mapInputs = comp.inputs.expressions;
      if (mapInputs && typeof mapInputs === 'object' && !Array.isArray(mapInputs)) {
        for (const out of comp.outputs) {
          const raw = (mapInputs as Record<string, Json>)[out];
          if (typeof raw !== 'string') throw new DagError(`Missing expression string for output "${out}" in ${comp.id}`);
          const ast = parseExpression(raw);
          collectIdentifiers(ast).forEach(d => dependencies.add(d));
          exprs.push({ output: out, ast });
        }
      } else {
        if (typeof comp.inputs.expression !== 'string') throw new DagError(`math.expression "${comp.id}" requires inputs.expression string`);
        const ast = parseExpression(comp.inputs.expression);
        collectIdentifiers(ast).forEach(d => dependencies.add(d));
        exprs.push({ output: comp.outputs[0], ast });
      }
      if (Array.isArray(comp.inputs.dependencies)) {
        for (const d of comp.inputs.dependencies) if (typeof d === 'string') dependencies.add(d);
      }
    } else if (comp.op === 'sim.pendulum') {
      specialInputs = {};
      for (const key of ['theta0', 'length', 'g', 'damping', 'time']) {
        const raw = comp.inputs[key];
        const node = compileInput(raw === undefined ? (key === 'g' ? 9.81 : key === 'damping' ? 0.05 : 0) : raw, doc.variables, `${comp.id}.${key}`);
        specialInputs[key] = node;
        if (typeof node !== 'number') collectIdentifiers(node).forEach(d => dependencies.add(d));
      }
    } else if (comp.op === 'dynamics.recurrence') {
      if (typeof comp.inputs.update !== 'string') throw new DagError(`dynamics.recurrence "${comp.id}" requires inputs.update expression string`);
      const initial = compileNumberInput(comp.inputs.initial, doc.variables, `${comp.id}.initial`);
      const iterations = compileNumberInput(comp.inputs.iterations, doc.variables, `${comp.id}.iterations`);
      const update = parseExpression(comp.inputs.update);
      const ignore = new Set([RECURRENCE_LOCAL]);
      addAstDependencies(initial, dependencies, ignore);
      addAstDependencies(iterations, dependencies, ignore);
      addAstDependencies(update, dependencies, ignore);
      dynamics = { op: 'dynamics.recurrence', initial, update, iterations };
    } else if (comp.op === 'dynamics.expression') {
      if (typeof comp.inputs.expression !== 'string') throw new DagError(`dynamics.expression "${comp.id}" requires inputs.expression string`);
      const expression = parseExpression(comp.inputs.expression);
      const bind: Record<string, AstNode | number> = {};
      const locals = new Set<string>();
      const rawBind = comp.inputs.bind;
      if (rawBind !== undefined && rawBind !== null) {
        if (typeof rawBind !== 'object' || Array.isArray(rawBind)) throw new DagError(`dynamics.expression "${comp.id}" inputs.bind must be an object`);
        for (const [key, raw] of Object.entries(rawBind)) {
          if (!isIdentifierKey(key)) throw new DagError(`dynamics.expression "${comp.id}" has invalid binding name "${key}"`, 'INVALID_BINDING');
          locals.add(key);
          bind[key] = compileNumberInput(raw as Json, doc.variables, `${comp.id}.bind.${key}`);
        }
      }
      addAstDependencies(expression, dependencies, locals);
      for (const val of Object.values(bind)) addAstDependencies(val, dependencies, locals);
      dynamics = { op: 'dynamics.expression', expression, bind };
    } else if (comp.op === 'dynamics.series') {
      if (typeof comp.inputs.source !== 'string') throw new DagError(`dynamics.series "${comp.id}" requires inputs.source variable name`);
      if (typeof comp.inputs.expression !== 'string') throw new DagError(`dynamics.series "${comp.id}" requires inputs.expression string`);
      const source = comp.inputs.source;
      const sourceVar = doc.variables[source];
      if (!sourceVar) throw new DagError(`dynamics.series "${comp.id}" source "${source}" is not a known variable`, 'UNKNOWN_DEPENDENCY');
      if (sourceVar.type !== 'array') throw new DagError(`dynamics.series "${comp.id}" source "${source}" must be an array variable`, 'INVALID_SOURCE');
      if (comp.inputs.variable !== undefined && typeof comp.inputs.variable !== 'string') throw new DagError(`dynamics.series "${comp.id}" inputs.variable must be a string`);
      const variable = typeof comp.inputs.variable === 'string' ? comp.inputs.variable : 'x';
      if (!isIdentifierKey(variable)) throw new DagError(`dynamics.series "${comp.id}" has invalid variable name "${variable}"`, 'INVALID_VARIABLE');
      const expression = parseExpression(comp.inputs.expression);
      dependencies.add(source);
      addAstDependencies(expression, dependencies, new Set([variable]));
      dynamics = { op: 'dynamics.series', source, expression, variable };
    } else if (comp.op === 'dynamics.sample') {
      if (typeof comp.inputs.expression !== 'string') throw new DagError(`dynamics.sample "${comp.id}" requires inputs.expression string`);
      if (comp.inputs.variable !== undefined && typeof comp.inputs.variable !== 'string') throw new DagError(`dynamics.sample "${comp.id}" inputs.variable must be a string`);
      const variable = typeof comp.inputs.variable === 'string' ? comp.inputs.variable : 'x';
      if (!isIdentifierKey(variable)) throw new DagError(`dynamics.sample "${comp.id}" has invalid variable name "${variable}"`, 'INVALID_VARIABLE');
      const rawDomain = comp.inputs.domain;
      if (!Array.isArray(rawDomain) || rawDomain.length !== 2) throw new DagError(`dynamics.sample "${comp.id}" requires inputs.domain [a, b]`);
      const a = compileNumberInput(rawDomain[0], doc.variables, `${comp.id}.domain.0`);
      const b = compileNumberInput(rawDomain[1], doc.variables, `${comp.id}.domain.1`);
      const samples = compileNumberInput(comp.inputs.samples === undefined ? DEFAULT_SAMPLE_COUNT : comp.inputs.samples, doc.variables, `${comp.id}.samples`);
      const expression = parseExpression(comp.inputs.expression);
      const ignore = new Set([variable]);
      addAstDependencies(expression, dependencies, ignore);
      addAstDependencies(a, dependencies);
      addAstDependencies(b, dependencies);
      addAstDependencies(samples, dependencies);
      dynamics = { op: 'dynamics.sample', expression, variable, domain: [a, b], samples };
    } else {
      throw new DagError(`Unsupported computation op "${comp.op}" on "${comp.id}"`, 'UNKNOWN_COMP_OP');
    }

    for (const dep of dependencies) {
      if (!doc.variables[dep]) throw new DagError(`Computation "${comp.id}" depends on unknown variable "${dep}"`, 'UNKNOWN_DEPENDENCY');
    }
    compiled.push({ comp, dependencies, expressions: exprs, specialInputs, dynamics });
  }

  const byId = new Map(compiled.map(c => [c.comp.id, c]));
  const indegree = new Map<string, number>();
  const dependents = new Map<string, Set<string>>();
  for (const c of compiled) indegree.set(c.comp.id, 0);
  for (const c of compiled) {
    const depsComps = new Set<string>();
    for (const dep of c.dependencies) {
      dependents.set(dep, (dependents.get(dep) ?? new Set()).add(c.comp.id));
      const prod = producers.get(dep);
      if (prod && prod !== c.comp.id) depsComps.add(prod);
      if (prod === c.comp.id) throw new DagError(`Computation "${c.comp.id}" depends on its own output (implicit feedback loop forbidden)`, 'CYCLE_DETECTED');
    }
    indegree.set(c.comp.id, depsComps.size);
    for (const p of depsComps) {
      // reverse adjacency from producer computation -> consumer computation
      const key = `comp:${p}`;
      dependents.set(key, (dependents.get(key) ?? new Set()).add(c.comp.id));
    }
  }

  const queue = [...indegree.entries()].filter(([, d]) => d === 0).map(([id]) => id).sort();
  const order: CompiledComputation[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(byId.get(id)!);
    for (const next of [...(dependents.get(`comp:${id}`) ?? [])].sort()) {
      indegree.set(next, (indegree.get(next) ?? 0) - 1);
      if (indegree.get(next) === 0) {
        queue.push(next);
        queue.sort();
      }
    }
  }
  if (order.length !== compiled.length) {
    const remaining = [...indegree.entries()].filter(([, d]) => d > 0).map(([id]) => id);
    throw new DagError(`Computation DAG cycle detected involving: ${remaining.join(', ')}`, 'CYCLE_DETECTED');
  }

  const compDependents = (cid: string) => dependents.get(`comp:${cid}`) ?? new Set<string>();
  return {
    order,
    producers,
    dependents,
    dependenciesByComp: new Map(compiled.map(c => [c.comp.id, c.dependencies])),
    reverseClosure(changedVars: string[]) {
      const dirtyComps = new Set<string>();
      const queueVars = [...changedVars];
      const seenVars = new Set<string>(changedVars);
      while (queueVars.length) {
        const v = queueVars.shift()!;
        const prod = producers.get(v);
        if (prod && !dirtyComps.has(prod)) {
          dirtyComps.add(prod);
          for (const consumer of compDependents(prod)) if (!dirtyComps.has(consumer)) {
            dirtyComps.add(consumer);
            for (const out of byId.get(consumer)?.comp.outputs ?? []) {
              if (!seenVars.has(out)) { seenVars.add(out); queueVars.push(out); }
            }
          }
        }
        for (const direct of dependents.get(v) ?? []) {
          if (!dirtyComps.has(direct)) {
            dirtyComps.add(direct);
            for (const out of byId.get(direct)?.comp.outputs ?? []) if (!seenVars.has(out)) { seenVars.add(out); queueVars.push(out); }
          }
        }
      }
      return dirtyComps;
    },
  };
}

export interface RecomputeResult {
  document: RcpDocument;
  errors: Record<string, string>;
  evaluated: string[];
  skippedByBudget: string[];
  durationMs: number;
  budgetExceeded: boolean;
}

function isPlainPoint(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.values(value as Record<string, unknown>).every(v => typeof v === 'number' && Number.isFinite(v));
}

function coerceOutput(value: unknown, variable: Variable): Variable['value'] {
  if (typeof value === 'number') {
    if (variable.type === 'number') return value;
    if (variable.type === 'boolean') return value !== 0;
  }
  if (typeof value === 'boolean' && variable.type === 'boolean') return value;
  if (typeof value === 'string' && variable.type === 'string') return value;
  if (Array.isArray(value)) {
    if (variable.type === 'vector2' && value.length === 2) return value as Json;
    if (variable.type === 'array' || variable.type === 'vector2') {
      if (value.length > 100000) throw new ExpressionError(`Result array exceeds 100000 item limit for variable "${variable.type}"`);
      const numeric = value.every(v => typeof v === 'number' && Number.isFinite(v));
      if (numeric) return value as Json;
      if (variable.type === 'array' && value.every(isPlainPoint)) return value as Json;
    }
  }
  throw new ExpressionError(`Result type is incompatible with variable "${variable.type}"`);
}

export function recomputeDocument(doc: RcpDocument, options: { changedVariables?: string[]; budgetMs?: number } = {}): RecomputeResult {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const plan = buildPlan(doc);
  const next: RcpDocument = structuredClone(doc);
  const scope = toScope(next);
  const errors: Record<string, string> = {};
  const evaluated: string[] = [];
  const skippedByBudget: string[] = [];
  const dirtyIds = options.changedVariables ? plan.reverseClosure(options.changedVariables) : new Set(plan.order.map(c => c.comp.id));
  const budgetMs = options.budgetMs ?? 50;
  let budgetExceeded = false;

  for (const entry of plan.order) {
    if (!dirtyIds.has(entry.comp.id)) continue;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (now - start > budgetMs) {
      budgetExceeded = true;
      for (const rest of plan.order) if (dirtyIds.has(rest.comp.id) && !evaluated.includes(rest.comp.id)) skippedByBudget.push(rest.comp.id);
      break;
    }
    try {
      const updates: Record<string, RuntimeValue | Point[]> = {};
      if (entry.comp.op === 'math.expression') {
        const budget = { ops: 0, maxOps: 200000 };
        for (const { output, ast } of entry.expressions) updates[output] = evaluateAst(ast, scope, budget);
      } else if (entry.comp.op === 'sim.pendulum' && entry.specialInputs) {
        const evalField = (k: string) => {
          const n = entry.specialInputs![k];
          const val = typeof n === 'number' ? n : evaluateAst(n, scope);
          if (typeof val !== 'number' || !Number.isFinite(val)) throw new ExpressionError(`Pendulum parameter ${k} must be finite number`);
          return val;
        };
        const theta0 = evalField('theta0');
        const length = Math.max(0.05, evalField('length'));
        const g = Math.max(0.01, evalField('g'));
        const damping = Math.max(0, evalField('damping'));
        const t = Math.max(0, evalField('time'));
        const omega = Math.sqrt(g / length);
        // Analytic damped solution from rest for deterministic, frame-rate-independent playback.
        const theta = theta0 * Math.exp(-damping * t) * Math.cos(omega * t);
        updates[entry.comp.outputs[0]] = theta;
        if (entry.comp.outputs[1]) updates[entry.comp.outputs[1]] = Math.sin(theta) * length;
        if (entry.comp.outputs[2]) updates[entry.comp.outputs[2]] = (1 - Math.cos(theta)) * length;
      } else if (entry.dynamics) {
        const d = entry.dynamics;
        const budget = { ops: 0, maxOps: 200000 };
        const evalNumber = (input: AstNode | number, label: string): number => {
          const val = typeof input === 'number' ? input : evaluateAst(input, scope, budget);
          if (typeof val !== 'number' || !Number.isFinite(val)) throw new ExpressionError(`${label} must be a finite number`);
          return val;
        };
        const outputName = entry.comp.outputs[0];
        if (d.op === 'dynamics.recurrence') {
          const x0 = evalNumber(d.initial, 'Recurrence initial');
          const rawIterations = evalNumber(d.iterations, 'Recurrence iterations');
          const iterations = Math.round(rawIterations);
          if (iterations < 1 || iterations > 1000) {
            throw new DagError(`ITERATION_LIMIT: iterations must be between 1 and 1000 (got ${iterations})`, 'ITERATION_LIMIT');
          }
          const local: Record<string, RuntimeValue> = { ...scope };
          local[RECURRENCE_LOCAL] = x0;
          const trajectory: number[] = [x0];
          let current = x0;
          for (let k = 0; k < iterations; k++) {
            budget.ops++;
            if (budget.ops > budget.maxOps) throw new ExpressionError('Evaluation operation budget exceeded', 'EVAL_BUDGET');
            const next = evaluateAst(d.update, local, budget);
            if (typeof next !== 'number' || !Number.isFinite(next)) throw new ExpressionError('Recurrence update must produce a finite number');
            current = next;
            local[RECURRENCE_LOCAL] = current;
            trajectory.push(current);
          }
          updates[outputName] = trajectory;
        } else if (d.op === 'dynamics.expression') {
          const local: Record<string, RuntimeValue> = { ...scope };
          for (const [key, binding] of Object.entries(d.bind)) {
            const value = typeof binding === 'number' ? binding : evaluateAst(binding, scope, budget);
            if (typeof value !== 'number' || !Number.isFinite(value)) throw new ExpressionError(`Binding "${key}" must evaluate to a finite number`);
            local[key] = value;
          }
          const value = evaluateAst(d.expression, local, budget);
          if (typeof value !== 'number' || !Number.isFinite(value)) throw new ExpressionError('Expression compute must produce a finite number');
          updates[outputName] = value;
        } else if (d.op === 'dynamics.series') {
          const sourceValue = scope[d.source];
          if (!Array.isArray(sourceValue)) throw new ExpressionError(`Series source "${d.source}" must be an array`);
          if (sourceValue.length > MAX_SERIES_POINTS) throw new ExpressionError(`SAMPLE_LIMIT: series length ${sourceValue.length} exceeds ${MAX_SERIES_POINTS}`, 'SAMPLE_LIMIT');
          const local: Record<string, RuntimeValue> = { ...scope };
          const points: Point[] = [];
          for (const rawX of sourceValue) {
            if (typeof rawX !== 'number' || !Number.isFinite(rawX)) throw new ExpressionError(`Series source "${d.source}" must contain finite numbers`);
            local[d.variable] = rawX;
            const y = evaluateAst(d.expression, local, budget);
            if (typeof y !== 'number' || !Number.isFinite(y)) throw new ExpressionError('Series expression must produce a finite number');
            points.push({ x: rawX, y });
          }
          updates[outputName] = points;
        } else if (d.op === 'dynamics.sample') {
          const a = evalNumber(d.domain[0], 'Sample domain start');
          const b = evalNumber(d.domain[1], 'Sample domain end');
          if (!(a < b)) throw new ExpressionError('Sample domain must satisfy a < b');
          const rawSamples = evalNumber(d.samples, 'Sample count');
          const count = Math.round(rawSamples);
          if (count < 2 || count > MAX_SERIES_POINTS) throw new ExpressionError(`SAMPLE_LIMIT: samples must be between 2 and ${MAX_SERIES_POINTS} (got ${count})`, 'SAMPLE_LIMIT');
          const local: Record<string, RuntimeValue> = { ...scope };
          const points: Point[] = [];
          for (let i = 0; i < count; i++) {
            const x = a + ((b - a) * i) / (count - 1);
            local[d.variable] = x;
            const y = evaluateAst(d.expression, local, budget);
            if (typeof y !== 'number' || !Number.isFinite(y)) throw new ExpressionError('Sample expression must produce a finite number');
            points.push({ x, y });
          }
          updates[outputName] = points;
        }
      }
      for (const [name, val] of Object.entries(updates)) {
        const variable = next.variables[name];
        if (!variable) throw new DagError(`Output variable "${name}" missing from variables`);
        const coerced = coerceOutput(val, variable);
        variable.value = coerced;
        scope[name] = coerced as RuntimeValue;
      }
      evaluated.push(entry.comp.id);
    } catch (e) {
      errors[entry.comp.id] = (e as Error).message;
    }
  }

  const end = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  return { document: next, errors, evaluated, skippedByBudget, durationMs: end - start, budgetExceeded };
}

/** Transient evaluation for slider dragging: overrides input variables in memory without touching revision. */
export function evaluateTransient(doc: RcpDocument, overrides: Record<string, Json>, budgetMs = 50): RecomputeResult {
  const temp = structuredClone(doc);
  for (const [k, val] of Object.entries(overrides)) {
    if (temp.variables[k]) temp.variables[k].value = structuredClone(val);
  }
  return recomputeDocument(temp, { budgetMs });
}
