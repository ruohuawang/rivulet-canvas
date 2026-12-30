import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ headless: true,
  ...(process.env.RCP_CHROME_PATH ? { executablePath: process.env.RCP_CHROME_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 },
  permissions: ['clipboard-read', 'clipboard-write'] });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
try {
  await page.goto(process.env.RCP_DSH_PROBE_URL, { waitUntil: 'domcontentloaded' });
  const acknowledge = page.getByRole('button', { name: '继续', exact: true });
  await acknowledge.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  if (await acknowledge.isVisible()) await acknowledge.click();
  const input = page.locator('[contenteditable=true]').first();
  await input.waitFor({ timeout: 30000 });
  await input.fill('RCP_MIXED');
  await input.press('Enter');
  const cards = page.locator('[data-rivulet-turn-canvases] .rc-inline');
  await cards.nth(1).waitFor({ timeout: 45000 });
  assert.equal(await cards.count(), 2);
  assert.equal(await page.getByText('文字 A', { exact: true }).count(), 1);
  assert.equal(await page.getByText('文字 B', { exact: true }).count(), 1);
  assert.equal(await page.getByText('回答完成', { exact: true }).count(), 1);
  const slider = cards.first().getByRole('slider').first();
  const before = await slider.getAttribute('aria-valuenow') ?? await slider.inputValue();
  await slider.focus();
  await slider.press('ArrowRight');
  await page.waitForTimeout(1200);
  const after = await slider.getAttribute('aria-valuenow') ?? await slider.inputValue();
  assert.notEqual(after, before);
  await cards.first().getByRole('button', { name: '复制画布' }).click();
  await cards.first().getByText('已复制画布链接', { exact: true }).waitFor({ timeout: 10000 });
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(link, /#RCPCTX1:[A-Za-z0-9_-]+$/);
  await input.focus();
  await input.press('Control+v');
  await page.locator('[data-quote-preview]').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('[data-quote-preview]').count(), 1);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await cards.nth(1).waitFor({ timeout: 30000 });
  assert.equal(await cards.count(), 2);
  assert.deepEqual(errors, []);
  console.log('DSH Web mixed text/two canvases, control, copy/paste and history reload passed; cards use turn tail.');
} catch (e) {
  console.error('DSH probe failed:', String(e).slice(0, 700));
  console.error('Page errors:', JSON.stringify(errors).slice(0, 700));
  console.error('Visible text:', (await page.locator('body').innerText()).slice(-1600));
  process.exitCode = 1;
} finally { await browser.close(); }
