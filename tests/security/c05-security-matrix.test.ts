import { describe, expect, it } from 'vitest';
import { createEmptyDocument, parseAndValidateImport, parseYamlSafe, validateDocument, UnsafeImportError, type RcpDocument } from '@rcp/protocol';
import { applyPatchOperations } from '@rcp/core';
import { buildPlan, parseExpression } from '@rcp/runtime';
import { getPorts } from '@rcp/components';
import { unpackRcanvas } from '@rcp/clipboard';
import { createBridge } from '@rcp/bridge';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';

function validDoc(): RcpDocument {
  const doc = createEmptyDocument('C05 base', 'doc-c05-base');
  doc.nodes.n1 = { id: 'n1', type: 'primitive.rect', componentVersion: 1, parentId: null, transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 }, z: 1, locked: false, hidden: false, props: { label: 'A' }, style: {}, bindings: {}, sourceIds: [] };
  return doc;
}

describe('C05 structured security matrix: schema, DAG, JS hazards, YAML and ZIP bombs', () => {
  it('rejects invalid bindings, undeclared/duplicate computation outputs and missing edge ports without throwing', () => {
    const badBinding = validDoc();
    badBinding.nodes.n1.bindings.value = 'missing_var';
    const r1 = validateDocument(badBinding, { getPorts });
    expect(r1.valid).toBe(false);
    expect(r1.errors.some(e => e.path.includes('/bindings/'))).toBe(true);

    const undeclaredOut = validDoc();
    undeclaredOut.variables.v1 = { type: 'number', value: 1 };
    undeclaredOut.computations.c1 = { id: 'c1', op: 'math.expression', inputs: { expression: '1' }, outputs: ['ghost_out'] };
    expect(validateDocument(undeclaredOut, { getPorts }).errors.some(e => e.path.includes('/outputs'))).toBe(true);

    const dupProducer = validDoc();
    dupProducer.variables.v1 = { type: 'number', value: 1 };
    dupProducer.computations.c1 = { id: 'c1', op: 'math.expression', inputs: { expression: '1' }, outputs: ['v1'] };
    dupProducer.computations.c2 = { id: 'c2', op: 'math.expression', inputs: { expression: '2' }, outputs: ['v1'] };
    expect(validateDocument(dupProducer, { getPorts }).errors.some(e => e.message.includes('single producer'))).toBe(true);

    const badPort = validDoc();
    badPort.nodes.n2 = { ...structuredClone(badPort.nodes.n1), id: 'n2' };
    badPort.edges.e1 = { id: 'e1', source: { nodeId: 'n1', portId: 'not-a-real-port-xyz' }, target: { nodeId: 'n2', portId: 'in' }, kind: 'data', props: {} };
    expect(validateDocument(badPort, { getPorts }).errors.some(e => e.path.endsWith('/portId'))).toBe(true);
  });

  it('rejects DAG cycles in engine commits and bridge HTTP 400 (not 500/crash) including raw JSON 1e400 patch values, without partial mutation', async () => {
    const doc = validDoc();
    doc.variables.a = { type: 'number', value: 1 };
    doc.variables.b = { type: 'number', value: 2 };
    doc.computations.ca = { id: 'ca', op: 'math.expression', inputs: { expression: 'b + 1' }, outputs: ['a'] };
    doc.computations.cb = { id: 'cb', op: 'math.expression', inputs: { expression: 'a + 1' }, outputs: ['b'] };
    expect(() => buildPlan(doc)).toThrow(/DAG cycle/);

    const dir = await mkdtemp(path.join(tmpdir(), 'rcp-c05-'));
    const token = randomBytes(32).toString('hex');
    const bridge = await createBridge({ storeDir: dir, token });
    try {
      const seed = validDoc();
      const createRes = await fetch(`${bridge.url}/v1/documents`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ document: seed }) });
      expect(createRes.status).toBe(201);

      const postRaw = (route: string, raw: string) => fetch(`${bridge.url}${route}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: raw });
      const cyclePatch = JSON.stringify({ id: 'cyc1', documentId: seed.id, baseRevision: 0, actorId: 'local-user', origin: 'user', operations: [
        { op: 'add', path: '/variables/aa', value: { type: 'number', value: 1 } },
        { op: 'add', path: '/variables/bb', value: { type: 'number', value: 1 } },
        { op: 'add', path: '/computations/ca', value: { id: 'ca', op: 'math.expression', inputs: { expression: 'bb + 1' }, outputs: ['aa'] } },
        { op: 'add', path: '/computations/cb', value: { id: 'cb', op: 'math.expression', inputs: { expression: 'aa + 1' }, outputs: ['bb'] } },
      ] });
      const cycHttp = await postRaw(`/v1/documents/${seed.id}/transactions`, cyclePatch);
      expect(cycHttp.status).toBe(400);
      const cycBody = await cycHttp.json() as { status: string; code: string };
      expect(cycBody.status).toBe('rejected');
      expect(cycBody.code).toBe('CYCLE_DETECTED');

      // Raw JSON 1e400 (Infinity after JSON.parse) in transform width must return HTTP 400 structured rejection, never 500.
      const infPatch = `{"id":"inf1","documentId":"${seed.id}","baseRevision":0,"actorId":"local-user","origin":"user","operations":[{"op":"replace","path":"/nodes/n1/transform/width","value":1e400}]}`;
      const infHttp = await postRaw(`/v1/documents/${seed.id}/transactions`, infPatch);
      expect(infHttp.status).toBe(400);
      expect((await infHttp.json()).status).toBe('rejected');

      // Server still healthy and document untouched at revision 0.
      expect((await (await fetch(`${bridge.url}/v1/health`, { headers: { Authorization: `Bearer ${token}` } })).json()).status).toBe('ready');
      const snap = await (await fetch(`${bridge.url}/v1/documents/${seed.id}`, { headers: { Authorization: `Bearer ${token}` } })).json() as RcpDocument;
      expect(snap.revision).toBe(0);
      expect(snap.nodes.n1.transform.width).toBe(100);
    } finally {
      await bridge.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects getters/accessors without invoking them (spy flag stays 0), proxies that throw, deep objects and non-plain prototypes', () => {
    let getterCalls = 0;
    const evilProps: Record<string, unknown> = {};
    Object.defineProperty(evilProps, 'label', { enumerable: true, get() { getterCalls++; return 'leaked'; } });
    const doc = validDoc();
    doc.nodes.n1.props = evilProps as never;
    const res = validateDocument(doc);
    expect(res.valid).toBe(false);
    expect(getterCalls).toBe(0);
    expect(res.errors[0].keyword).toBe('security');

    // Array index getter must not run either.
    let arrayGetterCalls = 0;
    const arr: unknown[] = [1];
    Object.defineProperty(arr, '0', { get() { arrayGetterCalls++; return 2; } });
    const rArr = validateDocument({ ...validDoc(), metadata: { ...validDoc().metadata, extra: arr } });
    expect(rArr.valid).toBe(false);
    expect(arrayGetterCalls).toBe(0);

    // Proxy with throwing ownKeys trap -> validateDocument catches internally and returns structured invalid result.
    const hostileProxy = new Proxy({}, { ownKeys() { throw new Error('ownKeys trap exploded'); } });
    const proxied = { ...validDoc(), metadata: { ...validDoc().metadata, description: hostileProxy } };
    let result: ReturnType<typeof validateDocument> | undefined;
    expect(() => { result = validateDocument(proxied); }).not.toThrow();
    expect(result!.valid).toBe(false);
    expect(result!.errors[0].keyword).toBe('security');

    // Depth > 40 rejected, depth <= 20 safe values accepted by findUnsafeValue via validateDocument props.
    const deep: Record<string, unknown> = { leaf: 1 };
    let cur: Record<string, unknown> = deep;
    for (let i = 0; i < 45; i++) { const next: Record<string, unknown> = { child: cur }; cur = next; }
    const dDoc = validDoc();
    dDoc.nodes.n1.props = cur as never;
    const dRes = validateDocument(dDoc);
    expect(dRes.valid).toBe(false);
    expect(dRes.errors[0].message).toContain('depth');

    // Non-plain prototypes (class instance / Date / Map) rejected.
    class CustomBox { value = 1; }
    const pDoc = validDoc();
    pDoc.nodes.n1.props = { box: new CustomBox() } as never;
    expect(validateDocument(pDoc).valid).toBe(false);

    // Shared object reference (non-tree JSON graph) rejected cleanly.
    const shared = { a: 1 };
    const sDoc = validDoc();
    sDoc.nodes.n1.props = { first: shared, second: shared } as never;
    expect(validateDocument(sDoc).valid).toBe(false);
  });

  it('rejects __proto__, constructor and prototype keys without polluting prototypes, and rejects non-finite numbers including JSON 1e400', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const json = JSON.stringify({ id: 'n1', type: 'primitive.rect', transform: {} }) + '';
      const payloadObj = JSON.parse(`{"nodes":{"n1":{"props":{${JSON.stringify(key)}:{"polluted":"yes"}}}}}`) as { nodes: { n1: { props: Record<string, unknown> } } };
      void json;
      const doc = validDoc();
      doc.nodes.n1.props = payloadObj.nodes.n1.props as never;
      const r = validateDocument(doc);
      expect(r.valid).toBe(false);
      expect(r.errors[0].message).toContain('dangerous key');
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    for (const bad of [NaN, Infinity, -Infinity]) {
      const doc = validDoc();
      doc.nodes.n1.transform.x = bad;
      expect(validateDocument(doc).valid).toBe(false);
    }
    // JSON 1e400 overflows IEEE-754 to Infinity; parser + unsafe-value check must reject.
    const raw = JSON.stringify({ schemaVersion: '0.1.0' }).replace('"0.1.0"', '1e400');
    expect(JSON.parse('{"x":1e400}').x).toBe(Infinity);
    const overflowDoc = `{"schemaVersion":"0.1.0","id":"d","title":"t","revision":1e400,"nodes":{},"edges":{},"variables":{},"computations":{},"annotations":{},"assets":{},"sources":{},"theme":{"preset":"mist","overrides":{}},"metadata":{"createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z"}}`;
    expect(() => parseAndValidateImport(overflowDoc)).toThrow();
    expect(() => parseAndValidateImport(raw)).toThrow();
    expect(() => parseExpression('1e400')).toThrow();

    // Patch path traversal and mutation to protected paths rejected structurally by applyPatchOperations.
    for (const path of ['/nodes/n1/props/__proto__/polluted', '/__proto__/x', '/constructor/prototype/x']) {
      expect(() => applyPatchOperations(validDoc(), [{ op: 'add', path, value: { x: 1 } }])).toThrow();
    }
  });

  it('rejects YAML alias bombs, self-referential YAML graphs, custom tags and deep YAML with UnsafeImportError or safe errors', () => {
    // Classic billion-laughs nested alias expansion (levels multiply far past maxAliasCount=50).
    const bomb = [
      'a: &a ["x", "x", "x", "x", "x", "x", "x", "x", "x", "x"]',
      'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
      'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]',
      'd: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]',
      'e: &e [*d, *d, *d, *d, *d, *d, *d, *d, *d, *d]',
    ].join('\n');
    expect(() => parseYamlSafe(bomb)).toThrow(UnsafeImportError);

    // Self-referential alias graph must be caught and wrapped, never leak a raw uncaught TypeError or hang.
    for (const selfYaml of ['x: &x [*x]\n', '&a\na: *a\n']) {
      let threwSafe = false;
      try { parseYamlSafe(selfYaml); } catch (e) {
        expect(e).toBeInstanceOf(UnsafeImportError);
        threwSafe = true;
      }
      expect(threwSafe).toBe(true);
    }
    expect(() => parseYamlSafe('x: !!js/function "return 1"')).toThrow(UnsafeImportError);
    expect(() => parseYamlSafe('x: ' + '['.repeat(60) + '1' + ']'.repeat(60))).toThrow(UnsafeImportError);
  });

  it('rejects multi-entry zip bombs inside unzip filter budget, >1024 entries, bad manifests and invalid embedded documents', async () => {
    // 15 entries x 8 MiB zeros = 120 MiB uncompressed (> 100 MiB budget) yet compressed archive is tiny.
    const entryMap: Record<string, Uint8Array> = {};
    const bigChunk = new Uint8Array(8 * 1024 * 1024); // all zeros compresses to ~8 KiB
    for (let i = 0; i < 15; i++) entryMap[`assets/${String(i).padStart(64, '0')}.bin`] = bigChunk;
    const zipBomb = zipSync(entryMap, { level: 9 });
    expect(zipBomb.byteLength).toBeLessThan(2 * 1024 * 1024);
    const t0 = performance.now();
    await expect(unpackRcanvas(zipBomb)).rejects.toThrow(/zip bomb|size exceeds|Invalid ZIP archive/i);
    expect(performance.now() - t0).toBeLessThan(10000);

    // Entry count > MAX_ENTRIES (1024): 1030 tiny entries.
    const many: Record<string, Uint8Array> = { 'manifest.json': strToU8('{}') };
    for (let i = 0; i < 1030; i++) many[`assets/${String(i).padStart(64, '0')}.bin`] = strToU8('x');
    await expect(unpackRcanvas(zipSync(many))).rejects.toThrow(/1024 entries|Invalid ZIP archive/);

    // Malformed manifest JSON.
    await expect(unpackRcanvas(zipSync({ 'manifest.json': strToU8('{not-json') }))).rejects.toThrow(/Invalid manifest JSON/);

    // Wrong manifest format.
    await expect(unpackRcanvas(zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'evil', version: '0.1.0', document: validDoc(), assets: [] })) }))).rejects.toThrow(/Unsupported asset pack format/);

    // Structurally valid wrapper with invalid embedded document (non-finite number / missing required fields).
    const badDoc = JSON.parse(JSON.stringify(validDoc())) as RcpDocument;
    badDoc.nodes.n1.transform.width = -50; // invalid width schema check
    await expect(unpackRcanvas(zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'rivulet-canvas-asset-pack', version: '0.1.0', document: badDoc, assets: [] })) }))).rejects.toThrow(/invalid RCP document|manifest/i);
  });
});
