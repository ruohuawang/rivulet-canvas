import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { callCanvasTool, createToolContext } from '@rcp/agent-tools';
import { DocumentEngine } from '@rcp/core';
import { recomputeCompositions } from '@rcp/intent';
import { validateDocument, type CompositionSource, type Json, type RcpDocument } from '@rcp/protocol';

const example = () => readFileSync('examples/compositions/06-reactive-shared-basis.yaml', 'utf8');

function setup() {
  const engine = new DocumentEngine({ validate: doc => validateDocument(doc).errors, recompute: recomputeCompositions });
  return { engine, ctx: createToolContext(engine, 'reactive-tools') };
}

describe('reactive composition through native tools', () => {
  it.each([false, true])('preserves the source and rebuilds after a patch (overrides: %s)', async overrides => {
    const { engine, ctx } = setup();
    const created = await callCanvasTool('canvas_create_intent', {
      intent: example(),
      ...(overrides ? { title: 'Renamed basis', labels: { sources: 'Source count', diagram: 'Basis' } } : {}),
    }, ctx);
    expect(created.ok).toBe(true);
    expect(created.data).toMatchObject({ compositionNodes: ['diagram'] });
    const id = (created.data as { id: string }).id;
    const before = engine.readSync(id)!;
    const source = before.nodes.diagram.props.compositionSource as unknown as CompositionSource;
    expect(source.bindings).toEqual({ sources: 'sources', targets: 'targets', dir: 'dir' });
    if (overrides) {
      expect(before.title).toBe('Renamed basis');
      expect(before.nodes.sources.props.label).toBe('Source count');
      expect(before.nodes.diagram.props.label).toBe('Basis');
    }

    const patched = await callCanvasTool('canvas_patch', {
      id, baseRevision: before.revision, operations: [
        { op: 'replace', path: '/nodes/sources/props/value', value: 5 },
        { op: 'replace', path: '/nodes/targets/props/value', value: 4 },
        { op: 'replace', path: '/nodes/dir/props/value', value: 'column' },
      ],
    }, ctx);
    expect(patched.ok).toBe(true);
    expect(patched.data).toMatchObject({ status: 'pending' });
    const accepted = await engine.acceptPreview((patched.data as { previewId: string }).previewId);
    expect(accepted.status).toBe('committed');
    const after = engine.readSync(id)!;
    const summary = await callCanvasTool('canvas_read', { id, scope: 'summary' }, ctx);
    expect(summary.data).toMatchObject({ summary: {
      compositionNodes: ['diagram'],
      boundControls: expect.arrayContaining([{ nodeId: 'sources', variableId: 'sources', value: 5 }]),
    } });
    for (const [key, value] of Object.entries({ sources: 5, targets: 4, dir: 'column' })) {
      expect(after.variables[key].value).toBe(value);
      expect(after.nodes[key].props.value).toBe(value);
    }
    expect(after.nodes.diagram.props.scene).not.toEqual(before.nodes.diagram.props.scene);
    expect(JSON.stringify(after.nodes.diagram.props.scene)).toContain('J5');
    expect(validateDocument(after).valid).toBe(true);

    const reloaded = JSON.parse(JSON.stringify(after)) as RcpDocument;
    expect(recomputeCompositions(reloaded).nodes.diagram.props.scene).toEqual(after.nodes.diagram.props.scene);
    const next = await callCanvasTool('canvas_patch', {
      id, baseRevision: after.revision,
      operations: [{ op: 'replace', path: '/variables/sources/value', value: 2 }],
    }, ctx);
    expect(next.data).toMatchObject({ status: 'pending' });
    expect((await engine.acceptPreview((next.data as { previewId: string }).previewId)).status).toBe('committed');
    expect(engine.readSync(id)!.nodes.sources.props.value).toBe(2);
  });

  it('rejects invalid bound control edits without changing the document', async () => {
    const { engine, ctx } = setup();
    const created = await callCanvasTool('canvas_create_intent', { intent: example() }, ctx);
    const id = (created.data as { id: string }).id;
    const before = engine.readSync(id)!;
    const operations: Json[] = [{ op: 'remove', path: '/nodes/sources/props/value' }];
    const result = await callCanvasTool('canvas_patch', { id, baseRevision: 0, operations }, ctx);
    expect(result.error?.code).toBe('BOUND_CONTROL_USE_VARIABLE');
    expect(engine.readSync(id)).toEqual(before);
  });
});
