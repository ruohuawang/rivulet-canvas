import { existsSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { resolveHostCommand, runHostCommand } from './host-command.mjs';

// A user-owned overlay is passed to the official launcher on each boot.
const root = path.resolve(process.argv[2] ?? '.');
const home = path.join(os.homedir(), '.rivulet-canvas');
const overlay = path.join(home, 'deepseek.overlay.yml');
const plugin = path.join(root, 'plugin', 'deepseek-canvas.mjs');
if (!existsSync(plugin) || !existsSync(path.join(root, 'cli.mjs'))) throw new Error('Extract the complete distribution first');
const dsh = resolveHostCommand('dsh');
const version = runHostCommand(dsh, ['--version'], { encoding: 'utf8' }).trim();
mkdirSync(home, { recursive: true });
console.log('Host:', version, '\nConfiguration:', overlay, '\nPlugin:', plugin);
if (existsSync(overlay)) copyFileSync(overlay, overlay + '.backup');
writeFileSync(overlay, '- insert:\n    - id: rivulet-canvas\n      name: ' + JSON.stringify(plugin.replace(/\\/g, '/')) + '\n');
execFileSync(process.execPath, [path.join(root, 'cli.mjs'), 'start'], { stdio: 'inherit' });
execFileSync(process.execPath, [path.join(root, 'launch-overlay.mjs')], { stdio: 'inherit' });
console.log('Start the host with: dsh --profile tui --patch "' + overlay + '"');
console.log('This overlay does not register a marketplace plugin.');
