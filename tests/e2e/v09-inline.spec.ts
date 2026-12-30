import { test, expect } from '@playwright/test';

test('document flow, responsive themes and explicit selection', async ({ page }) => {
  for (const theme of ['mist', 'paper', 'midnight', 'blueprint']) {
    await page.goto('/v09.html?theme=' + theme + '&narrow=1');
    await expect(page.getByText('G-Schur Algorithm')).toBeVisible();
    await expect(page.getByRole('meter').first()).toBeVisible();
    await expect(page.getByRole('slider').first()).toBeVisible();
    const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width);
  }
  const slider = page.getByRole('slider').first();
  await slider.focus(); await slider.press('ArrowRight');
  const canvas = page.locator('.rc-inline').first();
  await expect(canvas.getByRole('button', { name: '复制画布' })).toBeVisible();
  await canvas.locator('section').first().click();
  await expect(canvas.getByRole('button', { name: '复制选区' })).toBeVisible();
});

test('copies a parseable canvas and a dependency-closed selection', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/v09.html');
  const canvas = page.locator('.rc-inline').first();
  await expect(canvas.getByRole('button', { name: '复制画布' })).toBeVisible();
  const readLink = async () => {
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const url = new URL(link);
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.hash).toMatch(/^#RCPCTX1:[A-Za-z0-9_-]+$/);
    return JSON.parse(Buffer.from(url.hash.slice('#RCPCTX1:'.length), 'base64url').toString('utf8'));
  };
  await canvas.getByRole('button', { name: '复制画布' }).click();
  await expect(canvas.getByRole('status')).toContainText('已复制');
  const full = await readLink();
  const section = canvas.locator('section[tabindex]').first();
  await section.focus();
  await section.press('Enter');
  await canvas.getByRole('button', { name: '复制选区' }).click();
  await expect(canvas.getByRole('status')).toContainText('已复制选区及其依赖');
  const selection = await readLink();
  expect(Object.keys(selection.nodes).length).toBeGreaterThan(0);
  expect(Object.keys(selection.nodes).length).toBeLessThan(Object.keys(full.nodes).length);
  for (const node of Object.values(selection.nodes) as { bindings: Record<string, string> }[]) {
    for (const ref of Object.values(node.bindings)) expect(selection.variables[ref.split('.')[0]]).toBeDefined();
  }
  for (const comp of Object.values(selection.computations) as { outputs: string[] }[]) {
    for (const id of comp.outputs) expect(selection.variables[id]).toBeDefined();
  }
});
