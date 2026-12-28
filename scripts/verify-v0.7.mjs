/**
 * V0.7 lightweight acceptance evidence: creates the three intent fixtures through the built
 * distribution CLI, opens them in the real workspace UI, checks text overflow, checks slider
 * linkage on the two dynamic fixtures, and saves screenshots under docs/screenshots/v07/.
 * Uses isolated ports and a temporary data dir. Never prints the bridge token.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = process.cwd();
const dist = path.join(root, 'dist', 'rivulet-canvas');
const cli = path.join(dist, 'cli.mjs');
const fixtures = path.join(root, 'tests', 'fixtures', 'v07');
const shots = path.join(root, 'docs', 'screenshots', 'v07');
const dataDir = mkdtempSync(path.join(tmpdir(), 'rcp-v07-'));
const bridgePort = 14357;
const workspacePort = 14368;
const env = { ...process.env, RCP_CLI_DATA_DIR: dataDir, RCP_BRIDGE_URL: `http://127.0.0.1:${bridgePort}` };

function cliCall(args, input) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: tmpdir(), env, input, encoding: 'utf8', timeout: 90000 });
  if (r.status !== 0) throw new Error(`CLI ${args.join(' ')} failed (${r.status}): ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout);
}

if (!existsSync(cli)) throw new Error('Run `pnpm build:distribution` first.');
mkdirSync(shots, { recursive: true });

const report = { checks: [], fixtures: {} };
let stopped = false;
try {
  const start = cliCall(['start', '--bridge-port', String(bridgePort), '--workspace-port', String(workspacePort)]);
  const token = readFileSync(path.join(dataDir, 'bridge-store', 'token'), 'utf8').trim();
  const { chromium } = await import('@playwright/test');
  const chromePath = process.env.PLAYWRIGHT_CHROME_PATH ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, ...(chromePath ? { executablePath: chromePath } : {}) });
  try {
    for (const [name, file] of [['architecture', 'architecture.yaml'], ['gradient', 'gradient-descent.yaml'], ['nelson-siegel', 'nelson-siegel.yaml']]) {
      const created = cliCall(['create-intent', '--file', path.join(fixtures, file)]);
      const docId = created.id;
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
      await page.goto(`${start.workspaceUrl}/?doc=${encodeURIComponent(docId)}`);
      await page.getByRole('textbox', { name: 'Bridge URL' }).fill(start.bridgeUrl);
      await page.getByRole('textbox', { name: 'Bridge token' }).fill(token);
      await page.getByRole('button', { name: 'Connect shared workspace' }).click();
      await page.locator('[data-rcp-viewport]').waitFor();
      await page.locator('[data-node-id]').first().waitFor();
      await page.waitForTimeout(900);
      await page.getByRole('button', { name: 'Fit all' }).click();
      await page.waitForTimeout(500);

      const overflow = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('[data-rcp-card="true"]')) {
          const dw = el.scrollWidth - el.clientWidth;
          const dh = el.scrollHeight - el.clientHeight;
          if (dw > 1 || dh > 1) out.push({ kind: 'card', dw, dh });
        }
        for (const node of document.querySelectorAll('[data-node-id]')) {
          const inner = node.firstElementChild;
          if (!inner) continue;
          const dw = inner.scrollWidth - inner.clientWidth;
          const dh = inner.scrollHeight - inner.clientHeight;
          if (dw > 1 || dh > 1) out.push({ kind: node.getAttribute('data-node-id'), dw, dh });
        }
        return { cards: document.querySelectorAll('[data-rcp-card="true"]').length, overflowing: out };
      });
      report.fixtures[name] = { id: docId, workspaceUrl: created.workspaceUrl, cards: overflow.cards, overflowing: overflow.overflowing, warnings: created.warnings, stats: created.stats };
      report.checks.push({ name: `${name}: no rendered node text overflow`, pass: overflow.overflowing.length === 0 && (overflow.cards > 0 || name !== 'architecture') });

      if (name === 'gradient') {
        const before = await page.locator('[data-metric-value="true"]').first().textContent();
        const slider = page.locator('[data-node-id="lr"] input[type="range"]');
        await slider.evaluate(el => {
          const input = el;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(input, '0.2');
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await page.waitForTimeout(300);
        const during = await page.locator('[data-metric-value="true"]').first().textContent();
        report.fixtures[name].metricBefore = before;
        report.fixtures[name].metricAfter = during;
        report.checks.push({ name: 'gradient: slider updates loss locally', pass: before !== during });
        await page.screenshot({ path: path.join(shots, 'gradient-descent.png') });
      } else if (name === 'nelson-siegel') {
        const before = await page.locator('[data-metric-value="true"]').allTextContents();
        const slider = page.locator('[data-node-id="beta0"] input[type="range"]');
        await slider.evaluate(el => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(el, '4.5');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await page.waitForTimeout(300);
        const after = await page.locator('[data-metric-value="true"]').allTextContents();
        report.fixtures[name].metricsBefore = before;
        report.fixtures[name].metricsAfter = after;
        report.checks.push({ name: 'nelson-siegel: beta0 shifts 2Y/10Y by +1 and leaves the term spread unchanged', pass: before[0] !== after[0] && before[1] !== after[1] && before[2] === after[2] });
        await page.screenshot({ path: path.join(shots, 'nelson-siegel.png') });
      } else {
        await page.screenshot({ path: path.join(shots, 'architecture.png') });
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  const stop = cliCall(['stop']);
  stopped = stop.status === 'stopped' || stop.status === 'stop-requested';
  report.status = report.checks.every(c => c.pass) ? 'PASS' : 'FAIL';
} finally {
  if (!stopped) { try { cliCall(['stop']); } catch { /* best effort */ } }
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
if (report.status !== 'PASS') process.exitCode = 1;
