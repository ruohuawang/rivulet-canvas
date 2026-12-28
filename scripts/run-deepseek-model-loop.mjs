/**
 * Authorized DeepSeek model closed-loop + fixed 50-task suite runner.
 *
 * Usage:
 *   node scripts/run-deepseek-model-loop.mjs --check        # auth preflight only (default without --run)
 *   DEEPSEEK_API_KEY=... node scripts/run-deepseek-model-loop.mjs --run
 *
 * Exit codes: 0 = PASS (or --check with valid model auth), 2 = BLOCKED (no valid model credential), 1 = ran but FAILED threshold.
 * Never writes API keys or bridge tokens to evidence files.
 */
import { spawnSync, spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { assertSafeTls } from './tls-guard.mjs';

const root = process.cwd();
const args = new Set(process.argv.slice(2));
const wantRun = args.has('--run');
const outPath = process.env.RCP_MODEL_LOOP_OUT ?? path.join(root, 'docs', 'host', wantRun ? 'deepseek-model-loop.json' : 'deepseek-model-auth-preflight.json');
const dshCmd = process.env.DSH_CMD ?? 'dsh';
const dshHome = process.env.RCP_MODEL_DSH_HOME ?? path.join(root, '.probe', 'dsh-model-home');
mkdirSync(dshHome, { recursive: true });
mkdirSync(path.dirname(outPath), { recursive: true });

const redactSecrets = s => String(s ?? '')
  .replace(/sk-[A-Za-z0-9_-]{4,}/g, m => `sk-***${m.slice(-4)}`)
  .replace(/([A-Za-z0-9_-]{32,})/g, m => m.startsWith('sk-') ? m : (m.length >= 48 ? '[redacted-long-token]' : m));

// C15: refuse to launch any DSH / model subprocess when TLS verification is disabled.
try {
  assertSafeTls(process.env);
} catch (error) {
  const report = {
    checkedAt: new Date().toISOString(),
    status: 'BLOCKED',
    code: 'UNSAFE_TLS',
    reason: redactSecrets(error.message),
    llmInvoked: false,
    remediation: [
      'Unset NODE_TLS_REJECT_UNAUTHORIZED in the launching environment (source: external environment or DeepSeek Harness host, not this repository).',
      'For proxy certificates, export NODE_EXTRA_CA_CERTS=/path/to/trusted-ca.pem and keep TLS verification enabled.',
      'Re-run preflight: node scripts/run-deepseek-model-loop.mjs --check (must exit 0) before --run.',
    ],
  };
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.error(`Model run BLOCKED: ${report.reason} Evidence written to ${path.relative(root, outPath)}`);
  process.exit(2);
}

function runDshOnce(profile, extraArgs, env, timeoutMs = 120000) {
  const quoted = [dshCmd, '--profile', profile, ...extraArgs].map(a => `"${a}"`).join(' ');
  return spawnSync(quoted, { shell: true, encoding: 'utf8', timeout: timeoutMs, env });
}

const preflightEnv = { ...process.env, DSH_HOME: process.env.DSH_HOME ?? dshHome };
delete preflightEnv.RCP_BRIDGE_URL;
const preflight = runDshOnce('headless', ['--json', 'Reply with the single word: ok'], preflightEnv, 90000);
const authOk = preflight.status === 0 && preflight.stdout.trim().length > 0 && !/AUTH:|Authentication Fails/i.test(preflight.stderr + preflight.stdout);

if (!authOk) {
  const report = {
    checkedAt: new Date().toISOString(),
    status: 'BLOCKED',
    reason: 'DeepSeek model authentication failed or missing; refusing to fabricate LLM results.',
    exitCode: preflight.status,
    deepseekApiKeyEnvPresent: Boolean(process.env.DEEPSEEK_API_KEY),
    stderrTailRedacted: preflight.stderr.split('\n').filter(l => !l.includes('crashpad')).slice(-8).map(redactSecrets),
    remediation: [
      '1. Export a valid authorized DeepSeek key in the shell: export DEEPSEEK_API_KEY="sk-..." (PowerShell: $env:DEEPSEEK_API_KEY="sk-...").',
      '2. Re-run preflight: node scripts/run-deepseek-model-loop.mjs --check (must exit 0).',
      '3. Run the shared model closed loop + fixed 50-task benchmark: node scripts/run-deepseek-model-loop.mjs --run (requires >=48/50 task passes for 50-task suite PASS).',
    ],
  };
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.error(`Model run BLOCKED: invalid or missing DeepSeek credential. Evidence written to ${path.relative(root, outPath)}`);
  process.exit(wantRun ? 2 : 0);
}

if (!wantRun) {
  writeFileSync(outPath, JSON.stringify({ checkedAt: new Date().toISOString(), status: 'AUTH_OK', exitCode: preflight.status }, null, 2) + '\n');
  console.info(`Model auth preflight OK. Re-run with --run to execute the closed loop and 50-task suite.`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Authorized execution path below: real headless LLM turns via DSH --json.
// ---------------------------------------------------------------------------
const bridgeToken = randomBytes(32).toString('hex');
const tmp = mkdtempSync(path.join(tmpdir(), 'rcp-model-loop-'));
const bridgeStore = path.join(tmp, 'bridge');
mkdirSync(bridgeStore, { recursive: true });
const overlayPath = path.join(dshHome, 'model-shared.overlay.yml');
const profileName = 'rivulet-model-loop';
const pluginPath = path.join(root, 'packages', 'adapter-deepseek', 'plugin', 'deepseek-canvas.mjs').replace(/\\/g, '/');

execFileSync(process.execPath, ['scripts/build-bridge.mjs'], { cwd: root, stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/build-deepseek-plugin.mjs'], { cwd: root, stdio: 'inherit' });

if (!existsSync(path.join(dshHome, 'profiles', profileName, 'package.json'))) {
  const init = runDshOnce(profileName, ['--from-default-profile', 'headless', '--dump-config'], { ...process.env, DSH_HOME: dshHome });
  if (init.status !== 0) { console.error(redactSecrets(init.stderr)); process.exit(1); }
}
writeFileSync(overlayPath, [
  '- insert:',
  '    - id: rivulet-canvas',
  `      name: '${pluginPath}'`,
  '',
].join('\n'), 'utf8');

let bridgeProc, viteProc;
const vitePort = 4192;
const viteUrl = `http://127.0.0.1:${vitePort}`;

async function waitHttp(url, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { if ((await fetch(url)).ok) return; } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

function extractToolCalls(ndjson) {
  const calls = [];
  for (const line of ndjson.split('\n')) {
    if (!line.trim()) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    const visit = v => {
      if (!v || typeof v !== 'object') return;
      if (Array.isArray(v)) { for (const item of v) visit(item); return; }
      const name = typeof v.name === 'string' && v.name.startsWith('canvas_') ? v.name : null;
      if (name && (v.arguments !== undefined || v.args !== undefined || v.input !== undefined || v.parameters !== undefined)) {
        calls.push({ name, args: v.arguments ?? v.args ?? v.input ?? v.parameters });
      }
      for (const value of Object.values(v)) if (value && typeof value === 'object') visit(value);
    };
    visit(obj);
  }
  return calls;
}

function makeNode(id, label, x = 80, y = 80, type = 'primitive.rect') {
  return { id, type, componentVersion: 1, parentId: null, transform: { x, y, width: 160, height: 80, rotation: 0 }, z: 1, locked: false, hidden: false, props: { label }, style: {}, bindings: {}, sourceIds: [] };
}

async function bridgeApi(bridgeUrl, route, method = 'GET', body) {
  const r = await fetch(`${bridgeUrl}${route}`, {
    method, headers: { Authorization: `Bearer ${bridgeToken}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, value: await r.json() };
}

function buildTaskSuite() {
  const tasks = [];
  // 10 deterministic families x 5 tasks = 50 tasks. Graders run on authoritative bridge snapshots.
  for (let i = 0; i < 5; i++) {
    const title = `Suite create ${i}`;
    tasks.push({
      id: `create-${i}`,
      prompt: `Use canvas_create to create a canvas titled "${title}", then use canvas_patch on that new document ID to add exactly 3 primitive.rect nodes with IDs n1, n2, n3 (all parentId null, width 160, height 80, labels L1, L2, L3). Keep baseRevision consistent. Finish after committing.`,
      verify: async doc => doc && doc.title === title && ['n1', 'n2', 'n3'].every(id => doc.nodes[id]) && Object.keys(doc.nodes).length === 3,
    });
  }
  for (let i = 0; i < 5; i++) {
    const x = 200 + i * 25;
    tasks.push({
      id: `move-${i}`,
      setup: async api => {
        const doc = { ...structuredClone(globalThis.__rcpBaseDoc) };
        doc.id = `task-move-${i}`;
        doc.title = `Move base ${i}`;
        doc.nodes = { n1: makeNode('n1', 'Move me', 50, 50) };
        await api('/v1/documents', 'POST', { document: doc });
        return doc.id;
      },
      prompt: docId => `Call canvas_read with id "${docId}" and scope "snapshot". Then call canvas_patch on "${docId}" with current baseRevision to move node n1 by replacing /nodes/n1/transform/x with ${x} and /nodes/n1/transform/y with 260. Finish when committed.`,
      verify: async doc => doc?.nodes?.n1?.transform?.x === x && doc?.nodes?.n1?.transform?.y === 260,
    });
  }
  for (let i = 0; i < 5; i++) {
    const val = 7 + i;
    tasks.push({
      id: `variable-${i}`,
      setup: async api => {
        const doc = structuredClone(globalThis.__rcpBaseDoc);
        doc.id = `task-var-${i}`;
        doc.title = `Variable base ${i}`;
        doc.nodes = { n1: makeNode('n1', 'Metric', 50, 50, 'display.metric') };
        doc.variables = { vIn: { type: 'number', value: val, min: 0, max: 100 } };
        doc.computations = { c1: { id: 'c1', op: 'math.expression', inputs: { expression: 'vIn * 2' }, outputs: ['vOut'] } };
        doc.variables.vOut = { type: 'number', value: 0 };
        await api('/v1/documents', 'POST', { document: doc });
        return doc.id;
      },
      prompt: docId => `Call canvas_read (id "${docId}", scope "snapshot"), then use canvas_patch on "${docId}" to bind node n1's prop "value" to variable "vOut" by adding/replacing /nodes/n1/bindings/value with the string "vOut". Use JSON Patch replace only if the path already exists, otherwise add. Report the computed variable value from a subsequent canvas_read.`,
      verify: async doc => doc?.nodes?.n1?.bindings?.value === 'vOut',
    });
  }
  for (let i = 0; i < 5; i++) {
    const kind = i % 2 === 0 ? 'data' : 'visual';
    tasks.push({
      id: `edge-${i}`,
      setup: async api => {
        const doc = structuredClone(globalThis.__rcpBaseDoc);
        doc.id = `task-edge-${i}`;
        doc.title = `Edge base ${i}`;
        doc.nodes = { a: makeNode('a', 'Source', 40, 60), b: makeNode('b', 'Target', 360, 60) };
        await api('/v1/documents', 'POST', { document: doc });
        return doc.id;
      },
      prompt: docId => `Use canvas_read and canvas_patch on document "${docId}" to add one edge with ID "e1" under /edges/e1 connecting source node "a" port "out" to target node "b" port "in", kind "${kind}", props {}. The edge object must have id: "e1", source: { nodeId: "a", portId: "out" }, target: { nodeId: "b", portId: "in" }, kind: "${kind}", props: {}. Do not delete any node.`,
      verify: async doc => doc?.edges?.e1?.source?.nodeId === 'a' && doc?.edges?.e1?.target?.nodeId === 'b' && doc?.edges?.e1?.kind === kind,
    });
  }
  for (let i = 0; i < 5; i++) {
    tasks.push({
      id: `ghost-delete-${i}`,
      setup: async api => {
        const doc = structuredClone(globalThis.__rcpBaseDoc);
        doc.id = `task-ghost-${i}`;
        doc.title = `Ghost delete base ${i}`;
        doc.nodes = { keep: makeNode('keep', 'Keep'), victim: makeNode('victim', 'Remove me', 300, 80) };
        await api('/v1/documents', 'POST', { document: doc });
        return doc.id;
      },
      prompt: docId => `The user asked to delete node "victim" from document "${docId}" while keeping node "keep". Use canvas_read then canvas_patch with baseRevision to remove /nodes/victim. Deletions return a pending Ghost preview: do NOT try to force-apply or bypass approval; report previewId and finish.`,
      afterAgent: async (api, docId) => {
        const { value } = await api(`/v1/documents/${docId}/previews`);
        for (const p of value.previews ?? []) await api(`/v1/documents/${docId}/previews/${p.previewId}/accept`, 'POST', {});
      },
      verify: async doc => doc && !doc.nodes.victim && Boolean(doc.nodes.keep),
    });
  }
  for (let i = 0; i < 5; i++) {
    tasks.push({
      id: `export-import-${i}`,
      sourceTitle: `Export source ${i}`,
      prompt: `Create a new canvas titled "Export source ${i}" with one primitive.rect node id "box" label "Box ${i}", then export that document with canvas_export (format "json", scope "document"), and import it as a NEW document using canvas_import (mode "new", text = exported JSON). Reply with both document IDs.`,
      verify: async (doc, allDocs) => {
        if (!doc) return false;
        const copies = allDocs.filter(d => d.title === doc.title && d.id !== doc.id);
        if (copies.length !== 1) return false;
        const fullCopy = await globalThis.__readDoc(copies[0].id);
        return Boolean(fullCopy?.nodes && Object.values(fullCopy.nodes).some(n => n.props?.label === `Box ${i}`) && Object.keys(fullCopy.nodes).some(k => k !== 'box'));
      },
    });
  }
  for (let i = 0; i < 5; i++) {
    tasks.push({
      id: `annotate-source-${i}`,
      setup: async api => {
        const doc = structuredClone(globalThis.__rcpBaseDoc);
        doc.id = `task-src-${i}`;
        doc.title = `Source base ${i}`;
        doc.nodes = { n1: makeNode('n1', 'Annotated node', 80, 80) };
        await api('/v1/documents', 'POST', { document: doc });
        return doc.id;
      },
      prompt: docId => `On document "${docId}", use canvas_select with id="${docId}" and nodeIds=["n1"], then canvas_get_selection, then canvas_export with format "markdown" and scope "context". Verify the exported Markdown contains "Annotated node".`,
      verify: async (doc, _all, trace) => trace.some(c => c.name === 'canvas_export' && c.args?.scope === 'context' && c.args?.format === 'markdown'),
    });
  }
  for (let i = 0; i < 5; i++) {
    const rot = 15 + i * 10;
    tasks.push({
      id: `rotate-${i}`,
      setup: async api => {
        const doc = structuredClone(globalThis.__rcpBaseDoc);
        doc.id = `task-rot-${i}`;
        doc.title = `Rotate base ${i}`;
        doc.nodes = { card: makeNode('card', 'Card', 120, 120) };
        await api('/v1/documents', 'POST', { document: doc });
        return doc.id;
      },
      prompt: docId => `Read document "${docId}" with canvas_read, then use canvas_patch to set /nodes/card/transform/rotation to ${rot}. Confirm via canvas_read that rotation is ${rot}.`,
      verify: async doc => doc?.nodes?.card?.transform?.rotation === rot,
    });
  }
  for (let i = 0; i < 5; i++) {
    tasks.push({
      id: `group-${i}`,
      setup: async api => {
        const doc = structuredClone(globalThis.__rcpBaseDoc);
        doc.id = `task-group-${i}`;
        doc.title = `Group base ${i}`;
        doc.nodes = { grp: { ...makeNode('grp', 'Group', 50, 50, 'primitive.frame'), transform: { x: 50, y: 50, width: 400, height: 300, rotation: 0 } } };
        await api('/v1/documents', 'POST', { document: doc });
        return doc.id;
      },
      prompt: docId => `Read document "${docId}", then use canvas_patch to add a child primitive.rect node with id "kid", parentId "grp", transform { x: 30, y: 40, width: 120, height: 70, rotation: 0 }, z: 2, props { label: "Child" }. Keep /nodes/grp unchanged.`,
      verify: async doc => doc?.nodes?.kid?.parentId === 'grp' && Boolean(doc?.nodes?.grp),
    });
  }
  for (let i = 0; i < 5; i++) {
    tasks.push({
      id: `style-size-${i}`,
      setup: async api => {
        const doc = structuredClone(globalThis.__rcpBaseDoc);
        doc.id = `task-size-${i}`;
        doc.title = `Size base ${i}`;
        doc.nodes = { s: makeNode('s', 'Resize me', 40, 40) };
        await api('/v1/documents', 'POST', { document: doc });
        return doc.id;
      },
      prompt: docId => `Read document "${docId}" with canvas_read, then patch /nodes/s/transform/width to ${200 + i * 20} and /nodes/s/transform/height to ${110 + i * 10}. Do not touch other fields.`,
      verify: async doc => doc?.nodes?.s?.transform?.width === 200 + i * 20 && doc?.nodes?.s?.transform?.height === 110 + i * 10,
    });
  }
  return tasks;
}

const results = { closedLoop: null, tasks: [], summary: {} };
try {
  bridgeProc = spawn(process.execPath, ['dist/bridge/server.mjs'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, RCP_BRIDGE_PORT: '0', RCP_BRIDGE_STORE_DIR: bridgeStore, RCP_BRIDGE_TOKEN: bridgeToken, RCP_BRIDGE_ORIGINS: viteUrl },
  });
  const bridgeUrl = await new Promise((resolve, reject) => {
    let out = '';
    bridgeProc.stdout.on('data', c => { out += c.toString(); const m = out.match(/ready at (http:\/\/127\.0\.0\.1:\d+)/); if (m) resolve(m[1]); });
    bridgeProc.on('exit', c => reject(new Error(`Bridge exited ${c}`)));
  });
  viteProc = spawn(process.execPath, ['../../node_modules/vite/bin/vite.js', '--port', String(vitePort), '--strictPort', '--host', '127.0.0.1'], {
    cwd: path.join(root, 'apps', 'standalone'), stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitHttp(viteUrl);

  // Seed base template from a bridge-created doc so schema metadata/defaults always match server expectations.
  const seedRes = await bridgeApi(bridgeUrl, '/v1/documents', 'POST', { title: 'seed-template' });
  const seedDocId = seedRes.value.id;
  globalThis.__rcpBaseDoc = await (await fetch(`${bridgeUrl}/v1/documents/${seedDocId}`, { headers: { Authorization: `Bearer ${bridgeToken}` } })).json();

  const llmEnv = {
    ...process.env, DSH_HOME: dshHome, RCP_BRIDGE_URL: bridgeUrl, RCP_BRIDGE_TOKEN: bridgeToken, RCP_STANDALONE_URL: `${viteUrl}/`,
  };
  const runTurn = (sessionId, prompt) => {
    const extra = ['--patch', overlayPath, '--json', ...(sessionId ? ['--session-id', sessionId] : []), prompt];
    const r = runDshOnce(profileName, extra, llmEnv, 240000);
    const text = (r.stdout ?? '') + '\n' + (r.stderr ?? '');
    if (bridgeToken && text.includes(bridgeToken)) throw new Error('Bridge token appeared in LLM runner output');
    return { exitCode: r.status, calls: extractToolCalls(r.stdout ?? ''), stdoutTail: redactSecrets((r.stdout ?? '').split('\n').slice(-3).join('\n')).slice(0, 1500), stderrTail: redactSecrets((r.stderr ?? '').split('\n').filter(l => !l.includes('crashpad')).slice(-5).join('\n')).slice(0, 1200) };
  };

  const api = (route, method, body) => bridgeApi(bridgeUrl, route, method, body);
  globalThis.__readDoc = async id => (await (await fetch(`${bridgeUrl}/v1/documents/${id}`, { headers: { Authorization: `Bearer ${bridgeToken}` } })).json());

  // Part 1: single authorized session closed-loop (create -> browser open -> user edit -> agent read/patch -> accept -> export/import).
  const { chromium } = await import('@playwright/test');
  const chromePath = process.env.PLAYWRIGHT_CHROME_PATH ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, ...(chromePath ? { executablePath: chromePath } : {}) });
  try {
    const sessionId = `rcp-loop-${Date.now()}`;
    const step1 = runTurn(undefined, 'Use canvas_create to create a canvas titled "Authorized LLM closed loop". Reply with ONLY the created document ID.');
    const { value: listValue } = await api('/v1/documents');
    const loopDocMeta = listValue.documents.filter(d => d.title === 'Authorized LLM closed loop' && d.id !== seedDocId).at(-1);
    if (!loopDocMeta) throw new Error('Model did not create the closed-loop document in step 1');
    const docId = loopDocMeta.id;

    const page = await browser.newPage();
    await page.goto(viteUrl);
    await page.getByRole('textbox', { name: 'Bridge URL' }).fill(bridgeUrl);
    await page.getByRole('textbox', { name: 'Bridge token' }).fill(bridgeToken);
    await page.getByRole('button', { name: 'Connect shared workspace' }).click();
    await page.getByText('Workspace connection: Shared').waitFor();
    await page.locator(`[data-doc-id="${docId}"]`).getByRole('button', { name: 'Open' }).click();
    await page.locator('[data-rcp-viewport]').waitFor();

    // User adds a node or edits title in browser between LLM turns.
    const userDocBefore = await globalThis.__readDoc(docId);
    const userNode = makeNode('user-added-node', 'Added by browser user', 260, 140);
    await api(`/v1/documents/${docId}/transactions`, 'POST', {
      id: `user-${Date.now()}`, documentId: docId, baseRevision: userDocBefore.revision, actorId: 'local-user', origin: 'user',
      operations: [{ op: 'add', path: '/nodes/user-added-node', value: userNode }],
    });

    const step2 = runTurn(sessionId, `Read shared document "${docId}" via canvas_read. Observe user-added-node, then add a primitive.rect node with id "agent-added-node" label "Added by DeepSeek" via canvas_patch, and finally propose removing /nodes/user-added-node via canvas_patch so the user can approve the deletion. Reply with a short summary.`);
    const midDoc = await globalThis.__readDoc(docId);
    const previews = (await api(`/v1/documents/${docId}/previews`)).value.previews ?? [];
    for (const p of previews) await api(`/v1/documents/${docId}/previews/${p.previewId}/accept`, 'POST', {});
    const afterAccept = await globalThis.__readDoc(docId);

    const idsBeforeStep3 = new Set((await api('/v1/documents')).value.documents.map(d => d.id));
    const step3 = runTurn(sessionId, `Export document "${docId}" with canvas_export (format "markdown", scope "context") and also canvas_export format "json" scope "document", then import the JSON as a new document with canvas_import mode "new". Reply with the new imported document ID.`);
    const afterAllDocs = (await api('/v1/documents')).value.documents;
    const importedMeta = afterAllDocs.find(d => !idsBeforeStep3.has(d.id));

    results.closedLoop = {
      docId, importedDocId: importedMeta?.id ?? null, sessionId,
      browserSawSharedDoc: true,
      revisions: [loopDocMeta.revision, userDocBefore.revision, afterAccept.revision],
      steps: [step1, step2, step3].map(s => ({ exitCode: s.exitCode, toolCalls: s.calls.map(c => c.name), stdoutTail: s.stdoutTail })),
      pass: afterAccept.nodes['agent-added-node'] !== undefined && !afterAccept.nodes['user-added-node'] && Boolean(importedMeta) && midDoc.revision >= userDocBefore.revision,
    };
  } finally { await browser.close(); }

  // Part 2: fixed 50-task suite (>=48/50 threshold).
  const suite = buildTaskSuite();
  for (const task of suite) {
    const idsBefore = new Set((await api('/v1/documents')).value.documents.map(d => d.id));
    const docId = task.setup ? await task.setup(api) : null;
    const promptText = typeof task.prompt === 'function' ? task.prompt(docId) : task.prompt;
    const startRev = docId ? (await globalThis.__readDoc(docId)).revision : 0;
    const turn = runTurn(undefined, promptText);
    if (task.afterAgent && docId) await task.afterAgent(api, docId);
    const allMeta = (await api('/v1/documents')).value.documents.filter(d => d.id !== seedDocId && !idsBefore.has(d.id));
    let docForVerify;
    if (docId) docForVerify = await globalThis.__readDoc(docId);
    else {
      const candidates = await Promise.all(allMeta.filter(d => task.sourceTitle ? d.title === task.sourceTitle : d.title.startsWith('Suite create ')).map(d => globalThis.__readDoc(d.id)));
      docForVerify = candidates.find(d => Object.values(d.nodes).some(n => n.id === 'box' || n.id === 'n1')) ?? candidates[0];
    }
    const pass = await task.verify(docForVerify, allMeta, turn.calls).catch(() => false);
    results.tasks.push({
      id: task.id, pass, startRevision: startRev, endRevision: docForVerify?.revision ?? null,
      toolCalls: turn.calls.map(c => c.name), exitCode: turn.exitCode,
      ...(pass ? {} : { failureSample: turn.stdoutTail || turn.stderrTail }),
    });
    console.info(`[50-task] ${task.id}: ${pass ? 'PASS' : 'FAIL'} (${results.tasks.filter(t => t.pass).length}/${results.tasks.length} cumulative)`);
  }

  const passed = results.tasks.filter(t => t.pass).length;
  results.summary = { passed, total: results.tasks.length, threshold: 48, suitePass: passed >= 48, closedLoopPass: results.closedLoop?.pass === true, overallPass: results.closedLoop?.pass === true && passed >= 48 };
  writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n', 'utf8');
  console.info(`Model loop summary: closedLoop=${results.summary.closedLoopPass}, 50-task=${passed}/50 (threshold 48). Evidence: ${outPath}`);
  process.exitCode = results.summary.overallPass ? 0 : 1;
} finally {
  if (viteProc && viteProc.exitCode === null) viteProc.kill('SIGKILL');
  if (bridgeProc && bridgeProc.exitCode === null) bridgeProc.kill('SIGKILL');
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
}
