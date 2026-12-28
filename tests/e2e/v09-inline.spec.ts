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
  await expect(canvas.getByRole('button', { name: '基于画布提问' })).toBeVisible();
  await canvas.locator('section').first().click();
  await expect(canvas.getByRole('button', { name: '基于选区提问' })).toBeVisible();
  await expect(canvas.getByRole('button', { name: '基于整图提问' })).toBeVisible();
  await expect(canvas.getByRole('button', { name: '复制选区' })).toBeVisible();
});
