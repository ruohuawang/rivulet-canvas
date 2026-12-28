import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { resolveHostCommand, runHostCommand } from './host-command.mjs';
try {
const record = path.join(os.homedir(), '.rivulet-canvas', 'installed.json');
if (existsSync(record)) {
  const info = JSON.parse(readFileSync(record, 'utf8'));
  if (info.profile !== 'web' || info.package !== 'rivulet-canvas-dsh-plugin') throw new Error('Invalid installation record');
  const dsh = resolveHostCommand('dsh', { savedPath: info.dshPath });
  runHostCommand(dsh, ['plugin', '--profile', 'web', 'remove', info.package], { stdio: 'inherit' });
  unlinkSync(record);
}
execFileSync(process.execPath, [process.argv[2], 'stop'], { stdio: 'inherit' });
console.log('Plugin removed. Documents and previous packages retained.');
} catch (error) {
  console.error('Uninstall failed:', error instanceof Error ? error.message.split('\n')[0] : String(error));
  process.exitCode = 1;
}
