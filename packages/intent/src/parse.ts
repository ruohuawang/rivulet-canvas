import { isMap, isNode, isSeq, parseDocument, visit } from 'yaml';
import { DANGEROUS_KEYS } from '@rcp/protocol';
import type { Diagnostic } from '@rcp/layout';
import { IntentError, type CompileLimits } from './types';

const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_MAX_DEPTH = 32;
const DEFAULT_MAX_ALIASES = 20;

const SAFE_YAML_TAGS = new Set([
  '!',
  'tag:yaml.org,2002:str', 'tag:yaml.org,2002:int', 'tag:yaml.org,2002:float',
  'tag:yaml.org,2002:bool', 'tag:yaml.org,2002:null',
  'tag:yaml.org,2002:seq', 'tag:yaml.org,2002:map',
]);

function fail(code: string, message: string, hint?: string, path = '/'): never {
  const diagnostics: Diagnostic[] = [{ code, severity: 'error', path, message, ...(hint ? { hint } : {}) }];
  throw new IntentError(message, diagnostics, code);
}

function checkPlainJson(value: unknown, depth: number, maxDepth: number): void {
  if (depth > maxDepth) fail('INTENT_DEPTH', `Input nesting depth exceeds ${maxDepth}`, 'Flatten the DSL structure.');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('INTENT_NON_FINITE', 'Non-finite numbers are not allowed');
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) checkPlainJson(item, depth + 1, maxDepth);
    return;
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) fail('INTENT_UNSAFE_VALUE', 'Only plain JSON objects are allowed');
    for (const [key, item] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(key)) fail('INTENT_UNSAFE_KEY', `Key "${key}" is forbidden`, undefined, `/${key}`);
      checkPlainJson(item, depth + 1, maxDepth);
    }
    return;
  }
  fail('INTENT_UNSAFE_VALUE', `Unsupported value type "${typeof value}"`);
}

/** Parse raw YAML/JSON intent text (or an already-decoded object) without executing anything. */
export function parseIntentInput(input: unknown, limits: CompileLimits = {}): { value: unknown; bytes: number } {
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxDepth = limits.maxYamlDepth ?? DEFAULT_MAX_DEPTH;
  const maxAliases = limits.maxYamlAliases ?? DEFAULT_MAX_ALIASES;

  if (typeof input === 'string') {
    const bytes = new TextEncoder().encode(input).byteLength;
    if (bytes === 0) fail('INTENT_EMPTY', 'Intent input is empty', 'Provide a YAML or JSON intent document.');
    if (bytes > maxBytes) fail('INTENT_TOO_LARGE', `Intent input exceeds ${maxBytes} bytes (${bytes} bytes)`);
    const trimmed = input.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      let parsed: unknown;
      try { parsed = JSON.parse(trimmed); }
      catch (e) { fail('INTENT_INVALID_JSON', `Invalid JSON: ${(e as Error).message}`); }
      checkPlainJson(parsed, 1, maxDepth);
      return { value: parsed, bytes };
    }
    let doc: ReturnType<typeof parseDocument>;
    try {
      doc = parseDocument(input, { version: '1.2', strict: true, uniqueKeys: true });
    } catch (e) {
      fail('INTENT_INVALID_YAML', `Invalid YAML: ${(e as Error).message}`);
    }
    if (doc.errors.length) fail('INTENT_INVALID_YAML', doc.errors.map(e => e.message).join('; '));

    let customTag: string | null = null;
    visit(doc, {
      Node(_key, node) {
        if (isNode(node) && node.tag && !SAFE_YAML_TAGS.has(node.tag)) { customTag = node.tag; return visit.BREAK; }
        return undefined;
      },
    });
    if (customTag) fail('INTENT_UNSAFE_TAG', `Custom or unsafe YAML tags are forbidden: ${customTag}`);

    let astDepth = 0;
    const measure = (n: unknown, depth: number) => {
      astDepth = Math.max(astDepth, depth);
      if (astDepth > maxDepth) return;
      if (isMap(n)) for (const item of n.items) measure(item.value, depth + 1);
      else if (isSeq(n)) for (const item of n.items) measure(item, depth + 1);
    };
    measure(doc.contents, 1);
    if (astDepth > maxDepth) fail('INTENT_DEPTH', `YAML structure depth exceeds ${maxDepth}`);

    let value: unknown;
    try { value = doc.toJS({ maxAliasCount: maxAliases, mapAsMap: false }); }
    catch (e) { fail('INTENT_YAML_ALIAS_LIMIT', `YAML alias/materialization limit exceeded: ${(e as Error).message}`, 'Avoid anchors/aliases or reduce repetition.'); }
    let expanded: string;
    try { expanded = JSON.stringify(value); }
    catch (e) { fail('INTENT_INVALID_YAML', `Invalid YAML reference graph: ${(e as Error).message}`); }
    if (new TextEncoder().encode(expanded).byteLength > maxBytes) fail('INTENT_TOO_LARGE', `Expanded intent input exceeds ${maxBytes} bytes`);
    value = JSON.parse(expanded);
    checkPlainJson(value, 1, maxDepth);
    return { value, bytes };
  }

  if (input === null || typeof input !== 'object') fail('INTENT_INVALID_ROOT', 'Intent input must be an object, YAML text or JSON text');
  let json: string;
  try { json = JSON.stringify(input); }
  catch (e) { fail('INTENT_INVALID_ROOT', `Intent object is not serializable: ${(e as Error).message}`); }
  const bytes = new TextEncoder().encode(json).byteLength;
  if (bytes > maxBytes) fail('INTENT_TOO_LARGE', `Intent input exceeds ${maxBytes} bytes (${bytes} bytes)`);
  const cloned: unknown = JSON.parse(json);
  checkPlainJson(cloned, 1, maxDepth);
  return { value: cloned, bytes };
}
