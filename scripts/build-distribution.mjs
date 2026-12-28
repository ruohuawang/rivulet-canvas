import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const { version } = JSON.parse(await readFile(path.join(root, 'release.json'), 'utf8'));
const out = path.join(root, 'dist', 'rivulet-canvas');
const run = script => execFileSync(process.execPath, [script], { cwd: root, stdio: 'inherit' });

async function copyIfExists(from, to) {
  try { await cp(from, to, { recursive: true }); return true; }
  catch (e) { if (e?.code === 'ENOENT') return false; throw e; }
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

run('scripts/build-bridge.mjs');
run('scripts/build-cli.mjs');
run('scripts/build-mcp.mjs');
run('scripts/build-deepseek-plugin.mjs');
run('scripts/generate-skill-assets.mjs');

async function buildStandalone() {
  execFileSync('corepack', ['pnpm', '--filter', '@rcp/standalone', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
}
await buildStandalone();

await cp(path.join(root, 'dist', 'bridge', 'server.mjs'), path.join(out, 'bridge.mjs'));
await cp(path.join(root, 'dist', 'cli', 'cli.mjs'), path.join(out, 'cli.mjs'));
await cp(path.join(root, 'dist', 'mcp', 'mcp.mjs'), path.join(out, 'mcp.mjs'));
await cp(path.join(root, 'packages', 'adapter-deepseek', 'plugin'), path.join(out, 'plugin'), { recursive: true });
await cp(path.join(root, 'scripts', 'workspace-server.mjs'), path.join(out, 'workspace-server.mjs'));
await cp(path.join(root, 'scripts', 'windows'), out, { recursive: true });
await cp(path.join(root, 'docs', '安装使用.md'), path.join(out, 'README-安装使用.md'));
await cp(path.join(root, 'apps', 'standalone', 'dist'), path.join(out, 'workspace'), { recursive: true });
await cp(path.join(root, 'skills', 'rivulet-canvas'), path.join(out, 'skills', 'rivulet-canvas'), { recursive: true });

await mkdir(path.join(out, 'docs'), { recursive: true });
const docFiles = [
  'README.md',
  'docs/USER_QUICKSTART.md',
  'docs/安装使用.md',
];
for (const file of docFiles) {
  const base = file.startsWith('docs/') ? file.slice(5) : path.basename(file);
  if (file === 'README.md') await copyIfExists(path.join(root, 'README.md'), path.join(out, 'docs', 'README.md'));
  else { await mkdir(path.dirname(path.join(out, 'docs', base)), { recursive: true }); if (!await copyIfExists(path.join(root, file), path.join(out, 'docs', base))) throw new Error('Missing document: ' + file); }
}

await writeFile(path.join(out, 'package.json'), JSON.stringify({
  name: 'rivulet-canvas',
  version,
  private: true,
  type: 'module',
  engines: { node: '>=20.19' },
  bin: { 'rivulet-canvas': './cli.mjs' },
  description: 'Standalone local Rivulet Canvas workspace, bridge and universal Agent skill distribution',
}, null, 2) + '\n', 'utf8');

process.stdout.write(`Distribution ready: ${out}\n`);
