import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolveHostCommand, runHostCommand } from './host-command.mjs';

try {
const here = path.dirname(fileURLToPath(import.meta.url));
const cliArg = process.argv[2];
if (process.argv.length > 3) throw new Error('Usage: node uninstall.mjs [path/to/cli.mjs] (at most one argument).');
const cli = cliArg ? path.resolve(cliArg) : path.join(here, 'cli.mjs');
if (!existsSync(cli) || !cli.endsWith('cli.mjs')) throw new Error(`Invalid CLI argument: ${cli}. Expected the distribution's cli.mjs path, or omit the argument to use the sibling cli.mjs.`);
const record = path.join(os.homedir(), '.rivulet-canvas', 'installed.json');
if (existsSync(record)) {
  const info = JSON.parse(readFileSync(record, 'utf8'));
  const profile = info.profile ?? process.env.RCP_DSH_PROFILE ?? 'web';
  if (info.package !== 'rivulet-canvas-dsh-plugin') throw new Error('Invalid installation record: unexpected package ' + info.package);
  const dsh = resolveHostCommand('dsh', { savedPath: info.dshPath });
  try {
    runHostCommand(dsh, ['plugin', '--profile', profile, 'remove', info.package], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    const out = [error.stdout, error.stderr].filter(Boolean).join('\n').trim();
    const detail = [out, error.message].filter(Boolean).join('\n');
    if (/not installed|not found|does not exist|no such/i.test(out)) console.log('Plugin was already removed from the profile.');
    else throw new Error(`DSH plugin remove failed:\n${detail}`);
  }
  unlinkSync(record);
} else {
  console.log('No installation record found; skipping DSH plugin removal.');
}
try {
  execFileSync(process.execPath, [cli, 'stop'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
} catch (error) {
  const detail = [error.stdout, error.stderr].filter(Boolean).join('\n').trim();
  if (detail) console.log(detail);
}
console.log('Plugin removed. Documents and previous packages are retained; run Rollback-RivuletCanvas.cmd to restore a previous version.');
} catch (error) {
  console.error('Uninstall failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
