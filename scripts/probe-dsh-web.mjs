import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const dir = mkdtempSync(path.join(os.tmpdir(), 'rcp-dsh-v081-'));
const resolvedDsh = process.platform === 'win32' ? spawnSync('where.exe', ['dsh'], { encoding: 'utf8' }).stdout?.split(/\r?\n/).find(p => /\.cmd$/i.test(p)) : undefined;
const dsh = process.env.DSH_CMD ?? resolvedDsh ?? 'dsh';
const children = [];
const env = { ...process.env, DSH_HOME: path.join(dir, 'home'), RCP_STORE_DIR: path.join(dir, 'docs'),
  RCP_DSH_PROBE_DIR: dir, RCP_TEST_MODEL_KEY: 'local-test-only', RCP_ENABLE_HOST_PROBE: '1' };
delete env.RCP_BRIDGE_URL;
delete env.RCP_BRIDGE_TOKEN;
function command(executable, args, extra = {}) {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable)) {
    const values = [executable, ...args];
    if (values.some(v => /[\r\n"%!&|^<>]/.test(v))) throw new Error('Unsupported command path');
    return spawn('cmd.exe', ['/d', '/s', '/c', '"' + values.map(v => '"' + v + '"').join(' ') + '"'], { cwd: root, env, windowsVerbatimArguments: true, ...extra });
  }
  return spawn(executable, args, { cwd: root, env, ...extra });
}
function track(child) { children.push(child); return child; }
async function run(executable, args) {
  const child = track(command(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] }));
  let error = ''; child.stderr.on('data', chunk => { error += chunk; });
  child.stdout.on('data', chunk => { error += chunk; });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('Command failed (' + code + '): ' + error.slice(-4000))));
  });
}
async function waitFor(test, label, ms = 90000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const value = test(); if (value) return value; await new Promise(r => setTimeout(r, 200)); }
  throw new Error('Timed out waiting for ' + label);
}
try {
  const fixture = track(command(process.execPath, ['scripts/probe-dsh-model-fixture.mjs'], { stdio: 'ignore' }));
  const portFile = path.join(dir, 'model-port');
  await waitFor(() => existsSync(portFile), 'fixture');
  const port = readFileSync(portFile, 'utf8').trim();
  const patch = path.join(dir, 'model.patch.yml');
  writeFileSync(patch, `- id: agent-default-model
  config:
    provider: openai
    model: gpt-4o-mini
- id: llm-pi-ai
  config:
    providers:
      openai:
        baseURL: http://127.0.0.1:${port}/v1
        api: openai-completions
        apiKeyEnv: RCP_TEST_MODEL_KEY
- id: session-title-llm
  disabled: true
`);
  await run(dsh, ['--profile', 'rcp-probe', '--from-default-profile', 'web', '--dump-config']);
  await run(dsh, ['plugin', '--profile', 'rcp-probe', 'add', path.join(root, 'packages/adapter-deepseek/plugin')]);
  const host = track(command(dsh, ['--profile', 'rcp-probe', '--patch', patch, '--no-open', '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] }));
  let output = '';
  host.stdout.on('data', chunk => { output += chunk; });
  host.stderr.on('data', () => {});
  const url = await waitFor(() => output.match(/dsh web: (http:\/\/[^\s]+)/)?.[1], 'DSH Web');
  env.RCP_DSH_PROBE_URL = url;
  await run(process.execPath, ['scripts/probe-dsh-web-browser.mjs']);
  const evidence = JSON.parse(readFileSync(path.join(dir, 'browser-evidence.json'), 'utf8'));
  mkdirSync(path.join(root, 'docs/v0.9/host'), { recursive: true });
  writeFileSync(path.join(root, 'docs/v0.9/host/dsh-web-probe.json'), JSON.stringify({ ...evidence,
    hostBaseline: 'e018ed8b99eca2bef24dcd5299146e4e9ab002c4', checkedAt: new Date().toISOString() }, null, 2) + '\n');
  void fixture;
} finally {
  for (const child of children.reverse()) {
    if (!child.pid || child.exitCode !== null) continue;
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  }
  // Only remove the directory created by this invocation.
  if (path.dirname(path.resolve(dir)) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('rcp-dsh-v081-')) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}
