/** Declarative SVG subset. No markup, URLs, scripts or external resources. */
const coordinate = { type: 'number', minimum: -10000, maximum: 10000 };
const color = { type: 'string', pattern: '^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$' };
const point = { type: 'array', items: coordinate, minItems: 2, maxItems: 2 };
const common = {
  fill: color, stroke: color, strokeWidth: { type: 'number', minimum: 0, maximum: 20 },
  opacity: { type: 'number', minimum: 0, maximum: 1 },
  dash: { type: 'boolean' }, arrow: { type: 'boolean' },
  /** Clockwise rotation in degrees around the element's visual centre. */
  rotation: { type: 'number', minimum: -360, maximum: 360 },
};
const shape = (type: string, fields: Record<string, unknown>, required: string[]) => ({
  type: 'object', additionalProperties: false,
  properties: { type: { const: type }, ...common, ...fields }, required: ['type', ...required],
});
export const VECTOR_SCENE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['width', 'height', 'elements'],
  properties: {
    width: { type: 'number', minimum: 40, maximum: 4000 },
    height: { type: 'number', minimum: 40, maximum: 4000 },
    elements: { type: 'array', maxItems: 4000, items: { oneOf: [
      shape('path', { d: { type: 'string', minLength: 2, maxLength: 8192, pattern: '^[Mm][MmLlHhVvCcSsQqTtAaZz0-9+.,\\s-]+$' } }, ['d']),
      shape('line', { x1: coordinate, y1: coordinate, x2: coordinate, y2: coordinate,
        weightIndex: { type: 'integer', minimum: 0, maximum: 199 } }, ['x1', 'y1', 'x2', 'y2']),
      shape('rect', { x: coordinate, y: coordinate, width: { type: 'number', minimum: 0, maximum: 10000 }, height: { type: 'number', minimum: 0, maximum: 10000 }, radius: { type: 'number', minimum: 0, maximum: 1000 } }, ['x', 'y', 'width', 'height']),
      shape('ellipse', { cx: coordinate, cy: coordinate, rx: { type: 'number', minimum: 0, maximum: 10000 }, ry: { type: 'number', minimum: 0, maximum: 10000 } }, ['cx', 'cy', 'rx', 'ry']),
      shape('mesh', { points: { type: 'array', items: point, minItems: 9, maxItems: 9 },
        rows: { type: 'integer', minimum: 1, maximum: 30 }, cols: { type: 'integer', minimum: 1, maximum: 30 } }, ['points', 'rows', 'cols']),
      shape('text', { x: coordinate, y: coordinate, text: { type: 'string', maxLength: 500 },
        fontSize: { type: 'number', minimum: 8, maximum: 96 }, anchor: { enum: ['start', 'middle', 'end'] },
        weight: { type: 'number', minimum: 100, maximum: 900 }, italic: { type: 'boolean' },
        font: { enum: ['sans', 'serif', 'mono'] } }, ['x', 'y', 'text']),
    ] } },
  },
};

export type VectorElement = {
  type: 'path' | 'line' | 'rect' | 'ellipse' | 'text' | 'mesh';
  d?: string; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number;
  width?: number; height?: number; radius?: number; cx?: number; cy?: number; rx?: number; ry?: number;
  text?: string; fontSize?: number; anchor?: 'start' | 'middle' | 'end';
  weight?: number; italic?: boolean; font?: 'sans' | 'serif' | 'mono';
  fill?: string; stroke?: string; strokeWidth?: number; opacity?: number; dash?: boolean; arrow?: boolean;
  rotation?: number;
  points?: number[][]; rows?: number; cols?: number;
  weightIndex?: number;
};
export interface VectorScene { width: number; height: number; elements: VectorElement[] }
