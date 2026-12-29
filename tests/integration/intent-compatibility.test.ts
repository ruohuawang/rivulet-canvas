import { describe, expect, it } from 'vitest';
import { DocumentEngine } from '@rcp/core';
import { callCanvasTool, createToolContext } from '@rcp/agent-tools';
import { recomputeDocument } from '@rcp/runtime';
import { validateDocument } from '@rcp/protocol';
import { getPorts } from '@rcp/components/catalog';
import { resolveNodeProps } from '../../packages/components/src/NodeRenderer';

describe('direct creation with alternate intent shapes', () => {
  it('unwraps content before applying labels and recomputes named series', async () => {
    const engine = new DocumentEngine();
    const result = await callCanvasTool('canvas_create_intent', {
      presentation: 'inline', labels: { rate: 'Annual rate' },
      intent: { version: 1, title: 'Scenario comparison', content: {
        layout: { direction: 'dashboard' },
        controls: [{ id: 'rate', type: 'slider', min: 1, max: 10, default: 3 }],
        compute: [{ id: 'base', type: 'expression', expression: 'rate * 2' }],
        views: [{ id: 'comparison', type: 'line_chart', data: ['Year 1', 'Year 2'], y: ['base', 'base + rate'] }],
      } },
    }, createToolContext(engine));
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    const doc = engine.readSync((result.data as { id: string }).id)!;
    expect(validateDocument(doc, { getPorts }).valid).toBe(true);
    expect(doc.nodes.rate.props.label).toBe('Annual rate');
    expect(doc.variables.comparison__values.value).toEqual([6, 9]);
    expect(resolveNodeProps(doc.nodes.comparison, doc.variables).data).toEqual([{ x: 'Year 1', y: 6 }, { x: 'Year 2', y: 9 }]);
    const changed = structuredClone(doc);
    changed.variables.rate.value = 5;
    const updated = recomputeDocument(changed).document;
    expect(updated.variables.comparison__values.value).toEqual([10, 15]);
  });

  it('rejects ambiguous wrappers without creating a document', async () => {
    const engine = new DocumentEngine();
    const result = await callCanvasTool('canvas_create_intent', { intent: {
      version: 1, title: 'Conflict', controls: [], content: { controls: [] },
    } }, createToolContext(engine));
    expect(result.error?.code).toBe('INTENT_AMBIGUOUS_CONTENT');
    expect(engine.listDocuments()).toHaveLength(0);
  });

  it('rejects mismatched category arrays and unknown expressions', async () => {
    const engine = new DocumentEngine();
    const ctx = createToolContext(engine);
    for (const y of [['1'], ['1', 'missing']]) {
      const result = await callCanvasTool('canvas_create_intent', { intent: {
        version: 1, title: 'Invalid', views: [{ id: 'chart', type: 'line_chart', data: ['A', 'B'], y }],
      } }, ctx);
      expect(result.ok).toBe(false);
    }
    expect(engine.listDocuments()).toHaveLength(0);
  });
});
