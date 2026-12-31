import { VECTOR_SCENE_SCHEMA } from '@rcp/protocol';
import { DRAWING_SCHEMA } from './drawing';
// The tool-facing contract. Semantic checks (references, expression types and
// ranges) remain in the compiler. Keep object fields explicit for model providers.
const str = { type: 'string' };
const num = { type: 'number' };
const id = { type: 'string', description: 'Unique identifier; use letters, digits and underscores.' };
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object', additionalProperties: false, properties, ...(required.length ? { required } : {}),
});
const list = (items: unknown, maxItems: number) => ({ type: 'array', items, maxItems });
const direction = { type: 'string', enum: ['LR', 'TB', 'dashboard'] };
const domain = { type: 'array', items: num, minItems: 2, maxItems: 2 };
const layout = object({ direction, columns: num, nodeGap: num, groupGap: num });
const groups = list(object({ id, label: str, description: str, parent: id }, ['id']), 100);
const nodes = list(object({ id, label: str, description: str, group: id,
  kind: { type: 'string', enum: ['card', 'text'] }, width: num, height: num, locked: { type: 'boolean' }, x: num, y: num }, ['id', 'label']), 500);
const edges = list(object({ id, from: id, to: id, label: str, kind: { type: 'string', enum: ['data', 'control'] } }, ['from', 'to']), 1000);
const scalar = { type: ['number', 'boolean', 'string', 'array'], items: num };
const controls = list(object({ id, type: { type: 'string', enum: ['slider', 'knob', 'switch', 'select', 'joystick2d'] },
  label: str, group: id, unit: str, precision: num, min: num, max: num, step: num,
  default: scalar, value: scalar, options: list(str, 200) }, ['id', 'type']), 200);
const expressionOrNumber = { type: ['string', 'number'] };
const compute = list(object({ id, type: { type: 'string', enum: ['expression', 'recurrence', 'series', 'sample'] },
  label: str, group: id, expression: str, bind: { type: 'object', additionalProperties: expressionOrNumber },
  initial: expressionOrNumber, update: str, iterations: expressionOrNumber, source: id, variable: str, domain, samples: num }, ['id', 'type']), 200);
const views = list(object({ id, type: { type: 'string', enum: ['metric', 'function_plot', 'line_chart', 'category_chart', 'vector_diagram', 'text_block', 'math_block'] },
  label: str, group: id, value: str, unit: str, precision: num, expression: str, domain,
  variable: str, overlay: id, data: { type: ['string', 'array'], items: str }, x: str,
  y: { type: ['string', 'array'], items: str }, labels: list(str, 200), values: list(str, 200),
  scene: VECTOR_SCENE_SCHEMA, weightsFrom: id, style: { enum: ['bar', 'line'] }, text: str }, ['id', 'type']), 200);
const contentFields = { layout, groups, nodes, edges, controls, compute, views };

// Compositional graphics (Core): a declarative node tree plus optional component definitions,
// variables, top-level connectors and text blocks around the rendered figure.
const composition = {
  type: 'object',
  description: 'Compositional graphics document. root is a Core node tree (primitives rect/ellipse/text/math/line/arrow/path/space; layout row/column/grid/stack/overlay/box/group/merge/arrange; map/repeat/use/transform/place/connect). Standard library components matrix, tensor, vector_space, layer_stack, operator_flow and matrix_relation are available through use.',
  properties: {
    bindings: { type: 'object', additionalProperties: str, description: 'Map declared vars to existing control or computed variable IDs.' },
    root: { type: 'object', description: 'Root node. Example: { row: { gap: 24, children: [...] } }.' },
    define: { type: 'object', additionalProperties: true, description: 'Component definitions: name -> {params, defaults, let, body}.' },
    connects: { type: 'array', items: { type: 'object' }, description: 'Top-level connectors: {from: "A.right", to: "B.left", route: "orthogonal"|"straight"|"curve", label?}.' },
    vars: { type: 'object', additionalProperties: true, description: 'Named values available to root and connectors as $name.' },
    theme: { type: 'string', enum: ['paper', 'mist', 'dark'] },
    heading: { type: 'string', description: 'Figure heading rendered inside the scene.' },
    margin: { type: 'number' },
    background: { type: 'boolean' },
    caption: { type: 'string', description: 'Markdown text block placed before the figure.' },
    note: { type: 'string', description: 'Markdown text block placed after the figure.' },
    label: { type: 'string' },
    description: { type: 'string' },
  },
  required: ['root'],
};

/** Flat V1 is canonical. The compiler also accepts an unambiguous content wrapper. */
export const INTENT_DOCUMENT_V1_SCHEMA = object({
  drawing: DRAWING_SCHEMA,
  composition,
  version: { type: 'integer', enum: [1] }, title: { type: 'string', minLength: 1, maxLength: 512 },
  description: str, theme: { type: 'string', enum: ['mist', 'paper', 'midnight', 'blueprint'] },
  ...contentFields, content: { ...object(contentFields), description: 'Optional compatibility wrapper; prefer fields directly on the intent.' },
}, ['version', 'title']);
