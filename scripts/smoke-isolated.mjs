import { mkdtemp, cp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const dir = await mkdtemp(path.join(tmpdir(), 'rcp-smoke-'));
const freePort = () => new Promise((resolve, reject) => {
  const s = createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => {
    const port = s.address().port;
    s.close(() => resolve(port));
  });
});
const env = { ...process.env, NODE_PATH: '', RCP_CLI_DATA_DIR: path.join(dir, 'data') };
delete env.RCP_BRIDGE_TOKEN;
// Isolated HOME/USERPROFILE so install.mjs writes outside the user's real home.
const userHome = path.join(dir, 'user-home');
const dshHome = path.join(dir, 'dsh-home');
const usedPorts = new Set();
async function distinctPort() {
  let port; do { port = await freePort(); } while (usedPorts.has(port));
  usedPorts.add(port);
  return port;
}
const bridge = await distinctPort();
const workspace = await distinctPort();
const installBridge = await distinctPort();
const installWorkspace = await distinctPort();
const installEnv = {
  ...env,
  HOME: userHome,
  USERPROFILE: userHome,
  DSH_HOME: dshHome,
  RCP_CLI_DATA_DIR: path.join(dir, 'install-data'),
  RCP_BRIDGE_PORT: String(installBridge),
  RCP_WORKSPACE_PORT: String(installWorkspace),
  RCP_DSH_PROFILE: 'web',
};
const run = (args, extraEnv = {}) => exec(process.execPath, args, { env: { ...env, ...extraEnv }, cwd: dir, timeout: 90000 });
const app = path.join(dir, 'app');
let started = false;
let installed = false;
try {
  await cp(path.resolve('dist/rivulet-canvas'), app, { recursive: true });
  await run(['--input-type=module', '-e', "await import('./app/plugin/deepseek-canvas.mjs')"]);
  await run(['app/cli.mjs', 'start', '--bridge-port', String(bridge), '--workspace-port', String(workspace)]);
  started = true;
  const origin = `http://127.0.0.1:${workspace}`;
  const page = await fetch(origin);
  const cookie = page.headers.get('set-cookie')?.split(';')[0];
  if (!page.ok || !cookie) throw new Error('Workspace session missing');
  const health = await fetch(origin + '/v1/health', { headers: { Cookie: cookie } });
  if (!health.ok) throw new Error('Proxy health failed: ' + health.status);
  const forbidden = await fetch(origin + '/v1/health');
  if (forbidden.status !== 403) throw new Error('Unauthenticated proxy was not rejected');
  console.log('Isolated plugin import, startup, session and proxy checks passed');

  const readProfile = async () => JSON.parse(await readFile(path.join(dshHome, 'profiles', 'web', 'package.json'), 'utf8'));
  const readRecord = async () => JSON.parse(await readFile(path.join(userHome, '.rivulet-canvas', 'installed.json'), 'utf8'));
  const install = () => run([path.join(app, 'install.mjs'), app], installEnv);
  const uninstall = () => run([path.join(app, 'uninstall.mjs')], installEnv);
  const rollback = (...args) => run([path.join(app, 'rollback.mjs'), ...args], installEnv);
  const singleBundle = async (label) => {
    const profile = await readProfile();
    const bundles = (profile.dsh?.profile?.bundles ?? []).filter(name => name === 'rivulet-canvas-dsh-plugin');
    if (bundles.length !== 1) throw new Error(`${label}: expected exactly one rivulet-canvas-dsh-plugin bundle, got ${bundles.length}`);
    return profile;
  };

  // Idempotent repeat install: no double registration, no profile config clobber.
  await install();
  installed = true;
  const firstProfile = await singleBundle('first install');
  const firstSpec = firstProfile.dependencies['rivulet-canvas-dsh-plugin'];
  const firstRecord = await readRecord();
  await install();
  const secondProfile = await singleBundle('repeat install');
  if (secondProfile.dependencies['rivulet-canvas-dsh-plugin'] !== firstSpec) throw new Error('Repeat install changed the profile dependency spec');
  const secondRecord = await readRecord();
  if (secondRecord.tarball !== firstRecord.tarball || secondRecord.history.length !== 0) throw new Error('Repeat install created an unexpected restore point');
  console.log('Isolated repeat-install idempotency passed (one profile bundle)');

  // Uninstall with no CLI argument (safe default), then reinstall.
  await uninstall();
  installed = false;
  const removedProfile = await readProfile();
  if ((removedProfile.dsh?.profile?.bundles ?? []).includes('rivulet-canvas-dsh-plugin')) throw new Error('Uninstall left the plugin registered');
  await install();
  installed = true;
  await singleBundle('reinstall');
  const baselineRecord = await readRecord();

  // Simulate a new build with a different digest, then roll back to the retained tarball.
  const pluginManifest = path.join(app, 'plugin', 'package.json');
  const modified = JSON.parse(await readFile(pluginManifest, 'utf8'));
  modified.description = (modified.description ?? '') + ' (rebuild)';
  await writeFile(pluginManifest, JSON.stringify(modified, null, 2) + '\n');
  await install();
  await singleBundle('upgrade');
  const upgradedRecord = await readRecord();
  if (upgradedRecord.tarball === baselineRecord.tarball) throw new Error('Expected a distinct digest tarball for the rebuild');
  await rollback();
  const restoredRecord = await readRecord();
  if (restoredRecord.tarball !== baselineRecord.tarball) throw new Error('Rollback did not restore the previous package');
  await singleBundle('rollback');
  await uninstall();
  installed = false;
  console.log('Isolated uninstall and rollback passed (one profile bundle)');
} finally {
  if (installed) await run([path.join(app, 'uninstall.mjs')], installEnv).catch(() => {});
  if (started) await run(['app/cli.mjs', 'stop']).catch(e => console.error('Stop failed:', e.message));
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
