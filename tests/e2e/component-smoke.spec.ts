import { test, expect } from '@playwright/test';
import { CATALOG, getDefaultProps } from '@rcp/components';
import { createEmptyDocument, type RcpNode } from '@rcp/protocol';

const PLAYGROUND_URL = 'http://127.0.0.1:4174/';

test('Visual smoke: all catalog components render in Playground with PASS validation, lazy 3D/chart render, and zero page errors', async ({ page }) => {
  test.setTimeout(180000);
  const types = Object.keys(CATALOG).sort();
  expect(types.length).toBeGreaterThan(0);
  expect(types).toEqual(expect.arrayContaining(['primitive.text', 'control.slider', 'control.select', 'display.line', '3d.surface']));
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto(PLAYGROUND_URL);
  await expect(page.getByText(`${types.length} components`)).toBeVisible();
  const preview = page.getByTestId('playground-preview');
  const results: { type: string; lazy?: boolean; renderedSvgOrCanvas?: number }[] = [];

  for (const type of types) {
    await page.locator('aside').getByRole('button', { name: type, exact: true }).click();
    await expect(preview).toHaveAttribute('data-component-type', type);
    await expect(page.locator('main').getByText(/^Validation:/)).toHaveText('Validation: PASS');
    const isLazy = type === 'display.line' || type === 'display.scatter' || type === 'display.bar' || type.startsWith('3d.');
    if (isLazy) {
      await expect(preview).not.toContainText('Loading chart…', { timeout: 30000 });
      await expect(preview).not.toContainText('Loading 3D…', { timeout: 30000 });
    }
    const count = await preview.locator('svg, canvas').count();
    const contentCount = await preview.locator('*').count();
    results.push({ type, lazy: isLazy || undefined, renderedSvgOrCanvas: count });
    expect(contentCount, `Component ${type} should render non-empty DOM content`).toBeGreaterThan(0);
    if (isLazy) {
      await expect.poll(async () => preview.locator('svg, canvas').count(), { timeout: 30000, message: `Lazy component ${type} should render svg or canvas` }).toBeGreaterThan(0);
      results[results.length - 1].renderedSvgOrCanvas = await preview.locator('svg, canvas').count();
    }
  }
  expect(pageErrors).toEqual([]);
});

test('Visual: long-token text overflow clipped inside narrow box and narrow viewport keeps preview inside main column', async ({ page }) => {
  await page.goto(PLAYGROUND_URL);
  await page.locator('aside').getByRole('button', { name: 'primitive.text', exact: true }).click();
  const wInput = page.locator('main input[type="number"]').nth(0);
  const hInput = page.locator('main input[type="number"]').nth(1);
  await wInput.fill('140');
  await hInput.fill('48');
  await page.getByLabel('Props JSON').fill(JSON.stringify({ label: 'Overflow', text: 'UnbrokenLongTokenWithoutAnyBreaks_'.repeat(30), fontSize: 16 }, null, 2));
  const preview = page.getByTestId('playground-preview');
  await expect(preview).toBeVisible();
  await page.waitForTimeout(200);
  const layout = await preview.evaluate(el => {
    const r = el.getBoundingClientRect();
    const main = el.closest('main')!.getBoundingClientRect();
    const probe = document.elementFromPoint(r.right + 12, r.top + r.height / 2);
    return { width: r.width, right: r.right, left: r.left, mainLeft: main.left, mainRight: main.right, overflowCss: getComputedStyle(el).overflow, probeInsidePreview: el.contains(probe) };
  });
  expect(layout.overflowCss).toBe('hidden');
  expect(Math.abs(layout.width - 142)).toBeLessThanOrEqual(1); // 140 content + 2px border
  expect(layout.probeInsidePreview).toBe(false);

  // Narrow viewport with wrapping preview + table content.
  await page.setViewportSize({ width: 640, height: 800 });
  await page.locator('aside').getByRole('button', { name: 'rich.table', exact: true }).click();
  await wInput.fill('240');
  await hInput.fill('180');
  await expect(preview).toHaveAttribute('data-component-type', 'rich.table');
  const narrowFit = await preview.evaluate(el => {
    const r = el.getBoundingClientRect();
    const main = el.closest('main')!.getBoundingClientRect();
    return { left: r.left, right: r.right, mainLeft: main.left, mainRight: main.right };
  });
  expect(narrowFit.left).toBeGreaterThanOrEqual(narrowFit.mainLeft - 1);
  expect(narrowFit.right).toBeLessThanOrEqual(narrowFit.mainRight + 1);
});

test('Keyboard controllers: slider, knob, joystick, switch and select operate via keyboard and commit props', async ({ page }) => {
  await page.goto(PLAYGROUND_URL);
  await page.locator('aside').getByRole('button', { name: 'control.slider', exact: true }).click();
  const range = page.getByTestId('playground-preview').locator('input[type="range"]');
  const s0 = Number(await range.inputValue());
  await range.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => Number(await range.inputValue())).toBeGreaterThan(s0);
  await expect(page.locator('main').getByText(/^Validation:/)).toHaveText('Validation: PASS');

  await page.locator('aside').getByRole('button', { name: 'control.knob', exact: true }).click();
  const knob = page.locator('[data-control-kind="knob"]');
  const k0 = Number(await knob.getAttribute('aria-valuenow'));
  await knob.focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => Number(await knob.getAttribute('aria-valuenow'))).toBeGreaterThan(k0);
  await expect(page.locator('main').getByText(/^Validation:/)).toHaveText('Validation: PASS');

  await page.locator('aside').getByRole('button', { name: 'control.joystick2d', exact: true }).click();
  const joy = page.locator('[data-control-kind="joystick"]');
  const j0 = Number(await joy.getAttribute('aria-valuenow'));
  await joy.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => Number(await joy.getAttribute('aria-valuenow'))).toBeGreaterThan(j0);

  await page.locator('aside').getByRole('button', { name: 'control.switch', exact: true }).click();
  const sw = page.getByTestId('playground-preview').getByRole('switch');
  const c0 = await sw.getAttribute('aria-checked');
  await sw.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => sw.getAttribute('aria-checked')).not.toBe(c0);

  await page.locator('aside').getByRole('button', { name: 'control.select', exact: true }).click();
  const sel = page.getByTestId('playground-preview').locator('select');
  const v0 = await sel.inputValue();
  await sel.focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => sel.inputValue()).not.toBe(v0);
  await expect(page.locator('main').getByText(/^Validation:/)).toHaveText('Validation: PASS');
});

test('Lazy-load boundaries: Surface3D and VegaChart modules are not fetched on Home; loaded on demand and render in standalone', async ({ page }) => {
  test.setTimeout(120000);
  const moduleRequests: string[] = [];
  page.on('request', req => {
    const u = req.url();
    if (u.includes('Surface3D') || u.includes('VegaChart') || u.includes('three.module') || u.includes('vega.module')) moduleRequests.push(u);
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'New canvas' })).toBeVisible();
  await page.waitForTimeout(400);
  expect(moduleRequests.filter(u => u.includes('Surface3D') || u.includes('VegaChart'))).toEqual([]);

  const d = createEmptyDocument('Lazy load fixture');
  const chart: RcpNode = {
    id: 'chart1', type: 'display.line', componentVersion: 1, parentId: null,
    transform: { x: 80, y: 100, width: 360, height: 240, rotation: 0 }, z: 1, locked: false, hidden: false,
    props: { label: 'Line', x: 'x', y: 'y', data: [{ x: 1, y: 2 }, { x: 2, y: 5 }, { x: 3, y: 3 }] }, style: {}, bindings: {}, sourceIds: [],
  };
  const s3: RcpNode = {
    id: 's3d1', type: '3d.surface', componentVersion: 1, parentId: null,
    transform: { x: 480, y: 100, width: 360, height: 260, rotation: 0 }, z: 2, locked: false, hidden: false,
    props: { ...getDefaultProps('3d.surface'), label: 'Surface' }, style: {}, bindings: {}, sourceIds: [],
  };
  d.nodes.chart1 = chart;
  d.nodes.s3d1 = s3;
  const loadFixture = () => page.evaluate(doc => (window as unknown as { __rcpPerf: { loadDoc(x: unknown): Promise<void> } }).__rcpPerf.loadDoc(doc), JSON.parse(JSON.stringify(d)));
  // Tolerate a single Vite cold-start dependency re-optimization reload on a fresh dev server.
  await expect(async () => {
    if (!(await page.locator('[data-node-type="3d.surface"]').count()) || !(await page.locator('[data-node-type="display.line"]').count())) await loadFixture();
    await expect(page.locator('[data-node-type="display.line"]')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('[data-node-type="3d.surface"]')).toBeVisible({ timeout: 5000 });
    expect(moduleRequests.some(u => u.includes('VegaChart'))).toBe(true);
    expect(moduleRequests.some(u => u.includes('Surface3D'))).toBe(true);
  }).toPass({ timeout: 60000 });
  await expect(page.locator('[data-node-type="display.line"] svg').first()).toBeVisible({ timeout: 30000 });
  await expect.poll(async () => page.locator('[data-node-type="3d.surface"] canvas, [data-node-type="3d.surface"] svg').count(), { timeout: 30000 }).toBeGreaterThan(0);
});
