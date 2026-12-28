import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createEmptyDocument, type Transaction } from '@rcp/protocol';
import { createBridge, SessionRegistry, type BridgeInstance, type BridgeOptions } from '@rcp/bridge';
import { BridgeClient } from '@rcp/bridge/client';

const root = process.cwd();
const token = randomBytes(32).toString('hex');
const instances: BridgeInstance[] = [];
const directories: string[] = [];

async function start(options: Partial<BridgeOptions> = {}): Promise<BridgeInstance> {
  const storeDir = options.storeDir ?? await mkdtemp(path.join(tmpdir(), 'rcp-v05-'));
  if (!directories.includes(storeDir)) directories.push(storeDir);
  const bridge = await createBridge({ storeDir, token, ...options });
  instances.push(bridge);
  return bridge;
}

function call(bridge: BridgeInstance, route: string, method = 'GET', value?: unknown, headers: Record<string, string> = {}) {
  return fetch(`${bridge.url}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(value === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: value === undefined ? undefined : JSON.stringify(value),
  }).then(async r => ({ status: r.status, value: await r.json() as Record<string, unknown> }));
}

function tx(id: string, documentId: string, baseRevision: number, title: string): Transaction {
  return { id, documentId, baseRevision, actorId: 'local-user', origin: 'user', operations: [{ op: 'replace', path: '/title', value: title }] };
}

afterEach(async () => {
  while (instances.length) await instances.pop()!.close();
  while (directories.length) await rm(directories.pop()!, { recursive: true, force: true });
});

describe('C15 TLS safety preflight', () => {
  it('refuses to launch a model subprocess when NODE_TLS_REJECT_UNAUTHORIZED is insecure and never prints credentials', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'rcp-c15-'));
    directories.push(dir);
    const outPath = path.join(dir, 'preflight.json');
    const secret = 'sk-V05TESTSECRET1234567890';
    const result = spawnSync(process.execPath, ['scripts/run-deepseek-model-loop.mjs', '--check'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 20000,
      env: {
        ...process.env,
        NODE_TLS_REJECT_UNAUTHORIZED: '0',
        DEEPSEEK_API_KEY: secret,
        RCP_MODEL_LOOP_OUT: outPath,
      },
    });
    expect(result.status).toBe(2);
    expect(result.stdout + result.stderr).toContain('NODE_TLS_REJECT_UNAUTHORIZED');
    expect(result.stdout + result.stderr).not.toContain(secret);
    const report = JSON.parse(await readFile(outPath, 'utf8')) as { status: string; code: string; llmInvoked: boolean };
    expect(report).toMatchObject({ status: 'BLOCKED', code: 'UNSAFE_TLS', llmInvoked: false });
    expect(JSON.stringify(report)).not.toContain(secret);
  }, 25000);
});

describe('C16 session lifecycle', () => {
  it('expires idle sessions with an injectable clock, evicts LRU idle sessions at capacity, and protects active sessions', () => {
    let now = 1000;
    let created = 0;
    const registry = new SessionRegistry(() => now, () => ({ id: `ctx-${++created}` }) as never, 1000, 2);
    registry.acquire('a'); registry.release('a');
    now += 500;
    registry.acquire('b'); registry.release('b');
    now += 501; // a expired, b still alive
    registry.sweep();
    expect(registry.size).toBe(1);
    registry.acquire('c'); registry.release('c'); // now b (lastUsed 1500) and c (2001)
    registry.acquire('d'); registry.release('d'); // evicts b
    expect(registry.size).toBe(2);
    expect(registry.acquire('d')).toBeTruthy(); // d inFlight = 1
    registry.acquire('e'); registry.release('e'); // evicts c (idle), d protected
    expect(registry.size).toBe(2);
    registry.acquire('d'); // d inFlight = 2
    registry.acquire('e'); // e inFlight = 1
    expect(registry.acquire('f')).toBeNull(); // all active -> caller returns 429
  });
});

describe('C17 server epoch and restart cursor', () => {
  it('forces resync even when a new process cursor equals the old cursor, then continues receiving events', async () => {
    const storeDir = await mkdtemp(path.join(tmpdir(), 'rcp-c17-'));
    directories.push(storeDir);
    const first = await start({ storeDir });
    const doc = createEmptyDocument('Epoch doc');
    const clientFirst = new BridgeClient(first.url, token);
    expect((await clientFirst.create(doc)).revision).toBe(0);
    expect((await clientFirst.commit(tx('t1', doc.id, 0, 'First'))).status).toBe('committed');
    const health1 = await clientFirst.health();
    const oldEpoch = health1.epoch!;
    const oldCursor = health1.cursor!;
    expect(oldCursor).toBe(2);
    await first.close();

    const second = await start({ storeDir });
    const client = new BridgeClient(second.url, token);
    const health2 = await client.health();
    expect(health2.epoch).not.toBe(oldEpoch);
    // Reproduce the exact same cursor value in the new process.
    expect((await client.commit(tx('t2', doc.id, 1, 'Second'))).status).toBe('committed');
    expect((await client.commit(tx('t3', doc.id, 2, 'Third'))).status).toBe('committed');
    expect(health2.cursor).toBe(0);
    const sameCursor = (await client.health()).cursor!;
    expect(sameCursor).toBe(oldCursor);

    const stale = await fetch(`${second.url}/v1/documents/${doc.id}/events`, {
      headers: { Authorization: `Bearer ${token}`, 'Last-Event-ID': String(oldCursor), 'X-RCP-Server-Epoch': oldEpoch },
    });
    expect(stale.status).toBe(409);
    const body = await stale.json() as { resync: boolean; epoch: string; cursor: number; revision: number };
    expect(body.resync).toBe(true);
    expect(body.epoch).toBe(health2.epoch);
    expect(body.cursor).toBe(sameCursor);
    expect(body.revision).toBe(3);

    const ctrl = new AbortController();
    try {
      const stream = client.events(doc.id, body.cursor, ctrl.signal);
      const firstFrame = await stream.next();
      expect(firstFrame.done).toBe(false);
      expect(firstFrame.value?.kind).toBe('connected');
      expect(firstFrame.value?.epoch).toBe(health2.epoch);
      await client.commit(tx('t4', doc.id, 3, 'After resync'));
      let sawCommit = false;
      for await (const event of stream) {
        if (event.kind === 'commit' && event.revision === 4) { sawCommit = true; break; }
      }
      expect(sawCommit).toBe(true);
    } finally { ctrl.abort(); }
  }, 20000);
});

describe('C18 graceful async close', () => {
  it('ends active SSE streams, is idempotent, and never truncates an in-flight write', async () => {
    const storeDir = await mkdtemp(path.join(tmpdir(), 'rcp-c18-'));
    directories.push(storeDir);
    const bridge = await start({ storeDir });
    const client = new BridgeClient(bridge.url, token);
    const doc = createEmptyDocument('Close doc');
    await client.create(doc);
    const ctrl = new AbortController();
    const stream = client.events(doc.id, 0, ctrl.signal);
    expect((await stream.next()).value?.kind).toBe('connected');
    const writing = client.commit(tx('close-tx', doc.id, 0, 'Completed before exit'));
    await new Promise(r => setTimeout(r, 25)); // let the write enter the bridge before shutdown begins
    await bridge.close();
    await bridge.close(); // idempotent
    const committed = await writing.catch(e => ({ status: e.status ?? 0 }));
    expect(['committed', 503]).toContain(committed.status);
    let ended = false;
    for await (const _event of stream) { /* drain any frame published just before shutdown */ }
    ended = true;
    expect(ended).toBe(true);
    ctrl.abort();
    await expect(fetch(`${bridge.url}/v1/health`)).rejects.toThrow();
    const snapshot = JSON.parse(await readFile(path.join(storeDir, `${doc.id}.json`), 'utf8')) as { document: { revision: number; title: string } };
    expect(snapshot.document.revision).toBe(committed.status === 'committed' ? 1 : 0);
    expect(committed.status === 'committed' ? snapshot.document.title : '').toBe(committed.status === 'committed' ? 'Completed before exit' : '');
  }, 20000);
});

describe('C19 permission scope unification', () => {
  it('shares one service-level permission context across both tool entries while always checking route scope and document access', async () => {
    const storeDir = await mkdtemp(path.join(tmpdir(), 'rcp-c19-'));
    directories.push(storeDir);
    const docA = createEmptyDocument('Allowed A');
    const docB = createEmptyDocument('Allowed B');
    const denied = createEmptyDocument('Denied');
    const bridge = await start({ storeDir, allowedDocumentIds: [docA.id, docB.id] });
    const client = new BridgeClient(bridge.url, token);
    expect((await call(bridge, '/v1/documents', 'POST', { document: docA })).status).toBe(201);
    expect((await call(bridge, '/v1/documents', 'POST', { document: docB })).status).toBe(201);
    expect((await call(bridge, '/v1/documents', 'POST', { document: denied })).status).toBe(403);
    const globalFirst = await client.toolGlobal('canvas_read', { id: docA.id, scope: 'summary' }, 'same-session');
    expect(globalFirst.ok).toBe(true);
    const docSecond = await client.tool(docB.id, 'canvas_read', { id: docB.id, scope: 'summary' }, 'same-session');
    expect(docSecond.ok).toBe(true);
    expect((await call(bridge, `/v1/documents/${docB.id}/tools`, 'POST', { name: 'canvas_read', args: { id: docA.id, scope: 'summary' }, sessionId: 'same-session' })).status).toBe(400);
    expect((await call(bridge, '/v1/tools', 'POST', { name: 'canvas_read', args: { id: denied.id, scope: 'summary' }, sessionId: 'same-session' })).status).toBe(403);
    expect((await call(bridge, '/v1/tools', 'POST', { name: 'canvas_create', args: { title: 'Escape' }, sessionId: 'same-session' })).status).toBe(403);
    expect((await call(bridge, `/v1/documents/${docA.id}/tools`, 'POST', { name: 'canvas_create', args: { title: 'Escape' }, sessionId: 'same-session' })).status).toBe(400);
  }, 20000);
});

describe('C20 SSE client cancellation', () => {
  it('releases server connection quota on early break and on abort', async () => {
    const bridge = await start({ maxEventConnections: 2, maxDocumentEventConnections: 2 });
    const client = new BridgeClient(bridge.url, token);
    const doc = createEmptyDocument('Cancel doc');
    await client.create(doc);
    const ctrl = new AbortController();
    const secondCtrl = new AbortController();
    const first = client.events(doc.id, 0, ctrl.signal);
    const second = client.events(doc.id, 0, secondCtrl.signal);
    expect((await first.next()).value?.kind).toBe('connected');
    expect((await second.next()).value?.kind).toBe('connected');
    expect((await call(bridge, `/v1/documents/${doc.id}/events`)).status).toBe(503);
    ctrl.abort();
    await new Promise(r => setTimeout(r, 150));
    const replacement = await fetch(`${bridge.url}/v1/documents/${doc.id}/events`, { headers: { Authorization: `Bearer ${token}`, 'Last-Event-ID': '0' } });
    expect(replacement.status).toBe(200);
    replacement.body?.getReader().cancel().catch(() => undefined);
    secondCtrl.abort();
    await new Promise(r => setTimeout(r, 150));
    // Early break from a generator cancels the reader and returns the quota.
    const breaking = client.events(doc.id, 0);
    for await (const event of breaking) { expect(event.kind).toBe('connected'); break; }
    await new Promise(r => setTimeout(r, 200));
    const finalStream = await fetch(`${bridge.url}/v1/documents/${doc.id}/events`, { headers: { Authorization: `Bearer ${token}`, 'Last-Event-ID': '0' } });
    expect(finalStream.status).toBe(200);
    finalStream.body?.getReader().cancel().catch(() => undefined);
  }, 20000);
});

describe('C21 strict API parameter validation', () => {
  it('returns structured 400 without absolute paths for malformed requests', async () => {
    const bridge = await start();
    const doc = createEmptyDocument('Validation doc');
    await call(bridge, '/v1/documents', 'POST', { document: doc });
    const cases: [string, string, unknown][] = [
      ['/v1/tools', 'POST', null],
      ['/v1/tools', 'POST', []],
      ['/v1/tools', 'POST', { name: 'canvas_read', args: [], sessionId: 's1' }],
      ['/v1/tools', 'POST', { name: 'canvas_read', args: { id: doc.id, scope: 'summary' }, sessionId: 42 }],
      ['/v1/tools', 'POST', { name: 'canvas_read', args: { id: doc.id, scope: 'summary' }, actorId: 7 }],
      ['/v1/tools', 'POST', { name: 'canvas_unknown', args: { id: doc.id } }],
      ['/v1/tools', 'POST', { name: 'canvas_read', args: { id: '../escape', scope: 'summary' } }],
      [`/v1/documents/${doc.id}/tools`, 'POST', { name: 'canvas_read', args: { id: doc.id, nodeIds: [1, 2], scope: 'nodes' } }],
      [`/v1/documents/${doc.id}/selection`, 'POST', { nodeIds: 'not-array' }],
      [`/v1/documents/${doc.id}/selection`, 'POST', { nodeIds: [123] }],
      [`/v1/documents/${doc.id}/transactions`, 'POST', { ...tx('bad-tx', doc.id, 0, 'x'), operations: 'replace' }],
      [`/v1/documents/${doc.id}/transactions`, 'POST', { ...tx('bad-tx-2', doc.id, 0, 'x'), baseRevision: -1 }],
      ['/v1/documents', 'POST', { document: null }],
      ['/v1/documents', 'POST', { title: 99 }],
    ];
    const tmpRoot = tmpdir().replace(/\\/g, '\\\\');
    for (const [route, method, value] of cases) {
      const response = await call(bridge, route, method, value);
      expect(response.status, `${method} ${route} ${JSON.stringify(value)}`).toBe(400);
      expect(response.value.code).toBe('INVALID_REQUEST');
      expect(Array.isArray(response.value.issues)).toBe(true);
      expect(JSON.stringify(response.value)).not.toContain(tmpRoot);
    }
    const proposed = await call(bridge, `/v1/documents/${doc.id}/tools`, 'POST', {
      name: 'canvas_patch', sessionId: 'preview-session',
      args: { id: doc.id, baseRevision: 0, operations: [{ op: 'add', path: '/sources/s1', value: { id: 's1', title: 'Source', retrievedAt: '2026-01-01T00:00:00Z', notes: '' } }] },
    });
    const previewId = (proposed.value.data as { previewId?: string } | undefined)?.previewId;
    expect(previewId).toBeTruthy();
    const accept = await call(bridge, `/v1/documents/${doc.id}/previews/${previewId}/accept`, 'POST', { selectedObjectKeys: [null] });
    expect(accept.status).toBe(400);
    expect(accept.value.code).toBe('INVALID_REQUEST');
  }, 20000);
});
