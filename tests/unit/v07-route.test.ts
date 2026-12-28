import { describe, expect, it } from 'vitest';
import { routeEdges } from '../../packages/layout/src/route';
import type { Point, Rect, RouteEdge, RouteInput, RouteNode, RoutedEdge } from '../../packages/layout/src/types';

const EPS = 1e-6;

function node(id: string, x: number, y: number, width = 100, height = 60): RouteNode {
  return { id, rect: { x, y, width, height } };
}

function onBoundary(p: Point, r: Rect): boolean {
  const inX = p.x >= r.x - EPS && p.x <= r.x + r.width + EPS;
  const inY = p.y >= r.y - EPS && p.y <= r.y + r.height + EPS;
  const onV = Math.abs(p.x - r.x) <= EPS || Math.abs(p.x - (r.x + r.width)) <= EPS;
  const onH = Math.abs(p.y - r.y) <= EPS || Math.abs(p.y - (r.y + r.height)) <= EPS;
  return (onV && inY) || (onH && inX);
}

/** True when the segment intersects the open interior of rect grown by `grow` on each side. */
function segHitsInterior(a: Point, b: Point, r: Rect, grow = 0): boolean {
  const x0 = r.x - grow;
  const y0 = r.y - grow;
  const x1 = r.x + r.width + grow;
  const y1 = r.y + r.height + grow;
  if (a.y === b.y) {
    if (!(a.y > y0 + EPS && a.y < y1 - EPS)) return false;
    return Math.min(Math.max(a.x, b.x), x1) - Math.max(Math.min(a.x, b.x), x0) > EPS;
  }
  if (a.x === b.x) {
    if (!(a.x > x0 + EPS && a.x < x1 - EPS)) return false;
    return Math.min(Math.max(a.y, b.y), y1) - Math.max(Math.min(a.y, b.y), y0) > EPS;
  }
  return false;
}

function assertPolyline(points: Point[]): void {
  expect(points.length).toBeGreaterThanOrEqual(2);
  for (const p of points) {
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
  }
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    expect(a.x === b.x || a.y === b.y).toBe(true);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThan(EPS);
  }
}

function assertRoutedValid(edge: RoutedEdge, sRect: Rect, tRect: Rect, unrelated: { rect: Rect; clearance?: number }[]): void {
  expect(edge.routed).toBe(true);
  expect(edge.warnings).toEqual([]);
  assertPolyline(edge.points);
  const first = edge.points[0];
  const last = edge.points[edge.points.length - 1];
  expect(onBoundary(first, sRect)).toBe(true);
  expect(onBoundary(last, tRect)).toBe(true);

  // First / last segments are perpendicular to the chosen side.
  const second = edge.points[1];
  const beforeLast = edge.points[edge.points.length - 2];
  if (edge.sourceSide === 'left' || edge.sourceSide === 'right') expect(second.y).toBeCloseTo(first.y, 9);
  else expect(second.x).toBeCloseTo(first.x, 9);
  if (edge.targetSide === 'left' || edge.targetSide === 'right') expect(beforeLast.y).toBeCloseTo(last.y, 9);
  else expect(beforeLast.x).toBeCloseTo(last.x, 9);
  expect(Math.hypot(last.x - beforeLast.x, last.y - beforeLast.y)).toBeGreaterThanOrEqual(12 - EPS);

  for (let i = 0; i + 1 < edge.points.length; i++) {
    for (const o of unrelated) {
      expect(segHitsInterior(edge.points[i], edge.points[i + 1], o.rect, o.clearance ?? 8)).toBe(false);
    }
  }
}

describe('v07 orthogonal router', () => {
  it('1. routes A→C around B sitting directly between them', () => {
    const A = node('A', 0, 0);
    const B = node('B', 160, 0);
    const C = node('C', 320, 0);
    const input: RouteInput = {
      nodes: [A, B, C],
      edges: [{ id: 'e1', source: { nodeId: 'A' }, target: { nodeId: 'C' } }],
    };
    const res = routeEdges(input);
    const edge = res.edges.e1;
    expect(res.warnings).toEqual([]);
    assertRoutedValid(edge, A.rect, C.rect, [{ rect: B.rect, clearance: 8 }]);

    // Must not be the naive straight line through B.
    expect(edge.points.every((p) => Math.abs(p.y - 30) < EPS)).toBe(false);
    expect(edge.points.length).toBeGreaterThan(2);
    expect(edge.sourceSide).toBe('right');
    expect(edge.targetSide).toBe('left');
  });

  it('2. treats group rects listed in groupIds as non-obstacles', () => {
    const A = node('A', 0, 0);
    const C = node('C', 320, 0);
    const groupNode: RouteNode = { id: 'grp', rect: { x: 120, y: -40, width: 180, height: 140 }, group: 'grp' };
    const res = routeEdges({
      nodes: [A, C, groupNode],
      groupIds: ['grp'],
      edges: [{ id: 'e1', source: { nodeId: 'A' }, target: { nodeId: 'C' } }],
    });
    const edge = res.edges.e1;
    expect(edge.routed).toBe(true);
    expect(edge.warnings).toEqual([]);
    assertPolyline(edge.points);
    // Straight line crosses the group rectangle freely.
    expect(edge.points).toEqual([
      { x: 100, y: 30 },
      { x: 320, y: 30 },
    ]);
    // The straight route passes through the group rectangle (groups are never obstacles).
    let crossesGroup = false;
    for (let i = 0; i + 1 < edge.points.length; i++) {
      if (segHitsInterior(edge.points[i], edge.points[i + 1], groupNode.rect, 0)) crossesGroup = true;
    }
    expect(crossesGroup).toBe(true);
  });

  it('3. changes the path when obstacle B moves off the straight line', () => {
    const A = node('A', 0, 0);
    const C = node('C', 320, 0);
    const edge: RouteEdge = { id: 'e1', source: { nodeId: 'A' }, target: { nodeId: 'C' } };

    const between = routeEdges({ nodes: [A, C, node('B', 160, 0)], edges: [edge] });
    const moved = routeEdges({ nodes: [A, C, node('B', 160, 200)], edges: [edge] });

    expect(between.edges.e1.routed).toBe(true);
    expect(moved.edges.e1.routed).toBe(true);
    expect(JSON.stringify(between.edges.e1.points)).not.toBe(JSON.stringify(moved.edges.e1.points));
    expect(moved.edges.e1.points).toEqual([
      { x: 100, y: 30 },
      { x: 320, y: 30 },
    ]);
  });

  it('4. routes in world coordinates with negative, offset and scaled positions', () => {
    const edge: RouteEdge = { id: 'e1', source: { nodeId: 'A' }, target: { nodeId: 'C' } };

    // Negative / offset coordinates.
    const A1 = node('A', -640, -320, 120, 80);
    const B1 = node('B', -360, -340, 140, 120);
    const C1 = node('C', -120, -300, 120, 80);
    const r1 = routeEdges({ nodes: [A1, B1, C1], edges: [edge] });
    assertRoutedValid(r1.edges.e1, A1.rect, C1.rect, [{ rect: B1.rect, clearance: 8 }]);
    expect(r1.edges.e1.points.length).toBeGreaterThan(2);

    // Scaled + fractional coordinates.
    const A2 = node('A', 12.5, -7.25, 250, 150);
    const B2 = node('B', 400, -7.25, 250, 150);
    const C2 = node('C', 787.5, -7.25, 250, 150);
    const r2 = routeEdges({ nodes: [A2, B2, C2], edges: [edge] });
    assertRoutedValid(r2.edges.e1, A2.rect, C2.rect, [{ rect: B2.rect, clearance: 8 }]);
    expect(r2.edges.e1.points.every((p) => Math.abs(p.y - 67.75) < EPS)).toBe(false);
  });

  it('5. separates multi-edges, routes backward edges around obstacles and loops self-edges', () => {
    const A = node('A', 0, 0);
    const B = node('B', 260, 0);
    const D = node('D', 520, 0);
    const edges: RouteEdge[] = [
      { id: 'e1', source: { nodeId: 'A' }, target: { nodeId: 'B' } },
      { id: 'e2', source: { nodeId: 'A' }, target: { nodeId: 'B' } },
      { id: 'e3', source: { nodeId: 'B' }, target: { nodeId: 'A' } },
      { id: 'e4', source: { nodeId: 'D' }, target: { nodeId: 'A' } },
      { id: 'e5', source: { nodeId: 'B' }, target: { nodeId: 'B' } },
    ];
    const res = routeEdges({ nodes: [A, B, D], edges });

    // Multi-edges: distinct ports and distinct points.
    const e1 = res.edges.e1;
    const e2 = res.edges.e2;
    assertRoutedValid(e1, A.rect, B.rect, [{ rect: D.rect, clearance: 8 }]);
    assertRoutedValid(e2, A.rect, B.rect, [{ rect: D.rect, clearance: 8 }]);
    expect(e1.points[0].y).not.toBeCloseTo(e2.points[0].y, 3);
    expect(e1.points[e1.points.length - 1].y).not.toBeCloseTo(e2.points[e2.points.length - 1].y, 3);
    expect(JSON.stringify(e1.points)).not.toBe(JSON.stringify(e2.points));

    // Backward edge B→A (target left of source).
    const e3 = res.edges.e3;
    assertRoutedValid(e3, B.rect, A.rect, [{ rect: D.rect, clearance: 8 }]);
    expect(e3.sourceSide).toBe('left');
    expect(e3.targetSide).toBe('right');

    // Backward edge D→A must detour around B.
    const e4 = res.edges.e4;
    assertRoutedValid(e4, D.rect, A.rect, [{ rect: B.rect, clearance: 8 }]);
    expect(e4.sourceSide).toBe('left');
    expect(e4.targetSide).toBe('right');
    expect(e4.points.length).toBeGreaterThan(2);

    // Self-loop on B: small rectangular loop outside the right side.
    const e5 = res.edges.e5;
    expect(e5.routed).toBe(true);
    expect(e5.warnings).toEqual([]);
    assertPolyline(e5.points);
    expect(e5.sourceSide).toBe('right');
    expect(e5.targetSide).toBe('right');
    expect(e5.points.length).toBeGreaterThanOrEqual(4);
    expect(onBoundary(e5.points[0], B.rect)).toBe(true);
    expect(onBoundary(e5.points[e5.points.length - 1], B.rect)).toBe(true);
    for (let i = 0; i + 1 < e5.points.length; i++) {
      expect(segHitsInterior(e5.points[i], e5.points[i + 1], B.rect, 0)).toBe(false);
      expect(segHitsInterior(e5.points[i], e5.points[i + 1], D.rect, 8)).toBe(false);
    }
    // Loop lies to the right of B.
    expect(e5.points.every((p) => p.x >= B.rect.x + B.rect.width - EPS)).toBe(true);
  });

  it('6. reports NO_ROUTE with a fallback elbow when the target is enclosed', () => {
    const A = node('A', 0, 0);
    const C = node('C', 320, 0);
    const ring: RouteNode[] = [
      node('top', 300, -80, 140, 70),
      node('bottom', 300, 70, 140, 70),
      node('left', 230, -20, 60, 100),
      node('right', 450, -20, 60, 100),
    ];
    const res = routeEdges({
      nodes: [A, C, ...ring],
      edges: [{ id: 'e1', source: { nodeId: 'A' }, target: { nodeId: 'C' } }],
    });
    const edge = res.edges.e1;
    expect(edge.routed).toBe(false);
    expect(edge.points.length).toBeGreaterThanOrEqual(2);
    assertPolyline(edge.points);
    expect(onBoundary(edge.points[0], A.rect)).toBe(true);
    expect(onBoundary(edge.points[edge.points.length - 1], C.rect)).toBe(true);
    expect(edge.warnings).toHaveLength(1);
    expect(edge.warnings[0].code).toBe('NO_ROUTE');
    expect(edge.warnings[0].severity).toBe('warning');
    expect(edge.warnings[0].path).toBe('/edges/e1');
    expect(edge.warnings[0].message).toContain('No obstacle-free route from "A" to "C"');
    expect(res.warnings).toEqual(edge.warnings);
  });

  it('7. keeps manual / locked edge points untouched with routed false and no warnings', () => {
    const A = node('A', 0, 0);
    const B = node('B', 160, 0);
    const C = node('C', 320, 0);
    const manual: Point[] = [
      { x: 100, y: 30 },
      { x: 210, y: 30 },
      { x: 210, y: 120 },
      { x: 320, y: 120 },
    ];
    const manual2: Point[] = [
      { x: 100, y: 30 },
      { x: 150, y: 30 },
    ];
    const res = routeEdges({
      nodes: [A, B, C],
      edges: [
        { id: 'locked', source: { nodeId: 'A' }, target: { nodeId: 'C' }, locked: true, manualPoints: manual },
        { id: 'manual', source: { nodeId: 'A' }, target: { nodeId: 'C' }, manualPoints: manual2 },
      ],
    });

    const locked = res.edges.locked;
    expect(locked.points).toEqual(manual);
    expect(locked.points).not.toBe(manual);
    expect(locked.routed).toBe(false);
    expect(locked.warnings).toEqual([]);
    expect(locked.sourceSide).toBe('right');
    expect(locked.targetSide).toBe('left');

    const manualEdge = res.edges.manual;
    expect(manualEdge.points).toEqual(manual2);
    expect(manualEdge.routed).toBe(false);
    expect(manualEdge.warnings).toEqual([]);
    expect(manualEdge.sourceSide).toBe('right');
    expect(manualEdge.targetSide).toBe('left');

    expect(res.warnings).toEqual([]);
  });

  it('8. returns finite, orthogonal, duplicate-free polylines for every edge in a mixed graph', () => {
    const A = node('A', 0, 0);
    const B = node('B', 200, 0);
    const C = node('C', 400, 0);
    const D = node('D', 200, 150);
    const E = node('E', -200, 0);
    const nodes = [A, B, C, D, E];
    const edges: RouteEdge[] = [
      { id: 'ab1', source: { nodeId: 'A' }, target: { nodeId: 'B' } },
      { id: 'ab2', source: { nodeId: 'A' }, target: { nodeId: 'B' } },
      { id: 'bc', source: { nodeId: 'B' }, target: { nodeId: 'C' } },
      { id: 'ac', source: { nodeId: 'A' }, target: { nodeId: 'C' } },
      { id: 'ca', source: { nodeId: 'C' }, target: { nodeId: 'A' } },
      { id: 'db', source: { nodeId: 'D' }, target: { nodeId: 'B' } },
      { id: 'ae', source: { nodeId: 'A' }, target: { nodeId: 'E' } },
      { id: 'bb', source: { nodeId: 'B' }, target: { nodeId: 'B' } },
    ];
    const res = routeEdges({ nodes, edges });
    expect(res.warnings).toEqual([]);
    expect(Object.keys(res.edges).sort()).toEqual(edges.map((e) => e.id).sort());

    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const e of edges) {
      const r = res.edges[e.id];
      expect(r.id).toBe(e.id);
      expect(r.routed).toBe(true);
      assertPolyline(r.points);
      const s = byId.get(e.source.nodeId)!;
      const t = byId.get(e.target.nodeId)!;
      expect(onBoundary(r.points[0], s.rect)).toBe(true);
      expect(onBoundary(r.points[r.points.length - 1], t.rect)).toBe(true);
      const unrelated = nodes
        .filter((n) => n.id !== s.id && n.id !== t.id)
        .map((n) => ({ rect: n.rect, clearance: 8 }));
      for (let i = 0; i + 1 < r.points.length; i++) {
        for (const o of unrelated) {
          expect(segHitsInterior(r.points[i], r.points[i + 1], o.rect, o.clearance)).toBe(false);
        }
      }
    }
  });

  it('reports ROUTE_MISSING_NODE for edges referencing unknown nodes', () => {
    const A = node('A', 0, 0);
    const res = routeEdges({
      nodes: [A],
      edges: [
        { id: 'e1', source: { nodeId: 'A' }, target: { nodeId: 'ghost' } },
        { id: 'e2', source: { nodeId: 'nope' }, target: { nodeId: 'A' } },
      ],
    });
    for (const id of ['e1', 'e2']) {
      const r = res.edges[id];
      expect(r.routed).toBe(false);
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0].code).toBe('ROUTE_MISSING_NODE');
      expect(r.warnings[0].severity).toBe('warning');
      expect(r.warnings[0].path).toBe(`/edges/${id}`);
    }
    expect(res.warnings).toHaveLength(2);
    expect(res.warnings[0].message).toContain('ghost');
    expect(res.warnings[1].message).toContain('nope');
  });

  it('is deterministic for identical input', () => {
    const nodes = [node('A', 0, 0), node('B', 200, 0), node('C', 400, 0), node('D', 200, 150)];
    const edges: RouteEdge[] = [
      { id: 'e1', source: { nodeId: 'A' }, target: { nodeId: 'C' } },
      { id: 'e2', source: { nodeId: 'D' }, target: { nodeId: 'B' } },
      { id: 'e3', source: { nodeId: 'B' }, target: { nodeId: 'B' } },
    ];
    const input: RouteInput = { nodes, edges, clearance: 10 };
    const r1 = routeEdges(input);
    const r2 = routeEdges(input);
    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
  });
});
