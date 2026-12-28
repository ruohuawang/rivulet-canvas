#!/usr/bin/env node
/**
 * Portable CLI locator for the rivulet-canvas Agent Skill.
 * Resolves an installed CLI or a distribution-relative bundle without monorepo cwd assumptions.
 * Usage: node scripts/canvas.mjs <cli-args...>
 */
import { spawn } from 'node:child_process';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const candidates = [
  process.env.RCP_CLI_PATH,
  path.resolve(here, '../../../cli.mjs'), // distribution: <dist>/skills/rivulet-canvas/scripts
  path.resolve(here, '../../../dist/cli/cli.mjs'), // monorepo checkout
  path.resolve(here, '../../../dist/rivulet-canvas/cli.mjs'),
].filter(Boolean);

const local = candidates.find(candidate => {
  const absolute = path.resolve(candidate);
  return path.isAbsolute(absolute) && existsSync(absolute);
});

if (local) {
  const child = spawn(process.execPath, [path.resolve(local), ...process.argv.slice(2)], { stdio: 'inherit' });
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exitCode = code ?? 1;
  });
} else {
  const shell = process.platform === 'win32';
  const probe = spawnSync('rivulet-canvas', ['--help'], { stdio: 'ignore', shell });
  if (probe.error || probe.status !== 0) {
    process.stderr.write(
      '[rivulet-canvas] CLI not found. Install the distribution or set RCP_CLI_PATH to cli.mjs. ' +
      'See references/quickstart.md. No network installation was attempted.\n',
    );
    process.exitCode = 2;
  } else {
    const child = spawn('rivulet-canvas', process.argv.slice(2), { stdio: 'inherit', shell });
    child.on('exit', (code, signal) => {
      if (signal) process.kill(process.pid, signal);
      else process.exitCode = code ?? 1;
    });
  }
}
