import { describe, expect, it } from 'vitest';
import {
  canonicalJson, createEmptyDocument, exportMarkdown, migrateDocument, parseAndValidateImport,
  parseYamlSafe, serializeYaml, validateDocument, UnsupportedVersionError, UnsafeImportError,
} from '@rcp/protocol';
import { TEMPLATES, buildTemplate } from '@rcp/components';

describe('RCP protocol', () => {
  it('round-trips every template through canonical JSON, YAML and Markdown', () => {
    for (const tpl of TEMPLATES) {
      const doc = buildTemplate(tpl.id);
      expect(validateDocument(doc).errors).toEqual([]);
      expect(JSON.parse(canonicalJson(doc))).toEqual(doc);
      const fromYaml = parseAndValidateImport(serializeYaml(doc));
      expect(fromYaml.document).toEqual(doc);
      const md = exportMarkdown(doc);
      expect(md).toContain('```rivulet-canvas');
      expect(parseAndValidateImport(md).document).toEqual(doc);
    }
  });

  it('creates an empty document with deterministic schema version', () => {
    const doc = createEmptyDocument('Empty');
    expect(doc.schemaVersion).toBe('0.1.0');
    expect(doc.revision).toBe(0);
    expect(validateDocument(doc).valid).toBe(true);
  });

  it('rejects additional properties, unsafe IDs, NaN and dangerous keys', () => {
    const doc = createEmptyDocument('Bad');
    const extra = { ...doc, unexpectedField: 1 };
    expect(validateDocument(extra).valid).toBe(false);
    const badId = { ...doc, nodes: { '../evil': Object.values(doc.nodes)[0] } };
    expect(validateDocument(badId).valid).toBe(false);
    const nan = { ...doc, nodes: { 'n-1': { ...Object.values(doc.nodes)[0], transform: { x: NaN, y: 0, width: 10, height: 10, rotation: 0 } } } };
    expect(validateDocument(nan).valid).toBe(false);
  });

  it('rejects custom YAML tags and alias bombs', () => {
    expect(() => parseYamlSafe('!!js/function "function(){}"')).toThrow(UnsafeImportError);
    expect(() => parseYamlSafe('a: &a [1, 2]\nb: [*a, *a]')).not.toThrow();
  });

  it('rejects malformed semantic fields before semantic traversal', () => {
    const base = createEmptyDocument('malformed');
    const node = {
      id: 'n1', type: 'primitive.rect', componentVersion: 1, parentId: null,
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      z: 1, locked: false, hidden: false, props: {}, style: {}, bindings: {}, sourceIds: [],
    };
    const withNode = (overrides: Record<string, unknown>) => ({
      ...base,
      nodes: { n1: { ...node, ...overrides } },
    });
    const missingSources = { ...withNode({ sourceIds: ['src1'] }), sources: undefined };
    const invalidFixtures: unknown[] = [
      withNode({ bindings: { fill: 7 } }),
      withNode({ sourceIds: 'src1' }),
      missingSources,
      { ...base, computations: { c1: { id: 'c1', op: 'sum', inputs: {}, outputs: {} } } },
      JSON.parse('{"schemaVersion":"0.1.0","id":"bad","title":"bad","revision":0,"nodes":{"__proto__":{}},"edges":{},"variables":{},"computations":{},"annotations":{},"assets":{},"sources":{},"theme":{"preset":"mist","overrides":{}},"metadata":{"createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z"}}'),
    ];
    for (const fixture of invalidFixtures) {
      expect(() => validateDocument(fixture)).not.toThrow();
      expect(validateDocument(fixture).valid).toBe(false);
    }
  });

  it('bounds hostile object graphs before schema and semantic validation', () => {
    const tooDeep = createEmptyDocument('deep') as unknown as Record<string, unknown>;
    let cursor: Record<string, unknown> = {};
    tooDeep.nodes = { n1: { props: cursor } };
    for (let i = 0; i < 50; i++) {
      const next: Record<string, unknown> = {};
      cursor.child = next;
      cursor = next;
    }
    expect(() => validateDocument(tooDeep)).not.toThrow();
    expect(validateDocument(tooDeep).valid).toBe(false);

    const base = createEmptyDocument('bounded');
    const node = {
      id: 'n1', type: 'primitive.rect', componentVersion: 1, parentId: null,
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      z: 1, locked: false, hidden: false, props: {}, style: {}, bindings: {}, sourceIds: [],
    };
    const oversized = { ...base, nodes: { n1: { ...node, props: {
      a: 'a'.repeat(1_900_000), b: 'b'.repeat(1_900_000), c: 'c'.repeat(1_900_000),
    } } } };
    expect(validateDocument(oversized).errors.some(issue => issue.keyword === 'security')).toBe(true);

    const tooManyObjects = { ...base, nodes: { n1: { ...node, props: { items: Array.from({ length: 100_001 }, () => ({})) } } } };
    expect(validateDocument(tooManyObjects).errors.some(issue => issue.keyword === 'security')).toBe(true);
  });

  it('rejects unsupported major versions in migration', () => {
    expect(() => migrateDocument({ schemaVersion: '9.0.0', id: 'x' })).toThrow(UnsupportedVersionError);
    const res = migrateDocument(createEmptyDocument('ok'));
    expect(res.applied).toEqual([]);
    expect(res.document.schemaVersion).toBe('0.1.0');
  });
});
