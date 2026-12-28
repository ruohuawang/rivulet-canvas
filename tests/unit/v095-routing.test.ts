import { describe, expect, it } from 'vitest';
import { createEmptyDocument, type RcpNode, type RcpEdge } from '@rcp/protocol';
import { applyMatrix, computeEdgeGeometry, distanceToEdge, geometryForEdge, IDENTITY, portWorldPosition, resolvePort } from '@rcp/scene';

function node(id: string, x: number, y: number, parentId: string | null = null): RcpNode {
  return { id, type: 'primitive.rect', componentVersion: 1, parentId,
    transform: { x, y, width: 100, height: 60, rotation: 0 }, z: 0, locked: false,
    hidden: false, props: {}, style: {}, bindings: {}, sourceIds: [] };
}
const edge: RcpEdge = { id: 'e', source: { nodeId: 'a', portId: 'out' },
  target: { nodeId: 'b', portId: 'in' }, kind: 'visual', props: { routing: 'straight' } };
const ports = () => [{ id: 'out', direction: 'out' as const, side: 'right' as const, offset: .25 },
  { id: 'in', direction: 'in' as const, side: 'left' as const, offset: .75 }];
describe('V0.9.5 topology routing', () => {
  it('reroutes around an inserted obstacle and updates hit testing as nodes move in either direction', () => {
    const doc = createEmptyDocument('route');
    doc.nodes = { a: node('a', 0, 0), b: node('b', 500, 0), c: node('c', 230, -10) };
    const first = geometryForEdge(edge, doc.nodes, ports)!;
    expect(first.warning).toBeUndefined();
    expect(first.start).toEqual({ x: 100, y: 15 });
    expect(first.end).toEqual({ x: 500, y: 45 });
    expect(first.samples.some(p => p.y < -10 || p.y > 50)).toBe(true);
    for (const p of first.samples) expect(distanceToEdge(edge, doc.nodes, p, ports)).toBeLessThan(1e-5);
    doc.nodes.c.transform.y = 200;
    const second = geometryForEdge(edge, doc.nodes, ports)!;
    expect(second.path).not.toBe(first.path);
    doc.nodes.a.transform.x = -120;
    expect(geometryForEdge(edge, doc.nodes, ports)!.start.x).toBe(-20);
    doc.nodes.c.transform.y = -10;
    expect(geometryForEdge(edge, doc.nodes, ports)!.warning).toBeUndefined();
  });
  it('uses actual port offsets and inverse transforms for nested rotated auto ports', () => {
    const doc = createEmptyDocument('nested');
    doc.nodes = { p: node('p', 30, 40), a: node('a', 20, 10, 'p'), b: node('b', 500, 200) };
    doc.nodes.p.transform.rotation = 65; doc.nodes.a.transform.rotation = -20;
    const g = geometryForEdge(edge, doc.nodes, ports)!;
    const p = portWorldPosition(doc.nodes.a, doc.nodes, 'out', 'out', ports);
    expect(g.start.x).toBeCloseTo(p.x); expect(g.start.y).toBeCloseTo(p.y);
    const m = [2, 1, .5, 3, 20, 30] as const;
    expect(resolvePort({ id: 'out', direction: 'out', side: 'auto' }, m, 2, 2).side).toBe('right');
    const t = computeEdgeGeometry({ sourceRect: { x: 0, y: 0, width: 100, height: 60 },
      targetRect: { x: 0, y: 0, width: 100, height: 60 }, sourcePort: ports()[0], targetPort: ports()[1],
      sourceWorldMatrix: m, targetWorldMatrix: [1, 0, 0, 1, 600, 0], routing: 'straight' });
    expect(t.start).toEqual(applyMatrix(m, { x: 100, y: 15 }));
    expect(computeEdgeGeometry({ sourceRect: { x: 0, y: 0, width: 10, height: 10 },
      targetRect: { x: 0, y: 0, width: 10, height: 10 }, sourcePort: ports()[0], targetPort: ports()[1],
      sourceWorldMatrix: IDENTITY, targetWorldMatrix: [1, 0, 0, 1, 50, 0], routing: 'straight' }).end.x).toBe(50);
  });
});
