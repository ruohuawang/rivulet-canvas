/**
 * V0.7 orthogonal edge router.
 *
 * Pure TypeScript, synchronous, no DOM / ELK dependency.
 *
 * Strategy:
 *  - For every edge, build a per-edge Hanan-style Manhattan grid from the
 *    expanded unrelated obstacle rects (plus the source/target rects as
 *    unexpanded blockers), midlines between obstacle coordinates and all
 *    candidate port / stub points.
 *  - Run A* over (x, y, direction) states from each feasible source port stub
 *    to the feasible target port stubs. Cost = length + bend penalty +
 *    crossing penalty against already routed edges + side-pair preference.
 *  - Every port is preceded/followed by a perpendicular stub of at least 16px
 *    so the first/last segment is perpendicular to the chosen side and the
 *    arrowhead has room.
 *  - Ports on the same side of the same node are distributed deterministically
 *    in the middle 50% of the side by edge order.
 *  - Manual / locked edges are returned untouched (routed: false).
 *  - Edges with no legal path fall back to a simple elbow + NO_ROUTE warning.
 */

import type {
  Diagnostic,
  Point,
  PortSide,
  Rect,
  RouteEdge,
  RouteInput,
  RouteNode,
  RouteResult,
  RoutedEdge,
} from './types';

const EPS = 1e-6;
const BEND_PENALTY = 24;
const CROSS_PENALTY = 40;
const DEFAULT_CLEARANCE = 8;
const MIN_STUB = 16;

/** Direction encoding used by A*: 0:+x, 1:-x, 2:+y (down), 3:-y (up). */
const OUT_DIR: Record<PortSide, number> = { right: 0, left: 1, bottom: 2, top: 3 };
const IN_DIR: Record<PortSide, number> = { right: 1, left: 0, bottom: 3, top: 2 };

/** Side preference order for source ports (matches the spec pair ordering). */
const SIDE_ORDER: PortSide[] = ['right', 'bottom', 'left', 'top'];

/**
 * Pair preference penalties. Preferred pairs rank in order
 * right→left (0), bottom→top (10), left→right (20), top→bottom (30);
 * mixed pairs are all more expensive (40+).
 */
const PAIR_PENALTY: Record<PortSide, Record<PortSide, number>> = {
  right: { left: 0, top: 40, bottom: 44, right: 48 },
  bottom: { top: 10, left: 40, right: 44, bottom: 48 },
  left: { right: 20, top: 40, bottom: 44, left: 48 },
  top: { bottom: 30, left: 40, right: 44, top: 48 },
};

interface Obstacle {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Seg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface AStarGoal {
  ix: number;
  iy: number;
  side: PortSide;
  inwardDir: number;
  penalty: number;
}

interface RouterContext {
  nodes: RouteNode[];
  groupSet: Set<string>;
  clearance: number;
  stubLen: number;
  routedSegments: Seg[];
}

function uniqueSorted(values: number[]): number[] {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}

function nearestIndex(arr: number[], value: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(arr[lo - 1] - value) < Math.abs(arr[lo] - value)) lo--;
  return lo;
}

function rectObstacle(rect: Rect, clearance: number): Obstacle {
  return {
    x0: rect.x - clearance,
    y0: rect.y - clearance,
    x1: rect.x + rect.width + clearance,
    y1: rect.y + rect.height + clearance,
  };
}

function rawObstacle(rect: Rect): Obstacle {
  return { x0: rect.x, y0: rect.y, x1: rect.x + rect.width, y1: rect.y + rect.height };
}

/** True when the axis-aligned segment intersects the open interior of the obstacle. */
function segmentHitsObstacle(ax: number, ay: number, bx: number, by: number, r: Obstacle): boolean {
  if (ay === by) {
    if (!(ay > r.y0 + EPS && ay < r.y1 - EPS)) return false;
    const x1 = ax < bx ? ax : bx;
    const x2 = ax < bx ? bx : ax;
    return Math.min(x2, r.x1) - Math.max(x1, r.x0) > EPS;
  }
  if (ax === bx) {
    if (!(ax > r.x0 + EPS && ax < r.x1 - EPS)) return false;
    const y1 = ay < by ? ay : by;
    const y2 = ay < by ? by : ay;
    return Math.min(y2, r.y1) - Math.max(y1, r.y0) > EPS;
  }
  // Defensive: non-orthogonal segments should never be produced; treat bbox overlap as a hit.
  const minx = Math.min(ax, bx);
  const maxx = Math.max(ax, bx);
  const miny = Math.min(ay, by);
  const maxy = Math.max(ay, by);
  return (
    Math.min(maxx, r.x1) - Math.max(minx, r.x0) > EPS &&
    Math.min(maxy, r.y1) - Math.max(miny, r.y0) > EPS
  );
}

function segmentClear(ax: number, ay: number, bx: number, by: number, obs: Obstacle[]): boolean {
  for (let i = 0; i < obs.length; i++) {
    if (segmentHitsObstacle(ax, ay, bx, by, obs[i])) return false;
  }
  return true;
}

function pathClear(points: Point[], obs: Obstacle[]): boolean {
  if (points.length < 2) return false;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a.x !== b.x && a.y !== b.y) return false;
    if (!segmentClear(a.x, a.y, b.x, b.y, obs)) return false;
  }
  return true;
}

function sidePortPoint(rect: Rect, side: PortSide, frac: number): Point {
  switch (side) {
    case 'right':
      return { x: rect.x + rect.width, y: rect.y + rect.height * frac };
    case 'left':
      return { x: rect.x, y: rect.y + rect.height * frac };
    case 'top':
      return { x: rect.x + rect.width * frac, y: rect.y };
    case 'bottom':
      return { x: rect.x + rect.width * frac, y: rect.y + rect.height };
  }
}

function stubPoint(port: Point, side: PortSide, length: number): Point {
  switch (side) {
    case 'right':
      return { x: port.x + length, y: port.y };
    case 'left':
      return { x: port.x - length, y: port.y };
    case 'top':
      return { x: port.x, y: port.y - length };
    case 'bottom':
      return { x: port.x, y: port.y + length };
  }
}

function sideFromTravel(dx: number, dy: number, fallback: PortSide): PortSide {
  if (dx === 0 && dy === 0) return fallback;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'bottom' : 'top';
}

/** Remove duplicate points and collinear middle points. */
function simplify(points: Point[]): Point[] {
  const dedup: Point[] = [];
  for (const p of points) {
    const last = dedup[dedup.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) dedup.push({ x: p.x, y: p.y });
  }
  if (dedup.length <= 2) return dedup;
  const out: Point[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const sameX = a.x === b.x && b.x === c.x;
    const sameY = a.y === b.y && b.y === c.y;
    if (sameX || sameY) continue;
    out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

function addSegments(points: Point[], target: Seg[]): void {
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    target.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
}

function buildGrid(obs: Obstacle[], points: Point[]): { xs: number[]; ys: number[] } {
  const xVals: number[] = [];
  const yVals: number[] = [];
  for (const r of obs) {
    xVals.push(r.x0, r.x1);
    yVals.push(r.y0, r.y1);
  }
  for (const p of points) {
    xVals.push(p.x);
    yVals.push(p.y);
  }
  // Midlines between consecutive obstacle boundary coordinates.
  const obsXs = uniqueSorted(obs.flatMap((r) => [r.x0, r.x1]));
  const obsYs = uniqueSorted(obs.flatMap((r) => [r.y0, r.y1]));
  for (let i = 0; i + 1 < obsXs.length; i++) {
    const a = obsXs[i];
    const b = obsXs[i + 1];
    if (b - a > EPS) xVals.push((a + b) / 2);
  }
  for (let i = 0; i + 1 < obsYs.length; i++) {
    const a = obsYs[i];
    const b = obsYs[i + 1];
    if (b - a > EPS) yVals.push((a + b) / 2);
  }
  return { xs: uniqueSorted(xVals), ys: uniqueSorted(yVals) };
}

function buildBlocked(
  xs: number[],
  ys: number[],
  obs: Obstacle[],
): { hBlocked: Uint8Array; vBlocked: Uint8Array } {
  const nx = xs.length;
  const ny = ys.length;
  const hBlocked = new Uint8Array(Math.max(0, nx - 1) * ny);
  const vBlocked = new Uint8Array(nx * Math.max(0, ny - 1));
  for (const r of obs) {
    for (let iy = 0; iy < ny; iy++) {
      const y = ys[iy];
      if (!(y > r.y0 + EPS && y < r.y1 - EPS)) continue;
      for (let ix = 0; ix < nx - 1; ix++) {
        if (Math.min(xs[ix + 1], r.x1) - Math.max(xs[ix], r.x0) > EPS) {
          hBlocked[ix * ny + iy] = 1;
        }
      }
    }
    for (let ix = 0; ix < nx; ix++) {
      const x = xs[ix];
      if (!(x > r.x0 + EPS && x < r.x1 - EPS)) continue;
      for (let iy = 0; iy < ny - 1; iy++) {
        if (Math.min(ys[iy + 1], r.y1) - Math.max(ys[iy], r.y0) > EPS) {
          vBlocked[ix * (ny - 1) + iy] = 1;
        }
      }
    }
  }
  return { hBlocked, vBlocked };
}

/** Count how many already-routed segments each grid edge crosses. */
function buildCrossings(
  xs: number[],
  ys: number[],
  segs: Seg[],
): { hCross: Float64Array; vCross: Float64Array } {
  const nx = xs.length;
  const ny = ys.length;
  const hCross = new Float64Array(Math.max(0, nx - 1) * ny);
  const vCross = new Float64Array(nx * Math.max(0, ny - 1));
  for (const s of segs) {
    if (s.x1 === s.x2) {
      const rx = s.x1;
      const ry0 = Math.min(s.y1, s.y2);
      const ry1 = Math.max(s.y1, s.y2);
      for (let ix = 0; ix < nx - 1; ix++) {
        if (!(xs[ix] < rx - EPS && xs[ix + 1] > rx + EPS)) continue;
        for (let iy = 0; iy < ny; iy++) {
          const y = ys[iy];
          if (y > ry0 + EPS && y < ry1 - EPS) hCross[ix * ny + iy] += 1;
        }
      }
    } else if (s.y1 === s.y2) {
      const ry = s.y1;
      const rx0 = Math.min(s.x1, s.x2);
      const rx1 = Math.max(s.x1, s.x2);
      for (let iy = 0; iy < ny - 1; iy++) {
        if (!(ys[iy] < ry - EPS && ys[iy + 1] > ry + EPS)) continue;
        for (let ix = 0; ix < nx; ix++) {
          const x = xs[ix];
          if (x > rx0 + EPS && x < rx1 - EPS) vCross[ix * (ny - 1) + iy] += 1;
        }
      }
    }
  }
  return { hCross, vCross };
}

function aStar(
  xs: number[],
  ys: number[],
  hBlocked: Uint8Array,
  vBlocked: Uint8Array,
  hCross: Float64Array,
  vCross: Float64Array,
  startIx: number,
  startIy: number,
  startDir: number,
  startCost: number,
  goals: AStarGoal[],
  stubLen: number,
): { cost: number; goalIndex: number; points: Point[] } | null {
  const nx = xs.length;
  const ny = ys.length;
  const total = nx * ny * 4;
  const dist = new Float64Array(total);
  dist.fill(Infinity);
  const prev = new Int32Array(total);
  prev.fill(-1);
  const closed = new Uint8Array(total);

  const heapF: number[] = [];
  const heapS: number[] = [];

  const push = (f: number, s: number): void => {
    let i = heapF.length;
    heapF.push(f);
    heapS.push(s);
    while (i > 0) {
      const p = (i - 1) >> 1;
      const pf = heapF[p];
      const ps = heapS[p];
      if (pf < f || (pf === f && ps <= s)) break;
      heapF[i] = pf;
      heapS[i] = ps;
      i = p;
    }
    heapF[i] = f;
    heapS[i] = s;
  };

  const pop = (): { f: number; s: number } => {
    const topF = heapF[0];
    const topS = heapS[0];
    const lastF = heapF.pop() as number;
    const lastS = heapS.pop() as number;
    const n = heapF.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= n) break;
        let c = l;
        const r = l + 1;
        if (r < n) {
          const rf = heapF[r];
          const lf = heapF[l];
          if (rf < lf || (rf === lf && heapS[r] < heapS[l])) c = r;
        }
        const cf = heapF[c];
        const cs = heapS[c];
        if (lastF < cf || (lastF === cf && lastS <= cs)) break;
        heapF[i] = cf;
        heapS[i] = cs;
        i = c;
      }
      heapF[i] = lastF;
      heapS[i] = lastS;
    }
    return { f: topF, s: topS };
  };

  const hAt = (x: number, y: number): number => {
    let best = Infinity;
    for (let g = 0; g < goals.length; g++) {
      const gl = goals[g];
      const d = Math.abs(x - xs[gl.ix]) + Math.abs(y - ys[gl.iy]) + gl.penalty;
      if (d < best) best = d;
    }
    return best + stubLen;
  };

  const startState = (startIx * ny + startIy) * 4 + startDir;
  dist[startState] = startCost;
  push(startCost + hAt(xs[startIx], ys[startIy]), startState);

  let bestCost = Infinity;
  let bestState = -1;
  let bestGoal = -1;

  while (heapF.length > 0) {
    const { f, s } = pop();
    if (f >= bestCost) break;
    if (closed[s]) continue;
    closed[s] = 1;
    const g = dist[s];
    const dir = s & 3;
    const node = s >> 2;
    const ix = Math.floor(node / ny);
    const iy = node - ix * ny;

    for (let gi = 0; gi < goals.length; gi++) {
      const gl = goals[gi];
      if (gl.ix === ix && gl.iy === iy) {
        const totalCost = g + stubLen + (dir !== gl.inwardDir ? BEND_PENALTY : 0) + gl.penalty;
        if (totalCost < bestCost) {
          bestCost = totalCost;
          bestState = s;
          bestGoal = gi;
        }
      }
    }

    for (let nd = 0; nd < 4; nd++) {
      if (nd === (dir ^ 1)) continue;
      let nix = ix;
      let niy = iy;
      let len = 0;
      let cross = 0;
      if (nd === 0) {
        if (ix >= nx - 1) continue;
        const ei = ix * ny + iy;
        if (hBlocked[ei]) continue;
        len = xs[ix + 1] - xs[ix];
        cross = hCross[ei];
        nix = ix + 1;
      } else if (nd === 1) {
        if (ix <= 0) continue;
        const ei = (ix - 1) * ny + iy;
        if (hBlocked[ei]) continue;
        len = xs[ix] - xs[ix - 1];
        cross = hCross[ei];
        nix = ix - 1;
      } else if (nd === 2) {
        if (iy >= ny - 1) continue;
        const ei = ix * (ny - 1) + iy;
        if (vBlocked[ei]) continue;
        len = ys[iy + 1] - ys[iy];
        cross = vCross[ei];
        niy = iy + 1;
      } else {
        if (iy <= 0) continue;
        const ei = ix * (ny - 1) + (iy - 1);
        if (vBlocked[ei]) continue;
        len = ys[iy] - ys[iy - 1];
        cross = vCross[ei];
        niy = iy - 1;
      }
      const ng = g + len + (nd !== dir ? BEND_PENALTY : 0) + cross * CROSS_PENALTY;
      if (ng >= bestCost) continue;
      const ns = (nix * ny + niy) * 4 + nd;
      if (ng < dist[ns]) {
        dist[ns] = ng;
        prev[ns] = s;
        const nf = ng + hAt(xs[nix], ys[niy]);
        if (nf < bestCost) push(nf, ns);
      }
    }
  }

  if (bestState === -1) return null;

  const points: Point[] = [];
  let cur = bestState;
  while (cur !== -1) {
    const node = cur >> 2;
    const ix = Math.floor(node / ny);
    const iy = node - ix * ny;
    points.push({ x: xs[ix], y: ys[iy] });
    cur = prev[cur];
  }
  points.reverse();
  return { cost: bestCost, goalIndex: bestGoal, points };
}

function fallbackElbow(sRect: Rect, tRect: Rect): Point[] {
  const p0: Point = { x: sRect.x + sRect.width, y: sRect.y + sRect.height / 2 };
  const p3: Point = { x: tRect.x, y: tRect.y + tRect.height / 2 };
  let mx: number;
  if (p3.x - p0.x >= 48) mx = (p0.x + p3.x) / 2;
  else mx = p0.x + 24;
  let pts = simplify([p0, { x: mx, y: p0.y }, { x: mx, y: p3.y }, p3]);
  if (pts.length < 2) {
    pts = [p0, { x: p0.x + 24, y: p0.y }];
  }
  return pts;
}

function noRouteWarning(edge: RouteEdge): Diagnostic {
  return {
    code: 'NO_ROUTE',
    severity: 'warning',
    path: `/edges/${edge.id}`,
    message: `No obstacle-free route from "${edge.source.nodeId}" to "${edge.target.nodeId}"`,
  };
}

function routeManualEdge(edge: RouteEdge, rawPoints: Point[]): RoutedEdge {
  const points = rawPoints.map((p) => ({ x: p.x, y: p.y }));
  let sourceSide: PortSide = 'right';
  let targetSide: PortSide = 'left';
  if (points.length >= 2) {
    const first = points[0];
    const second = points[1];
    sourceSide = sideFromTravel(second.x - first.x, second.y - first.y, 'right');
    const last = points[points.length - 1];
    const beforeLast = points[points.length - 2];
    targetSide = sideFromTravel(beforeLast.x - last.x, beforeLast.y - last.y, 'left');
  }
  return { id: edge.id, points, sourceSide, targetSide, routed: false, warnings: [] };
}

function routeSelfLoop(edge: RouteEdge, node: RouteNode, ctx: RouterContext): RoutedEdge {
  const r = node.rect;
  const obs: Obstacle[] = [];
  for (const n of ctx.nodes) {
    if (n.id === node.id) continue;
    if (ctx.groupSet.has(n.id)) continue;
    obs.push(rectObstacle(n.rect, ctx.clearance));
  }
  obs.push(rawObstacle(r));

  const loopOut = Math.max(24, ctx.clearance + 12);
  const sideOrder: PortSide[] = ['right', 'left', 'top', 'bottom'];
  let fallbackPts: Point[] = [];
  for (const side of sideOrder) {
    let pA: Point;
    let pB: Point;
    let cA: Point;
    let cB: Point;
    if (side === 'right' || side === 'left') {
      const x = side === 'right' ? r.x + r.width : r.x;
      const cx = side === 'right' ? x + loopOut : x - loopOut;
      const yA = r.y + r.height * 0.35;
      const yB = r.y + r.height * 0.65;
      pA = { x, y: yA };
      pB = { x, y: yB };
      cA = { x: cx, y: yA };
      cB = { x: cx, y: yB };
    } else {
      const y = side === 'top' ? r.y : r.y + r.height;
      const cy = side === 'top' ? y - loopOut : y + loopOut;
      const xA = r.x + r.width * 0.35;
      const xB = r.x + r.width * 0.65;
      pA = { x: xA, y };
      pB = { x: xB, y };
      cA = { x: xA, y: cy };
      cB = { x: xB, y: cy };
    }
    const pts = simplify([pA, cA, cB, pB]);
    if (side === 'right') fallbackPts = pts;
    if (pts.length >= 2 && pathClear(pts, obs)) {
      addSegments(pts, ctx.routedSegments);
      return { id: edge.id, points: pts, sourceSide: side, targetSide: side, routed: true, warnings: [] };
    }
  }
  if (fallbackPts.length < 2) {
    fallbackPts = [
      { x: r.x + r.width, y: r.y + r.height / 2 },
      { x: r.x + r.width + loopOut, y: r.y + r.height / 2 },
    ];
  }
  return {
    id: edge.id,
    points: fallbackPts,
    sourceSide: 'right',
    targetSide: 'right',
    routed: false,
    warnings: [noRouteWarning(edge)],
  };
}

function routeNormalEdge(
  edge: RouteEdge,
  sNode: RouteNode,
  tNode: RouteNode,
  srcTent: PortSide,
  tgtTent: PortSide,
  srcFrac: number,
  tgtFrac: number,
  ctx: RouterContext,
): RoutedEdge {
  const srcPort = {} as Record<PortSide, Point>;
  const tgtPort = {} as Record<PortSide, Point>;
  const srcStub = {} as Record<PortSide, Point>;
  const tgtStub = {} as Record<PortSide, Point>;
  const portPoints: Point[] = [];
  for (const side of SIDE_ORDER) {
    const sp = sidePortPoint(sNode.rect, side, side === srcTent ? srcFrac : 0.5);
    const tp = sidePortPoint(tNode.rect, side, side === tgtTent ? tgtFrac : 0.5);
    srcPort[side] = sp;
    tgtPort[side] = tp;
    srcStub[side] = stubPoint(sp, side, ctx.stubLen);
    tgtStub[side] = stubPoint(tp, side, ctx.stubLen);
    portPoints.push(sp, srcStub[side], tp, tgtStub[side]);
  }

  const obs: Obstacle[] = [];
  for (const n of ctx.nodes) {
    if (n.id === sNode.id || n.id === tNode.id) continue;
    if (ctx.groupSet.has(n.id)) continue;
    obs.push(rectObstacle(n.rect, ctx.clearance));
  }
  // Own nodes block their interior (unexpanded) so paths never clip them.
  obs.push(rawObstacle(sNode.rect), rawObstacle(tNode.rect));

  const srcFeasible: PortSide[] = [];
  const tgtFeasible: PortSide[] = [];
  for (const side of SIDE_ORDER) {
    const sp = srcPort[side];
    const ss = srcStub[side];
    if (segmentClear(sp.x, sp.y, ss.x, ss.y, obs)) srcFeasible.push(side);
    const tp = tgtPort[side];
    const ts = tgtStub[side];
    if (segmentClear(tp.x, tp.y, ts.x, ts.y, obs)) tgtFeasible.push(side);
  }

  if (srcFeasible.length > 0 && tgtFeasible.length > 0) {
    const { xs, ys } = buildGrid(obs, portPoints);
    const { hBlocked, vBlocked } = buildBlocked(xs, ys, obs);
    const { hCross, vCross } = buildCrossings(xs, ys, ctx.routedSegments);

    let best: { cost: number; points: Point[]; srcSide: PortSide; tgtSide: PortSide } | null = null;

    for (const sSide of SIDE_ORDER) {
      if (!srcFeasible.includes(sSide)) continue;
      let minPenalty = Infinity;
      for (const tSide of tgtFeasible) {
        const p = PAIR_PENALTY[sSide][tSide];
        if (p < minPenalty) minPenalty = p;
      }
      if (best && ctx.stubLen * 2 + minPenalty >= best.cost) continue;

      const goals: AStarGoal[] = tgtFeasible.map((tSide) => ({
        ix: nearestIndex(xs, tgtStub[tSide].x),
        iy: nearestIndex(ys, tgtStub[tSide].y),
        side: tSide,
        inwardDir: IN_DIR[tSide],
        penalty: PAIR_PENALTY[sSide][tSide],
      }));
      const sIx = nearestIndex(xs, srcStub[sSide].x);
      const sIy = nearestIndex(ys, srcStub[sSide].y);
      const res = aStar(
        xs,
        ys,
        hBlocked,
        vBlocked,
        hCross,
        vCross,
        sIx,
        sIy,
        OUT_DIR[sSide],
        ctx.stubLen,
        goals,
        ctx.stubLen,
      );
      if (!res) continue;
      if (best && res.cost >= best.cost) continue;
      const tSide = goals[res.goalIndex].side;
      const full: Point[] = [srcPort[sSide], ...res.points, tgtPort[tSide]];
      const simplified = simplify(full);
      if (simplified.length >= 2 && pathClear(simplified, obs)) {
        best = { cost: res.cost, points: simplified, srcSide: sSide, tgtSide: tSide };
      }
    }

    if (best) {
      addSegments(best.points, ctx.routedSegments);
      return {
        id: edge.id,
        points: best.points,
        sourceSide: best.srcSide,
        targetSide: best.tgtSide,
        routed: true,
        warnings: [],
      };
    }
  }

  return {
    id: edge.id,
    points: fallbackElbow(sNode.rect, tNode.rect),
    sourceSide: 'right',
    targetSide: 'left',
    routed: false,
    warnings: [noRouteWarning(edge)],
  };
}

interface EndpointSlot {
  edgeIdx: number;
  role: 'source' | 'target';
}

function centerOf(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** Route between topology-owned anchors using the same obstacle grid and A* as layout. */
export function routeAnchored(input: { start: Point; end: Point; startStub: Point; endStub: Point; obstacles: Rect[]; clearance?: number }): Point[] | null {
  const clearance = input.clearance ?? 8;
  const obs = input.obstacles.map(r => rectObstacle(r, clearance));
  const { start, end, startStub: a, endStub: b } = input;
  if (!segmentClear(a.x, a.y, a.x, a.y, obs) || !segmentClear(b.x, b.y, b.x, b.y, obs)) return null;
  // A point inside a blocker cannot be a grid start or goal.
  if ([a, b].some(p => obs.some(r => p.x > r.x0 + EPS && p.x < r.x1 - EPS && p.y > r.y0 + EPS && p.y < r.y1 - EPS))) return null;
  const { xs, ys } = buildGrid(obs, [a, b]);
  const { hBlocked, vBlocked } = buildBlocked(xs, ys, obs);
  const { hCross, vCross } = buildCrossings(xs, ys, []);
  const dir = (p: Point, q: Point) => Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) ? (q.x >= p.x ? 0 : 1) : (q.y >= p.y ? 2 : 3);
  const result = aStar(xs, ys, hBlocked, vBlocked, hCross, vCross, nearestIndex(xs, a.x), nearestIndex(ys, a.y),
    dir(start, a), 0, [{ ix: nearestIndex(xs, b.x), iy: nearestIndex(ys, b.y), side: 'left', inwardDir: dir(b, end), penalty: 0 }], 0);
  return result ? [start, ...result.points, end].filter((p, i, arr) => !i || Math.hypot(p.x - arr[i - 1].x, p.y - arr[i - 1].y) > EPS) : null;
}

/**
 * Route all edges in the input with an orthogonal, obstacle-aware Manhattan router.
 * Deterministic for identical input; no DOM or external layout dependency.
 */
export function routeEdges(input: RouteInput): RouteResult {
  const clearance =
    typeof input.clearance === 'number' && Number.isFinite(input.clearance) && input.clearance >= 0
      ? input.clearance
      : DEFAULT_CLEARANCE;
  const stubLen = Math.max(MIN_STUB, clearance + 8);

  const nodeById = new Map<string, RouteNode>();
  for (const n of input.nodes) nodeById.set(n.id, n);
  const groupSet = new Set<string>(input.groupIds ?? []);

  const edges = input.edges;
  const srcTent: (PortSide | undefined)[] = new Array(edges.length);
  const tgtTent: (PortSide | undefined)[] = new Array(edges.length);
  const srcSlotFrac: number[] = new Array(edges.length).fill(0.5);
  const tgtSlotFrac: number[] = new Array(edges.length).fill(0.5);

  // Pass 1: tentative sides from relative geometry + grouping for port distribution.
  const groups = new Map<string, EndpointSlot[]>();
  const addToGroup = (key: string, slot: EndpointSlot): void => {
    const list = groups.get(key);
    if (list) list.push(slot);
    else groups.set(key, [slot]);
  };

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const s = nodeById.get(e.source.nodeId);
    const t = nodeById.get(e.target.nodeId);
    if (!s || !t) continue;
    if (e.source.nodeId === e.target.nodeId) continue;
    const sc = centerOf(s.rect);
    const tc = centerOf(t.rect);
    const dx = tc.x - sc.x;
    const dy = tc.y - sc.y;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const sSide: PortSide = horizontal ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top';
    const tSide: PortSide = horizontal ? (dx >= 0 ? 'left' : 'right') : dy >= 0 ? 'top' : 'bottom';
    srcTent[i] = sSide;
    tgtTent[i] = tSide;
    addToGroup(`${s.id}|${sSide}`, { edgeIdx: i, role: 'source' });
    addToGroup(`${t.id}|${tSide}`, { edgeIdx: i, role: 'target' });
  }

  // Pass 2: evenly distribute slots within the middle 50% of each side, by edge order.
  for (const list of groups.values()) {
    const k = list.length;
    for (let j = 0; j < k; j++) {
      const frac = 0.25 + ((j + 1) / (k + 1)) * 0.5;
      const slot = list[j];
      if (slot.role === 'source') srcSlotFrac[slot.edgeIdx] = frac;
      else tgtSlotFrac[slot.edgeIdx] = frac;
    }
  }

  const ctx: RouterContext = {
    nodes: input.nodes,
    groupSet,
    clearance,
    stubLen,
    routedSegments: [],
  };

  const out: Record<string, RoutedEdge> = {};
  const warnings: Diagnostic[] = [];

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];

    // Manual / locked edges keep their points untouched.
    if (e.manualPoints && e.manualPoints.length >= 2) {
      const routed = routeManualEdge(e, e.manualPoints);
      out[e.id] = routed;
      warnings.push(...routed.warnings);
      continue;
    }

    const sNode = nodeById.get(e.source.nodeId);
    const tNode = nodeById.get(e.target.nodeId);
    if (!sNode || !tNode) {
      const missing: string[] = [];
      if (!sNode) missing.push(e.source.nodeId);
      if (!tNode) missing.push(e.target.nodeId);
      const uniqueMissing = Array.from(new Set(missing));
      const warning: Diagnostic = {
        code: 'ROUTE_MISSING_NODE',
        severity: 'warning',
        path: `/edges/${e.id}`,
        message: `Edge "${e.id}" references missing node${uniqueMissing.length > 1 ? 's' : ''}: ${uniqueMissing
          .map((id) => `"${id}"`)
          .join(', ')}`,
      };
      const routed: RoutedEdge = {
        id: e.id,
        points: (e.manualPoints ?? []).map((p) => ({ x: p.x, y: p.y })),
        sourceSide: 'right',
        targetSide: 'left',
        routed: false,
        warnings: [warning],
      };
      out[e.id] = routed;
      warnings.push(...routed.warnings);
      continue;
    }

    let routed: RoutedEdge;
    if (e.source.nodeId === e.target.nodeId) {
      routed = routeSelfLoop(e, sNode, ctx);
    } else {
      const sSide = srcTent[i] ?? 'right';
      const tSide = tgtTent[i] ?? 'left';
      routed = routeNormalEdge(e, sNode, tNode, sSide, tSide, srcSlotFrac[i], tgtSlotFrac[i], ctx);
    }
    out[e.id] = routed;
    warnings.push(...routed.warnings);
  }

  return { edges: out, warnings };
}
