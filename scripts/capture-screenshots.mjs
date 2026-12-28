import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = process.cwd();
const outDir = path.join(root, 'docs', 'screenshots');
mkdirSync(outDir, { recursive: true });
const port = 4176;
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const chromePath = process.env.PLAYWRIGHT_CHROME_PATH
  ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);

const server = spawn(process.execPath, [vite, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
  cwd: path.join(root, 'apps', 'standalone'), stdio: ['ignore', 'pipe', 'pipe'],
});
let ready = false;
server.stderr.on('data', d => process.stderr.write(d));
for (let i = 0; i < 60 && !ready; i++) {
  try { const res = await fetch(`http://127.0.0.1:${port}/`); ready = res.ok; } catch { /* server not listening yet */ }
  if (!ready) await new Promise(r => setTimeout(r, 250));
}
if (!ready) { server.kill(); throw new Error('Vite dev server failed to start'); }

const browser = await chromium.launch({ headless: true, executablePath: chromePath });
const files = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(outDir, '00-home.png'), fullPage: true });
  files.push('00-home.png');
  const expandTemplates = async () => {
    const btn = page.getByRole('button', { name: 'Show all 7' });
    if (await btn.count()) await btn.click();
  };
  const expectGhost = async () => {
    await page.getByRole('button', { name: 'Reject' }).waitFor({ timeout: 10000 });
  };

  const shots = [
    ['gradient', 'mist', '01-math-gradient.png'],
    ['math', 'mist', '02-math-trajectory.png'],
    ['architecture', 'mist', '03-architecture.png'],
    ['research', 'paper', '04-research.png'],
    ['pendulum', 'mist', '05-physics-pendulum.png'],
    ['finance', 'paper', '06-finance.png'],
    ['surface3d', 'blueprint', '07-surface3d.png'],
  ];
  const ensureInspector = async () => {
    if (!(await page.getByLabel('Theme').count())) await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  };
  for (const [template, theme, name] of shots) {
    if (await page.locator('[data-rcp-viewport]').count()) await page.getByRole('button', { name: 'Home' }).click();
    await expandTemplates();
    await page.locator(`[data-template="${template}"]`).click();
    await ensureInspector();
    await page.getByLabel('Theme').selectOption(theme);
    await page.getByRole('button', { name: 'Fit all' }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(outDir, name) });
    files.push(name);
  }

  // Ghost Edit preview requires a template with variables (gradient).
  if (await page.locator('[data-rcp-viewport]').count()) await page.getByRole('button', { name: 'Home' }).click();
  await expandTemplates();
  await page.locator('[data-template="gradient"]').click();
  await page.getByRole('button', { name: 'Agent demo' }).click();
  await expectGhost(page);
  await page.screenshot({ path: path.join(outDir, '08-ghost-edits.png') });
  files.push('08-ghost-edits.png');
  await page.getByRole('button', { name: 'Reject' }).click();

  // Theme variants on the architecture template.
  if (await page.locator('[data-rcp-viewport]').count()) await page.getByRole('button', { name: 'Home' }).click();
  await expandTemplates();
  await page.locator('[data-template="architecture"]').click();
  for (const [theme, name] of [['mist', '09-theme-mist.png'], ['paper', '10-theme-paper.png'], ['midnight', '11-theme-midnight.png'], ['blueprint', '12-theme-blueprint.png']]) {
    await ensureInspector();
    await page.getByLabel('Theme').selectOption(theme);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(outDir, name) });
    files.push(name);
  }

  // Selection context: select a node and open Sources panel (provenance + annotations).
  const firstNode = page.locator('[data-node-id="export"]');
  await firstNode.click();
  await page.getByRole('button', { name: 'Sources', exact: true }).click();
  await page.screenshot({ path: path.join(outDir, '13-selection-context.png') });
  files.push('13-selection-context.png');
} finally {
  await browser.close();
  server.kill();
}
console.info(`Captured ${files.length} real screenshots in docs/screenshots/: ${files.join(', ')}`);
