import type { VectorElement, VectorScene } from '@rcp/protocol';

/** Geometry-first intermediate shapes. Coordinates are absolute scene units until `emitScene`. */
export type Shape =
  | { t: 'rect'; x: number; y: number; w: number; h: number; r: number; rot: number; fill: string; stroke: string; sw: number; dash: boolean; opacity: number }
  | { t: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rot: number; fill: string; stroke: string; sw: number; dash: boolean; opacity: number }
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; stroke: string; sw: number; dash: boolean; opacity: number; arrow: boolean }
  | { t: 'path'; pts: number[][]; closed: boolean; smooth: boolean; corner: number; fill: string; stroke: string; sw: number; dash: boolean; opacity: number; arrow: boolean }
  | { t: 'text'; x: number; y: number; lines: string[]; size: number; color: string; anchor: 'start' | 'middle' | 'end'; weight: number; italic: boolean; font: 'sans' | 'serif' | 'mono'; rot: number; opacity: number };

export const r2 = (n: number): number => Math.round(n * 100) / 100;

export function translateShape(s: Shape, dx: number, dy: number): Shape {
  if (dx === 0 && dy === 0) return s;
  switch (s.t) {
    case 'rect': return { ...s, x: s.x + dx, y: s.y + dy };
    case 'ellipse': return { ...s, cx: s.cx + dx, cy: s.cy + dy };
    case 'line': return { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy };
    case 'path': return { ...s, pts: s.pts.map(([x, y]) => [x + dx, y + dy]) };
    case 'text': return { ...s, x: s.x + dx, y: s.y + dy };
  }
}

/** Scale a shape about a pivot. `fontScale` scales text size (uniform scaling only). */
export function scaleShape(s: Shape, sx: number, sy: number, ox: number, oy: number, fontScale = 1): Shape {
  const X = (x: number) => ox + (x - ox) * sx;
  const Y = (y: number) => oy + (y - oy) * sy;
  switch (s.t) {
    case 'rect': return { ...s, x: X(s.x), y: Y(s.y), w: s.w * Math.abs(sx), h: s.h * Math.abs(sy), r: s.r * Math.min(Math.abs(sx), Math.abs(sy)), rot: s.rot };
    case 'ellipse': return { ...s, cx: X(s.cx), cy: Y(s.cy), rx: s.rx * Math.abs(sx), ry: s.ry * Math.abs(sy), rot: s.rot };
    case 'line': return { ...s, x1: X(s.x1), y1: Y(s.y1), x2: X(s.x2), y2: Y(s.y2), sw: s.sw * fontScale };
    case 'path': return { ...s, pts: s.pts.map(([x, y]) => [X(x), Y(y)]), sw: s.sw * fontScale };
    case 'text': return { ...s, x: X(s.x), y: Y(s.y), size: s.size * fontScale };
  }
}

/** Rotate a shape clockwise by `deg` around (ox, oy). Paths and lines bake rotation into their points. */
export function rotateShape(s: Shape, deg: number, ox: number, oy: number): Shape {
  if (!deg) return s;
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const R = (x: number, y: number): [number, number] => [ox + (x - ox) * cos - (y - oy) * sin, oy + (x - ox) * sin + (y - oy) * cos];
  switch (s.t) {
    case 'rect': {
      const [cx, cy] = R(s.x + s.w / 2, s.y + s.h / 2);
      return { ...s, x: cx - s.w / 2, y: cy - s.h / 2, rot: s.rot + deg };
    }
    case 'ellipse': {
      const [cx, cy] = R(s.cx, s.cy);
      return { ...s, cx, cy, rot: s.rot + deg };
    }
    case 'line': {
      const [x1, y1] = R(s.x1, s.y1);
      const [x2, y2] = R(s.x2, s.y2);
      return { ...s, x1, y1, x2, y2 };
    }
    case 'path': return { ...s, pts: s.pts.map(([x, y]) => R(x, y)) };
    case 'text': {
      const [x, y] = R(s.x, s.y);
      return { ...s, x, y, rot: s.rot + deg };
    }
  }
}

const fmt = (n: number): string => {
  const v = r2(n);
  return Number.isInteger(v) ? String(v) : String(v);
};

/** Catmull-Rom spline through the points, expressed as cubic Bézier segments. */
function smoothPath(pts: number[][], closed: boolean): string {
  const n = pts.length;
  if (n < 2) return '';
  if (n === 2) return `M ${fmt(pts[0][0])} ${fmt(pts[0][1])} L ${fmt(pts[1][0])} ${fmt(pts[1][1])}`;
  const at = (i: number): number[] => closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))];
  let d = `M ${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C ${fmt(c1[0])} ${fmt(c1[1])} ${fmt(c2[0])} ${fmt(c2[1])} ${fmt(p2[0])} ${fmt(p2[1])}`;
  }
  return closed ? d + ' Z' : d;
}

export function linearPath(pts: number[][], closed: boolean): string {
  if (!pts.length) return '';
  let d = `M ${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) d += ` L ${fmt(pts[i][0])} ${fmt(pts[i][1])}`;
  return closed ? d + ' Z' : d;
}

/** Polyline with rounded corners as quadratic Béziers. */
export function roundedPolyline(pts: number[][], radius: number): string {
  const p = pts.filter((pt, i) => i === 0 || Math.hypot(pt[0] - pts[i - 1][0], pt[1] - pts[i - 1][1]) > 0.01);
  if (p.length < 2) return '';
  if (p.length === 2 || radius <= 0) return linearPath(p, false);
  let d = `M ${fmt(p[0][0])} ${fmt(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) {
    const prev = p[i - 1], cur = p[i], next = p[i + 1];
    const lenA = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    const lenB = Math.hypot(next[0] - cur[0], next[1] - cur[1]);
    const r = Math.min(radius, lenA / 2, lenB / 2);
    const ax = cur[0] + ((prev[0] - cur[0]) / lenA) * r;
    const ay = cur[1] + ((prev[1] - cur[1]) / lenA) * r;
    const bx = cur[0] + ((next[0] - cur[0]) / lenB) * r;
    const by = cur[1] + ((next[1] - cur[1]) / lenB) * r;
    d += ` L ${fmt(ax)} ${fmt(ay)} Q ${fmt(cur[0])} ${fmt(cur[1])} ${fmt(bx)} ${fmt(by)}`;
  }
  const end = p[p.length - 1];
  return d + ` L ${fmt(end[0])} ${fmt(end[1])}`;
}

function shapeToElement(s: Shape): VectorElement {
  switch (s.t) {
    case 'rect': return {
      type: 'rect', x: r2(s.x), y: r2(s.y), width: r2(Math.max(0, s.w)), height: r2(Math.max(0, s.h)), radius: r2(Math.max(0, s.r)),
      fill: s.fill, stroke: s.stroke, strokeWidth: r2(s.sw), ...(s.dash ? { dash: true } : {}),
      ...(s.opacity !== 1 ? { opacity: r2(s.opacity) } : {}), ...(s.rot ? { rotation: r2(s.rot) } : {}),
    };
    case 'ellipse': return {
      type: 'ellipse', cx: r2(s.cx), cy: r2(s.cy), rx: r2(Math.max(0, s.rx)), ry: r2(Math.max(0, s.ry)),
      fill: s.fill, stroke: s.stroke, strokeWidth: r2(s.sw), ...(s.dash ? { dash: true } : {}),
      ...(s.opacity !== 1 ? { opacity: r2(s.opacity) } : {}), ...(s.rot ? { rotation: r2(s.rot) } : {}),
    };
    case 'line': return {
      type: 'line', x1: r2(s.x1), y1: r2(s.y1), x2: r2(s.x2), y2: r2(s.y2), stroke: s.stroke, strokeWidth: r2(s.sw),
      ...(s.arrow ? { arrow: true } : {}), ...(s.dash ? { dash: true } : {}), ...(s.opacity !== 1 ? { opacity: r2(s.opacity) } : {}),
    };
    case 'path': {
      const d = s.smooth ? smoothPath(s.pts, s.closed) : (s.closed ? linearPath(s.pts, true) : roundedPolyline(s.pts, s.corner));
      return {
        type: 'path', d, fill: s.fill, stroke: s.stroke, strokeWidth: r2(s.sw), ...(s.arrow ? { arrow: true } : {}),
        ...(s.dash ? { dash: true } : {}), ...(s.opacity !== 1 ? { opacity: r2(s.opacity) } : {}),
      };
    }
    case 'text': return {
      type: 'text', x: r2(s.x), y: r2(s.y), text: s.lines.join('\n').slice(0, 500), fontSize: r2(s.size), anchor: s.anchor,
      fill: s.color, stroke: 'none', ...(s.weight !== 400 ? { weight: Math.round(s.weight) } : {}), ...(s.italic ? { italic: true } : {}),
      ...(s.font !== 'sans' ? { font: s.font } : {}), ...(s.opacity !== 1 ? { opacity: r2(s.opacity) } : {}),
      ...(s.rot ? { rotation: r2(s.rot) } : {}),
    };
  }
}

export function emitScene(width: number, height: number, shapes: Shape[]): VectorScene {
  return { width: Math.round(width), height: Math.round(height), elements: shapes.map(shapeToElement) };
}
