import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { request as httpRequest } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createEmptyDocument } from '@rcp/protocol';
import { DocumentEngine } from '@rcp/core';
import { createBridge } from '@rcp/bridge';

const root = process.cwd();
let directory: string;
let child: ChildProcessWithoutNullStreams;
let url: string;
const token = randomBytes(32).toString('hex');

async function start() {
  child = spawn(process.execPath, ['dist/bridge/server.mjs'], {
    cwd: root,
    env: { ...process.env, RCP_BRIDGE_PORT: '0', RCP_BRIDGE_STORE_DIR: directory, RCP_BRIDGE_TOKEN: token, RCP_BRIDGE_ORIGINS: 'http://127.0.0.1:4173' },
  });
  url = await new Promise<string>((resolve, reject) => {
    let output = '';
    let errors = '';
    child.stderr.on('data', chunk => { errors += chunk.toString(); });
    const timer = setTimeout(() => reject(new Error('Bridge startup timeout')), 10000);
    child.stdout.on('data', chunk => {
      output += chunk.toString();
      const match = output.match(/ready at (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Bridge exited ${code}: ${output} ${errors}`)); });
  });
}

async function stop() {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await new Promise<void>(resolve => { child.once('exit', () => resolve()); setTimeout(resolve, 3000); });
}

async function request(route: string, method = 'GET', value?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${url}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(value === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  return { status: response.status, value: await response.json() as Record<string, unknown> };
}

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'rcp-bridge-'));
  execFileSync(process.execPath, ['scripts/build-bridge.mjs'], { cwd: root });
  await start();
}, 20000);
afterAll(async () => { await stop(); if (directory) await rm(directory, { recursive: true, force: true }); });

describe('bridge in an independent service process', () => {
  it('does not expose a revision when persistence fails', async () => {
    let fail = false;
    const engine = new DocumentEngine({ persist: () => { if (fail) throw new Error('disk full'); } });
    const doc = createEmptyDocument('Atomic boundary');
    await engine.putInitial(doc);
    fail = true;
    const result = await engine.commitTransaction({ id: 'fail-tx', documentId: doc.id, baseRevision: 0, actorId: 'local-user', origin: 'user', operations: [{ op: 'replace', path: '/title', value: 'Invisible' }] });
    expect(result.status).toBe('rejected');
    expect((await engine.read(doc.id)).revision).toBe(0);
    expect(engine.getEvents(doc.id).events).toHaveLength(0);
  });

  it('blocks cross-document access in a restricted workspace', async () => {
    const restrictedDir = await mkdtemp(path.join(tmpdir(), 'rcp-restricted-'));
    const allowedDoc = createEmptyDocument('Allowed');
    const deniedDoc = createEmptyDocument('Denied');
    const restricted = await createBridge({ storeDir: restrictedDir, token, allowedDocumentIds: [allowedDoc.id] });
    const call = (route: string, method = 'GET', value?: unknown) => fetch(`${restricted.url}${route}`, {
      method, headers: { Authorization: `Bearer ${token}`, ...(value === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: value === undefined ? undefined : JSON.stringify(value),
    });
    try {
      expect((await call('/v1/documents', 'POST', { document: allowedDoc })).status).toBe(201);
      expect((await call('/v1/documents', 'POST', { document: deniedDoc })).status).toBe(403);
      expect((await call(`/v1/documents/${deniedDoc.id}`)).status).toBe(403);
      expect((await call('/v1/tools', 'POST', { name: 'canvas_create', args: { title: 'Escape' } })).status).toBe(403);
    } finally { await restricted.close(); await rm(restrictedDir, { recursive: true, force: true }); }
  });
  it('enforces authentication, host and origin checks', async () => {
    const unauthorized = await fetch(`${url}/v1/health`);
    expect(unauthorized.status).toBe(401);
    expect((await request('/v1/health')).value.status).toBe('ready');
    expect((await request('/v1/health', 'GET', undefined, { Origin: 'https://evil.example' })).status).toBe(403);
    const forbiddenHost = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(`${url}/v1/health`, { headers: { Host: 'localhost:9999', Authorization: `Bearer ${token}` } }, res => { resolve(res.statusCode ?? 0); res.resume(); });
      req.on('error', reject); req.end();
    });
    expect(forbiddenHost).toBe(403);
    const oversized = await fetch(`${url}/v1/documents`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'x'.repeat(5 * 1024 * 1024) }),
    });
    expect(oversized.status).toBe(413);
  });

  it('serializes transactions, rejects conflicting revisions, replays events, and restores after restart', async () => {
    const doc = createEmptyDocument('Shared bridge test');
    expect((await request('/v1/documents', 'POST', { document: doc })).status).toBe(201);
    const tx = (id: string, title: string) => ({ id, documentId: doc.id, baseRevision: 0, actorId: 'agent_test', origin: 'user', operations: [{ op: 'replace', path: '/title', value: title }] });
    const [a, b] = await Promise.all([
      request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('tx-a', 'A')),
      request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('tx-b', 'B')),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? tx('tx-a', 'A') : tx('tx-b', 'B');
    expect((await request(`/v1/documents/${doc.id}/transactions`, 'POST', winner)).value.revision).toBe(1);
    expect((await request(`/v1/documents/${doc.id}/transactions`, 'POST', { ...winner, operations: [{ op: 'replace', path: '/title', value: 'Replay' }] })).status).toBe(400);
    const events = await fetch(`${url}/v1/documents/${doc.id}/events`, { headers: { Authorization: `Bearer ${token}`, 'Last-Event-ID': '0' } });
    expect(events.status).toBe(200);
    const reader = events.body!.getReader();
    const frame = new TextDecoder().decode((await reader.read()).value);
    expect(frame).toContain('"revision":1');
    await reader.cancel();
    await stop();
    await start();
    const restored = await request(`/v1/documents/${doc.id}`);
    expect(restored.value.revision).toBe(1);
    expect(restored.value.title).toBe(winner.operations[0].value);
    expect((await request(`/v1/documents/${doc.id}/transactions`, 'POST', winner)).value.revision).toBe(1);
  });
});
