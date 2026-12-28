import { test, expect } from '@playwright/test';
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createEmptyDocument, type RcpDocument } from '@rcp/protocol';

let directory: string;
let service: ChildProcessWithoutNullStreams | undefined;
let bridgeUrl = '';
let fixedPort = 0;
const token = randomBytes(32).toString('hex');

async function startService(port = 0) {
  service = spawn(process.execPath, ['dist/bridge/server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, RCP_BRIDGE_PORT: String(port), RCP_BRIDGE_STORE_DIR: directory, RCP_BRIDGE_TOKEN: token, RCP_BRIDGE_ORIGINS: 'http://127.0.0.1:4173', RCP_BRIDGE_EVENT_HISTORY: '5' },
  });
  bridgeUrl = await new Promise<string>((resolve, reject) => {
    let output = '';
    service!.stderr.on('data', () => undefined);
    service!.stdout.on('data', chunk => {
      output += chunk.toString();
      const match = output.match(/ready at (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) resolve(match[1]);
    });
    service!.on('exit', code => reject(new Error(`Bridge exited ${code}`)));
  });
  fixedPort = Number(new URL(bridgeUrl).port);
}

async function stopService(signal: NodeJS.Signals = 'SIGKILL') {
  if (!service || service.exitCode !== null) { service = undefined; return; }
  const proc = service;
  service = undefined;
  proc.kill(signal);
  await new Promise<void>(resolve => {
    const timer = setTimeout(() => { proc.kill('SIGKILL'); resolve(); }, 4000);
    proc.once('exit', () => { clearTimeout(timer); resolve(); });
  });
}

async function restartService() {
  const port = fixedPort;
  await stopService('SIGKILL');
  await startService(port);
}

async function api(route: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${bridgeUrl}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json() as Record<string, unknown>;
  expect(response.ok, `Bridge ${method} ${route} failed: ${JSON.stringify(json)}`).toBe(true);
  return json;
}

function makeNode(id: string, partial: Record<string, unknown> = {}) {
  const t = (partial.transform ?? {}) as Record<string, number>;
  return { id, type: 'primitive.rect', componentVersion: 1, parentId: null, z: 1, locked: false, hidden: false, props: { label: id }, style: {}, bindings: {}, sourceIds: [], ...partial, transform: { x: 20, y: 20, width: 160, height: 80, ...t, rotation: t.rotation ?? 0 } };
}

async function connectShared(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Bridge URL' }).fill(bridgeUrl);
  await page.getByRole('textbox', { name: 'Bridge token' }).fill(token);
  await page.getByRole('button', { name: 'Connect shared workspace' }).click();
  await expect(page.getByText('Workspace connection: Shared')).toBeVisible();
}

test.beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'rcp-recovery-e2e-'));
  execFileSync(process.execPath, ['scripts/build-bridge.mjs'], { cwd: process.cwd() });
  await startService();
});

test.afterAll(async () => {
  await stopService();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('SSE cursor expiry auto-resyncs from authoritative snapshot and resumes live updates without disconnect lockup', async ({ page }) => {
  const doc = createEmptyDocument('Cursor expiry canvas');
  doc.nodes['n1'] = makeNode('n1');
  await api('/v1/documents', 'POST', { document: doc });

  // Second document to switch to while docA events overflow the 5-event journal.
  const other = createEmptyDocument('Other canvas');
  await api('/v1/documents', 'POST', { document: other });

  await connectShared(page);
  await page.locator(`[data-doc-id="${doc.id}"]`).getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('[data-node-id="n1"]')).toBeVisible();
  await expect(page.locator('header .rc-badge').first()).toHaveText('r0');

  // Switch away to docB (aborts docA SSE; retains docA cursor > 0 in sseCursorRef).
  await page.getByRole('button', { name: 'Home' }).click();
  await page.locator(`[data-doc-id="${other.id}"]`).getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('header').getByText('Other canvas')).toBeVisible();

  // Overflow docA's 5-event journal by >15 events while browser is on docB.
  for (let i = 0; i < 12; i++) {
    await api(`/v1/documents/${doc.id}/transactions`, 'POST', {
      id: `burst-${i}`, documentId: doc.id, baseRevision: i, actorId: 'local-user', origin: 'user',
      operations: [{ op: 'replace', path: `/nodes/n1/props/label`, value: `Label ${i}` }],
    });
  }
  const remote = await api(`/v1/documents/${doc.id}`);
  expect(remote.revision).toBe(12);

  // Return to docA: stored cursor is far behind journal -> bridge 409 resync -> browser snapshot refresh + live SSE resume.
  await page.getByRole('button', { name: 'Home' }).click();
  await page.locator(`[data-doc-id="${doc.id}"]`).getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('header .rc-badge').first()).toHaveText('r12');
  await expect(page.locator('header').getByText('Shared', { exact: true })).toBeVisible();

  // Prove SSE is live again (not stuck on stale snapshot).
  await api(`/v1/documents/${doc.id}/transactions`, 'POST', {
    id: 'after-resync-tx', documentId: doc.id, baseRevision: 12, actorId: 'local-user', origin: 'user',
    operations: [{ op: 'replace', path: '/nodes/n1/props/label', value: 'Live after resync' }],
  });
  await expect(page.locator('header .rc-badge').first()).toHaveText('r13');
  await expect(page.locator('header').getByText('Disconnected · read only')).toHaveCount(0);
});

test('disconnected draft is retained without auto-submission, supports discard, and applies only on explicit user action', async ({ page }) => {
  const doc = createEmptyDocument('Draft base title');
  await api('/v1/documents', 'POST', { document: doc });
  await connectShared(page);
  await page.locator(`[data-doc-id="${doc.id}"]`).getByRole('button', { name: 'Open' }).click();
  await expect(page.getByLabel('Document title')).toBeVisible();

  await stopService('SIGKILL');
  await expect(page.locator('header').getByText('Disconnected · read only')).toBeVisible({ timeout: 15000 });
  // Restart bridge so reconnect is possible, while browser stays disconnected until user clicks Reconnect.
  await restartService();

  const titleInput = page.getByLabel('Document title');
  await titleInput.fill('Offline draft A');
  await titleInput.press('Enter');
  await expect(page.getByTestId('draft-banner')).toContainText('not submitted');
  expect((await api(`/v1/documents/${doc.id}`)).title).toBe('Draft base title');

  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(page.locator('header').getByText('Shared', { exact: true })).toBeVisible();
  await page.waitForTimeout(600);
  // Still NOT submitted automatically after reconnect.
  expect((await api(`/v1/documents/${doc.id}`)).title).toBe('Draft base title');
  await expect(page.getByTestId('draft-banner')).toBeVisible();

  // Discard path: draft removed and never touches authoritative document.
  await page.getByTestId('discard-draft').click();
  await expect(page.getByTestId('draft-banner')).toHaveCount(0);
  expect((await api(`/v1/documents/${doc.id}`)).title).toBe('Draft base title');

  // Explicit apply path: draft B created during a fresh disconnect is applied manually after reconnect.
  await stopService('SIGKILL');
  await expect(page.locator('header').getByText('Disconnected · read only')).toBeVisible({ timeout: 15000 });
  await restartService();
  await titleInput.fill('Offline draft B applied');
  await titleInput.press('Enter');
  await expect(page.getByTestId('draft-banner')).toBeVisible();
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(page.locator('header').getByText('Shared', { exact: true })).toBeVisible();
  await expect(titleInput).toHaveValue('Offline draft B applied');
  await page.getByTestId('apply-draft').click();
  await expect.poll(async () => (await api(`/v1/documents/${doc.id}`)).title).toBe('Offline draft B applied');
  await expect(page.getByTestId('draft-banner')).toHaveCount(0);
});

test('portable context survives native plain <input type="text"> newline stripping across two browser sessions with remapped references and scrubbed credentials', async ({ page, browser }) => {
  const doc = createEmptyDocument('Portable context fixture', 'doc-portable-e2e');
  doc.nodes = {
    ext: makeNode('ext', { transform: { x: 700, y: 40, width: 160, height: 90 }, props: { label: 'External' } }),
    frame: makeNode('frame', { type: 'primitive.frame', transform: { x: 40, y: 50, width: 520, height: 420, rotation: 0 }, props: { label: 'Frame' } }),
    leaf: makeNode('leaf', {
      type: 'display.metric', parentId: 'frame', transform: { x: 60, y: 70, width: 180, height: 90, rotation: 0 },
      props: { label: 'Metric', value: 0, apiKey: 'sk-e2e-secret-9911' }, bindings: { value: 'v2' }, sourceIds: ['s1'], z: 2,
    }),
  };
  doc.variables = { v0: { type: 'number', value: 3, min: 0, max: 10 }, v1: { type: 'number', value: 6 }, v2: { type: 'number', value: 5 } };
  doc.computations = {
    c1: { id: 'c1', op: 'math.expression', inputs: { expression: 'v0 * 2' }, outputs: ['v1'] },
    c2: { id: 'c2', op: 'math.expression', inputs: { expression: 'v1 - 1' }, outputs: ['v2'] },
  };
  doc.annotations = { ann1: { id: 'ann1', targetId: 'leaf', text: 'Inspect metric', authorId: 'user', resolved: false, anchor: { x: 60, y: 70 }, createdAt: doc.metadata.createdAt } };
  doc.sources = { s1: { id: 's1', title: 'Sensor', uri: 'https://user:pw99@example.com/data?token=SECRET_E2E_TOK&ok=1' } };
  await api('/v1/documents', 'POST', { document: doc });

  const exported = await api('/v1/tools', 'POST', { name: 'canvas_select', args: { id: doc.id, nodeIds: ['leaf'] }, sessionId: 'portable-e2e' });
  expect(exported.ok).toBe(true);
  const md = await api('/v1/tools', 'POST', { name: 'canvas_export', args: { id: doc.id, format: 'markdown', scope: 'context' }, sessionId: 'portable-e2e' });
  const markdownText = (md.data as { text: string }).text;
  expect(markdownText).not.toContain('SECRET_E2E_TOK');
  expect(markdownText).not.toContain('sk-e2e-secret-9911');

  await connectShared(page);
  const input = page.getByRole('textbox', { name: 'Import context text' });
  // Use native HTMLInputElement value setter (per HTML spec strips CR/LF for type=text) + React change dispatch.
  await input.evaluate((el, text) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, markdownText);
  const singleLineValue = await input.inputValue();
  expect(singleLineValue).not.toContain('\n');
  expect(singleLineValue).toContain('RCPCTX1:');
  const beforeIds = ((await api('/v1/documents')).documents as { id: string }[]).map(d => d.id);
  const { parseClipboardDocument } = await import('@rcp/clipboard');
  const expectedSubset = parseClipboardDocument(singleLineValue).document;
  await page.getByRole('button', { name: 'Import plain text' }).click();
  // PlainTextImport navigates into editor on success.
  await expect(page.locator('[data-rcp-viewport]')).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => ((await api('/v1/documents')).documents as unknown[]).length).toBe(beforeIds.length + 1);

  const docs = ((await api('/v1/documents')).documents as { id: string; title: string }[]);
  const importedMeta = docs.find(d => !beforeIds.includes(d.id))!;
  expect(importedMeta).toBeDefined();
  expect(importedMeta.title).toBe(expectedSubset.title);
  const importedSnap = await api(`/v1/documents/${importedMeta.id}`) as unknown as RcpDocument;
  expect(Object.keys(importedSnap.nodes)).toHaveLength(Object.keys(expectedSubset.nodes).length);
  const importedLeaf = Object.values(importedSnap.nodes).find(n => n.type === 'display.metric')!;
  expect(importedLeaf.id).not.toBe('leaf');
  expect(importedSnap.variables[importedLeaf.bindings.value.split('.')[0]]).toBeDefined();
  expect(JSON.stringify(importedSnap)).not.toContain('SECRET_E2E_TOK');
  expect(JSON.stringify(importedSnap)).not.toContain('sk-e2e-secret-9911');

  // Second browser context sees and opens the imported document with identical content.
  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  await connectShared(page2);
  await page2.locator(`[data-doc-id="${importedMeta.id}"]`).getByRole('button', { name: 'Open' }).click();
  await expect(page2.locator('[data-rcp-viewport]')).toBeVisible();
  await expect(page2.locator('header').getByText(importedMeta.title)).toBeVisible();
  await ctx2.close();
});
