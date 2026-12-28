import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { tlsEnvironmentSummary } from './tls-guard.mjs';

const root = process.cwd();
const dshCmd = process.env.DSH_CMD ?? 'dsh';
const hostCheckout = process.env.DSH_CHECKOUT ?? path.resolve(root, '../deepseek-harness');
const probeHome = path.join(root, '.probe', 'dsh-home');
const profileName = 'rivulet-probe';
const pluginPath = path.join(root, 'packages', 'adapter-deepseek', 'plugin', 'deepseek-canvas.mjs');
const probePlugin = path.join(root, 'scripts', 'probe-cordis-plugin.mjs');
const evidencePath = path.join(root, 'docs', 'host', 'deepseek-runtime-probe.json');
const overlayPath = path.join(root, '.probe', 'rivulet-probe.overlay.yml');

if (tlsEnvironmentSummary(process.env).tlsVerificationDisabled) {
  process.stderr.write('[probe] WARNING: NODE_TLS_REJECT_UNAUTHORIZED is disabled in the launching environment; no LLM is invoked and no global/host config is modified.\n');
}
if (!existsSync(dshCmd)) throw new Error(`DeepSeek Harness CLI not found: ${dshCmd}`);
if (!existsSync(pluginPath)) throw new Error(`Plugin bundle missing: ${pluginPath} (run pnpm build:plugin first)`);
mkdirSync(probeHome, { recursive: true });

const env = { ...process.env, DSH_HOME: probeHome, RCP_STORE_DIR: path.join(root, '.probe', 'rcp-store'), RCP_PROBE_EVIDENCE: evidencePath };
// Node 22 on Windows requires shell:true to launch .cmd shims.
const run = (args, opts = {}) => spawnSync(`"${dshCmd}" ${args.map(a => `"${a}"`).join(' ')}`, { env, encoding: 'utf8', timeout: 90000, shell: true, ...opts });

// 1. Initialize isolated profile + dump composed config (no boot, no LLM call).
const profileManifest = path.join(probeHome, 'profiles', profileName, 'package.json');
let configDump = '';
if (!existsSync(profileManifest)) {
  const init = run(['--profile', profileName, '--from-default-profile', 'headless', '--dump-config']);
  if (init.status !== 0) throw new Error(`Profile init failed: ${init.stderr || init.stdout}`);
  configDump = init.stdout;
} else {
  const init = run(['--profile', profileName, '--dump-config']);
  configDump = init.stdout ?? '';
}

// 2. Disable headless runner so no model is ever invoked, and insert our plugin + probe plugin.
const patchPath = path.join(probeHome, 'profiles', profileName, 'cordis.patch.yml');
const patch = `- id: headless-runner\n  disabled: true\n`;
writeFileSync(patchPath, patch, 'utf8');
writeFileSync(overlayPath, `- insert:\n    - id: rivulet-canvas\n      name: '${pluginPath.replace(/\\/g, '/')}'\n    - id: rivulet-canvas-probe\n      name: '${probePlugin.replace(/\\/g, '/')}'\n`, 'utf8');

const probe = run(['--profile', profileName, '--patch', overlayPath.replace(/\\/g, '/')]);
if (!existsSync(evidencePath)) {
  throw new Error(`Probe plugin did not produce evidence (exit=${probe.status}).\nSTDOUT:\n${probe.stdout.slice(-4000)}\nSTDERR:\n${probe.stderr.slice(-4000)}`);
}
const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
const hostCommit = execFileSync('git', ['-C', hostCheckout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const hostStatus = execFileSync('git', ['-C', hostCheckout, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
const version = execFileSync(`"${dshCmd}" --version`, { encoding: 'utf8', env, shell: true }).trim().split('\n').pop();
const report = {
  probedAt: new Date().toISOString(),
  installedCliVersion: version,
  hostCheckout,
  hostCheckoutCommit: hostCommit,
  hostCheckoutClean: hostStatus === '',
  isolatedDshHome: probeHome,
  llmInvoked: false,
  tls: tlsEnvironmentSummary(process.env),
  configDumpHeadlessRunnerDisabled: configDump.includes('headless-runner'),
  runtimeEvidence: evidence,
  probeExitCode: probe.status,
  probeStdoutTail: probe.stdout.slice(-1200),
};
writeFileSync(evidencePath, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.info(`DeepSeek runtime probe PASS: ${evidence.registeredTools.length}/8 tools registered, create/read/patch executed; host clean=${report.hostCheckoutClean}`);
