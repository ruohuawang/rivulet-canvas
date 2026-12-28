import type { RcpNode } from '@rcp/protocol';

/** 2D affine matrix [a, b, c, d, e, f]: x' = a*x + c*y + e; y' = b*x + d*y + f. */
export type Matrix2D = readonly [number, number, number, number, number, number];
export const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0];
export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; width: number; height: number }

export function multiply(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export function invert(m: Matrix2D): Matrix2D {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) throw new Error('Singular affine matrix (zero determinant)');
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function applyMatrix(m: Matrix2D, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

export function translate(x: number, y: number): Matrix2D {
  return [1, 0, 0, 1, x, y];
}

export function rotateDeg(degrees: number): Matrix2D {
  const r = (degrees * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return [c, s, -s, c, 0, 0];
}

export function nodeLocalMatrix(node: RcpNode): Matrix2D {
  const { x, y, rotation } = node.transform;
  return multiply(translate(x, y), rotateDeg(rotation));
}

/** Accumulates parent affine transforms from root to the node's own transform. */
export function worldMatrix(node: RcpNode, nodes: Record<string, RcpNode>): Matrix2D {
  const chain: RcpNode[] = [];
  const seen = new Set<string>();
  let cur: RcpNode | undefined = node;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? nodes[cur.parentId] : undefined;
  }
  let m: Matrix2D = IDENTITY;
  for (const n of chain) m = multiply(m, nodeLocalMatrix(n));
  return m;
}

/** Keep only selected nodes that have no selected ancestor. */
export function selectionMoveRoots(ids: string[], nodes: Record<string, RcpNode>): string[] {
  const selected = new Set(ids.filter(id => !!nodes[id]));
  return [...selected].filter(id => {
    let parentId = nodes[id].parentId;
    const seen = new Set<string>();
    while (parentId && !seen.has(parentId)) {
      if (selected.has(parentId)) return false;
      seen.add(parentId);
      parentId = nodes[parentId]?.parentId ?? null;
    }
    return true;
  });
}

/** Prevent moving an ancestor when a locked descendant would move with it. */
export function movableSelectionRoots(ids: string[], nodes: Record<string, RcpNode>): string[] {
  const roots = selectionMoveRoots(ids.filter(id => nodes[id] && !nodes[id].locked), nodes);
  const blocked = new Set<string>();
  for (const node of Object.values(nodes)) {
    if (!node.locked) continue;
    let parentId = node.parentId;
    const seen = new Set<string>();
    while (parentId && !seen.has(parentId)) {
      blocked.add(parentId);
      seen.add(parentId);
      parentId = nodes[parentId]?.parentId ?? null;
    }
  }
  return roots.filter(id => !blocked.has(id));
}

/** Convert a world-space displacement into a node parent's local coordinate space. */
export function worldDeltaToParentLocal(parentId: string | null, nodes: Record<string, RcpNode>, dx: number, dy: number): { x: number; y: number } {
  if (!parentId || !nodes[parentId]) return { x: dx, y: dy };
  const inverse = invert(worldMatrix(nodes[parentId], nodes));
  return { x: inverse[0] * dx + inverse[2] * dy, y: inverse[1] * dx + inverse[3] * dy };
}

export function localToWorld(node: RcpNode, nodes: Record<string, RcpNode>, local: Point): Point {
  return applyMatrix(worldMatrix(node, nodes), local);
}

export function worldToLocal(node: RcpNode, nodes: Record<string, RcpNode>, world: Point): Point {
  return applyMatrix(invert(worldMatrix(node, nodes)), world);
}

export function rectCorners(r: Rect): [Point, Point, Point, Point] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
    { x: r.x, y: r.y + r.height },
  ];
}

export function worldCorners(node: RcpNode, nodes: Record<string, RcpNode>): [Point, Point, Point, Point] {
  const m = worldMatrix(node, nodes);
  return rectCorners({ x: 0, y: 0, width: node.transform.width, height: node.transform.height }).map(p => applyMatrix(m, p)) as [Point, Point, Point, Point];
}

export function boundsOf(corners: Point[]): Rect {
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export function worldBounds(node: RcpNode, nodes: Record<string, RcpNode>): Rect {
  return boundsOf(worldCorners(node, nodes));
}

/**
 * Computes new local x/y so that an object keeps the exact same world position
 * after being reparented from oldParentId to newParentId.
 */
export function computeReparentTransform(node: RcpNode, nodes: Record<string, RcpNode>, newParentId: string | null): { x: number; y: number; rotation: number } {
  const oldWorld = worldMatrix(node, nodes);
  const parent = newParentId && nodes[newParentId] ? worldMatrix(nodes[newParentId], nodes) : IDENTITY;
  const local = multiply(invert(parent), oldWorld);
  return { x: local[4], y: local[5], rotation: Math.atan2(local[1], local[0]) * 180 / Math.PI };
}
