import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { resolveHostCommand, runHostCommand } from './host-command.mjs';

const TARBALL_NAME = /^rivulet-canvas-[a-f0-9]{16}\.tgz$/;
const here = path.dirname(fileURLToPath(import.meta.url));

function restorePoints(record) {
  const points = Array.isArray(record?.history) ? [...record.history] : [];
  if (record?.tarball) points.push({
    profile: record.profile,
    version: record.version ?? 'current',
    tarball: record.tarball,
    digest: record.digest ?? null,
  });
  return points.filter(point => TARBALL_NAME.test(path.basename(point.tarball ?? '')) && existsSync(point.tarball));
}

try {
const args = process.argv.slice(2);
const home = path.join(os.homedir(), '.rivulet-canvas');
const recordFile = path.join(home, 'installed.json');
if (!existsSync(recordFile)) throw new Error('No Rivulet Canvas installation record found. Run Install-RivuletCanvas.cmd first.');
const record = JSON.parse(readFileSync(recordFile, 'utf8'));
const profile = record.profile ?? process.env.RCP_DSH_PROFILE ?? 'web';
const points = restorePoints(record);
if (args.includes('--list')) {
  console.log('Available restore points (profile ' + profile + '):');
  for (const point of points) console.log('  ' + point.version + '  ' + path.basename(point.tarball));
  process.exitCode = points.length ? 0 : 1;
} else {
  const versionIdx = args.indexOf('--version');
  const tarballIdx = args.indexOf('--tarball');
  if (versionIdx !== -1 && tarballIdx !== -1) throw new Error('Use either --version or --tarball, not both.');
  let point;
  if (versionIdx !== -1) {
    const wanted = args[versionIdx + 1];
    point = points.filter(item => item.version === wanted).at(-1);
    if (!point) throw new Error(`No restore point for version ${wanted}. Run with --list to see available versions, or install a specific version with: dsh plugin --profile ${profile} add <spec>`);
  } else if (tarballIdx !== -1) {
    const wanted = path.resolve(args[tarballIdx + 1] ?? '');
    if (path.dirname(wanted) !== path.join(home, 'packages') || !TARBALL_NAME.test(path.basename(wanted))) {
      throw new Error('Only signed-off digest tarballs in ~/.rivulet-canvas/packages (rivulet-canvas-<16 hex>.tgz) can be restored.');
    }
    point = points.find(item => item.tarball === wanted) ?? { profile, version: 'restored', tarball: wanted, digest: path.basename(wanted).match(/-([a-f0-9]{16})\.tgz$/)?.[1] ?? null };
  } else {
    // Default: the most recent previous restore point, never the currently installed one.
    point = points.slice(0, -1).at(-1);
    if (!point) throw new Error('No previous version is retained. To restore another version, run: dsh plugin --profile ' + profile + ' add <spec> (a tarball path, Git URL, or plugin directory).');
  }
  const dsh = resolveHostCommand('dsh', { savedPath: record.dshPath });
  try {
    console.log(runHostCommand(dsh, ['plugin', '--profile', profile, 'add', point.tarball], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim());
  } catch (error) {
    const out = [error.stdout, error.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`Rollback failed for ${point.version} (${path.basename(point.tarball)}):\n${[out, error.message].filter(Boolean).join('\n')}`);
  }
  const history = Array.isArray(record.history) ? [...record.history] : [];
  if (record.tarball && record.tarball !== point.tarball && !history.some(item => item.tarball === record.tarball)) {
    history.push({ profile, version: record.version ?? 'current', tarball: record.tarball, digest: record.digest ?? null });
  }
  writeFileSync(recordFile, JSON.stringify({
    profile,
    package: 'rivulet-canvas-dsh-plugin',
    version: point.version,
    tarball: point.tarball,
    digest: point.digest ?? path.basename(point.tarball).match(/-([a-f0-9]{16})\.tgz$/)?.[1] ?? null,
    dshPath: dsh,
    history: history.slice(-5),
  }, null, 2));
  const cli = args.includes('--cli') ? path.resolve(args[args.indexOf('--cli') + 1] ?? '') : path.join(here, 'cli.mjs');
  if (existsSync(cli)) execFileSync(process.execPath, [cli, 'start'], { stdio: 'inherit' });
  console.log(`Restored Rivulet Canvas ${point.version} in DSH ${profile} profile. Restart DSH Web with Open-Host-RivuletCanvas.cmd.`);
}
} catch (error) {
  console.error('Rollback failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
