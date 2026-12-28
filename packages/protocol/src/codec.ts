import { isMap, isNode, isSeq, parseDocument, visit, type Document as YamlDocument } from 'yaml';
import { stringify } from 'yaml';
import { ID_PATTERN, MAX_DOCUMENT_BYTES, SCHEMA_VERSION, type Json, type RcpDocument } from './types';
import { assertValidDocument, findUnsafeValue, validateDocument, type ValidateOptions } from './validate';

export class UnsafeImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeImportError';
  }
}

export class UnsupportedVersionError extends Error {
  constructor(public readonly version: string, public readonly raw: unknown) {
    super(`Unsupported RCP schemaVersion "${version}"; expected major 0 (0.1.0). Export the preserved original to round-trip.`);
    this.name = 'UnsupportedVersionError';
  }
}

export function stableClone<T>(value: T): T {
  return structuredClone(value);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

export function canonicalJson(doc: RcpDocument): string {
  return JSON.stringify(sortKeys(doc));
}

export function parseYamlSafe(text: string): unknown {
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes > MAX_DOCUMENT_BYTES) throw new UnsafeImportError(`Input exceeds 5MB limit (${bytes} bytes)`);
  let doc: YamlDocument.Parsed;
  try {
    doc = parseDocument(text, { version: '1.2', strict: true, uniqueKeys: true });
  } catch (e) {
    throw new UnsafeImportError(`Invalid YAML syntax: ${(e as Error).message}`);
  }
  if (doc.errors.length) throw new UnsafeImportError(doc.errors.map(e => e.message).join('; '));
  const SAFE_YAML_TAGS = new Set([
    '!',
    'tag:yaml.org,2002:str', 'tag:yaml.org,2002:int', 'tag:yaml.org,2002:float',
    'tag:yaml.org,2002:bool', 'tag:yaml.org,2002:null',
    'tag:yaml.org,2002:seq', 'tag:yaml.org,2002:map',
  ]);
  let customTag: string | null = null;
  visit(doc, {
    Node(_key, node) {
      if (isNode(node) && node.tag && !SAFE_YAML_TAGS.has(node.tag)) {
        customTag = node.tag;
        return visit.BREAK;
      }
      return undefined;
    },
  });
  if (customTag) throw new UnsafeImportError(`Custom or unsafe YAML tags are forbidden: ${customTag}`);

  // Count AST depth before materializing aliases.
  let astDepth = 0;
  function measure(n: unknown, depth: number) {
    astDepth = Math.max(astDepth, depth);
    if (astDepth > 40) return;
    if (isMap(n)) for (const item of n.items) measure(item.value, depth + 1);
    else if (isSeq(n)) for (const item of n.items) measure(item, depth + 1);
  }
  measure(doc.contents, 1);
  if (astDepth > 40) throw new UnsafeImportError(`YAML structure depth exceeds 40 (got >${astDepth})`);

  let value: unknown;
  try {
    value = doc.toJS({ maxAliasCount: 50, mapAsMap: false });
  } catch (e) {
    throw new UnsafeImportError(`YAML alias/materialization limit exceeded: ${(e as Error).message}`);
  }
  // YAML aliases may share an object in memory. Materialize them as independent
  // JSON values before applying the strict document graph checks.
  let expanded: string;
  try { expanded = JSON.stringify(value); }
  catch (e) { throw new UnsafeImportError(`Invalid YAML reference graph: ${(e as Error).message}`); }
  if (new TextEncoder().encode(expanded).byteLength > MAX_DOCUMENT_BYTES) throw new UnsafeImportError('Expanded YAML exceeds 5MB limit');
  value = JSON.parse(expanded);
  const unsafe = findUnsafeValue(value, 40);
  if (unsafe) throw new UnsafeImportError(unsafe);
  return value;
}

export function serializeYaml(doc: RcpDocument): string {
  return stringify(doc, { version: '1.2', lineWidth: 100, sortMapEntries: true });
}

export function exportMarkdown(doc: RcpDocument): string {
  const visible = Object.values(doc.nodes).filter(n => !n.hidden).sort((a, b) => a.z - b.z);
  const lines = [
    `# ${doc.title}`,
    '',
    `> Rivulet Canvas \`${doc.schemaVersion}\` · document \`${doc.id}\` · revision ${doc.revision} · ${visible.length} objects`,
    '',
    '## Objects',
    '',
  ];
  for (const node of visible.slice(0, 500)) {
    const label = typeof node.props.label === 'string' ? node.props.label
      : typeof node.props.text === 'string' ? node.props.text
      : node.type;
    const clean = label.replace(/\s+/g, ' ').slice(0, 160);
    lines.push(`- \`${node.id}\` **${clean}** (${node.type}) at (${Math.round(node.transform.x)}, ${Math.round(node.transform.y)})`);
  }
  if (visible.length > 500) lines.push(`- … and ${visible.length - 500} more objects`);
  const annotations = Object.values(doc.annotations).filter(a => !a.resolved);
  if (annotations.length) {
    lines.push('', '## Open annotations', '');
    for (const a of annotations.slice(0, 200)) {
      lines.push(`- ${a.text.replace(/\s+/g, ' ').slice(0, 240)} (author: ${a.authorId}${a.targetId ? `, target: \`${a.targetId}\`` : a.originalTargetId ? `, orphaned from \`${a.originalTargetId}\`` : ''})`);
    }
  }
  lines.push('', '## Canonical document (Rivulet Canvas YAML)', '', '```rivulet-canvas', serializeYaml(doc).trimEnd(), '```', '');
  return lines.join('\n');
}

export function extractImportPayload(text: string): { format: 'json' | 'yaml'; payload: unknown } {
  if (typeof text !== 'string' || text.length === 0) throw new UnsafeImportError('Import input is empty');
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes > MAX_DOCUMENT_BYTES) throw new UnsafeImportError(`Input exceeds 5MB limit (${bytes} bytes)`);
  const trimmedInput = text.trim();
  // Newline-free portable token survives single-line plain-text inputs and Markdown-stripped transports.
  // Raw JSON objects/arrays take precedence so embedded labels never shadow the payload.
  const tokenMatch = !trimmedInput.startsWith('{') && !trimmedInput.startsWith('[') ? text.match(/RCPCTX1:([A-Za-z0-9_-]+)/) : null;
  if (tokenMatch) {
    try {
      const token = tokenMatch[1];
      const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - token.length % 4) % 4);
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const jsonText = new TextDecoder().decode(bytes);
      if (new TextEncoder().encode(jsonText).byteLength > MAX_DOCUMENT_BYTES) throw new UnsafeImportError('Decoded context token exceeds 5MB limit');
      const parsed: unknown = JSON.parse(jsonText);
      const unsafe = findUnsafeValue(parsed, 40);
      if (unsafe) throw new UnsafeImportError(unsafe);
      return { format: 'json', payload: parsed };
    } catch (e) {
      if (e instanceof UnsafeImportError) throw e;
      throw new UnsafeImportError(`Invalid portable context token: ${(e as Error).message}`);
    }
  }
  const fenced = text.match(/```rivulet-canvas[^\n]*\n([\s\S]*?)\n```/) ?? text.match(/```(?:yaml|yml|json)\n([\s\S]*?)\n```/);
  const candidate = fenced ? fenced[1] : text.trim();
  const trimmed = candidate.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const unsafe = findUnsafeValue(parsed, 40);
      if (unsafe) throw new UnsafeImportError(unsafe);
      return { format: 'json', payload: parsed };
    } catch (e) {
      if (e instanceof UnsafeImportError) throw e;
      throw new UnsafeImportError(`Invalid JSON: ${(e as Error).message}`);
    }
  }
  return { format: 'yaml', payload: parseYamlSafe(candidate) };
}

export type MigrationStep = { from: string; to: string; migrate: (input: RcpDocument) => RcpDocument };
const migrations: MigrationStep[] = [
  {
    from: '0.0.0',
    to: '0.1.0',
    migrate: input => ({ ...input, schemaVersion: '0.1.0' }),
  },
];

export interface MigrationResult {
  document: RcpDocument;
  backup: unknown;
  applied: string[];
}

export function migrateDocument(raw: unknown, options?: ValidateOptions): MigrationResult {
  if (!raw || typeof raw !== 'object') throw new UnsafeImportError('Root document must be a mapping/object');
  const version = (raw as Record<string, unknown>).schemaVersion;
  if (typeof version !== 'string') throw new UnsafeImportError('schemaVersion is required');
  const major = Number(version.split('.')[0]);
  if (!Number.isInteger(major) || major !== 0) throw new UnsupportedVersionError(version, stableClone(raw));
  const backup = stableClone(raw);
  let current = stableClone(raw) as RcpDocument;
  const applied: string[] = [];
  const targetVersion = options && (options as { targetVersion?: string }).targetVersion || SCHEMA_VERSION;
  let guard = 0;
  while (current.schemaVersion !== targetVersion && guard++ < 20) {
    const step = migrations.find(m => m.from === current.schemaVersion);
    if (!step) throw new UnsupportedVersionError(current.schemaVersion, backup);
    const next = step.migrate(stableClone(current));
    if (JSON.stringify(next) === JSON.stringify(current) && step.from === step.to) throw new Error('Migration cycle');
    current = next;
    applied.push(`${step.from}->${step.to}`);
  }
  if (current.schemaVersion !== SCHEMA_VERSION) throw new UnsupportedVersionError(current.schemaVersion, backup);
  assertValidDocument(current, options);
  return { document: current, backup, applied };
}

export function parseAndValidateImport(text: string, options?: ValidateOptions): { document: RcpDocument; applied: string[] } {
  const { payload } = extractImportPayload(text);
  const migrated = migrateDocument(payload, options);
  return { document: migrated.document, applied: migrated.applied };
}

export function createEmptyDocument(title: string, id = `doc-${Math.random().toString(36).slice(2, 10)}`): RcpDocument {
  const docId = ID_PATTERN.test(id) ? id : `doc-${Math.random().toString(36).slice(2, 10)}`;
  const now = new Date().toISOString();
  return {
    schemaVersion: '0.1.0',
    id: docId,
    title,
    revision: 0,
    nodes: {},
    edges: {},
    variables: {},
    computations: {},
    annotations: {},
    assets: {},
    sources: {},
    theme: { preset: 'mist', overrides: {} },
    metadata: { createdAt: now, updatedAt: now },
  };
}

export { validateDocument };
export type { Json };
