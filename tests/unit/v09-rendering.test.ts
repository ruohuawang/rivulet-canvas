import { describe, expect, it } from 'vitest';
import { computeEdgeGeometry, computeEdgeLanes, geometryForEdge, IDENTITY, worldMatrix, applyMatrix, computeReparentTransform } from '@rcp/scene';
import { createEmptyDocument, type RcpNode, type RcpEdge } from '@rcp/protocol';
import { rendererFor, contentBlock } from '@rcp/components';
import { mapFlowGraph, flowMoveOperations } from '@rcp/adapter-react-flow';

function node(id: string, x: number, y: number, parentId: string | null = null): RcpNode {
  return { id, type: 'primitive.rect', componentVersion: 1, parentId, transform: { x, y, width: 100, height: 60, rotation: 0 },
    z: 0, locked: false, hidden: false, props: { label: id }, style: {}, bindings: {}, sourceIds: [] };
}
const edge: RcpEdge = { id: 'e', source: { nodeId: 'a', portId: 'out' }, target: { nodeId: 'b', portId: 'in' }, kind: 'visual', props: { route: { points: [[999, 999], [1000, 999]] } } };
describe('v0.9 topology and presentation', () => {
  it('uses port anchors for straight, orthogonal and bezier routes', () => {
    for (const routing of ['straight', 'orthogonal', 'bezier'] as const) {
      const g = computeEdgeGeometry({ sourceRect: { x: 0, y: 0, width: 100, height: 60 },
        targetRect: { x: 0, y: 0, width: 100, height: 60 }, sourcePort: { id: 'out', direction: 'out', side: 'bottom' },
        targetPort: { id: 'in', direction: 'in', side: 'top' }, sourceWorldMatrix: IDENTITY,
        targetWorldMatrix: [1, 0, 0, 1, 0, 200], routing });
      expect(g.start).toEqual({ x: 50, y: 60 }); expect(g.end).toEqual({ x: 50, y: 200 });
      expect(g.samples[0]).toEqual(g.start); expect(g.samples.at(-1)).toEqual(g.end);
    }
  });
  it('updates endpoints on resize, rotation and ancestor movement, ignoring legacy absolute paths', () => {
    const doc = createEmptyDocument('topology');
    doc.nodes = { parent: node('parent', 10, 20), a: node('a', 30, 40, 'parent'), b: node('b', 400, 80) };
    doc.nodes.parent.transform.rotation = 90;
    const ports = () => [{ id: 'out', direction: 'out' as const, side: 'right' as const }, { id: 'in', direction: 'in' as const, side: 'left' as const }];
    const first = geometryForEdge(edge, doc.nodes, ports)!;
    expect(first.start.x).toBeCloseTo(-60); expect(first.start.y).toBeCloseTo(150);
    doc.nodes.parent.transform.x += 50; doc.nodes.a.transform.width += 20;
    const second = geometryForEdge(edge, doc.nodes, ports)!;
    expect(second.start.x).toBeCloseTo(-10); expect(second.start.y).toBeCloseTo(170);
    expect(geometryForEdge({ ...edge, props: {} }, doc.nodes, ports)?.path).toBe(second.path);
  });
  it('preserves full world transform when reparenting across rotated parents', () => {
    const doc = createEmptyDocument('reparent');
    doc.nodes = { p: node('p', 10, 20), q: node('q', 300, 100), a: node('a', 30, 40, 'p') };
    doc.nodes.p.transform.rotation = 45; doc.nodes.q.transform.rotation = -30;
    const before = worldMatrix(doc.nodes.a, doc.nodes);
    const local = computeReparentTransform(doc.nodes.a, doc.nodes, 'q');
    doc.nodes.a = { ...doc.nodes.a, parentId: 'q', transform: { ...doc.nodes.a.transform, ...local } };
    const after = worldMatrix(doc.nodes.a, doc.nodes);
    for (const p of [{ x: 0, y: 0 }, { x: 100, y: 60 }]) {
      expect(applyMatrix(after, p).x).toBeCloseTo(applyMatrix(before, p).x);
      expect(applyMatrix(after, p).y).toBeCloseTo(applyMatrix(before, p).y);
    }
  });
  it('separates parallel edges and rejects nonfinite geometry', () => {
    expect([...computeEdgeLanes({ e: edge, f: { ...edge, id: 'f' } }).values()]).toEqual([-6, 6]);
    expect(() => computeEdgeGeometry({ sourceRect: { x: NaN, y: 0, width: 10, height: 10 },
      targetRect: { x: 0, y: 0, width: 10, height: 10 }, sourcePort: { id: 'out', direction: 'out' },
      targetPort: { id: 'in', direction: 'in' }, sourceWorldMatrix: IDENTITY, targetWorldMatrix: IDENTITY, routing: 'bezier' })).toThrow();
  });
  it('dispatches compatible document blocks without changing canonical data', () => {
    expect(rendererFor(node('a', 0, 0))).toBe('scene');
    expect(contentBlock({ type: 'math', tex: 'x^2' }, 0)).toMatchObject({ kind: 'math', latex: 'x^2' });
    expect(contentBlock({ type: 'comparison', items: [{ title: 'A', value: 200 }] }, 1)).toMatchObject({ items: [{ value: 100 }] });
    expect(contentBlock({ type: 'unknown' }, 0)).toBeNull();
  });
  it('maps Flow edits to local RCP operations and keeps unrelated fields untouched', () => {
    const doc = createEmptyDocument('flow');
    doc.nodes = { p: node('p', 10, 20), a: node('a', 30, 40, 'p'), b: node('b', 400, 80) };
    doc.nodes.p.transform.rotation = 90; doc.edges.e = edge;
    const graph = mapFlowGraph(doc);
    const a = graph.nodes.find(n => n.id === 'a')!;
    const ops = flowMoveOperations(doc, [{ ...a, position: { x: a.position.x + 10, y: a.position.y } }]);
    expect(ops).toHaveLength(2);
    expect(ops.every(o => o.path.startsWith('/nodes/a/transform/'))).toBe(true);
    expect(graph.edges[0].sourceHandle).toBe('out'); expect(doc.nodes.a.props.label).toBe('a');
    expect(flowMoveOperations(doc, graph.nodes)).toEqual([]);
  });
});
