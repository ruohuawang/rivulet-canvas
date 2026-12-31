import { fail } from './errors';
import { measureLineWidth } from './text';
import type { Shape } from './shapes';

/** A laid-out node that connectors may attach to. Coordinates are absolute scene units. */
export interface AnchorTarget {
  path: string;
  id?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Custom named ports: local [x, y] with an optional outward normal. */
  ports?: Record<string, [number, number, number?, number?]>;
}

export interface ConnectorSpec {
  from: string;
  to: string;
  route: 'straight' | 'orthogonal' | 'curve';
  color: string;
  width: number;
  dash: boolean;
  arrow: boolean;
  label?: string;
  labelColor: string;
  labelSize: number;
  labelOffset: [number, number] | null;
  stub: number;
  radius: number;
  gapStart: number;
  gapEnd: number;
  curve: number;
  front: boolean;
  opacity: number;
  scope: string;
  path: string;
}

export interface Point { x: number; y: number; nx: number; ny: number }

const PORTS = ['top', 'bottom', 'left', 'right', 'center', 'topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;
const PORT_ALIASES: Record<string, string> = {
  topleft: 'topLeft', topright: 'topRight', bottomleft: 'bottomLeft', bottomright: 'bottomRight',
  start: 'left', end: 'right',
};

/** Split `id.port@t` into its parts. */
export function parseRef(ref: string, path: string): { id: string; port?: string; frac?: number } {
  let body = ref.trim();
  let frac: number | undefined;
  const at = body.lastIndexOf('@');
  if (at >= 0) {
    const f = Number(body.slice(at + 1));
    if (!Number.isFinite(f) || f < 0 || f > 1) fail('COMPOSE_ANCHOR', path, `Anchor fraction "@${body.slice(at + 1)}" must be between 0 and 1`);
    frac = f;
    body = body.slice(0, at);
  }
  const dot = body.lastIndexOf('.');
  if (dot < 0) return { id: body, frac };
  return { id: body.slice(0, dot), port: body.slice(dot + 1), frac };
}

export function portPoint(target: AnchorTarget, portSpec: string | undefined, frac: number | undefined, path: string): Point {
  const { x, y, w, h } = target;
  if (!portSpec) return { x: x + w / 2, y: y + h / 2, nx: 0, ny: 0 };
  if (target.ports && Object.prototype.hasOwnProperty.call(target.ports, portSpec)) {
    const p = target.ports[portSpec];
    let nx = p[2], ny = p[3];
    if (nx === undefined || ny === undefined) {
      const dx = x + p[0] - (x + w / 2), dy = y + p[1] - (y + h / 2);
      const len = Math.hypot(dx, dy) || 1;
      nx = dx / len; ny = dy / len;
    }
    return { x: x + p[0], y: y + p[1], nx, ny };
  }
  const name = PORT_ALIASES[portSpec.toLowerCase()] ?? portSpec;
  if (!(PORTS as readonly string[]).includes(name)) {
    fail('COMPOSE_PORT', path, `Unknown anchor port "${portSpec}"`, `Ports: ${PORTS.join(', ')}${target.ports ? ', ' + Object.keys(target.ports).join(', ') : ''}`);
  }
  const t = frac ?? 0.5;
  switch (name) {
    case 'top': return { x: x + w * t, y, nx: 0, ny: -1 };
    case 'bottom': return { x: x + w * t, y: y + h, nx: 0, ny: 1 };
    case 'left': return { x, y: y + h * t, nx: -1, ny: 0 };
    case 'right': return { x: x + w, y: y + h * t, nx: 1, ny: 0 };
    case 'topLeft': return { x, y, nx: -Math.SQRT1_2, ny: -Math.SQRT1_2 };
    case 'topRight': return { x: x + w, y, nx: Math.SQRT1_2, ny: -Math.SQRT1_2 };
    case 'bottomLeft': return { x, y: y + h, nx: -Math.SQRT1_2, ny: Math.SQRT1_2 };
    case 'bottomRight': return { x: x + w, y: y + h, nx: Math.SQRT1_2, ny: Math.SQRT1_2 };
    default: return { x: x + w / 2, y: y + h / 2, nx: 0, ny: 0 };
  }
}

function simplify(pts: number[][]): number[][] {
  const out: number[][] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.01) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1], b = out[i], c = out[i + 1];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) < 0.01) out.splice(i, 1);
  }
  return out;
}

function polylineMidpoint(pts: number[][]): [number, number] {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  let remaining = total / 2;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (remaining <= seg || i === pts.length - 1) {
      const t = seg > 0 ? Math.min(1, remaining / seg) : 0;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    }
    remaining -= seg;
  }
  return pts[0] as [number, number];
}

/** Route one connector between two resolved anchors. Returns the shapes to draw (line/path and optional label). */
export function routeConnector(spec: ConnectorSpec, from: AnchorTarget, to: AnchorTarget): Shape[] {
  const fp = parseRef(spec.from, spec.path);
  const tp = parseRef(spec.to, spec.path);
  const a = portPoint(from, fp.port, fp.frac, spec.path);
  const b = portPoint(to, tp.port, tp.frac, spec.path);
  const p0 = [a.x + a.nx * spec.gapStart, a.y + a.ny * spec.gapStart];
  const p1 = [b.x + b.nx * spec.gapEnd, b.y + b.ny * spec.gapEnd];
  const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  let n0x = a.nx, n0y = a.ny, n1x = b.nx, n1y = b.ny;
  if (n0x === 0 && n0y === 0) { const len = dist || 1; n0x = (p1[0] - p0[0]) / len; n0y = (p1[1] - p0[1]) / len; }
  if (n1x === 0 && n1y === 0) { const len = dist || 1; n1x = (p0[0] - p1[0]) / len; n1y = (p0[1] - p1[1]) / len; }

  const shapes: Shape[] = [];
  let mid: [number, number];
  if (spec.route === 'straight' || dist < 0.5) {
    shapes.push({ t: 'line', x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1], stroke: spec.color, sw: spec.width, dash: spec.dash, opacity: spec.opacity, arrow: spec.arrow });
    mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
  } else if (spec.route === 'curve') {
    const k = Math.max(18, dist * spec.curve);
    const c = [p0[0] + n0x * k, p0[1] + n0y * k];
    const d = [p1[0] + n1x * k, p1[1] + n1y * k];
    // Catmull-Rom control points give a cubic that passes through the sampled quadratic midpoint.
    const q = [0.25 * p0[0] + 0.5 * c[0] + 0.25 * p1[0], 0.25 * p0[1] + 0.5 * c[1] + 0.25 * p1[1]];
    void d;
    shapes.push({ t: 'path', pts: [p0, q, p1], closed: false, smooth: true, corner: 0, fill: 'none', stroke: spec.color, sw: spec.width, dash: spec.dash, opacity: spec.opacity, arrow: spec.arrow });
    mid = [q[0], q[1]];
  } else {
    const stub = Math.max(0, spec.stub);
    const a1 = [p0[0] + n0x * stub, p0[1] + n0y * stub];
    const b1 = [p1[0] + n1x * stub, p1[1] + n1y * stub];
    const v0 = Math.abs(n0y) >= Math.abs(n0x);
    const v1 = Math.abs(n1y) >= Math.abs(n1x);
    let pts: number[][];
    if (v0 && v1) {
      const midY = (a1[1] + b1[1]) / 2;
      pts = [p0, a1, [a1[0], midY], [b1[0], midY], b1, p1];
    } else if (!v0 && !v1) {
      const midX = (a1[0] + b1[0]) / 2;
      pts = [p0, a1, [midX, a1[1]], [midX, b1[1]], b1, p1];
    } else if (v0) {
      pts = [p0, a1, [a1[0], b1[1]], b1, p1];
    } else {
      pts = [p0, a1, [b1[0], a1[1]], b1, p1];
    }
    pts = simplify(pts);
    if (pts.length <= 2) {
      const s = pts[0] ?? p0, e = pts[pts.length - 1] ?? p1;
      shapes.push({ t: 'line', x1: s[0], y1: s[1], x2: e[0], y2: e[1], stroke: spec.color, sw: spec.width, dash: spec.dash, opacity: spec.opacity, arrow: spec.arrow });
    } else {
      shapes.push({ t: 'path', pts, closed: false, smooth: false, corner: spec.radius, fill: 'none', stroke: spec.color, sw: spec.width, dash: spec.dash, opacity: spec.opacity, arrow: spec.arrow });
    }
    mid = polylineMidpoint(pts);
  }
  if (spec.label) {
    const off = spec.labelOffset ?? [0, -7];
    const size = spec.labelSize;
    const width = measureLineWidth(spec.label, size);
    shapes.push({
      t: 'text', x: mid[0] + off[0] - width / 2, y: mid[1] + off[1], lines: [spec.label], size,
      color: spec.labelColor, anchor: 'start', weight: 500, italic: false, font: 'sans', rot: 0, opacity: spec.opacity,
    });
  }
  return shapes;
}
