import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const { version } = JSON.parse(await readFile(path.join(root, 'release.json'), 'utf8'));
const out = path.join(root, 'dist', 'rivulet-canvas');
const run = script => execFileSync(process.execPath, [script], { cwd: root, stdio: 'inherit' });

async function copyIfExists(from, to) {
  try { await cp(from, to, { recursive: true }); return true; }
  catch (e) { if (e?.code === 'ENOENT') return false; throw e; }
}

async function assertFile(relative, label = 'Distribution input') {
  const abs = path.join(root, relative);
  let info;
  try { info = await stat(abs); }
  catch (e) { if (e?.code === 'ENOENT') throw new Error(`${label} missing: ${relative}; run build:plugin first.`); throw e; }
  if (!info.isFile() || info.size === 0) throw new Error(`${label} missing or empty: ${relative}; run build:plugin first.`);
}

async function assertPluginBundle() {
  const pluginDir = 'packages/adapter-deepseek/plugin';
  for (const name of ['deepseek-canvas.mjs', 'client.js', 'cordis.patch.yml', 'package.json']) {
    await assertFile(path.join(pluginDir, name), 'Plugin bundle');
  }
  const manifest = JSON.parse(await readFile(path.join(root, pluginDir, 'package.json'), 'utf8'));
  if (manifest.version !== version) throw new Error(`Plugin package.json version ${manifest.version} != release.json ${version}; run build:plugin.`);
  const locales = (await readdir(path.join(root, pluginDir, 'locale'))).filter(f => f.endsWith('.json'));
  for (const language of ['en', 'zh', 'zh-cn']) {
    if (!locales.includes(language + '.json')) throw new Error(`Plugin locale missing: ${language}.json`);
  }
  for (const name of locales) await assertFile(path.join(pluginDir, 'locale', name), 'Plugin locale');
  const elkChunk = (await readdir(path.join(root, pluginDir))).find(f => /^elk\.bundled-.*\.js$/.test(f));
  if (!elkChunk) throw new Error('Plugin bundled ELK chunk missing (elk.bundled-*.js); run build:plugin.');
  await assertFile(path.join(pluginDir, elkChunk), 'Plugin ELK chunk');
}

await assertPluginBundle();
for (const name of [
  'Install-RivuletCanvas.cmd', 'Uninstall-RivuletCanvas.cmd', 'Open-Host-RivuletCanvas.cmd',
  'Start-RivuletCanvas.cmd', 'Stop-RivuletCanvas.cmd',
  'install.mjs', 'uninstall.mjs', 'host-command.mjs', 'launch-host.mjs', 'launch-overlay.mjs', 'install-overlay.mjs',
]) await assertFile(path.join('scripts', 'windows', name), 'Windows script');

for (const name of ['SKILL.md', 'scripts/canvas.mjs', 'assets/architecture.json', 'references/quickstart.md']) {
  await assertFile(path.join('skills', 'rivulet-canvas', name), 'Skill file');
}

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

run('scripts/build-bridge.mjs');
run('scripts/build-cli.mjs');
run('scripts/build-mcp.mjs');
// During parallel waves, allow reusing an existing built plugin bundle instead
// of rebuilding TypeScript sources that another agent may be editing.
if (process.env.RCP_SKIP_PLUGIN_BUILD !== '1') run('scripts/build-deepseek-plugin.mjs');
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
  'README.en.md',
  'docs/USER_QUICKSTART.md',
  'docs/安装使用.md',
];
for (const file of docFiles) {
  const base = file.startsWith('docs/') ? file.slice(5) : path.basename(file);
  await mkdir(path.dirname(path.join(out, 'docs', base)), { recursive: true });
  if (!await copyIfExists(path.join(root, file), path.join(out, 'docs', base))) throw new Error('Missing document: ' + file);
}

for (const name of [
  'Install-RivuletCanvas.cmd', 'Uninstall-RivuletCanvas.cmd', 'Open-Host-RivuletCanvas.cmd',
  'install.mjs', 'uninstall.mjs', 'cli.mjs', 'bridge.mjs', 'mcp.mjs', 'workspace-server.mjs',
  'plugin/deepseek-canvas.mjs', 'plugin/client.js', 'plugin/cordis.patch.yml', 'plugin/package.json',
  'plugin/locale/zh-cn.json', 'skills/rivulet-canvas/SKILL.md', 'skills/rivulet-canvas/scripts/canvas.mjs',
  'skills/rivulet-canvas/references/quickstart.md', 'skills/rivulet-canvas/assets/architecture.json',
]) {
  const abs = path.join(out, name);
  const info = await stat(abs);
  if (!info.isFile() || info.size === 0) throw new Error('Distribution output missing or empty: ' + name);
}
const elkOutput = (await readdir(path.join(out, 'plugin'))).find(f => /^elk\.bundled-.*\.js$/.test(f));
if (!elkOutput) throw new Error('Distribution output missing bundled ELK chunk');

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
