import type { VectorScene } from '@rcp/protocol';
import { ComposeError, fail, isRecord } from './errors';
import { childEnv, isTruthy, resolveBool, resolveNumber, resolveString, resolveValue, type Env } from './expr';
import { isComposeTheme, paletteColor, resolveFont, SCALE_NAMES, type ComposeTheme } from './palette';
import { measureLineWidth, measureTextBlock, TEXT_LINE_HEIGHT } from './text';
import { emitScene, rotateShape, scaleShape, translateShape, type Shape } from './shapes';
import { parseRef, portPoint, routeConnector, type AnchorTarget, type ConnectorSpec } from './route';
import { STDLIB, type StdlibDef } from './stdlib';

export interface ComposeLimits {
  /** Maximum emitted scene elements (default 4000). */
  maxElements?: number;
  /** Maximum expanded nodes including component bodies (default 3000). */
  maxInstances?: number;
  /** Maximum nesting / component expansion depth (default 48). */
  maxDepth?: number;
  /** Maximum items produced by one map/repeat (default 512). */
  maxItems?: number;
  /** Maximum component definitions (default 64). */
  maxDefs?: number;
  /** Maximum expansion operations, including skipped items. */
  maxWork?: number;
}

type Limits = Required<ComposeLimits>;

const DEFAULT_LIMITS: Limits = { maxElements: 4000, maxInstances: 3000, maxDepth: 48, maxItems: 512, maxDefs: 64, maxWork: 20000 };

export const COMPOSE_OPS = [
  'rect', 'ellipse', 'text', 'math', 'line', 'arrow', 'path', 'space',
  'row', 'column', 'grid', 'stack', 'overlay', 'box', 'group', 'merge', 'arrange',
  'map', 'repeat', 'use', 'transform', 'place', 'connect',
] as const;
const OPS = new Set<string>(COMPOSE_OPS);
const META_KEYS = new Set(['id', 'when', 'args']);

const CONTAINER_KEYS = new Set([
  'at', 'children', 'child', 'direction', 'gap', 'cols', 'rows', 'offset', 'size', 'align', 'justify', 'padding',
  'frame', 'fill', 'stroke', 'strokeWidth', 'radius', 'dash',
  'title', 'titleSize', 'titleColor', 'titleWeight', 'titleAlign', 'titleGap',
  'label', 'labelSide', 'labelSize', 'labelColor', 'labelGap', 'labelWeight',
]);

const FRAME_KEYS = ['fill', 'stroke', 'strokeWidth', 'radius', 'dash', 'opacity'];
const CONNECT_KEYS = new Set([
  'from', 'to', 'route', 'color', 'width', 'style', 'stroke', 'arrow', 'label', 'labelColor', 'labelSize',
  'labelOffset', 'stub', 'radius', 'gap', 'curve', 'front', 'opacity',
]);

type Ports = Record<string, [number, number, number?, number?]>;

interface Built {
  seg: string;
  component?: string;
  id?: string;
  w: number;
  h: number;
  shapes: Shape[];
  children: Placed[];
  ports?: Ports;
}

interface Placed { seg: string; x: number; y: number; built: Built }

interface ParamSpec { name: string; default?: unknown }
interface CompDef { name: string; params: ParamSpec[]; defaults: Record<string, unknown>; lets: Record<string, unknown>; body: unknown }

interface Ctx {
  theme: ComposeTheme;
  defs: Record<string, CompDef>;
  limits: Limits;
  connectors: ConnectorSpec[];
  instances: number;
  work: number;
  depth: number;
  overrides: Record<string, unknown>;
  stack: string[];
}

function charge(ctx: Ctx, path: string): void {
  if (++ctx.work > ctx.limits.maxWork) fail('COMPOSE_LIMIT', path, `Expansion exceeds ${ctx.limits.maxWork} work operations`);
}
function enter(ctx: Ctx, path: string): void {
  if (++ctx.depth > ctx.limits.maxDepth) fail('COMPOSE_LIMIT', path, `Structure exceeds depth ${ctx.limits.maxDepth}`);
}

type Entry =
  | { kind: 'node'; seg: string; built: Built; at?: [number, number] | 'center' }
  | { kind: 'place'; spec: unknown; path: string; autoSeg: string; env: Env };

const joinPath = (parent: string, seg: string): string => (parent ? `${parent}/${seg}` : seg);
const ID_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const VAR_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/* ------------------------------------------------------------------ geometry helpers */

function rotatedBoxBounds(left: number, top: number, w: number, h: number, cx: number, cy: number, deg: number): [number, number, number, number] {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const xs: number[] = [], ys: number[] = [];
  for (const [px, py] of [[left, top], [left + w, top], [left + w, top + h], [left, top + h]] as const) {
    xs.push(cx + (px - cx) * cos - (py - cy) * sin);
    ys.push(cy + (px - cx) * sin + (py - cy) * cos);
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function shapeBounds(s: Shape): [number, number, number, number] {
  switch (s.t) {
    case 'rect': {
      if (!s.rot) return [s.x, s.y, s.x + s.w, s.y + s.h];
      const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
      return rotatedBoxBounds(cx - s.w / 2, cy - s.h / 2, s.w, s.h, cx, cy, s.rot);
    }
    case 'ellipse': {
      if (!s.rot) return [s.cx - s.rx, s.cy - s.ry, s.cx + s.rx, s.cy + s.ry];
      const rad = (s.rot * Math.PI) / 180, c = Math.abs(Math.cos(rad)), sn = Math.abs(Math.sin(rad));
      const hw = Math.hypot(s.rx * c, s.ry * sn), hh = Math.hypot(s.rx * sn, s.ry * c);
      return [s.cx - hw, s.cy - hh, s.cx + hw, s.cy + hh];
    }
    case 'line': return [Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.max(s.x1, s.x2), Math.max(s.y1, s.y2)];
    case 'path': {
      const xs = s.pts.map(p => p[0]), ys = s.pts.map(p => p[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    case 'text': {
      const w = Math.max(1, ...s.lines.map(l => measureLineWidth(l, s.size)));
      const h = s.lines.length * s.size * TEXT_LINE_HEIGHT;
      const left = s.anchor === 'start' ? s.x : s.anchor === 'middle' ? s.x - w / 2 : s.x - w;
      const top = s.y - s.size * 0.95;
      if (!s.rot) return [left, top, left + w, top + h];
      const cx = s.x, cy = s.y - s.size * 0.35 - (s.lines.length - 1) * s.size * 0.625;
      return rotatedBoxBounds(left, top, w, h, cx, cy, s.rot);
    }
  }
}

function boundsOf(shapes: Shape[]): [number, number, number, number] | null {
  if (!shapes.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of shapes) {
    const [a, b, c, d] = shapeBounds(s);
    minX = Math.min(minX, a); minY = Math.min(minY, b); maxX = Math.max(maxX, c); maxY = Math.max(maxY, d);
  }
  return [minX, minY, maxX, maxY];
}

/** Translate shapes so that the bounding box starts at (0, 0); shift custom ports too. */
function normalizeShapes(shapes: Shape[], ports?: Ports): { shapes: Shape[]; w: number; h: number; ports?: Ports } {
  const b = boundsOf(shapes);
  if (!b) return { shapes, w: 0, h: 0, ...(ports ? { ports } : {}) };
  const [minX, minY, maxX, maxY] = b;
  const shifted = shapes.map(s => translateShape(s, -minX, -minY));
  let outPorts: Ports | undefined;
  if (ports) {
    outPorts = {};
    for (const [k, p] of Object.entries(ports)) outPorts[k] = [p[0] - minX, p[1] - minY, p[2], p[3]];
  }
  return { shapes: shifted, w: maxX - minX, h: maxY - minY, ...(outPorts ? { ports: outPorts } : {}) };
}

/** Like normalizeShapes, but keeps the origin (0, 0) and the untransformed box inside the result so `transform.translate` stays visible. */
function normalizeAnchored(shapes: Shape[], ports?: Ports, base?: { w: number; h: number }): { shapes: Shape[]; w: number; h: number; ports?: Ports } {
  const b = boundsOf(shapes);
  if (!b) return { shapes, w: 0, h: 0, ...(ports ? { ports } : {}) };
  const [minX, minY, maxX, maxY] = b;
  const ox = Math.min(0, minX), oy = Math.min(0, minY);
  const ex = Math.max(base?.w ?? 0, maxX), ey = Math.max(base?.h ?? 0, maxY);
  const shifted = shapes.map(s => translateShape(s, -ox, -oy));
  let outPorts: Ports | undefined;
  if (ports) {
    outPorts = {};
    for (const [k, p] of Object.entries(ports)) outPorts[k] = [p[0] - ox, p[1] - oy, p[2], p[3]];
  }
  return { shapes: shifted, w: ex - ox, h: ey - oy, ...(outPorts ? { ports: outPorts } : {}) };
}

/* ------------------------------------------------------------------ value helpers */

function resolvePair(raw: unknown, env: Env, path: string, fallback: [number, number]): [number, number] {
  if (raw === undefined || raw === null) return fallback;
  const v = resolveValue(raw, env, path);
  if (typeof v === 'number' && Number.isFinite(v)) return [v, v];
  if (Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n))) return [v[0] as number, v[1] as number];
  return fail('COMPOSE_FIELD', path, `Expected a number or [x, y], received ${JSON.stringify(v)}`);
}

function resolveSize(raw: unknown, env: Env, path: string): [number, number] {
  if (raw === undefined || raw === null) fail('COMPOSE_FIELD', path, 'Missing required size [w, h]');
  const v = resolveValue(raw, env, path);
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return [v, v];
  if (Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0)) return [v[0] as number, v[1] as number];
  return fail('COMPOSE_FIELD', path, `Expected size [w, h], received ${JSON.stringify(v)}`);
}

function resolvePadding(raw: unknown, env: Env, path: string, fallback: number): [number, number, number, number] {
  if (raw === undefined || raw === null) return [fallback, fallback, fallback, fallback];
  const v = resolveValue(raw, env, path);
  if (typeof v === 'number' && Number.isFinite(v)) return [v, v, v, v];
  if (Array.isArray(v) && v.every(n => typeof n === 'number' && Number.isFinite(n))) {
    if (v.length === 2) return [v[0] as number, v[1] as number, v[0] as number, v[1] as number];
    if (v.length === 4) return [v[0] as number, v[1] as number, v[2] as number, v[3] as number];
  }
  return fail('COMPOSE_FIELD', path, 'padding must be a number, [x, y] or [left, top, right, bottom]');
}

function resolveGap(raw: unknown, env: Env, path: string, fallback: number): [number, number] {
  if (raw === undefined || raw === null) return [fallback, fallback];
  const v = resolveValue(raw, env, path);
  if (typeof v === 'number' && Number.isFinite(v)) return [v, v];
  if (Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n))) return [v[0] as number, v[1] as number];
  return fail('COMPOSE_FIELD', path, 'gap must be a number or [x, y]');
}

function resolveAlign(raw: unknown, env: Env, path: string, fallback: 'start' | 'center' | 'end'): 'start' | 'center' | 'end' {
  if (raw === undefined || raw === null) return fallback;
  const v = resolveString(raw, env, path, fallback);
  if (v !== 'start' && v !== 'center' && v !== 'end') fail('COMPOSE_FIELD', path, 'align must be "start", "center" or "end"');
  return v;
}

function resolveJustify(raw: unknown, env: Env, path: string): 'start' | 'center' | 'end' | 'between' {
  if (raw === undefined || raw === null) return 'start';
  const v = resolveString(raw, env, path, 'start');
  if (v !== 'start' && v !== 'center' && v !== 'end' && v !== 'between') fail('COMPOSE_FIELD', path, 'justify must be "start", "center", "end" or "between"');
  return v;
}

function unknownKeys(obj: Record<string, unknown>, allowed: Set<string>, path: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) fail('COMPOSE_UNKNOWN_FIELD', `${path}/${key}`, `Unknown field "${key}"`, `Allowed: ${[...allowed].join(', ')}`);
  }
}

/* ------------------------------------------------------------------ definition parsing */

function parseParam(raw: unknown, path: string): ParamSpec {
  if (typeof raw === 'string') {
    if (!VAR_RE.test(raw)) fail('COMPOSE_DEF', path, `Invalid parameter name "${raw}"`);
    return { name: raw };
  }
  if (isRecord(raw) && typeof raw.name === 'string') {
    unknownKeys(raw, new Set(['name', 'default']), path);
    if (!VAR_RE.test(raw.name)) fail('COMPOSE_DEF', path, `Invalid parameter name "${raw.name}"`);
    return { name: raw.name, ...(raw.default !== undefined ? { default: raw.default } : {}) };
  }
  return fail('COMPOSE_DEF', path, 'Parameter must be a name or {name, default}');
}

function parseDef(name: string, raw: unknown, path: string, builtin = false): CompDef {
  if (!ID_RE.test(name)) fail('COMPOSE_DEF', path, `Invalid component name "${name}"`);
  if (!isRecord(raw)) fail('COMPOSE_DEF', path, `Component "${name}" must be an object`);
  unknownKeys(raw, new Set(['params', 'defaults', 'let', 'body', 'description']), path);
  if (raw.body === undefined) fail('COMPOSE_DEF', `${path}/body`, `Component "${name}" requires a body`);
  const paramsRaw = raw.params === undefined ? [] : raw.params;
  if (!Array.isArray(paramsRaw)) fail('COMPOSE_DEF', `${path}/params`, 'params must be a list');
  const params = paramsRaw.map((p, i) => parseParam(p, `${path}/params/${i}`));
  const seen = new Set<string>();
  for (const p of params) {
    if (seen.has(p.name)) fail('COMPOSE_DEF', `${path}/params`, `Duplicate parameter "${p.name}"`);
    seen.add(p.name);
  }
  const defaults: Record<string, unknown> = {};
  if (raw.defaults !== undefined) {
    if (!isRecord(raw.defaults)) fail('COMPOSE_DEF', `${path}/defaults`, 'defaults must be an object');
    for (const [k, v] of Object.entries(raw.defaults)) {
      if (!seen.has(k)) fail('COMPOSE_DEF', `${path}/defaults/${k}`, `Default "${k}" does not name a parameter of "${name}"`);
      defaults[k] = v;
    }
  }
  const lets: Record<string, unknown> = {};
  if (raw.let !== undefined) {
    if (!isRecord(raw.let)) fail('COMPOSE_DEF', `${path}/let`, 'let must be an object of name: expression');
    for (const [k, v] of Object.entries(raw.let)) {
      if (!VAR_RE.test(k)) fail('COMPOSE_DEF', `${path}/let/${k}`, `Invalid local binding name "${k}"`);
      if (seen.has(k)) fail('COMPOSE_DEF', `${path}/let/${k}`, `Local binding "${k}" collides with a parameter`);
      lets[k] = v;
    }
  }
  void builtin;
  return { name, params, defaults, lets, body: raw.body };
}

/* ------------------------------------------------------------------ context helpers */

const themeColor = (ctx: Ctx, raw: unknown, env: Env, path: string, fallback: string): string =>
  paletteColor(ctx.theme, raw, env, path, paletteColor(ctx.theme, fallback, env, path, 'none'));

interface FrameStyle { fill: string; stroke: string; strokeWidth: number; radius: number; dash: boolean; opacity: number }

function resolveFrame(op: string, props: Record<string, unknown>, env: Env, path: string, ctx: Ctx): FrameStyle | null {
  const raw = props.frame;
  const hasShorthand = FRAME_KEYS.some(k => props[k] !== undefined);
  if (raw === false) return null;
  const on = raw === true || isRecord(raw) || hasShorthand || op === 'group' || op === 'merge';
  if (!on) return null;
  if (raw !== undefined && raw !== true && raw !== false && !isRecord(raw)) fail('COMPOSE_FIELD', `${path}/frame`, 'frame must be a boolean or an object');
  const src: Record<string, unknown> = isRecord(raw) ? raw : {};
  unknownKeys(src, new Set(FRAME_KEYS), `${path}/frame`);
  const base = op === 'group'
    ? { fill: 'card', stroke: 'border', strokeWidth: 1.2, radius: 14 }
    : op === 'merge'
      ? { fill: 'none', stroke: 'border', strokeWidth: 1.2, radius: 6 }
      : { fill: 'none', stroke: 'border', strokeWidth: 1.2, radius: 8 };
  const pick = (key: string): unknown => (props[key] !== undefined ? props[key] : src[key]);
  return {
    fill: themeColor(ctx, pick('fill'), env, `${path}/frame/fill`, base.fill),
    stroke: themeColor(ctx, pick('stroke'), env, `${path}/frame/stroke`, base.stroke),
    strokeWidth: resolveNumber(pick('strokeWidth'), env, `${path}/frame/strokeWidth`, base.strokeWidth),
    radius: resolveNumber(pick('radius'), env, `${path}/frame/radius`, base.radius),
    dash: resolveBool(pick('dash'), env, `${path}/frame/dash`, false),
    opacity: resolveNumber(pick('opacity'), env, `${path}/frame/opacity`, 1),
  };
}

/* ------------------------------------------------------------------ connector collection */

function recordConnector(raw: unknown, env: Env, path: string, scope: string, ctx: Ctx): void {
  charge(ctx, path);
  if (!isRecord(raw)) fail('COMPOSE_FIELD', path, 'connect must be an object');
  unknownKeys(raw, CONNECT_KEYS, path);
  const from = resolveString(raw.from, env, `${path}/from`);
  const to = resolveString(raw.to, env, `${path}/to`);
  const routeRaw = resolveString(raw.route, env, `${path}/route`, 'orthogonal');
  if (routeRaw !== 'straight' && routeRaw !== 'orthogonal' && routeRaw !== 'curve') {
    fail('COMPOSE_FIELD', `${path}/route`, 'route must be "straight", "orthogonal" or "curve"');
  }
  const styleRaw = raw.style !== undefined ? resolveString(raw.style, env, `${path}/style`, 'solid') : raw.stroke !== undefined ? resolveString(raw.stroke, env, `${path}/stroke`, 'solid') : 'solid';
  if (styleRaw !== 'solid' && styleRaw !== 'dashed') fail('COMPOSE_FIELD', `${path}/style`, 'style must be "solid" or "dashed"');
  const color = themeColor(ctx, raw.color, env, `${path}/color`, 'muted');
  const label = raw.label !== undefined ? resolveString(raw.label, env, `${path}/label`) : undefined;
  const gapRaw = raw.gap === undefined ? [0, 0] : resolveGap(raw.gap, env, `${path}/gap`, 0);
  const offsetRaw = raw.labelOffset === undefined ? null : resolvePair(raw.labelOffset, env, `${path}/labelOffset`, [0, -7]);
  ctx.connectors.push({
    from, to,
    route: routeRaw,
    color,
    width: resolveNumber(raw.width, env, `${path}/width`, 1.8),
    dash: styleRaw === 'dashed',
    arrow: resolveBool(raw.arrow, env, `${path}/arrow`, true),
    ...(label ? { label } : {}),
    labelColor: themeColor(ctx, raw.labelColor, env, `${path}/labelColor`, raw.color !== undefined ? color : 'ink'),
    labelSize: resolveNumber(raw.labelSize, env, `${path}/labelSize`, 13),
    labelOffset: offsetRaw,
    stub: resolveNumber(raw.stub, env, `${path}/stub`, 16),
    radius: resolveNumber(raw.radius, env, `${path}/radius`, 10),
    gapStart: gapRaw[0],
    gapEnd: gapRaw[1],
    curve: resolveNumber(raw.curve, env, `${path}/curve`, 0.45),
    front: resolveBool(raw.front, env, `${path}/front`, false),
    opacity: resolveNumber(raw.opacity, env, `${path}/opacity`, 1),
    scope,
    path,
  });
}

/* ------------------------------------------------------------------ item expansion */

const nextSeg = (counters: Record<string, number>, key: string): string => {
  const n = counters[key] ?? 0;
  counters[key] = n + 1;
  return `${key}${n}`;
};

function nodeAt(item: Record<string, unknown>, env: Env, path: string): [number, number] | 'center' | undefined {
  const opKeys = Object.keys(item).filter(k => !META_KEYS.has(k));
  const props = item[opKeys[0]];
  if (!isRecord(props) || props.at === undefined) return undefined;
  const v = resolveValue(props.at, env, `${path}/at`);
  if (v === 'center') return 'center';
  if (Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n))) return [v[0] as number, v[1] as number];
  return fail('COMPOSE_FIELD', `${path}/at`, 'at must be [x, y] or "center"');
}

function expandItems(
  childrenRaw: unknown, env: Env, basePath: string, ctx: Ctx, containerPath: string,
): Entry[] {
  const items = Array.isArray(childrenRaw) ? childrenRaw : childrenRaw === undefined || childrenRaw === null ? [] : [childrenRaw];
  const out: Entry[] = [];
  const counters: Record<string, number> = {};
  items.forEach((item, i) => expandItem(item, env, `${basePath}/children/${i}`, ctx, containerPath, out, counters));
  return out;
}

function expandItem(
  item: unknown, env: Env, path: string, ctx: Ctx, containerPath: string, out: Entry[], counters: Record<string, number>,
  keyPrefix = '',
): void {
  charge(ctx, path);
  const nested = isRecord(item) && ('map' in item || 'repeat' in item);
  if (nested) enter(ctx, path);
  try { expandItemBody(item, env, path, ctx, containerPath, out, counters, keyPrefix); }
  finally { if (nested) ctx.depth--; }
}

function expandItemBody(
  item: unknown, env: Env, path: string, ctx: Ctx, containerPath: string, out: Entry[], counters: Record<string, number>,
  keyPrefix: string,
): void {
  if (!isRecord(item)) fail('COMPOSE_NODE', path, 'Child must be an object');
  if (item.when !== undefined && !isTruthy(resolveValue(item.when, env, `${path}/when`))) return;
  if ('map' in item) {
    unknownKeys(item, new Set(['map', 'as', 'count', 'value', 'body', 'index', 'key', 'when']), path);
    // Shorthand: `map: {count: 4, as: s}` behaves like `map: null, count: 4, as: s`.
    if (isRecord(item.map) && ('count' in item.map || 'body' in item.map)) {
      unknownKeys(item.map, new Set(['count', 'as', 'index', 'key', 'value', 'body']), `${path}/map`);
      expandMap({ ...item.map, ...item, map: null }, env, path, ctx, containerPath, out, counters);
      return;
    }
    expandMap(item, env, path, ctx, containerPath, out, counters);
    return;
  }
  if ('repeat' in item) {
    unknownKeys(item, new Set(['repeat', 'as', 'body', 'key', 'when']), path);
    expandMap({ map: null, count: item.repeat, as: item.as, body: item.body, key: item.key }, env, path, ctx, containerPath, out, counters);
    return;
  }
  if ('connect' in item) {
    const extra = Object.keys(item).filter(k => k !== 'connect' && k !== 'when');
    if (extra.length) fail('COMPOSE_UNKNOWN_FIELD', `${path}/${extra[0]}`, `"${extra[0]}" cannot be combined with connect`);
    recordConnector(item.connect, env, `${path}/connect`, containerPath, ctx);
    return;
  }
  if ('place' in item) {
    const extra = Object.keys(item).filter(k => k !== 'place' && k !== 'when');
    if (extra.length) fail('COMPOSE_UNKNOWN_FIELD', `${path}/${extra[0]}`, `"${extra[0]}" cannot be combined with place`);
    out.push({ kind: 'place', spec: item.place, path: `${path}/place`, autoSeg: nextSeg(counters, 'place'), env });
    return;
  }
  const opKeys = Object.keys(item).filter(k => !META_KEYS.has(k));
  const autoSeg = keyPrefix + nextSeg(counters, opKeys[0] ?? 'node');
  const built = buildNode(item, env, containerPath, autoSeg, path.slice(0, path.lastIndexOf('/children')), ctx);
  if (!built) return;
  const at = nodeAt(item, env, path);
  out.push({ kind: 'node', seg: built.seg, built, ...(at !== undefined ? { at } : {}) });
}

function expandMap(
  spec: Record<string, unknown>, env: Env, path: string, ctx: Ctx, containerPath: string, out: Entry[], counters: Record<string, number>,
): void {
  if (spec.body === undefined) fail('COMPOSE_MAP', `${path}/body`, 'map requires a body node');
  const asName = spec.as !== undefined ? resolveString(spec.as, env, `${path}/as`, 'v') : 'v';
  const indexName = spec.index !== undefined ? resolveString(spec.index, env, `${path}/index`, 'i') : 'i';
  if (!VAR_RE.test(asName)) fail('COMPOSE_MAP', `${path}/as`, `Invalid map variable name "${asName}"`);
  if (!VAR_RE.test(indexName)) fail('COMPOSE_MAP', `${path}/index`, `Invalid index variable name "${indexName}"`);
  const over = resolveValue(spec.map, env, `${path}/map`);
  let count: number;
  let values: unknown[] | null = null;
  if (Array.isArray(over)) {
    values = over; count = over.length;
    // Real data arrays must match the declared shape; illustrative data is only used when no array is supplied.
    if (spec.count !== undefined) {
      const wanted = Math.floor(resolveNumber(spec.count, env, `${path}/count`));
      if (wanted !== over.length) {
        fail('COMPOSE_MAP', `${path}/count`, `map value has ${over.length} items but count is ${wanted}`, 'Pass exactly count items (for example rows * cols values), or omit the values array to use illustrative data.');
      }
    }
  } else if (over === null || over === undefined) {
    if (spec.count === undefined) fail('COMPOSE_MAP', `${path}/map`, 'map needs an array value or a "count" expression');
    count = Math.floor(resolveNumber(spec.count, env, `${path}/count`));
  } else if (typeof over === 'number' && Number.isFinite(over)) count = Math.floor(over);
  else fail('COMPOSE_MAP_TYPE', `${path}/map`, `map expects an array, a number or null, received ${typeof over}`);
  if (!(count >= 0)) fail('COMPOSE_MAP', `${path}/count`, 'map count must be >= 0');
  if (count > ctx.limits.maxItems) fail('COMPOSE_LIMIT', `${path}/map`, `map would expand ${count} items (limit ${ctx.limits.maxItems})`);
  const keys = new Set<string>();
  for (let i = 0; i < count; i++) {
    charge(ctx, `${path}/iteration/${i}`);
    const base = childEnv(env, { [asName]: undefined, [indexName]: i, n: count });
    const v = values ? values[i] : spec.value !== undefined ? resolveValue(spec.value, base, `${path}/value`) : i;
    const iterEnv = childEnv(env, { [asName]: v, [indexName]: i, n: count });
    let prefix = '';
    if (spec.key !== undefined) {
      const key = resolveValue(spec.key, iterEnv, `${path}/key`);
      if ((typeof key !== 'string' && typeof key !== 'number') || !/^[A-Za-z0-9_-]{1,64}$/.test(String(key)) || keys.has(String(key)))
        fail('COMPOSE_MAP', `${path}/key`, 'Map keys must be unique identifiers of 1–64 characters');
      keys.add(String(key));
      prefix = `k_${key}_`;
    }
    expandItem(spec.body, iterEnv, `${path}/body`, ctx, containerPath, out, prefix ? {} : counters, prefix);
  }
}

/* ------------------------------------------------------------------ node dispatch */

function buildNode(raw: unknown, env: Env, parentPath: string, autoSeg: string, diagParent: string, ctx: Ctx): Built | null {
  const path = `${diagParent}/${autoSeg}`;
  charge(ctx, path);
  if (ctx.depth >= ctx.limits.maxDepth && isRecord(raw) && typeof raw.use === 'string' && ctx.stack.includes(raw.use))
    fail('COMPOSE_RECURSION', path, 'Recursive component exceeds structural depth');
  enter(ctx, path);
  try { return buildNodeBody(raw, env, parentPath, autoSeg, diagParent, ctx); }
  finally { ctx.depth--; }
}

function buildNodeBody(raw: unknown, env: Env, parentPath: string, autoSeg: string, diagParent: string, ctx: Ctx): Built | null {
  const diagPath = `${diagParent}/${autoSeg}`;
  if (!isRecord(raw)) fail('COMPOSE_NODE', diagPath, 'Node must be an object');
  if (raw.when !== undefined && !isTruthy(resolveValue(raw.when, env, `${diagPath}/when`))) return null;
  const opKeys = Object.keys(raw).filter(k => !META_KEYS.has(k));
  if (opKeys.length === 0) fail('COMPOSE_EMPTY_NODE', diagPath, 'Node has no operation', `Use one of: ${COMPOSE_OPS.join(', ')}`);
  if (opKeys.length > 1) fail('COMPOSE_AMBIGUOUS_NODE', diagPath, `Node combines several operations (${opKeys.join(', ')})`, 'A node carries exactly one operation key plus optional id and when.');
  const op = opKeys[0];
  if (!OPS.has(op)) fail('COMPOSE_UNKNOWN_OP', `${diagPath}/${op}`, `Unknown operation "${op}"`, `Available: ${COMPOSE_OPS.join(', ')}`);
  if (op !== 'use' && raw.args !== undefined) fail('COMPOSE_UNKNOWN_FIELD', `${diagPath}/args`, '"args" is only valid on a use node');
  if (++ctx.instances > ctx.limits.maxInstances) fail('COMPOSE_LIMIT', diagPath, `Expansion exceeds ${ctx.limits.maxInstances} nodes`);
  const rawProps = op === 'use' ? { use: raw.use, ...(raw.args !== undefined ? { args: raw.args } : {}) } : raw[op];
  // `id` may be written next to the operation key or inside its properties object.
  let props = rawProps;
  let innerId: unknown;
  if (op !== 'use' && isRecord(rawProps) && rawProps.id !== undefined) {
    innerId = rawProps.id;
    const { id: _drop, ...rest } = rawProps;
    props = rest;
  }
  const idRaw = raw.id !== undefined ? raw.id : innerId;
  const id = idRaw !== undefined ? resolveString(idRaw, env, `${diagPath}/id`) : undefined;
  if (id !== undefined && (!ID_RE.test(id) || id.length > 128)) {
    fail('COMPOSE_ID', `${diagPath}/id`, `Invalid node id "${id}"`, 'IDs start with a letter or underscore and use letters, digits, "_" or "-".');
  }
  const seg = id ?? autoSeg;
  const ownPath = joinPath(parentPath, seg);
  const built = buildOp(op, props, env, diagPath, ownPath, ctx, seg);
  if (!built) return null;
  built.seg = seg;
  if (id !== undefined) built.id = id;
  return built;
}

function buildOp(op: string, props: unknown, env: Env, diagPath: string, ownPath: string, ctx: Ctx, seg: string): Built | null {
  const p = `${diagPath}/${op}`;
  if (op === 'connect') {
    recordConnector(props, env, p, ownPath, ctx);
    return { seg, w: 0, h: 0, shapes: [], children: [] };
  }
  if (op === 'use') return buildUse(props as { use: unknown; args?: unknown }, env, p, ownPath, ctx, seg);
  if (!isRecord(props)) fail('COMPOSE_FIELD', p, `"${op}" expects an object of properties`);
  switch (op) {
    case 'rect': return buildRect(props, env, p, ctx);
    case 'ellipse': return buildEllipse(props, env, p, ctx);
    case 'text': return buildText(props, env, p, ctx, false);
    case 'math': return buildText(props, env, p, ctx, true);
    case 'line': return buildSegment(props, env, p, ctx, false);
    case 'arrow': return buildSegment(props, env, p, ctx, true);
    case 'path': return buildPath(props, env, p, ctx);
    case 'space': {
      unknownKeys(props, new Set(['size', 'at']), p);
      const [w, h] = resolveSize(props.size, env, `${p}/size`);
      return { seg, w, h, shapes: [], children: [] };
    }
    case 'transform': return buildTransform(props, env, p, ownPath, ctx);
    case 'place': return fail('COMPOSE_PLACE_CONTEXT', p, '"place" is only valid as a child of overlay or box', 'Move the place node into an overlay/box children list.');
    case 'map': case 'repeat': {
      return buildContainer('row', { gap: 12, children: props }, env, p, ownPath, ctx, seg, `${diagPath}/${op}`);
    }
    default: return buildContainer(op, props, env, p, ownPath, ctx, seg, `${diagPath}/${op}`);
  }
}

/* ------------------------------------------------------------------ primitives */

function buildRect(props: Record<string, unknown>, env: Env, p: string, ctx: Ctx): Built {
  unknownKeys(props, new Set(['size', 'width', 'height', 'at', 'radius', 'fill', 'stroke', 'strokeWidth', 'dash', 'opacity', 'rotate']), p);
  let size: [number, number];
  if (props.size !== undefined) size = resolveSize(props.size, env, `${p}/size`);
  else if (props.width !== undefined && props.height !== undefined) size = [resolveNumber(props.width, env, `${p}/width`), resolveNumber(props.height, env, `${p}/height`)];
  else return fail('COMPOSE_FIELD', `${p}/size`, 'rect requires size: [w, h]');
  const [w, h] = size;
  if (!(w >= 0) || !(h >= 0)) fail('COMPOSE_FIELD', `${p}/size`, 'rect size must be non-negative');
  const at = resolvePair(props.at, env, `${p}/at`, [0, 0]);
  const radius = resolveNumber(props.radius, env, `${p}/radius`, 0);
  const fill = themeColor(ctx, props.fill, env, `${p}/fill`, 'card');
  const stroke = themeColor(ctx, props.stroke, env, `${p}/stroke`, 'none');
  const sw = resolveNumber(props.strokeWidth, env, `${p}/strokeWidth`, 1.2);
  const dash = resolveBool(props.dash, env, `${p}/dash`, false);
  const opacity = resolveNumber(props.opacity, env, `${p}/opacity`, 1);
  const rot = resolveNumber(props.rotate, env, `${p}/rotate`, 0);
  const shape: Shape = { t: 'rect', x: at[0], y: at[1], w, h, r: Math.max(0, Math.min(radius, w / 2, h / 2)), rot, fill, stroke, sw, dash, opacity };
  const n = normalizeShapes([shape]);
  return { seg: '', w: n.w, h: n.h, shapes: n.shapes, children: [] };
}

function buildEllipse(props: Record<string, unknown>, env: Env, p: string, ctx: Ctx): Built {
  unknownKeys(props, new Set(['size', 'rx', 'ry', 'at', 'fill', 'stroke', 'strokeWidth', 'dash', 'opacity', 'rotate']), p);
  let rx: number, ry: number;
  if (props.size !== undefined) { const [w, h] = resolveSize(props.size, env, `${p}/size`); rx = w / 2; ry = h / 2; }
  else if (props.rx !== undefined && props.ry !== undefined) { rx = resolveNumber(props.rx, env, `${p}/rx`); ry = resolveNumber(props.ry, env, `${p}/ry`); }
  else return fail('COMPOSE_FIELD', `${p}/size`, 'ellipse requires size: [w, h] or rx and ry');
  const at = resolvePair(props.at, env, `${p}/at`, [0, 0]);
  const fill = themeColor(ctx, props.fill, env, `${p}/fill`, 'none');
  const stroke = themeColor(ctx, props.stroke, env, `${p}/stroke`, 'ink');
  const sw = resolveNumber(props.strokeWidth, env, `${p}/strokeWidth`, 1.2);
  const dash = resolveBool(props.dash, env, `${p}/dash`, false);
  const opacity = resolveNumber(props.opacity, env, `${p}/opacity`, 1);
  const rot = resolveNumber(props.rotate, env, `${p}/rotate`, 0);
  const shape: Shape = { t: 'ellipse', cx: at[0] + rx, cy: at[1] + ry, rx, ry, rot, fill, stroke, sw, dash, opacity };
  const n = normalizeShapes([shape]);
  return { seg: '', w: n.w, h: n.h, shapes: n.shapes, children: [] };
}

function buildText(props: Record<string, unknown>, env: Env, p: string, ctx: Ctx, math: boolean): Built {
  unknownKeys(props, new Set(['value', 'size', 'color', 'weight', 'italic', 'font', 'align', 'width', 'at', 'opacity', 'rotate', 'lineHeight']), p);
  if (props.value === undefined) fail('COMPOSE_FIELD', `${p}/value`, 'text requires a value');
  const rawValue = resolveValue(props.value, env, `${p}/value`);
  const value = typeof rawValue === 'string' ? rawValue : typeof rawValue === 'number' || typeof rawValue === 'boolean' ? String(rawValue) : fail('COMPOSE_FIELD', `${p}/value`, `text value must resolve to a string, received ${typeof rawValue}`);
  const size = resolveNumber(props.size, env, `${p}/size`, 15);
  if (size < 4 || size > 96) fail('COMPOSE_FIELD', `${p}/size`, 'font size must be between 4 and 96');
  const color = themeColor(ctx, props.color, env, `${p}/color`, 'ink');
  const weight = resolveNumber(props.weight, env, `${p}/weight`, 400);
  const italic = resolveBool(props.italic, env, `${p}/italic`, math);
  const font = resolveFont(props.font, env, `${p}/font`, math ? 'serif' : 'sans');
  const alignRaw = resolveString(props.align, env, `${p}/align`, 'left');
  if (alignRaw !== 'left' && alignRaw !== 'center' && alignRaw !== 'right') fail('COMPOSE_FIELD', `${p}/align`, 'align must be "left", "center" or "right"');
  const width = props.width !== undefined ? resolveNumber(props.width, env, `${p}/width`) : undefined;
  const opacity = resolveNumber(props.opacity, env, `${p}/opacity`, 1);
  const rot = resolveNumber(props.rotate, env, `${p}/rotate`, 0);
  const block = measureTextBlock(value, size, width);
  const anchor = alignRaw === 'left' ? 'start' : alignRaw === 'center' ? 'middle' : 'end';
  const x = alignRaw === 'left' ? 0 : alignRaw === 'center' ? block.width / 2 : block.width;
  const shape: Shape = { t: 'text', x, y: block.baseline, lines: block.lines, size, color, anchor, weight, italic, font, rot, opacity };
  const n = normalizeShapes([shape]);
  return { seg: '', w: n.w, h: n.h, shapes: n.shapes, children: [] };
}

function buildSegment(props: Record<string, unknown>, env: Env, p: string, ctx: Ctx, arrowDefault: boolean): Built {
  unknownKeys(props, new Set(['at', 'from', 'to', 'stroke', 'color', 'strokeWidth', 'width', 'arrow', 'dash', 'opacity', 'rotate']), p);
  if (props.from === undefined || props.to === undefined) fail('COMPOSE_FIELD', p, 'line/arrow requires from and to: [x, y]');
  const from = resolvePair(props.from, env, `${p}/from`, [0, 0]);
  const to = resolvePair(props.to, env, `${p}/to`, [0, 0]);
  const stroke = themeColor(ctx, props.stroke ?? props.color, env, `${p}/stroke`, 'ink');
  const sw = resolveNumber(props.strokeWidth ?? props.width, env, `${p}/strokeWidth`, arrowDefault ? 2 : 1.5);
  const arrow = resolveBool(props.arrow, env, `${p}/arrow`, arrowDefault);
  const dash = resolveBool(props.dash, env, `${p}/dash`, false);
  const opacity = resolveNumber(props.opacity, env, `${p}/opacity`, 1);
  const shape: Shape = { t: 'line', x1: from[0], y1: from[1], x2: to[0], y2: to[1], stroke, sw, dash, opacity, arrow };
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  const dx = (to[0] - from[0]) / len, dy = (to[1] - from[1]) / len;
  const ports: Ports = {
    start: [from[0], from[1], -dx, -dy], end: [to[0], to[1], dx, dy],
    tail: [from[0], from[1], -dx, -dy], head: [to[0], to[1], dx, dy],
  };
  const n = normalizeShapes([shape], ports);
  return { seg: '', w: n.w, h: n.h, shapes: n.shapes, children: [], ports: n.ports };
}

function buildPath(props: Record<string, unknown>, env: Env, p: string, ctx: Ctx): Built {
  unknownKeys(props, new Set(['at', 'points', 'smooth', 'closed', 'fill', 'stroke', 'color', 'strokeWidth', 'width', 'dash', 'opacity', 'arrow', 'corner']), p);
  const rawPts = resolveValue(props.points, env, `${p}/points`);
  if (!Array.isArray(rawPts) || rawPts.length < 2) fail('COMPOSE_FIELD', `${p}/points`, 'path requires at least two [x, y] points');
  const pts: number[][] = rawPts.map((pt, i) => {
    if (!Array.isArray(pt) || pt.length !== 2 || !pt.every(n => typeof n === 'number' && Number.isFinite(n))) {
      fail('COMPOSE_FIELD', `${p}/points/${i}`, 'Each path point must be [x, y]');
    }
    return [pt[0] as number, pt[1] as number];
  });
  const smooth = resolveBool(props.smooth, env, `${p}/smooth`, false);
  const closed = resolveBool(props.closed, env, `${p}/closed`, false);
  const fill = themeColor(ctx, props.fill, env, `${p}/fill`, 'none');
  const stroke = themeColor(ctx, props.stroke ?? props.color, env, `${p}/stroke`, 'ink');
  const sw = resolveNumber(props.strokeWidth ?? props.width, env, `${p}/strokeWidth`, 1.5);
  const dash = resolveBool(props.dash, env, `${p}/dash`, false);
  const opacity = resolveNumber(props.opacity, env, `${p}/opacity`, 1);
  const arrow = resolveBool(props.arrow, env, `${p}/arrow`, false);
  const corner = resolveNumber(props.corner, env, `${p}/corner`, 0);
  const shape: Shape = { t: 'path', pts, closed, smooth, corner, fill, stroke, sw, dash, opacity, arrow };
  const a = pts[0], b = pts[1], y = pts[pts.length - 1], z = pts[pts.length - 2];
  const dl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const el = Math.hypot(y[0] - z[0], y[1] - z[1]) || 1;
  const ports: Ports = {
    start: [a[0], a[1], -(b[0] - a[0]) / dl, -(b[1] - a[1]) / dl],
    end: [y[0], y[1], (y[0] - z[0]) / el, (y[1] - z[1]) / el],
  };
  const n = normalizeShapes([shape], ports);
  return { seg: '', w: n.w, h: n.h, shapes: n.shapes, children: [], ports: n.ports };
}

/* ------------------------------------------------------------------ transform */

function bakeShapes(built: Built, dx: number, dy: number, out: Shape[]): void {
  for (const s of built.shapes) out.push(translateShape(s, dx, dy));
  for (const c of built.children) bakeShapes(c.built, dx + c.x, dy + c.y, out);
}

function buildTransform(props: Record<string, unknown>, env: Env, p: string, ownPath: string, ctx: Ctx): Built {
  unknownKeys(props, new Set(['at', 'translate', 'scale', 'rotate', 'origin', 'child']), p);
  if (props.child === undefined) fail('COMPOSE_FIELD', `${p}/child`, 'transform requires a child node');
  const child = buildNode(props.child, env, ownPath, 'child', p, ctx);
  if (!child) return { seg: '', w: 0, h: 0, shapes: [], children: [] };
  const translate = resolvePair(props.translate, env, `${p}/translate`, [0, 0]);
  const scaleRaw = props.scale === undefined ? [1, 1] : resolvePair(props.scale, env, `${p}/scale`, [1, 1]);
  const origin = resolvePair(props.origin, env, `${p}/origin`, [0, 0]);
  const rotate = resolveNumber(props.rotate, env, `${p}/rotate`, 0);
  const sx = scaleRaw[0], sy = scaleRaw[1];
  const uniform = Math.abs(sx) === Math.abs(sy) ? Math.abs(sx) : 1;
  let shapes: Shape[] = [];
  bakeShapes(child, 0, 0, shapes);
  shapes = shapes.map(s => scaleShape(s, sx, sy, origin[0], origin[1], uniform));
  if (rotate) shapes = shapes.map(s => rotateShape(s, rotate, origin[0], origin[1]));
  shapes = shapes.map(s => translateShape(s, translate[0], translate[1]));
  let ports: Ports | undefined;
  if (child.ports) {
    ports = {};
    const rad = (rotate * Math.PI) / 180;
    for (const [k, pt] of Object.entries(child.ports)) {
      let px = origin[0] + (pt[0] - origin[0]) * sx;
      let py = origin[1] + (pt[1] - origin[1]) * sy;
      const [nx, ny] = [pt[2] ?? 0, pt[3] ?? 0];
      let rnx = nx * sx, rny = ny * sy;
      if (rotate) {
        const rx = px - origin[0], ry = py - origin[1];
        px = origin[0] + rx * Math.cos(rad) - ry * Math.sin(rad);
        py = origin[1] + rx * Math.sin(rad) + ry * Math.cos(rad);
        const tnx = rnx * Math.cos(rad) - rny * Math.sin(rad);
        const tny = rnx * Math.sin(rad) + rny * Math.cos(rad);
        rnx = tnx; rny = tny;
      }
      ports[k] = [px + translate[0], py + translate[1], rnx, rny];
    }
  }
  const n = normalizeAnchored(shapes, ports, { w: child.w, h: child.h });
  return { seg: '', w: n.w, h: n.h, shapes: n.shapes, children: [], ports: n.ports };
}

/* ------------------------------------------------------------------ components */

function buildUse(props: { use: unknown; args?: unknown }, env: Env, p: string, ownPath: string, ctx: Ctx, seg: string): Built {
  if (props.use === undefined) fail('COMPOSE_FIELD', `${p}/use`, 'use requires a component name');
  const name = resolveString(props.use, env, `${p}/use`);
  const def = ctx.defs[name];
  if (!def) fail('COMPOSE_UNKNOWN_COMPONENT', `${p}/use`, `Unknown component "${name}"`, `Defined components: ${Object.keys(ctx.defs).sort().join(', ')}`);
  if (ctx.stack.length >= ctx.limits.maxDepth) {
    fail('COMPOSE_RECURSION', p, `Component expansion exceeded depth ${ctx.limits.maxDepth} (${[...ctx.stack, name].join(' → ')})`);
  }
  if (ctx.stack.filter(s => s === name).length >= 8) {
    fail('COMPOSE_RECURSION', p, `Component "${name}" appears recursively (${[...ctx.stack, name].join(' → ')})`, 'Recursive components must terminate; check the base case of the recursion.');
  }
  const args: Record<string, unknown> = {};
  if (props.args !== undefined) {
    const resolved = resolveValue(props.args, env, `${p}/args`);
    if (!isRecord(resolved)) fail('COMPOSE_ARGS', `${p}/args`, 'args must resolve to an object of parameter values');
    Object.assign(args, resolved);
  }
  if (name === 'matrix' && Object.hasOwn(ctx.overrides, ownPath)) {
    const override = ctx.overrides[ownPath];
    if (isRecord(override)) Object.assign(args, override);
  }
  const paramNames = new Set(def.params.map(q => q.name));
  for (const key of Object.keys(args)) {
    if (!paramNames.has(key)) fail('COMPOSE_UNKNOWN_ARG', `${p}/args/${key}`, `Component "${name}" has no parameter "${key}"`, `Parameters: ${def.params.map(q => q.name).join(', ')}`);
  }
  const vars: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) if (v !== undefined) vars[k] = v;
  for (const param of def.params) {
    if (Object.prototype.hasOwnProperty.call(vars, param.name)) continue;
    if (Object.prototype.hasOwnProperty.call(def.defaults, param.name)) {
      vars[param.name] = resolveValue(def.defaults[param.name], childEnv(env, vars), `${p}/args/${param.name}`);
    } else if (param.default !== undefined) {
      vars[param.name] = resolveValue(param.default, childEnv(env, vars), `${p}/args/${param.name}`);
    } else {
      fail('COMPOSE_MISSING_ARG', `${p}/args/${param.name}`, `Component "${name}" requires parameter "${param.name}"`);
    }
  }
  for (const [k, expr] of Object.entries(def.lets)) {
    vars[k] = resolveValue(expr, childEnv(env, vars), `${p}/let/${k}`);
  }
  ctx.stack.push(name);
  let inner: Built | null;
  try {
    inner = buildNode(def.body, childEnv(env, vars), ownPath, 'body', p, ctx);
  } finally {
    ctx.stack.pop();
  }
  if (!inner) fail('COMPOSE_COMPONENT_EMPTY', p, `Component "${name}" body evaluated to nothing`);
  inner.seg = seg;
  inner.component = name;
  return inner;
}

/* ------------------------------------------------------------------ containers */

interface ContainerDefaults { direction: string; gap: number; align: 'start' | 'center' | 'end'; padding: number; frame: boolean }

const CONTAINER_DEFAULTS: Record<string, ContainerDefaults> = {
  row: { direction: 'row', gap: 16, align: 'center', padding: 0, frame: false },
  column: { direction: 'column', gap: 16, align: 'center', padding: 0, frame: false },
  grid: { direction: 'grid', gap: 12, align: 'center', padding: 0, frame: false },
  stack: { direction: 'stack', gap: 0, align: 'start', padding: 0, frame: false },
  overlay: { direction: 'overlay', gap: 0, align: 'start', padding: 0, frame: false },
  box: { direction: 'box', gap: 0, align: 'start', padding: 0, frame: false },
  group: { direction: 'column', gap: 14, align: 'center', padding: 16, frame: true },
  merge: { direction: 'row', gap: 0, align: 'center', padding: 0, frame: true },
  arrange: { direction: 'row', gap: 16, align: 'center', padding: 0, frame: false },
};

const DIRECTIONS = new Set(['row', 'column', 'grid', 'stack', 'overlay', 'box']);

function oppositePort(port: string | undefined): string {
  switch (port) {
    case 'right': return 'left';
    case 'left': return 'right';
    case 'top': return 'bottom';
    case 'bottom': return 'top';
    default: return 'center';
  }
}

function buildContainer(
  op: string, props: Record<string, unknown>, env: Env, diagPath: string, ownPath: string, ctx: Ctx, seg: string, p: string,
): Built {
  const defaults = CONTAINER_DEFAULTS[op];
  if (!defaults) return fail('COMPOSE_UNKNOWN_OP', p, `Unknown container "${op}"`);
  unknownKeys(props, CONTAINER_KEYS, p);

  let dir: string = defaults.direction;
  if (props.direction !== undefined) {
    if (op !== 'arrange' && op !== 'group' && op !== 'merge' && op !== 'row' && op !== 'column' && op !== 'grid' && op !== 'stack') {
      fail('COMPOSE_FIELD', `${p}/direction`, `"${op}" does not accept direction`);
    }
    dir = resolveString(props.direction, env, `${p}/direction`, defaults.direction);
  }
  if (!DIRECTIONS.has(dir)) fail('COMPOSE_FIELD', `${p}/direction`, 'direction must be row, column, grid, stack, overlay or box');

  const gap = resolveGap(props.gap, env, `${p}/gap`, defaults.gap);
  const align = resolveAlign(props.align, env, `${p}/align`, defaults.align);
  const justify = resolveJustify(props.justify, env, `${p}/justify`);
  const [pl, pt, pr, pb] = resolvePadding(props.padding, env, `${p}/padding`, defaults.padding);
  const size = props.size !== undefined ? resolveSize(props.size, env, `${p}/size`) : undefined;
  const offset = resolvePair(props.offset, env, `${p}/offset`, [12, -10]);
  const frame = resolveFrame(op, props, env, p, ctx);

  const title = props.title !== undefined ? resolveString(props.title, env, `${p}/title`) : undefined;
  const titleSize = resolveNumber(props.titleSize, env, `${p}/titleSize`, 15);
  const titleColor = themeColor(ctx, props.titleColor, env, `${p}/titleColor`, 'ink');
  const titleWeight = resolveNumber(props.titleWeight, env, `${p}/titleWeight`, 600);
  const titleAlign = resolveString(props.titleAlign, env, `${p}/titleAlign`, op === 'group' ? 'center' : 'left');
  if (titleAlign !== 'left' && titleAlign !== 'center' && titleAlign !== 'right') fail('COMPOSE_FIELD', `${p}/titleAlign`, 'titleAlign must be "left", "center" or "right"');
  const titleGap = resolveNumber(props.titleGap, env, `${p}/titleGap`, 10);

  const label = props.label !== undefined ? resolveString(props.label, env, `${p}/label`) : undefined;
  const labelSide = resolveString(props.labelSide, env, `${p}/labelSide`, 'inside');
  if (!['inside', 'top', 'bottom', 'left', 'right'].includes(labelSide)) fail('COMPOSE_FIELD', `${p}/labelSide`, 'labelSide must be "inside", "top", "bottom", "left" or "right"');
  const labelSize = resolveNumber(props.labelSize, env, `${p}/labelSize`, 13);
  const labelColor = themeColor(ctx, props.labelColor, env, `${p}/labelColor`, 'ink');
  const labelGap = resolveNumber(props.labelGap, env, `${p}/labelGap`, 6);
  const labelWeight = resolveNumber(props.labelWeight, env, `${p}/labelWeight`, 500);

  const entries = expandItems(props.children ?? props.child, env, diagPath, ctx, ownPath);
  const cells: Array<{ seg: string; built: Built; x: number; y: number }> = [];
  let contentW = 0;
  let contentH = 0;

  if (dir === 'overlay' || dir === 'box') {
    if (dir === 'box' && !size) fail('COMPOSE_FIELD', `${p}/size`, 'box requires size: [w, h]');
    const local = new Map<string, AnchorTarget>();
    const register = (built: Built, x: number, y: number, path: string): void => {
      if (!built.id) return;
      if (local.has(built.id)) fail('COMPOSE_DUPLICATE_ID', `${path}/id`, `Duplicate id "${built.id}" in the same container`);
      local.set(built.id, { path, id: built.id, x, y, w: built.w, h: built.h, ...(built.ports ? { ports: built.ports } : {}) });
    };
    for (const entry of entries) {
      if (entry.kind === 'node') {
        const b = entry.built;
        let x = 0, y = 0;
        if (dir === 'box') {
          if (entry.at === 'center' || entry.at === undefined) { x = size![0] / 2 - b.w / 2; y = size![1] / 2 - b.h / 2; }
          else { x = entry.at[0]; y = entry.at[1]; }
        } else if (Array.isArray(entry.at)) { x = entry.at[0]; y = entry.at[1]; }
        else if (entry.at === 'center' || (size && align === 'center')) { x = (size ? size[0] : 0) / 2 - b.w / 2; y = (size ? size[1] : 0) / 2 - b.h / 2; }
        else if (size && align === 'end') { x = size[0] - b.w; y = size[1] - b.h; }
        cells.push({ seg: entry.seg, built: b, x, y });
        register(b, x, y, joinPath(ownPath, entry.seg));
        continue;
      }
      const spec = entry.spec;
      const sp = entry.path;
      const placeEnv = entry.env;
      if (!isRecord(spec)) fail('COMPOSE_FIELD', sp, 'place must be an object');
      unknownKeys(spec, new Set(['ref', 'to', 'gap', 'offset', 'child']), sp);
      const refStr = resolveString(spec.ref, placeEnv, `${sp}/ref`);
      const parsed = parseRef(refStr, sp);
      const target = local.get(parsed.id);
      if (!target) {
        fail('COMPOSE_ANCHOR_UNRESOLVED', `${sp}/ref`, `Anchor "${refStr}" does not match an earlier sibling in this ${dir}`, 'place may reference ids of siblings placed before it in the same overlay or box.');
      }
      const rp = portPoint(target, parsed.port, parsed.frac, sp);
      const gapP = resolveNumber(spec.gap, placeEnv, `${sp}/gap`, 0);
      const off = resolvePair(spec.offset, placeEnv, `${sp}/offset`, [0, 0]);
      if (spec.child === undefined) fail('COMPOSE_FIELD', `${sp}/child`, 'place requires a child node');
      const child = buildNode(spec.child, placeEnv, ownPath, entry.autoSeg, sp, ctx);
      if (!child) continue;
      const to = spec.to !== undefined ? resolveString(spec.to, placeEnv, `${sp}/to`) : oppositePort(parsed.port);
      const cp = portPoint({ path: '', x: 0, y: 0, w: child.w, h: child.h, ...(child.ports ? { ports: child.ports } : {}) }, to, undefined, `${sp}/to`);
      const x = rp.x + rp.nx * gapP + off[0] - cp.x;
      const y = rp.y + rp.ny * gapP + off[1] - cp.y;
      cells.push({ seg: child.seg, built: child, x, y });
      register(child, x, y, joinPath(ownPath, child.seg));
    }
    if (dir === 'box') {
      contentW = size![0]; contentH = size![1];
    } else if (size) {
      contentW = size[0]; contentH = size[1];
    } else if (cells.length) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const c of cells) {
        minX = Math.min(minX, c.x); minY = Math.min(minY, c.y);
        maxX = Math.max(maxX, c.x + c.built.w); maxY = Math.max(maxY, c.y + c.built.h);
      }
      contentW = maxX - minX; contentH = maxY - minY;
      if (align === 'center' || align === 'end') {
        for (const c of cells) {
          c.x = minX + (align === 'center' ? (contentW - c.built.w) / 2 : contentW - c.built.w);
          c.y = minY + (align === 'center' ? (contentH - c.built.h) / 2 : contentH - c.built.h);
        }
      } else {
        for (const c of cells) { c.x -= minX; c.y -= minY; }
      }
    }
  } else {
    if (entries.some(e => e.kind === 'place')) {
      const bad = entries.find(e => e.kind === 'place')!;
      fail('COMPOSE_PLACE_CONTEXT', bad.kind === 'place' ? bad.path : p, '"place" is only valid inside overlay or box children', `"${op}" lays out children automatically.`);
    }
    const nodes = entries as Array<{ kind: 'node'; seg: string; built: Built }>;
    const n = nodes.length;
    const placeAt = (i: number, x: number, y: number) => { cells.push({ seg: nodes[i].seg, built: nodes[i].built, x, y }); };

    if (dir === 'row' || dir === 'column' || dir === 'merge') {
      const horizontal = dir === 'row';
      const g = horizontal ? gap[0] : gap[1];
      const main = nodes.map(nd => horizontal ? nd.built.w : nd.built.h);
      const cross = nodes.map(nd => horizontal ? nd.built.h : nd.built.w);
      const totalMain = main.reduce((a, b) => a + b, 0) + g * Math.max(0, n - 1);
      const maxCross = n ? Math.max(...cross) : 0;
      const W = size ? size[0] : horizontal ? totalMain : maxCross;
      const H = size ? size[1] : horizontal ? maxCross : totalMain;
      const mainSpace = horizontal ? W : H;
      const crossSpace = horizontal ? H : W;
      let cursor = justify === 'center' ? (mainSpace - totalMain) / 2 : justify === 'end' ? mainSpace - totalMain : 0;
      const spacing = justify === 'between' && n > 1 ? (mainSpace - main.reduce((a, b) => a + b, 0)) / (n - 1) : g;
      for (let i = 0; i < n; i++) {
        const crossPos = align === 'center' ? (crossSpace - cross[i]) / 2 : align === 'end' ? crossSpace - cross[i] : 0;
        if (horizontal) placeAt(i, cursor, crossPos); else placeAt(i, crossPos, cursor);
        cursor += main[i] + spacing;
      }
      contentW = W; contentH = H;
    } else if (dir === 'grid') {
      if (n === 0) { contentW = 0; contentH = 0; }
      else {
        let cols: number;
        if (props.cols !== undefined) cols = Math.floor(resolveNumber(props.cols, env, `${p}/cols`));
        else if (props.rows !== undefined) cols = Math.ceil(n / Math.max(1, Math.floor(resolveNumber(props.rows, env, `${p}/rows`))));
        else cols = n;
        if (!(cols >= 1)) fail('COMPOSE_FIELD', `${p}/cols`, 'grid cols must be >= 1');
        const rows = Math.ceil(n / cols);
        const colW = new Array<number>(cols).fill(0);
        const rowH = new Array<number>(rows).fill(0);
        for (let i = 0; i < n; i++) {
          const c = i % cols, r = Math.floor(i / cols);
          colW[c] = Math.max(colW[c], nodes[i].built.w);
          rowH[r] = Math.max(rowH[r], nodes[i].built.h);
        }
        const totalW = colW.reduce((a, b) => a + b, 0) + gap[0] * (cols - 1);
        const totalH = rowH.reduce((a, b) => a + b, 0) + gap[1] * (rows - 1);
        const W = size ? size[0] : totalW;
        const H = size ? size[1] : totalH;
        const startX = justify === 'center' ? (W - totalW) / 2 : justify === 'end' ? W - totalW : 0;
        const startY = align === 'center' ? (H - totalH) / 2 : align === 'end' ? H - totalH : 0;
        const colGap = justify === 'between' && cols > 1 ? (W - colW.reduce((a, b) => a + b, 0)) / (cols - 1) : gap[0];
        for (let i = 0; i < n; i++) {
          const c = i % cols, r = Math.floor(i / cols);
          let cx = startX;
          for (let k = 0; k < c; k++) cx += colW[k] + colGap;
          let cy = startY;
          for (let k = 0; k < r; k++) cy += rowH[k] + gap[1];
          const cellAlign = align === 'start' ? 0 : align === 'end' ? 1 : 0.5;
          placeAt(i, cx + (colW[c] - nodes[i].built.w) * cellAlign, cy + (rowH[r] - nodes[i].built.h) * cellAlign);
        }
        contentW = W; contentH = H;
      }
    } else if (dir === 'stack') {
      for (let i = 0; i < n; i++) placeAt(i, i * offset[0], i * offset[1]);
      if (n) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const c of cells) {
          minX = Math.min(minX, c.x); minY = Math.min(minY, c.y);
          maxX = Math.max(maxX, c.x + c.built.w); maxY = Math.max(maxY, c.y + c.built.h);
        }
        for (const c of cells) { c.x -= minX; c.y -= minY; }
        contentW = maxX - minX; contentH = maxY - minY;
      }
    }
  }

  // ---- padding, title, label, frame ----
  for (const c of cells) { c.x += pl; c.y += pt; }
  let totalW = contentW + pl + pr;
  let totalH = contentH + pt + pb;
  const ownShapes: Shape[] = [];

  if (title) {
    const blockH = titleSize * TEXT_LINE_HEIGHT;
    for (const c of cells) c.y += blockH + titleGap;
    totalH += blockH + titleGap;
    const tx = titleAlign === 'left' ? pl : titleAlign === 'center' ? totalW / 2 : totalW - pr;
    ownShapes.push({
      t: 'text', x: tx, y: pt + titleSize * 0.95, lines: [title], size: titleSize, color: titleColor,
      anchor: titleAlign === 'left' ? 'start' : titleAlign === 'center' ? 'middle' : 'end',
      weight: titleWeight, italic: false, font: 'sans', rot: 0, opacity: 1,
    });
  }

  // Outside labels (top/bottom/left/right) sit outside the frame; inside labels are framed.
  const frameBox = { x: 0, y: 0, w: totalW, h: totalH };
  if (label) {
    const blockH = labelSize * TEXT_LINE_HEIGHT;
    const blockW = measureLineWidth(label, labelSize);
    if (labelSide === 'top') {
      for (const c of cells) c.y += blockH + labelGap;
      totalH += blockH + labelGap;
      frameBox.y += blockH + labelGap;
      ownShapes.push({ t: 'text', x: totalW / 2, y: labelSize * 0.95, lines: [label], size: labelSize, color: labelColor, anchor: 'middle', weight: labelWeight, italic: false, font: 'sans', rot: 0, opacity: 1 });
    } else if (labelSide === 'bottom') {
      const y = totalH + labelGap + labelSize * 0.95;
      totalH += blockH + labelGap;
      ownShapes.push({ t: 'text', x: totalW / 2, y, lines: [label], size: labelSize, color: labelColor, anchor: 'middle', weight: labelWeight, italic: false, font: 'sans', rot: 0, opacity: 1 });
    } else if (labelSide === 'left') {
      for (const c of cells) c.x += blockW + labelGap;
      totalW += blockW + labelGap;
      frameBox.x += blockW + labelGap;
      ownShapes.push({ t: 'text', x: 0, y: totalH / 2 + labelSize * 0.35, lines: [label], size: labelSize, color: labelColor, anchor: 'start', weight: labelWeight, italic: false, font: 'sans', rot: 0, opacity: 1 });
    } else if (labelSide === 'right') {
      const x = totalW + labelGap;
      totalW += blockW + labelGap;
      ownShapes.push({ t: 'text', x, y: totalH / 2 + labelSize * 0.35, lines: [label], size: labelSize, color: labelColor, anchor: 'start', weight: labelWeight, italic: false, font: 'sans', rot: 0, opacity: 1 });
    } else {
      ownShapes.push({ t: 'text', x: totalW / 2, y: totalH / 2 + labelSize * 0.35, lines: [label], size: labelSize, color: labelColor, anchor: 'middle', weight: labelWeight, italic: false, font: 'sans', rot: 0, opacity: 1 });
    }
  }

  const shapes: Shape[] = [];
  if (frame) {
    const fw = frameBox.w, fh = frameBox.h;
    shapes.push({
      t: 'rect', x: frameBox.x, y: frameBox.y, w: fw, h: fh, r: Math.max(0, Math.min(frame.radius, fw / 2, fh / 2)), rot: 0,
      fill: frame.fill, stroke: frame.stroke, sw: frame.strokeWidth, dash: frame.dash, opacity: frame.opacity,
    });
  }
  shapes.push(...ownShapes);
  return {
    seg,
    w: totalW,
    h: totalH,
    shapes,
    children: cells.map(c => ({ seg: c.seg, x: c.x, y: c.y, built: c.built })),
  };
}

/* ------------------------------------------------------------------ flatten + anchors */

interface AnchorIndex { byPath: Map<string, AnchorTarget>; byName: Map<string, AnchorTarget[]>; matrices: Set<string> }

function flatten(built: Built, ox: number, oy: number, path: string, shapes: Shape[], index: AnchorIndex): void {
  if (path.length > 2048) fail('COMPOSE_LIMIT', path.slice(0, 128), 'Semantic path exceeds 2048 characters');
  if (index.byPath.has(path)) fail('COMPOSE_ID', path, 'Duplicate semantic path');
  const target: AnchorTarget = { path, x: ox, y: oy, w: built.w, h: built.h, ...(built.id ? { id: built.id } : {}), ...(built.ports ? { ports: built.ports } : {}) };
  index.byPath.set(path, target);
  if (built.component === 'matrix') index.matrices.add(path);
  if (built.id) {
    const list = index.byName.get(built.id) ?? [];
    list.push(target);
    index.byName.set(built.id, list);
  }
  for (const s of built.shapes) shapes.push(translateShape(s, ox, oy));
  for (const c of built.children) flatten(c.built, ox + c.x, oy + c.y, `${path}/${c.seg}`, shapes, index);
}

function resolveAnchor(ref: string, scope: string, path: string, index: AnchorIndex): AnchorTarget {
  const parsed = parseRef(ref, path);
  const idPart = parsed.id;
  if (!idPart) fail('COMPOSE_ANCHOR', path, `Empty anchor reference "${ref}"`);
  // 1. Lexical scope chain: nearest enclosing container that owns the id.
  let scopeCur = scope;
  for (;;) {
    const hit = index.byPath.get(scopeCur ? `${scopeCur}/${idPart}` : idPart);
    if (hit) return hit;
    if (!scopeCur) break;
    const cut = scopeCur.lastIndexOf('/');
    scopeCur = cut < 0 ? '' : scopeCur.slice(0, cut);
  }
  // 2. Explicit path suffix.
  if (idPart.includes('/')) {
    const matches = [...index.byPath.values()].filter(t => t.path === idPart || t.path.endsWith('/' + idPart));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return matches.sort((a, b) => a.path.length - b.path.length)[0];
  }
  // 3. Globally unique explicit id (unique-id lookup).
  const named = index.byName.get(idPart);
  if (named && named.length === 1) return named[0];
  if (named && named.length > 1) {
    const depth = (s: string): number => s.split('/').length;
    const inScope = named.filter(t => t.path.startsWith(scope + '/') || scope.startsWith(t.path + '/'));
    const pool = inScope.length ? inScope : named;
    const best = pool.slice().sort((a, b) => depth(b.path) - depth(a.path));
    if (best.length === 1 || best[0].path.length !== best[1].path.length || best[0].path !== best[1].path) {
      if (pool.length === 1 || depth(best[0].path) > depth(best[1].path)) return best[0];
    }
    return fail('COMPOSE_ANCHOR_AMBIGUOUS', path, `Anchor id "${idPart}" is defined more than once (${pool.map(t => t.path).join(', ')})`, 'Reference a unique id or a full path such as "row0/J1.bottom".');
  }
  const available = [...index.byPath.values()].filter(t => t.id).map(t => t.id);
  const hint = available.length ? `Known ids: ${[...new Set(available)].slice(0, 24).join(', ')}` : 'No node in this composition declares an id.';
  return fail('COMPOSE_ANCHOR_UNRESOLVED', path, `Anchor "${ref}" does not resolve to a node`, hint);
}

/* ------------------------------------------------------------------ public API */

export interface CompositionStats {
  work: number;
  instances: number;
  shapes: number;
  elements: number;
  connectors: number;
  compileMs: number;
}

export interface CompositionResult {
  scene: VectorScene;
  semanticIds: Record<string, string>;
  stats: CompositionStats;
  caption?: string;
  note?: string;
  label?: string;
}

const ROOT_KEYS = new Set(['define', 'root', 'body', 'vars', 'theme', 'heading', 'margin', 'background', 'caption', 'note', 'label', 'description', 'overrides']);

const SCENE_NUMBER_FIELDS = ['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'width', 'height', 'rx', 'ry'] as const;

/** Compile a declarative `composition` document into a validated VectorScene. Pure and deterministic. */
export function compileComposition(raw: unknown, options: { limits?: ComposeLimits } = {}): CompositionResult {
  const started = Date.now();
  if (!isRecord(raw)) fail('COMPOSE_ROOT', 'composition', 'composition must be an object');
  unknownKeys(raw, ROOT_KEYS, 'composition');
  const root = raw.root ?? raw.body;
  if (root === undefined) fail('COMPOSE_ROOT', 'composition/root', 'composition requires a root node');
  const themeRaw = raw.theme ?? 'paper';
  if (!isComposeTheme(themeRaw)) fail('COMPOSE_FIELD', 'composition/theme', `Unknown theme "${String(themeRaw)}"`, 'Themes: paper, mist, dark');
  const theme = themeRaw;
  const overrides: Record<string, unknown> = {};
  if (raw.overrides !== undefined) {
    if (!isRecord(raw.overrides) || Object.keys(raw.overrides).length > 3000) fail('COMPOSE_FIELD', 'composition/overrides', 'Invalid matrix overrides');
    for (const [path, value] of Object.entries(raw.overrides)) {
      if (path.length > 2048 || !isRecord(value) || Object.keys(value).some(k => !['rows', 'cols', 'scale'].includes(k)))
        fail('COMPOSE_FIELD', 'composition/overrides', 'Invalid matrix override');
      for (const key of ['rows', 'cols']) if (value[key] !== undefined &&
        (typeof value[key] !== 'number' || !Number.isInteger(value[key]) || value[key] < 1 || value[key] > 16))
        fail('COMPOSE_FIELD', `composition/overrides/${path}/${key}`, 'Expected integer from 1 to 16');
      if (value.scale !== undefined && !SCALE_NAMES.includes(value.scale as typeof SCALE_NAMES[number]))
        fail('COMPOSE_FIELD', `composition/overrides/${path}/scale`, 'Unknown matrix scale');
      overrides[path] = value;
    }
  }
  const limits: Limits = { ...DEFAULT_LIMITS, ...(options.limits ?? {}) };
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value < 1 || value > DEFAULT_LIMITS[key as keyof Limits])
      fail('COMPOSE_LIMIT', `limits/${key}`, 'Limits must be positive integers within the default ceiling');
  }

  // ---- component definitions (stdlib first, user definitions override) ----
  const defs: Record<string, CompDef> = {};
  for (const [name, def] of Object.entries(STDLIB)) defs[name] = parseDef(name, def as unknown as Record<string, unknown>, `composition/stdlib/${name}`, true);
  if (raw.define !== undefined) {
    if (!isRecord(raw.define)) fail('COMPOSE_DEF', 'composition/define', 'define must be an object mapping component names to definitions');
    const names = Object.keys(raw.define);
    if (names.length > limits.maxDefs) fail('COMPOSE_LIMIT', 'composition/define', `define declares ${names.length} components (limit ${limits.maxDefs})`);
    for (const name of names) defs[name] = parseDef(name, raw.define[name], `composition/define/${name}`);
  }

  // ---- variables ----
  const vars: Record<string, unknown> = {};
  if (raw.vars !== undefined) {
    if (!isRecord(raw.vars)) fail('COMPOSE_FIELD', 'composition/vars', 'vars must be an object of name: value');
    for (const [k, v] of Object.entries(raw.vars)) {
      if (!VAR_RE.test(k)) fail('COMPOSE_FIELD', `composition/vars/${k}`, `Invalid variable name "${k}"`);
      vars[k] = resolveValue(v, childEnv({ vars }, vars), `composition/vars/${k}`);
    }
  }
  const rootEnv: Env = { vars };

  const ctx: Ctx = { theme, defs, limits, connectors: [], instances: 0, work: 0, depth: 0, stack: [], overrides };
  const built = buildNode(root, rootEnv, '', 'root', 'composition', ctx);
  if (!built) fail('COMPOSE_ROOT', 'composition/root', 'root evaluated to nothing');

  const index: AnchorIndex = { byPath: new Map(), byName: new Map(), matrices: new Set() };
  const nodeShapes: Shape[] = [];
  flatten(built, 0, 0, built.seg, nodeShapes, index);

  const back: Shape[] = [];
  const front: Shape[] = [];
  for (const spec of ctx.connectors) {
    const fromT = resolveAnchor(spec.from, spec.scope, `${spec.path}/from`, index);
    const toT = resolveAnchor(spec.to, spec.scope, `${spec.path}/to`, index);
    const routed = routeConnector(spec, fromT, toT);
    (spec.front ? front : back).push(...routed);
  }

  const margin = resolveNumber(raw.margin, rootEnv, 'composition/margin', 28);
  if (!(margin >= 0)) fail('COMPOSE_FIELD', 'composition/margin', 'margin must be >= 0');
  const heading = raw.heading !== undefined ? resolveString(raw.heading, rootEnv, 'composition/heading') : undefined;
  const headingSize = 22;
  const headingBlock = heading ? measureTextBlock(heading, headingSize) : null;
  const headingH = headingBlock ? headingBlock.height + 14 : 0;

  const width = Math.max(built.w + margin * 2, (headingBlock?.width ?? 0) + margin * 2);
  const height = margin + headingH + built.h + margin;
  if (width > 4000 || height > 4000) fail('COMPOSE_LIMIT', 'composition/root', `Composition is ${Math.round(width)}x${Math.round(height)}; the scene limit is 4000x4000`, 'Reduce sizes or split the figure.');

  const all: Shape[] = [];
  const background = raw.background !== false;
  if (background) {
    all.push({ t: 'rect', x: 0, y: 0, w: width, h: height, r: 28, rot: 0, fill: paletteColor(theme, 'paper', rootEnv, 'composition', '#F7F4EC'), stroke: 'none', sw: 0, dash: false, opacity: 1 });
  }
  if (heading && headingBlock) {
    all.push({
      t: 'text', x: margin, y: margin + headingBlock.baseline, lines: headingBlock.lines, size: headingSize,
      color: paletteColor(theme, 'ink', rootEnv, 'composition', 'ink'), anchor: 'start', weight: 600, italic: false, font: 'sans', rot: 0, opacity: 1,
    });
  }
  const offsetX = margin, offsetY = margin + headingH;
  for (const s of back) all.push(translateShape(s, offsetX, offsetY));
  for (const s of nodeShapes) all.push(translateShape(s, offsetX, offsetY));
  for (const s of front) all.push(translateShape(s, offsetX, offsetY));

  if (all.length > limits.maxElements) {
    fail('COMPOSE_LIMIT', 'composition/root', `Composition emits ${all.length} scene elements (limit ${limits.maxElements})`, 'Reduce matrix sizes, cell counts or connectors.');
  }
  for (const s of all) {
    if (s.t === 'text') {
      if (Math.abs(s.x) > 10000 || Math.abs(s.y) > 10000) fail('COMPOSE_BOUNDS', 'composition/root', 'Composition extends beyond the ±10000 scene coordinate range', 'Reduce offsets, sizes or gap values.');
      continue;
    }
    const b = boundsOf([s]);
    if (!b || b.some(v => Math.abs(v) > 10000)) fail('COMPOSE_BOUNDS', 'composition/root', 'Composition extends beyond the ±10000 scene coordinate range', 'Reduce offsets, sizes or gap values.');
  }
  void SCENE_NUMBER_FIELDS;

  const scene = emitScene(width, height, all);
  return {
    scene,
    semanticIds: Object.fromEntries([...index.byPath.keys()].map(path => [path, index.matrices.has(path) ? 'matrix' : path])),
    stats: { work: ctx.work, instances: ctx.instances, shapes: all.length, elements: scene.elements.length, connectors: ctx.connectors.length, compileMs: Date.now() - started },
    ...(raw.caption !== undefined ? { caption: resolveString(raw.caption, rootEnv, 'composition/caption') } : {}),
    ...(raw.note !== undefined ? { note: resolveString(raw.note, rootEnv, 'composition/note') } : {}),
    ...(raw.label !== undefined ? { label: resolveString(raw.label, rootEnv, 'composition/label') } : {}),
  };
}

export { ComposeError };
export type { StdlibDef };
