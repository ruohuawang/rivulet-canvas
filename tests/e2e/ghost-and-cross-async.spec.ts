import { test, expect } from '@playwright/test';
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createEmptyDocument, type Json, type PatchOperation, type RcpDocument, type RcpNode } from '@rcp/protocol';

let directory: string;
let service: ChildProcessWithoutNullStreams | undefined;
let bridgeUrl = '';
const token = randomBytes(32).toString('hex');
let txCounter = 0;

async function startService() {
  service = spawn(process.execPath, ['dist/bridge/server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, RCP_BRIDGE_PORT: '0', RCP_BRIDGE_STORE_DIR: directory, RCP_BRIDGE_TOKEN: token, RCP_BRIDGE_ORIGINS: 'http://127.0.0.1:4173' },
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
}

async function stopService() {
  if (!service || service.exitCode !== null) { service = undefined; return; }
  const proc = service;
  service = undefined;
  proc.kill('SIGKILL');
  await new Promise<void>(resolve => { proc.once('exit', () => resolve()); });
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

function makeNode(id: string, partial: Omit<Partial<RcpNode>, 'transform'> & { transform?: Partial<RcpNode['transform']> } = {}): RcpNode {
  const { transform, ...rest } = partial;
  return {
    id, type: 'primitive.rect', componentVersion: 1, parentId: null,
    transform: { x: 20, y: 20, width: 160, height: 80, rotation: 0, ...(transform ?? {}) },
    z: 1, locked: false, hidden: false, props: { label: id }, style: {}, bindings: {}, sourceIds: [],
    ...rest,
  };
}

async function postTx(docId: string, origin: 'agent' | 'user' | 'system', operations: PatchOperation[]) {
  const current = await api(`/v1/documents/${docId}`) as unknown as RcpDocument;
  txCounter += 1;
  const result = await api(`/v1/documents/${docId}/transactions`, 'POST', {
    id: `tx-e2e-${docId.slice(-6)}-${txCounter}-${Math.random().toString(36).slice(2, 6)}`,
    documentId: docId, baseRevision: current.revision, actorId: origin === 'user' ? 'local-user' : 'ext-agent',
    origin, operations,
  }) as { status: string; previewId?: string; revision?: number; code?: string; message?: string };
  return result;
}

async function connectAndOpen(page: import('@playwright/test').Page, docId: string) {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Bridge URL' }).fill(bridgeUrl);
  await page.getByRole('textbox', { name: 'Bridge token' }).fill(token);
  await page.getByRole('button', { name: 'Connect shared workspace' }).click();
  await expect(page.getByText('Workspace connection: Shared')).toBeVisible();
  await page.locator(`[data-doc-id="${docId}"]`).getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('[data-rcp-viewport]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __rcpPerf: { doc(): RcpDocument } }).__rcpPerf.doc()?.id)).toBe(docId);
}

async function screenPointOfLocal(page: import('@playwright/test').Page, id: string, lx: number, ly: number) {
  // __rcpPerf.doc() ref is synced in a passive effect after DOM commit; poll before reading under CI load.
  await expect.poll(() => page.evaluate(nodeId => Boolean((window as unknown as { __rcpPerf: { doc(): RcpDocument } }).__rcpPerf.doc().nodes[nodeId]), id)).toBe(true);
  return page.evaluate(({ nodeId, x, y }) => {
    const w = (window as unknown as { __rcpPerf: { doc(): RcpDocument; camera(): { tx: number; ty: number; scale: number } } }).__rcpPerf;
    const doc = w.doc(), cam = w.camera();
    const n = doc.nodes[nodeId];
    // All cross-async fixture nodes have rotation 0 and parent chain axis-aligned except pFrame rotation 0.
    let wx = n.transform.x + x, wy = n.transform.y + y, p = n.parentId;
    while (p) { const pn = doc.nodes[p]; wx += pn.transform.x; wy += pn.transform.y; p = pn.parentId; }
    const vp = (document.querySelector('[data-rcp-viewport]') as HTMLElement).getBoundingClientRect();
    return { x: vp.left + wx * cam.scale + cam.tx, y: vp.top + wy * cam.scale + cam.ty };
  }, { nodeId: id, x: lx, y: ly });
}

test.beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'rcp-ghost-e2e-'));
  execFileSync(process.execPath, ['scripts/build-bridge.mjs'], { cwd: process.cwd() });
  await startService();
});

test.afterAll(async () => {
  await stopService();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('C03/C10 Ghost DOM: read-only candidate controls, edges, variable diffs, closure partial accept, reject, stale guard, zero remote image fetches', async ({ page }) => {
  test.setTimeout(90000);
  const doc = createEmptyDocument('Ghost DOM shared');
  doc.nodes.nBase = makeNode('nBase', { transform: { x: 100, y: 100, width: 160, height: 80 } });
  doc.nodes.nDoomed = makeNode('nDoomed', { transform: { x: 420, y: 120, width: 140, height: 70 } });
  doc.variables.vExisting = { type: 'number', value: 0.2, min: 0, max: 1 };
  doc.nodes.slExisting = makeNode('slExisting', {
    type: 'control.slider', transform: { x: 100, y: 260, width: 220, height: 90 },
    props: { label: 'ExistingSlider', value: 0.2, min: 0, max: 1, step: 0.05 }, bindings: { value: 'vExisting' },
  });
  await api('/v1/documents', 'POST', { document: doc });

  const remoteHits: string[] = [];
  page.on('request', req => { if (req.url().includes('ghost-pixel.png')) remoteHits.push(req.url()); });

  await connectAndOpen(page, doc.id);
  await expect(page.locator('[data-node-id="nBase"]')).toBeVisible();
  await page.evaluate(() => (window as unknown as { __rcpPerf: { setCamera(c: { tx: number; ty: number; scale: number }): void } }).__rcpPerf.setCamera({ tx: 20, ty: 20, scale: 1 }));

  const pending1 = await postTx(doc.id, 'agent', [
    { op: 'add', path: '/variables/vGhost', value: { type: 'number', value: 0.8, min: 0, max: 1 } },
    { op: 'add', path: '/nodes/pGhost', value: makeNode('pGhost', { type: 'primitive.frame', transform: { x: 700, y: 100, width: 300, height: 220 }, props: { label: 'ParentGhost' } }) as unknown as Json },
    { op: 'add', path: '/nodes/cGhost', value: makeNode('cGhost', { parentId: 'pGhost', transform: { x: 20, y: 40, width: 120, height: 60 }, props: { label: 'ChildGhost' } }) as unknown as Json },
    { op: 'add', path: '/nodes/slGhost', value: makeNode('slGhost', { type: 'control.slider', transform: { x: 100, y: 420, width: 220, height: 90 }, props: { label: 'GhostGain', value: 0.8, min: 0, max: 1, step: 0.05 }, bindings: { value: 'vGhost' } }) as unknown as Json },
    { op: 'add', path: '/nodes/imgGhost', value: makeNode('imgGhost', { type: 'primitive.image', transform: { x: 700, y: 400, width: 200, height: 140 }, props: { label: 'GhostImage', src: 'http://127.0.0.1:9/ghost-pixel.png' } }) as unknown as Json },
    { op: 'add', path: '/edges/eGhost', value: { id: 'eGhost', source: { nodeId: 'nBase', portId: 'out' }, target: { nodeId: 'slGhost', portId: 'in' }, kind: 'visual', props: {} } },
  ]);
  expect(pending1.status).toBe('pending');

  await expect(page.getByTestId('ghost-summary')).toBeVisible();
  const slCand = page.locator('[data-ghost-candidate-id="slGhost"]');
  await expect(slCand).toBeVisible();
  await expect(slCand).toContainText('GhostGain');
  await expect(slCand.locator('input[type="range"][data-control-kind="slider"]')).toBeDisabled();
  await expect(page.locator('[data-ghost-edge-id="eGhost"]')).toHaveCount(1);
  await expect(page.locator('[data-var-change="variables/vGhost"]')).toBeVisible();
  const imgCand = page.locator('[data-ghost-candidate-id="imgGhost"]');
  await expect(imgCand).toBeVisible();
  await expect(imgCand).toContainText('Image asset not embedded in text export');
  await expect(imgCand.locator('img')).toHaveCount(0);
  expect(remoteHits).toEqual([]);

  // Partial selection: only childGhost selected; parentGhost implied by closure.
  const boxes = page.locator('input[type="checkbox"][aria-label^="Select "]');
  const count = await boxes.count();
  expect(count).toBeGreaterThan(3);
  for (let i = 0; i < count; i++) {
    const b = boxes.nth(i);
    const label = await b.getAttribute('aria-label');
    if (label === 'Select nodes/cGhost') { if (!(await b.isChecked())) await b.check(); }
    else if (await b.isChecked()) await b.uncheck();
  }
  await expect(page.getByTestId('ghost-closure')).toContainText('nodes/pGhost');
  expect(Number(await page.getByTestId('ghost-closure').getAttribute('data-implied-count'))).toBeGreaterThanOrEqual(1);

  const revBeforeAccept = (await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument).revision;
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect.poll(async () => (await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument).revision).toBe(revBeforeAccept + 1);
  const afterPartial = await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument;
  expect(afterPartial.nodes.cGhost).toBeDefined();
  expect(afterPartial.nodes.pGhost).toBeDefined();
  expect(afterPartial.nodes.slGhost).toBeUndefined();
  expect(afterPartial.nodes.imgGhost).toBeUndefined();
  expect(afterPartial.variables.vGhost).toBeUndefined();
  expect(afterPartial.edges.eGhost).toBeUndefined();
  await expect(page.locator('[data-ghost-layer]')).toHaveCount(0);
  await expect(page.getByText('No pending Agent proposals.')).toBeVisible();

  // Reject leaves revision and document untouched.
  const rejectTx = await postTx(doc.id, 'agent', [{ op: 'remove', path: '/nodes/nDoomed' }]);
  expect(rejectTx.status).toBe('pending');
  await expect(page.getByTestId('ghost-summary')).toBeVisible();
  const revBeforeReject = (await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument).revision;
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(page.getByText('No pending Agent proposals.')).toBeVisible();
  await expect(page.locator('[data-ghost-layer]')).toHaveCount(0);
  expect((await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument).revision).toBe(revBeforeReject);
  expect((await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument).nodes.nDoomed).toBeDefined();

  // Stale preview after an external commit: alert + disabled Accept + candidate layer hidden.
  const staleTx = await postTx(doc.id, 'agent', [{ op: 'remove', path: '/nodes/nDoomed' }]);
  expect(staleTx.status).toBe('pending');
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toBeEnabled();
  await expect(page.locator('[data-ghost-layer]')).toBeVisible();

  const sysCommit = await postTx(doc.id, 'system', [{ op: 'replace', path: '/title', value: 'External title bump' }]);
  expect(sysCommit.status).toBe('committed');
  await expect(page.getByRole('alert')).toContainText('Document changed since this proposal');
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toBeDisabled();
  await expect(page.locator('[data-ghost-layer]')).toHaveCount(0);
  expect(remoteHits).toEqual([]);
});

test('C04/C08 cross-async shared mode: agent commits during browser move, child move, connect, pen, and auto-layout never apply stale results', async ({ page }) => {
  test.setTimeout(90000);
  const doc = createEmptyDocument('Cross async shared');
  doc.nodes.mA = makeNode('mA', { transform: { x: 100, y: 100, width: 140, height: 80 }, z: 1 });
  doc.nodes.mB = makeNode('mB', { transform: { x: 420, y: 140, width: 140, height: 80 }, z: 2 });
  doc.nodes.pFrame = makeNode('pFrame', { type: 'primitive.frame', transform: { x: 650, y: 100, width: 300, height: 240 }, z: 1, props: { label: 'ParentFrame' } });
  doc.nodes.cInner = makeNode('cInner', { parentId: 'pFrame', transform: { x: 30, y: 50, width: 110, height: 60 }, z: 2 });
  await api('/v1/documents', 'POST', { document: doc });

  await connectAndOpen(page, doc.id);
  await expect(page.locator('[data-node-id="mA"]')).toBeVisible();
  await page.evaluate(() => {
    const p = (window as unknown as { __rcpPerf: { setCamera(c: { tx: number; ty: number; scale: number }): void; setSnapEnabled(v: boolean): void } }).__rcpPerf;
    p.setCamera({ tx: 60, ty: 60, scale: 1 }); p.setSnapEnabled(false);
  });
  const vp = page.locator('[data-rcp-viewport]');

  // 1) Move interrupted by agent commit on same node.
  const p1 = await screenPointOfLocal(page, 'mA', 40, 30);
  await page.mouse.move(p1.x, p1.y); await page.mouse.down();
  await page.mouse.move(p1.x + 40, p1.y + 20, { steps: 5 });
  await expect(vp).toHaveAttribute('data-drag-invalidated-nodes', '1');
  const moveRev0 = (await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument).revision;
  const agentMove = await postTx(doc.id, 'system', [
    { op: 'replace', path: '/nodes/mA/transform/x', value: 700 },
    { op: 'replace', path: '/nodes/mA/transform/y', value: 500 },
  ]);
  expect(agentMove.status).toBe('committed');
  await expect(vp).toHaveAttribute('data-drag-invalidated-nodes', '0');
  await page.mouse.move(p1.x + 160, p1.y + 90, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const afterMoveDoc = await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument;
  expect(afterMoveDoc.revision).toBe(moveRev0 + 1);
  expect(afterMoveDoc.nodes.mA.transform).toMatchObject({ x: 700, y: 500 });

  // 2) Child move interrupted by agent commit on ancestor frame.
  const cp = await screenPointOfLocal(page, 'cInner', 30, 20);
  await page.mouse.move(cp.x, cp.y); await page.mouse.down();
  await page.mouse.move(cp.x + 30, cp.y + 20, { steps: 4 });
  await expect.poll(async () => Number(await vp.getAttribute('data-drag-invalidated-nodes'))).toBeGreaterThan(0);
  const revBeforeAnc = afterMoveDoc.revision;
  const ancCommit = await postTx(doc.id, 'system', [{ op: 'replace', path: '/nodes/pFrame/transform/x', value: 880 }]);
  expect(ancCommit.status).toBe('committed');
  await expect(vp).toHaveAttribute('data-drag-invalidated-nodes', '0');
  await page.mouse.up();
  await page.waitForTimeout(200);
  const afterAnc = await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument;
  expect(afterAnc.revision).toBe(revBeforeAnc + 1);
  expect(afterAnc.nodes.pFrame.transform.x).toBe(880);
  expect(afterAnc.nodes.cInner.transform.x).toBe(30);

  // 3) Connect interrupted by agent commit -> no stale edge.
  await page.getByRole('button', { name: 'Connect (C)', exact: true }).click();
  const fromB = await screenPointOfLocal(page, 'mB', 50, 30);
  const toA = await screenPointOfLocal(page, 'mA', 50, 30);
  const edgeCountBefore = Object.keys((await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument).edges).length;
  await page.mouse.move(fromB.x, fromB.y); await page.mouse.down();
  await page.mouse.move(fromB.x + 30, fromB.y + 20, { steps: 3 });
  const connCommit = await postTx(doc.id, 'system', [{ op: 'replace', path: '/title', value: 'Agent title during connect' }]);
  expect(connCommit.status).toBe('committed');
  await page.waitForTimeout(150);
  await page.mouse.move(toA.x, toA.y, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByRole('status')).toContainText('Canvas changed during');
  const afterConn = await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument;
  expect(Object.keys(afterConn.edges)).toHaveLength(edgeCountBefore);

  // 4) Pen interrupted by agent commit -> no stale ink node.
  await page.getByRole('button', { name: 'Ink (P)', exact: true }).click();
  await page.mouse.move(fromB.x, fromB.y + 180);
  await page.mouse.down();
  await page.mouse.move(fromB.x + 50, fromB.y + 210, { steps: 4 });
  const penCommit = await postTx(doc.id, 'system', [{ op: 'replace', path: '/title', value: 'Agent title during pen' }]);
  expect(penCommit.status).toBe('committed');
  await page.mouse.move(fromB.x + 90, fromB.y + 230, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByRole('status')).toContainText('Canvas changed during');
  const afterPen = await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument;
  expect(Object.values(afterPen.nodes).filter(n => n.type === 'sketch.ink')).toHaveLength(0);
  await page.keyboard.press('v');

  // 5) Auto-layout cross-revision guard: agent commit while ELK chunk loads -> layout discarded.
  let elkDelayed = false;
  await page.route('**/*elk*', async route => {
    elkDelayed = true;
    await new Promise(r => setTimeout(r, 700));
    await route.continue();
  });
  await page.getByRole('button', { name: 'Auto layout' }).click();
  await expect.poll(() => elkDelayed, { timeout: 15000 }).toBe(true);
  await page.waitForTimeout(120);
  const revBeforeLayout = (await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument).revision;
  const layoutInterference = await postTx(doc.id, 'system', [
    { op: 'replace', path: '/nodes/mB/transform/x', value: 888 },
    { op: 'replace', path: '/nodes/mB/transform/y', value: 333 },
  ]);
  expect(layoutInterference.status).toBe('committed');
  await expect(page.getByRole('status').filter({ hasText: 'Canvas changed during auto layout. Please retry.' })).toBeVisible();
  const afterLayout = await api(`/v1/documents/${doc.id}`) as unknown as RcpDocument;
  expect(afterLayout.revision).toBe(revBeforeLayout + 1);
  expect(afterLayout.nodes.mB.transform).toMatchObject({ x: 888, y: 333 });
  await page.unroute('**/*elk*');
});
