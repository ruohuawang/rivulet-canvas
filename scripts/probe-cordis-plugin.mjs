import { writeFileSync } from 'node:fs';

export const name = 'rivulet-canvas-probe';
export const inject = ['tools'];

const EXPECTED = [
  'canvas_create', 'canvas_read', 'canvas_patch', 'canvas_select',
  'canvas_get_selection', 'canvas_get_events', 'canvas_export', 'canvas_import',
];

export function apply(ctx) {
  console.info(`[rivulet-canvas-probe] apply: tools service=${Boolean(ctx.tools)}, hasGet=${typeof ctx.tools?.get}`);
  const run = async () => {
    const registeredTools = EXPECTED.filter(n => Boolean(ctx.tools.get(n)));
    const missing = EXPECTED.filter(n => !ctx.tools.get(n));
    const signal = new AbortController().signal;
    const probeExecution = { signal, agent: { id: 'probe-session' } };
    let execution = { ok: false };
    try {
      const create = ctx.tools.get('canvas_create');
      const read = ctx.tools.get('canvas_read');
      const patch = ctx.tools.get('canvas_patch');
      if (create && read && patch) {
        const created = await create.execute({ title: 'DeepSeek host probe' }, probeExecution);
        const docId = created?.data?.id;
        const before = await read.execute({ id: docId, scope: 'summary' }, probeExecution);
        const patched = await patch.execute({
          id: docId, baseRevision: created.data.revision,
          operations: [{ op: 'add', path: '/nodes/probe-node', value: {
            id: 'probe-node', type: 'primitive.rect', componentVersion: 1, parentId: null,
            transform: { x: 10, y: 20, width: 100, height: 60, rotation: 0 },
            z: 0, locked: false, hidden: false, props: { label: 'Probe' }, style: {},
            bindings: {}, sourceIds: [],
          } }],
          reason: 'host capability probe',
        }, probeExecution);
        const after = await read.execute({ id: docId, scope: 'summary' }, probeExecution);
        execution = {
          ok: patched?.ok === true && patched?.data?.status === 'committed' && after?.data?.revision === before?.data?.revision + 1,
          createdId: docId,
          beforeRevision: before?.data?.revision,
          afterRevision: after?.data?.revision,
          patchStatus: patched?.data?.status,
          patchResult: patched,
          afterResult: after,
        };
      } else {
        execution = { ok: false, error: 'Required tools not registered' };
      }
    } catch (e) {
      execution = { ok: false, error: (e && e.message) || String(e), stack: e && e.stack };
    }
    const out = { registeredTools, missing, toolCount: registeredTools.length, execution, at: new Date().toISOString() };
    if (process.env.RCP_PROBE_EVIDENCE) writeFileSync(process.env.RCP_PROBE_EVIDENCE, JSON.stringify(out, null, 2) + '\n', 'utf8');
    console.info('[rivulet-canvas-probe]', JSON.stringify(out).slice(0, 800));
    process.exit(execution.ok && missing.length === 0 ? 0 : 1);
  };
  setTimeout(() => { void run(); }, 500);
}
