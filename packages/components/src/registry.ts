import Ajv2020 from 'ajv/dist/2020.js';
import type { ComponentDefinition, FieldDefinition, PortDefinition } from '@rcp/sdk';
import { COMPOSITION_SOURCE_SCHEMA, VECTOR_SCENE_SCHEMA, type Json, type RcpNode, type ValidationIssue } from '@rcp/protocol';

const DEFAULT_PORTS: PortDefinition[] = [
  { id: 'out', direction: 'out', side: 'auto', label: 'Output', dataType: 'any' },
  { id: 'in', direction: 'in', side: 'auto', label: 'Input', dataType: 'any' },
];

const TEXT_FIELD: FieldDefinition = { key: 'label', label: 'Label', kind: 'text' };
const COLOR_FIELD: FieldDefinition = { key: 'color', label: 'Color', kind: 'color' };

interface DefOpts {
  type: string;
  category: ComponentDefinition['category'];
  label: string;
  width?: number;
  height?: number;
  properties?: Record<string, unknown>;
  defaultProps?: Record<string, Json>;
  fields?: FieldDefinition[];
  summarize?: (node: RcpNode, props: Record<string, Json>) => string;
  capabilities?: Partial<ComponentDefinition['capabilities']>;
  version?: number;
}

function def(o: DefOpts): ComponentDefinition {
  const propsSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      label: { type: 'string', maxLength: 512 },
      ...(o.properties ?? {}),
    },
  };
  return {
    type: o.type,
    version: o.version ?? 1,
    category: o.category,
    label: o.label,
    defaultSize: { width: o.width ?? 220, height: o.height ?? 110 },
    propsSchema,
    defaultProps: { ...(o.defaultProps ?? {}) },
    ports: DEFAULT_PORTS,
    editableFields: o.fields ?? [TEXT_FIELD],
    summarize: o.summarize ?? ((node: RcpNode, props: Record<string, Json> = node.props) => (typeof props.label === 'string' ? props.label : typeof props.text === 'string' ? props.text.slice(0, 80) : node.type)),
    capabilities: {
      selectable: true,
      resizable: true,
      rotatable: o.category === 'primitive' || o.category === 'text',
      connectable: true,
      editable: true,
      ...(o.capabilities ?? {}),
    },
  };
}

const VALUE_FIELD: FieldDefinition = { key: 'value', label: 'Value', kind: 'number' };

export const CATALOG: Record<string, ComponentDefinition> = {
  'diagram.vector': def({ type: 'diagram.vector', category: 'primitive', label: 'Vector diagram', width: 720, height: 420,
    properties: { scene: VECTOR_SCENE_SCHEMA, compositionSource: COMPOSITION_SOURCE_SCHEMA }, defaultProps: { label: 'Vector diagram', scene: { width: 720, height: 420, elements: [] } },
    fields: [TEXT_FIELD, { key: 'scene', label: 'Vector scene (JSON)', kind: 'json' }], capabilities: { rotatable: false } }),
  // ---- Primitives ----
  'primitive.rect': def({ type: 'primitive.rect', category: 'primitive', label: 'Rectangle', properties: { description: { type: 'string', maxLength: 2000 }, fill: { type: 'string' }, stroke: { type: 'string' }, strokeWidth: { type: 'number' }, radius: { type: 'number' }, opacity: { type: 'number' } }, defaultProps: { label: 'Rectangle', fill: 'var(--rc-surface)', stroke: 'var(--rc-organic)', strokeWidth: 1.5, radius: 12 }, fields: [TEXT_FIELD, { key: 'description', label: 'Description', kind: 'textarea' }, { key: 'fill', label: 'Fill', kind: 'color' }, { key: 'stroke', label: 'Stroke', kind: 'color' }] }),
  'primitive.ellipse': def({ type: 'primitive.ellipse', category: 'primitive', label: 'Ellipse', properties: { fill: { type: 'string' }, stroke: { type: 'string' }, strokeWidth: { type: 'number' } }, defaultProps: { label: 'Ellipse', fill: 'var(--rc-organic)', stroke: 'var(--rc-border)', strokeWidth: 1.5 }, fields: [TEXT_FIELD, COLOR_FIELD] }),
  'primitive.text': def({ type: 'primitive.text', category: 'text', label: 'Text', width: 220, height: 64, properties: { text: { type: 'string' }, fontSize: { type: 'number' }, align: { enum: ['left', 'center', 'right'] }, bold: { type: 'boolean' } }, defaultProps: { label: 'Text', text: 'Text', fontSize: 14, align: 'left', bold: false }, fields: [{ key: 'text', label: 'Content', kind: 'textarea' }, { key: 'fontSize', label: 'Font size', kind: 'number', min: 10, max: 48 }] }),
  'primitive.arrow': def({ type: 'primitive.arrow', category: 'primitive', label: 'Arrow', width: 160, height: 40, properties: { color: { type: 'string' }, strokeWidth: { type: 'number' }, headSize: { type: 'number' } }, defaultProps: { label: 'Arrow', color: 'var(--rc-muted)', strokeWidth: 2, headSize: 10 }, fields: [COLOR_FIELD] }),
  'primitive.image': def({ type: 'primitive.image', category: 'primitive', label: 'Image', width: 240, height: 160, properties: { src: { type: 'string' }, alt: { type: 'string' }, fit: { enum: ['cover', 'contain'] } }, defaultProps: { label: 'Image', alt: '', fit: 'cover' }, fields: [TEXT_FIELD, { key: 'src', label: 'Source', kind: 'text', placeholder: 'assets/<sha256>' }] }),
  'primitive.stroke': def({ type: 'primitive.stroke', category: 'primitive', label: 'Ink stroke', width: 200, height: 120, properties: { points: { type: 'array', items: { type: 'array', items: { type: 'number' } } }, color: { type: 'string' }, size: { type: 'number' }, thinning: { type: 'number' }, smoothing: { type: 'number' } }, defaultProps: { color: 'var(--rc-text)', size: 4, thinning: 0.5, smoothing: 0.5, points: [] }, fields: [COLOR_FIELD, { key: 'size', label: 'Stroke size', kind: 'number', min: 1, max: 30 }] }),
  'primitive.group': def({ type: 'primitive.group', category: 'primitive', label: 'Group', width: 260, height: 180, properties: { title: { type: 'string' } }, defaultProps: { label: 'Group' }, fields: [TEXT_FIELD], capabilities: { rotatable: false } }),
  'primitive.frame': def({ type: 'primitive.frame', category: 'primitive', label: 'Frame', width: 420, height: 300, properties: { title: { type: 'string' }, background: { type: 'string' }, clip: { type: 'boolean' }, preset: { enum: ['architecture', 'scientific', 'finance', 'organic'] } }, defaultProps: { label: 'Frame', background: 'var(--rc-surface)', clip: true, preset: 'architecture' }, fields: [TEXT_FIELD, { key: 'background', label: 'Background', kind: 'color' }, { key: 'preset', label: 'Content preset', kind: 'select', options: ['architecture', 'scientific', 'finance', 'organic'] }, { key: 'clip', label: 'Clip children', kind: 'boolean' }], capabilities: { rotatable: false } }),

  // ---- Rich text & documents ----
  'rich.markdown': def({ type: 'rich.markdown', category: 'text', label: 'Markdown', width: 300, height: 180, properties: { markdown: { type: 'string' } }, defaultProps: { label: 'Markdown', markdown: '## Notes\n\nStructured text without script execution.' }, fields: [{ key: 'markdown', label: 'Markdown', kind: 'textarea' }] }),
  'rich.latex': def({ type: 'rich.latex', category: 'text', label: 'LaTeX', width: 280, height: 120, properties: { tex: { type: 'string' }, displayMode: { type: 'boolean' } }, defaultProps: { label: 'Formula', tex: 'L(\\eta) = 6.25(1-2\\eta)^{20}', displayMode: true }, fields: [{ key: 'tex', label: 'TeX expression', kind: 'textarea' }] }),
  'rich.code': def({ type: 'rich.code', category: 'text', label: 'Code', width: 320, height: 180, properties: { code: { type: 'string' }, language: { type: 'string' } }, defaultProps: { label: 'Code', code: '// data only; no execution', language: 'text' }, fields: [{ key: 'code', label: 'Code', kind: 'textarea' }, { key: 'language', label: 'Language', kind: 'text' }] }),
  'rich.table': def({ type: 'rich.table', category: 'text', label: 'Table', width: 320, height: 180, properties: { columns: { type: 'array', items: { type: 'string' } }, rows: { type: 'array', items: { type: 'array' } }, unit: { type: 'string' }, linked: { type: 'boolean' } }, defaultProps: { label: 'Table', columns: ['Parameter', 'Value'], rows: [['η', 0.2], ['Loss', 0.0002285]], unit: '' }, fields: [{ key: 'columns', label: 'Columns (JSON)', kind: 'json' }, { key: 'rows', label: 'Rows (JSON)', kind: 'json' }, { key: 'unit', label: 'Unit', kind: 'text' }, { key: 'linked', label: 'Link to scenario variables', kind: 'boolean' }] }),
  'rich.document': def({ type: 'rich.document', category: 'text', label: 'Document block', width: 380, height: 260, properties: { blocks: { type: 'array', items: { type: 'object' } }, title: { type: 'string' } }, defaultProps: { label: 'Document', blocks: [] }, fields: [{ key: 'title', label: 'Title', kind: 'text' }, { key: 'blocks', label: 'Blocks (JSON)', kind: 'json' }] }),

  // ---- Controls ----
  'control.slider': def({ type: 'control.slider', category: 'control', label: 'Slider', width: 240, height: 100, properties: { min: { type: 'number' }, max: { type: 'number' }, step: { type: 'number' }, value: { type: 'number' }, unit: { type: 'string' }, precision: { type: 'number' } }, defaultProps: { label: 'Parameter', min: 0, max: 1, step: 0.01, value: 0.2, precision: 3 }, fields: [TEXT_FIELD, { key: 'value', label: 'Value', kind: 'number' }, { key: 'min', label: 'Min', kind: 'number' }, { key: 'max', label: 'Max', kind: 'number' }, { key: 'step', label: 'Step', kind: 'number' }, { key: 'unit', label: 'Unit', kind: 'text' }] }),
  'control.knob': def({ type: 'control.knob', category: 'control', label: 'Knob', width: 130, height: 150, properties: { min: { type: 'number' }, max: { type: 'number' }, value: { type: 'number' }, unit: { type: 'string' } }, defaultProps: { label: 'Knob', min: 0, max: 1, value: 0.5 }, fields: [TEXT_FIELD, VALUE_FIELD] }),
  'control.switch': def({ type: 'control.switch', category: 'control', label: 'Switch', width: 180, height: 72, properties: { checked: { type: 'boolean' }, onLabel: { type: 'string' }, offLabel: { type: 'string' } }, defaultProps: { label: 'Toggle', checked: false, onLabel: 'On', offLabel: 'Off' }, fields: [TEXT_FIELD, { key: 'checked', label: 'Checked', kind: 'boolean' }] }),
  'control.select': def({ type: 'control.select', category: 'control', label: 'Select', width: 200, height: 80, properties: { options: { type: 'array', items: { type: 'string' } }, value: { type: 'string' } }, defaultProps: { label: 'Select', options: ['A', 'B'], value: 'A' }, fields: [TEXT_FIELD, { key: 'value', label: 'Value', kind: 'select', options: ['A', 'B', 'C'] }] }),
  'control.joystick2d': def({ type: 'control.joystick2d', category: 'control', label: '2D Joystick', width: 180, height: 180, properties: { value: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, radius: { type: 'number' } }, defaultProps: { label: 'Initial conditions', value: [0.6, 0], radius: 54 }, fields: [TEXT_FIELD, { key: 'value', label: 'Vector [x, y]', kind: 'json' }] }),
  'control.point': def({ type: 'control.point', category: 'control', label: 'Draggable point', width: 48, height: 48, properties: { value: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, color: { type: 'string' } }, defaultProps: { label: 'Point', value: [0, 0], color: 'var(--rc-annotation)' }, fields: [COLOR_FIELD] }),

  // ---- Charts (Vega-Lite compiled) ----
  'display.line': def({ type: 'display.line', category: 'chart', label: 'Line chart', width: 380, height: 240, properties: { categoryLabels: { type: 'array', items: { type: 'string' } }, x: { type: 'string' }, y: { type: 'string' }, unit: { type: 'string' }, data: { type: 'array', items: { type: 'object' } }, color: { type: 'string' }, xDomain: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, yDomain: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, seriesField: { type: 'string' } }, defaultProps: { label: 'Line chart', x: 'x', y: 'y', unit: '', color: 'var(--rc-organic)', data: [] }, fields: [TEXT_FIELD, { key: 'unit', label: 'Unit', kind: 'text' }], capabilities: { lazy: true } }),
  'display.scatter': def({ type: 'display.scatter', category: 'chart', label: 'Scatter plot', width: 340, height: 240, properties: { x: { type: 'string' }, y: { type: 'string' }, data: { type: 'array', items: { type: 'object' } }, color: { type: 'string' }, size: { type: 'number' } }, defaultProps: { label: 'Scatter', x: 'x', y: 'y', color: 'var(--rc-agent)', size: 48, data: [] }, fields: [TEXT_FIELD, COLOR_FIELD], capabilities: { lazy: true } }),
  'display.bar': def({ type: 'display.bar', category: 'chart', label: 'Bar chart', width: 340, height: 220, properties: { categoryLabels: { type: 'array', items: { type: 'string' } }, x: { type: 'string' }, y: { type: 'string' }, data: { type: 'array', items: { type: 'object' } }, color: { type: 'string' } }, defaultProps: { label: 'Bar chart', x: 'category', y: 'value', color: 'var(--rc-organic)', data: [] }, fields: [TEXT_FIELD, COLOR_FIELD], capabilities: { lazy: true } }),
  'display.heatmap': def({ type: 'display.heatmap', category: 'chart', label: 'Heatmap', width: 320, height: 220, properties: { rows: { type: 'number' }, cols: { type: 'number' }, values: { type: 'array', items: { type: 'number' } }, title: { type: 'string' } }, defaultProps: { label: 'Activation heatmap', rows: 4, cols: 8, values: [] }, fields: [TEXT_FIELD, { key: 'rows', label: 'Rows', kind: 'number' }, { key: 'cols', label: 'Cols', kind: 'number' }] }),
  'display.metric': def({ type: 'display.metric', category: 'chart', label: 'Metric', width: 240, height: 100, properties: { value: { type: ['number', 'string', 'boolean'] }, unit: { type: 'string' }, precision: { type: 'number' }, delta: { type: 'string' }, sourceNote: { type: 'string' } }, defaultProps: { label: 'Metric', value: 0, precision: 6 }, fields: [TEXT_FIELD, { key: 'precision', label: 'Precision', kind: 'number', min: 0, max: 10 }, { key: 'unit', label: 'Unit', kind: 'text' }] }),

  // ---- Math ----
  'math.function2d': def({ type: 'math.function2d', category: 'math', label: '2D Function', width: 380, height: 260, properties: { expression: { type: 'string' }, variable: { type: 'string' }, xMin: { type: 'number' }, xMax: { type: 'number' }, unit: { type: 'string' }, overlay: { type: 'string' } }, defaultProps: { label: 'f(x)', expression: 'x^2', variable: 'x', xMin: -3, xMax: 3 }, fields: [TEXT_FIELD, { key: 'expression', label: 'Expression (safe AST)', kind: 'text' }, { key: 'xMin', label: 'x min', kind: 'number' }, { key: 'xMax', label: 'x max', kind: 'number' }, { key: 'overlay', label: 'Overlay variable (e.g. trajectory)', kind: 'text' }], capabilities: { lazy: true } }),
  'math.vector': def({ type: 'math.vector', category: 'math', label: 'Vector', width: 200, height: 120, properties: { components: { type: 'array', items: { type: 'number' } } }, defaultProps: { label: 'Vector', components: [0.6, 0.8] }, fields: [TEXT_FIELD, { key: 'components', label: 'Components (JSON)', kind: 'json' }] }),
  'math.matrix': def({ type: 'math.matrix', category: 'math', label: 'Matrix', width: 240, height: 160, properties: { rows: { type: 'number' }, cols: { type: 'number' }, values: { type: 'array', items: { type: 'number' } } }, defaultProps: { label: 'Matrix', rows: 2, cols: 2, values: [1, 0, 0, 1] }, fields: [TEXT_FIELD, { key: 'values', label: 'Values (JSON)', kind: 'json' }] }),
  'math.gradient': def({ type: 'math.gradient', category: 'math', label: 'Gradient descent f(x)=x²', width: 460, height: 300, properties: { etaVar: { type: 'string' }, x0Var: { type: 'string' }, steps: { type: 'number' }, stepVar: { type: 'string' } }, defaultProps: { label: 'Gradient descent trajectory', etaVar: 'eta', x0Var: 'x0', steps: 20, stepVar: 'stepIndex' }, fields: [TEXT_FIELD, { key: 'steps', label: 'Steps', kind: 'number', min: 1, max: 60 }], capabilities: { lazy: true } }),

  // ---- Simulation ----
  'sim.pendulum': def({ type: 'sim.pendulum', category: 'simulation', label: 'Pendulum', width: 340, height: 280, properties: { lengthVar: { type: 'string' }, thetaVar: { type: 'string' }, bobXVar: { type: 'string' }, bobYVar: { type: 'string' }, timeVar: { type: 'string' } }, defaultProps: { label: 'Simple pendulum', lengthVar: 'pendulumLength', thetaVar: 'theta', bobXVar: 'bobX', bobYVar: 'bobY', timeVar: 'simTime' }, fields: [TEXT_FIELD] }),
  'sim.particles': def({ type: 'sim.particles', category: 'simulation', label: 'Particle demo', width: 340, height: 220, properties: { count: { type: 'number' }, seed: { type: 'number' }, timeVar: { type: 'string' } }, defaultProps: { label: 'Deterministic particles', count: 48, seed: 42, timeVar: 'simTime' }, fields: [TEXT_FIELD, { key: 'count', label: 'Particles', kind: 'number', min: 1, max: 300 }, { key: 'seed', label: 'Seed', kind: 'number' }] }),
  'sim.timeline': def({ type: 'sim.timeline', category: 'simulation', label: 'Timeline / playback', width: 360, height: 90, properties: { timeVar: { type: 'string' }, duration: { type: 'number' }, dt: { type: 'number' } }, defaultProps: { label: 'Timeline', timeVar: 'simTime', duration: 12, dt: 0.0166667 }, fields: [TEXT_FIELD, { key: 'duration', label: 'Duration (s)', kind: 'number' }] }),

  // ---- Neural network diagrams ----
  'nn.layer': def({ type: 'nn.layer', category: 'nn', label: 'Layer / head graph', width: 200, height: 110, properties: { units: { type: 'number' }, layerIndex: { type: 'number' }, note: { type: 'string' }, illustrative: { type: 'boolean' } }, defaultProps: { label: 'Layer', units: 16, layerIndex: 0, illustrative: true }, fields: [TEXT_FIELD, { key: 'units', label: 'Units', kind: 'number' }, { key: 'note', label: 'Source note', kind: 'text' }] }),
  'nn.attention': def({ type: 'nn.attention', category: 'nn', label: 'Attention head', width: 200, height: 110, properties: { heads: { type: 'number' }, note: { type: 'string' }, illustrative: { type: 'boolean' } }, defaultProps: { label: 'Attention head', heads: 8, illustrative: true }, fields: [TEXT_FIELD, { key: 'heads', label: 'Heads', kind: 'number' }] }),
  'nn.activation': def({ type: 'nn.activation', category: 'nn', label: 'Activation heatmap', width: 260, height: 160, properties: { rows: { type: 'number' }, cols: { type: 'number' }, values: { type: 'array', items: { type: 'number' } }, illustrative: { type: 'boolean' } }, defaultProps: { label: 'Activation map', rows: 4, cols: 8, values: [], illustrative: true }, fields: [TEXT_FIELD] }),

  // ---- Workflow / typed data ports ----
  'workflow.node': def({ type: 'workflow.node', category: 'workflow', label: 'Local pure computation', width: 220, height: 96, properties: { op: { type: 'string' }, expression: { type: 'string' }, inputs: { type: 'array', items: { type: 'string' } }, note: { type: 'string' } }, defaultProps: { label: 'Compute', op: 'math.expression', expression: 'a + b', inputs: ['a', 'b'] }, fields: [TEXT_FIELD, { key: 'expression', label: 'Expression', kind: 'text' }] }),

  // ---- 3D ----
  '3d.points': def({ type: '3d.points', category: '3d', label: 'Point cloud', width: 360, height: 260, properties: { count: { type: 'number' }, seed: { type: 'number' } }, defaultProps: { label: 'Point cloud', count: 240, seed: 7 }, fields: [TEXT_FIELD, { key: 'count', label: 'Points', kind: 'number' }], capabilities: { lazy: true, needsWebGL: true } }),
  '3d.axes': def({ type: '3d.axes', category: '3d', label: '3D axes', width: 320, height: 240, properties: { extent: { type: 'number' } }, defaultProps: { label: 'Axes', extent: 2 }, fields: [TEXT_FIELD, { key: 'extent', label: 'Extent', kind: 'number' }], capabilities: { lazy: true, needsWebGL: true } }),
  '3d.surface': def({ type: '3d.surface', category: '3d', label: 'Parametric surface', width: 460, height: 320, properties: { freqVar: { type: 'string' }, ampVar: { type: 'string' }, resolution: { type: 'number' } }, defaultProps: { label: 'Parametric surface', freqVar: 'freq', ampVar: 'amplitude', resolution: 40 }, fields: [TEXT_FIELD, { key: 'resolution', label: 'Resolution', kind: 'number', min: 10, max: 80 }], capabilities: { lazy: true, needsWebGL: true } }),
};

export const ALIASES: Record<string, string> = {
  rect: 'primitive.rect', ellipse: 'primitive.ellipse', text: 'primitive.text', arrow: 'primitive.arrow',
  image: 'primitive.image', stroke: 'primitive.stroke', group: 'primitive.group', frame: 'primitive.frame',
  markdown: 'rich.markdown', latex: 'rich.latex', code: 'rich.code', table: 'rich.table', document: 'rich.document',
  slider: 'control.slider', knob: 'control.knob', switch: 'control.switch', select: 'control.select',
  joystick2d: 'control.joystick2d', point: 'control.point',
  line: 'display.line', scatter: 'display.scatter', bar: 'display.bar', heatmap: 'display.heatmap', metric: 'display.metric',
  function2d: 'math.function2d', vector: 'math.vector', matrix: 'math.matrix', gradient_descent: 'math.gradient',
  pendulum: 'sim.pendulum', particle: 'sim.particles', timeline: 'sim.timeline',
  nn_layer: 'nn.layer', nn_head: 'nn.attention', activation_heatmap: 'nn.activation',
  workflow: 'workflow.node', point_cloud: '3d.points', axes3d: '3d.axes', surface3d: '3d.surface',
};

export function resolveComponentType(type: string): string {
  return ALIASES[type] ?? type;
}

export function getComponent(type: string): ComponentDefinition | undefined {
  return CATALOG[resolveComponentType(type)];
}

export function getPorts(type: string): PortDefinition[] | undefined {
  return getComponent(type)?.ports;
}

export const KNOWN_COMPONENT_TYPES = Object.keys(CATALOG);

const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const validators = new Map<string, ReturnType<typeof ajv.compile>>();
function validatorFor(definition: ComponentDefinition) {
  let v = validators.get(definition.type);
  if (!v) { v = ajv.compile(definition.propsSchema); validators.set(definition.type, v); }
  return v;
}

export function validateNodeProps(node: RcpNode): ValidationIssue[] {
  const definition = getComponent(node.type);
  if (!definition) return []; // Unknown components: preserve raw data, show read-only placeholder.
  if (node.componentVersion > definition.version) {
    return [{ path: `/nodes/${node.id}/componentVersion`, message: `Component "${node.type}" version ${node.componentVersion} is newer than registered version ${definition.version}` }];
  }
  const v = validatorFor(definition);
  if (v(node.props)) return [];
  return (v.errors ?? []).map(e => ({ path: `/nodes/${node.id}/props${e.instancePath}`, message: e.message ?? 'invalid component prop', keyword: e.keyword }));
}

export function migrateComponentProps(type: string, props: Record<string, Json>, fromVersion: number): Record<string, Json> {
  const definition = getComponent(type);
  if (!definition?.migrate || fromVersion >= definition.version) return props;
  return definition.migrate(props, fromVersion);
}

export function getDefaultProps(type: string): Record<string, Json> {
  return structuredClone(getComponent(type)?.defaultProps ?? {});
}

export function summarizeNode(node: RcpNode, resolved?: Record<string, Json>): string {
  const definition = getComponent(node.type);
  const props = resolved ?? node.props;
  if (definition) return definition.summarize(node, props);
  return `[Unknown component: ${node.type} v${node.componentVersion}]`;
}
