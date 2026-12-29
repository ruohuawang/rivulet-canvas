import Ajv2020 from 'ajv/dist/2020.js';
import type { VectorElement, VectorScene } from '@rcp/protocol';
import { IntentError, type IntentDocumentV1, type IntentView } from './types';

type Note = { label: string; text: string };
type Mapping = {
  kind: 'mapping';
  left: string;
  right: string;
  arrow: string;
  sourcePoint: string;
  targetPoint: string;
  sourceVectors: string[];
  targetVectors: string[];
  curvature?: string;
  notes: Note[];
};
type WeightedFlow = {
  kind: 'weighted_flow';
  input: string;
  output: string;
  roles: Note[];
  steps: Note[];
  labels: string[];
  scores: number[];
  dimension?: number;
  weightLabel: string;
  notice: string;
};
export type Drawing = (Mapping | WeightedFlow) & { intro: string; formula?: string };

const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength, pattern: '\\S' });
const labelText = (max: number) => ({ ...text(max), pattern: '^(?=.*\\S)[^\\r\\n]+$' });
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const list = (items: object, minItems: number, maxItems: number) => ({ type: 'array', minItems, maxItems, items });
const note = object({ label: labelText(20), text: labelText(120) });
const common = { intro: text(1000), formula: { ...text(600), description: 'Optional LaTeX without delimiters.' } };
const pair = list(labelText(12), 2, 2);

export const DRAWING_SCHEMA = {
  oneOf: [
    object({
      ...common, kind: { const: 'mapping' }, left: labelText(24), right: labelText(24), arrow: labelText(12),
      sourcePoint: labelText(12), targetPoint: labelText(12), sourceVectors: pair, targetVectors: pair,
      curvature: labelText(12), notes: list(note, 1, 6),
    }, ['kind', 'intro', 'left', 'right', 'arrow', 'sourcePoint', 'targetPoint', 'sourceVectors', 'targetVectors', 'notes']),
    object({
      ...common, kind: { const: 'weighted_flow' }, input: labelText(24), output: labelText(24),
      roles: list(note, 1, 4), steps: list(note, 1, 5),
      labels: { ...list(labelText(16), 2, 8), uniqueItems: true },
      scores: list({ type: 'number', minimum: -12, maximum: 12 }, 2, 8),
      dimension: { type: 'integer', minimum: 1, maximum: 1024, description: 'Optional divisor sqrt(dimension) before softmax.' },
      weightLabel: labelText(24), notice: text(200),
    }, ['kind', 'intro', 'input', 'output', 'roles', 'steps', 'labels', 'scores', 'weightLabel', 'notice']),
  ],
};
const validate = new Ajv2020({ strict: false, allErrors: true }).compile<Drawing>(DRAWING_SCHEMA);

function invalid(path: string, message: string): never {
  throw new IntentError(message, [{ code: 'INVALID_DRAWING', severity: 'error', path, message }], 'INVALID_DRAWING');
}

const ink = '#243344';
const muted = '#526274';
const colors = ['#286BA7', '#078B83', '#DB7627', '#8862A7'];
const border = '#E6DDCB';
const paper = '#F7F4EC';

// Conservative em widths keep CJK and mixed mathematical labels inside their cards.
const units = (s: string) => [...s].reduce((n, c) => n + (c.charCodeAt(0) <= 127 ? 0.65 : 1), 0);
function wrap(value: string, width: number, size: number): string[] {
  const lines: string[] = [];
  for (const paragraph of value.split('\n')) {
    let line = '';
    for (const c of paragraph) {
      if (line && units(line + c) * size > width && !/[，。；、！？,.]/.test(c)) {
        lines.push(line);
        line = '';
      }
      line += c;
    }
    lines.push(line);
  }
  return lines;
}

function scene(width: number) {
  const elements: VectorElement[] = [];
  function rect(x: number, y: number, w: number, h: number, fill: string, radius = 20, stroke = border) {
    elements.push({ type: 'rect', x, y, width: w, height: h, radius, fill, stroke, strokeWidth: 1.2 });
  }
  function label(x: number, y: number, value: string, size: number, fill = ink, anchor: 'start' | 'middle' = 'start') {
    elements.push({ type: 'text', x, y, text: value, fontSize: size, fill, anchor });
  }
  function line(x1: number, y1: number, x2: number, y2: number, stroke: string, strokeWidth = 2, arrow = false, weightIndex?: number) {
    elements.push({ type: 'line', x1, y1, x2, y2, stroke, strokeWidth, arrow, ...(weightIndex === undefined ? {} : { weightIndex }) });
  }
  function cards(items: Note[], top: number, columns: number) {
    const gap = 16;
    const w = (width - 80 - gap * (columns - 1)) / columns;
    for (let i = 0; i < items.length; i += columns) {
      const row = items.slice(i, i + columns).map(item => ({
        title: wrap(item.label, w - 34, 21), body: wrap(item.text, w - 34, 16),
      }));
      const h = Math.max(...row.map(c => 66 + c.title.length * 26 + c.body.length * 22));
      row.forEach((c, j) => {
        const x = 40 + j * (w + gap);
        rect(x, top + 5, w, h, '#EAE5D9');
        rect(x, top, w, h, '#FFFFFF');
        rect(x + 18, top + 17, 34, 4, colors[(i + j) % colors.length], 2, 'none');
        c.title.forEach((s, k) => label(x + 17, top + 48 + k * 26, s, 21));
        c.body.forEach((s, k) => label(x + 17, top + 52 + c.title.length * 26 + k * 22, s, 16, muted));
      });
      top += h + gap;
    }
    return top;
  }
  function finish(height: number): VectorScene {
    rect(0, 0, width, height, paper, 28);
    elements.unshift(elements.pop()!);
    return { width, height, elements };
  }
  return { elements, rect, label, line, cards, finish };
}

function mapping(d: Mapping): VectorScene {
  const { elements, rect, label, line, cards, finish } = scene(1160);
  function tag(x: number, y: number, value: string, color: string, limit = 100) {
    const size = Math.min(20, (limit - 16) / units(value));
    const w = units(value) * size + 16;
    rect(x, y - 22, w, 31, '#FFFFFF', 10);
    label(x + w / 2, y, value, size, color, 'middle');
  }
  for (const [x, title] of [[40, d.left], [730, d.right]] as const) {
    rect(x, 35, 390, 380, '#EAE5D9', 24);
    rect(x, 29, 390, 380, '#FFFFFF', 24);
    wrap(title, 346, 23).forEach((s, i) => label(x + 22, 67 + 28 * i, s, 23));
  }
  elements.push({ type: 'ellipse', cx: 924, cy: 253, rx: 174, ry: 119, fill: '#ECF7F4', stroke: 'none' });
  const project = (u: number, v: number, curved: boolean): number[] => curved
    ? [920 + 128 * u - 45 * v, 239 + 30 * u + 64 * v + 30 * u * u + 18 * u * v]
    : [234 + 115 * u - 34 * v, 251 + 28 * u + 78 * v];
  for (const curved of [false, true]) {
    const points = [-1, 0, 1].flatMap(v => [-1, 0, 1].map(u => {
      const [x, y] = project(u, v, curved);
      // Quadratic Bézier control points reproduce the sampled surface at the midpoint.
      return [x, y - (curved && u === 0 ? 60 : 0)];
    }));
    const stroke = curved ? '#13847B' : '#4B719C';
    elements.push({ type: 'mesh', rows: 6, cols: 6, points, fill: curved ? '#CDEAE2' : '#E8F0F7', stroke, strokeWidth: 1.5 });
    const [x, y] = project(0, 0, curved);
    const vectors = curved ? d.targetVectors : d.sourceVectors;
    const ends = curved ? [[x + 78, y + 18], [x + 37, y - 53]] : [[x + 78, y + 18], [x - 24, y + 55]];
    ends.forEach(([a, b], i) => {
      line(x, y, a, b, colors[i], 4, true);
      tag(a + (i === 0 ? 5 : -9), b + (i === 0 || !curved ? 33 : -12), vectors[i], colors[i]);
    });
    if (curved && d.curvature) {
      line(x + 78, y + 18, x + 115, y - 35, '#997DB2', 1.5);
      line(x + 37, y - 53, x + 115, y - 35, '#997DB2', 1.5);
      line(x + 115, y - 35, x + 119, y - 10, colors[2], 4, true);
      tag(x + 123, y - 4, d.curvature, '#BD5C14', 72);
    }
    elements.push({ type: 'ellipse', cx: x, cy: y, rx: 10, ry: 10, stroke: ink, strokeWidth: 3, fill: '#FFFFFF' },
      { type: 'ellipse', cx: x, cy: y, rx: 4, ry: 4, fill: ink });
    const point = curved ? d.targetPoint : d.sourcePoint;
    tag(x - Math.min(115, units(point) * 20 + 30), y - 15, point, ink);
  }
  elements.push({ type: 'path', d: 'M 462 251 Q 605 162 696 239', stroke: ink, strokeWidth: 4, arrow: true });
  const badgeWidth = Math.min(220, Math.max(70, units(d.arrow) * 37 + 30));
  rect(580 - badgeWidth / 2, 101, badgeWidth, 70, ink, 35, 'none');
  label(580, 148, d.arrow, Math.min(39, (badgeWidth - 24) / units(d.arrow)), '#FFFFFF', 'middle');
  return finish(cards(d.notes, 435, d.notes.length <= 4 ? d.notes.length : 3) + 18);
}

function weightedFlow(d: WeightedFlow): VectorScene {
  const { rect, label, line, cards, finish } = scene(1160);
  const center = (y: number, s: string) => label(580, y, s, Math.min(25, 730 / units(s)), ink, 'middle');
  center(48, d.input);
  line(580, 59, 580, 86, muted, 2, true);
  let y = cards(d.roles, 96, d.roles.length);
  line(580, y, 580, y + 26, muted, 2, true);
  y = cards(d.steps, y + 38, d.steps.length);
  center(y + 33, d.weightLabel);
  const top = y + 72;
  const bottom = top + 42 * (d.labels.length - 1);
  const middle = (top + bottom) / 2;
  rect(780, middle - 36, 330, 72, '#FFFFFF');
  label(945, middle + 7, d.output, Math.min(23, 291 / units(d.output)), ink, 'middle');
  d.labels.forEach((s, i) => {
    const row = top + i * 42;
    label(55, row + 6, s, Math.min(20, 265 / units(s)), ink);
    line(335, row, 762, middle + (i - (d.labels.length - 1) / 2) * 8, colors[i % colors.length], 2, true, i);
  });
  return finish(bottom + 49);
}

export function expandDrawing(raw: unknown): Pick<IntentDocumentV1, 'layout' | 'views' | 'controls' | 'compute'> {
  if (!validate(raw)) {
    const kind = (raw as { kind?: string } | null)?.kind;
    const branch = kind === 'weighted_flow' ? '#/oneOf/1/' : '#/oneOf/0/';
    const error = validate.errors?.find(e => e.schemaPath.startsWith(branch)) ?? validate.errors![0];
    invalid('/drawing' + error.instancePath, error.message ?? 'Invalid drawing');
  }
  const views: IntentView[] = [{ id: 'intro', type: 'text_block', text: raw.intro }];
  if (raw.formula) views.push({ id: 'formula', type: 'math_block', text: raw.formula });
  const layout = { direction: 'dashboard' as const, columns: 1, nodeGap: 24 };
  if (raw.kind === 'mapping') {
    views.push({ id: 'diagram', type: 'vector_diagram', label: raw.left + ' → ' + raw.right, scene: mapping(raw) });
    return { views, layout };
  }
  if (raw.scores.length !== raw.labels.length) invalid('/drawing/scores', 'Supply one score per label');
  const controls: NonNullable<IntentDocumentV1['controls']> = raw.labels.map((label, i) => ({
    id: 'score' + i, type: 'slider', label, min: -12, max: 12, step: 0.1, default: raw.scores[i],
  }));
  if (raw.dimension) controls.push({ id: 'dimension', type: 'slider', label: 'dₖ', min: 1, max: 1024, step: 1, default: raw.dimension });
  const compute: NonNullable<IntentDocumentV1['compute']> = [];
  const ids = raw.labels.map((_, i) => 'score' + i);
  compute.push({ id: 'peak', type: 'expression', expression: 'max(' + ids.join(',') + ')' });
  const terms = ids.map((id, i) => {
    const term = 'exp' + i;
    compute.push({ id: term, type: 'expression', expression: 'exp((' + id + '-peak)' + (raw.dimension ? '/sqrt(dimension)' : '') + ')' });
    return term;
  });
  compute.push({ id: 'total', type: 'expression', expression: terms.join('+') });
  views.push({ id: 'diagram', type: 'vector_diagram', label: raw.weightLabel, scene: weightedFlow(raw), weightsFrom: 'weights' },
    { id: 'notice', type: 'text_block', text: raw.notice },
    { id: 'weights', type: 'category_chart', style: 'bar', label: raw.weightLabel, labels: raw.labels, values: terms.map(t => t + '/total') });
  return { views, layout, controls, compute };
}
