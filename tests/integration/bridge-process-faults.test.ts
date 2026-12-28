import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createEmptyDocument, type Transaction } from '@rcp/protocol';

const root = process.cwd();
let rootDir: string;
let storeDir: string;
let child: ChildProcessWithoutNullStreams | undefined;
let url = '';
let logs = '';
let token = '';
const fixedToken = randomBytes(32).toString('hex');
const ac = new AbortController();

async function start(extraEnv: Record<string, string> = {}, useGeneratedToken = false) {
  logs = '';
  const env: Record<string, string | undefined> = {
    ...process.env,
    RCP_BRIDGE_PORT: '0',
    RCP_BRIDGE_STORE_DIR: storeDir,
    RCP_BRIDGE_ORIGINS: 'http://127.0.0.1:4173',
    ...extraEnv,
  };
  if (useGeneratedToken) delete env.RCP_BRIDGE_TOKEN;
  else env.RCP_BRIDGE_TOKEN = token || fixedToken;
  child = spawn(process.execPath, ['dist/bridge/server.mjs'], { cwd: root, env });
  url = await new Promise<string>((resolve, reject) => {
    let stdout = '';
    const timer = setTimeout(() => reject(new Error(`Bridge startup timeout: ${logs}`)), 15000);
    child!.stdout.on('data', chunk => {
      const text = chunk.toString();
      stdout += text; logs += text;
      const match = stdout.match(/ready at (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child!.stderr.on('data', chunk => { logs += chunk.toString(); });
    child!.on('exit', code => { clearTimeout(timer); reject(new Error(`Bridge exited ${code}: ${logs}`)); });
  });
}

async function stop(signal: NodeJS.Signals = 'SIGTERM') {
  if (!child || child.exitCode !== null) return;
  const proc = child;
  proc.kill(signal);
  await new Promise<void>(resolve => {
    const timer = setTimeout(() => { proc.kill('SIGKILL'); resolve(); }, 5000);
    proc.once('exit', () => { clearTimeout(timer); resolve(); });
  });
  child = undefined;
}

async function request(route: string, method = 'GET', value?: unknown, headers: Record<string, string> = {}, authToken: string | null = token) {
  const response = await fetch(`${url}${route}`, {
    method,
    signal: ac.signal,
    headers: {
      ...(authToken === null ? {} : { Authorization: `Bearer ${authToken}` }),
      ...(value === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
  const text = await response.text();
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: response.status, value: parsed as Record<string, unknown>, text };
}

function tx(id: string, documentId: string, baseRevision: number, value: string, origin: 'user' | 'agent' = 'user'): Transaction {
  return { id, documentId, baseRevision, actorId: origin === 'user' ? 'local-user' : 'agent-bot', origin, operations: [{ op: 'replace', path: '/title', value }] };
}

async function openSse(docId: string, lastEventId?: string, signal: AbortSignal = ac.signal, epoch?: string) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (lastEventId !== undefined) headers['Last-Event-ID'] = lastEventId;
  if (epoch) headers['X-RCP-Server-Epoch'] = epoch;
  return fetch(`${url}/v1/documents/${docId}/events`, { headers, signal });
}

beforeAll(async () => {
  rootDir = await mkdtemp(path.join(tmpdir(), 'rcp-proc-faults-'));
  execFileSync(process.execPath, ['scripts/build-bridge.mjs'], { cwd: root });
});

beforeEach(async () => {
  await stop('SIGKILL');
  storeDir = await mkdtemp(path.join(rootDir, 'store-'));
  token = fixedToken;
});

afterAll(async () => {
  ac.abort();
  await stop('SIGKILL');
  await rm(rootDir, { recursive: true, force: true });
});

describe('bridge child process persistence faults, power loss and undo history persistence', () => {
  it('injects real disk write failure (EPERM/EISDIR on atomic rename): returns 503 PERSISTENCE_FAILED, broadcasts nothing, keeps revision/history intact, and recovers cleanly after restart with .tmp cleanup', async () => {
    await start();
    const doc = createEmptyDocument('Disk fault base');
    expect((await request('/v1/documents', 'POST', { document: doc })).status).toBe(201);
    expect((await request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('base-tx', doc.id, 0, 'Committed title'))).status).toBe(200);

    const targetFile = path.join(storeDir, `${doc.id}.json`);
    const savedCopy = path.join(storeDir, `${doc.id}.saved`);
    await rename(targetFile, savedCopy);
    await mkdir(targetFile); // rename(tmp, targetDir) fails with EPERM on Windows and EISDIR/ENOTDIR on POSIX.

    // Verify SSE subscribers do not see a commit frame for the failed write (only pre-fault replay/comment frames).
    const sse = await openSse(doc.id, '0');
    expect(sse.status).toBe(200);
    const sseTextPromise = (async () => {
      const reader = sse.body!.getReader();
      let acc = '';
      const deadline = Date.now() + 700;
      while (Date.now() < deadline) {
        const next = await Promise.race([reader.read(), new Promise<null>(r => setTimeout(() => r(null), 150))]);
        if (!next) break;
        acc += new TextDecoder().decode(next.value);
      }
      await reader.cancel().catch(() => undefined);
      return acc;
    })();

    const failed = await request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('disk-fail-tx', doc.id, 1, 'Must not appear'));
    expect(failed.status).toBe(503);
    expect(failed.value.status).toBe('rejected');
    expect(failed.value.code).toBe('PERSISTENCE_FAILED');
    expect(failed.text).not.toContain(storeDir);

    // Undo also fails atomically under disk fault without mutating in-memory state or history depth.
    const undoFailed = await request(`/v1/documents/${doc.id}/undo`, 'POST', {});
    expect(undoFailed.status).toBe(503);
    expect(undoFailed.value.code).toBe('PERSISTENCE_FAILED');

    const snap = await request(`/v1/documents/${doc.id}`);
    expect(snap.value.revision).toBe(1);
    expect(snap.value.title).toBe('Committed title');
    expect(await request(`/v1/documents/${doc.id}/history`)).toMatchObject({ value: { undoDepth: 1, redoDepth: 0 } });

    const streamed = await sseTextPromise;
    expect(streamed).not.toContain('"revision":2');
    expect(streamed).not.toContain('Must not appear');
    await stop('SIGKILL');

    // Simulate crash leftover temp files plus restore last durable snapshot.
    await rm(targetFile, { recursive: true, force: true });
    await rename(savedCopy, targetFile);
    await writeFile(path.join(storeDir, `.${doc.id}-deadbeefcafe.tmp`), '{"partial":', 'utf8');
    await start();

    const leftovers = (await readdir(storeDir)).filter(f => f.endsWith('.tmp'));
    expect(leftovers).toEqual([]);
    const restored = await request(`/v1/documents/${doc.id}`);
    expect(restored.value.revision).toBe(1);
    expect(restored.value.title).toBe('Committed title');

    // Disk is healthy again: previously failed transaction ID can now commit (not poisoned in idempotency map).
    const retry = await request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('disk-fail-tx', doc.id, 1, 'Recovered write'));
    expect(retry.status).toBe(200);
    expect(retry.value.revision).toBe(2);
  }, 45000);

  it('persists user undo/redo stacks across process restarts and preserves agent-intervention conflict safety across restart', async () => {
    await start();
    const doc = createEmptyDocument('Initial title');
    await request('/v1/documents', 'POST', { document: doc });
    await request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('u1', doc.id, 0, 'Title one'));
    await request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('u2', doc.id, 1, 'Title two'));
    expect(await request(`/v1/documents/${doc.id}/history`)).toMatchObject({ value: { undoDepth: 2, redoDepth: 0 } });

    await stop('SIGKILL');
    await start();
    expect(await request(`/v1/documents/${doc.id}/history`)).toMatchObject({ value: { undoDepth: 2, redoDepth: 0 } });
    const undo1 = await request(`/v1/documents/${doc.id}/undo`, 'POST');
    expect(undo1.status).toBe(200);
    expect(undo1.value.revision).toBe(3);
    expect((await request(`/v1/documents/${doc.id}`)).value.title).toBe('Title one');
    const undo2 = await request(`/v1/documents/${doc.id}/undo`, 'POST', {});
    expect(undo2.status).toBe(200);
    expect((await request(`/v1/documents/${doc.id}`)).value.title).toBe('Initial title');
    const redo1 = await request(`/v1/documents/${doc.id}/redo`, 'POST', {});
    expect(redo1.status).toBe(200);
    expect((await request(`/v1/documents/${doc.id}`)).value.title).toBe('Title one');

    // User edits title -> agent overwrites same path; after another process restart, user undo must conflict (409), not clobber agent.
    await request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('u3', doc.id, 5, 'User third title'));
    await request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('a1', doc.id, 6, 'Agent overwrite title', 'agent'));
    await stop('SIGKILL');
    await start();
    const conflictUndo = await request(`/v1/documents/${doc.id}/undo`, 'POST', {});
    expect(conflictUndo.status).toBe(409);
    expect(conflictUndo.value.status).toBe('conflict');
    expect((await request(`/v1/documents/${doc.id}`)).value.title).toBe('Agent overwrite title');
  }, 45000);
});

describe('bridge Windows token ACL, non-leakage and HTTP boundary matrix', () => {
  it('restricts generated token file ACL on Windows, never logs token, never exposes it in health/URLs/snapshots/RCP exports', async () => {
    await start({}, true);
    const generatedToken = (await readFile(path.join(storeDir, 'token'), 'utf8')).trim();
    token = generatedToken;
    expect(generatedToken.length).toBeGreaterThanOrEqual(32);
    expect(logs).not.toContain(generatedToken);
    expect(logs).toContain('ACL:');

    if (process.platform === 'win32') {
      const out = execFileSync('icacls', [path.join(storeDir, 'token')], { encoding: 'utf8' });
      const aceLines = out.split(/\r?\n/).map(l => l.trim()).filter(l => l.includes(':'));
      // Every ACE must be explicitly granted (no (I) inherited ACEs) and limited to current user and SYSTEM.
      expect(aceLines.length).toBeGreaterThanOrEqual(2);
      for (const line of aceLines) expect(line).not.toMatch(/\(I\)/);
      expect(out).toContain('SYSTEM');
      expect(out).not.toMatch(/Everyone|BUILTIN\\Users|WD:/i);
    } else {
      const { statSync } = await import('node:fs');
      expect(statSync(path.join(storeDir, 'token')).mode & 0o077).toBe(0);
    }

    const health = await request('/v1/health');
    expect(health.text).not.toContain(generatedToken);
    expect(health.text).not.toContain(storeDir);

    const doc = createEmptyDocument('ACL test');
    await request('/v1/documents', 'POST', { document: doc });
    await request(`/v1/documents/${doc.id}/transactions`, 'POST', tx('acl-tx', doc.id, 0, 'safe title'));
    const files = (await readdir(storeDir)).filter(f => f !== 'token');
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const content = await readFile(path.join(storeDir, f), 'utf8');
      expect(content).not.toContain(generatedToken);
    }
    const exported = await request(`/v1/documents/${doc.id}/tools`, 'POST', { name: 'canvas_export', args: { id: doc.id, format: 'json' }, sessionId: 'sec-session' });
    expect(exported.text).not.toContain(generatedToken);
    expect(url).not.toContain(generatedToken);
  }, 30000);

  it('rejects missing/wrong tokens, traversal/cross-document payloads, idempotency replay mismatch and bad origins without uncaught errors', async () => {
    await start();
    const docA = createEmptyDocument('Doc A');
    const docB = createEmptyDocument('Doc B');
    await request('/v1/documents', 'POST', { document: docA });
    await request('/v1/documents', 'POST', { document: docB });

    for (const route of [`/v1/documents/${docA.id}`, `/v1/documents/${docA.id}/transactions`, `/v1/documents/${docA.id}/events`, `/v1/documents/${docA.id}/undo`, '/v1/tools', '/v1/health']) {
      expect((await request(route, 'GET', undefined, {}, null)).status).toBe(401);
      expect((await request(route, 'POST', {}, {}, 'short')).status).toBe(401);
      expect((await request(route, 'POST', {}, {}, randomBytes(32).toString('hex'))).status).toBe(401);
    }

    expect((await request('/v1/documents/..%2F..%2Fetc/passwd')).status).toBe(404);
    expect((await request(`/v1/documents/${docA.id}/..%2F..%2Fadmin`)).status).toBe(404);
    expect((await request(`/v1/documents/${docA.id}/transactions`, 'POST', tx('cross-tx', docB.id, 0, 'cross'), {}, token)).status).toBe(400);
    expect((await request(`/v1/documents/${docA.id}/transactions`, 'POST', { ...tx('bad-actor', docA.id, 0, 'x'), actorId: '../escape' })).status).toBe(400);
    expect((await request(`/v1/documents/${docA.id}/transactions`, 'POST', { ...tx('bad-origin', docA.id, 0, 'x'), origin: 'superadmin' })).status).toBe(400);
    expect((await request('/v1/tools', 'POST', { name: 'canvas_read', args: { id: docA.id }, sessionId: '../bad' })).status).toBe(400);
    expect((await request(`/v1/documents/${docA.id}/transactions`, 'POST', null)).status).toBe(400);
    expect((await request(`/v1/documents/${docA.id}/selection`, 'POST', { nodeIds: 'not-array' })).status).toBe(400);

    // Restricted per-document tool route blocks cross-document tool arguments and non-document-scoped tools.
    expect((await request(`/v1/documents/${docA.id}/tools`, 'POST', { name: 'canvas_create', args: { title: 'escape' }, sessionId: 's1' })).status).toBe(400);
    const badPatch = await request(`/v1/documents/${docA.id}/tools`, 'POST', { name: 'canvas_patch', args: { id: docA.id }, sessionId: 's1' });
    expect(badPatch.status).toBe(200);
    expect(badPatch.value.ok).toBe(false);
    expect((await request(`/v1/documents/${docA.id}/tools`, 'POST', { name: 'canvas_read', args: { id: docB.id }, sessionId: 's1' })).status).toBe(400);

    // Exact idempotent replay survives restart without duplicating revision or events; altered payload is rejected.
    const good = tx('idem-replay', docA.id, 0, 'Idempotent');
    expect((await request(`/v1/documents/${docA.id}/transactions`, 'POST', good)).status).toBe(200);
    const changed = { ...good, operations: [{ op: 'replace', path: '/title', value: 'Evil replay' }] };
    const reuse = await request(`/v1/documents/${docA.id}/transactions`, 'POST', changed);
    expect(reuse.status).toBe(400);
    expect(reuse.value.code).toBe('TRANSACTION_ID_REUSE');
    await stop('SIGKILL');
    await start();
    expect((await request(`/v1/documents/${docA.id}/transactions`, 'POST', good)).value.revision).toBe(1);
    expect((await request(`/v1/documents/${docA.id}`)).value.title).toBe('Idempotent');
    expect(logs).not.toContain('Uncaught');
  }, 45000);
});

describe('bridge SSE cursor expiry and connection limits with released counters', () => {
  it('expires old cursors with resync:true and current cursor, and enforces global + per-document SSE caps then releases them on close', async () => {
    await start({ RCP_BRIDGE_EVENT_HISTORY: '5', RCP_BRIDGE_MAX_SSE_CONNECTIONS: '4', RCP_BRIDGE_MAX_DOC_SSE_CONNECTIONS: '2' });
    const epoch = (await request('/v1/health')).value.epoch as string;
    expect(epoch).toBeTruthy();
    const docA = createEmptyDocument('SSE A');
    const docB = createEmptyDocument('SSE B');
    await request('/v1/documents', 'POST', { document: docA });
    await request('/v1/documents', 'POST', { document: docB });

    for (let i = 1; i <= 12; i++) {
      await request(`/v1/documents/${docA.id}/transactions`, 'POST', tx(`sse-tx-${i}`, docA.id, i - 1, `Title ${i}`));
    }
    const expired = await openSse(docA.id, '1', ac.signal, epoch);
    expect(expired.status).toBe(409);
    const body = await expired.json() as { resync: boolean; cursor: number; revision: number; epoch: string };
    expect(body.resync).toBe(true);
    expect(body.epoch).toBe(epoch);
    expect(body.revision).toBe(12);
    expect(body.cursor).toBeGreaterThanOrEqual(12);

    // Future cursor also triggers authoritative snapshot resync instead of hanging forever.
    const future = await openSse(docA.id, '999999', ac.signal, epoch);
    expect(future.status).toBe(409);
    await future.json();

    const controllers: AbortController[] = [];
    const openTracked = async (docId: string, cursor: string | number) => {
      const ctrl = new AbortController();
      controllers.push(ctrl);
      return openSse(docId, String(cursor), ctrl.signal, epoch);
    };
    try {
      // Resume from cursor after resync: valid 200 stream and delivers new events.
      const resumed = await openTracked(docA.id, body.cursor);
      expect(resumed.status).toBe(200);
      const resumedReader = resumed.body!.getReader();
      void resumedReader.read().catch(() => undefined); // keep pending; abort rejects intentionally
      const secondDocStream = await openTracked(docA.id, String(body.cursor));
      expect(secondDocStream.status).toBe(200); // per-doc cap = 2

      const thirdOnDocA = await openTracked(docA.id, String(body.cursor));
      expect(thirdOnDocA.status).toBe(503); // per-doc cap exceeded

      const onDocB1 = await openTracked(docB.id, '0');
      expect(onDocB1.status).toBe(200); // global = 3/4

      // Cancel first stream and verify slot is released for docA.
      controllers[0].abort();
      await new Promise(r => setTimeout(r, 300));
      const replacementOnA = await openTracked(docA.id, String(body.cursor));
      expect(replacementOnA.status).toBe(200);

      // Global count is currently 3 of 4 (secondDocStream on A, onDocB1 on B, replacementOnA on A).
      const globalFiller = await openTracked(docB.id, '0');
      expect(globalFiller.status).toBe(200); // global = 4/4 now
      const globalOverflow = await openTracked(docB.id, '0');
      expect(globalOverflow.status).toBe(503);
    } finally {
      for (const c of controllers) c.abort();
    }
    await new Promise(r => setTimeout(r, 300));
    const afterCleanup = await openTracked(docA.id, String(body.cursor));
    expect(afterCleanup.status).toBe(200);
    for (const c of controllers) c.abort();
  }, 30000);
});
