import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const root = path.join(process.cwd(), 'apps/standalone/dist');
const manifest = JSON.parse(readFileSync(path.join(root, '.vite/manifest.json'), 'utf8'));
const visited = new Set();
const files = new Set(['index.html']);
function walk(key) {
  if (visited.has(key)) return;
  visited.add(key);
  const entry = manifest[key];
  if (!entry) throw new Error(`Missing manifest import ${key}`);
  files.add(entry.file);
  for (const css of entry.css ?? []) files.add(css);
  for (const child of entry.imports ?? []) walk(child);
}
walk('index.html');
const chunks = [...files].map(file => ({ file, gzipBytes: gzipSync(readFileSync(path.join(root, file))).byteLength }));
const totalGzipBytes = chunks.reduce((sum, chunk) => sum + chunk.gzipBytes, 0);

// Lazy-loaded heavy features must never enter the entry static dependency closure.
const lazyPattern = /Surface3D|VegaChart|three\.module|OrbitControls|vega\.module|elk\.bundled/i;
const lazyLeaks = chunks.map(c => c.file).filter(file => lazyPattern.test(file));
const dynamicEntries = Object.values(manifest).filter(e => e.isDynamicEntry).map(e => e.file);
const lazyPresentAsDynamic = ['Surface3D', 'VegaChart', 'three.module', 'vega'].every(token =>
  dynamicEntries.some(f => f.includes(token)));
const sizePass = totalGzipBytes <= 500000;
const status = sizePass && lazyLeaks.length === 0 && lazyPresentAsDynamic ? 'PASS' : 'FAIL';
const report = {
  measuredAt: new Date().toISOString(),
  method: 'Vite manifest entry plus static imports and CSS; dynamic imports excluded; lazy chunk leakage check',
  totalGzipBytes,
  gateBytes: 500000,
  lazyLeaksInInitialClosure: lazyLeaks,
  lazyDynamicChunksPresent: lazyPresentAsDynamic,
  status,
  chunks,
};
writeFileSync('docs/bundle-v0.4.json', JSON.stringify(report, null, 2) + '\n');
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
if (report.status !== 'PASS') process.exitCode = 1;
