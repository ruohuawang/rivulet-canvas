import { expect, test } from '@playwright/test';

test.describe('standalone canvas', () => {
  test('home → template → edit → undo/redo → ghost edit → source → theme → reload', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Rivulet Canvas' })).toBeVisible();

    await page.locator('[data-template="gradient"]').click();
    await expect(page.locator('[data-rcp-viewport]')).toBeVisible();
    const nodes = page.locator('[data-node-id]');
    expect(await nodes.count()).toBeGreaterThan(0);

    // Create and undo a rectangle via Select tool + toolbar (no LLM).
    const before = await nodes.count();
    await page.getByRole('button', { name: 'Rectangle (R)' }).click();
    const vp = page.locator('[data-rcp-viewport]');
    const box = await vp.boundingBox();
    await page.mouse.click(box!.x + 480, box!.y + 320);
    await expect(nodes).toHaveCount(before + 1);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(nodes).toHaveCount(before);
    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(nodes).toHaveCount(before + 1);

    // Agent demo produces a Ghost Edit preview with partial acceptance.
    await page.getByRole('button', { name: 'Agent demo' }).click();
    await expect(page.getByText('ghost changes')).toBeVisible();
    await page.getByRole('button', { name: 'Accept' }).click();
    await expect(page.getByText('Ghost Edit accepted and saved')).toBeVisible();

    // Source panel contains canonical YAML and round-trips through import.
    await page.getByRole('button', { name: 'Source', exact: true }).click();
    await expect(page.getByLabel('RCP source')).toContainText('schemaVersion: 0.1.0');
    await page.getByRole('button', { name: 'Validate & import source' }).click();
    await expect(page.getByRole('status')).toContainText('Imported');

    // Theme switch + persistence after reload.
    await page.getByRole('button', { name: 'Inspector', exact: true }).click();
    await page.getByLabel('Theme').selectOption('midnight');
    await expect(page.locator('[data-theme="midnight"]')).toBeVisible();
    await page.reload();
    await expect(page.locator('[data-theme="midnight"]')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('drag preview is frame-coalesced and Escape clears transient geometry', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-template="gradient"]').click();
    const node = page.locator('[data-node-id="loss"]');
    await expect(node).toBeVisible();
    const before = await node.evaluate(el => (el as HTMLElement).style.transform);
    const box = await node.boundingBox();
    await page.mouse.move(box!.x + 24, box!.y + 20);
    await page.mouse.down();
    await page.mouse.move(box!.x + 96, box!.y + 72, { steps: 4 });
    await expect(page.locator('[data-rcp-viewport]')).toHaveAttribute('data-drag-invalidated-nodes', /[1-9]/);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-rcp-viewport]')).toHaveAttribute('data-drag-invalidated-nodes', '0');
    expect(await node.evaluate(el => (el as HTMLElement).style.transform)).toBe(before);
    await page.mouse.up();
  });

  test('viewport resize updates culling without moving the camera', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.goto('/');
    await page.locator('[data-template="architecture"]').click();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    // Wait until ResizeObserver-driven culling has settled (initial pre-measure render shows all nodes).
    const totalTemplateNodes = await page.evaluate(() => Object.keys((window as unknown as { __rcpPerf: { doc(): { nodes: Record<string, unknown> } } }).__rcpPerf.doc().nodes).length);
    await expect.poll(async () => page.locator('[data-node-id]').count()).toBeLessThan(totalTemplateNodes);
    const viewport = page.locator('[data-rcp-viewport]');
    const initialWidth = (await viewport.boundingBox())!.width;
    const initialNodes = await page.locator('[data-node-id]').count();
    const firstNode = page.locator('[data-node-id]').first();
    const transform = await firstNode.evaluate(el => (el as HTMLElement).style.transform);
    await page.setViewportSize({ width: 600, height: 800 });
    await expect.poll(async () => (await viewport.boundingBox())!.width).toBeLessThan(initialWidth);
    await expect.poll(async () => page.locator('[data-node-id]').count()).toBeLessThan(initialNodes);
    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(page.locator('[data-node-id]')).toHaveCount(initialNodes);
    expect(await firstNode.evaluate(el => (el as HTMLElement).style.transform)).toBe(transform);
  });

  test('an intervening transaction cancels a drag without a ghost commit', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-template="gradient"]').click();
    const viewport = page.locator('[data-rcp-viewport]');
    const box = (await viewport.boundingBox())!;
    await page.getByRole('button', { name: 'Rectangle (R)' }).click();
    await page.mouse.click(box.x + 500, box.y + 350);
    const node = page.locator('[data-node-id="loss"]');
    const initial = await node.evaluate(el => (el as HTMLElement).style.transform);
    const nodeBox = (await node.boundingBox())!;
    await page.mouse.move(nodeBox.x + 20, nodeBox.y + 20);
    await page.mouse.down();
    await page.mouse.move(nodeBox.x + 75, nodeBox.y + 65, { steps: 3 });
    await expect(viewport).toHaveAttribute('data-drag-invalidated-nodes', /[1-9]/);
    await page.getByRole('button', { name: 'Undo' }).evaluate((el: HTMLButtonElement) => el.click());
    await expect(viewport).toHaveAttribute('data-drag-invalidated-nodes', '0');
    await page.mouse.up();
    expect(await node.evaluate(el => (el as HTMLElement).style.transform)).toBe(initial);
  });

  test('free-space annotations render, edit, export and reload', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-template="gradient"]').click();
    const viewport = page.locator('[data-rcp-viewport]');
    await expect(viewport).toBeVisible();
    const box = await viewport.boundingBox();
    await page.getByRole('button', { name: 'Annotate (A)' }).click();
    await page.mouse.click(box!.x + 520, box!.y + 360);
    const pin = page.locator('[data-annotation-pin-id]');
    await expect(pin).toHaveCount(1);
    const annotationId = await pin.getAttribute('data-annotation-pin-id');
    await pin.click();
    const editor = page.getByLabel(`Annotation text ${annotationId}`);
    await expect(editor).toBeVisible();
    await editor.fill('Review this open question');
    await page.getByRole('button', { name: `Save annotation ${annotationId}` }).click();
    await expect(editor).toHaveValue('Review this open question');
    await page.getByRole('button', { name: 'Source', exact: true }).click();
    await expect(page.getByLabel('RCP source')).toContainText('Review this open question');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(pin).toHaveCount(1);
    await page.reload();
    await expect(page.getByText('Recent canvases')).toBeVisible();
    await page.getByRole('button', { name: 'Open' }).first().click();
    await expect(page.locator(`[data-annotation-pin-id="${annotationId}"]`)).toBeVisible();
  });

  test('edges remain below nodes while annotation pins remain clickable', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-template="architecture"]').click();
    const edges = page.getByLabel('Canvas edges');
    const annotations = page.getByLabel('Canvas annotations and guides');
    const node = page.locator('[data-node-id]').first();
    await expect(edges.locator('[data-edge-id]').first()).toHaveCount(1);
    await expect(node).toBeVisible();
    expect(await edges.evaluate(el => getComputedStyle(el).zIndex)).toBe('5');
    expect(await node.locator('..').evaluate(el => getComputedStyle(el).zIndex)).toBe('10');
    expect(await annotations.evaluate(el => getComputedStyle(el).zIndex)).toBe('20');

    const pin = page.locator('[data-annotation-pin-id]');
    await expect(pin.first()).toBeVisible();
    await pin.first().click();
    await expect(page.getByLabel(/Annotation text/)).toBeVisible();
  });

  test('playground renders catalog components and validates expressions', async ({ page }) => {
    await page.goto('http://127.0.0.1:4174/');
    await expect(page.getByText('Component Playground')).toBeVisible();
    await expect(page.getByText('15')).toBeVisible();
    await expect(page.getByLabel('Expression')).toHaveValue('sum(range(1, 6)) + sin(0) * 2');
    await expect(page.getByText('15', { exact: true }).first()).toBeVisible();
  });
});
