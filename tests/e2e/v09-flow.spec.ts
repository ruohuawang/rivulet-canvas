import { test, expect } from '@playwright/test';

test('optional workspace editor loads on demand and commits one revision', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto('/');
  await page.locator('[data-template="architecture"]').click();
  await expect(page.locator('[data-rcp-viewport]')).toBeVisible();
  expect(requests.some(url => url.includes('adapter-react-flow') || url.includes('@xyflow'))).toBe(false);
  await page.getByRole('button', { name: '节点编辑器' }).click();
  const node = page.locator('.react-flow__node[data-id="ingress"]');
  await expect(node).toBeVisible();
  const revision = () => page.evaluate(() => (window as unknown as { __rcpPerf: { stats(): { revision: number } } }).__rcpPerf.stats().revision);
  const before = await revision();
  const box = await node.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 40, box!.y + box!.height / 2 + 20, { steps: 8 });
  await page.mouse.up();
  await expect.poll(revision).toBe(before + 1);
  await page.getByRole('button', { name: '基础画布' }).click();
  await expect(page.locator('[data-rcp-viewport]')).toBeVisible();
});
