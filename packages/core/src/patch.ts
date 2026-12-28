import { enablePatches, produceWithPatches, type Patch } from 'immer';
import { DANGEROUS_KEYS, ID_PATTERN, isPatchOperation, type Json, type PatchOperation, type RcpDocument, type ValidationIssue } from '@rcp/protocol';

enablePatches();

export class PatchApplyError extends Error {
  constructor(message: string, public readonly code = 'INVALID_PATCH', public readonly path?: string) {
    super(message);
    this.name = 'PatchApplyError';
  }
}

const ROOT_FIELDS = new Set(['title', 'metadata', 'nodes', 'edges', 'variables', 'computations', 'annotations', 'assets', 'sources', 'theme']);
const NODE_FIELDS = new Set(['type', 'componentVersion', 'parentId', 'transform', 'z', 'locked', 'hidden', 'props', 'style', 'bindings', 'sourceIds']);
const COLLECTIONS = new Set(['nodes', 'edges', 'variables', 'computations', 'annotations', 'assets', 'sources']);

export function parsePointer(path: string): string[] {
  if (!path || !path.startsWith('/')) throw new PatchApplyError(`JSON pointer must start with "/": ${path}`, 'PATH_WHITELIST');
  const parts = path.slice(1).split('/').map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (parts.length > 14) throw new PatchApplyError(`Path depth exceeds 14: ${path}`, 'PATH_WHITELIST', path);
  for (const part of parts) {
    if (DANGEROUS_KEYS.has(part)) throw new PatchApplyError(`Dangerous path key "${part}" is forbidden`, 'DANGEROUS_KEY', path);
  }
  return parts;
}

export function pointerOf(parts: (string | number)[]): string {
  return '/' + parts.map(p => String(p).replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
}

export function assertPathAllowed(op: PatchOperation): string[] {
  const parts = parsePointer(op.path);
  const root = parts[0];
  if (!ROOT_FIELDS.has(root)) throw new PatchApplyError(`Root field "${root}" is not patchable`, 'PATH_WHITELIST', op.path);
  if (root === 'metadata') {
    if (parts.length !== 2 || parts[1] !== 'description') throw new PatchApplyError('Only /metadata/description is patchable under metadata', 'PATH_WHITELIST', op.path);
    return parts;
  }
  if (root === 'title') {
    if (parts.length !== 1) throw new PatchApplyError('Only /title itself is patchable', 'PATH_WHITELIST', op.path);
    return parts;
  }
  if (root === 'theme') {
    if (parts.length < 2 || (parts[1] !== 'preset' && parts[1] !== 'overrides')) throw new PatchApplyError('Only theme.preset or theme.overrides is patchable', 'PATH_WHITELIST', op.path);
    return parts;
  }
  if (!COLLECTIONS.has(root) || parts.length < 2) throw new PatchApplyError(`Cannot replace whole collection ${op.path}; target a stable object ID`, 'PATH_WHITELIST', op.path);
  const objId = parts[1];
  if (!ID_PATTERN.test(objId)) throw new PatchApplyError(`Invalid object ID in path: "${objId}"`, 'INVALID_ID', op.path);
  if (root === 'nodes') {
    if (parts.length === 2 && op.op !== 'add' && op.op !== 'remove') throw new PatchApplyError('Replace on a whole node must target a field or use add/remove with explicit full object', 'PATH_WHITELIST', op.path);
    if (parts.length >= 3 && !NODE_FIELDS.has(parts[2])) throw new PatchApplyError(`Node field "${parts[2]}" is not patchable`, 'PATH_WHITELIST', op.path);
  }
  return parts;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function applyOne(draft: Record<string, unknown>, op: PatchOperation): void {
  const parts = parsePointer(op.path);
  let target: unknown = draft;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (target === null || typeof target !== 'object') throw new PatchApplyError(`Cannot traverse non-container at ${pointerOf(parts.slice(0, i + 1))}`, 'PATH_NOT_FOUND', op.path);
    if (Array.isArray(target)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= target.length) throw new PatchApplyError(`Array index out of bounds: ${key}`, 'PATH_OUT_OF_BOUNDS', op.path);
      target = target[idx];
    } else {
      if (!Object.prototype.hasOwnProperty.call(target, key)) throw new PatchApplyError(`Path does not exist: ${pointerOf(parts.slice(0, i + 1))}`, 'PATH_NOT_FOUND', op.path);
      target = (target as Record<string, unknown>)[key];
    }
  }
  const last = parts[parts.length - 1];
  if (target === null || typeof target !== 'object') throw new PatchApplyError(`Target parent is not a container: ${op.path}`, 'PATH_NOT_FOUND', op.path);
  const value = op.op === 'add' || op.op === 'replace' || op.op === 'test' ? structuredClone(op.value as Json) : undefined;

  if (Array.isArray(target)) {
    if (last === '-' && op.op === 'add') {
      target.push(value as never);
      return;
    }
    const idx = Number(last);
    if (!Number.isInteger(idx) || idx < 0 || (op.op === 'add' ? idx > target.length : idx >= target.length)) {
      throw new PatchApplyError(`Array index out of bounds: ${last}`, 'PATH_OUT_OF_BOUNDS', op.path);
    }
    if (op.op === 'add') target.splice(idx, 0, value as never);
    else if (op.op === 'remove') target.splice(idx, 1);
    else if (op.op === 'replace') target[idx] = value as never;
    else if (op.op === 'test' && !deepEqual(target[idx], value)) throw new PatchApplyError('test operation failed', 'TEST_FAILED', op.path);
    return;
  }

  const obj = target as Record<string, unknown>;
  const exists = Object.prototype.hasOwnProperty.call(obj, last);
  if (op.op === 'remove' || op.op === 'replace' || op.op === 'test') {
    if (!exists) throw new PatchApplyError(`Cannot ${op.op} non-existent key "${last}"`, 'PATH_NOT_FOUND', op.path);
  }
  if (op.op === 'add') obj[last] = value;
  else if (op.op === 'replace') obj[last] = value;
  else if (op.op === 'remove') delete obj[last];
  else if (op.op === 'test' && !deepEqual(obj[last], value)) throw new PatchApplyError(`test operation failed at ${op.path}`, 'TEST_FAILED', op.path);
}

export function parseOperations(raw: Json[]): PatchOperation[] {
  const ops: PatchOperation[] = [];
  for (const item of raw) {
    if (!isPatchOperation(item)) throw new PatchApplyError('Invalid RFC6902 operation object');
    assertPathAllowed(item);
    ops.push(item);
  }
  if (ops.length === 0) throw new PatchApplyError('Transaction must contain at least one operation', 'EMPTY_TRANSACTION');
  if (ops.length > 5000) throw new PatchApplyError('Transaction exceeds 5000 operation limit');
  return ops;
}

export interface AppliedPatch {
  document: RcpDocument;
  operations: PatchOperation[];
  inverseOperations: PatchOperation[];
  affectedObjects: string[];
}

function patchesToOps(patches: Patch[]): PatchOperation[] {
  const out: PatchOperation[] = [];
  for (const p of patches) {
    const path = pointerOf(p.path as (string | number)[]);
    if (p.op === 'replace') out.push({ op: 'replace', path, value: structuredClone(p.value) as Json });
    else if (p.op === 'add') out.push({ op: 'add', path, value: structuredClone(p.value) as Json });
    else if (p.op === 'remove') out.push({ op: 'remove', path });
  }
  return out;
}

export function applyPatchOperations(doc: RcpDocument, rawOps: Json[]): AppliedPatch {
  const ops = parseOperations(rawOps);
  const [next, patches, inversePatches] = produceWithPatches(doc, draft => {
    for (const op of ops) applyOne(draft as unknown as Record<string, unknown>, op);
  });
  const affected = new Set<string>();
  for (const op of [...ops, ...patchesToOps(patches)]) {
    const parts = op.path.slice(1).split('/');
    if (COLLECTIONS.has(parts[0]) && parts[1]) affected.add(`${parts[0]}/${parts[1]}`);
    else affected.add(parts[0]);
  }
  return {
    document: next,
    operations: patchesToOps(patches),
    inverseOperations: inversePatches.length ? reverseOrder(patchesToOps(inversePatches), patchesToOps(patches)) : [],
    affectedObjects: [...affected].sort(),
  };
}

// Immer inversePatches are already emitted in reverse-application order; preserve their sequence.
function reverseOrder(inverse: PatchOperation[], _forward: PatchOperation[]): PatchOperation[] {
  return inverse;
}

export interface SemanticChecker {
  (doc: RcpDocument): ValidationIssue[];
}
