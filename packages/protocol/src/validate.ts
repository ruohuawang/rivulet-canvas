import Ajv2020 from 'ajv/dist/2020.js';
import type { ValidateFunction } from 'ajv';
import { DANGEROUS_KEYS, MAX_DOCUMENT_BYTES, MAX_NODES, type Json, type RcpDocument, type ValidationIssue } from './types';
import { rcpDocumentSchema } from './schema';
import { COMPOSITION_SOURCE_SCHEMA, validCompositionTree } from './composition-source';

export interface ValidateOptions {
  /** If supplied, unknown node types are errors (default: unknown types allowed as read-only placeholders). */
  strictComponents?: boolean;
  knownComponentTypes?: Iterable<string>;
  /** Optional port lookup for registered components; unknown components keep declared generic ports. */
  getPorts?: (type: string) => { id: string; direction: 'in' | 'out' | 'bidirectional' }[] | undefined;
  maxNodes?: number;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
}

let cachedAjv: Ajv2020 | null = null;
let cachedValidate: ValidateFunction | null = null;
let validateSource: ValidateFunction | undefined;

function getValidator(): ValidateFunction {
  if (!cachedValidate) {
    cachedAjv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false, allowUnionTypes: true });
    cachedValidate = cachedAjv.compile(rcpDocumentSchema);
  }
  void cachedAjv;
  return cachedValidate;
}

export function findUnsafeValue(value: unknown, maxDepth = 40): string | null {
  const seen = new WeakSet<object>();
  const encoder = new TextEncoder();
  let valueCount = 0;
  let objectCount = 0;
  let estimatedBytes = 0;
  const maxObjects = 100_000;
  const maxValues = 500_000;
  const maxArrayLength = 100_000;
  const addBytes = (bytes: number): boolean => {
    estimatedBytes += bytes;
    return estimatedBytes > MAX_DOCUMENT_BYTES;
  };
  const stringBytes = (text: string): number => encoder.encode(JSON.stringify(text)).byteLength;

  function walk(v: unknown, depth: number): string | null {
    if (++valueCount > maxValues) return `value count exceeds ${maxValues}`;
    if (v === null) return addBytes(4) ? `document exceeds ${MAX_DOCUMENT_BYTES} byte limit` : null;
    if (typeof v === 'boolean') return addBytes(v ? 4 : 5) ? `document exceeds ${MAX_DOCUMENT_BYTES} byte limit` : null;
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return 'non-finite number (NaN/Infinity is forbidden)';
      return addBytes(JSON.stringify(v).length) ? `document exceeds ${MAX_DOCUMENT_BYTES} byte limit` : null;
    }
    if (typeof v === 'string') {
      if (v.length > 2_000_000) return 'string exceeds size limit';
      return addBytes(stringBytes(v)) ? `document exceeds ${MAX_DOCUMENT_BYTES} byte limit` : null;
    }
    if (typeof v !== 'object') return `unsupported value type "${typeof v}" (JSON required)`;
    if (++objectCount > maxObjects) return `object count exceeds ${maxObjects}`;
    if (depth > maxDepth) return `nesting depth exceeds ${maxDepth}`;
    if (seen.has(v)) return 'cyclic or shared JavaScript reference (not JSON)';
    seen.add(v);

    let err: string | null = null;
    if (Array.isArray(v)) {
      if (v.length > maxArrayLength) return `array exceeds ${maxArrayLength} item limit`;
      if (Object.keys(v).length !== v.length) return 'sparse arrays and non-index properties are forbidden';
      if (addBytes(2 + Math.max(0, v.length - 1))) return `document exceeds ${MAX_DOCUMENT_BYTES} byte limit`;
      for (let i = 0; i < v.length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(v, String(i));
        if (!descriptor || !('value' in descriptor)) return 'sparse arrays and accessor properties are forbidden';
        err = walk(descriptor.value, depth + 1);
        if (err) return err;
      }
    } else {
      const prototype = Object.getPrototypeOf(v);
      if (prototype !== Object.prototype && prototype !== null) return 'non-plain object is not valid JSON';
      const keys = Object.keys(v);
      if (addBytes(2 + Math.max(0, keys.length - 1))) return `document exceeds ${MAX_DOCUMENT_BYTES} byte limit`;
      for (const key of keys) {
        if (DANGEROUS_KEYS.has(key)) return `dangerous key "${key}" is forbidden`;
        if (addBytes(stringBytes(key) + 1)) return `document exceeds ${MAX_DOCUMENT_BYTES} byte limit`;
        const descriptor = Object.getOwnPropertyDescriptor(v, key);
        if (!descriptor || !('value' in descriptor)) return 'accessor properties are forbidden';
        err = walk(descriptor.value, depth + 1);
        if (err) return err;
      }
    }
    return err;
  }

  return walk(value, 0);
}

function variableTypeMatches(type: string, value: Json): boolean {
  switch (type) {
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    case 'vector2': return Array.isArray(value) && value.length === 2 && value.every(v => typeof v === 'number' && Number.isFinite(v));
    case 'array': return Array.isArray(value);
    default: return false;
  }
}

export function validateDocument(doc: unknown, options: ValidateOptions = {}): ValidationResult {
  const errors: ValidationIssue[] = [];
  let unsafe: string | null;
  try {
    unsafe = findUnsafeValue(doc);
  } catch {
    return { valid: false, errors: [{ path: '/', message: 'input could not be safely inspected', keyword: 'security' }] };
  }
  if (unsafe) return { valid: false, errors: [{ path: '/', message: unsafe, keyword: 'security' }] };

  let validate: ValidateFunction;
  try {
    validate = getValidator();
    if (!validate(doc)) {
      for (const err of validate.errors ?? []) {
        const params = err.params as Record<string, unknown>;
        const extra = params.additionalProperty ? ` (${String(params.additionalProperty)})` : '';
        errors.push({ path: err.instancePath || '/', message: `${err.message ?? 'invalid'}${extra}`, keyword: err.keyword });
      }
      // Semantic checks below rely on schema-guaranteed field types and required maps.
      return { valid: false, errors };
    }
  } catch {
    return { valid: false, errors: [{ path: '/', message: 'schema validation could not safely process input', keyword: 'schema' }] };
  }

  const d = doc as RcpDocument;

  const maxNodes = options.maxNodes ?? MAX_NODES;
  const nodeIds = Object.keys(d.nodes);
  if (nodeIds.length > maxNodes) errors.push({ path: '/nodes', message: `node count ${nodeIds.length} exceeds limit ${maxNodes}` });

  for (const [key, node] of Object.entries(d.nodes)) {
    if (!node || typeof node !== 'object') continue;
    if (node.id !== key) errors.push({ path: `/nodes/${key}/id`, message: `node id "${node.id}" must match map key "${key}"` });
    if (node.props.compositionSource !== undefined) {
      validateSource ??= new Ajv2020({ strict: false }).compile(COMPOSITION_SOURCE_SCHEMA);
      if (node.type !== 'diagram.vector' || !validateSource(node.props.compositionSource))
        errors.push({ path: `/nodes/${key}/props/compositionSource`, message: 'Invalid versioned composition source' });
      else {
        const source = node.props.compositionSource as unknown as import('./composition-source').CompositionSource;
        if (!validCompositionTree(source.dsl)) errors.push({ path: `/nodes/${key}/props/compositionSource/dsl`, message: 'Invalid composition tree' });
        for (const id of Object.values(source.bindings))
          if (!d.variables[id]) errors.push({ path: `/nodes/${key}/props/compositionSource/bindings`, message: `Unknown variable "${id}"` });
      }
    }
  }

  // Parent existence and acyclicity.
  for (const [id, node] of Object.entries(d.nodes)) {
    if (!node || typeof node !== 'object') continue;
    if (node.parentId !== null) {
      if (!d.nodes[node.parentId]) {
        errors.push({ path: `/nodes/${id}/parentId`, message: `parent "${node.parentId}" does not exist` });
      } else if (node.parentId === id) {
        errors.push({ path: `/nodes/${id}/parentId`, message: 'node cannot be its own parent' });
      }
    }
    const visited = new Set<string>([id]);
    let cur = node.parentId;
    let guard = 0;
    while (cur && guard++ < 10000) {
      if (visited.has(cur)) {
        errors.push({ path: `/nodes/${id}/parentId`, message: `parent cycle detected at "${cur}"` });
        break;
      }
      visited.add(cur);
      const next = d.nodes[cur];
      cur = next ? next.parentId : null;
    }
  }

  const known = options.knownComponentTypes ? new Set(options.knownComponentTypes) : undefined;
  if (options.strictComponents && known) {
    for (const [id, node] of Object.entries(d.nodes)) {
      if (!known.has(node.type)) errors.push({ path: `/nodes/${id}/type`, message: `unknown component type "${node.type}"` });
    }
  }

  for (const [id, edge] of Object.entries(d.edges ?? {})) {
    if (!edge || typeof edge !== 'object') continue;
    if (edge.id !== id) errors.push({ path: `/edges/${id}/id`, message: `edge id "${edge.id}" must match map key "${id}"` });
    for (const side of ['source', 'target'] as const) {
      const ep = edge[side];
      const targetNode = ep ? d.nodes[ep.nodeId] : undefined;
      if (!ep || !targetNode) {
        errors.push({ path: `/edges/${id}/${side}`, message: `edge ${side} node "${ep?.nodeId}" does not exist` });
      } else if (options.getPorts) {
        const ports = options.getPorts(targetNode.type);
        const port = ports?.find(p => p.id === ep.portId);
        if (ports && !port) {
          errors.push({ path: `/edges/${id}/${side}/portId`, message: `port "${ep.portId}" does not exist on ${targetNode.type}` });
        } else if (port && port.direction !== 'bidirectional' && port.direction !== (side === 'source' ? 'out' : 'in')) {
          errors.push({ path: `/edges/${id}/${side}/portId`, message: `port "${ep.portId}" has the wrong direction` });
        }
      }
    }
  }

  // Variables and single-producer derived variables.
  for (const [key, v] of Object.entries(d.variables ?? {})) {
    if (!v || typeof v !== 'object') continue;
    if (v.value !== undefined && !variableTypeMatches(v.type, v.value)) {
      errors.push({ path: `/variables/${key}/value`, message: `value does not match variable type "${v.type}"` });
    }
    if (v.min !== undefined && v.max !== undefined && v.min > v.max) {
      errors.push({ path: `/variables/${key}`, message: 'variable min exceeds max' });
    }
  }

  const producers = new Map<string, string>();
  for (const [id, comp] of Object.entries(d.computations ?? {})) {
    if (!comp || typeof comp !== 'object') continue;
    if (comp.id !== id) errors.push({ path: `/computations/${id}/id`, message: 'computation id must match map key' });
    for (const out of comp.outputs ?? []) {
      const prev = producers.get(out);
      if (prev) errors.push({ path: `/computations/${id}/outputs`, message: `variable "${out}" already produced by computation "${prev}" (single producer rule)` });
      producers.set(out, id);
      if (!d.variables[out]) errors.push({ path: `/computations/${id}/outputs`, message: `computed output variable "${out}" must be declared in variables` });
    }
  }

  for (const [id, node] of Object.entries(d.nodes)) {
    if (!node || typeof node !== 'object') continue;
    for (const [prop, varRef] of Object.entries(node.bindings ?? {})) {
      const rootVar = varRef.split('.')[0];
      if (!d.variables[rootVar]) {
        errors.push({ path: `/nodes/${id}/bindings/${prop}`, message: `bound variable "${rootVar}" does not exist` });
      }
    }
    for (const sourceId of node.sourceIds ?? []) {
      if (!d.sources[sourceId]) errors.push({ path: `/nodes/${id}/sourceIds`, message: `source "${sourceId}" does not exist` });
    }
  }

  for (const [id, a] of Object.entries(d.annotations ?? {})) {
    if (!a || typeof a !== 'object') continue;
    if (a.id !== id) errors.push({ path: `/annotations/${id}/id`, message: 'annotation id must match map key' });
    if (a.targetId !== null && !d.nodes[a.targetId]) errors.push({ path: `/annotations/${id}/targetId`, message: `annotation target "${a.targetId}" does not exist` });
  }

  for (const [id, asset] of Object.entries(d.assets ?? {})) {
    if (!asset || typeof asset !== 'object') continue;
    if (asset.id !== id) errors.push({ path: `/assets/${id}/id`, message: 'asset id must match map key' });
  }

  return { valid: errors.length === 0, errors };
}

export class RcpValidationError extends Error {
  constructor(public readonly issues: ValidationIssue[], message = 'RCP document validation failed') {
    super(`${message}: ${issues.slice(0, 5).map(i => `${i.path} ${i.message}`).join('; ')}`);
    this.name = 'RcpValidationError';
  }
}

export function assertValidDocument(doc: unknown, options?: ValidateOptions): asserts doc is RcpDocument {
  const res = validateDocument(doc, options);
  if (!res.valid) throw new RcpValidationError(res.errors);
}
