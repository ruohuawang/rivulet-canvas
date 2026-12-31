import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';

const dir = mkdtempSync(path.join(tmpdir(), 'rcp-upgrade-'));
const cli = path.resolve('dist/rivulet-canvas/cli.mjs');
const env = { ...process.env, RCP_CLI_DATA_DIR: dir };
delete env.RCP_BRIDGE_TOKEN;
delete env.RCP_BRIDGE_STORE_DIR;
function run(args) {
  const result = spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8', timeout: 30000 });
  if (result.status !== 0) throw new Error('CLI failed: ' + result.stderr);
  return JSON.parse(result.stdout);
}
async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
let old;
let uninstallHome;
try {
  const bridgePort = await freePort();
  let workspacePort; do { workspacePort = await freePort(); } while (workspacePort === bridgePort);
  const args = ['start', '--bridge-port', String(bridgePort), '--workspace-port', String(workspacePort)];
  run(args); run(['stop']);
  const recordFile = path.join(dir, 'service.json');
  const launchId = 'legacy-probe';
  const code = `const http=require('node:http');const [a,b,id]=process.argv.slice(1);let n=0;const ready=()=>{if(++n===2)process.send('ready')};http.createServer((q,r)=>r.end(JSON.stringify({status:'ready',launchId:id}))).listen(+a,'127.0.0.1',ready);http.createServer((q,r)=>r.end(id)).listen(+b,'127.0.0.1',ready);`;
  old = spawn(process.execPath, ['-e', code, String(bridgePort), String(workspacePort), launchId], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  await new Promise((resolve, reject) => { old.once('message', resolve); old.once('error', reject); old.once('exit', c => reject(new Error('Legacy fixture exited ' + c))); });
  const record = { pid: old.pid, workspacePid: old.pid, launchId, version: '0.8.0', bridgePort, workspacePort,
    bridgeUrl: `http://127.0.0.1:${bridgePort}`, workspaceUrl: `http://127.0.0.1:${workspacePort}`, startedAt: new Date().toISOString() };
  writeFileSync(recordFile, JSON.stringify(record));
  const result = run(args);
  const updated = JSON.parse(readFileSync(recordFile, 'utf8'));
  if (result.reused || updated.launchId === launchId) throw new Error('Legacy service was reused');
  const token = readFileSync(path.join(dir, 'bridge-store', 'token'), 'utf8').trim();
  const health = await (await fetch(updated.bridgeUrl + '/v1/health', { headers: { Authorization: 'Bearer ' + token } })).json();
  if (health.toolSchemaVersion !== 'canvas-intent-v4') throw new Error('New schema not advertised');
  run(['stop']);
  console.info('Owned legacy service upgraded to current tool schema');

  // Uninstall argument validation: never fall through to an undefined CLI path.
  uninstallHome = mkdtempSync(path.join(tmpdir(), 'rcp-uninstall-'));
  const uninstallScript = path.resolve('dist/rivulet-canvas/uninstall.mjs');
  const uninstallEnv = { ...process.env, HOME: uninstallHome, USERPROFILE: uninstallHome, DSH_HOME: path.join(uninstallHome, '.dsh') };
  for (const [args, expected] of [
    [['--unexpected', 'extra'], 'Usage:'],
    [[path.join(uninstallHome, 'missing-cli.mjs')], 'Invalid CLI argument'],
  ]) {
    const bad = spawnSync(process.execPath, [uninstallScript, ...args], { env: uninstallEnv, encoding: 'utf8', timeout: 30000 });
    if (bad.status === 0 || !bad.stderr.includes(expected)) throw new Error('Uninstall argument validation failed: ' + bad.stderr);
  }
  console.info('Uninstall argument validation passed');
} finally {
  if (old && old.exitCode === null && !old.killed) { try { old.kill(); } catch { /* already stopped */ } }
  try { run(['stop']); } catch { /* no owned service remains */ }
  if (uninstallHome) rmSync(uninstallHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  if (path.dirname(path.resolve(dir)) === path.resolve(tmpdir()) && path.basename(dir).startsWith('rcp-upgrade-'))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
