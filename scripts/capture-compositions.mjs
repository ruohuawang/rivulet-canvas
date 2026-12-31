// Render the V1.0.9 acceptance compositions with the production VectorDiagram component
// and capture real screenshots in headless Chromium.
//
//   node scripts/capture-compositions.mjs [--workspace] [example-filter]
//
// Output: docs/compositions/<name>.png (figure) and docs/compositions/<name>-workspace.png (standalone app).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

const root = process.cwd();
const outDir = path.join(root, 'docs', 'compositions');
mkdirSync(outDir, { recursive: true });
const cacheDir = path.join(root, '.compose-capture');
mkdirSync(cacheDir, { recursive: true });

const args = process.argv.slice(2);
const wantWorkspace = args.includes('--workspace');
const filter = args.find(a => !a.startsWith('--'));

// 1. Bundle the TypeScript sources so Node can execute them.
const bundlePath = path.join(cacheDir, 'bundle.mjs');
await build({
  entryPoints: [path.join(root, 'scripts', 'capture', 'entry.ts')],
  bundle: true, format: 'esm', platform: 'node', target: 'node20', outfile: bundlePath,
  jsx: 'automatic', logLevel: 'error',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
const api = await import(pathToFileURL(bundlePath).href + '?t=' + Date.now());

const examplesDir = path.join(root, 'examples', 'compositions');
const files = readdirSync(examplesDir).filter(f => /\.ya?ml$/.test(f) && (!filter || f.includes(filter))).sort();
if (!files.length) throw new Error('No composition examples found');

const compiled = [];
for (const file of files) {
  const src = readFileSync(path.join(examplesDir, file), 'utf8');
  const started = performance.now();
  const result = await api.compileIntent(src, { documentId: 'doc-' + file.replace(/\.[^.]+$/, '') });
  const compileMs = performance.now() - started;
  const diagram = Object.values(result.document.nodes).find(n => n.type === 'diagram.vector');
  compiled.push({ file, name: file.replace(/\.ya?ml$/, ''), document: result.document, scene: diagram.props.scene, compileMs });
  console.log(`compiled ${file}: ${result.document.nodes ? Object.keys(result.document.nodes).length : 0} nodes, ${diagram.props.scene.elements.length} elements, ${compileMs.toFixed(1)} ms`);
}

const chromePath = process.env.PLAYWRIGHT_CHROME_PATH
  ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
const browser = await chromium.launch({ headless: true, executablePath: chromePath });

try {
  // 2. Figure screenshots through the production renderer.
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
  for (const item of compiled) {
    const svg = api.renderToStaticMarkup(api.React.createElement(api.VectorDiagram, { scene: item.scene, label: item.name }));
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      html,body{margin:0;padding:0;background:#ffffff}
      #figure{display:inline-block;width:${item.scene.width}px;line-height:0}
    </style></head><body><div id="figure">${svg}</div></body></html>`;
    await page.setViewportSize({ width: Math.max(320, Math.ceil(item.scene.width) + 8), height: Math.max(200, Math.ceil(item.scene.height) + 8) });
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const out = path.join(outDir, item.name + '.png');
    await page.locator('#figure').screenshot({ path: out });
    console.log('figure ->', path.relative(root, out));
  }
  await page.close();

  if (wantWorkspace) {
    // 3. Real standalone workspace screenshots through the shared snapshot import.
    const port = 4176;
    const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
    const server = spawn(process.execPath, [vite, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
      cwd: path.join(root, 'apps', 'standalone'), stdio: ['ignore', 'pipe', 'pipe'],
    });
    let ready = false;
    server.stderr.on('data', d => process.stderr.write(d));
    for (let i = 0; i < 80 && !ready; i++) {
      try { const res = await fetch(`http://127.0.0.1:${port}/`); ready = res.ok; } catch { /* waiting */ }
      if (!ready) await new Promise(r => setTimeout(r, 250));
    }
    try {
      if (!ready) throw new Error('Vite dev server failed to start');
      for (const item of compiled) {
        // A fresh page per example: changing only the URL hash would not re-run the app's initial snapshot import.
        const ws = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
        const token = api.encodeContextToken(item.document);
        await ws.goto(`http://127.0.0.1:${port}/#${token}`, { waitUntil: 'load' });
        await ws.getByRole('button', { name: '导入画布' }).click();
        await ws.locator('[data-rcp-viewport]').waitFor({ timeout: 15000 });
        const fit = ws.getByRole('button', { name: 'Fit all' });
        if (await fit.count()) await fit.click();
        await ws.waitForTimeout(700);
        const out = path.join(outDir, item.name + '-workspace.png');
        await ws.screenshot({ path: out });
        console.log('workspace ->', path.relative(root, out));
        await ws.close();
      }
    } finally {
      server.kill();
    }
  }
} finally {
  await browser.close();
}

writeFileSync(path.join(outDir, 'compile-report.json'), JSON.stringify(compiled.map(c => ({
  file: c.file, width: c.scene.width, height: c.scene.height, elements: c.scene.elements.length, compileMs: Math.round(c.compileMs * 10) / 10,
})), null, 2));
