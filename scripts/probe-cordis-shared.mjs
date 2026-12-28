import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const name = 'rivulet-canvas-shared-probe';
export const inject = ['tools'];

const EXPECTED = [
  'canvas_create', 'canvas_read', 'canvas_patch', 'canvas_select',
  'canvas_get_selection', 'canvas_get_events', 'canvas_export', 'canvas_import',
];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForFile(file, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    await sleep(200);
  }
  throw new Error(`Timed out waiting for coordination file ${path.basename(file)}`);
}

export function apply(ctx) {
  const dir = process.env.RCP_SHARED_PROBE_DIR;
  const evidencePath = process.env.RCP_PROBE_EVIDENCE;
  const writeState = value => writeFileSync(path.join(dir, 'state.json'), JSON.stringify(value, null, 2), 'utf8');
  const writeEvidence = value => writeFileSync(evidencePath, JSON.stringify(value, null, 2) + '\n', 'utf8');

  const run = async () => {
    const calls = [];
    const record = (name, ok, extra = {}) => { calls.push({ tool: name, ok, ...extra }); };
    try {
      const registeredTools = EXPECTED.filter(n => Boolean(ctx.tools.get(n)));
      const missing = EXPECTED.filter(n => !ctx.tools.get(n));
      if (missing.length) throw new Error(`Missing registered tools: ${missing.join(', ')}`);
      const exec = { signal: new AbortController().signal, agent: { id: 'probe-session' } };
      const call = async (name, args) => {
        const tool = ctx.tools.get(name);
        const result = await tool.execute(args, exec);
        return result;
      };

      // 1. create -> proxied to bridge /v1/tools, returns workspaceUrl for browser.
      const created = await call('canvas_create', { title: 'DSH Shared Workspace Canvas' });
      if (!created?.ok || !created.data?.id) throw new Error(`canvas_create failed: ${JSON.stringify(created)}`);
      const docId = created.data.id;
      record('canvas_create', true, { revision: created.data.revision, hasWorkspaceUrl: typeof created.data.workspaceUrl === 'string' });
      writeState({ phase: 'created', docId, revision: created.data.revision });

      // 2. wait until a real browser connected to bridge and opened docId.
      const browserReady = await waitForFile(path.join(dir, 'browser-ready.json'));
      if (browserReady.docId !== docId) throw new Error('Browser opened a different document ID');

      // 3. patch non-sensitive node addition -> commits on bridge.
      const patch = await call('canvas_patch', {
        id: docId, baseRevision: browserReady.revision, reason: 'DeepSeek host shared-mode node addition',
        operations: [{ op: 'add', path: '/nodes/dsh-node-1', value: {
          id: 'dsh-node-1', type: 'primitive.rect', componentVersion: 1, parentId: null,
          transform: { x: 120, y: 100, width: 180, height: 80, rotation: 0 },
          z: 1, locked: false, hidden: false, props: { label: 'From DSH host plugin' }, style: {}, bindings: {}, sourceIds: [],
        } }],
      });
      if (!patch?.ok || patch.data?.status !== 'committed') throw new Error(`canvas_patch commit failed: ${JSON.stringify(patch)}`);
      record('canvas_patch', true, { mode: 'commit', revision: patch.data.revision });

      // 4. select + get_selection.
      const sel = await call('canvas_select', { id: docId, nodeIds: ['dsh-node-1'] });
      if (!sel?.ok) throw new Error(`canvas_select failed: ${JSON.stringify(sel)}`);
      record('canvas_select', true);
      const gotSel = await call('canvas_get_selection', { id: docId });
      const selectedIds = gotSel?.data?.selectedIds ?? gotSel?.data?.nodeIds ?? [];
      if (!gotSel?.ok || !selectedIds.includes('dsh-node-1')) throw new Error(`canvas_get_selection mismatch: ${JSON.stringify(gotSel)}`);
      record('canvas_get_selection', true, { count: selectedIds.length });

      // 5. read summary after user edit in browser.
      writeState({ phase: 'agent-patched', docId, revision: patch.data.revision });
      const userEdit = await waitForFile(path.join(dir, 'user-edited.json'));
      const readBack = await call('canvas_read', { id: docId, scope: 'snapshot' });
      if (!readBack?.ok || readBack.data.revision !== userEdit.revision || readBack.data.snapshot.title !== userEdit.title) {
        throw new Error(`canvas_read after user edit mismatch: expected rev ${userEdit.revision} title "${userEdit.title}", got ${readBack?.data?.revision} "${readBack?.data?.snapshot?.title}"`);
      }
      record('canvas_read', true, { revision: readBack.data.revision, matchedUserEdit: true });

      // 6. Ghost preview: agent deletion requires preview -> pending.
      const ghost = await call('canvas_patch', {
        id: docId, baseRevision: readBack.data.revision, reason: 'DeepSeek host shared-mode Ghost proposal',
        operations: [{ op: 'remove', path: '/nodes/dsh-node-1' }],
      });
      if (!ghost?.ok || ghost.data?.status !== 'pending') throw new Error(`Expected pending Ghost preview, got: ${JSON.stringify(ghost)}`);
      record('canvas_patch', true, { mode: 'preview', previewId: ghost.data.previewId, baseRevision: ghost.data.baseRevision });

      const events = await call('canvas_get_events', { id: docId, limit: 50 });
      if (!events?.ok || !Array.isArray(events.data?.events) || events.data.events.length === 0) throw new Error(`canvas_get_events failed: ${JSON.stringify(events)}`);
      record('canvas_get_events', true, { eventCount: events.data.events.length });
      writeState({ phase: 'ghost-proposed', docId, previewId: ghost.data.previewId, revision: readBack.data.revision });

      // 7. wait until user accepted Ghost in browser.
      const ghostResolved = await waitForFile(path.join(dir, 'ghost-resolved.json'));
      const afterGhost = await call('canvas_read', { id: docId, scope: 'summary' });
      if (!afterGhost?.ok || afterGhost.data.revision !== ghostResolved.revision) throw new Error(`Post-Ghost revision mismatch: ${JSON.stringify(afterGhost)}`);

      // 8. export (markdown context + json) and import (new document).
      const mdExport = await call('canvas_export', { id: docId, format: 'markdown', scope: 'context' });
      if (!mdExport?.ok || typeof mdExport.data?.text !== 'string' || mdExport.data.text.length === 0) throw new Error('canvas_export markdown failed');
      const jsonExport = await call('canvas_export', { id: docId, format: 'json', scope: 'document' });
      if (!jsonExport?.ok || typeof jsonExport.data?.text !== 'string') throw new Error('canvas_export json failed');
      record('canvas_export', true, { markdownChars: mdExport.data.text.length, jsonChars: jsonExport.data.text.length });

      const imported = await call('canvas_import', { text: jsonExport.data.text, mode: 'new' });
      const importedId = imported?.data?.id;
      if (!imported?.ok || !importedId || importedId === docId) throw new Error(`canvas_import failed or reused doc ID: ${JSON.stringify(imported)}`);
      const importedRead = await call('canvas_read', { id: importedId, scope: 'summary' });
      if (!importedRead?.ok) throw new Error('Imported document not readable via bridge');
      record('canvas_import', true, { importedId, distinctFromOriginal: importedId !== docId });

      const out = {
        ok: true,
        llmInvoked: false,
        bridgeUrl: process.env.RCP_BRIDGE_URL,
        sessionMode: 'shared-bridge',
        docId,
        importedId,
        registeredTools,
        toolCount: registeredTools.length,
        missing,
        calls,
        finalSharedRevision: afterGhost.data.revision,
        importedRevision: importedRead.data.revision,
        at: new Date().toISOString(),
      };
      writeEvidence(out);
      writeState({ phase: 'done', ok: true, docId, importedId });
      process.exit(0);
    } catch (error) {
      const out = { ok: false, llmInvoked: false, error: error?.message ?? String(error), calls, at: new Date().toISOString() };
      try { writeEvidence(out); } catch { /* ignore */ }
      try { writeState({ phase: 'failed', ok: false, error: out.error }); } catch { /* ignore */ }
      console.error('[rivulet-canvas-shared-probe]', out.error);
      process.exit(1);
    }
  };
  setTimeout(() => { void run(); }, 500);
}
