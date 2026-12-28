import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateDocument } from '@rcp/protocol';
import { DocumentEngine } from '@rcp/core';
import { recomputeDocument } from '@rcp/runtime';
import { callCanvasTool, createToolContext } from '@rcp/agent-tools';
import { getPorts } from '@rcp/components/catalog';

function setup() {
  return new DocumentEngine({
    validate: doc => validateDocument(doc).errors,
    recompute: doc => recomputeDocument(doc).document,
  });
}

const fixture = (name: string) => readFileSync(path.resolve(process.cwd(), 'tests/fixtures/v07', name), 'utf8');

describe('V0.7 canvas_create_intent tool', () => {
  it('creates a valid document from YAML intent in one call', async () => {
    const engine = setup();
    const ctx = createToolContext(engine, 'v07-test');
    const result = await callCanvasTool('canvas_create_intent', { intent: fixture('gradient-descent.yaml') }, ctx);
    expect(result.ok).toBe(true);
    const data = result.data as { id: string; revision: number; warnings: unknown[]; stats: { nodeCount: number; controlCount: number } };
    expect(data.id).toMatch(/^doc-/);
    expect(data.revision).toBe(0);
    expect(Array.isArray(data.warnings)).toBe(true);
    expect(data.stats.controlCount).toBe(3);
    const doc = engine.readSync(data.id)!;
    expect(doc).toBeTruthy();
    expect(validateDocument(doc, { getPorts }).valid).toBe(true);
    expect(doc.nodes.lr.type).toBe('control.slider');
    expect(doc.variables.trajectory.value).toHaveLength(11);
    expect(doc.nodes.final.bindings.value).toBe('final__value');
  });

  it('accepts JSON intent objects and never overwrites an existing document', async () => {
    const engine = setup();
    const ctx = createToolContext(engine, 'v07-test-json');
    const intent = { version: 1, title: 'JSON intent', nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], edges: [{ from: 'a', to: 'b' }] };
    const first = await callCanvasTool('canvas_create_intent', { intent: intent as never }, ctx);
    const second = await callCanvasTool('canvas_create_intent', { intent: intent as never }, ctx);
    expect(first.ok && second.ok).toBe(true);
    expect((first.data as { id: string }).id).not.toBe((second.data as { id: string }).id);
    expect(engine.listDocuments()).toHaveLength(2);
  });

  it('returns diagnostics and writes nothing when compilation fails', async () => {
    const engine = setup();
    const ctx = createToolContext(engine, 'v07-test-bad');
    const before = engine.listDocuments().length;
    const bad = await callCanvasTool('canvas_create_intent', { intent: 'version: 1\ntitle: broken\nnodes:\n  - {id: a, label: A, group: ghost}\n' }, ctx);
    expect(bad.ok).toBe(false);
    expect(bad.error?.code).toBe('INTENT_DANGLING_REF');
    const diagnostics = (bad.error?.details as { diagnostics?: { path: string; message: string }[] } | undefined)?.diagnostics;
    expect(diagnostics?.[0]?.path).toBe('/nodes/0/group');
    expect(engine.listDocuments().length).toBe(before);

    const badExpr = await callCanvasTool('canvas_create_intent', {
      intent: 'version: 1\ntitle: bad expr\nlayout: {direction: dashboard}\ncontrols:\n  - {id: a, type: slider, min: 0, max: 1, default: 0.5}\ncompute:\n  - {id: c, type: expression, expression: "eval(1)"}\n',
    }, ctx);
    expect(badExpr.ok).toBe(false);
    expect(badExpr.error?.details).toBeTruthy();
    expect(engine.listDocuments().length).toBe(before);
  });
});
