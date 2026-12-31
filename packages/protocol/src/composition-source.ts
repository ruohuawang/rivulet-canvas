import type { Json } from './types';

/** Stored on diagram.vector props. The scene alongside it is a rebuildable cache. */
export interface CompositionSource {
  version: 1;
  compilerVersion: '1.1.0';
  dsl: Record<string, Json>;
  bindings: Record<string, string>;
  semanticIds: Record<string, string>;
}

export const COMPOSITION_SOURCE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['version', 'compilerVersion', 'dsl', 'bindings', 'semanticIds'],
  properties: {
    version: { const: 1 }, compilerVersion: { const: '1.1.0' },
    dsl: {
      type: 'object', additionalProperties: false, anyOf: [{ required: ['root'] }, { required: ['body'] }],
      properties: {
        root: { type: 'object' }, body: { type: 'object' }, define: { type: 'object' },
        vars: { type: 'object' }, connects: { type: 'array', items: { type: 'object' }, maxItems: 4000 },
        overrides: { type: 'object', maxProperties: 3000, additionalProperties: {
          type: 'object', additionalProperties: false, properties: {
            rows: { type: 'integer', minimum: 1, maximum: 16 },
            cols: { type: 'integer', minimum: 1, maximum: 16 },
            scale: { type: 'string', maxLength: 32 },
          },
        } },
        theme: { enum: ['paper', 'mist', 'dark'] }, heading: { type: 'string', maxLength: 16384 },
        margin: { type: 'number', minimum: 0 }, background: { type: 'boolean' },
        caption: { type: 'string', maxLength: 16384 }, note: { type: 'string', maxLength: 16384 },
        label: { type: 'string', maxLength: 16384 }, description: { type: 'string', maxLength: 16384 },
      },
    },
    bindings: { type: 'object', maxProperties: 64, propertyNames: { pattern: '^[A-Za-z_][A-Za-z0-9_]*$' }, additionalProperties: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$' } },
    semanticIds: { type: 'object', maxProperties: 3000, additionalProperties: { type: 'string', maxLength: 2048 } },
  },
} as const;

const operations = new Set(['rect', 'ellipse', 'text', 'math', 'line', 'arrow', 'path', 'space',
  'row', 'column', 'grid', 'stack', 'overlay', 'box', 'group', 'merge', 'arrange',
  'map', 'repeat', 'use', 'transform', 'place', 'connect']);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Check the DSL tree shape on import. Field expressions and component arguments
 * are checked by the bounded composition compiler before a scene is used. */
export function validCompositionTree(dsl: Record<string, Json>): boolean {
  let work = 0;
  function visit(value: unknown, depth: number): boolean {
    if (++work > 20000 || depth > 48 || !object(value)) return false;
    const ops = Object.keys(value).filter(k => !['id', 'when', 'args', 'as', 'count', 'value', 'body', 'index', 'key'].includes(k));
    // A repeat or map carries its body beside the operation.
    if (ops.length !== 1 || !operations.has(ops[0])) return false;
    const op = ops[0];
    const props = value[op];
    if (op === 'map' || op === 'repeat') {
      const body = value.body ?? (object(props) ? props.body : undefined);
      return visit(body, depth + 1);
    }
    if (op === 'use') return typeof props === 'string';
    if (!object(props)) return false;
    if (props.children !== undefined) {
      const children = Array.isArray(props.children) ? props.children : [props.children];
      if (!children.every(child => visit(child, depth + 1))) return false;
    }
    if (props.child !== undefined && !visit(props.child, depth + 1)) return false;
    return true;
  }
  if (!visit(dsl.root ?? dsl.body, 1)) return false;
  if (object(dsl.define)) for (const def of Object.values(dsl.define))
    if (!object(def) || !visit(def.body, 1)) return false;
  return true;
}
