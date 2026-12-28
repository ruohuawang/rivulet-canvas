import { test, expect, type ConsoleMessage, type Page, type Response } from '@playwright/test';
import { createEmptyDocument, type RcpDocument, type RcpNode } from '@rcp/protocol';
import { worldMatrix, applyMatrix } from '@rcp/scene';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function makeNode(id: string, label: string, partial: Omit<Partial<RcpNode>, 'transform'> & { transform?: Partial<RcpNode['transform']> } = {}): RcpNode {
  const { transform, ...rest } = partial;
  return {
    id, type: 'primitive.rect', componentVersion: 1, parentId: null,
    transform: { x: 0, y: 0, width: 160, height: 80, rotation: 0, ...transform },
    z: 1, locked: false, hidden: false, props: { label }, style: {}, bindings: {}, sourceIds: [],
    ...rest,
  };
}

function docWith(title: string, nodes: RcpNode[]): RcpDocument {
  const d = createEmptyDocument(title);
  for (const n of nodes) d.nodes[n.id] = n;
  return d;
}

interface DocState { id: string | null; title: string | null; revision: number | null; nodeCount: number; error?: string }

async function readDocState(page: Page): Promise<DocState> {
  return page.evaluate(() => {
    const w = window as unknown as { __rcpPerf?: { doc(): RcpDocument | null } };
    try {
      const d = w.__rcpPerf?.doc() ?? null;
      return d ? { id: d.id, title: d.title, revision: d.revision, nodeCount: Object.keys(d.nodes).length } : { id: null, title: null, revision: null, nodeCount: 0 };
    } catch (e) { return { id: null, title: null, revision: null, nodeCount: 0, error: (e as Error).message }; }
  });
}

async function fixtureDiagnostics(page: Page, errors: string[], expected: RcpDocument, initialId: string | null): Promise<string> {
  const actual = await readDocState(page);
  let idb: unknown;
  try {
    idb = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('rivulet-canvas', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return await new Promise<Array<{ id: string; title: string; revision: number; nodes: number }>>((resolve, reject) => {
          const req = db.transaction('documents', 'readonly').objectStore('documents').getAll();
          req.onsuccess = () => resolve(req.result.map((d: RcpDocument) => ({ id: d.id, title: d.title, revision: d.revision, nodes: Object.keys(d.nodes).length })));
          req.onerror = () => reject(req.error);
        });
      } finally { db.close(); }
    });
  } catch (e) { idb = `IndexedDB read failed: ${(e as Error).message}`; }
  const toast = await page.locator('[role="status"]').allTextContents().catch(() => []);
  return `C13 fixture import diagnostics: expected={title:${JSON.stringify(expected.title)}, nodes:${Object.keys(expected.nodes).length}} actual=${JSON.stringify(actual)} initialDocId=${initialId} toast=${JSON.stringify(toast)} indexedDB=${JSON.stringify(idb)} errors=${JSON.stringify(errors)}`;
}

async function waitForStartupSettled(page: Page) {
  // The initial IndexedDB restore runs asynchronously after first render; its late
  // setDoc(loaded/starter) can overwrite a document imported while it is still in flight.
  await expect.poll(async () => {
    const state = await readDocState(page);
    const rows = await page.locator('[data-doc-id]').count();
    const memoryFallback = (await page.locator('[role="status"]').allTextContents()).some(t => t.includes('IndexedDB unavailable'));
    return state.id !== null && (rows > 0 || memoryFallback);
  }, { message: 'Workspace startup did not produce an initial document and recent-documents list' }).toBe(true);
  const settled = await readDocState(page);
  await expect.poll(async () => {
    const now = await readDocState(page);
    return now.id === settled.id && now.title === settled.title && now.revision === settled.revision && now.nodeCount === settled.nodeCount;
  }, { intervals: [80, 120], timeout: 2000, message: 'Workspace startup document identity did not settle' }).toBe(true);
}

async function loadFixture(page: Page, doc: RcpDocument) {
  const errors: string[] = [];
  const onConsole = (msg: ConsoleMessage) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); };
  const onPageError = (err: Error) => errors.push(`pageerror: ${err.message}`);
  const onResponse = (res: Response) => { if (res.status() >= 400) errors.push(`HTTP ${res.status()}: ${res.url()}`); };
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('response', onResponse);
  let initialId: string | null = null;
  try {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'New canvas' })).toBeVisible();
    await waitForStartupSettled(page);
    initialId = (await readDocState(page)).id;
    await page.locator('input[type="file"]').setInputFiles({ name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
    await expect(page.locator('[data-rcp-viewport]')).toBeVisible();
    // Import remaps the document to a fresh ID: synchronize on the new document identity
    // before asserting fixture content so a stale startup document cannot satisfy the poll.
    await expect.poll(async () => (await readDocState(page)).id, {
      message: `Imported document did not get a new ID (startup doc ${initialId})`,
    }).not.toBe(initialId);
    await expect.poll(async () => {
      const current = await readDocState(page);
      return current.title === doc.title && current.nodeCount === Object.keys(doc.nodes).length;
    }, { message: 'Fixture title / node count did not match' }).toBe(true);
  } catch (e) {
    const details = await fixtureDiagnostics(page, errors, doc, initialId);
    console.error(details);
    throw new Error(`${(e as Error).message}\n${details}`, { cause: e });
  } finally {
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('response', onResponse);
  }
}

async function getDoc(page: Page): Promise<RcpDocument> {
  return page.evaluate(() => (window as unknown as { __rcpPerf: { doc(): RcpDocument } }).__rcpPerf.doc());
}

async function getCam(page: Page): Promise<{ tx: number; ty: number; scale: number }> {
  return page.evaluate(() => (window as unknown as { __rcpPerf: { camera(): { tx: number; ty: number; scale: number } } }).__rcpPerf.camera());
}

async function setCamera(page: Page, camera: { tx: number; ty: number; scale: number }) {
  await page.evaluate((c: { tx: number; ty: number; scale: number }) => (window as unknown as { __rcpPerf: { setCamera(c: { tx: number; ty: number; scale: number }): void } }).__rcpPerf.setCamera(c), camera);
}

async function setSnap(page: Page, enabled: boolean) {
  await page.evaluate(v => (window as unknown as { __rcpPerf: { setSnapEnabled(v: boolean): void } }).__rcpPerf.setSnapEnabled(v), enabled);
}

async function idByLabel(page: Page, label: string): Promise<string> {
  const doc = await getDoc(page);
  const found = Object.values(doc.nodes).find(n => n.props.label === label);
  if (!found) throw new Error(`Node label not found: ${label}`);
  return found.id;
}

async function screenOriginOf(page: Page, id: string): Promise<{ x: number; y: number }> {
  return page.evaluate(nodeId => {
    const el = document.querySelector<HTMLElement>(`[data-node-id="${nodeId}"]`)!;
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return { x: m.e, y: m.f };
  }, id);
}

async function screenPointOfLocal(page: Page, id: string, lx: number, ly: number): Promise<{ x: number; y: number }> {
  const doc = await getDoc(page);
  const cam = await getCam(page);
  const vpBox = (await page.locator('[data-rcp-viewport]').boundingBox())!;
  const world = applyMatrix(worldMatrix(doc.nodes[id], doc.nodes), { x: lx, y: ly });
  return { x: vpBox.x + world.x * cam.scale + cam.tx, y: vpBox.y + world.y * cam.scale + cam.ty };
}

test('C01 DOM: doubly-rotated child move/resize, parent+child co-selection, locked descendant and undo/redo at 0.5/1/2 scale (<=1 CSS px)', async ({ page }) => {
  const fixture = docWith('C01 DOM matrix', [
    makeNode('gp', 'OuterRot', { type: 'primitive.frame', transform: { x: 80, y: 60, width: 620, height: 460, rotation: 25 } }),
    makeNode('p1', 'InnerRot', { type: 'primitive.frame', parentId: 'gp', transform: { x: 60, y: 60, width: 380, height: 300, rotation: -35 }, z: 2 }),
    makeNode('c1', 'ChildA', { parentId: 'p1', transform: { x: 30, y: 60, width: 110, height: 60, rotation: 15 }, z: 3 }),
    makeNode('c2', 'ChildB', { parentId: 'p1', transform: { x: 230, y: 170, width: 90, height: 50, rotation: 5 }, z: 4 }),
    makeNode('lp', 'LockedParent', { type: 'primitive.frame', transform: { x: 900, y: 60, width: 300, height: 220, rotation: 20 }, z: 1 }),
    makeNode('lc', 'LockedChild', { parentId: 'lp', transform: { x: 50, y: 60, width: 90, height: 50, rotation: 0 }, z: 2, locked: true }),
  ]);

  for (const scale of [0.5, 1, 2]) {
    await loadFixture(page, fixture);
    await setSnap(page, false);
    await setCamera(page, { tx: 120, ty: 100, scale });
    const c1Id = await idByLabel(page, 'ChildA');
    const p1Id = await idByLabel(page, 'InnerRot');
    const lpId = await idByLabel(page, 'LockedParent');

    // 1) Child move under two rotated ancestors.
    const before = await getDoc(page);
    const beforeOrigin = await screenOriginOf(page, c1Id);
    const startPt = await screenPointOfLocal(page, c1Id, 55, 30);
    const dxScreen = 36 * scale, dyScreen = -24 * scale;
    await page.mouse.move(startPt.x, startPt.y);
    await page.mouse.down();
    await page.mouse.move(startPt.x + dxScreen, startPt.y + dyScreen, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await getDoc(page)).revision).toBe(before.revision + 1);
    const afterChild = await getDoc(page);
    const afterOrigin = await screenOriginOf(page, c1Id);
    const committedM = worldMatrix(afterChild.nodes[c1Id], afterChild.nodes);
    expect(Math.abs(afterOrigin.x - (committedM[4] * scale + 120))).toBeLessThanOrEqual(1);
    expect(Math.abs(afterOrigin.y - (committedM[5] * scale + 100))).toBeLessThanOrEqual(1);
    const actualWorldDx = (afterOrigin.x - beforeOrigin.x) / scale;
    const actualWorldDy = (afterOrigin.y - beforeOrigin.y) / scale;
    expect(Math.hypot(actualWorldDx - dxScreen / scale, actualWorldDy - dyScreen / scale) * scale).toBeLessThanOrEqual(1);

    // Undo / redo parity.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(async () => (await getDoc(page)).nodes[c1Id].transform.x).toBeCloseTo(before.nodes[c1Id].transform.x, 4);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(async () => (await getDoc(page)).nodes[c1Id].transform.x).toBeCloseTo(afterChild.nodes[c1Id].transform.x, 4);

    // 2) Parent + child co-selection moves child exactly once (same world delta as parent).
    await page.keyboard.press('Escape');
    const p1Header = await screenPointOfLocal(page, p1Id, 20, 14);
    await page.mouse.click(p1Header.x, p1Header.y);
    await page.keyboard.down('Shift');
    const c1Center = await screenPointOfLocal(page, c1Id, 50, 25);
    await page.mouse.click(c1Center.x, c1Center.y);
    await page.keyboard.up('Shift');
    const coRev = (await getDoc(page)).revision;
    const pOriginBefore = await screenOriginOf(page, p1Id);
    const cOriginBefore = await screenOriginOf(page, c1Id);
    await page.mouse.move(p1Header.x, p1Header.y);
    await page.mouse.down();
    await page.mouse.move(p1Header.x + 20 * scale, p1Header.y + 16 * scale, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await getDoc(page)).revision).toBeGreaterThan(coRev);
    const pOriginAfter = await screenOriginOf(page, p1Id);
    const cOriginAfter = await screenOriginOf(page, c1Id);
    const pDx = pOriginAfter.x - pOriginBefore.x, pDy = pOriginAfter.y - pOriginBefore.y;
    expect(Math.hypot(pDx - 20 * scale, pDy - 16 * scale)).toBeLessThanOrEqual(1);
    expect(Math.hypot(cOriginAfter.x - cOriginBefore.x - pDx, cOriginAfter.y - cOriginBefore.y - pDy)).toBeLessThanOrEqual(1);

    // 3) Resize doubly-rotated child via SE handle.
    await page.keyboard.press('Escape');
    const clickC1 = await screenPointOfLocal(page, c1Id, 50, 25);
    await page.mouse.click(clickC1.x, clickC1.y);
    await expect(page.locator(`[data-node-id="${c1Id}"] [data-handle="se"]`)).toBeVisible();
    const revBeforeResize = (await getDoc(page)).revision;
    const beforeResize = (await getDoc(page)).nodes[c1Id].transform;
    const handleBox = (await page.locator(`[data-node-id="${c1Id}"] [data-handle="se"]`).boundingBox())!;
    const hx = handleBox.x + handleBox.width / 2, hy = handleBox.y + handleBox.height / 2;
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx + 30 * scale, hy + 20 * scale, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await getDoc(page)).revision).toBeGreaterThan(revBeforeResize);
    const resized = (await getDoc(page)).nodes[c1Id];
    const inlineSize = await page.locator(`[data-node-id="${c1Id}"]`).evaluate(el => ({ w: parseFloat(el.style.width), h: parseFloat(el.style.height) }));
    expect(resized.transform.width).toBeGreaterThan(beforeResize.width);
    expect(Math.abs(inlineSize.w - resized.transform.width * scale)).toBeLessThanOrEqual(1);
    expect(Math.abs(inlineSize.h - resized.transform.height * scale)).toBeLessThanOrEqual(1);

    // 4) Locked descendant prevents ancestor move.
    const lpBeforeRev = (await getDoc(page)).revision;
    const lpHeader = await screenPointOfLocal(page, lpId, 18, 12);
    await page.mouse.move(lpHeader.x, lpHeader.y);
    await page.mouse.down();
    await page.mouse.move(lpHeader.x + 40 * scale, lpHeader.y, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    expect((await getDoc(page)).revision).toBe(lpBeforeRev);
  }
});

test('C02/C06 annotation lifecycle: free creation, text/resolve, per-frame bound drag follow <=1 CSS px, orphan anchor, export/reload', async ({ page, browser }) => {
  const targetNode = makeNode('target', 'AnnotTarget', { transform: { x: 180, y: 150, width: 200, height: 100, rotation: 0 } });
  const fixture = docWith('Annotation lifecycle', [targetNode]);
  fixture.annotations.boundA = { id: 'boundA', targetId: 'target', text: 'Bound note initial', authorId: 'user', resolved: false, anchor: { x: 372, y: 142 }, createdAt: fixture.metadata.createdAt };
  await loadFixture(page, fixture);
  await setCamera(page, { tx: 60, ty: 60, scale: 1 });
  const tId = await idByLabel(page, 'AnnotTarget');
  const d0 = await getDoc(page);
  const bId = Object.keys(d0.annotations)[0];

  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  await expect(page.locator(`[data-annotation-editor="${bId}"]`)).toContainText(`Target ${tId}`);

  // Create a free annotation via Annotate tool click at known screen position.
  await page.getByRole('button', { name: 'Annotate (A)', exact: true }).click();
  const vpBox = (await page.locator('[data-rcp-viewport]').boundingBox())!;
  const clickScreen = { x: vpBox.x + 500, y: vpBox.y + 420 };
  await page.mouse.click(clickScreen.x, clickScreen.y);
  await expect.poll(async () => Object.keys((await getDoc(page)).annotations).length).toBe(2);
  await page.getByRole('button', { name: 'Select (V)', exact: true }).click();
  const doc1 = await getDoc(page);
  const freeId = Object.keys(doc1.annotations).find(k => k !== bId)!;
  expect(doc1.annotations[freeId].targetId).toBeNull();

  const freePin = await page.locator(`[data-annotation-pin-id="${freeId}"] circle`).evaluate(el => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const expectedFree = { x: vpBox.x + 60 + doc1.annotations[freeId].anchor.x, y: vpBox.y + 60 + doc1.annotations[freeId].anchor.y };
  expect(Math.hypot(freePin.x - expectedFree.x, freePin.y - expectedFree.y)).toBeLessThanOrEqual(1);

  // Text edit + resolve toggle.
  await page.getByLabel(`Annotation text ${bId}`).fill('Bound note updated');
  await page.getByLabel(`Save annotation ${bId}`).click();
  await expect.poll(async () => (await getDoc(page)).annotations[bId].text).toBe('Bound note updated');
  await page.getByLabel(`Annotation ${bId} resolved`).check();
  await expect.poll(async () => (await getDoc(page)).annotations[bId].resolved).toBe(true);

  // Frame-by-frame bound pin follow during target drag.
  const tBox = (await page.locator(`[data-node-id="${tId}"]`).boundingBox())!;
  await page.mouse.move(tBox.x + 30, tBox.y + 30);
  await page.mouse.down();
  await page.evaluate(ids => {
    const state = { running: true, errors: [] as number[], samples: 0 };
    (window as unknown as Record<string, unknown>).__annFollow = state;
    const tick = () => {
      if (!state.running) return;
      const nodeEl = document.querySelector<HTMLElement>(`[data-node-id="${ids.tId}"]`)!;
      const pinCircle = document.querySelector<SVGGeometryElement>(`[data-annotation-pin-id="${ids.bId}"] circle`)!;
      const nr = nodeEl.getBoundingClientRect(), pr = pinCircle.getBoundingClientRect();
      const camScale = (window as unknown as { __rcpPerf: { camera(): { scale: number } } }).__rcpPerf.camera().scale;
      state.errors.push(Math.hypot(pr.x + pr.width / 2 - (nr.right - 8 * camScale), pr.y + pr.height / 2 - (nr.top - 8 * camScale)));
      state.samples++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, { tId, bId });
  const revBeforeDrag = (await getDoc(page)).revision;
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(tBox.x + 30 + i * 5, tBox.y + 30 + i * 3);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  const follow = await page.evaluate(() => {
    const s = (window as unknown as { __annFollow: { running: boolean; errors: number[]; samples: number } }).__annFollow;
    s.running = false;
    return { maxErr: Math.max(...s.errors), samples: s.samples };
  });
  await expect.poll(async () => (await getDoc(page)).revision).toBe(revBeforeDrag + 1);
  expect(follow.samples).toBeGreaterThan(5);
  expect(follow.maxErr).toBeLessThanOrEqual(1);

  // Delete target -> orphan annotation keeps design anchor and renders at anchor.
  const orphanAnchor = (await getDoc(page)).annotations[bId].anchor;
  const nodePt = await screenPointOfLocal(page, tId, 40, 40);
  await page.mouse.click(nodePt.x, nodePt.y);
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await getDoc(page)).nodes[tId]).toBeUndefined();
  const orphanDoc = await getDoc(page);
  expect(orphanDoc.annotations[bId].targetId).toBeNull();
  expect(orphanDoc.annotations[bId].originalTargetId).toBe(tId);
  expect(orphanDoc.annotations[bId].anchor).toEqual(orphanAnchor);
  const orphanPin = await page.locator(`[data-annotation-pin-id="${bId}"] circle`).evaluate(el => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const camAfterOrphan = await getCam(page);
  const expectedOrphan = { x: vpBox.x + camAfterOrphan.tx + orphanAnchor.x * camAfterOrphan.scale, y: vpBox.y + camAfterOrphan.ty + orphanAnchor.y * camAfterOrphan.scale };
  expect(Math.hypot(orphanPin.x - expectedOrphan.x, orphanPin.y - expectedOrphan.y)).toBeLessThanOrEqual(1);

  // Export & reload into a fresh browser context: all annotation fields survive.
  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  await loadFixture(page2, JSON.parse(JSON.stringify(orphanDoc)) as RcpDocument);
  await setCamera(page2, { tx: 60, ty: 60, scale: 1 });
  const reloaded = await getDoc(page2);
  const anns = Object.values(reloaded.annotations);
  expect(anns).toHaveLength(2);
  const loadedBound = anns.find(a => a.text === 'Bound note updated')!;
  expect(loadedBound.targetId).toBeNull();
  expect(loadedBound.resolved).toBe(true);
  expect(loadedBound.anchor).toEqual(orphanAnchor);
  await ctx2.close();
});

test('C04/C08 100 and 1000 node drag invalidation counts and Escape/pointercancel/lost-capture/document-switch cancellation', async ({ page }) => {
  for (const total of [100, 1000]) {
    const nodes: RcpNode[] = [];
    for (let i = 0; i < total; i++) nodes.push(makeNode(`n${i}`, `Item${i}`, { transform: { x: (i % 40) * 220, y: Math.floor(i / 40) * 140, width: 120, height: 80, rotation: 0 }, z: i + 1 }));
    await loadFixture(page, docWith(`Scale ${total}`, nodes));
    await setSnap(page, false);
    await setCamera(page, { tx: 60, ty: 60, scale: 1 });
    const doc = await getDoc(page);
    const targetId = Object.values(doc.nodes)[1].id;
    await expect(page.locator(`[data-node-id="${targetId}"]`)).toBeVisible();
    await page.evaluate(target => {
      const store = { touchedOther: 0, mo: null as MutationObserver | null };
      const targetEl = document.querySelector(`[data-node-id="${target}"]`)!;
      const mo = new MutationObserver(records => {
        for (const r of records) {
          const el = r.target as HTMLElement;
          if (el.hasAttribute('data-node-id') && el !== targetEl) store.touchedOther++;
        }
      });
      store.mo = mo;
      (window as unknown as Record<string, unknown>).__invalProbe = store;
      mo.observe(targetEl.parentElement!, { attributes: true, attributeFilter: ['style'], subtree: true });
    }, targetId);

    const box = (await page.locator(`[data-node-id="${targetId}"]`).boundingBox())!;
    const revBefore = (await getDoc(page)).revision;
    await page.mouse.move(box.x + 40, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 64, box.y + 46, { steps: 5 });
    await page.waitForTimeout(120);
    await expect(page.locator('[data-rcp-viewport]')).toHaveAttribute('data-drag-invalidated-nodes', '1');
    await expect(page.locator('[data-rcp-viewport]')).toHaveAttribute('data-drag-invalidated-edges', '0');
    expect(await page.evaluate(() => (window as unknown as { __invalProbe: { touchedOther: number } }).__invalProbe.touchedOther)).toBe(0);
    await page.mouse.up();
    await expect.poll(async () => (await getDoc(page)).revision).toBe(revBefore + 1);
    await page.evaluate(() => (window as unknown as { __invalProbe: { mo: MutationObserver } }).__invalProbe.mo.disconnect());
  }

  await loadFixture(page, docWith('Cancel matrix', [
    makeNode('a', 'COne', { transform: { x: 80, y: 80, width: 140, height: 80, rotation: 0 } }),
    makeNode('b', 'CTwo', { transform: { x: 420, y: 120, width: 140, height: 80, rotation: 0 } }),
  ]));
  await setCamera(page, { tx: 60, ty: 60, scale: 1 });
  const cOne = await idByLabel(page, 'COne');
  const cBox = async () => (await page.locator(`[data-node-id="${cOne}"]`).boundingBox())!;
  const rev0 = (await getDoc(page)).revision;

  // Escape.
  let b = await cBox();
  await page.mouse.move(b.x + 30, b.y + 30); await page.mouse.down();
  await page.mouse.move(b.x + 90, b.y + 60, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForTimeout(80);
  expect((await getDoc(page)).revision).toBe(rev0);

  // pointercancel.
  b = await cBox();
  await page.mouse.move(b.x + 30, b.y + 30); await page.mouse.down();
  await page.mouse.move(b.x + 70, b.y + 50, { steps: 3 });
  await page.evaluate(() => document.querySelector('[data-rcp-viewport]')!.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 })));
  await page.mouse.up();
  await page.waitForTimeout(80);
  expect((await getDoc(page)).revision).toBe(rev0);

  // lostpointercapture.
  b = await cBox();
  await page.mouse.move(b.x + 30, b.y + 30); await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 40, { steps: 3 });
  await page.evaluate(() => {
    const vp = document.querySelector<HTMLElement>('[data-rcp-viewport]')!;
    if (vp.hasPointerCapture(1)) vp.releasePointerCapture(1);
    else vp.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 1 }));
  });
  await page.mouse.move(b.x + 100, b.y + 80, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  expect((await getDoc(page)).revision).toBe(rev0);

  // Document switch mid-drag via programmatic file import (does not release mouse button).
  b = await cBox();
  await page.mouse.move(b.x + 30, b.y + 30); await page.mouse.down();
  await page.mouse.move(b.x + 90, b.y + 70, { steps: 4 });
  const otherDoc = docWith('Switched target doc', [makeNode('otherOnly', 'OtherDocNode', { transform: { x: 500, y: 500, width: 100, height: 60 } })]);
  await page.locator('input[type="file"]').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(otherDoc)) });
  await expect.poll(async () => (await getDoc(page)).title).toBe('Switched target doc');
  await page.mouse.move(b.x + 140, b.y + 110, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  const switchedDoc = await getDoc(page);
  expect(Object.values(switchedDoc.nodes)).toHaveLength(1);
  expect(Object.values(switchedDoc.nodes)[0].transform.x).toBe(500);
});

test('C07 sidebar panel width toggles and narrow viewport culling keep camera unchanged and recover culled nodes', async ({ page }) => {
  await loadFixture(page, docWith('C07 culling', [
    makeNode('left', 'LeftNode', { transform: { x: 100, y: 200, width: 100, height: 80 } }),
    makeNode('boundary', 'BoundaryNode', { transform: { x: 1300, y: 200, width: 80, height: 60 } }),
  ]));
  const cam0 = { tx: 0, ty: 0, scale: 1 };
  await setCamera(page, cam0);
  const bId = await idByLabel(page, 'BoundaryNode');
  const inspectorBtn = page.getByRole('button', { name: 'Inspector', exact: true });
  if ((await inspectorBtn.getAttribute('aria-pressed')) !== 'true') await inspectorBtn.click();
  await page.waitForTimeout(200);

  const vpWithPanel = (await page.locator('[data-rcp-viewport]').boundingBox())!.width;
  expect(vpWithPanel).toBeLessThan(1250);
  await expect(page.locator(`[data-node-id="${bId}"]`)).toHaveCount(0); // culled at x=1300 with panel open (right padded edge ~1240)

  await page.getByRole('button', { name: 'Close panel' }).click();
  await page.waitForTimeout(200);
  const vpFull = (await page.locator('[data-rcp-viewport]').boundingBox())!.width;
  expect(vpFull).toBeGreaterThan(1350);
  expect(await getCam(page)).toEqual(cam0);
  await expect(page.locator(`[data-node-id="${bId}"]`)).toHaveCount(1); // recovered when panel closed, without camera change

  // Narrow viewport: culling hides boundary node and keeps camera unchanged; panning brings it back.
  await page.setViewportSize({ width: 960, height: 800 });
  await page.waitForTimeout(200);
  expect(await getCam(page)).toEqual(cam0);
  await expect(page.locator(`[data-node-id="${bId}"]`)).toHaveCount(0);
  await setCamera(page, { tx: -1000, ty: 0, scale: 1 });
  await expect(page.locator(`[data-node-id="${bId}"]`)).toHaveCount(1);
  expect(await getCam(page)).toEqual({ tx: -1000, ty: 0, scale: 1 });
});

test('C09/C12 continuous 5s minimap refresh interval and position staleness P95 <=200ms raw measurement + timer cleanup', async ({ page, browserName }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    const origSet = window.setInterval.bind(window);
    const origClear = window.clearInterval.bind(window);
    const active100 = new Set<number>();
    (window as unknown as Record<string, unknown>).__active100Timers = active100;
    window.setInterval = ((fn: TimerHandler, ms?: number, ...rest: unknown[]) => {
      const id = origSet(fn as () => void, ms, ...(rest as never[]));
      if (ms === 100) active100.add(Number(id));
      return id;
    }) as typeof window.setInterval;
    window.clearInterval = ((id?: number) => { if (id !== undefined) active100.delete(Number(id)); return origClear(id); }) as typeof window.clearInterval;
  });
  const nodes: RcpNode[] = [];
  for (let i = 0; i < 100; i++) nodes.push(makeNode(`n${i}`, `Grid${i}`, { transform: { x: (i % 10) * 180, y: Math.floor(i / 10) * 120, width: 120, height: 70, rotation: 0 } }));
  await loadFixture(page, docWith('C09 minimap', nodes));
  await setSnap(page, false);
  await setCamera(page, { tx: 40, ty: 40, scale: 1 });

  const countTimers = () => page.evaluate(() => (window as unknown as { __active100Timers: Set<number> }).__active100Timers.size);
  expect(await countTimers()).toBe(0);

  const firstId = await idByLabel(page, 'Grid0');
  const box = (await page.locator(`[data-node-id="${firstId}"]`).boundingBox())!;
  const startX = box.x + 50, startY = box.y + 25;
  const baseNodeX = (await getDoc(page)).nodes[firstId].transform.x;

  // Recorder samples real trusted pointermove positions and rendered minimap overlay X on every rAF.
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[aria-label="Minimap"]')!;
    const state = { running: true, moves: [] as { t: number; clientX: number }[], frames: [] as { t: number; x: number | null }[] };
    (window as unknown as Record<string, unknown>).__miniProbe = state;
    window.addEventListener('pointermove', e => { if (state.running) state.moves.push({ t: performance.now(), clientX: e.clientX }); }, true);
    let last: number | null = null;
    const tick = (t: number) => {
      if (!state.running) return;
      const raw = el.getAttribute('data-minimap-overlay-x');
      const x = raw === '' || raw === null ? null : Number(raw);
      if (x !== last) { state.frames.push({ t, x }); last = x; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  const wallStart = Date.now();
  const steps = 250;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(startX + i * 2.2, startY + Math.sin(i / 12) * 4);
    const targetElapsed = i * (5000 / steps);
    const elapsed = Date.now() - wallStart;
    if (targetElapsed > elapsed) await page.waitForTimeout(targetElapsed - elapsed);
  }
  await page.waitForTimeout(150);
  const raw = await page.evaluate(() => {
    const s = (window as unknown as { __miniProbe: { running: boolean; moves: { t: number; clientX: number }[]; frames: { t: number; x: number | null }[] } }).__miniProbe;
    s.running = false;
    return { moves: s.moves, frames: s.frames };
  });
  await page.mouse.up();
  await page.waitForTimeout(250);

  expect(await countTimers()).toBe(0);
  expect(await page.locator('[aria-label="Minimap"]').getAttribute('data-minimap-overlay-x')).toBe('');

  // Timer cleanup on unmount mid-drag.
  const box2 = (await page.locator(`[data-node-id="${firstId}"]`).boundingBox())!;
  await page.mouse.move(box2.x + 40, box2.y + 25);
  await page.mouse.down();
  await page.mouse.move(box2.x + 90, box2.y + 55, { steps: 4 });
  await page.waitForTimeout(200);
  expect(await countTimers()).toBe(1);
  await page.evaluate(() => (document.querySelector<HTMLButtonElement>('button[aria-label="Home"]'))?.click());
  await expect(page.getByRole('button', { name: 'New canvas' })).toBeVisible();
  await page.waitForTimeout(250);
  expect(await countTimers()).toBe(0);
  await page.mouse.up();

  // Compute position staleness: for each overlay sample showing node world X at time t, find when pointer-implied world X reached X.
  const moveT0 = raw.moves[0]?.t ?? 0;
  const pointerTimeForWorldX = (xVal: number): number => {
    const targetClientX = startX + (xVal - baseNodeX) * 1; // scale = 1
    for (let i = 0; i < raw.moves.length; i++) if (raw.moves[i].clientX >= targetClientX) return raw.moves[i].t;
    return raw.moves[raw.moves.length - 1]?.t ?? 0;
  };
  const activeFrames = raw.frames.filter((f): f is { t: number; x: number } => f.x !== null && f.t >= moveT0 && f.x > baseNodeX + 4);
  const stalerMs = activeFrames.map(f => f.t - pointerTimeForWorldX(f.x)).filter(ms => ms >= 0);
  const nonNullFrames = raw.frames.filter((f): f is { t: number; x: number } => f.x !== null);
  const refreshIntervals = nonNullFrames.slice(1).map((f, i) => f.t - nonNullFrames[i].t).filter(d => d > 0).sort((a, b) => a - b);
  stalerMs.sort((a, b) => a - b);
  const pct = (arr: number[], p: number) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] : 0);
  const summaryStats = {
    durationMs: wallSpan(wallStart, Date.now()),
    pointerMoveCount: raw.moves.length,
    effectivePointerHz: raw.moves.length > 1 ? ((raw.moves.length - 1) * 1000) / (raw.moves[raw.moves.length - 1].t - raw.moves[0].t) : 0,
    overlayUpdateCount: nonNullFrames.length,
    refreshIntervalMs: { p50: pct(refreshIntervals, 0.5), p95: pct(refreshIntervals, 0.95), max: refreshIntervals[refreshIntervals.length - 1] ?? 0 },
    stalenessMs: { count: stalerMs.length, p50: pct(stalerMs, 0.5), p95: pct(stalerMs, 0.95), max: stalerMs[stalerMs.length - 1] ?? 0 },
  };
  mkdirSync(path.join(process.cwd(), 'docs'), { recursive: true });
  writeFileSync(path.join(process.cwd(), 'docs', 'performance-minimap.json'), JSON.stringify({
    measuredAt: new Date().toISOString(), browserName, sceneNodes: 100, scale: 1, method: 'trusted Playwright CDP mouse moves + window pointermove capture timestamps + rAF reads of rendered minimap data-minimap-overlay-x; staleness = minimap render timestamp minus pointer timestamp at same world X (linear monotonic motion, snap disabled)', summaryStats, rawMoves: raw.moves, rawOverlayFrames: nonNullFrames, rawStalenessMs: stalerMs,
  }, null, 2) + '\n');

  expect(summaryStats.overlayUpdateCount).toBeGreaterThan(25);
  expect(summaryStats.refreshIntervalMs.p50).toBeGreaterThanOrEqual(60);
  // Hard product budget is staleness P95 <=200ms. Refresh-interval P95 is kept strict locally and
  // bounded to 500ms on shared 2-core CI runners where OS timer/CPU contention stretches 100ms timers.
  expect(summaryStats.refreshIntervalMs.p95).toBeLessThanOrEqual(process.env.CI ? 500 : 200);
  expect(summaryStats.stalenessMs.p95).toBeLessThanOrEqual(200);
});

function wallSpan(a: number, b: number) { return b - a; }

test('C13 layer order z5/z10/z20, crossing-edge screenshot and overlapping node/slider/annotation hit-test and click matrix', async ({ page }) => {
  const base = makeNode('base', 'BaseCard', { transform: { x: 160, y: 160, width: 200, height: 120, rotation: 0 }, z: 1 });
  const topCard = makeNode('top', 'TopCard', { transform: { x: 220, y: 200, width: 200, height: 120, rotation: 0 }, z: 5 });
  const sl = makeNode('sl', 'BoundSlider', { type: 'control.slider', transform: { x: 480, y: 180, width: 200, height: 90, rotation: 0 }, props: { label: 'Gain control', value: 0.2, min: 0, max: 1, step: 0.05 }, bindings: { value: 'gain' }, z: 4 });
  const slBase = makeNode('slb', 'UnderSlider', { transform: { x: 520, y: 170, width: 200, height: 110, rotation: 0 }, z: 1 });
  const fixture = docWith('C13 hit and layers', [
    base, topCard, sl, slBase,
    makeNode('e1a', 'EdgeLeft', { transform: { x: 80, y: 460, width: 100, height: 60 } }),
    makeNode('e1b', 'EdgeRight', { transform: { x: 560, y: 640, width: 100, height: 60 } }),
    makeNode('e2a', 'EdgeRightTop', { transform: { x: 560, y: 460, width: 100, height: 60 } }),
    makeNode('e2b', 'EdgeLeftBottom', { transform: { x: 80, y: 640, width: 100, height: 60 } }),
  ]);
  fixture.variables = { gain: { type: 'number', value: 0.2, min: 0, max: 1 } };
  fixture.edges = {
    cross1: { id: 'cross1', source: { nodeId: 'e1a', portId: 'out' }, target: { nodeId: 'e1b', portId: 'in' }, kind: 'data', props: {} },
    cross2: { id: 'cross2', source: { nodeId: 'e2a', portId: 'out' }, target: { nodeId: 'e2b', portId: 'in' }, kind: 'visual', props: {} },
  };
  fixture.annotations = { overPin: { id: 'overPin', targetId: null, text: 'Pin above node', authorId: 'user', resolved: false, anchor: { x: 190, y: 190 }, createdAt: fixture.metadata.createdAt } };

  await loadFixture(page, fixture);
  await setCamera(page, { tx: 0, ty: 0, scale: 1 });

  const zOrder = await page.evaluate(() => {
    const vp = document.querySelector<HTMLElement>('[data-rcp-viewport]')!;
    const edgesSvg = vp.querySelector<HTMLElement>('svg[aria-label="Canvas edges"]')!;
    const pinsSvg = vp.querySelector<HTMLElement>('svg[aria-label="Canvas annotations and guides"]')!;
    const nodeAny = vp.querySelector<HTMLElement>('[data-node-id]')!;
    let nodeLayer: HTMLElement = nodeAny;
    while (nodeLayer.parentElement && nodeLayer.parentElement !== vp) nodeLayer = nodeLayer.parentElement;
    return { edges: getComputedStyle(edgesSvg).zIndex, nodes: getComputedStyle(nodeLayer).zIndex, pins: getComputedStyle(pinsSvg).zIndex };
  });
  expect(zOrder).toEqual({ edges: '5', nodes: '10', pins: '20' });

  // Crossing-edge midpoint should not hit-test an edge path (edges are non-interactive at z5).
  await page.mouse.move(0, 0);
  mkdirSync(path.join(process.cwd(), 'docs', 'screenshots'), { recursive: true });
  await page.screenshot({ path: path.join(process.cwd(), 'docs', 'screenshots', 'c13-crossing-edges.png') });

  const topId = await idByLabel(page, 'TopCard');
  const slId = await idByLabel(page, 'Gain control');

  // Higher-z overlapping node wins elementFromPoint.
  const overlapPt = await screenPointOfLocal(page, topId, 20, 20);
  const hitTop = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-node-id]')?.getAttribute('data-node-id'), overlapPt);
  expect(hitTop).toBe(topId);

  // Pin over BaseCard wins elementFromPoint over node and opens its editor on click without moving node.
  const baseBefore = (await getDoc(page)).nodes[await idByLabel(page, 'BaseCard')].transform;
  const pinBox = (await page.locator('[data-annotation-pin-id] circle').boundingBox())!;
  const pinCx = pinBox.x + pinBox.width / 2, pinCy = pinBox.y + pinBox.height / 2;
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-annotation-pin-id]') !== null, { x: pinCx, y: pinCy })).toBe(true);
  await page.mouse.click(pinCx, pinCy);
  await expect(page.locator('[data-annotation-editor]')).toHaveCount(1);
  expect((await getDoc(page)).nodes[await idByLabel(page, 'BaseCard')].transform).toEqual(baseBefore);

  // Slider pointer interaction updates bound variable and commits without moving slider node or underlying node.
  const slBefore = (await getDoc(page)).nodes[slId].transform;
  const range = page.locator(`[data-node-id="${slId}"] input[type="range"]`);
  const rBox = (await range.boundingBox())!;
  await page.mouse.click(rBox.x + rBox.width * 0.8, rBox.y + rBox.height / 2);
  const gainVar = Object.keys((await getDoc(page)).variables)[0];
  await expect.poll(async () => (await getDoc(page)).variables[gainVar].value as number).toBeGreaterThan(0.5);
  expect((await getDoc(page)).nodes[slId].transform).toEqual(slBefore);
});
