import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { hostInvocation, resolveHostCommand } from './windows/host-command.mjs';

const root = process.cwd();
const { version: releaseVersion } = JSON.parse(readFileSync(path.join(root, 'release.json'), 'utf8'));
const startedAt = new Date().toISOString();
const timeoutMs = Number(process.env.RCP_DSH_PROBE_TIMEOUT_MS ?? 240_000);
const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 240_000;
const deadline = Date.now() + effectiveTimeoutMs;
const logDir = path.resolve(process.env.RCP_DSH_PROBE_LOG_DIR ?? path.join(root, '.probe', `dsh-${releaseVersion}`));
const eventsPath = path.resolve(process.env.RCP_DSH_PROBE_EVENTS_PATH ?? path.join(logDir, 'probe-events.jsonl'));
const browserEvidencePath = path.join(logDir, 'browser-evidence.json');
const resultPath = path.join(logDir, 'probe-result.json');
mkdirSync(logDir, { recursive: true });

const dir = mkdtempSync(path.join(os.tmpdir(), 'rcp-dsh-1.0.9-'));
const env = {
  ...process.env,
  DSH_HOME: path.join(dir, 'home'),
  RCP_STORE_DIR: path.join(dir, 'docs'),
  RCP_DSH_PROBE_DIR: dir,
  RCP_DSH_PROBE_LOG_DIR: logDir,
  RCP_DSH_PROBE_EVENTS_PATH: eventsPath,
  RCP_TEST_MODEL_KEY: 'local-test-only',
  RCP_ENABLE_HOST_PROBE: '1',
};
delete env.RCP_BRIDGE_URL;
delete env.RCP_BRIDGE_TOKEN;
mkdirSync(env.DSH_HOME, { recursive: true });
mkdirSync(env.RCP_STORE_DIR, { recursive: true });
// On POSIX, DSH's first-use default workspace resolves Documents via
// `xdg-user-dir DOCUMENTS`. Point it at the isolated temp home so a fresh
// CI profile has an active workspace instead of an inert "Choose workspace" composer.
if (process.platform !== 'win32') {
  const documents = path.join(dir, 'documents');
  const configHome = path.join(env.DSH_HOME, '.config');
  mkdirSync(documents, { recursive: true });
  mkdirSync(configHome, { recursive: true });
  writeFileSync(path.join(configHome, 'user-dirs.dirs'),
    `XDG_DOCUMENTS_DIR="${documents.replace(/"/g, '\\"')}"\n`);
  env.XDG_CONFIG_HOME = configHome;
  env.XDG_DOCUMENTS_DIR = documents;
}

const REDACTED = '[REDACTED]';
function redact(text) {
  return String(text)
    .replace(/([?&#](?:token|sig|signature|auth|api[_-]?key|access[_-]?key|key|t)=)[^&\s"'<>)]+/gi, `$1${REDACTED}`)
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, `$1${REDACTED}`)
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, REDACTED);
}
function safeReadJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}
function readProbeEvents() {
  if (!existsSync(eventsPath)) return null;
  const events = readFileSync(eventsPath, 'utf8').split(/\r?\n/).filter(Boolean)
    .map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
  if (!events.length) return null;
  return {
    eventsCount: events.length,
    toolCallEvents: events.filter(e => Number(e.count) > 0 || (Array.isArray(e.roles) && e.roles.includes('tool'))).length,
    maxToolCalls: Math.max(0, ...events.map(e => Number(e.count) || 0)),
    toolAvailable: events.some(e => e.available === true),
    lastToolOutcomes: events.at(-1)?.toolErrors ?? [],
  };
}

const children = [];
const tails = {};
const rawTails = {}; // in-memory only; never written to disk or console
function spawnChild(name, executable, args, extra = {}) {
  const invocation = hostInvocation(executable, args);
  const opts = {
    cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
    ...(process.platform !== 'win32' ? { detached: true } : {}),
    ...invocation.options, ...extra,
  };
  const child = spawn(invocation.file, invocation.args, opts);
  children.push({ name, child });
  tails[name] = { stdout: '', stderr: '' };
  rawTails[name] = { stdout: '', stderr: '' };
  for (const stream of ['stdout', 'stderr']) {
    writeFileSync(path.join(logDir, `${name}.${stream}.log`), '');
    child[stream].on('data', chunk => {
      const raw = chunk.toString('utf8');
      const safe = redact(raw);
      try { appendFileSync(path.join(logDir, `${name}.${stream}.log`), safe); } catch { /* best effort */ }
      tails[name][stream] = (tails[name][stream] + safe).slice(-8000);
      rawTails[name][stream] = (rawTails[name][stream] + raw).slice(-8000);
    });
  }
  return child;
}
function failureSnippet() {
  return Object.entries(tails).map(([name, t]) => {
    const text = (t.stderr || t.stdout).trim().slice(-1200);
    return text ? `[${name}] ${text}` : '';
  }).filter(Boolean).join('\n').slice(-2400);
}
async function run(name, executable, args) {
  const child = spawnChild(name, executable, args);
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${name} failed (${signal ? 'signal ' + signal : 'exit ' + code}): ${(tails[name]?.stderr || tails[name]?.stdout || '').trim().slice(-1200)}`));
    });
  });
}
async function waitFor(test, label, ms = 60_000, watchedChild) {
  const end = Math.min(Date.now() + ms, deadline);
  while (Date.now() < end) {
    const value = await test();
    if (value) return value;
    if (watchedChild && (watchedChild.exitCode !== null || watchedChild.signalCode !== null)) {
      throw new Error(`${label} aborted: process exited (${watchedChild.signalCode ?? watchedChild.exitCode}); ${failureSnippet()}`);
    }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${label}; ${failureSnippet()}`);
}
function portIsListening(port) {
  return new Promise(resolve => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(500);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => { socket.destroy(); resolve(false); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
  });
}
function waitForExit(child, ms) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), ms);
    const done = () => { clearTimeout(timer); resolve(true); };
    child.once('exit', done);
    child.once('close', done);
  });
}
function posixDescendants(pid) {
  try {
    const output = spawnSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8', timeout: 5000 }).stdout ?? '';
    const byParent = new Map();
    for (const line of output.split(/\r?\n/)) {
      const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
      if (match) {
        const childPid = Number(match[1]);
        const parentPid = Number(match[2]);
        const list = byParent.get(parentPid) ?? [];
        list.push(childPid);
        byParent.set(parentPid, list);
      }
    }
    const found = new Set();
    const queue = [pid];
    while (queue.length) {
      for (const descendant of byParent.get(queue.shift()) ?? []) {
        if (!found.has(descendant)) { found.add(descendant); queue.push(descendant); }
      }
    }
    return [...found];
  } catch { return []; }
}
function signalTree(pid, signal) {
  if (process.platform === 'win32') return;
  try { process.kill(-pid, signal); } catch { /* group may already be gone */ }
  for (const descendant of posixDescendants(pid)) {
    try { process.kill(descendant, signal); } catch { /* already exited */ }
  }
}
async function killAllChildren() {
  for (const { child } of [...children].reverse()) {
    if (!child.pid) continue;
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else signalTree(child.pid, 'SIGTERM');
  }
  await Promise.all(children.map(({ child }) => waitForExit(child, process.platform === 'win32' ? 3000 : 1500)));
  if (process.platform !== 'win32') {
    for (const { child } of [...children].reverse()) {
      if (child.pid) signalTree(child.pid, 'SIGKILL');
    }
    await Promise.all(children.map(({ child }) => waitForExit(child, 2000)));
  }
}
function cleanupTempDir() {
  const resolved = path.resolve(dir);
  if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('rcp-dsh-1.0.9-')) return;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      rmSync(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
      return;
    } catch { /* Windows locked-file races: retry, never throw during cleanup */ }
  }
}

class ProbeNotRunError extends Error {}
let dsh;
try { dsh = resolveHostCommand('dsh'); } catch {
  dsh = process.env.DSH_CMD ?? 'dsh';
}
const versionInvocation = hostInvocation(dsh, ['--version']);
const versionProbe = spawnSync(versionInvocation.file, versionInvocation.args,
  { ...versionInvocation.options, encoding: 'utf8', timeout: 15_000 });

let status = 'PASS';
let reason = '';
let timer;
async function execute() {
  if (versionProbe.error || versionProbe.status !== 0) {
    throw new ProbeNotRunError('DSH CLI unavailable: ' + redact(String(versionProbe.error?.message ?? versionProbe.stderr ?? 'dsh --version failed').trim().slice(0, 400)));
  }
  const dshVersion = redact((versionProbe.stdout ?? '').trim().split(/\r?\n/)[0] || 'unknown');

  const fixture = spawnChild('fixture', process.execPath, ['scripts/probe-dsh-107-model.mjs']);
  const portFile = path.join(dir, 'model-port');
  const port = await waitFor(() => {
    if (fixture.exitCode !== null || fixture.signalCode !== null) return null;
    try {
      const value = readFileSync(portFile, 'utf8').trim();
      return /^\d+$/.test(value) ? Number(value) : null;
    } catch { return null; }
  }, 'model fixture port file', 30_000, fixture);
  await waitFor(() => portIsListening(port), 'model fixture listener', 15_000, fixture);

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
  await run('dsh-dump-config', dsh, ['--profile', 'rcp-probe', '--from-default-profile', 'web', '--dump-config']);
  await run('dsh-plugin-add', dsh, ['plugin', '--profile', 'rcp-probe', 'add', path.join(root, 'packages/adapter-deepseek/plugin')]);
  const host = spawnChild('dsh-web', dsh, ['--profile', 'rcp-probe', '--patch', patch, '--no-open', '--port', '0']);
  const url = await waitFor(() => {
    if (host.exitCode !== null || host.signalCode !== null) return null;
    return rawTails['dsh-web'].stdout.match(/dsh web:\s*(http:\/\/[^\s"'<>]+)/)?.[1] ?? null;
  }, 'DSH Web URL', 90_000, host);
  if (host.exitCode !== null || host.signalCode !== null) {
    throw new Error('DSH Web exited before browser probe started');
  }
  env.RCP_DSH_PROBE_URL = url;
  await run('browser', process.execPath, ['scripts/probe-dsh-107-browser.mjs']);
  if (host.exitCode !== null || host.signalCode !== null) {
    throw new Error('DSH Web exited during browser probe');
  }

  const browserEvidence = safeReadJson(browserEvidencePath);
  if (!browserEvidence || browserEvidence.status !== 'PASS' || browserEvidence.result !== 'turn-tail') {
    throw new Error('Browser probe did not report a passing turn-tail result');
  }
  const probeEvents = readProbeEvents();
  if (!probeEvents || probeEvents.eventsCount === 0 || probeEvents.maxToolCalls < 2 || !probeEvents.toolAvailable) {
    throw new Error('probe-events.jsonl missing or does not record two canvas_create_intent tool calls');
  }
  reason = `DSH ${dshVersion} turn-tail probe passed: DOM order, control write, copy/paste and history reload verified.`;
}

try {
  await Promise.race([
    execute(),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Global probe timeout after ${effectiveTimeoutMs}ms`)), effectiveTimeoutMs);
    }),
  ]);
} catch (e) {
  status = e instanceof ProbeNotRunError ? 'NOT RUN' : 'FAIL';
  reason = redact(String(e?.message ?? e));
  console.error(`DSH_HOST_PROBE: ${status}: ${reason}`);
  console.error(`Full logs: ${logDir}`);
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  await killAllChildren();
  cleanupTempDir();
  const payload = {
    status,
    reason,
    version: releaseVersion,
    result: 'turn-tail',
    startedAt,
    finishedAt: new Date().toISOString(),
    timeoutMs: effectiveTimeoutMs,
    logDir,
    logs: Object.fromEntries(Object.entries(tails).map(([name, t]) => [name, {
      stdout: path.join(logDir, `${name}.stdout.log`),
      stderr: path.join(logDir, `${name}.stderr.log`),
      stdoutTail: t.stdout.slice(-1200),
      stderrTail: t.stderr.slice(-1200),
    }])),
    probeEvents: readProbeEvents(),
    domOrder: safeReadJson(browserEvidencePath)?.domOrder ?? null,
    domOrderAfterReload: safeReadJson(browserEvidencePath)?.domOrderAfterReload ?? null,
    browserErrors: (() => {
      const evidence = safeReadJson(browserEvidencePath);
      return evidence ? { consoleErrors: evidence.consoleErrors ?? [], pageErrors: evidence.pageErrors ?? [] } : null;
    })(),
  };
  writeFileSync(resultPath, JSON.stringify(payload, null, 2) + '\n');
  console.log(`DSH_HOST_PROBE: ${status}: ${reason}`);
  console.log(`Evidence: ${resultPath}`);
}
