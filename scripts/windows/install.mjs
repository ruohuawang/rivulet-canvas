import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, copyFileSync, rmSync, writeFileSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { resolveHostCommand, runHostCommand } from './host-command.mjs';

const HISTORY_LIMIT = 5;
const TARBALL_NAME = /^rivulet-canvas-[a-f0-9]{16}\.tgz$/;

function actionableHints(output, profile, version, dshVersion) {
  const hints = [];
  if (/pnpm was not found|'pnpm' is not recognized|pnpm: not found|ENOENT.*pnpm/i.test(output)) {
    hints.push('DSH forwards plugin commands to pnpm. Install pnpm (for example `corepack enable` or `npm i -g pnpm`), restart the terminal so pnpm is on PATH, then re-run Install-RivuletCanvas.cmd.');
  }
  if (/incompatible-version|allow-version|unmet.*requirement|EBADENGINE/i.test(output)) {
    hints.push(`If you accept the compatibility risk, DSH offers: dsh plugin --profile ${profile} allow-version rivulet-canvas-dsh-plugin@${version} --dsh-version ${dshVersion} --accept-risk`);
  }
  if (/allowBuilds|Ignored build scripts|prepare script/i.test(output)) {
    hints.push('Git-hosted plugins require an allowBuilds entry in the profile pnpm-workspace.yaml; see the exact key printed by pnpm above, then re-run the add command.');
  }
  return hints.length ? '\n\nAction hints:\n- ' + hints.join('\n- ') : '';
}

function readProfileManifest(profile) {
  const dshHome = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh');
  try { return readFileSync(path.join(dshHome, 'profiles', profile, 'package.json'), 'utf8'); }
  catch { return ''; }
}

function cleanupStaleTarballs(packages, target, history, profile) {
  const keep = new Set([target, ...history.map(item => item.tarball)]);
  const references = readProfileManifest(profile);
  for (const name of readdirSync(packages)) {
    if (!TARBALL_NAME.test(name)) continue;
    const abs = path.join(packages, name);
    if (keep.has(abs) || references.includes(name)) continue;
    try { unlinkSync(abs); }
    catch { /* stale tarball may be in use; leave it for the next run */ }
  }
}

try {
const root = path.resolve(process.argv[2] ?? '.');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 19)) throw new Error('Node >=20.19 is required');
const pluginManifestPath = path.join(root, 'plugin', 'package.json');
if (!existsSync(pluginManifestPath)) throw new Error('Extract the complete distribution first (Install-RivuletCanvas.cmd must sit beside plugin/ and cli.mjs).');
const pluginManifest = JSON.parse(readFileSync(pluginManifestPath, 'utf8'));
const profile = process.env.RCP_DSH_PROFILE ?? 'web';
const home = path.join(os.homedir(), '.rivulet-canvas');
const packages = path.join(home, 'packages');
const recordFile = path.join(home, 'installed.json');
mkdirSync(packages, { recursive: true });
const dsh = resolveHostCommand('dsh');
const npm = resolveHostCommand('npm');
let dshVersion = 'current';
function command(file, args, cwd = root) {
  let output;
  try {
    output = runHostCommand(file, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (error) {
    const out = [error.stdout, error.stderr].filter(Boolean).join('\n').trim();
    const detail = [out, error.message].filter(Boolean).join('\n');
    throw new Error(
      `DSH/npm command failed: ${path.basename(file)} ${args.join(' ')}\n${detail}` +
      actionableHints(detail, profile, pluginManifest.version, dshVersion));
  }
  return output;
}
dshVersion = command(dsh, ['--version']);
console.log('Node', process.versions.node, 'DSH', dshVersion, 'Profile', profile);
const existing = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, 'utf8')) : null;
if (existing && (existing.profile !== profile || existing.package !== 'rivulet-canvas-dsh-plugin')) {
  throw new Error(`Existing installation record targets profile ${existing.profile} package ${existing.package}. Run Uninstall-RivuletCanvas.cmd before switching profiles.`);
}
const temp = mkdtempSync(path.join(os.tmpdir(), 'rcp-pack-'));
let target;
try {
  const packed = command(npm, ['pack', '--ignore-scripts', '--pack-destination', temp], path.join(root, 'plugin')).split(/\r?\n/).at(-1);
  const source = path.join(temp, path.basename(packed));
  const digest = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 16);
  target = path.join(packages, 'rivulet-canvas-' + digest + '.tgz');
  const samePackage = existing?.tarball === target && existing?.digest === digest && existsSync(target);
  if (!samePackage) {
    // Preserve the previous restore point without touching the user's profile config directly.
    if (!existsSync(target)) copyFileSync(source, target);
    console.log(command(dsh, ['plugin', '--profile', profile, 'add', target]));
  } else {
    console.log('Plugin already registered for this package; keeping existing profile configuration.');
  }
  const history = Array.isArray(existing?.history) ? [...existing.history] : [];
  if (existing?.tarball && existing.tarball !== target && existsSync(existing.tarball)
      && !history.some(item => item.tarball === existing.tarball)) {
    history.push({ profile: existing.profile, version: existing.version ?? pluginManifest.version, tarball: existing.tarball, digest: existing.digest ?? null });
  }
  const trimmedHistory = history.slice(-HISTORY_LIMIT);
  writeFileSync(recordFile, JSON.stringify({
    profile,
    package: 'rivulet-canvas-dsh-plugin',
    version: pluginManifest.version,
    tarball: target,
    digest,
    dshPath: dsh,
    history: trimmedHistory,
  }, null, 2));
  cleanupStaleTarballs(packages, target, trimmedHistory, profile);
  try {
    execFileSync(process.execPath, [path.join(root, 'cli.mjs'), 'start'], { stdio: 'inherit' });
  } catch (error) {
    throw new Error('Local Rivulet Canvas service failed to start:\n' + (error.stdout || '') + (error.stderr || '') + error.message);
  }
  console.log(`Installed v${pluginManifest.version} in DSH ${profile} profile. Use Open-Host-RivuletCanvas.cmd to start.`);
  console.log('Repeat this installer to refresh without duplicate registrations; use Rollback-RivuletCanvas.cmd to restore a previous version.');
} finally { rmSync(temp, { recursive: true, force: true }); }
} catch (error) {
  console.error('Installation failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
