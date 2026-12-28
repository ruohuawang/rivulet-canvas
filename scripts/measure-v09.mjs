import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

const percentile = (values, p) => {
  const s = values.slice().sort((a, b) => a - b);
  return Number(s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2));
};
const compiled = await build({ entryPoints: ['packages/scene/src/geometry.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { geometryForEdge } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const node = i => ({ id: 'n' + i, type: 'primitive.rect', componentVersion: 1, parentId: null,
  transform: { x: i % 10 * 240, y: Math.floor(i / 10) * 130, width: 200, height: 96, rotation: 0 },
  z: i, locked: false, hidden: false, props: {}, style: {}, bindings: {}, sourceIds: [] });
const nodes = Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['n' + i, node(i)]));
const edges = Array.from({ length: 150 }, (_, i) => ({ id: 'e' + i, source: { nodeId: 'n' + (i % 100), portId: 'out' },
  target: { nodeId: 'n' + ((i + 1) % 100), portId: 'in' }, kind: 'data', props: {} }));
const recompute = [];
for (let i = 0; i < 100; i++) {
  const start = performance.now();
  for (const edge of edges) geometryForEdge(edge, nodes);
  recompute.push(performance.now() - start);
}
const manifest = JSON.parse(readFileSync('apps/standalone/dist/.vite/manifest.json', 'utf8'));
const size = file => {
  const b = readFileSync(path.join('apps/standalone/dist', file));
  return { bytes: b.length, gzip: gzipSync(b).length, brotli: brotliCompressSync(b).length };
};
const flow = Object.entries(manifest).find(([key]) => key.includes('adapter-react-flow'))?.[1];
const server = spawn(process.execPath, ['../../node_modules/vite/bin/vite.js', '--port', '4186', '--strictPort', '--host', '127.0.0.1'], {
  cwd: 'apps/standalone', stdio: 'ignore',
});
let browser;
try {
  const url = 'http://127.0.0.1:4186/';
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) {
    try { ready = (await fetch(url)).ok; } catch { /* starting */ }
    if (!ready) await new Promise(r => setTimeout(r, 250));
  }
  if (!ready) throw new Error('Workspace server failed');
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROME_PATH ??
    (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined) });
  const trials = [];
  for (const [count, edgeCount] of [[100, 150], [1000, 1000]]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.evaluate(async ([n, e]) => {
      await window.__rcpPerf.loadSynthetic(n, e);
      window.__rcpPerf.setCamera({ tx: 70, ty: 70, scale: 1 });
    }, [count, edgeCount]);
    const target = page.locator('[data-node-id="perf-n-0"]');
    await target.waitFor();
    const box = await target.boundingBox();
    await page.mouse.move(box.x + 30, box.y + 25); await page.mouse.down();
    await page.evaluate(() => {
      window.__frames = [];
      window.__sampling = true;
      const frame = t => { window.__frames.push(t); if (window.__sampling) requestAnimationFrame(frame); };
      requestAnimationFrame(frame);
    });
    for (let i = 0; i < 60; i++) {
      await page.mouse.move(box.x + 30 + i, box.y + 25 + Math.sin(i / 10) * 12);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
    }
    const frames = await page.evaluate(() => { window.__sampling = false; return window.__frames; });
    await page.keyboard.press('Escape'); await page.mouse.up();
    const intervals = frames.slice(1).map((t, i) => t - frames[i]);
    trials.push({ nodes: count, edges: edgeCount, frames: intervals.length, rafP50Ms: percentile(intervals, .5), rafP95Ms: percentile(intervals, .95) });
    await page.close();
  }
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  await page.goto(url + 'v09.html', { waitUntil: 'domcontentloaded' });
  const slider = page.getByRole('slider').first();
  await slider.waitFor();
  await page.evaluate(() => {
    window.__sliderTimes = [];
    document.querySelector('input[type=range]').addEventListener('input', () => {
      const start = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => window.__sliderTimes.push(performance.now() - start)));
    });
  });
  for (let i = 0; i < 20; i++) { await slider.press('ArrowRight'); await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); }
  const sliderTimes = await page.evaluate(() => window.__sliderTimes);
  await page.close();
  const report = { measuredAt: new Date().toISOString(), platform: os.platform(), cpu: os.cpus()[0]?.model, browser: browser.version(),
    viewport: '1440x900', headless: true, mode: 'Vite development, real pointer drag, 60 moves',
    note: 'rAF intervals include browser cadence and automation overhead. Targets are 16.7ms and 33ms respectively.',
    sliderInputToTwoFrames: { samples: sliderTimes.length, p95Ms: sliderTimes.length ? percentile(sliderTimes, .95) : null, targetMs: 50 },
    trials, edgeRecompute100Nodes150Edges: { p50Ms: percentile(recompute, .5), p95Ms: percentile(recompute, .95), samples: recompute.length },
    initialEntry: size(manifest['index.html'].file), optionalFlow: flow ? size(flow.file) : null };
  writeFileSync('docs/v0.9/performance.json', JSON.stringify(report, null, 2) + '\n');
  console.info(JSON.stringify(report));
} finally { await browser?.close(); server.kill(); }
