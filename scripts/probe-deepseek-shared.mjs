import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { tlsEnvironmentSummary } from './tls-guard.mjs';
import { chromium } from '@playwright/test';

const root = process.cwd();
const dshCmd = process.env.DSH_CMD ?? 'dsh';
const hostCheckout = process.env.DSH_CHECKOUT ?? path.resolve(root, '../deepseek-harness');
const pluginPath = path.join(root, 'packages', 'adapter-deepseek', 'plugin', 'deepseek-canvas.mjs');
const probePluginPath = path.join(root, 'scripts', 'probe-cordis-shared.mjs');
const evidencePath = path.join(root, 'docs', 'host', 'deepseek-shared-workspace.json');
const authEvidencePath = path.join(root, 'docs', 'host', 'deepseek-model-auth-status.json');
const vitePort = Number(process.env.RCP_SHARED_PROBE_VITE_PORT ?? 4191);
const viteUrl = `http://127.0.0.1:${vitePort}`;
const chromePath = process.env.PLAYWRIGHT_CHROME_PATH
  ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);

if (tlsEnvironmentSummary(process.env).tlsVerificationDisabled) {
  process.stderr.write('[probe] WARNING: NODE_TLS_REJECT_UNAUTHORIZED is disabled in the launching environment; no LLM is invoked and no global/host config is modified.\n');
}
if (!existsSync(dshCmd)) throw new Error(`DeepSeek Harness CLI not found: ${dshCmd}`);
const token = randomBytes(32).toString('hex');
const redact = text => String(text ?? '').split(token).join('[REDACTED]').replace(/sk-[A-Za-z0-9_-]{6,}/g, 'sk-***REDACTED');

execFileSync(process.execPath, ['scripts/build-bridge.mjs'], { cwd: root, stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/build-deepseek-plugin.mjs'], { cwd: root, stdio: 'inherit' });

const tmp = mkdtempSync(path.join(tmpdir(), 'rcp-dsh-shared-'));
const bridgeStore = path.join(tmp, 'bridge-store');
const offlinePluginStore = path.join(tmp, 'plugin-offline-store'); // passed as RCP_STORE_DIR; must stay JSON-free in shared mode
const coordDir = path.join(tmp, 'coord');
const dshHome = path.join(root, '.probe', 'dsh-shared-home');
mkdirSync(offlinePluginStore, { recursive: true });
mkdirSync(coordDir, { recursive: true });
mkdirSync(dshHome, { recursive: true });

let bridgeProc, viteProc, dshProc, browser;
const spawnText = (command, args, options = {}) => spawn(command, args, { cwd: root, shell: false, stdio: ['ignore', 'pipe', 'pipe'], ...options });

function waitForHttp(url, timeoutMs = 90000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try { const r = await fetch(url); if (r.ok) return resolve(); } catch { /* retry */ }
      if (Date.now() - start > timeoutMs) return reject(new Error(`HTTP server did not become ready: ${url}`));
      setTimeout(tick, 300);
    };
    void tick();
  });
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function pollUntil(fn, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() < deadlineOf(start, timeoutMs)) {
    try { const value = await fn(); if (value) return value; } catch { /* keep polling */ }
    await sleep(200);
  }
  throw new Error(`Timed out polling: ${label}`);
}
function deadlineOf(start, timeoutMs) { return start + timeoutMs; }

const statePath = path.join(coordDir, 'state.json');
const readState = () => existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;

let dshStdout = '';
let dshStderr = '';
let dshExitCode = null;

try {
  // 1. Start authoritative bridge on ephemeral port.
  bridgeProc = spawnText(process.execPath, ['dist/bridge/server.mjs'], {
    env: { ...process.env, RCP_BRIDGE_PORT: '0', RCP_BRIDGE_STORE_DIR: bridgeStore, RCP_BRIDGE_TOKEN: token, RCP_BRIDGE_ORIGINS: `${viteUrl},http://127.0.0.1:4173` },
  });
  let bridgeOut = '';
  const bridgeUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Bridge startup timeout')), 15000);
    bridgeProc.stdout.on('data', chunk => {
      bridgeOut += chunk.toString();
      const m = bridgeOut.match(/ready at (http:\/\/127\.0\.0\.1:\d+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    bridgeProc.on('exit', code => reject(new Error(`Bridge exited ${code}`)));
  });

  // 2. Start standalone web app dev server so a real browser can open the shared document.
  viteProc = spawnText(process.execPath, ['../../node_modules/vite/bin/vite.js', '--port', String(vitePort), '--strictPort', '--host', '127.0.0.1'], {
    cwd: path.join(root, 'apps', 'standalone'),
    env: { ...process.env },
  });
  await waitForHttp(viteUrl, 90000);

  // 3. Prepare isolated DSH profile with headless runner disabled (never invokes an LLM) + our plugin + shared probe.
  const profileName = 'rivulet-shared-probe';
  const profileDir = path.join(dshHome, 'profiles', profileName);
  const baseEnv = {
    ...process.env,
    DSH_HOME: dshHome,
    RCP_BRIDGE_URL: bridgeUrl,
    RCP_BRIDGE_TOKEN: token,
    RCP_STORE_DIR: offlinePluginStore,
    RCP_STANDALONE_URL: `${viteUrl}/`,
    RCP_SHARED_PROBE_DIR: coordDir,
    RCP_PROBE_EVIDENCE: path.join(coordDir, 'probe-evidence.json'),
  };
  const runDshSync = args => spawnSync(`"${dshCmd}" ${args.map(a => `"${a}"`).join(' ')}`, { env: baseEnv, encoding: 'utf8', timeout: 120000, shell: true });
  if (!existsSync(path.join(profileDir, 'package.json'))) {
    const init = runDshSync(['--profile', profileName, '--from-default-profile', 'headless', '--dump-config']);
    if (init.status !== 0) throw new Error(`DSH profile init failed: ${redact(init.stderr || init.stdout).slice(-2000)}`);
  }
  writeFileSync(path.join(profileDir, 'cordis.patch.yml'), '- id: headless-runner\n  disabled: true\n', 'utf8');
  const overlayPath = path.join(dshHome, 'shared-probe.overlay.yml');
  writeFileSync(overlayPath, [
    '- insert:',
    '    - id: rivulet-canvas',
    `      name: '${pluginPath.replace(/\\/g, '/')}'`,
    '    - id: rivulet-canvas-shared-probe',
    `      name: '${probePluginPath.replace(/\\/g, '/')}'`,
    '',
  ].join('\n'), 'utf8');

  const dshArgs = ['--profile', profileName, '--patch', overlayPath];
  const dshDone = new Promise(resolve => {
    dshProc = spawn(`"${dshCmd}" ${dshArgs.map(a => `"${a}"`).join(' ')}`, { env: baseEnv, shell: true, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    dshProc.stdout.on('data', c => { dshStdout += c.toString(); });
    dshProc.stderr.on('data', c => { dshStderr += c.toString(); });
    dshProc.on('exit', code => { dshExitCode = code; resolve(code); });
  });
  const dshTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error('DSH shared probe timed out after 240s')), 240000));

  // 4. Wait for host plugin canvas_create through bridge, then connect real Chrome browser.
  const createdState = await pollUntil(() => { const s = readState(); return s?.phase === 'created' ? s : null; }, 120000, 'plugin canvas_create through bridge');
  const docId = createdState.docId;

  browser = await chromium.launch({ headless: true, ...(chromePath ? { executablePath: chromePath } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(viteUrl);
  await page.getByRole('textbox', { name: 'Bridge URL' }).fill(bridgeUrl);
  await page.getByRole('textbox', { name: 'Bridge token' }).fill(token);
  await page.getByRole('button', { name: 'Connect shared workspace' }).click();
  await page.getByText('Workspace connection: Shared').waitFor({ timeout: 20000 });
  await page.locator(`[data-doc-id="${docId}"]`).getByRole('button', { name: 'Open' }).waitFor({ timeout: 20000 });
  await page.locator(`[data-doc-id="${docId}"]`).getByRole('button', { name: 'Open' }).click();
  await page.locator('[data-rcp-viewport]').waitFor({ timeout: 20000 });

  const authHeaders = { Authorization: `Bearer ${token}` };
  const readBridgeDoc = async id => (await (await fetch(`${bridgeUrl}/v1/documents/${id}`, { headers: authHeaders })).json());

  const initialDoc = await readBridgeDoc(docId);
  writeFileSync(path.join(coordDir, 'browser-ready.json'), JSON.stringify({ docId, revision: initialDoc.revision }), 'utf8');

  // 5. Wait for plugin patch (rev 1), verify browser sees it via SSE without reload.
  await pollUntil(() => { const s = readState(); return s?.phase === 'agent-patched' ? s : null; }, 60000, 'plugin canvas_patch');
  const docAfterPlugin = await readBridgeDoc(docId);
  if (docAfterPlugin.revision !== 1 || !docAfterPlugin.nodes['dsh-node-1']) throw new Error(`Bridge state after plugin patch unexpected: rev ${docAfterPlugin.revision}`);
  await pollUntil(async () => await page.locator('[data-node-id="dsh-node-1"]').count() === 1, 20000, 'browser SSE shows plugin node dsh-node-1');

  // 6. User edits title in browser -> commits to bridge rev 2 -> host plugin reads same title/revision.
  // (Plugin canvas_select earlier synced selection to browser, so clear selection first to show document inspector.)
  await page.locator('[data-rcp-viewport]').click({ position: { x: 8, y: 8 } });
  await page.keyboard.press('Escape');
  await page.getByLabel('Document title').waitFor({ state: 'visible', timeout: 10000 });
  const userTitle = 'Browser user edit in shared DSH';
  await page.getByLabel('Document title').fill(userTitle);
  await page.getByLabel('Document title').press('Enter');
  const userDoc = await pollUntil(async () => {
    const d = await readBridgeDoc(docId);
    return d.title === userTitle ? d : null;
  }, 20000, 'browser user title edit committed to bridge');
  writeFileSync(path.join(coordDir, 'user-edited.json'), JSON.stringify({ title: userTitle, revision: userDoc.revision }), 'utf8');

  // 7. Plugin proposes Ghost deletion -> browser Ghost panel -> Accept -> bridge commit.
  const ghostState = await pollUntil(() => { const s = readState(); return s?.phase === 'ghost-proposed' ? s : null; }, 60000, 'plugin Ghost proposal');
  await page.getByText('Ghost Edits', { exact: true }).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Accept' }).click();
  const acceptedDoc = await pollUntil(async () => {
    const d = await readBridgeDoc(docId);
    return !d.nodes['dsh-node-1'] ? d : null;
  }, 20000, 'browser Ghost acceptance committed on bridge');
  writeFileSync(path.join(coordDir, 'ghost-resolved.json'), JSON.stringify({ accepted: true, revision: acceptedDoc.revision }), 'utf8');

  // 8. Await plugin completion of export/import and host exit.
  const exitCode = await Promise.race([dshDone, dshTimeout]);
  const probeEvidence = JSON.parse(readFileSync(path.join(coordDir, 'probe-evidence.json'), 'utf8'));
  if (exitCode !== 0 || !probeEvidence.ok || probeEvidence.toolCount !== 8) {
    throw new Error(`DSH shared probe failed (exit=${exitCode}): ${JSON.stringify(probeEvidence)}\nSTDERR: ${redact(dshStderr).slice(-2000)}`);
  }

  const offlineJsonFiles = existsSync(offlinePluginStore) ? readdirSync(offlinePluginStore).filter(f => f.endsWith('.json')) : [];
  const bridgeSnapshotExists = existsSync(path.join(bridgeStore, `${docId}.json`));
  const importedBridgeSnapshotExists = existsSync(path.join(bridgeStore, `${probeEvidence.importedId}.json`));
  const cleanLogs = redact(dshStdout + '\n' + dshStderr);

  const report = {
    probedAt: new Date().toISOString(),
    ok: true,
    llmInvoked: false,
    tls: tlsEnvironmentSummary(process.env),
    note: 'Real DeepSeek Harness Cordis host with rivulet-canvas plugin in shared bridge mode; tools invoked via ctx.tools.get(name).execute. LLM was never invoked (headless-runner disabled).',
    installedCliVersion: execFileSync(`"${dshCmd}" --version`, { encoding: 'utf8', env: baseEnv, shell: true }).trim().split('\n').pop(),
    hostCheckout: hostCheckout.replace(/\\/g, '/'),
    hostCheckoutCommit: execFileSync('git', ['-C', hostCheckout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    isolatedDshHome: '.probe/dsh-shared-home',
    offlinePluginStoreJsonFiles: offlineJsonFiles.length,
    offlinePluginStoreClean: offlineJsonFiles.length === 0,
    bridgeSnapshotWritten: bridgeSnapshotExists,
    importedBridgeSnapshotWritten: importedBridgeSnapshotExists,
    tokenLeakedInEvidenceOrLogs: (cleanLogs + JSON.stringify(probeEvidence)).includes(token),
    browserEvidence: {
      browser: 'Chrome (Playwright Chromium)',
      openedDocId: docId,
      sawPluginNodeViaSse: true,
      pluginPatchRevision: docAfterPlugin.revision,
      userTitleEditRevision: userDoc.revision,
      ghostAcceptedRevision: acceptedDoc.revision,
    },
    modelLoopStatus: existsSync(authEvidencePath) ? JSON.parse(readFileSync(authEvidencePath, 'utf8')) : { status: 'BLOCKED' },
    runtimeEvidence: probeEvidence,
    hostStdoutTailRedacted: redact(dshStdout).split('\n').filter(Boolean).slice(-15),
    hostStderrTailRedacted: redact(dshStderr).split('\n').filter(l => l.trim() && !l.includes('crashpad')).slice(-10),
    documentIds: { sharedDocId: docId, importedDocId: probeEvidence.importedId },
  };
  // Remove raw bridge URL port-only? Keep URL (no credentials); verify token never present.
  if (JSON.stringify(report).includes(token)) throw new Error('Token leaked into report');
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.info(`DeepSeek shared workspace probe PASS: 8/8 tools via real host, browser same doc ${docId} revisions 0 -> ${acceptedDoc.revision}, offline plugin JSON files=${offlineJsonFiles.length}, evidence: docs/host/deepseek-shared-workspace.json`);
} finally {
  if (dshProc && dshExitCode === null) dshProc.kill('SIGKILL');
  if (browser) await browser.close().catch(() => undefined);
  for (const proc of [viteProc, bridgeProc]) {
    if (proc && proc.exitCode === null) proc.kill('SIGKILL');
  }
  if (!process.env.RCP_KEEP_SHARED_PROBE_TMP) {
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}
