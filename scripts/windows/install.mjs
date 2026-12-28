import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, copyFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { resolveHostCommand, runHostCommand } from './host-command.mjs';

try {
const root = path.resolve(process.argv[2] ?? '.');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 19)) throw new Error('Node >=20.19 is required');
if (!existsSync(path.join(root, 'plugin', 'package.json'))) throw new Error('Extract the complete distribution first');
const home = path.join(os.homedir(), '.rivulet-canvas');
const packages = path.join(home, 'packages');
mkdirSync(packages, { recursive: true });
const dsh = resolveHostCommand('dsh');
const npm = resolveHostCommand('npm');
function command(file, args, cwd = root) {
  return runHostCommand(file, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}
console.log('Node', process.versions.node, 'DSH', command(dsh, ['--version']));
const temp = mkdtempSync(path.join(os.tmpdir(), 'rcp-pack-'));
try {
  const packed = command(npm, ['pack', '--ignore-scripts', '--pack-destination', temp], path.join(root, 'plugin')).split(/\r?\n/).at(-1);
  const source = path.join(temp, path.basename(packed));
  const digest = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 16);
  const target = path.join(packages, 'rivulet-canvas-' + digest + '.tgz');
  copyFileSync(source, target);
  // The official profile manager persists the package and makes it visible in Plugins.
  console.log(command(dsh, ['plugin', '--profile', 'web', 'add', target]));
  writeFileSync(path.join(home, 'installed.json'), JSON.stringify({ profile: 'web', package: 'rivulet-canvas-dsh-plugin', tarball: target, dshPath: dsh }, null, 2));
  execFileSync(process.execPath, [path.join(root, 'cli.mjs'), 'start'], { stdio: 'inherit' });
  console.log('Installed in DSH web profile. Use Open-Host-RivuletCanvas.cmd to start.');
} finally { rmSync(temp, { recursive: true, force: true }); }
} catch (error) {
  console.error('Installation failed:', error instanceof Error ? error.message.split('\n')[0] : String(error));
  process.exitCode = 1;
}
