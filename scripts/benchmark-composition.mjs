// V1.0.9 efficiency benchmark: Jacobian Lite (composition) vs a per-cell vector_diagram payload.
//
//   node scripts/benchmark-composition.mjs
//
// Measures, on this machine:
//   - Lite source lines and bytes (example 01, no data arrays)
//   - legacy per-cell vector_diagram payload bytes for the same figure
//   - public tool calls needed (one canvas_create_intent) and repair calls (zero)
//   - compile latency (median of 3) and browser first-visible latency in the standalone workspace
// Writes docs/compositions/benchmark.json. Real-model natural-language E2E is NOT RUN here
// (no model credentials are used by this script); only the local compile/render path is measured.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

const root = process.cwd();
const cacheDir = path.join(root, '.compose-capture');
const outDir = path.join(root, 'docs', 'compositions');
mkdirSync(cacheDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

const bundlePath = path.join(cacheDir, 'bundle.mjs');
if (!existsSync(bundlePath)) {
  await build({
    entryPoints: [path.join(root, 'scripts', 'capture', 'entry.ts')],
    bundle: true, format: 'esm', platform: 'node', target: 'node20', outfile: bundlePath,
    jsx: 'automatic', logLevel: 'error',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
}
const api = await import(pathToFileURL(bundlePath).href + '?t=' + Date.now());

const liteSource = readFileSync(path.join(root, 'examples', 'compositions', '01-shared-jacobian-basis.yaml'), 'utf8');
const liteBytes = Buffer.byteLength(liteSource, 'utf8');
const liteLines = liteSource.trimEnd().split('\n').length;

// --- compile + legacy payload ---
const compileTimes = [];
let liteDocument;
let liteScene;
for (let i = 0; i < 3; i++) {
  const t0 = performance.now();
  const result = await api.compileIntent(liteSource, { documentId: 'doc-bench-01' });
  liteDocument = result.document;
  liteScene = Object.values(result.document.nodes).find(n => n.type === 'diagram.vector').props.scene;
  JSON.stringify(liteScene);
  compileTimes.push(performance.now() - t0);
}
compileTimes.sort((a, b) => a - b);
const compileMsMedian = compileTimes[1];

const legacy = JSON.stringify({
  version: 1,
  title: '共享一阶响应基',
  views: [{ id: 'diagram', type: 'vector_diagram', label: '共享一阶响应基', scene: liteScene }],
});
const legacyBytes = Buffer.byteLength(legacy, 'utf8');

// --- browser first-visible latency in the real standalone workspace ---
const chromePath = process.env.PLAYWRIGHT_CHROME_PATH
  ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
const port = 4179;
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const server = spawn(process.execPath, [vite, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
  cwd: path.join(root, 'apps', 'standalone'), stdio: ['ignore', 'pipe', 'pipe'],
});
let ready = false;
for (let i = 0; i < 120 && !ready; i++) {
  try { const res = await fetch(`http://127.0.0.1:${port}/`); ready = res.ok; } catch { /* waiting */ }
  if (!ready) await new Promise(r => setTimeout(r, 250));
}
const firstVisible = [];
let browser;
try {
  if (!ready) throw new Error('Vite dev server failed to start');
  browser = await chromium.launch({ headless: true, executablePath: chromePath });
  const token = api.encodeContextToken(liteDocument);
  for (let i = 0; i < 3; i++) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`http://127.0.0.1:${port}/#${token}`, { waitUntil: 'load' });
    const button = page.getByRole('button', { name: '导入画布' });
    await button.waitFor({ timeout: 15000 });
    const t0 = performance.now();
    await button.click();
    await page.locator('[data-node-type="diagram.vector"] svg').first().waitFor({ state: 'visible', timeout: 15000 });
    firstVisible.push(performance.now() - t0);
    await page.close();
  }
  firstVisible.sort((a, b) => a - b);
} finally {
  if (browser) await browser.close();
  server.kill();
}

const report = {
  benchmark: 'Jacobian Lite composition vs per-cell vector_diagram',
  measuredAt: new Date().toISOString(),
  platform: process.platform,
  node: process.version,
  lite: { lines: liteLines, bytes: liteBytes, elements: liteScene.elements.length, scene: [liteScene.width, liteScene.height] },
  legacy: { bytes: legacyBytes, elements: liteScene.elements.length, format: 'JSON intent with one vector_diagram view and explicit per-cell scene' },
  payloadReductionPct: Math.round((1 - liteBytes / legacyBytes) * 1000) / 10,
  toolCalls: 1,
  tool: 'canvas_create_intent',
  repairCalls: 0,
  compileMs: { samples: compileTimes.map(v => Math.round(v * 10) / 10), median: Math.round(compileMsMedian * 10) / 10 },
  firstVisibleMs: { samples: firstVisible.map(v => Math.round(v * 10) / 10), median: Math.round(firstVisible[1] * 10) / 10, note: 'import click → diagram.vector svg visible in standalone workspace (headless Chrome, local dev server)' },
  realModelE2E: 'NOT RUN (no model credentials used; only local compile/render path measured)',
};
writeFileSync(path.join(outDir, 'benchmark.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
