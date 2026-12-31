import type { CompositionSource, Json, RcpDocument, Variable } from '@rcp/protocol';
import { recomputeDocument } from '@rcp/runtime';
import { compileComposition } from './compose';

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Bindings map declared DSL vars to existing RCP variable IDs. */
export function compileBoundComposition(raw: unknown, variables: Record<string, Variable>) {
  if (!record(raw)) throw new Error('Composition must be an object');
  const { bindings: rawBindings = {}, ...dsl } = raw;
  if (!record(rawBindings) || Object.keys(rawBindings).length > 64) throw new Error('Invalid composition bindings');
  const bindings: Record<string, string> = {};
  const vars: Record<string, unknown> = { ...(record(dsl.vars) ? dsl.vars : {}) };
  for (const [param, id] of Object.entries(rawBindings)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(param) || !Object.hasOwn(vars, param) ||
      typeof id !== 'string' || !Object.hasOwn(variables, id)) throw new Error(`Invalid composition binding ${param}`);
    const variable = variables[id];
    const v = variable.value;
    if (!(typeof v === 'number' && Number.isFinite(v) && (variable.min === undefined || v >= variable.min) &&
      (variable.max === undefined || v <= variable.max) || typeof v === 'string' || typeof v === 'boolean' ||
      Array.isArray(v) && v.length === 2 && v.every(n => typeof n === 'number' && Number.isFinite(n))))
      throw new Error(`Invalid value for composition binding ${param}`);
    bindings[param] = id;
    vars[param] = v;
  }
  const result = compileComposition({ ...dsl, vars });
  const source: CompositionSource = {
    version: 1, compilerVersion: '1.1.0', dsl: structuredClone(dsl) as Record<string, Json>,
    bindings, semanticIds: result.semanticIds,
  };
  return { ...result, source };
}

/** Rebuild caches after the existing DAG has evaluated. Throwing aborts the enclosing transaction. */
export function recomputeCompositions(doc: RcpDocument): RcpDocument {
  const computed = recomputeDocument(doc);
  if (Object.keys(computed.errors).length) throw new Error(Object.values(computed.errors).join('; '));
  const next = computed.document;
  for (const node of Object.values(next.nodes)) {
    // Bound variables are authoritative. Keep serialized control props in sync
    // for snapshots, alternate renderers and subsequent edits.
    if (node.type.startsWith('control.')) {
      for (const prop of ['value', 'checked']) {
        const variableId = node.bindings[prop];
        if (variableId && next.variables[variableId]) {
          node.props[prop] = structuredClone(next.variables[variableId].value);
        }
      }
    }
    const source = node.props.compositionSource as unknown as CompositionSource | undefined;
    if (!source) continue;
    const result = compileBoundComposition({ ...source.dsl, bindings: source.bindings }, next.variables);
    node.props.scene = result.scene as unknown as Json;
    node.props.compositionSource = result.source as unknown as Json;
    const scale = Math.min(1, 900 / result.scene.width, 1200 / result.scene.height);
    node.transform.width = Math.max(100, Math.round(result.scene.width * scale));
    node.transform.height = Math.max(60, Math.round(result.scene.height * scale));
  }
  return next;
}
