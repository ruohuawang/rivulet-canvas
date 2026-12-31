import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DocumentEngine } from '@rcp/core';
import { createEmptyDocument, type RcpDocument, type RcpNode } from '@rcp/protocol';
import { registerCanvasRoute } from '../../packages/adapter-deepseek/src/host-route';
import { canvasCapability, clearKeyCache, rotateCapabilityKey } from '../../packages/adapter-deepseek/src/capability';
import { isGrantRevoked, markSessionRevoked, touchGrant } from '../../packages/adapter-deepseek/src/plugin-store';

const previous = process.env.RCP_STORE_DIR;
const previousTtl = process.env.RCP_CAPABILITY_TTL_MS;
let temp = '';
afterEach(() => {
  clearKeyCache();
  if (temp) { rmSync(temp, { recursive: true, force: true }); temp = ''; }
  if (previous === undefined) delete process.env.RCP_STORE_DIR; else process.env.RCP_STORE_DIR = previous;
  if (previousTtl === undefined) delete process.env.RCP_CAPABILITY_TTL_MS; else process.env.RCP_CAPABILITY_TTL_MS = previousTtl;
});

function controlDoc(): RcpDocument {
  const doc = createEmptyDocument('CONFIDENTIAL-DOC-CONTENT');
  doc.variables = {
    rate: { type: 'number', value: 0.5, min: 0, max: 1, step: 0.1 },
    enabled: { type: 'boolean', value: false }, mode: { type: 'string', value: 'A' },
    direction: { type: 'vector2', value: [0, 0] }, output: { type: 'number', value: 1 },
    unbound: { type: 'number', value: 0 }, secret: { type: 'boolean', value: false },
    boundMin: { type: 'number', value: 0 }, boundMax: { type: 'number', value: 1 }, boundStep: { type: 'number', value: 0.1 },
  };
  const node = (id: string, type: string, binding: string, props = {}, prop = 'value', extra: Partial<RcpNode> = {}): RcpNode => ({
    id, type, componentVersion: 1, parentId: null, transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    z: 0, locked: false, hidden: false, props, style: {}, bindings: { [prop]: binding }, sourceIds: [], ...extra,
  });
  doc.nodes = {
    slider: node('slider', 'control.slider', 'rate', { min: 0, max: 1, step: 0.1 }),
    toggle: node('toggle', 'control.switch', 'enabled', {}, 'checked'),
    select: node('select', 'control.select', 'mode', { options: ['A', 'B'] }),
    joy: node('joy', 'control.joystick2d', 'direction', { radius: 54 }),
    derived: node('derived', 'control.slider', 'output'),
    hidden: node('hidden', 'control.switch', 'secret', {}, 'checked', { hidden: true }),
    locked: node('locked', 'control.switch', 'secret', {}, 'checked', { locked: true }),
    boundSlider: node('boundSlider', 'control.slider', 'rate', { step: 0.1 }, 'value',
      { bindings: { value: 'rate', min: 'boundMin', max: 'boundMax', step: 'boundStep' } }),
  };
  doc.computations = { calc: { id: 'calc', op: 'math.expression', inputs: {}, outputs: ['output'] } };
  return doc;
}

async function setup(doc: RcpDocument, session = 'session-a', ttlMs?: string) {
  temp = mkdtempSync(path.join(os.tmpdir(), 'rcp-route-test-'));
  process.env.RCP_STORE_DIR = temp;
  if (ttlMs) process.env.RCP_CAPABILITY_TTL_MS = ttlMs; else delete process.env.RCP_CAPABILITY_TTL_MS;
  clearKeyCache();
  const engine = new DocumentEngine();
  await engine.putInitial(doc);
  let handler!: (request: Request) => Promise<Response>;
  const grants = new Map<string, Set<string>>([[session, new Set([doc.id])]]);
  registerCanvasRoute({ fetch: { register(route) { handler = route.fetch; return () => {}; } } },
    engine, undefined, undefined, grants, new Map());
  const key = canvasCapability(session, doc.id);
  const call = (action: string, opts: { session?: string; id?: string; capability?: string; extra?: Record<string, unknown>; origin?: string } = {}) => {
    const headers: Record<string, string> = {
      'X-Rivulet-Canvas': '1',
      'X-Rivulet-Capability': 'capability' in opts ? (opts.capability ?? '') : key,
      ...(opts.origin ? { Origin: opts.origin, Host: 'localhost' } : {}),
    };
    return handler(new Request('http://localhost/api/rivulet-canvas', {
      method: 'POST', headers,
      body: JSON.stringify({ action, session: opts.session ?? session, id: opts.id ?? doc.id, ...opts.extra }),
    }));
  };
  return { handler, grants, engine, key, call };
}

describe('DSH owner route', () => {
  it('requires a bound capability and validates writable controls before committing', async () => {
    const doc = controlDoc();
    const { engine, grants, call } = await setup(doc);
    expect((await call('read', { capability: '' })).status).toBe(403);
    expect((await call('read', { session: 'session-b' })).status).toBe(403);
    grants.set('session-b', new Set([doc.id]));
    expect((await call('read', { session: 'session-b' })).status).toBe(403);
    expect((await call('share', { session: 'session-b' })).status).toBe(400);
    expect((await call('read')).status).toBe(200);
    for (const [revision, values] of [
      [0, { rate: 0.7 }], [1, { enabled: true }], [2, { mode: 'B' }], [3, { direction: [0.5, -0.25] }],
    ] as const) {
      const response = await call('values', { extra: { revision, values } });
      expect(response.status).toBe(200);
      expect((await response.json()).status).toBe('committed');
    }
    for (const values of [
      { rate: 1.1 }, { rate: 0.35 }, { rate: 'bad' }, { enabled: 1 }, { mode: 'C' },
      { direction: [1, 1] }, { direction: [1, 'bad'] }, { output: 2 }, { unbound: 2 }, { constructor: 1 },
      { secret: true },
    ]) expect((await call('values', { extra: { revision: 4, values } })).status).toBe(400);
    expect(engine.readSync(doc.id)?.revision).toBe(4);
    expect((await (await call('values', { extra: { revision: 0, values: { rate: 0.2 } } })).json()).status).toBe('conflict');
  });

  it('rejects missing/wrong/cross-session/cross-document/expired/rotated capabilities and malformed origins', async () => {
    const doc = controlDoc();
    const { engine, grants, key, call } = await setup(doc, 'session-a', '120000');
    const otherDoc = createEmptyDocument('Other');
    await engine.putInitial(otherDoc);
    expect((await call('read', { capability: null as unknown as string })).status).toBe(403);
    expect((await call('read', { capability: 'wrong-token' })).status).toBe(403);
    expect((await call('read', { capability: key.replace(/^v1/, 'v2') })).status).toBe(403);
    expect((await call('read', { capability: `${key}x` })).status).toBe(403);
    expect((await call('read', { origin: 'http://evil.example' })).status).toBe(403);
    expect((await call('read', { origin: 'http://[::1' })).status).toBe(403); // malformed origin -> clean 403
    expect((await call('read', { origin: 'http://localhost' })).status).toBe(200);
    grants.set('session-b', new Set([doc.id, otherDoc.id]));
    expect((await call('read', { session: 'session-b' })).status).toBe(403); // no capability
    expect((await call('read', { id: otherDoc.id })).status).toBe(403); // cross-session token
    expect((await call('read', { capability: canvasCapability('session-b', doc.id), session: 'session-b' })).status).toBe(200);
    expect((await call('read', { capability: canvasCapability('session-b', doc.id), session: 'session-b', id: otherDoc.id })).status).toBe(403); // cross-document token
    expect((await call('read', { capability: canvasCapability('session-b', otherDoc.id), session: 'session-b', id: otherDoc.id })).status).toBe(200);
    // Use an explicitly expired token so slow Windows ACL operations cannot
    // expire the valid token during the other checks.
    const expired = canvasCapability('session-a', doc.id, Date.now() - 240_000);
    expect((await call('read', { capability: expired })).status).toBe(403);
    // Key rotation invalidates old tokens immediately
    rotateCapabilityKey();
    expect((await call('read', { capability: key })).status).toBe(403);
    expect((await call('read', { capability: canvasCapability('session-a', doc.id) })).status).toBe(200);
    // Revoked session is denied immediately, even before the grace sweep deletes its grants
    markSessionRevoked(grants, 'session-a', Date.now(), 60_000);
    expect(isGrantRevoked(grants, 'session-a')).toBe(true);
    expect((await call('read', { capability: canvasCapability('session-a', doc.id) })).status).toBe(403);
    // Grant use refreshes lastUsed
    const before = Date.now();
    touchGrant(grants, 'session-b', doc.id, before - 1000);
    expect((await call('read', { session: 'session-b', capability: canvasCapability('session-b', doc.id) })).status).toBe(200);
  });

  it('never leaks document content, tokens, internal paths or stacks in error responses', async () => {
    const doc = controlDoc();
    const { key, call } = await setup(doc);
    const badInputs = [
      { action: 'values', extra: { revision: 0, values: { secret: true } } },
      { action: 'values', extra: { revision: 0, values: { rate: 99 } } },
      { action: 'accept', extra: { previewId: 'missing-preview' } },
      { action: 'select', extra: { nodeIds: 'bad' } },
      { action: 'values', extra: { revision: 'bad', values: { rate: 0.2 } } },
    ];
    for (const { action, extra } of badInputs) {
      const response = await call(action, { extra });
      expect(response.status).toBe(400);
      const text = await response.text();
      expect(text).toBe('{"error":"Canvas request failed"}');
      expect(text).not.toContain(key);
      expect(text).not.toContain('CONFIDENTIAL-DOC-CONTENT');
      expect(text).not.toContain(temp);
      expect(text).not.toContain('at ');
    }
    const denied = await call('read', { capability: 'invalid' });
    expect(await denied.text()).toBe('{"error":"Canvas access denied"}');
    const malformed = await call('read', { origin: 'http://[::1' });
    expect(await malformed.text()).toBe('{"error":"Invalid origin"}');
  });

  it('enforces select options, bound slider min/max/step and joystick unit radius', async () => {
    const doc = controlDoc();
    const { call } = await setup(doc);
    for (const values of [
      { rate: 0.65 }, // step 0.1
      { rate: 1.2 }, // bound max
      { rate: -0.1 }, // bound min
      { mode: 'C' }, // illegal select option
      { direction: [0.8, 0.8] }, // outside unit circle radius
      { direction: [-0.8, -0.8] },
      { output: 2 }, // computed output
      { unbound: 1 }, // unbound variable
      { secret: true }, // hidden/locked control
    ]) expect((await call('values', { extra: { revision: 0, values } })).status).toBe(400);
    expect((await (await call('values', { extra: { revision: 0, values: { rate: 0.6 } } })).json()).status).toBe('committed');
    expect((await (await call('values', { extra: { revision: 1, values: { mode: 'B' } } })).json()).status).toBe('committed');
    expect((await (await call('values', { extra: { revision: 2, values: { direction: [0.6, 0.8] } } })).json()).status).toBe('committed');
    expect(await (await call('values', { extra: { revision: 1, values: { rate: 0.7 } } })).json()).toMatchObject({ status: 'conflict' });
  });
});
