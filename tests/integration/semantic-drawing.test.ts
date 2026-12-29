import { describe, expect, it } from 'vitest';
import { compileIntent } from '@rcp/intent';
import { callCanvasTool, createToolContext } from '@rcp/agent-tools';
import { DocumentEngine } from '@rcp/core';
import { recomputeDocument } from '@rcp/runtime';
import { resolveNodeProps } from '@rcp/components';
import type { VectorScene } from '@rcp/protocol';

const flow = {
  kind: 'weighted_flow', intro: '示意', input: '输入', output: '汇总', weightLabel: '权重',
  roles: [{ label: 'Query', text: '查询' }], steps: [{ label: 'Softmax', text: '归一化' }],
  labels: ['甲', '乙', '丙'], scores: [2, 0, -1], dimension: 4, notice: '教学示例',
};
const mapping = {
  kind: 'mapping', intro: '自变量和输出', formula: 'f(x)', left: '输入', right: '输出', arrow: 'f',
  sourcePoint: 'x', targetPoint: 'f(x)', sourceVectors: ['u', 'v'], targetVectors: ['a', 'b'],
  curvature: 'c', notes: [{ label: '函数', text: '映射' }],
};
const compile = (drawing: unknown) => compileIntent({ version: 1, title: 'Example', drawing });

describe('semantic drawing', () => {
  it('accepts redundant directions and nested presentation without changing the caller’s input', async () => {
    const intent = { version: 1, title: 'Map', drawing: mapping, layout: { direction: 'LR' }, presentation: 'inline' };
    const engine = new DocumentEngine();
    const ctx = createToolContext(engine);
    const result = await callCanvasTool('canvas_create_intent', { intent }, ctx);
    expect(result.data).toMatchObject({ presentation: 'inline', stats: { direction: 'dashboard' } });
    expect(intent.presentation).toBe('inline');
    const conflict = await callCanvasTool('canvas_create_intent', { intent, presentation: 'workspace' }, ctx);
    expect(conflict.error?.code).toBe('INVALID_ARGS');
  });
  it('uses a single column and generates two editable meshes', async () => {
    const { document } = await compile(mapping);
    const { intro, formula, diagram } = document.nodes;
    expect([intro, formula, diagram].map(n => n.transform.x)).toEqual([0, 0, 0]);
    expect(intro.transform.y).toBeLessThan(formula.transform.y);
    expect(formula.transform.y).toBeLessThan(diagram.transform.y);
    const scene = diagram.props.scene as unknown as VectorScene;
    expect(scene.elements.filter(e => e.type === 'mesh')).toHaveLength(2);
    expect(scene.elements.some(e => e.text === 'c')).toBe(true);
  });
  it('binds weighted lines and categories to the same normalized scores after edits', async () => {
    const { document } = await compile(flow);
    const { diagram, weights } = document.nodes;
    expect(weights.type).toBe('display.bar');
    expect(diagram.bindings.weights).toBe(weights.bindings.data);
    const values = resolveNodeProps(diagram, document.variables).weights as number[];
    expect(values[0]).toBeCloseTo(Math.exp(1) / (Math.exp(1) + 1 + Math.exp(-0.5)));
    document.variables.score2.value = 12;
    const next = recomputeDocument(document).document;
    const changed = resolveNodeProps(diagram, next.variables).weights as number[];
    expect(changed[2]).toBeGreaterThan(0.98);
    expect(changed.reduce((a, b) => a + b)).toBeCloseTo(1);
    expect(resolveNodeProps(weights, next.variables).data).toEqual(flow.labels.map((x, i) => ({ x, y: changed[i] })));
  });
  it('rejects ambiguous or incomplete descriptions before creating a document', async () => {
    await expect(compile({ ...flow, scores: [1, 2] })).rejects.toMatchObject({ code: 'INVALID_DRAWING' });
    await expect(compile({ ...mapping, sourceVectors: ['a'] })).rejects.toMatchObject({ code: 'INVALID_DRAWING' });
    await expect(compileIntent({ version: 1, title: 'Mixed', drawing: flow, views: [] })).rejects.toMatchObject({ code: 'INTENT_AMBIGUOUS_CONTENT' });
  });
});
