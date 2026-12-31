import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { compileIntent } from '@rcp/intent';
import { encodeContextToken } from '@rcp/clipboard';
import type { RcpDocument, VectorScene } from '@rcp/protocol';

const EXAMPLE_01 = 'examples/compositions/01-shared-jacobian-basis.yaml';

async function compileExample(vars: Record<string, unknown> = {}): Promise<{ document: RcpDocument; scene: VectorScene }> {
  const doc = parse(readFileSync(EXAMPLE_01, 'utf8')) as { composition: { vars: Record<string, unknown> } };
  doc.composition.vars = { ...doc.composition.vars, ...vars };
  const { document } = await compileIntent(doc, { documentId: 'doc-v109-e2e' });
  return { document, scene: document.nodes.diagram.props.scene as unknown as VectorScene };
}

async function importViaToken(page: Page, document: RcpDocument): Promise<void> {
  await page.goto(`/#${encodeContextToken(document)}`, { waitUntil: 'load' });
  await page.getByRole('button', { name: '导入画布' }).click();
  await expect(page.locator('[data-rcp-viewport]')).toBeVisible();
  await expect(page.locator('[data-node-type="diagram.vector"]')).toBeVisible();
}

async function diagramStats(page: Page) {
  return page.locator('[data-node-type="diagram.vector"]').evaluate(el => {
    const svg = el.querySelector('svg');
    const box = svg?.getBoundingClientRect();
    // Arrow markers live inside <defs> as extra <path> nodes; only count drawn geometry.
    const drawn = (selector: string) => [...el.querySelectorAll(selector)].filter(n => !n.closest('defs')).length;
    return {
      rects: drawn('svg rect'),
      paths: drawn('svg path'),
      lines: drawn('svg line'),
      texts: [...el.querySelectorAll('svg text')].map(t => (t.textContent ?? '').trim()),
      width: Math.round(box?.width ?? 0),
      height: Math.round(box?.height ?? 0),
    };
  });
}

const connectors = (s: { paths: number; lines: number }): number => s.paths + s.lines;

test.describe('V1.0.9 compositional graphics in the standalone workspace', () => {
  test('case 1: drag, copy/paste and reload keep the shared-basis figure intact', async ({ context }) => {
    test.setTimeout(120000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));

    const base = await compileExample();
    await importViaToken(page, base.document);

    const before = await diagramStats(page);
    expect(before.rects).toBeGreaterThan(140);
    expect(before.texts).toEqual(expect.arrayContaining(['J1', 'J2', 'J3', 'J4', 'A1', 'A2', 'A3', '共享一阶响应基']));
    expect(connectors(before)).toBe(4);

    // 1) Drag the diagram node: the figure moves as one unit and its connectors stay attached.
    const node = page.locator('[data-node-type="diagram.vector"]');
    const transformBefore = await node.evaluate(el => (el as HTMLElement).style.transform);
    const box = (await node.boundingBox())!;
    await page.mouse.move(box.x + 28, box.y + 22);
    await page.mouse.down();
    await page.mouse.move(box.x + 28 + 90, box.y + 22 + 64, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => node.evaluate(el => (el as HTMLElement).style.transform)).not.toBe(transformBefore);
    const dragged = await diagramStats(page);
    expect(dragged.rects).toBe(before.rects);
    expect(dragged.paths).toBe(before.paths);
    expect(dragged.lines).toBe(before.lines);
    expect(dragged.texts).toEqual(before.texts);
    const transformAfterDrag = await node.evaluate(el => (el as HTMLElement).style.transform);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();

    // 2) Reload: the dragged geometry and the full figure are restored from IndexedDB.
    await page.reload({ waitUntil: 'load' });
    await page.locator('[data-doc-id]', { hasText: '共享一阶响应基' }).getByRole('button', { name: 'Open' }).click();
    await expect(page.locator('[data-node-type="diagram.vector"]')).toBeVisible();
    const reloaded = await diagramStats(page);
    expect(reloaded.rects).toBe(before.rects);
    expect(reloaded.texts).toEqual(before.texts);
    expect(connectors(reloaded)).toBe(4);
    await expect.poll(async () => node.evaluate(el => (el as HTMLElement).style.transform)).toBe(transformAfterDrag);

    // 3) Copy the document and paste it back through the plain-text import: a new canvas with the same figure.
    await page.getByRole('button', { name: 'Copy doc' }).click();
    await expect(page.getByText('Copied document')).toBeVisible();
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    const token = /RCPCTX1:[A-Za-z0-9_-]+/.exec(clipboard)?.[0];
    expect(token, 'clipboard should carry a portable context token').toBeTruthy();
    await page.getByRole('button', { name: 'Home' }).click();
    await page.getByLabel('Import context text').fill(token!);
    await page.getByRole('button', { name: 'Import plain text' }).click();
    await expect(page.locator('[data-node-type="diagram.vector"]')).toBeVisible();
    const pasted = await diagramStats(page);
    expect(pasted.rects).toBe(before.rects);
    expect(pasted.paths).toBe(before.paths);
    expect(pasted.lines).toBe(before.lines);
    expect(pasted.texts).toEqual(before.texts);

    expect(errors).toEqual([]);
    await page.close();
  });

  test('case 1: parameter variants 3/5 sources, 2/4 targets, shape and direction auto-layout in the workspace', async ({ context }) => {
    test.setTimeout(120000);
    const base = await compileExample();
    const variants: Array<{ name: string; vars: Record<string, unknown>; check: (stats: Awaited<ReturnType<typeof diagramStats>>, baseScene: VectorScene) => void }> = [
      {
        name: '3 sources / 2 targets',
        vars: { sources: 3, targets: 2 },
        check: (s, b) => {
          expect(s.texts).toEqual(expect.arrayContaining(['J1', 'J2', 'J3', 'A1', 'A2']));
          expect(s.texts).not.toContain('J4');
          expect(s.texts).not.toContain('A3');
          expect(connectors(s)).toBe(3);
          expect(s.rects).toBeLessThan(175);
          expect(s.width).toBeLessThan(b.width * 1.05);
        },
      },
      {
        name: '5 sources / 4 targets',
        vars: { sources: 5, targets: 4 },
        check: (s) => {
          expect(s.texts).toEqual(expect.arrayContaining(['J5', 'A4']));
          expect(connectors(s)).toBe(5);
          expect(s.rects).toBeGreaterThan(165);
        },
      },
      {
        name: '4x4 source and target shapes',
        vars: { rows: 4, cols: 4, trows: 4, tcols: 4 },
        check: (s) => {
          expect(connectors(s)).toBe(4);
          expect(s.rects).toBeLessThan(160);
        },
      },
      {
        name: 'column direction',
        vars: { dir: 'column' },
        check: (s) => {
          expect(s.height).toBeGreaterThan(s.width);
          expect(connectors(s)).toBe(4);
        },
      },
    ];

    const basePage = await context.newPage();
    await importViaToken(basePage, base.document);
    const baseStats = await diagramStats(basePage);
    expect(baseStats.height).toBeGreaterThan(0);
    await basePage.close();

    for (const variant of variants) {
      const { document, scene } = await compileExample(variant.vars);
      const page = await context.newPage();
      await importViaToken(page, document);
      const stats = await diagramStats(page);
      variant.check(stats, base.scene);
      // The workspace shows the freshly compiled scene, not a cached figure.
      expect(stats.texts).toEqual(expect.arrayContaining(scene.elements.filter(e => e.type === 'text' && (e.text ?? '').length <= 2).map(e => e.text!.trim()).slice(0, 3)));
      await page.close();
    }
  });
});
