import { test, expect } from '@playwright/test';
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import os from 'node:os';

const token = randomBytes(32).toString('hex');
let directory: string;
let service: ChildProcessWithoutNullStreams;
let bridgeUrl: string;

test.beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'rcp-browser-'));
  execFileSync(process.execPath, ['scripts/build-bridge.mjs'], { cwd: process.cwd() });
  service = spawn(process.execPath, ['dist/bridge/server.mjs'], {
    cwd: process.cwd(), env: { ...process.env, RCP_BRIDGE_PORT: '0', RCP_BRIDGE_STORE_DIR: directory, RCP_BRIDGE_TOKEN: token, RCP_BRIDGE_ORIGINS: 'http://127.0.0.1:4173' },
  });
  bridgeUrl = await new Promise((resolve, reject) => {
    let output = '';
    let errors = '';
    service.stderr.on('data', chunk => { errors += chunk.toString(); });
    service.stdout.on('data', chunk => {
      output += chunk.toString();
      const match = output.match(/ready at (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) resolve(match[1]);
    });
    service.on('exit', code => reject(new Error(`Bridge exited ${code}: ${errors}`)));
  });
});

test.afterAll(async () => {
  await stopService();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function stopService() {
  if (!service || service.exitCode !== null) return;
  service.kill();
  await new Promise<void>(resolve => { service.once('exit', () => resolve()); setTimeout(resolve, 3000); });
}

async function restartService() {
  const port = new URL(bridgeUrl).port;
  await stopService();
  service = spawn(process.execPath, ['dist/bridge/server.mjs'], {
    cwd: process.cwd(), env: { ...process.env, RCP_BRIDGE_PORT: port, RCP_BRIDGE_STORE_DIR: directory, RCP_BRIDGE_TOKEN: token, RCP_BRIDGE_ORIGINS: 'http://127.0.0.1:4173' },
  });
  await new Promise<void>((resolve, reject) => {
    let output = '';
    service.stdout.on('data', chunk => { output += chunk.toString(); if (output.includes('ready at')) resolve(); });
    service.on('exit', code => reject(new Error(`Restart exited ${code}`)));
  });
}

async function tool(name: string, args: Record<string, unknown>) {
  const response = await fetch(`${bridgeUrl}/v1/tools`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, args, sessionId: 'mock-agent-e2e' }),
  });
  expect(response.ok).toBe(true);
  const result = await response.json() as { ok: boolean; data: Record<string, unknown> };
  expect(result.ok).toBe(true);
  return result.data;
}

test('agent creates, browser drags, agent proposes, browser accepts, snapshot survives another context', async ({ page, browser }) => {
  const title = `Shared E2E canvas ${randomBytes(4).toString('hex')}`;
  const created = await tool('canvas_create', { title });
  const id = created.id as string;
  const node = {
    id: 'shared-node', type: 'primitive.rect', componentVersion: 1, parentId: null,
    transform: { x: 100, y: 100, width: 180, height: 90, rotation: 0 },
    z: 1, locked: false, hidden: false, props: { label: 'Shared node' }, style: {}, bindings: {}, sourceIds: [],
  };
  expect((await tool('canvas_patch', { id, baseRevision: 0, operations: [{ op: 'add', path: '/nodes/shared-node', value: node }] })).revision).toBe(1);

  await page.goto('/');
  await page.getByRole('textbox', { name: 'Bridge URL' }).fill(bridgeUrl);
  await page.getByRole('textbox', { name: 'Bridge token' }).fill(token);
  await page.getByRole('button', { name: 'Connect shared workspace' }).click();
  await expect(page.getByText('Workspace connection: Shared')).toBeVisible();
  await page.locator(`[data-doc-id="${id}"]`).getByRole('button', { name: 'Open' }).click();
  const element = page.locator('[data-node-id="shared-node"]');
  await expect(element).toBeVisible();
  const box = await element.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 40, box!.y + 35);
  await page.mouse.down();
  await page.mouse.move(box!.x + 90, box!.y + 55, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await tool('canvas_read', { id, scope: 'snapshot' })).revision).toBe(2);
  const read = await tool('canvas_read', { id, scope: 'snapshot' });
  expect(((read.snapshot as { nodes: Record<string, typeof node> }).nodes['shared-node']).transform.x).toBeGreaterThan(100);
  await expect.poll(async () => (await tool('canvas_get_selection', { id })).selectedIds).toEqual(['shared-node']);

  const sentAt = Date.now();
  const proposed = await tool('canvas_patch', { id, baseRevision: 2, operations: [{ op: 'remove', path: '/nodes/shared-node' }] });
  expect(proposed.status).toBe('pending');
  await expect(page.getByText('Ghost Edits', { exact: true })).toBeVisible();
  if (process.env.RCP_MEASURE_BRIDGE_LATENCY) appendFileSync('docs/bridge-latency.jsonl', JSON.stringify({ elapsedMs: Date.now() - sentAt, measuredAt: new Date().toISOString(), cpu: os.cpus()[0]?.model, platform: os.platform(), dpr: 1, browser: browser.browserType().name(), method: 'Node request start to Ghost Edits panel visible in headless Chromium' }) + '\n');
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect.poll(async () => (await tool('canvas_read', { id, scope: 'snapshot' })).revision).toBe(3);

  const exported = await tool('canvas_export', { id, format: 'json' });
  expect(exported.text).toContain(title);
  const second = await browser.newContext();
  const secondPage = await second.newPage();
  await secondPage.goto('/');
  await secondPage.getByRole('textbox', { name: 'Bridge URL' }).fill(bridgeUrl);
  await secondPage.getByRole('textbox', { name: 'Bridge token' }).fill(token);
  await secondPage.getByRole('button', { name: 'Connect shared workspace' }).click();
  await expect(secondPage.getByText('Workspace connection: Shared')).toBeVisible();
  await expect(secondPage.locator(`[data-doc-id="${id}"]`)).toBeVisible();
  const beforeImportResponse = await fetch(`${bridgeUrl}/v1/documents`, { headers: { Authorization: `Bearer ${token}` } });
  const beforeImport = ((await beforeImportResponse.json()) as { documents: { id: string }[] }).documents.map(d => d.id);
  await secondPage.locator('input[type="file"]').setInputFiles({ name: 'shared-copy.json', mimeType: 'application/json', buffer: Buffer.from(exported.text as string) });
  await expect.poll(async () => {
    const response = await fetch(`${bridgeUrl}/v1/documents`, { headers: { Authorization: `Bearer ${token}` } });
    return ((await response.json()) as { documents: unknown[] }).documents.length;
  }).toBe(beforeImport.length + 1);
  const listing = await fetch(`${bridgeUrl}/v1/documents`, { headers: { Authorization: `Bearer ${token}` } });
  const imported = ((await listing.json()) as { documents: { id: string }[] }).documents.find(d => !beforeImport.includes(d.id))!;
  const importedSnapshot = await tool('canvas_read', { id: imported.id, scope: 'snapshot' });
  expect((importedSnapshot.snapshot as { nodes: Record<string, unknown> }).nodes).toEqual((JSON.parse(exported.text as string) as { nodes: Record<string, unknown> }).nodes);
  await second.close();
  const oldEpoch = ((await (await fetch(`${bridgeUrl}/v1/health`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { epoch: string }).epoch;
  await restartService();
  // Wait for the restarted bridge to answer with a new epoch from Node (fast, reliable
  // server-readiness signal). Browser-side recovery is then exercised by the real
  // Reconnect flow: reconnectShared() uses bounded health probes with per-attempt deadlines
  // to recover from Chromium keeping a stale pooled socket on the same port briefly.
  await expect.poll(async () => {
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 1500);
    try {
      const response = await fetch(`${bridgeUrl}/v1/health`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
      if (!response.ok) return null;
      const health = await response.json() as { epoch: string };
      return health.epoch !== oldEpoch ? health.epoch : null;
    } catch { return null; } finally { clearTimeout(deadline); }
  }, {
    timeout: 30000,
    message: 'Restarted bridge did not answer with a new epoch',
  }).not.toBeNull();
  await expect(page.getByText('Disconnected · read only')).toBeVisible();
  await page.getByRole('button', { name: 'Reconnect' }).click();
  try {
    await expect(page.getByText('Shared', { exact: true })).toBeVisible({ timeout: 30000 });
  } catch (error) {
    const diagnostics = await page.evaluate(() => (window as unknown as { __rcpBridgeDiagnostics?: () => unknown[] }).__rcpBridgeDiagnostics?.() ?? []);
    console.error('Bridge diagnostics:', JSON.stringify(diagnostics, null, 2));
    throw error;
  }
  expect((await tool('canvas_read', { id, scope: 'snapshot' })).revision).toBe(3);
});
