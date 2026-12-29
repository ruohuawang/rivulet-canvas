/**
 * Lightweight end-to-end smoke for the built distribution:
 * start -> create (architecture template) -> read -> patch preview -> browser Ghost accept
 * -> export/import -> MCP stdio tools/list + tools/call -> stop.
 * Uses isolated ports and data dir; never prints the bridge token.
 */
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.cwd();
const { version: releaseVersion } = JSON.parse(readFileSync(path.join(root, 'release.json'), 'utf8'));
const dist = path.join(root, 'dist', 'rivulet-canvas');
const cli = path.join(dist, 'cli.mjs');
const mcp = path.join(dist, 'mcp.mjs');
const template = path.join(dist, 'skills', 'rivulet-canvas', 'assets', 'architecture.json');
const dataDir = process.env.RCP_CLI_DATA_DIR ?? mkdtempSync(path.join(tmpdir(), 'rcp-smoke-'));
const bridgePort = Number(process.env.RCP_SMOKE_BRIDGE_PORT ?? 14317);
const workspacePort = Number(process.env.RCP_SMOKE_WORKSPACE_PORT ?? 14328);
const env = { ...process.env, RCP_CLI_DATA_DIR: dataDir, RCP_BRIDGE_URL: `http://127.0.0.1:${bridgePort}` };

function cliCall(args, input) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: tmpdir(), env, input, encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) throw new Error(`CLI ${args.join(' ')} failed (${r.status}): ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}
function parse(text) {
  try { return JSON.parse(text); } catch { return text; }
}

let stopped = false;
const summary = { steps: [] };
try {
  if (!existsSync(cli) || !existsSync(mcp) || !existsSync(template)) throw new Error('Distribution missing; run `pnpm build:distribution` first.');
  const start = parse(cliCall(['start', '--bridge-port', String(bridgePort), '--workspace-port', String(workspacePort)]));
  summary.steps.push('start');
  const doctor = parse(cliCall(['doctor', '--json']));
  if (doctor.version !== releaseVersion || !doctor.capabilities?.intentCompiler || !doctor.bridge?.reachable) throw new Error('doctor report invalid');
  const tokenValue = readFileSync(path.join(dataDir, 'bridge-store', 'token'), 'utf8').trim();
  if (JSON.stringify(doctor).includes(tokenValue)) throw new Error('doctor leaked the bridge token');
  summary.steps.push('doctor');

  // V0.7 intent DSL: local compile, then one-call create through the bridge.
  const intentYaml = [
    'version: 1', 'title: Smoke intent', 'layout: {direction: LR}', 'groups:',
    '  - {id: g, label: 分组}', 'nodes:',
    '  - {id: a, label: 开始, group: g}',
    '  - {id: b, label: 结束, description: 自动测量、布局与避障路由}',
    'edges:', '  - {from: a, to: b, label: 下一步}', '',
  ].join('\n');
  const compiledOut = path.join(dataDir, 'smoke-intent.rcp.json');
  const compiled = parse(cliCall(['compile-intent', '--file', '-', '--out', compiledOut], intentYaml));
  if (!compiled.ok || !existsSync(compiledOut) || compiled.stats?.nodeCount !== 3) throw new Error('compile-intent failed');
  const intentCreated = parse(cliCall(['create-intent', '--stdin'], intentYaml));
  if (!intentCreated.id || !intentCreated.workspaceUrl || !intentCreated.stats) throw new Error('create-intent failed');
  const intentRead = parse(cliCall(['read', '--id', intentCreated.id]));
  if (!intentRead.nodes?.a?.transform || !intentRead.nodes?.b?.transform || !intentRead.edges || intentRead.nodes.a.transform.width < 144) throw new Error('create-intent document invalid');
  summary.steps.push('compile-intent', 'create-intent');

  // Skill wrapper: distribution-relative discovery and standalone install via RCP_CLI_PATH.
  const skillWrapper = path.join(dist, 'skills', 'rivulet-canvas', 'scripts', 'canvas.mjs');
  const wrapperDoctor = spawnSync(process.execPath, [skillWrapper, 'doctor', '--json'], { cwd: tmpdir(), env, encoding: 'utf8', timeout: 60000 });
  if (wrapperDoctor.status !== 0 || parse(wrapperDoctor.stdout.trim()).version !== releaseVersion) throw new Error(`Skill wrapper (distribution) doctor failed: ${wrapperDoctor.stderr || wrapperDoctor.stdout}`);
  const wrapperCreated = spawnSync(process.execPath, [skillWrapper, 'create-intent', '--stdin'], { cwd: tmpdir(), env, input: intentYaml, encoding: 'utf8', timeout: 60000 });
  const wrapperDoc = parse(wrapperCreated.stdout.trim());
  if (wrapperCreated.status !== 0 || !wrapperDoc.id || !wrapperDoc.workspaceUrl) throw new Error(`Skill wrapper create-intent failed: ${wrapperCreated.stderr || wrapperCreated.stdout}`);
  const standaloneSkill = path.join(dataDir, 'standalone-skill', 'scripts');
  mkdirSync(standaloneSkill, { recursive: true });
  copyFileSync(path.join(root, 'skills', 'rivulet-canvas', 'scripts', 'canvas.mjs'), path.join(standaloneSkill, 'canvas.mjs'));
  const standaloneDoctor = spawnSync(process.execPath, [path.join(standaloneSkill, 'canvas.mjs'), 'doctor', '--json'], {
    cwd: tmpdir(), env: { ...env, RCP_CLI_PATH: cli }, encoding: 'utf8', timeout: 60000,
  });
  if (standaloneDoctor.status !== 0 || parse(standaloneDoctor.stdout.trim()).version !== releaseVersion) throw new Error(`Skill wrapper (standalone RCP_CLI_PATH) doctor failed: ${standaloneDoctor.stderr || standaloneDoctor.stdout}`);
  summary.steps.push('skill-wrapper');

  const created = parse(cliCall(['create', '--file', template]));
  const docId = created.id;
  summary.steps.push('create');
  const before = parse(cliCall(['read', '--id', docId]));
  if (!before.nodes || Object.keys(before.nodes).length < 20) throw new Error('Architecture template did not create expected nodes');
  summary.steps.push('read');
  const preview = parse(cliCall(['patch', '--id', docId, '--file', '-'], JSON.stringify({
    baseRevision: before.revision,
    operations: [{ op: 'add', path: '/sources/smoke-source', value: { id: 'smoke-source', title: 'Smoke source', retrievedAt: '2026-01-01T00:00:00Z', notes: '' } }],
    reason: 'Distribution smoke Ghost Edit',
  })));
  if (preview.data?.status !== 'pending') throw new Error('Expected a pending Ghost Edit preview');
  summary.steps.push('patch-preview');

  // Independent CLI process created the Ghost; the browser now accepts it.
  const { chromium } = await import('@playwright/test');
  const chromePath = process.env.PLAYWRIGHT_CHROME_PATH ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, ...(chromePath ? { executablePath: chromePath } : {}) });
  try {
    const page = await browser.newPage();
    const consoleErrors = [];
    page.on('pageerror', error => consoleErrors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    await page.goto(`${start.workspaceUrl}/?doc=${encodeURIComponent(docId)}`);
    await page.getByText('Shared', { exact: true }).waitFor({ timeout: 15000 });
    await page.locator('[data-rcp-viewport]').waitFor();
    try {
      await page.getByRole('button', { name: 'Accept' }).click({ timeout: 15000 });
    } catch (error) {
      const diagnostics = await page.evaluate(() => ({
        bridge: window.__rcpBridgeDiagnostics?.() ?? [],
        badges: [...document.querySelectorAll('.rc-badge')].map(el => el.textContent),
        panel: document.querySelector('[data-rcp-panel]')?.getAttribute('data-rcp-panel') ?? null,
      }));
      console.error('[smoke-distribution] browser ghost diagnostics:', JSON.stringify({ diagnostics, consoleErrors }));
      throw error;
    }
    await page.waitForFunction(expected => {
      const badge = document.querySelector('.rc-badge');
      return badge?.textContent === `r${expected}`;
    }, before.revision + 1);
  } finally { await browser.close(); }
  summary.steps.push('browser-accept');

  const after = parse(cliCall(['read', '--id', docId]));
  if (after.revision !== before.revision + 1 || !after.sources['smoke-source']) throw new Error('Browser Ghost acceptance did not persist to the authoritative document');
  const mdOut = path.join(tmpdir(), `rcp-smoke-${docId}.md`);
  const exported = parse(cliCall(['export', '--id', docId, '--format', 'markdown', '--out', mdOut]));
  const imported = parse(cliCall(['import', '--file', mdOut]));
  if (!imported.ok || imported.data?.id === docId) throw new Error('Import did not create a distinct document');
  summary.steps.push('export-import');

  // MCP stdio protocol smoke against the same Bridge document.
  const mcpProc = spawn(process.execPath, [mcp], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let mcpOut = '';
  let mcpErr = '';
  mcpProc.stdout.on('data', c => { mcpOut += c.toString(); });
  mcpProc.stderr.on('data', c => { mcpErr += c.toString(); });
  for (const msg of [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'canvas_read', arguments: { id: docId, scope: 'summary' } } },
  ]) mcpProc.stdin.write(JSON.stringify(msg) + '\n');
  await new Promise(resolve => setTimeout(resolve, 1800));
  mcpProc.kill();
  const messages = mcpOut.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const list = messages.find(m => m.id === 2);
  const call = messages.find(m => m.id === 3);
  if (list?.result?.tools?.length !== 9 || call?.result?.structuredContent?.ok !== true) throw new Error(`MCP smoke failed: ${mcpErr}`);
  summary.steps.push('mcp-stdio');

  const stop = parse(cliCall(['stop']));
  stopped = true;
  summary.steps.push('stop');
  summary.status = 'PASS';
  summary.documentId = docId;
  summary.importedId = imported.data.id;
  summary.revisions = [before.revision, after.revision];
  summary.mcpTools = list.result.tools.length;
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
} catch (error) {
  summary.status = 'FAIL';
  summary.error = error.message;
  process.stderr.write(`[smoke-distribution] ${summary.error}\n`);
  if (!stopped) { try { cliCall(['stop']); } catch { /* best effort */ } }
  process.exitCode = 1;
} finally {
  if (!process.env.RCP_CLI_DATA_DIR) rmSync(dataDir, { recursive: true, force: true });
}
