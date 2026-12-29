import { ID_PATTERN, VECTOR_SCENE_SCHEMA } from '@rcp/protocol';
import Ajv2020 from 'ajv/dist/2020.js';
import type { Computation, Json, Variable } from '@rcp/protocol';
import { collectIdentifiers, parseExpression } from '@rcp/runtime';
import type { AstNode } from '@rcp/runtime';
import { IntentError } from './types';
import type {
  Diagnostic,
  DynamicNodeSpec,
  DynamicResult,
  DynamicSpec,
  IntentView,
} from './types';

type VarOrigin = 'control' | 'recurrence' | 'expression' | 'series' | 'sample';

const DEFAULT_MAX_ITERATIONS = 1000;
const DEFAULT_MAX_SAMPLES = 2048;
const DEFAULT_SAMPLE_COUNT = 120;
const validateVectorScene = new Ajv2020({ strict: false }).compile(VECTOR_SCENE_SCHEMA);
const LOCAL_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FORBIDDEN_LOCAL_NAMES = new Set([
  '__proto__', 'constructor', 'prototype', 'eval', 'Function', 'import', 'require',
  'this', 'window', 'globalThis', 'process', 'NaN', 'Infinity',
]);

function errorDiag(code: string, path: string, message: string, hint?: string): Diagnostic {
  const diagnostic: Diagnostic = { code, severity: 'error', path, message };
  if (hint) diagnostic.hint = hint;
  return diagnostic;
}

function fail(code: string, path: string, message: string, hint?: string): never {
  throw new IntentError(message, [errorDiag(code, path, message, hint)], code);
}

function parseOrFail(source: string, path: string): AstNode {
  if (typeof source !== 'string') fail('INVALID_EXPRESSION', path, 'Expression must be a string');
  try {
    return parseExpression(source);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: string }).code ?? 'INVALID_EXPRESSION';
    fail(code, path, message);
  }
}

function isArrayOrigin(origin: VarOrigin | undefined): boolean {
  return origin === 'recurrence' || origin === 'series' || origin === 'sample';
}

export function lowerDynamics(spec: DynamicSpec): DynamicResult {
  const nodes: DynamicNodeSpec[] = [];
  const variables: Record<string, Variable> = {};
  const computations: Record<string, Computation> = {};
  const bindings: Record<string, Record<string, string>> = {};
  const warnings: Diagnostic[] = [];

  const origins = new Map<string, VarOrigin>();
  const known = new Set<string>();
  const nodeIds = new Set<string>();
  const allComputeIds = new Set<string>();
  for (const compute of spec.compute ?? []) allComputeIds.add(compute.id);

  const maxIterations = spec.limits?.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const maxSamples = spec.limits?.maxSamples ?? DEFAULT_MAX_SAMPLES;

  const validateId = (id: unknown, path: string): string => {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
      fail('INVALID_ID', path, `Identifier must match ${String(ID_PATTERN)} (got ${JSON.stringify(id)})`);
    }
    return id;
  };

  const availableHint = (): string => `Available variables: ${[...known].join(', ') || '(none)'}`;
  const arrayHint = (): string => {
    const arrays = [...origins.entries()].filter(([, origin]) => isArrayOrigin(origin)).map(([name]) => name);
    return `Available array variables: ${arrays.join(', ') || '(none)'}`;
  };

  const checkExpression = (
    ast: AstNode,
    locals: Set<string>,
    path: string,
    cycleId: string | null,
    fieldLabel: string,
  ): void => {
    for (const name of collectIdentifiers(ast)) {
      if (locals.has(name)) continue;
      if (known.has(name)) continue;
      if (cycleId !== null && (name === cycleId || allComputeIds.has(name))) {
        fail('CYCLE_DETECTED', path, `Computation "${cycleId}" references "${name}" before it is defined (self-reference or cycle)`);
      }
      fail('UNKNOWN_VARIABLE', path, `Unknown variable "${name}" in ${fieldLabel}`, availableHint());
    }
  };

  // ---- Controls ----
  const controls = spec.controls ?? [];
  controls.forEach((control, index) => {
    const base = `/controls/${index}`;
    const id = validateId(control.id, `${base}/id`);
    if (Object.prototype.hasOwnProperty.call(variables, id)) {
      fail('DUPLICATE_VARIABLE', `${base}/id`, `Variable "${id}" is defined more than once`);
    }
    const type = control.type;
    if (type !== 'slider' && type !== 'knob' && type !== 'switch' && type !== 'select' && type !== 'joystick2d') {
      fail('INVALID_CONTROL_TYPE', `${base}/type`, `Unsupported control type "${String(type)}"`, 'Supported types: slider, knob, switch, select, joystick2d');
    }
    const label = control.label ?? id;
    const rawDefault = control.default !== undefined ? control.default : control.value;
    const common: Record<string, Json> = { label };
    if (control.precision !== undefined) {
      if (typeof control.precision !== 'number' || !Number.isFinite(control.precision)) {
        fail('INVALID_CONTROL', `${base}/precision`, 'precision must be a finite number');
      }
      common.precision = control.precision;
    }
    if (control.unit !== undefined) {
      if (typeof control.unit !== 'string') fail('INVALID_CONTROL', `${base}/unit`, 'unit must be a string');
      common.unit = control.unit;
    }

    let variable: Variable;
    let props: Record<string, Json>;
    let controlBindings: Record<string, string>;

    if (type === 'slider' || type === 'knob') {
      const min = control.min;
      const max = control.max;
      const step = control.step;
      for (const [key, val] of [['min', min], ['max', max], ['step', step]] as const) {
        if (val !== undefined && (typeof val !== 'number' || !Number.isFinite(val))) {
          fail('INVALID_CONTROL', `${base}/${key}`, `${key} must be a finite number`);
        }
      }
      let value: number;
      if (rawDefault !== undefined) {
        if (typeof rawDefault !== 'number' || !Number.isFinite(rawDefault)) {
          fail('INVALID_CONTROL_DEFAULT', `${base}/default`, `${type} default must be a finite number`);
        }
        value = rawDefault;
      } else if (min !== undefined) {
        value = min;
        warnings.push({
          code: 'CONTROL_DEFAULT_FALLBACK',
          severity: 'warning',
          path: `${base}/default`,
          message: `Control "${id}" has no default; falling back to min (${min})`,
        });
      } else {
        value = 0;
        warnings.push({
          code: 'CONTROL_DEFAULT_FALLBACK',
          severity: 'warning',
          path: `${base}/default`,
          message: `Control "${id}" has no default; falling back to 0`,
        });
      }
      variable = { type: 'number', value };
      if (min !== undefined) variable.min = min;
      if (max !== undefined) variable.max = max;
      if (step !== undefined) variable.step = step;
      props = { ...common, value };
      if (min !== undefined) props.min = min;
      if (max !== undefined) props.max = max;
      if (step !== undefined) props.step = step;
      controlBindings = { value: id };
    } else if (type === 'switch') {
      let value: boolean;
      if (rawDefault === undefined) value = false;
      else if (typeof rawDefault !== 'boolean') fail('INVALID_CONTROL_DEFAULT', `${base}/default`, 'switch default must be a boolean');
      else value = rawDefault;
      variable = { type: 'boolean', value };
      props = { ...common, checked: value };
      controlBindings = { checked: id };
    } else if (type === 'select') {
      if (!Array.isArray(control.options) || control.options.length === 0) {
        fail('INVALID_OPTIONS', `${base}/options`, 'select control requires a non-empty options array');
      }
      if (!control.options.every(o => typeof o === 'string')) {
        fail('INVALID_OPTIONS', `${base}/options`, 'select options must be strings');
      }
      const options = control.options as string[];
      let value: string;
      if (rawDefault === undefined) value = options[0];
      else if (typeof rawDefault !== 'string') fail('INVALID_CONTROL_DEFAULT', `${base}/default`, 'select default must be a string');
      else value = rawDefault;
      if (!options.includes(value)) {
        fail('INVALID_CONTROL_DEFAULT', `${base}/default`, `select default "${value}" is not one of the options`);
      }
      variable = { type: 'string', value };
      props = { ...common, options: options as Json[], value };
      controlBindings = { value: id };
    } else {
      let value: [number, number];
      if (rawDefault === undefined) value = [0, 0];
      else if (
        Array.isArray(rawDefault) && rawDefault.length === 2 &&
        rawDefault.every(v => typeof v === 'number' && Number.isFinite(v))
      ) {
        value = [rawDefault[0], rawDefault[1]];
      } else {
        fail('INVALID_CONTROL_DEFAULT', `${base}/default`, 'joystick2d default must be [x, y] finite numbers');
      }
      variable = { type: 'vector2', value: [value[0], value[1]] };
      props = { ...common, value: [value[0], value[1]] };
      controlBindings = { value: id };
    }

    variables[id] = variable;
    origins.set(id, 'control');
    known.add(id);
    nodeIds.add(id);

    const node: DynamicNodeSpec = {
      id,
      type: `control.${type}`,
      kind: 'control',
      label,
      props,
      bindings: controlBindings,
      measure: { kind: 'control', variant: type, label },
    };
    if (control.group !== undefined) node.group = control.group;
    nodes.push(node);
    bindings[id] = controlBindings;
  });

  // ---- Compute ----
  const computeList = spec.compute ?? [];
  computeList.forEach((compute, index) => {
    const base = `/compute/${index}`;
    const id = validateId(compute.id, `${base}/id`);
    if (Object.prototype.hasOwnProperty.call(variables, id)) {
      fail('DUPLICATE_VARIABLE', `${base}/id`, `Variable "${id}" is defined more than once`);
    }

    if (compute.type === 'recurrence') {
      const initialRaw = compute.initial;
      if (typeof initialRaw === 'number') {
        if (!Number.isFinite(initialRaw)) fail('INVALID_COMPUTE', `${base}/initial`, 'recurrence initial must be a finite number');
      } else if (typeof initialRaw === 'string') {
        const ast = parseOrFail(initialRaw, `${base}/initial`);
        checkExpression(ast, new Set(), `${base}/initial`, id, 'initial');
      } else {
        fail('INVALID_COMPUTE', `${base}/initial`, 'recurrence initial must be a number or expression string');
      }

      if (typeof compute.update !== 'string') {
        fail('INVALID_COMPUTE', `${base}/update`, 'recurrence update must be an expression string');
      }
      const updateAst = parseOrFail(compute.update, `${base}/update`);
      checkExpression(updateAst, new Set(['x']), `${base}/update`, id, 'update');

      let iterationsJson: Json;
      if (typeof compute.iterations === 'number') {
        if (!Number.isFinite(compute.iterations)) fail('INVALID_COMPUTE', `${base}/iterations`, 'iterations must be a finite number');
        const n = Math.round(compute.iterations);
        if (n < 1 || n > maxIterations) {
          fail('ITERATION_LIMIT', `${base}/iterations`, `iterations must be between 1 and ${maxIterations} (got ${n})`);
        }
        iterationsJson = compute.iterations;
      } else if (typeof compute.iterations === 'string') {
        const ast = parseOrFail(compute.iterations, `${base}/iterations`);
        if (ast.kind === 'lit' && typeof ast.value === 'number') {
          const n = Math.round(ast.value);
          if (n < 1 || n > maxIterations) {
            fail('ITERATION_LIMIT', `${base}/iterations`, `iterations must be between 1 and ${maxIterations} (got ${n})`);
          }
        }
        checkExpression(ast, new Set(), `${base}/iterations`, id, 'iterations');
        iterationsJson = compute.iterations;
      } else {
        fail('INVALID_COMPUTE', `${base}/iterations`, 'iterations must be a number or variable/expression string');
      }

      const compId = `cmp_${id}`;
      computations[compId] = {
        id: compId,
        op: 'dynamics.recurrence',
        inputs: { initial: initialRaw as Json, update: compute.update, iterations: iterationsJson },
        outputs: [id],
      };
      variables[id] = { type: 'array', value: [] };
      origins.set(id, 'recurrence');
      known.add(id);
    } else if (compute.type === 'expression') {
      if (typeof compute.expression !== 'string') {
        fail('INVALID_COMPUTE', `${base}/expression`, 'expression compute requires an expression string');
      }
      const bind: Record<string, Json> = {};
      const locals = new Set<string>();
      if (compute.bind !== undefined) {
        if (typeof compute.bind !== 'object' || compute.bind === null || Array.isArray(compute.bind)) {
          fail('INVALID_COMPUTE', `${base}/bind`, 'bind must be an object');
        }
        for (const [key, raw] of Object.entries(compute.bind)) {
          if (!LOCAL_NAME_PATTERN.test(key) || FORBIDDEN_LOCAL_NAMES.has(key)) {
            fail('INVALID_BIND', `${base}/bind/${key}`, `Invalid binding name "${key}"`);
          }
          locals.add(key);
          if (typeof raw === 'number') {
            if (!Number.isFinite(raw)) fail('INVALID_BIND', `${base}/bind/${key}`, 'binding value must be finite');
          } else if (typeof raw === 'string') {
            const ast = parseOrFail(raw, `${base}/bind/${key}`);
            checkExpression(ast, new Set(), `${base}/bind/${key}`, id, `bind "${key}"`);
          } else {
            fail('INVALID_BIND', `${base}/bind/${key}`, 'binding value must be a number or expression string');
          }
          bind[key] = raw as Json;
        }
      }
      const ast = parseOrFail(compute.expression, `${base}/expression`);
      checkExpression(ast, locals, `${base}/expression`, id, 'expression');

      const inputs: Record<string, Json> = { expression: compute.expression };
      if (compute.bind !== undefined) inputs.bind = bind;
      const compId = `cmp_${id}`;
      computations[compId] = { id: compId, op: 'dynamics.expression', inputs, outputs: [id] };
      variables[id] = { type: 'number', value: 0 };
      origins.set(id, 'expression');
      known.add(id);
    } else if (compute.type === 'series') {
      if (typeof compute.source !== 'string') {
        fail('INVALID_COMPUTE', `${base}/source`, 'series source must be a variable name');
      }
      if (!known.has(compute.source) || !isArrayOrigin(origins.get(compute.source))) {
        fail('INVALID_SOURCE', `${base}/source`, `series source "${compute.source}" must be a known compute output array`, arrayHint());
      }
      if (typeof compute.expression !== 'string') {
        fail('INVALID_COMPUTE', `${base}/expression`, 'series compute requires an expression string');
      }
      const variable = compute.variable ?? 'x';
      if (typeof variable !== 'string' || !LOCAL_NAME_PATTERN.test(variable) || FORBIDDEN_LOCAL_NAMES.has(variable)) {
        fail('INVALID_VARIABLE', `${base}/variable`, `Invalid variable name "${String(variable)}"`);
      }
      const ast = parseOrFail(compute.expression, `${base}/expression`);
      checkExpression(ast, new Set([variable]), `${base}/expression`, id, 'expression');

      const compId = `cmp_${id}`;
      computations[compId] = {
        id: compId,
        op: 'dynamics.series',
        inputs: { source: compute.source, expression: compute.expression, variable },
        outputs: [id],
      };
      variables[id] = { type: 'array', value: [] };
      origins.set(id, 'series');
      known.add(id);
    } else if (compute.type === 'sample') {
      if (typeof compute.expression !== 'string') {
        fail('INVALID_COMPUTE', `${base}/expression`, 'sample compute requires an expression string');
      }
      const variable = compute.variable ?? 'x';
      if (typeof variable !== 'string' || !LOCAL_NAME_PATTERN.test(variable) || FORBIDDEN_LOCAL_NAMES.has(variable)) {
        fail('INVALID_VARIABLE', `${base}/variable`, `Invalid variable name "${String(variable)}"`);
      }
      const ast = parseOrFail(compute.expression, `${base}/expression`);
      checkExpression(ast, new Set([variable]), `${base}/expression`, id, 'expression');

      const domain = compute.domain;
      if (
        !Array.isArray(domain) || domain.length !== 2 ||
        typeof domain[0] !== 'number' || typeof domain[1] !== 'number' ||
        !Number.isFinite(domain[0]) || !Number.isFinite(domain[1])
      ) {
        fail('INVALID_DOMAIN', `${base}/domain`, 'sample domain must be [a, b] finite numbers');
      }
      if (!(domain[0] < domain[1])) {
        fail('INVALID_DOMAIN', `${base}/domain`, `sample domain must satisfy a < b (got [${domain[0]}, ${domain[1]}])`);
      }
      const samplesRaw = compute.samples ?? DEFAULT_SAMPLE_COUNT;
      if (typeof samplesRaw !== 'number' || !Number.isFinite(samplesRaw)) {
        fail('INVALID_SAMPLES', `${base}/samples`, 'samples must be a finite number');
      }
      const samples = Math.round(samplesRaw);
      if (samples < 2 || samples > maxSamples) {
        fail('SAMPLE_LIMIT', `${base}/samples`, `samples must be between 2 and ${maxSamples} (got ${samples})`);
      }

      const compId = `cmp_${id}`;
      computations[compId] = {
        id: compId,
        op: 'dynamics.sample',
        inputs: { expression: compute.expression, variable, domain: [domain[0], domain[1]], samples },
        outputs: [id],
      };
      variables[id] = { type: 'array', value: [] };
      origins.set(id, 'sample');
      known.add(id);
    } else {
      fail('INVALID_COMPUTE_TYPE', `${base}/type`, `Unsupported compute type "${String((compute as { type?: unknown }).type)}"`);
    }
  });

  // ---- Views ----
  const views = spec.views ?? [];
  views.forEach((view, index) => {
    const base = `/views/${index}`;
    const id = validateId(view.id, `${base}/id`);
    if (nodeIds.has(id)) {
      fail('DUPLICATE_NODE', `${base}/id`, `Node id "${id}" is already used by another control or view`);
    }
    nodeIds.add(id);
    const label = view.label ?? id;

    if (view.type === 'vector_diagram') {
      if (!validateVectorScene(view.scene)) {
        const err = validateVectorScene.errors?.[0];
        fail('INVALID_VECTOR_SCENE', `${base}/scene${err?.instancePath ?? ''}`, err?.message ?? 'Invalid vector scene');
      }
      const scale = Math.min(1, 900 / view.scene.width, 1200 / view.scene.height);
      const vectorBindings: Record<string, string> = {};
      if (view.weightsFrom !== undefined) {
        const chart = views.find(v => v.id === view.weightsFrom);
        if (!chart || chart.type !== 'category_chart' || !Array.isArray(chart.values)) {
          fail('INVALID_VIEW', base + '/weightsFrom', 'Expected a category_chart ID');
        }
        if (view.scene.elements.some(e => e.weightIndex !== undefined && e.weightIndex >= chart.values.length)) {
          fail('INVALID_VIEW', base + '/scene/elements', 'Line weight index exceeds the category count');
        }
        vectorBindings.weights = chart.id + '__values';
      }
      const node: DynamicNodeSpec = {
        id, type: 'diagram.vector', kind: 'view', label,
        props: { label, scene: view.scene as unknown as Json }, bindings: vectorBindings,
        measure: { kind: 'view', variant: 'vector_diagram', label },
        size: { width: Math.max(100, Math.round(view.scene.width * scale)), height: Math.max(60, Math.round(view.scene.height * scale)) },
      };
      if (view.group !== undefined) node.group = view.group;
      nodes.push(node); bindings[id] = vectorBindings;
    } else if (view.type === 'text_block' || view.type === 'math_block') {
      if (typeof view.text !== 'string' || !view.text.trim() || view.text.length > 12000)
        fail('INVALID_VIEW', `${base}/text`, 'Text and math blocks require 1–12000 characters');
      const math = view.type === 'math_block';
      const node: DynamicNodeSpec = {
        id, type: math ? 'rich.latex' : 'rich.markdown', kind: 'view', label,
        props: math ? { label, tex: view.text, displayMode: true } : { label, markdown: view.text },
        bindings: {}, measure: { kind: 'view', variant: view.type, label },
        size: { width: 720, height: math ? 90 : Math.min(1000, 48 + Math.ceil(view.text.length / 65) * 24 + (view.text.match(/\n/g)?.length ?? 0) * 20) },
      };
      if (view.group !== undefined) node.group = view.group;
      nodes.push(node); bindings[id] = {};
    } else if (view.type === 'function_plot') {
      const variable = view.variable ?? 'x';
      if (typeof variable !== 'string' || !LOCAL_NAME_PATTERN.test(variable) || FORBIDDEN_LOCAL_NAMES.has(variable)) {
        fail('INVALID_VARIABLE', `${base}/variable`, `Invalid variable name "${String(variable)}"`);
      }
      if (typeof view.expression !== 'string') {
        fail('INVALID_VIEW', `${base}/expression`, 'function_plot requires an expression string');
      }
      const ast = parseOrFail(view.expression, `${base}/expression`);
      checkExpression(ast, new Set([variable, ...Object.keys(variables).filter(key => variables[key].type === 'number')]), `${base}/expression`, null, 'expression');

      let xMin = -5;
      let xMax = 5;
      if (view.domain !== undefined) {
        const domain = view.domain;
        if (
          !Array.isArray(domain) || domain.length !== 2 ||
          typeof domain[0] !== 'number' || typeof domain[1] !== 'number' ||
          !Number.isFinite(domain[0]) || !Number.isFinite(domain[1])
        ) {
          fail('INVALID_DOMAIN', `${base}/domain`, 'function_plot domain must be [xMin, xMax] finite numbers');
        }
        if (!(domain[0] < domain[1])) {
          fail('INVALID_DOMAIN', `${base}/domain`, `function_plot domain must satisfy xMin < xMax (got [${domain[0]}, ${domain[1]}])`);
        }
        xMin = domain[0];
        xMax = domain[1];
      }
      if (view.overlay !== undefined) {
        if (!known.has(view.overlay) || !isArrayOrigin(origins.get(view.overlay))) {
          fail('INVALID_OVERLAY', `${base}/overlay`, `overlay "${view.overlay}" must be a known array variable`, arrayHint());
        }
      }

      const props: Record<string, Json> = { label, expression: view.expression, variable, xMin, xMax };
      if (view.overlay !== undefined) props.overlay = view.overlay;
      const viewBindings: Record<string, string> = {};
      const node: DynamicNodeSpec = {
        id,
        type: 'math.function2d',
        kind: 'view',
        label,
        props,
        bindings: viewBindings,
        measure: { kind: 'view', variant: 'function_plot', label },
      };
      if (view.group !== undefined) node.group = view.group;
      nodes.push(node);
      bindings[id] = viewBindings;
    } else if (view.type === 'category_chart') {
      if (!Array.isArray(view.labels) || !Array.isArray(view.values) || view.labels.length < 2 ||
          view.labels.length > 200 || view.labels.length !== view.values.length ||
          !view.labels.every(v => typeof v === 'string' && v.trim().length > 0) ||
          new Set(view.labels).size !== view.labels.length) {
        fail('INVALID_VIEW', base, 'category_chart requires 2–200 unique labels and the same number of value expressions');
      }
      view.values.forEach((value, i) => {
        const path = `${base}/values/${i}`;
        checkExpression(parseOrFail(value, path), new Set(), path, null, 'category value');
      });
      const seriesVar = `${id}__values`;
      const compId = `cmp_${id}__values`;
      if (Object.prototype.hasOwnProperty.call(variables, seriesVar) || allComputeIds.has(seriesVar)) {
        fail('DUPLICATE_VARIABLE', `${base}/id`, `Synthesized variable "${seriesVar}" collides with an existing variable`);
      }
      variables[seriesVar] = { type: 'array', value: [] };
      origins.set(seriesVar, 'series');
      known.add(seriesVar);
      computations[compId] = {
        id: compId, op: 'math.expression',
        inputs: { expression: '[' + view.values.map(v => `(${v})`).join(',') + ']' }, outputs: [seriesVar],
      };
      const viewBindings = { data: seriesVar };
      const chartType = view.style === 'bar' ? 'display.bar' : 'display.line';
      const node: DynamicNodeSpec = {
        id, type: chartType, kind: 'view', label,
        props: { label, x: 'x', y: 'y', categoryLabels: view.labels }, bindings: viewBindings,
        measure: { kind: 'view', variant: 'line_chart', label },
      };
      if (view.group !== undefined) node.group = view.group;
      nodes.push(node);
      bindings[id] = viewBindings;
    } else if (view.type === 'line_chart') {
      if (typeof view.data !== 'string') {
        fail('INVALID_VIEW', `${base}/data`, 'line_chart requires a data variable name');
      }
      if (!known.has(view.data)) {
        fail('UNKNOWN_VARIABLE', `${base}/data`, `Unknown data variable "${view.data}"`, availableHint());
      }
      const dataOrigin = origins.get(view.data);
      if (!isArrayOrigin(dataOrigin)) {
        fail('INVALID_DATA', `${base}/data`, `line_chart data "${view.data}" must be an array variable produced by recurrence, series or sample`, arrayHint());
      }
      if (typeof view.y !== 'string' || view.y.trim() === '') {
        fail('INVALID_VIEW', `${base}/y`, 'line_chart requires a y expression or field name string');
      }
      if (view.x !== undefined && typeof view.x !== 'string') {
        fail('INVALID_VIEW', `${base}/x`, 'line_chart x field must be a string');
      }

      let seriesVar: string;
      let propsX: string;
      let propsY: string;
      if (dataOrigin === 'recurrence') {
        const yAst = parseOrFail(view.y, `${base}/y`);
        checkExpression(yAst, new Set(['x']), `${base}/y`, null, 'y');
        seriesVar = `${id}__series`;
        const compId = `cmp_${id}__series`;
        if (Object.prototype.hasOwnProperty.call(variables, seriesVar)) {
          fail('DUPLICATE_VARIABLE', `${base}/id`, `Synthesized variable "${seriesVar}" collides with an existing variable`);
        }
        variables[seriesVar] = { type: 'array', value: [] };
        origins.set(seriesVar, 'series');
        known.add(seriesVar);
        computations[compId] = {
          id: compId,
          op: 'dynamics.series',
          inputs: { source: view.data, expression: view.y, variable: 'x' },
          outputs: [seriesVar],
        };
        propsX = 'x';
        propsY = 'y';
      } else {
        seriesVar = view.data;
        propsX = view.x ?? 'x';
        propsY = view.y;
      }

      const props: Record<string, Json> = { label, x: propsX, y: propsY };
      const viewBindings: Record<string, string> = { data: seriesVar };
      const node: DynamicNodeSpec = {
        id,
        type: 'display.line',
        kind: 'view',
        label,
        props,
        bindings: viewBindings,
        measure: { kind: 'view', variant: 'line_chart', label },
      };
      if (view.group !== undefined) node.group = view.group;
      nodes.push(node);
      bindings[id] = viewBindings;
    } else if (view.type === 'metric') {
      if (typeof view.value !== 'string' || view.value.trim() === '') {
        fail('INVALID_VIEW', `${base}/value`, 'metric requires a value expression string');
      }
      let valueVar: string;
      if (LOCAL_NAME_PATTERN.test(view.value) && known.has(view.value)) {
        valueVar = view.value;
      } else {
        const ast = parseOrFail(view.value, `${base}/value`);
        checkExpression(ast, new Set(), `${base}/value`, null, 'value');
        valueVar = `${id}__value`;
        const compId = `cmp_${id}__value`;
        if (Object.prototype.hasOwnProperty.call(variables, valueVar)) {
          fail('DUPLICATE_VARIABLE', `${base}/id`, `Synthesized variable "${valueVar}" collides with an existing variable`);
        }
        variables[valueVar] = { type: 'number', value: 0 };
        origins.set(valueVar, 'expression');
        known.add(valueVar);
        computations[compId] = {
          id: compId,
          op: 'dynamics.expression',
          inputs: { expression: view.value },
          outputs: [valueVar],
        };
      }

      const precision = view.precision ?? 4;
      if (typeof precision !== 'number' || !Number.isFinite(precision)) {
        fail('INVALID_VIEW', `${base}/precision`, 'precision must be a finite number');
      }
      const props: Record<string, Json> = { label, precision };
      if (view.unit !== undefined) props.unit = view.unit;
      const viewBindings: Record<string, string> = { value: valueVar };
      const node: DynamicNodeSpec = {
        id,
        type: 'display.metric',
        kind: 'view',
        label,
        props,
        bindings: viewBindings,
        measure: { kind: 'metric', variant: 'metric', label },
      };
      if (view.group !== undefined) node.group = view.group;
      nodes.push(node);
      bindings[id] = viewBindings;
    } else {
      fail('INVALID_VIEW_TYPE', `${base}/type`, `Unsupported view type "${String((view as IntentView).type)}"`);
    }
  });

  return { nodes, variables, computations, bindings, edges: [], warnings };
}
