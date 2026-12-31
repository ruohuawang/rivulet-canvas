import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const REDACTED = '[REDACTED]';
function redact(text) {
  return String(text)
    .replace(/([?&#](?:token|sig|signature|auth|api[_-]?key|access[_-]?key|key|t)=)[^&\s"'<>)]+/gi, `$1${REDACTED}`)
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, `$1${REDACTED}`)
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, REDACTED);
}
const logDir = path.resolve(process.env.RCP_DSH_PROBE_LOG_DIR ?? path.join(process.cwd(), '.probe', 'dsh-1.0.9'));
mkdirSync(logDir, { recursive: true });
const evidencePath = path.join(logDir, 'browser-evidence.json');
const evidence = {
  result: 'turn-tail',
  status: 'FAIL',
  reason: '',
  domOrder: null,
  domOrderAfterReload: null,
  consoleErrors: [],
  pageErrors: [],
  checkedAt: new Date().toISOString(),
};

/** Truthful DOM order snapshot via compareDocumentPosition; never assumes interleaved placement. */
async function collectDomOrder(page) {
  return page.evaluate(() => {
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    const precedes = (a, b) => Boolean(a && b && (a.compareDocumentPosition(b) & FOLLOWING));
    const leaf = text => Array.from(document.querySelectorAll('*')).find(el =>
      el.children.length === 0 && (el.textContent ?? '').trim() === text) ?? null;
    const textA = leaf('文字 A');
    const textB = leaf('文字 B');
    const done = leaf('回答完成');
    const containers = Array.from(document.querySelectorAll('[data-rivulet-turn-canvases]'));
    const container = containers.find(c => c.querySelectorAll('.rc-inline').length >= 2) ?? containers.at(-1) ?? null;
    const tails = Array.from(document.querySelectorAll('[data-turn-tail]'));
    const tail = tails.find(t => container && t.contains(container)) ?? tails.at(-1) ?? null;
    const cards = container ? Array.from(container.querySelectorAll('.rc-inline')) : [];
    const markdowns = Array.from(document.querySelectorAll('[class*="markdown"]'));
    const checks = {
      textABeforeTextB: precedes(textA, textB),
      textBBeforeDone: precedes(textB, done),
      textABeforeDone: precedes(textA, done),
      doneBeforeTurnTail: precedes(done, tail),
      doneBeforeCanvasContainer: precedes(done, container),
      textBBeforeCanvasContainer: precedes(textB, container),
      turnTailContainsCanvasContainer: Boolean(tail && container && tail.contains(container)),
      canvasABeforeCanvasB: precedes(cards[0], cards[1]),
      noCanvasInsideAssistantMarkdown: markdowns.every(m => !m.contains(container)) &&
        [textA, textB, done].every(node => !node || !container || !node.contains(container)),
    };
    return {
      checks,
      counts: {
        textA: textA ? 1 : 0,
        textB: textB ? 1 : 0,
        done: done ? 1 : 0,
        turnTails: tails.length,
        canvasContainers: containers.length,
        cards: cards.length,
        markdownElements: markdowns.length,
      },
    };
  });
}
function assertDomOrder(evidenceSnapshot, phase) {
  for (const [key, ok] of Object.entries(evidenceSnapshot.checks)) {
    assert.ok(ok, `${phase}: DOM order check failed: ${key} (${JSON.stringify(evidenceSnapshot.counts)})`);
  }
  assert.equal(evidenceSnapshot.counts.cards, 2, `${phase}: expected two canvas cards at the turn tail`);
}
async function waitForTurnTail(page) {
  await page.getByText('回答完成', { exact: true }).waitFor({ state: 'visible', timeout: 60_000 });
  await page.locator('[data-turn-tail]').first().waitFor({ state: 'attached', timeout: 60_000 });
  await page.locator('[data-turn-tail] [data-rivulet-turn-canvases]').waitFor({ state: 'visible', timeout: 60_000 });
  await page.locator('[data-rivulet-turn-canvases] .rc-inline').nth(1).waitFor({ state: 'visible', timeout: 60_000 });
}

let browser;
let page;
try {
  const url = process.env.RCP_DSH_PROBE_URL;
  if (!url) throw new Error('RCP_DSH_PROBE_URL required');
  browser = await chromium.launch({ headless: true,
    ...(process.env.RCP_CHROME_PATH ? { executablePath: process.env.RCP_CHROME_PATH } : {}) });
  page = await browser.newPage({ viewport: { width: 1400, height: 1000 },
    permissions: ['clipboard-read', 'clipboard-write'] });
  page.on('console', msg => { if (msg.type() === 'error') evidence.consoleErrors.push(redact(msg.text())); });
  page.on('pageerror', err => evidence.pageErrors.push(redact(err.message)));

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  // A fresh DSH profile shows first-use modals that set appRoot.inert until
  // acknowledged; dismiss welcome notice and API-key onboarding in zh/en.
  const composer = page.locator('[data-composer-input][contenteditable="true"], [contenteditable="true"]').first();
  for (let round = 0; round < 60; round++) {
    if (await composer.isEditable().catch(() => false) &&
      await composer.evaluate(el => !el.closest('[inert]')).catch(() => false)) break;
    const dismiss = page.getByText(/^(继续|Continue|稍后配置|Configure later)$/, { exact: true }).first();
    if (await dismiss.isVisible().catch(() => false)) await dismiss.click({ timeout: 1500 }).catch(() => {});
    await page.waitForTimeout(500);
  }
  // DSH's composer starts as an inert [data-composer-input] and becomes
  // contenteditable once a session is active; activate it if needed.
  const editable = page.locator('[data-composer-input][contenteditable="true"], [contenteditable="true"]').first();
  const input = await editable.waitFor({ state: 'visible', timeout: 30_000 }).then(() => editable).catch(async () => {
    const candidate = page.locator('[data-composer-input], [role="textbox"]').first();
    await candidate.waitFor({ state: 'visible', timeout: 10_000 });
    await candidate.click();
    await editable.waitFor({ state: 'visible', timeout: 15_000 });
    return editable;
  });
  await input.fill('RCP_MIXED');
  await input.press('Enter');

  await waitForTurnTail(page);
  const cards = page.locator('[data-rivulet-turn-canvases] .rc-inline');
  assert.equal(await cards.count(), 2);
  assert.equal(await page.getByText('文字 A', { exact: true }).count(), 1);
  assert.equal(await page.getByText('文字 B', { exact: true }).count(), 1);
  assert.equal(await page.getByText('回答完成', { exact: true }).count(), 1);
  evidence.domOrder = await collectDomOrder(page);
  assertDomOrder(evidence.domOrder, 'initial');

  const slider = cards.first().getByRole('slider').first();
  const readValue = () => slider.getAttribute('aria-valuenow').then(v => v ?? slider.inputValue());
  const before = await readValue();
  await slider.focus();
  await slider.press('ArrowRight');
  await expect.poll(readValue, { timeout: 15_000, message: 'inline canvas control did not update' }).not.toBe(before);
  await cards.first().getByRole('button', { name: '复制画布' }).click();
  await cards.first().getByText('已复制画布链接', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(link, /#RCPCTX1:[A-Za-z0-9_-]+$/);
  await input.focus();
  await input.press('Control+v');
  await page.locator('[data-quote-preview]').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await page.locator('[data-quote-preview]').count(), 1);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForTurnTail(page);
  evidence.domOrderAfterReload = await collectDomOrder(page);
  assertDomOrder(evidence.domOrderAfterReload, 'after reload');

  assert.deepEqual(evidence.pageErrors, [], 'uncaught page errors');
  assert.deepEqual(evidence.consoleErrors, [], 'console errors');
  evidence.status = 'PASS';
  evidence.reason = 'turn-tail DOM order, control write, copy/paste and history reload verified';
  console.log('DSH Web turn-tail probe passed: text A < text B < 回答完成 < [data-turn-tail]/[data-rivulet-turn-canvases], Canvas A < Canvas B; control, copy/paste and history reload verified.');
} catch (e) {
  evidence.reason = redact(String(e?.message ?? e));
  console.error('DSH turn-tail probe failed:', evidence.reason.slice(0, 700));
  console.error('Page errors:', JSON.stringify(evidence.pageErrors).slice(0, 700));
  console.error('Console errors:', JSON.stringify(evidence.consoleErrors).slice(0, 700));
  try {
    evidence.visibleText = redact((await page.evaluate(() => document.body?.innerText ?? '')).trim().slice(-1200));
    console.error('Visible text:', evidence.visibleText);
  } catch { /* page may be closed */ }
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch { /* safe close */ }
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}
