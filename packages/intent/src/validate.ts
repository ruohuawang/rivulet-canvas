import { ID_PATTERN } from '@rcp/protocol';
import type { Diagnostic } from '@rcp/layout';
import {
  IntentError, type CompileLimits, type IntentCompute, type IntentControl, type IntentDirection,
  type IntentDocumentV1, type IntentEdge, type IntentGroup, type IntentNode, type IntentTheme, type IntentView,
} from './types';

export interface NormalizedLayout {
  direction: IntentDirection;
  columns: number;
  nodeGap?: number;
  groupGap?: number;
}

export interface NormalizedGroup {
  id: string;
  label: string;
  description?: string;
  parent?: string;
}

export interface NormalizedNode {
  id: string;
  label: string;
  description?: string;
  group?: string;
  kind: 'card' | 'text';
  width?: number;
  height?: number;
  locked: boolean;
  x?: number;
  y?: number;
}

export interface NormalizedEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  kind: 'data' | 'control';
}

export interface NormalizedIntent {
  version: 1;
  title: string;
  description?: string;
  theme: IntentTheme;
  layout: NormalizedLayout;
  groups: NormalizedGroup[];
  nodes: NormalizedNode[];
  edges: NormalizedEdge[];
  controls: IntentControl[];
  compute: IntentCompute[];
  views: IntentView[];
}

const THEMES = new Set(['mist', 'paper', 'midnight', 'blueprint']);
const DIRECTIONS = new Set(['LR', 'TB', 'dashboard']);
const ROOT_KEYS = new Set(['version', 'title', 'description', 'theme', 'layout', 'groups', 'nodes', 'edges', 'controls', 'compute', 'views', 'composition']);
const GROUP_KEYS = new Set(['id', 'label', 'description', 'parent']);
const NODE_KEYS = new Set(['id', 'label', 'description', 'group', 'kind', 'width', 'height', 'locked', 'x', 'y']);
const EDGE_KEYS = new Set(['id', 'from', 'to', 'label', 'kind']);
const LAYOUT_KEYS = new Set(['direction', 'columns', 'nodeGap', 'groupGap']);

function isRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isId(v: unknown): v is string {
  return typeof v === 'string' && ID_PATTERN.test(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

class Collector {
  errors: Diagnostic[] = [];
  err(code: string, path: string, message: string, hint?: string): void {
    this.errors.push({ code, severity: 'error', path, message, ...(hint ? { hint } : {}) });
  }
  unknownKeys(obj: Record<string, unknown>, allowed: Set<string>, basePath: string): void {
    for (const key of Object.keys(obj)) {
      if (!allowed.has(key)) this.err('INTENT_UNKNOWN_FIELD', `${basePath}/${key}`, `Unknown field "${key}"`, `Allowed fields: ${[...allowed].join(', ')}`);
    }
  }
  stringField(obj: Record<string, unknown>, key: string, path: string, opts: { required?: boolean; max?: number; nonEmpty?: boolean } = {}): string | undefined {
    const v = obj[key];
    if (v === undefined) {
      if (opts.required) this.err('INTENT_MISSING_FIELD', path, `Missing required field "${key}"`);
      return undefined;
    }
    if (typeof v !== 'string') { this.err('INTENT_INVALID_TYPE', path, `Field "${key}" must be a string`); return undefined; }
    if (opts.nonEmpty && v.trim() === '') { this.err('INTENT_INVALID_VALUE', path, `Field "${key}" must not be empty`); return undefined; }
    const max = opts.max ?? 4000;
    if (v.length > max) { this.err('INTENT_VALUE_TOO_LONG', path, `Field "${key}" exceeds ${max} characters`); return undefined; }
    return v;
  }
  numberField(obj: Record<string, unknown>, key: string, path: string, opts: { min?: number; max?: number; integer?: boolean } = {}): number | undefined {
    const v = obj[key];
    if (v === undefined) return undefined;
    if (!isFiniteNumber(v)) { this.err('INTENT_INVALID_TYPE', path, `Field "${key}" must be a finite number`); return undefined; }
    if (opts.integer && !Number.isInteger(v)) { this.err('INTENT_INVALID_VALUE', path, `Field "${key}" must be an integer`); return undefined; }
    if (opts.min !== undefined && v < opts.min) { this.err('INTENT_INVALID_VALUE', path, `Field "${key}" must be >= ${opts.min}`); return undefined; }
    if (opts.max !== undefined && v > opts.max) { this.err('INTENT_INVALID_VALUE', path, `Field "${key}" must be <= ${opts.max}`); return undefined; }
    return v;
  }
  idField(obj: Record<string, unknown>, key: string, path: string, opts: { required?: boolean } = {}): string | undefined {
    const v = obj[key];
    if (v === undefined) {
      if (opts.required) this.err('INTENT_MISSING_FIELD', path, `Missing required field "${key}"`);
      return undefined;
    }
    if (!isId(v)) { this.err('INTENT_INVALID_ID', path, `Field "${key}" must match ${ID_PATTERN.source}`); return undefined; }
    return v;
  }
}

function asArray(c: Collector, raw: unknown, path: string, max: number): unknown[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) { c.err('INTENT_INVALID_TYPE', path, 'Must be an array'); return []; }
  if (raw.length > max) { c.err('INTENT_LIMIT', path, `Array exceeds ${max} items`); return raw.slice(0, max); }
  return raw;
}

function validateLayout(c: Collector, raw: unknown): NormalizedLayout {
  const layout: NormalizedLayout = { direction: 'LR', columns: 3 };
  if (raw === undefined) return layout;
  if (!isRecord(raw)) { c.err('INTENT_INVALID_TYPE', '/layout', 'layout must be an object'); return layout; }
  c.unknownKeys(raw, LAYOUT_KEYS, '/layout');
  const direction = raw.direction;
  if (direction !== undefined) {
    if (typeof direction !== 'string' || !DIRECTIONS.has(direction)) c.err('INTENT_INVALID_VALUE', '/layout/direction', 'direction must be LR, TB or dashboard');
    else layout.direction = direction as IntentDirection;
  }
  const columns = c.numberField(raw, 'columns', '/layout/columns', { min: 1, max: 8, integer: true });
  if (columns !== undefined) layout.columns = columns;
  const nodeGap = c.numberField(raw, 'nodeGap', '/layout/nodeGap', { min: 8, max: 200 });
  const groupGap = c.numberField(raw, 'groupGap', '/layout/groupGap', { min: 8, max: 400 });
  if (nodeGap !== undefined) layout.nodeGap = nodeGap;
  if (groupGap !== undefined) layout.groupGap = groupGap;
  return layout;
}

function validateGroups(c: Collector, raw: unknown, max: number): NormalizedGroup[] {
  const out: NormalizedGroup[] = [];
  const seen = new Set<string>();
  asArray(c, raw, '/groups', max).forEach((item, i) => {
    const base = `/groups/${i}`;
    if (!isRecord(item)) { c.err('INTENT_INVALID_TYPE', base, 'Group must be an object'); return; }
    c.unknownKeys(item, GROUP_KEYS, base);
    const id = c.idField(item, 'id', `${base}/id`, { required: true });
    const label = c.stringField(item, 'label', `${base}/label`, { max: 512 });
    const description = c.stringField(item, 'description', `${base}/description`, { max: 2000 });
    const parent = c.idField(item, 'parent', `${base}/parent`);
    if (!id) return;
    if (seen.has(id)) { c.err('INTENT_DUPLICATE_ID', `${base}/id`, `Duplicate group id "${id}"`); return; }
    seen.add(id);
    out.push({ id, label: label ?? id, ...(description ? { description } : {}), ...(parent ? { parent } : {}) });
  });
  // Parent existence + acyclicity.
  const byId = new Map(out.map(g => [g.id, g]));
  out.forEach((g, i) => {
    if (!g.parent) return;
    if (!byId.has(g.parent)) { c.err('INTENT_DANGLING_REF', `/groups/${i}/parent`, `Group parent "${g.parent}" does not exist`); g.parent = undefined; return; }
    const seenIds = new Set([g.id]);
    let cur: string | undefined = g.parent;
    while (cur) {
      if (seenIds.has(cur)) { c.err('INTENT_CYCLE', `/groups/${i}/parent`, `Group parent cycle detected at "${cur}"`); g.parent = undefined; break; }
      seenIds.add(cur);
      cur = byId.get(cur)?.parent;
    }
  });
  return out;
}

function validateNodes(c: Collector, raw: unknown, groupIds: Set<string>, max: number): NormalizedNode[] {
  const out: NormalizedNode[] = [];
  const seen = new Set<string>();
  asArray(c, raw, '/nodes', max).forEach((item, i) => {
    const base = `/nodes/${i}`;
    if (!isRecord(item)) { c.err('INTENT_INVALID_TYPE', base, 'Node must be an object'); return; }
    c.unknownKeys(item, NODE_KEYS, base);
    const id = c.idField(item, 'id', `${base}/id`, { required: true });
    const label = c.stringField(item, 'label', `${base}/label`, { required: true, nonEmpty: true, max: 512 });
    const description = c.stringField(item, 'description', `${base}/description`, { max: 2000 });
    const group = c.idField(item, 'group', `${base}/group`);
    const width = c.numberField(item, 'width', `${base}/width`, { min: 40, max: 2000 });
    const height = c.numberField(item, 'height', `${base}/height`, { min: 24, max: 2000 });
    const x = c.numberField(item, 'x', `${base}/x`, { min: -100000, max: 100000 });
    const y = c.numberField(item, 'y', `${base}/y`, { min: -100000, max: 100000 });
    const lockedRaw = item.locked;
    if (lockedRaw !== undefined && typeof lockedRaw !== 'boolean') c.err('INTENT_INVALID_TYPE', `${base}/locked`, 'locked must be a boolean');
    const locked = lockedRaw === true;
    if ((x === undefined) !== (y === undefined)) c.err('INTENT_INVALID_VALUE', base, 'x and y must be provided together');
    if (locked && (x === undefined || y === undefined)) c.err('INTENT_INVALID_VALUE', `${base}/locked`, 'locked nodes require explicit x and y', 'Provide x/y or remove locked.');
    const kindRaw = item.kind;
    if (kindRaw !== undefined && kindRaw !== 'card' && kindRaw !== 'text') c.err('INTENT_INVALID_VALUE', `${base}/kind`, 'kind must be "card" or "text"');
    const kind = kindRaw === 'text' ? 'text' : 'card';
    if (group !== undefined && !groupIds.has(group)) c.err('INTENT_DANGLING_REF', `${base}/group`, `Group "${group}" does not exist`);
    if (!id || !label) return;
    if (seen.has(id)) { c.err('INTENT_DUPLICATE_ID', `${base}/id`, `Duplicate node id "${id}"`); return; }
    seen.add(id);
    out.push({
      id, label, kind, locked,
      ...(description ? { description } : {}),
      ...(group && groupIds.has(group) ? { group } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(x !== undefined && y !== undefined ? { x, y } : {}),
    });
  });
  return out;
}

function validateEdges(c: Collector, raw: unknown, nodeIds: Set<string>, max: number): NormalizedEdge[] {
  const out: NormalizedEdge[] = [];
  const seen = new Set<string>();
  asArray(c, raw, '/edges', max).forEach((item, i) => {
    const base = `/edges/${i}`;
    if (!isRecord(item)) { c.err('INTENT_INVALID_TYPE', base, 'Edge must be an object'); return; }
    c.unknownKeys(item, EDGE_KEYS, base);
    const from = c.idField(item, 'from', `${base}/from`, { required: true });
    const to = c.idField(item, 'to', `${base}/to`, { required: true });
    const label = c.stringField(item, 'label', `${base}/label`, { max: 200 });
    const explicitId = c.idField(item, 'id', `${base}/id`);
    const kindRaw = item.kind;
    if (kindRaw !== undefined && kindRaw !== 'data' && kindRaw !== 'control') c.err('INTENT_INVALID_VALUE', `${base}/kind`, 'kind must be "data" or "control"');
    const kind = kindRaw === 'control' ? 'control' : 'data';
    if (!from || !to) return;
    if (!nodeIds.has(from)) c.err('INTENT_DANGLING_REF', `${base}/from`, `Edge source node "${from}" does not exist`);
    if (!nodeIds.has(to)) c.err('INTENT_DANGLING_REF', `${base}/to`, `Edge target node "${to}" does not exist`);
    if (!nodeIds.has(from) || !nodeIds.has(to)) return;
    let id = explicitId;
    if (!id) {
      const stem = `e_${from}__${to}`.slice(0, 120);
      id = stem;
      let n = 2;
      while (seen.has(id)) id = `${stem}_${n++}`;
    }
    if (seen.has(id)) { c.err('INTENT_DUPLICATE_ID', `${base}/id`, `Duplicate edge id "${id}"`); return; }
    seen.add(id);
    out.push({ id, from, to, kind, ...(label ? { label } : {}) });
  });
  return out;
}

/** Strict structural validation of an IntentDocumentV1. Throws IntentError with all diagnostics. */
export function validateIntent(raw: unknown, limits: CompileLimits = {}): NormalizedIntent {
  const c = new Collector();
  if (!isRecord(raw)) {
    throw new IntentError('Intent root must be an object', [{ code: 'INTENT_INVALID_ROOT', severity: 'error', path: '/', message: 'Intent root must be a mapping/object' }], 'INTENT_INVALID_ROOT');
  }
  c.unknownKeys(raw, ROOT_KEYS, '');
  if (raw.version !== 1) c.err('INTENT_VERSION', '/version', 'version must be 1');
  const title = c.stringField(raw, 'title', '/title', { required: true, nonEmpty: true, max: 512 }) ?? '';
  const description = c.stringField(raw, 'description', '/description', { max: 4000 });
  let theme: IntentTheme = 'mist';
  if (raw.theme !== undefined) {
    if (typeof raw.theme !== 'string' || !THEMES.has(raw.theme)) c.err('INTENT_INVALID_VALUE', '/theme', 'theme must be mist, paper, midnight or blueprint');
    else theme = raw.theme as IntentTheme;
  }
  const layout = validateLayout(c, raw.layout);
  const maxNodes = limits.maxNodes ?? 500;
  const maxEdges = limits.maxEdges ?? 1000;
  const maxGroups = limits.maxGroups ?? 100;
  const groups = validateGroups(c, raw.groups, maxGroups);
  const groupIds = new Set(groups.map(g => g.id));
  const nodes = validateNodes(c, raw.nodes, groupIds, maxNodes);
  const nodeIds = new Set(nodes.map(n => n.id));
  const edges = validateEdges(c, raw.edges, nodeIds, maxEdges);

  // controls/compute/views must be arrays of objects; detailed semantics are validated by lowerDynamics.
  const controlsRaw = asArray(c, raw.controls, '/controls', 200);
  const computeRaw = asArray(c, raw.compute, '/compute', 200);
  const viewsRaw = asArray(c, raw.views, '/views', 200);
  [...controlsRaw.map((x, i) => [x, `/controls/${i}`] as const), ...computeRaw.map((x, i) => [x, `/compute/${i}`] as const), ...viewsRaw.map((x, i) => [x, `/views/${i}`] as const)].forEach(([item, path]) => {
    if (!isRecord(item)) c.err('INTENT_INVALID_TYPE', path, 'Entry must be an object');
  });
  if (!isRecord(raw)) c.err('INTENT_INVALID_ROOT', '/', 'Intent root must be a mapping/object');

  if (c.errors.length) {
    throw new IntentError(`${c.errors.length} intent validation error(s): ${c.errors[0].message}`, c.errors, c.errors[0].code);
  }
  return {
    version: 1,
    title,
    ...(description ? { description } : {}),
    theme,
    layout,
    groups,
    nodes,
    edges,
    controls: controlsRaw as IntentControl[],
    compute: computeRaw as IntentCompute[],
    views: viewsRaw as IntentView[],
  };
}

export type { IntentDocumentV1, IntentGroup, IntentNode, IntentEdge };
