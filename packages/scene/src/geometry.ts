import type { Camera, RcpDocument, RcpEdge, RcpNode } from '@rcp/protocol';
import { applyMatrix, boundsOf, invert, rectCorners, worldBounds, worldCorners, worldMatrix, type Matrix2D, type Point, type Rect } from './matrix';
import { routeAnchored } from '@rcp/layout';

export function clampScale(scale: number): number {
  return Math.min(8, Math.max(0.05, scale));
}

export function worldToScreen(camera: Camera, p: Point): Point {
  return { x: p.x * camera.scale + camera.tx, y: p.y * camera.scale + camera.ty };
}

export function screenToWorld(camera: Camera, p: Point): Point {
  return { x: (p.x - camera.tx) / camera.scale, y: (p.y - camera.ty) / camera.scale };
}

export function zoomAtPoint(camera: Camera, screenPoint: Point, factor: number): Camera {
  const before = screenToWorld(camera, screenPoint);
  const scale = clampScale(camera.scale * factor);
  return { scale, tx: screenPoint.x - before.x * scale, ty: screenPoint.y - before.y * scale };
}

export function fitBounds(bounds: Rect, viewport: { width: number; height: number }, padding = 64): Camera {
  const scale = clampScale(Math.min(
    (viewport.width - padding * 2) / Math.max(bounds.width, 1),
    (viewport.height - padding * 2) / Math.max(bounds.height, 1),
  ));
  return {
    scale,
    tx: viewport.width / 2 - (bounds.x + bounds.width / 2) * scale,
    ty: viewport.height / 2 - (bounds.y + bounds.height / 2) * scale,
  };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return !(a.x + a.width < b.x || b.x + b.width < a.x || a.y + a.height < b.y || b.y + b.height < a.y);
}

export function rectContains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

export function pointInConvexPolygon(p: Point, poly: Point[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(cross) < 1e-9) continue;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export interface ScenePort {
  id: string;
  direction: 'in' | 'out' | 'bidirectional';
  side?: 'top' | 'right' | 'bottom' | 'left' | 'auto';
  offset?: number;
}

export interface EdgeGeometryInput {
  sourceRect: Rect;
  sourcePort: ScenePort;
  sourceWorldMatrix: Matrix2D;
  targetRect: Rect;
  targetPort: ScenePort;
  targetWorldMatrix: Matrix2D;
  routing: 'bezier' | 'orthogonal' | 'straight';
  lane?: number;
}

export interface EdgeGeometry {
  start: Point;
  end: Point;
  path: string;
  labelPoint: Point;
  bounds: Rect;
  samples: Point[];
  warning?: string;
}

function anchor(rect: Rect, port: ScenePort, matrix: Matrix2D): { point: Point; normal: Point } {
  const side = !port.side || port.side === 'auto' ? (port.direction === 'in' ? 'left' : 'right') : port.side;
  const t = Math.max(0, Math.min(1, (port.offset ?? 0.5)));
  const x = rect.x, y = rect.y, w = rect.width, h = rect.height;
  const p = side === 'left' ? { x, y: y + h * t } : side === 'right' ? { x: x + w, y: y + h * t }
    : side === 'top' ? { x: x + w * t, y } : { x: x + w * t, y: y + h };
  const n = side === 'left' ? { x: -1, y: 0 } : side === 'right' ? { x: 1, y: 0 }
    : side === 'top' ? { x: 0, y: -1 } : { x: 0, y: 1 };
  const inv = invert(matrix);
  const nx = inv[0] * n.x + inv[1] * n.y, ny = inv[2] * n.x + inv[3] * n.y;
  const length = Math.hypot(nx, ny) || 1;
  return { point: applyMatrix(matrix, p), normal: { x: nx / length, y: ny / length } };
}

const extend = (p: Point, n: Point, d: number): Point => ({ x: p.x + n.x * d, y: p.y + n.y * d });
function bezierPoint(pts: [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return { x: pts.reduce((v, p, i) => v + p.x * w[i], 0), y: pts.reduce((v, p, i) => v + p.y * w[i], 0) };
}

/** Geometry is derived from port topology and world transforms on every change. */
export function computeEdgeGeometry(input: EdgeGeometryInput): EdgeGeometry {
  const s = anchor(input.sourceRect, input.sourcePort, input.sourceWorldMatrix);
  const t = anchor(input.targetRect, input.targetPort, input.targetWorldMatrix);
  const start = s.point, end = t.point;
  if (![start.x, start.y, end.x, end.y, s.normal.x, s.normal.y, t.normal.x, t.normal.y].every(Number.isFinite)) {
    throw new Error('Edge geometry requires finite coordinates');
  }
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  const lane = Number.isFinite(input.lane) ? input.lane! : 0;
  const reach = Math.max(24, Math.min(160, distance * 0.42)) + Math.abs(lane);
  const c1 = extend(start, s.normal, reach), c2 = extend(end, t.normal, reach);
  if (input.routing === 'straight') {
    const samples = [start, end];
    return { start, end, path: `M ${start.x} ${start.y} L ${end.x} ${end.y}`,
      labelPoint: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, bounds: boundsOf(samples), samples };
  }
  const forward = (end.x - start.x) * s.normal.x + (end.y - start.y) * s.normal.y;
  const approach = (start.x - end.x) * t.normal.x + (start.y - end.y) * t.normal.y;
  if (input.routing === 'bezier' && (forward < 0 || approach < 0)) {
    const horizontal = Math.abs(s.normal.x) >= Math.abs(s.normal.y);
    const sourceCorners = rectCorners(input.sourceRect).map(p => applyMatrix(input.sourceWorldMatrix, p));
    const targetCorners = rectCorners(input.targetRect).map(p => applyMatrix(input.targetWorldMatrix, p));
    const box = boundsOf([...sourceCorners, ...targetCorners]);
    const detour = horizontal ? box.y - 24 - Math.abs(lane) : box.x - 24 - Math.abs(lane);
    const a = extend(start, s.normal, 20), b = extend(end, t.normal, 20);
    const points = horizontal ? [start, a, { x: a.x, y: detour }, { x: b.x, y: detour }, b, end]
      : [start, a, { x: detour, y: a.y }, { x: detour, y: b.y }, b, end];
    return { start, end, path: 'M ' + points.map(p => `${p.x} ${p.y}`).join(' L '),
      labelPoint: horizontal ? { x: (a.x + b.x) / 2, y: detour } : { x: detour, y: (a.y + b.y) / 2 },
      bounds: boundsOf(points), samples: points };
  }
  if (input.routing === 'orthogonal') {
    const horizontal = Math.abs(s.normal.x) >= Math.abs(s.normal.y);
    const mid = horizontal ? (c1.x + c2.x) / 2 + lane : (c1.y + c2.y) / 2 + lane;
    const points = horizontal
      ? [start, c1, { x: mid, y: c1.y }, { x: mid, y: c2.y }, c2, end]
      : [start, c1, { x: c1.x, y: mid }, { x: c2.x, y: mid }, c2, end];
    return { start, end, path: 'M ' + points.map(p => `${p.x} ${p.y}`).join(' L '),
      labelPoint: horizontal ? { x: mid, y: (c1.y + c2.y) / 2 } : { x: (c1.x + c2.x) / 2, y: mid },
      bounds: boundsOf(points), samples: points };
  }
  if (lane !== 0) {
    const length = distance || 1;
    const normal = { x: -(end.y - start.y) / length, y: (end.x - start.x) / length };
    const mid = extend({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, normal, lane);
    const tangent = { x: (end.x - start.x) / length * reach / 3, y: (end.y - start.y) / length * reach / 3 };
    const before = { x: mid.x - tangent.x, y: mid.y - tangent.y };
    const after = { x: mid.x + tangent.x, y: mid.y + tangent.y };
    const first: [Point, Point, Point, Point] = [start, c1, before, mid];
    const second: [Point, Point, Point, Point] = [mid, after, c2, end];
    return { start, end, path: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${before.x} ${before.y}, ${mid.x} ${mid.y} C ${after.x} ${after.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
      labelPoint: mid, bounds: boundsOf([...first, ...second]),
      samples: [...Array.from({ length: 17 }, (_, i) => bezierPoint(first, i / 16)),
        ...Array.from({ length: 16 }, (_, i) => bezierPoint(second, (i + 1) / 16))] };
  }
  const controls: [Point, Point, Point, Point] = [start, c1, c2, end];
  return { start, end, path: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
    labelPoint: bezierPoint(controls, 0.5), bounds: boundsOf(controls),
    samples: Array.from({ length: 33 }, (_, i) => bezierPoint(controls, i / 32)) };
}

const defaultPort = (id: string, direction: 'in' | 'out'): ScenePort => ({ id, direction, side: 'auto' });
export function portWorldPosition(node: RcpNode, nodes: Record<string, RcpNode>, portId: string, direction: 'in' | 'out', ports?: (type: string) => ScenePort[] | undefined, toward?: Point): Point {
  const matrix = worldMatrix(node, nodes);
  const port = ports?.(node.type)?.find(p => p.id === portId) ?? defaultPort(portId, direction);
  const center = applyMatrix(matrix, { x: node.transform.width / 2, y: node.transform.height / 2 });
  return anchor({ x: 0, y: 0, width: node.transform.width, height: node.transform.height },
    resolvePort(port, matrix, toward ? toward.x - center.x : 0, toward ? toward.y - center.y : 0), matrix).point;
}

export function resolvePort(port: ScenePort, matrix: Matrix2D, dx: number, dy: number): ScenePort {
  if (port.side && port.side !== 'auto') return port;
  if (!dx && !dy) return { ...port, side: port.direction === 'in' ? 'left' : 'right' };
  const inv = invert(matrix);
  const x = inv[0] * dx + inv[2] * dy, y = inv[1] * dx + inv[3] * dy;
  return { ...port, side: Math.abs(x) >= Math.abs(y) ? (x >= 0 ? 'right' : 'left') : (y >= 0 ? 'bottom' : 'top') };
}

function intersectsRect(a: Point, b: Point, r: Rect): boolean {
  let lo = 0, hi = 1;
  for (const [p, d, min, max] of [[a.x, b.x - a.x, r.x + 0.01, r.x + r.width - 0.01], [a.y, b.y - a.y, r.y + 0.01, r.y + r.height - 0.01]]) {
    if (Math.abs(d) < 1e-9) { if (p <= min || p >= max) return false; }
    else { const x = (min - p) / d, y = (max - p) / d; lo = Math.max(lo, Math.min(x, y)); hi = Math.min(hi, Math.max(x, y)); }
  }
  return hi > lo;
}

function escapeBounds(p: Point, n: Point, r: Rect): Point {
  const tx = n.x > 1e-9 ? (r.x + r.width - p.x) / n.x : n.x < -1e-9 ? (r.x - p.x) / n.x : Infinity;
  const ty = n.y > 1e-9 ? (r.y + r.height - p.y) / n.y : n.y < -1e-9 ? (r.y - p.y) / n.y : Infinity;
  return extend(p, n, Math.max(0, Math.min(tx, ty)) + 20);
}

export function geometryForEdge(edge: RcpEdge, nodes: Record<string, RcpNode>, ports?: (type: string) => ScenePort[] | undefined, laneOffset = 0, fast = false): EdgeGeometry | null {
  const src = nodes[edge.source.nodeId], dst = nodes[edge.target.nodeId];
  if (!src || !dst) return null;
  const rect = (n: RcpNode): Rect => ({ x: 0, y: 0, width: n.transform.width, height: n.transform.height });
  const routing = edge.props.routing;
  const sm = worldMatrix(src, nodes), tm = worldMatrix(dst, nodes);
  const sc = applyMatrix(sm, { x: src.transform.width / 2, y: src.transform.height / 2 });
  const tc = applyMatrix(tm, { x: dst.transform.width / 2, y: dst.transform.height / 2 });
  const sp = ports?.(src.type)?.find(p => p.id === edge.source.portId) ?? defaultPort(edge.source.portId, 'out');
  const tp = ports?.(dst.type)?.find(p => p.id === edge.target.portId) ?? defaultPort(edge.target.portId, 'in');
  const sourcePort = resolvePort(sp, sm, tc.x - sc.x, tc.y - sc.y), targetPort = resolvePort(tp, tm, sc.x - tc.x, sc.y - tc.y);
  const input: EdgeGeometryInput = {
    sourceRect: rect(src), targetRect: rect(dst),
    sourcePort, targetPort,
    sourceWorldMatrix: sm, targetWorldMatrix: tm,
    routing: routing === 'straight' || routing === 'orthogonal' ? routing : 'bezier',
    lane: laneOffset + (typeof edge.props.lane === 'number' ? edge.props.lane : 0),
  };
  const direct = computeEdgeGeometry(input);
  if (fast || src.id === dst.id) return direct;
  const ancestors = new Set<string>();
  for (const node of [src, dst]) {
    let parent = node.parentId;
    while (parent && !ancestors.has(parent)) { ancestors.add(parent); parent = nodes[parent]?.parentId ?? null; }
  }
  const others = Object.values(nodes).filter(n => !n.hidden && n.id !== src.id && n.id !== dst.id && !ancestors.has(n.id) && !['primitive.group', 'primitive.frame'].includes(n.type)).map(n => worldBounds(n, nodes));
  const sr = worldBounds(src, nodes), tr = worldBounds(dst, nodes);
  const sa = anchor(input.sourceRect, sourcePort, sm), ta = anchor(input.targetRect, targetPort, tm);
  const blockers = [...others, sr, tr];
  const hit = direct.samples.slice(1).some((p, i) => blockers.some(r => intersectsRect(direct.samples[i], p, r)));
  if (!hit) return direct;
  const a = escapeBounds(sa.point, sa.normal, sr), b = escapeBounds(ta.point, ta.normal, tr);
  const leadBlocked = intersectsRect(sa.point, a, tr) || intersectsRect(ta.point, b, sr)
    || others.some(r => intersectsRect(sa.point, a, r) || intersectsRect(ta.point, b, r));
  const points = leadBlocked ? null : routeAnchored({ start: sa.point, end: ta.point, startStub: a, endStub: b, obstacles: blockers });
  if (!points) return { ...direct, warning: '无法找到避障路径' };
  let length = 0;
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  const half = lengths.reduce((sum, v) => sum + v, 0) / 2;
  let labelPoint = points[0];
  for (let i = 0; i < lengths.length; i++) { if (length + lengths[i] >= half) { const t = (half - length) / (lengths[i] || 1); labelPoint = { x: points[i].x + t * (points[i + 1].x - points[i].x), y: points[i].y + t * (points[i + 1].y - points[i].y) }; break; } length += lengths[i]; }
  return { start: points[0], end: points[points.length - 1], path: 'M ' + points.map(p => `${p.x} ${p.y}`).join(' L '), samples: points, bounds: boundsOf(points), labelPoint };
}

/** Stable offsets separate edges sharing the same pair of ports. */
export function computeEdgeLanes(edges: Record<string, RcpEdge>): Map<string, number> {
  const groups = new Map<string, string[]>();
  for (const edge of Object.values(edges)) {
    const key = JSON.stringify([edge.source.nodeId, edge.source.portId, edge.target.nodeId, edge.target.portId]);
    const group = groups.get(key) ?? [];
    group.push(edge.id); groups.set(key, group);
  }
  const result = new Map<string, number>();
  for (const ids of groups.values()) if (ids.length > 1) {
    ids.sort().forEach((id, i) => result.set(id, (i - (ids.length - 1) / 2) * 12));
  }
  return result;
}

// Legacy route points remain serializable for layout inspection. Rendering always uses topology.
export function edgeRoutePoints(edge: RcpEdge): Point[] | null {
  const route = edge.props?.route;
  if (!route || typeof route !== 'object' || Array.isArray(route)) return null;
  const raw = (route as Record<string, unknown>).points;
  if (!Array.isArray(raw)) return null;
  const pts = raw.filter((p): p is number[] => Array.isArray(p) && p.length >= 2 &&
    typeof p[0] === 'number' && typeof p[1] === 'number' && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map(p => ({ x: p[0], y: p[1] }));
  return pts.length >= 2 ? pts : null;
}

export function edgeControlPoints(edge: RcpEdge, nodes: Record<string, RcpNode>): [Point, Point, Point, Point] {
  const g = geometryForEdge(edge, nodes);
  if (!g) return [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
  return [g.start, g.samples[8] ?? g.start, g.samples[24] ?? g.end, g.end];
}

export function distanceToEdge(edge: RcpEdge, nodes: Record<string, RcpNode>, worldPoint: Point, ports?: (type: string) => ScenePort[] | undefined, laneOffset = 0): number {
  const g = geometryForEdge(edge, nodes, ports, laneOffset);
  if (!g) return Infinity;
  let min = Infinity;
  for (let i = 1; i < g.samples.length; i++) min = Math.min(min, distanceToSegment(worldPoint, g.samples[i - 1], g.samples[i]));
  return min;
}

export function documentBounds(doc: RcpDocument): Rect {
  const rects = Object.values(doc.nodes).filter(n => !n.hidden).map(n => worldBounds(n, doc.nodes));
  if (!rects.length) return { x: 0, y: 0, width: 0, height: 0 };
  return boundsOf(rects.flatMap(r => rectCorners(r)));
}

export function visibleBounds(camera: Camera, viewport: { width: number; height: number }): Rect {
  const tl = screenToWorld(camera, { x: 0, y: 0 });
  const br = screenToWorld(camera, { x: viewport.width, y: viewport.height });
  return { x: tl.x, y: tl.y, width: br.x - tl.x, height: br.y - tl.y };
}

export function svgPathFromEdge(edge: RcpEdge, nodes: Record<string, RcpNode>): string {
  return geometryForEdge(edge, nodes)?.path ?? '';
}

export function edgeBounds(edge: RcpEdge, nodes: Record<string, RcpNode>): Rect {
  return geometryForEdge(edge, nodes)?.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
}

export function worldPolygonOf(node: RcpNode, nodes: Record<string, RcpNode>): Point[] {
  return worldCorners(node, nodes);
}
