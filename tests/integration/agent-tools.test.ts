import { describe, expect, it } from 'vitest';
import { createEmptyDocument, validateDocument, type Json } from '@rcp/protocol';
import { DocumentEngine } from '@rcp/core';
import { recomputeDocument } from '@rcp/runtime';
import { buildTemplate } from '@rcp/components';
import { CANVAS_TOOLS, callCanvasTool, createToolContext } from '@rcp/agent-tools';
import { createCanvasShareLink } from '@rcp/clipboard';

function setup() {
  const engine = new DocumentEngine({
    validate: doc => validateDocument(doc).errors,
    recompute: doc => recomputeDocument(doc).document,
  });
  return engine;
}

describe('Agent tools contract (8 base tools + canvas_create_intent)', () => {
  it('imports a portable link into an independent session as an inline canvas', async () => {
    const engine = setup();
    const ctx = createToolContext(engine, 'receiver');
    const link = createCanvasShareLink(buildTemplate('finance'));
    const imported = await callCanvasTool('canvas_import', { text: link }, ctx);
    expect(imported.ok).toBe(true);
    expect(imported.data).toMatchObject({ status: 'created', presentation: 'inline' });
  });
  it('exposes all required tool names', () => {
    expect(CANVAS_TOOLS.map(t => t.name).sort()).toEqual([
      'canvas_create', 'canvas_create_intent', 'canvas_export', 'canvas_get_events', 'canvas_get_selection',
      'canvas_import', 'canvas_patch', 'canvas_read', 'canvas_select',
    ]);
  });

  it('runs create → read → select → get_selection → patch → events → export → import', async () => {
    const engine = setup();
    const ctx = createToolContext(engine, 'test-session');
    const created = await callCanvasTool('canvas_create', { title: 'Agent created' }, ctx);
    expect(created.ok).toBe(true);
    const id = (created.data as { id: string }).id;

    const summary = await callCanvasTool('canvas_read', { id, scope: 'summary' }, ctx);
    expect(summary.ok).toBe(true);

    const sel = await callCanvasTool('canvas_select', { id, nodeIds: [] }, ctx);
    expect(sel.ok).toBe(true);
    const getSel = await callCanvasTool('canvas_get_selection', { id }, ctx);
    expect(getSel.ok).toBe(true);

    const patch = await callCanvasTool('canvas_patch', {
      id, baseRevision: 0, operations: [{ op: 'replace', path: '/title', value: 'Agent updated' }],
    }, ctx);
    expect(patch.ok).toBe(true);
    expect((patch.data as { status: string }).status).toBe('committed');

    const events = await callCanvasTool('canvas_get_events', { id, cursor: 0 }, ctx);
    expect(events.ok).toBe(true);
    expect(((events.data as { events: unknown[] }).events).length).toBeGreaterThan(0);

    const exported = await callCanvasTool('canvas_export', { id, format: 'yaml' }, ctx);
    expect(exported.ok).toBe(true);
    const text = (exported.data as { text: string }).text ?? (exported.data as { content: string }).content;
    expect(text).toContain('schemaVersion');

    const imported = await callCanvasTool('canvas_import', { text }, ctx);
    expect(imported.ok).toBe(true);
    expect((imported.data as { documentId: string }).documentId).not.toBe(id);
  });

  it('enforces document access isolation and optimistic revision', async () => {
    const engine = setup();
    const doc = createEmptyDocument('Restricted');
    await engine.putInitial(doc);
    const allowed = createToolContext(engine, 's1', ['other-doc']);
    const denied = await callCanvasTool('canvas_read', { id: doc.id, scope: 'snapshot' }, allowed);
    expect(denied.ok).toBe(false);
    expect((denied.error as { code: string }).code).toBe('PERMISSION_DENIED');

    const ctx = createToolContext(engine, 's2', [doc.id]);
    const ok = await callCanvasTool('canvas_patch', {
      id: doc.id, baseRevision: 0, operations: [{ op: 'replace', path: '/title', value: 'v1' }],
    }, ctx);
    expect(ok.ok).toBe(true);
    const oldSelection = await callCanvasTool('canvas_read', { id: doc.id, scope: 'nodes', nodeIds: [], expectedRevision: 0 }, ctx);
    expect(oldSelection.ok).toBe(false);
    expect((oldSelection.error as { code: string }).code).toBe('REVISION_CHANGED');
    const stale = await callCanvasTool('canvas_patch', {
      id: doc.id, baseRevision: 0, operations: [{ op: 'replace', path: '/title', value: 'v2' }],
    }, ctx);
    expect((stale.data as { status: string }).status).toBe('conflict');
    expect((await engine.read(doc.id)).title).toBe('v1');
  });

  it('returns Ghost Edit preview for sensitive agent patches', async () => {
    const engine = setup();
    const doc = buildTemplate('gradient');
    await engine.putInitial(doc);
    const ctx = createToolContext(engine, 's-agent', [doc.id]);
    const varId = Object.keys(doc.variables)[0];
    const res = await callCanvasTool('canvas_patch', {
      id: doc.id, baseRevision: doc.revision,
      operations: [{ op: 'replace', path: `/variables/${varId}/value`, value: 1 }],
    }, ctx);
    expect(res.ok).toBe(true);
    expect((res.data as { status: string }).status).toBe('pending');
    expect((await engine.read(doc.id)).variables[varId].value).toBe(doc.variables[varId].value);
  });

  it('rejects invalid operation paths', async () => {
    const engine = setup();
    const doc = createEmptyDocument('paths');
    await engine.putInitial(doc);
    const ctx = createToolContext(engine, 's', [doc.id]);
    const res = await callCanvasTool('canvas_patch', {
      id: doc.id, baseRevision: 0,
      operations: [{ op: 'add', path: '/metadata/__proto__/polluted', value: true as Json }],
    }, ctx);
    expect(res.ok).toBe(false);
  });
});
