import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DocumentEngine } from '@rcp/core';
import { compileIntent, expandRecipe } from '@rcp/intent';
import { registerCanvasRoute } from '../../packages/adapter-deepseek/src/host-route';
import { createToolContext } from '@rcp/agent-tools';

describe('DSH owner route', () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'rcp-route-test-'));
  const previous = process.env.RCP_STORE_DIR;
  process.env.RCP_STORE_DIR = temp;
  let close = () => {};
  afterEach(() => { close(); });
  it('isolates sessions, commits typed control values, rejects invalid values and stale revisions', async () => {
    const engine = new DocumentEngine();
    const { document } = await compileIntent(expandRecipe('nelson_siegel'));
    document.variables.enabled = { type: 'boolean', value: false };
    document.variables.mode = { type: 'string', value: 'baseline' };
    document.variables.direction = { type: 'vector2', value: [0, 0] };
    document.variables.series = { type: 'array', value: [1, 2] };
    await engine.putInitial(document);
    let handler!: (request: Request) => Promise<Response>;
    const grants = new Map([['session-a', new Set([document.id])]]);
    registerCanvasRoute({ fetch: { register(route) { handler = route.fetch; return () => {}; } } },
      engine, undefined, undefined, grants, new Map<string, ReturnType<typeof createToolContext>>());
    const server = createServer((req, res) => { void (async () => {
      let body = ''; for await (const chunk of req) body += String(chunk);
      const response = await handler(new Request('http://localhost/api/rivulet-canvas', { method: 'POST', headers: { 'X-Rivulet-Canvas': '1' }, body }));
      res.writeHead(response.status); res.end(await response.text());
    })(); });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    close = () => server.close();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No server address');
    const call = (action: string, session: string, extra = {}) => fetch('http://127.0.0.1:' + address.port, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rivulet-Canvas': '1' },
      body: JSON.stringify({ action, session, id: document.id, ...extra }),
    });
    expect((await call('read', 'session-b')).status).toBe(403);
    expect((await call('read', 'session-a')).status).toBe(200);
    const result = await (await call('values', 'session-a', { revision: 0, values: { beta1: -2 } })).json();
    expect(result.status).toBe('committed');
    expect(engine.readSync(document.id)?.variables.beta1.value).toBe(-2);
    for (const [revision, values, key, expected] of [
      [1, { enabled: true }, 'enabled', true],
      [2, { mode: 'stress' }, 'mode', 'stress'],
      [3, { direction: [0.5, -0.25] }, 'direction', [0.5, -0.25]],
    ] as const) {
      expect((await (await call('values', 'session-a', { revision, values })).json()).status).toBe('committed');
      expect(engine.readSync(document.id)?.variables[key].value).toEqual(expected);
    }
    for (const values of [
      { beta1: 'wrong type' }, { enabled: 1 }, { mode: 'x'.repeat(1025) },
      { direction: [1, 'bad'] }, { direction: [1, 2, 3] }, { series: [3, 4] },
      { unknown: 1 }, { constructor: 1 },
    ]) {
      expect((await call('values', 'session-a', { revision: 4, values })).status).toBe(400);
    }
    expect(engine.readSync(document.id)?.revision).toBe(4);
    expect((await (await call('values', 'session-a', { revision: 0, values: { beta1: -3 } })).json()).status).toBe('conflict');
    expect((await call('share', 'session-b')).status).toBe(200);
    expect((await call('read', 'session-b')).status).toBe(200);
    rmSync(temp, { recursive: true, force: true });
    if (previous === undefined) delete process.env.RCP_STORE_DIR; else process.env.RCP_STORE_DIR = previous;
  });
});
