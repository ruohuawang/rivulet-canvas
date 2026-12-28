export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface RcpDocument {
  schemaVersion: '0.1.0';
  id: string;
  title: string;
  revision: number;
  nodes: Record<string, RcpNode>;
  edges: Record<string, RcpEdge>;
  variables: Record<string, Variable>;
  computations: Record<string, Computation>;
  annotations: Record<string, Annotation>;
  assets: Record<string, Asset>;
  sources: Record<string, Source>;
  theme: Theme;
  metadata: { createdAt: string; updatedAt: string; description?: string };
}

export interface RcpNode {
  id: string;
  type: string;
  componentVersion: number;
  parentId: string | null;
  transform: { x: number; y: number; width: number; height: number; rotation: number };
  z: number;
  locked: boolean;
  hidden: boolean;
  props: Record<string, Json>;
  style: Record<string, Json>;
  bindings: Record<string, string>;
  sourceIds: string[];
}

export interface RcpEdge {
  id: string;
  source: { nodeId: string; portId: string };
  target: { nodeId: string; portId: string };
  kind: 'visual' | 'data';
  props: Record<string, Json>;
}

export interface Variable {
  type: 'number' | 'boolean' | 'string' | 'vector2' | 'array';
  value: Json;
  min?: number;
  max?: number;
  step?: number;
}

export interface Computation {
  id: string;
  op: string;
  inputs: Record<string, Json>;
  outputs: string[];
}

export interface Annotation {
  id: string;
  targetId: string | null;
  originalTargetId?: string;
  text: string;
  authorId: string;
  resolved: boolean;
  anchor: { x: number; y: number };
  createdAt: string;
}

export interface Asset {
  id: string;
  mime: string;
  sha256: string;
  size: number;
  ref: string;
}

export interface Source {
  id: string;
  title: string;
  uri?: string;
  retrievedAt?: string;
  notes?: string;
}

export interface Theme {
  preset: 'mist' | 'paper' | 'midnight' | 'blueprint';
  overrides: Record<string, Json>;
}

export interface Camera {
  tx: number;
  ty: number;
  scale: number;
}

export type PatchOperation =
  | { op: 'add'; path: string; value: Json }
  | { op: 'remove'; path: string }
  | { op: 'replace'; path: string; value: Json }
  | { op: 'test'; path: string; value: Json };

export interface Transaction {
  id: string;
  documentId: string;
  baseRevision: number;
  actorId: string;
  origin: 'user' | 'agent' | 'import' | 'system';
  operations: Json[];
}

export interface DocumentEvent {
  eventId: string;
  documentId: string;
  revision: number;
  actor: string;
  kind: string;
  timestamp: string;
  payload: Json;
}

export interface ValidationIssue {
  path: string;
  message: string;
  keyword?: string;
  line?: number;
  column?: number;
}

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const SCHEMA_VERSION = '0.1.0' as const;
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ASSET_PACK_BYTES = 100 * 1024 * 1024;
export const MAX_NODES = 10000;
export const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isJsonValue(value: unknown): value is Json {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    return Object.entries(value).every(([k, v]) => !DANGEROUS_KEYS.has(k) && isJsonValue(v));
  }
  return false;
}

export function isPatchOperation(value: unknown): value is PatchOperation {
  if (!value || typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  if (typeof o.path !== 'string') return false;
  if (o.op === 'remove') return Object.keys(o).every(k => k === 'op' || k === 'path');
  if (o.op === 'add' || o.op === 'replace' || o.op === 'test') {
    return ('value' in o) && isJsonValue(o.value) && Object.keys(o).every(k => k === 'op' || k === 'path' || k === 'value');
  }
  return false;
}
