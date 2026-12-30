import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DocumentEngine } from '@rcp/core';
import { createEmptyDocument, type RcpNode } from '@rcp/protocol';
import { registerCanvasRoute } from '../../packages/adapter-deepseek/src/host-route';
import { canvasCapability } from '../../packages/adapter-deepseek/src/capability';

const previous = process.env.RCP_STORE_DIR;
let temp = '';
afterEach(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
  if (previous === undefined) delete process.env.RCP_STORE_DIR; else process.env.RCP_STORE_DIR = previous;
});

describe('DSH owner route', () => {
  it('requires a bound capability and validates writable controls before committing', async () => {
    temp = mkdtempSync(path.join(os.tmpdir(), 'rcp-route-test-'));
    process.env.RCP_STORE_DIR = temp;
    const doc = createEmptyDocument('Controls');
    doc.variables = {
      rate: { type: 'number', value: 0.5, min: 0, max: 1, step: 0.1 },
      enabled: { type: 'boolean', value: false }, mode: { type: 'string', value: 'A' },
      direction: { type: 'vector2', value: [0, 0] }, output: { type: 'number', value: 1 },
      unbound: { type: 'number', value: 0 },
    };
    const node = (id: string, type: string, binding: string, props = {}, prop = 'value'): RcpNode => ({
      id, type, componentVersion: 1, parentId: null, transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
      z: 0, locked: false, hidden: false, props, style: {}, bindings: { [prop]: binding }, sourceIds: [],
    });
    doc.nodes = {
      slider: node('slider', 'control.slider', 'rate', { min: 0, max: 1, step: 0.1 }),
      toggle: node('toggle', 'control.switch', 'enabled', {}, 'checked'),
      select: node('select', 'control.select', 'mode', { options: ['A', 'B'] }),
      joy: node('joy', 'control.joystick2d', 'direction'),
      derived: node('derived', 'control.slider', 'output'),
    };
    doc.computations = { calc: { id: 'calc', op: 'math.expression', inputs: {}, outputs: ['output'] } };
    const engine = new DocumentEngine();
    await engine.putInitial(doc);
    let handler!: (request: Request) => Promise<Response>;
    const grants = new Map([['session-a', new Set([doc.id])]]);
    registerCanvasRoute({ fetch: { register(route) { handler = route.fetch; return () => {}; } } },
      engine, undefined, undefined, grants, new Map());
    const key = canvasCapability('session-a', doc.id);
    const call = (action: string, session = 'session-a', extra = {}, capability = key) =>
      handler(new Request('http://localhost/api/rivulet-canvas', {
        method: 'POST', headers: { 'X-Rivulet-Canvas': '1', 'X-Rivulet-Capability': capability },
        body: JSON.stringify({ action, session, id: doc.id, ...extra }),
      }));
    expect((await call('read', 'session-a', {}, '')).status).toBe(403);
    expect((await call('read', 'session-b')).status).toBe(403);
    grants.set('session-b', new Set([doc.id]));
    expect((await call('read', 'session-b')).status).toBe(403);
    expect((await call('share', 'session-b')).status).toBe(400);
    expect((await call('read')).status).toBe(200);
    for (const [revision, values] of [
      [0, { rate: 0.7 }], [1, { enabled: true }], [2, { mode: 'B' }], [3, { direction: [0.5, -0.25] }],
    ] as const) {
      const response = await call('values', 'session-a', { revision, values });
      expect(response.status).toBe(200);
      expect((await response.json()).status).toBe('committed');
    }
    for (const values of [
      { rate: 1.1 }, { rate: 0.35 }, { rate: 'bad' }, { enabled: 1 }, { mode: 'C' },
      { direction: [1, 1] }, { direction: [1, 'bad'] }, { output: 2 }, { unbound: 2 }, { constructor: 1 },
    ]) expect((await call('values', 'session-a', { revision: 4, values })).status).toBe(400);
    expect(engine.readSync(doc.id)?.revision).toBe(4);
    expect((await (await call('values', 'session-a', { revision: 0, values: { rate: 0.2 } })).json()).status).toBe('conflict');
  });
});
