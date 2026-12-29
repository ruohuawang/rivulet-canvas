import React, { useId } from 'react';
import type { VectorScene } from '@rcp/protocol';

const palette: Record<string, string> = {
  ink: 'var(--rc-text, #202725)', muted: 'var(--rc-muted, #66736d)',
  teal: '#078f82', blue: '#2864e8', orange: '#d97706', purple: '#9333ea',
  grid: 'var(--rc-border, #ccd6d1)', none: 'none',
};
const color = (value: string | undefined, fallback: string) =>
  value ? palette[value] ?? (/^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback) : fallback;

type Point = number[];
const mix = (a: Point, b: Point, t: number): Point => [a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t];
const quadratic = (a: Point, b: Point, c: Point, t: number): Point => mix(mix(a, b, t), mix(b, c, t), t);
const xy = (p: Point) => `${p[0]},${p[1]}`;

/** A projected quadratic Bézier patch, with nine control points in row-major order. */
function Mesh({ points, rows, cols, shared }: { points: Point[]; rows: number; cols: number; shared: React.SVGProps<SVGPathElement> }) {
  const [a, b, c, d, e, f, g, h, i] = points;
  const boundary = `M ${xy(a)} Q ${xy(b)} ${xy(c)} Q ${xy(f)} ${xy(i)} Q ${xy(h)} ${xy(g)} Q ${xy(d)} ${xy(a)} Z`;
  const lines: string[] = [];
  for (let r = 1; r < rows; r++) {
    const t = r / rows;
    lines.push(`M ${xy(quadratic(a, d, g, t))} Q ${xy(quadratic(b, e, h, t))} ${xy(quadratic(c, f, i, t))}`);
  }
  for (let col = 1; col < cols; col++) {
    const t = col / cols;
    lines.push(`M ${xy(quadratic(a, b, c, t))} Q ${xy(quadratic(d, e, f, t))} ${xy(quadratic(g, h, i, t))}`);
  }
  return <g><path {...shared} d={boundary} /><path {...shared} fill="none" d={lines.join(' ')} /></g>;
}

/** Responsive SVG built from validated primitives. Coordinates use the scene viewBox. */
export function VectorDiagram({ scene, label, weights }: { scene: VectorScene; label: string; weights?: unknown[] }) {
  const marker = 'rc-arrow-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return <svg role="img" aria-label={label} viewBox={`0 0 ${scene.width} ${scene.height}`}
    style={{ display: 'block', width: '100%', height: 'auto', overflow: 'hidden' }}>
    <title>{label}</title>
    <defs>{scene.elements.map((e, i) => e.arrow && (e.type === 'path' || e.type === 'line') &&
      <marker key={i} id={`${marker}-${i}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 Z" fill={color(e.stroke, color('ink', '#202725'))} />
      </marker>)}</defs>
    {scene.elements.map((e, i) => {
      const stroke = color(e.stroke, e.type === 'text' ? 'none' : color('ink', '#202725'));
      const weight = e.weightIndex === undefined ? undefined : weights?.[e.weightIndex];
      const fraction = typeof weight === 'number' && Number.isFinite(weight) ? Math.max(0, Math.min(1, weight)) : undefined;
      const width = fraction === undefined ? e.strokeWidth ?? 1.5 : 1.5 + 12 * fraction;
      const shared = { stroke, fill: color(e.fill, e.type === 'text' ? color('ink', '#202725') : 'none'),
        strokeWidth: width, opacity: (e.opacity ?? 1) * (fraction === undefined ? 1 : 0.42 + 0.58 * fraction),
        strokeDasharray: e.dash ? '6 5' : undefined,
        markerEnd: e.arrow && (e.type === 'path' || e.type === 'line') ? `url(#${marker}-${i})` : undefined };
      switch (e.type) {
        case 'path': return <path key={i} {...shared} d={e.d} strokeLinejoin="round" strokeLinecap="round" />;
        case 'line': return <line key={i} {...shared} data-weight-index={e.weightIndex} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />;
        case 'rect': return <rect key={i} {...shared} x={e.x} y={e.y} width={e.width} height={e.height} rx={e.radius} />;
        case 'ellipse': return <ellipse key={i} {...shared} cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} />;
        case 'mesh': return <Mesh key={i} points={e.points ?? []} rows={e.rows ?? 1} cols={e.cols ?? 1} shared={shared} />;
        case 'text': return <text key={i} {...shared} x={e.x} y={e.y} fontSize={e.fontSize ?? 18}
          textAnchor={e.anchor ?? 'start'} fontFamily="system-ui, sans-serif">
          {(e.text ?? '').split('\n').map((line, j) => <tspan key={j} x={e.x} dy={j ? '1.25em' : 0}>{line}</tspan>)}
        </text>;
      }
    })}
  </svg>;
}
