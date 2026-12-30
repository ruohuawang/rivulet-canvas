#!/usr/bin/env node
/**
 * Packages dist/rivulet-canvas/ into a portable, credential-free ZIP.
 * Usage: corepack pnpm build:distribution && corepack pnpm package:distribution
 * Output: dist/rivulet-canvas-v1.0.2.zip (gitignored; not committed to the source tree).
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { zipSync } from 'fflate';

const root = process.cwd();
const { version } = JSON.parse(await readFile(path.join(root, 'release.json'), 'utf8'));
const source = path.join(root, 'dist', 'rivulet-canvas');
const out = path.resolve(root, process.env.RCP_ZIP_OUT ?? path.join('dist', `rivulet-canvas-v${version}.zip`));
const prefix = '';
const required = [
  'Install-RivuletCanvas.cmd',
  'Open-Host-RivuletCanvas.cmd',
  'README-安装使用.md',
  'plugin/deepseek-canvas.mjs',
  'plugin/client.js',
  'plugin/package.json',
  'plugin/locale/en.json',
  'plugin/locale/zh.json',
  'plugin/cordis.patch.yml',
  'cli.mjs',
  'bridge.mjs',
  'mcp.mjs',
  'workspace-server.mjs',
  'workspace/index.html',
  'skills/rivulet-canvas/SKILL.md',
  'skills/rivulet-canvas/scripts/canvas.mjs',
  'docs/USER_QUICKSTART.md',
  'docs/README.en.md',
];
const credentialLike = /(^|\/)(token|bridge-store|\.env[^/]*|[^/]*\.(pem|key|p12|pfx))$/i;

async function collect(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await collect(abs));
    else if (entry.isFile()) files.push(abs);
  }
  return files;
}

const all = (await collect(source)).filter(file => path.relative(source, file) !== 'SHA256SUMS.txt').sort();
const checksums = [];
for (const file of all) {
  const relative = path.relative(source, file).split(path.sep).join('/');
  checksums.push(createHash('sha256').update(await readFile(file)).digest('hex') + '  ' + relative);
}
const manifest = path.join(source, 'SHA256SUMS.txt');
await writeFile(manifest, checksums.join('\n') + '\n');
all.push(manifest);
const present = new Set(all.map(file => path.relative(source, file).split(path.sep).join('/')));
for (const file of required) {
  if (!present.has(file)) throw new Error(`Distribution incomplete, missing ${file}; run build:distribution first.`);
}

const entries = {};
for (const abs of all) {
  const rel = path.relative(source, abs).split(path.sep).join('/');
  if (credentialLike.test(rel)) throw new Error(`Refusing to package credential-like file: ${rel}`);
  entries[prefix + rel] = [new Uint8Array(await readFile(abs)), { level: 6 }];
}
const bytes = zipSync(entries, { level: 6 });
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, bytes);
await writeFile(out + ' .sha256'.trim(), createHash('sha256').update(bytes).digest('hex') + '\n');
process.stdout.write(`Distribution ZIP ready: ${out} (${bytes.byteLength} bytes, ${all.length} files)\n`);
