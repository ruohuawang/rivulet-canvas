import React, { useEffect, useRef, useState } from 'react';
import type { Json } from '@rcp/protocol';

/** Lightweight, responsive SVG for common inline charts. */
export function InlinePlot({ type, props }: { type: string; props: Record<string, Json> }) {
  const figure = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    if (!figure.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      const w = Math.round(entries[0].contentRect.width);
      if (w > 0) setWidth(Math.max(260, Math.min(1000, w)));
    });
    observer.observe(figure.current);
    return () => observer.disconnect();
  }, []);
  const xKey = String(props.x ?? 'x'), yKey = String(props.y ?? 'y');
  const seriesKey = typeof props.seriesField === 'string' ? props.seriesField : '';
  const raw = Array.isArray(props.data) ? props.data : [];
  const rows = raw.filter((r): r is Record<string, Json> => !!r && typeof r === 'object' && !Array.isArray(r))
    .filter(r => typeof r[yKey] === 'number' && Number.isFinite(r[yKey]))
    .slice(0, 5000);
  if (!rows.length) return <p>No chart data available.</p>;
  const bar = type === 'display.bar';
  const categories = [...new Set(rows.map(r => String(r[xKey] ?? '')))];
  const numeric = !bar && rows.every(r => typeof r[xKey] === 'number' && Number.isFinite(r[xKey]));
  const xs = rows.map(r => numeric ? Number(r[xKey]) : categories.indexOf(String(r[xKey] ?? '')));
  const ys = rows.map(r => Number(r[yKey]));
  const domain = (key: string, values: number[], zero: boolean): [number, number] => {
    const d = props[key];
    if (Array.isArray(d) && d.length === 2 && d.every(v => typeof v === 'number' && Number.isFinite(v)) && Number(d[1]) > Number(d[0]))
      return [Number(d[0]), Number(d[1])];
    let lo = Math.min(...values, ...(zero ? [0] : [])), hi = Math.max(...values, ...(zero ? [0] : []));
    if (lo === hi) { lo -= 0.5; hi += 0.5; }
    return [lo, hi];
  };
  const [xmin, xmax] = domain('xDomain', xs, false);
  const [ymin, ymax] = domain('yDomain', ys, bar);
  const height = Math.max(220, Math.min(340, width * 0.46));
  const left = 44, right = width - 16, top = 14, bottom = height - 36;
  const x = (v: number) => left + (v - xmin) / (xmax - xmin) * (right - left);
  const y = (v: number) => bottom - (v - ymin) / (ymax - ymin) * (bottom - top);
  const fmt = (v: number) => Number(v.toPrecision(3)).toString();
  const groups = new Map<string, { x: number; y: number }[]>();
  rows.forEach((r, i) => {
    const key = seriesKey ? String(r[seriesKey] ?? '') : '';
    const group = groups.get(key) ?? []; group.push({ x: xs[i], y: ys[i] }); groups.set(key, group);
  });
  const colors = ['var(--rc-organic, #83A99A)', 'var(--rc-agent, #849BC1)', 'var(--rc-annotation, #D5AA76)'];
  const title = String(props.label ?? 'Chart');
  return <figure ref={figure} style={{ margin: 0, minWidth: 0 }}>
    <figcaption style={{ fontWeight: 600, marginBottom: 6 }}>{title}</figcaption>
    <svg role="img" aria-label={title} viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}>
      {Array.from({ length: 5 }, (_, i) => {
        const v = ymin + (ymax - ymin) * i / 4, py = y(v);
        return <g key={i}><line x1={left} x2={right} y1={py} y2={py} stroke="var(--rc-border, #DCE5DF)" />
          <text x={left - 8} y={py + 4} textAnchor="end" fontSize="12" fill="var(--rc-muted, #53665D)">{fmt(v)}</text></g>;
      })}
      {Array.from({ length: Math.min(width < 450 ? 4 : 6, categories.length) }, (_, i, ticks = Math.min(width < 450 ? 4 : 6, categories.length)) => {
        const v = numeric ? xmin + (xmax - xmin) * i / Math.max(1, ticks - 1) : Math.round((categories.length - 1) * i / Math.max(1, ticks - 1));
        return <text key={i} x={x(v)} y={bottom + 20} textAnchor="middle" fontSize="12" fill="var(--rc-muted, #53665D)">
          {numeric ? fmt(v) : categories[v]}</text>;
      })}
      {[...groups.entries()].map(([key, points], index) => <g key={key} fill={colors[index % colors.length]} stroke={colors[index % colors.length]}>
        {bar ? points.map((p, i) => {
          const width = Math.min(36, (right - left) / Math.max(1, categories.length) * 0.65);
          const px = left + (p.x + 0.5) / categories.length * (right - left);
          return <rect key={i} x={px - width / 2} y={Math.min(y(0), y(p.y))} width={width} height={Math.abs(y(0) - y(p.y))} rx="2" />;
        }) : type === 'display.scatter' ? points.map((p, i) => <circle key={i} cx={x(p.x)} cy={y(p.y)} r="3" />)
          : <polyline points={points.map(p => `${x(p.x)},${y(p.y)}`).join(' ')} fill="none" strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round" />}
      </g>)}
      {props.unit ? <text x={right} y={height - 2} textAnchor="end" fontSize="12" fill="var(--rc-muted, #53665D)">{String(props.unit)}</text> : null}
    </svg>
    {seriesKey && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12 }}>
      {[...groups.keys()].map((key, i) => <span key={key}><span style={{ color: colors[i % colors.length] }}>●</span> {key}</span>)}
    </div>}
  </figure>;
}
