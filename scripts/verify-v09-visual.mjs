import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import os from 'node:os';

const port = 4185;
const url = `http://127.0.0.1:${port}/v09.html`;
const server = spawn(process.execPath, ['../../node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
  cwd: 'apps/standalone', stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
server.stderr.on('data', d => { logs += d; });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) {
    try { ready = (await fetch(url)).ok; } catch { /* starting */ }
    if (!ready) await new Promise(r => setTimeout(r, 250));
  }
  if (!ready) throw new Error('Fixture server failed: ' + logs);
  const chrome = process.env.PLAYWRIGHT_CHROME_PATH ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
  browser = await chromium.launch({ headless: true, executablePath: chrome });
  mkdirSync('docs/v0.9/visual', { recursive: true });
  const results = [];
  for (const theme of ['mist', 'paper', 'midnight', 'blueprint']) {
    const page = await browser.newPage({ viewport: { width: theme === 'paper' ? 400 : 900, height: 900 }, colorScheme: theme === 'midnight' || theme === 'blueprint' ? 'dark' : 'light' });
    await page.goto(url + '?theme=' + theme + (theme === 'paper' ? '&narrow=1' : ''), { waitUntil: 'networkidle' });
    await page.getByRole('slider').first().waitFor();
    await page.getByText('G-Schur Algorithm').waitFor();
    const metrics = await page.evaluate(async () => {
      const slider = document.querySelector('input[type=range]');
      const visibleAt = performance.now();
      const samples = [];
      for (let i = 0; i < 20; i++) {
        const start = performance.now();
        slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        samples.push(performance.now() - start);
      }
      samples.sort((a, b) => a - b);
      return { firstVisibleObservedMs: Math.round(visibleAt), interactionFrameP95Ms: Number(samples[18].toFixed(2)),
        scrollWidth: document.documentElement.scrollWidth, viewportWidth: document.documentElement.clientWidth };
    });
    await page.screenshot({ path: 'docs/v0.9/visual/' + theme + '.png', fullPage: true });
    results.push({ theme, ...metrics });
    await page.close();
  }
  writeFileSync('docs/v0.9/visual/measurements.json', JSON.stringify({
    measuredAt: new Date().toISOString(), browser: browser.version(), platform: os.platform(), cpu: os.cpus()[0]?.model,
    note: 'First visible is observed after network idle. Interaction measurement dispatches a synthetic key event and waits two animation frames; it is an upper-bound scheduling proxy, not a committed slider update.',
    results,
  }, null, 2) + '\n');
  console.info(JSON.stringify(results));
} finally {
  await browser?.close();
  server.kill();
}
