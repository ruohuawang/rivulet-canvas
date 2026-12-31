import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { unzipSync } from 'fflate';

const { version } = JSON.parse(readFileSync('release.json', 'utf8'));
const archive = unzipSync(readFileSync(process.argv[2] ?? path.join('dist', `rivulet-canvas-v${version}.zip`)));
const present = new Set(Object.keys(archive));
const required = [
  'Install-RivuletCanvas.cmd',
  'Uninstall-RivuletCanvas.cmd',
  'Rollback-RivuletCanvas.cmd',
  'Open-Host-RivuletCanvas.cmd',
  'Start-RivuletCanvas.cmd',
  'Stop-RivuletCanvas.cmd',
  'install.mjs',
  'uninstall.mjs',
  'host-command.mjs',
  'launch-host.mjs',
  'launch-overlay.mjs',
  'install-overlay.mjs',
  'README-安装使用.md',
  'package.json',
  'plugin/deepseek-canvas.mjs',
  'plugin/client.js',
  'plugin/package.json',
  'plugin/locale/en.json',
  'plugin/locale/zh.json',
  'plugin/locale/zh-cn.json',
  'plugin/cordis.patch.yml',
  'cli.mjs',
  'bridge.mjs',
  'mcp.mjs',
  'workspace-server.mjs',
  'workspace/index.html',
  'skills/rivulet-canvas/SKILL.md',
  'skills/rivulet-canvas/scripts/canvas.mjs',
  'skills/rivulet-canvas/references/quickstart.md',
  'skills/rivulet-canvas/assets/architecture.json',
  'docs/USER_QUICKSTART.md',
  'docs/README.en.md',
  'SHA256SUMS.txt',
];
const fullRequired = [...required];
const elkChunks = [...present].filter(name => /^plugin\/elk\.bundled-.*\.js$/.test(name));
if (elkChunks.length === 0) fullRequired.push('plugin/elk.bundled-*.js');
for (const dir of ['skills/rivulet-canvas/references', 'skills/rivulet-canvas/assets']) {
  const found = [...present].filter(name => name.startsWith(dir + '/'));
  if (found.length === 0) fullRequired.push(dir + '/<files>');
  fullRequired.push(...found);
}
for (const name of fullRequired) {
  if (!present.has(name)) throw new Error('Archive root missing ' + name);
}
// Flat ZIP: top-level launchers and directories only, no nested wrapper folder or nested .zip.
const topLevel = new Set([...present].map(name => name.split('/')[0]));
for (const container of ['rivulet-canvas', 'dist']) {
  if (topLevel.has(container)) throw new Error('Archive is not flat; nested wrapper ' + container + '/ found');
}
if ([...present].some(name => name.endsWith('.zip'))) throw new Error('Nested ZIP in distribution');
const pluginManifest = JSON.parse(new TextDecoder().decode(archive['plugin/package.json']));
if (pluginManifest.version !== version) throw new Error(`Plugin version ${pluginManifest.version} != release.json ${version}`);
const distManifest = JSON.parse(new TextDecoder().decode(archive['package.json']));
if (distManifest.version !== version) throw new Error(`Distribution version ${distManifest.version} != release.json ${version}`);
const manifest = new TextDecoder().decode(archive['SHA256SUMS.txt']).trim().split('\n');
for (const line of manifest) {
  const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
  if (!match || !archive[match[2]]) throw new Error('Invalid manifest entry');
  if (createHash('sha256').update(archive[match[2]]).digest('hex') !== match[1]) throw new Error('Checksum mismatch: ' + match[2]);
}
console.info(`Distribution archive root (flat) and ${manifest.length} checksums verified for v${version}`);
