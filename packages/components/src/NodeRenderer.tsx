import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getStroke } from 'perfect-freehand';
import type { Json, RcpNode, Variable, VectorScene } from '@rcp/protocol';
import { VectorDiagram } from './VectorDiagram';
import { evaluateAst, parseExpression } from '@rcp/runtime';
import { mulberry32 } from '@rcp/runtime';
import { getComponent, getDefaultProps, validateNodeProps } from './registry';
import { InlinePlot } from './InlinePlot';

const VegaChart = React.lazy(() => import('./VegaChart').then(m => ({ default: m.VegaChart })));
const Surface3D = React.lazy(() => import('./Surface3D').then(m => ({ default: m.Surface3D })));

export interface NodeRenderContext {
  node: RcpNode;
  resolvedProps: Record<string, Json>;
  variables: Record<string, Variable>;
  dark: boolean;
  selected?: boolean;
  readOnly?: boolean;
  inline?: boolean;
  onControlStart?: () => void;
  onControlTransient?: (value: Json) => void;
  onControlCommit?: (value: Json) => void;
  onSimulationAction?: (action: 'play' | 'pause' | 'step' | 'reset') => void;
  simPlaying?: boolean;
  assets?: Record<string, string>;
}

export function resolveNodeProps(node: RcpNode, variables: Record<string, Variable>): Record<string, Json> {
  const props: Record<string, Json> = { ...getDefaultProps(node.type), ...node.props };
  for (const [propName, varRef] of Object.entries(node.bindings)) {
    const [root, field] = varRef.split('.');
    if (!Object.prototype.hasOwnProperty.call(variables, root)) continue;
    const val = variables[root].value;
    if (field && Array.isArray(val)) props[propName] = field === 'x' ? val[0] : field === 'y' ? val[1] : val;
    else props[propName] = val;
  }
  if ((node.type === 'display.line' || node.type === 'display.bar') && Array.isArray(props.categoryLabels) && Array.isArray(props.data)) {
    const labels = props.categoryLabels;
    props.data = props.data.map((value, index) => ({ x: String(labels[index] ?? index), y: value }));
  }
  return props;
}

function strokePath(pts: number[][], size: number, thinning: number, smoothing: number): string {
  if (pts.length < 2) return '';
  const outline = getStroke(pts, { size, thinning, smoothing, streamline: 0.5, easing: t => t });
  if (!outline.length) return '';
  return 'M ' + outline.map(p => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L ') + ' Z';
}

function safeInlineMarkdown(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^\s)]+)\))/g;
  let last = 0, m: RegExpExecArray | null, key = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    if (token.startsWith('**')) out.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('*')) out.push(<em key={key++}>{token.slice(1, -1)}</em>);
    else if (token.startsWith('`')) out.push(<code key={key++} className="rc-mono">{token.slice(1, -1)}</code>);
    else if (token.startsWith('[')) {
      const label = token.slice(1, token.indexOf(']'));
      out.push(<a key={key++} href={m[2]} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--rc-agent)' }}>{label}</a>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function MarkdownView({ markdown }: { markdown: string }) {
  const lines = markdown.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0, key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i++]);
      i++;
      blocks.push(<pre key={key++} className="rc-mono" style={{ background: 'var(--rc-canvas)', padding: 8, borderRadius: 8, overflow: 'auto', margin: '6px 0' }}>{code.join('\n')}</pre>);
      continue;
    }
    if (/^#{1,4}\s/.test(line)) {
      const level = line.match(/^#+/)![0].length;
      const size = level === 1 ? 18 : level === 2 ? 15 : 13;
      blocks.push(<div key={key++} style={{ fontSize: size, fontWeight: 600, margin: '6px 0 3px' }}>{safeInlineMarkdown(line.replace(/^#+\s/, ''))}</div>);
    } else if (/^\s*[-*]\s/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s/, ''));
      blocks.push(<ul key={key++} style={{ margin: '4px 0', paddingLeft: 18 }}>{items.map((it, idx) => <li key={idx}>{safeInlineMarkdown(it)}</li>)}</ul>);
      continue;
    } else if (line.trim() === '') { i++; continue; }
    else {
      const para: string[] = [];
      while (i < lines.length && lines[i].trim() !== '' && !/^#{1,4}\s|^\s*[-*]\s|^```/.test(lines[i])) para.push(lines[i++]);
      blocks.push(<p key={key++} style={{ margin: '3px 0' }}>{safeInlineMarkdown(para.join(' '))}</p>);
      continue;
    }
    i++;
  }
  return <div style={{ fontSize: 'inherit', lineHeight: 1.6, overflowWrap: 'anywhere' }}>{blocks}</div>;
}

export function LatexView({ tex, displayMode }: { tex: string; displayMode: boolean }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void import('katex').then(({ default: katex }) => {
      if (!alive) return;
      try { setHtml(katex.renderToString(tex, { throwOnError: false, displayMode, trust: false, strict: 'warn', output: 'mathml' })); }
      catch { setHtml(`<span>${tex.replace(/[<>&]/g, '')}</span>`); }
    }).catch(() => { if (alive) setHtml(`<span>${tex.replace(/[<>&]/g, '')}</span>`); });
    return () => { alive = false; };
  }, [tex, displayMode]);
  return <div style={{ overflowX: 'auto' }} dangerouslySetInnerHTML={{ __html: html ?? `<span>${tex.replace(/[<>&]/g, '')}</span>` }} />;
}

function safeMathSvg(expression: string, variable: string, xMin: number, xMax: number, scope: Record<string, number>, dark: boolean, title: string, overlayValues?: Json) {
  const W = 300, H = 160;
  try {
    const ast = parseExpression(expression);
    const samples: string[] = [];
    let minY = Infinity, maxY = -Infinity;
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i <= 120; i++) {
      const x = xMin + (xMax - xMin) * (i / 120);
      const val = evaluateAst(ast, { ...scope, [variable]: x });
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;
      const clamped = val;
      minY = Math.min(minY, clamped); maxY = Math.max(maxY, clamped);
      pts.push({ x, y: clamped });
    }
    if (!pts.length) return <div className="rc-muted">No finite samples for "{expression}"</div>;
    const span = Math.max(maxY - minY, 0.001);
    for (const p of pts) {
      const sx = ((p.x - xMin) / (xMax - xMin)) * (W - 24) + 12;
      const sy = H - 16 - ((p.y - minY) / span) * (H - 32);
      samples.push(`${sx.toFixed(1)},${sy.toFixed(1)}`);
    }
    const axisY = H - 16 - ((0 - minY) / span) * (H - 32);
    const overlayPts: { x: number; y: number }[] = [];
    if (Array.isArray(overlayValues)) {
      for (const item of overlayValues.slice(0, 500)) {
        let ox: number | null = null;
        let oy: number | null = null;
        if (typeof item === 'number' && Number.isFinite(item)) {
          try {
            const v = evaluateAst(ast, { ...scope, [variable]: item });
            if (typeof v === 'number' && Number.isFinite(v)) { ox = item; oy = v; }
          } catch { /* skip non-evaluable overlay sample */ }
        } else if (item && typeof item === 'object' && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          if (typeof rec.x === 'number' && typeof rec.y === 'number' && Number.isFinite(rec.x) && Number.isFinite(rec.y)) {
            ox = rec.x; oy = rec.y;
          }
        }
        if (ox !== null && oy !== null) overlayPts.push({ x: ox, y: oy });
      }
    }
    const toSx = (x: number) => ((x - xMin) / (xMax - xMin)) * (W - 24) + 12;
    const toSy = (y: number) => H - 16 - ((y - minY) / span) * (H - 32);
    return (
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" role="img" aria-label={title}>
        <line x1={12} y1={Math.max(8, Math.min(H - 8, axisY))} x2={W - 12} y2={Math.max(8, Math.min(H - 8, axisY))} stroke={dark ? '#46534D' : '#DCE5DF'} strokeWidth={1} />
        <polyline fill="none" stroke={dark ? '#A4C7B7' : '#5A8A77'} strokeWidth={2} points={samples.join(' ')} />
        {overlayPts.map((pt, i) => {
          const sx = toSx(pt.x), sy = toSy(pt.y);
          if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
          const isLast = i === overlayPts.length - 1;
          return <circle key={i} cx={Math.max(4, Math.min(W - 4, sx))} cy={Math.max(4, Math.min(H - 4, sy))} r={isLast ? 4.2 : 2.6} fill={isLast ? 'var(--rc-annotation)' : 'var(--rc-organic)'} stroke={isLast ? 'var(--rc-text)' : 'none'} strokeWidth={1} />;
        })}
        <text x="12" y="12" fontSize="10" fill={dark ? '#B4C4BC' : '#53665D'}>{title}</text>
      </svg>
    );
  } catch (e) {
    return <div className="rc-muted" style={{ fontSize: 11 }}>Expression error: {(e as Error).message}</div>;
  }
}

function formatValue(value: Json, precision: number, unit = ''): string {
  if (typeof value === 'number') return `${value.toFixed(Math.max(0, Math.min(10, precision)))}${unit ? ' ' + unit : ''}`;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function SliderControl({ ctx }: { ctx: NodeRenderContext }) {
  const p = ctx.resolvedProps;
  const min = Number(p.min ?? 0), max = Number(p.max ?? 1), step = Number(p.step ?? 0.01);
  const value = Number(p.value ?? min);
  const [draft, setDraftState] = useState(value);
  const draftRef = useRef(value);
  const setDraft = (next: number) => { draftRef.current = next; setDraftState(next); };
  const dirty = useRef(false);
  useEffect(() => { if (!dirty.current) setDraft(value); }, [value]);
  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    ctx.onControlCommit?.(draftRef.current);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, height: '100%', justifyContent: 'center' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span className="rc-label">{String(p.label ?? 'Slider')}</span>
        <span className="rc-mono" style={{ fontWeight: 600 }}>{formatValue(draft, Number(p.precision ?? 3), typeof p.unit === 'string' ? p.unit : '')}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={draft} aria-label={String(p.label ?? 'Slider')}
        disabled={ctx.readOnly}
        data-control-kind="slider"
        onPointerDown={e => { e.stopPropagation(); ctx.onControlStart?.(); }}
        onKeyDown={e => { e.stopPropagation(); }}
        onChange={e => { dirty.current = true; const v = Number(e.target.value); setDraft(v); ctx.onControlTransient?.(v); }}
        onPointerUp={e => { e.stopPropagation(); commit(); }}
        onKeyUp={commit}
        onBlur={commit}
        style={{ width: '100%', accentColor: 'var(--rc-organic)' }} />
    </div>
  );
}

function JoystickControl({ ctx }: { ctx: NodeRenderContext }) {
  const p = ctx.resolvedProps;
  const radius = Number(p.radius ?? 54);
  const initial = Array.isArray(p.value) ? p.value as number[] : [0, 0];
  const [draft, setDraftState] = useState<number[]>(initial);
  const draftRef = useRef<number[]>(initial);
  const setDraft = (next: number[]) => { draftRef.current = next; setDraftState(next); };
  const dirty = useRef(false);
  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => { if (!dirty.current) setDraft(initial); }, [initial[0], initial[1]]);
  const update = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > radius) { dx = dx / len * radius; dy = dy / len * radius; }
    const v = [Number((dx / radius).toFixed(4)), Number((-dy / radius).toFixed(4))];
    dirty.current = true;
    setDraft(v);
    ctx.onControlTransient?.(v);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%' }}>
      <span className="rc-label">{String(p.label ?? 'Joystick')}</span>
      <svg ref={svgRef} width={radius * 2 + 12} height={radius * 2 + 12} viewBox={`0 0 ${radius * 2 + 12} ${radius * 2 + 12}`}
        tabIndex={ctx.readOnly ? -1 : 0} role="slider" aria-label={String(p.label ?? 'Joystick')} aria-valuemin={-1} aria-valuemax={1} aria-valuenow={Number((draft[0] ?? 0).toFixed(2))}
        data-control-kind="joystick"
        style={{ touchAction: 'none', cursor: ctx.readOnly ? 'default' : 'crosshair' }}
        onPointerDown={e => { if (ctx.readOnly) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); ctx.onControlStart?.(); update(e); }}
        onPointerMove={e => { if (!ctx.readOnly && e.buttons === 1) { e.stopPropagation(); update(e); } }}
        onPointerUp={e => { e.stopPropagation(); if (!ctx.readOnly) commit(); }}
        onKeyDown={e => {
          e.stopPropagation();
          if (ctx.readOnly) return;
          const step = 0.05;
          const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
          const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
          if (!dx && !dy) return;
          e.preventDefault();
          const next = [Math.max(-1, Math.min(1, Number(((draftRef.current[0] ?? 0) + dx).toFixed(4)))), Math.max(-1, Math.min(1, Number(((draftRef.current[1] ?? 0) + dy).toFixed(4))))];
          dirty.current = false;
          setDraft(next);
          ctx.onControlCommit?.(next);
        }}>
        <circle cx={radius + 6} cy={radius + 6} r={radius} fill="var(--rc-canvas)" stroke="var(--rc-border)" />
        <line x1={radius + 6} y1={6} x2={radius + 6} y2={radius * 2 + 6} stroke="var(--rc-border)" strokeDasharray="3 3" />
        <line x1={6} y1={radius + 6} x2={radius * 2 + 6} y2={radius + 6} stroke="var(--rc-border)" strokeDasharray="3 3" />
        <circle cx={radius + 6 + (draft[0] ?? 0) * radius} cy={radius + 6 - (draft[1] ?? 0) * radius} r={9} fill="var(--rc-organic)" stroke="var(--rc-text)" strokeWidth={1} />
      </svg>
      <span className="rc-mono rc-muted">[{draft[0]?.toFixed(2)}, {draft[1]?.toFixed(2)}]</span>
    </div>
  );
  function commit() {
    if (!dirty.current) return;
    dirty.current = false;
    ctx.onControlCommit?.(draftRef.current);
  }
}

function KnobControl({ ctx }: { ctx: NodeRenderContext }) {
  const p = ctx.resolvedProps;
  const min = Number(p.min ?? 0), max = Number(p.max ?? 1), value = Number(p.value ?? min);
  const [draft, setDraftState] = useState(value);
  const draftRef = useRef(value);
  const setDraft = (next: number) => { draftRef.current = next; setDraftState(next); };
  const dirty = useRef(false);
  useEffect(() => { if (!dirty.current) setDraft(value); }, [value]);
  const angle = -135 + ((draft - min) / Math.max(max - min, 1e-9)) * 270;
  const rad = (angle * Math.PI) / 180;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%' }}>
      <span className="rc-label">{String(p.label ?? 'Knob')}</span>
      <svg width={76} height={76} viewBox="0 0 80 80" style={{ touchAction: 'none', cursor: ctx.readOnly ? 'default' : 'ns-resize' }}
        tabIndex={ctx.readOnly ? -1 : 0} role="slider" aria-label={String(p.label ?? 'Knob')} aria-valuemin={min} aria-valuemax={max} aria-valuenow={Number(draft.toFixed(4))}
        data-control-kind="knob"
        onPointerDown={e => { if (ctx.readOnly) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); ctx.onControlStart?.(); dirty.current = true; }}
        onPointerMove={e => {
          if (ctx.readOnly || e.buttons !== 1) return;
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const dy = rect.top + rect.height / 2 - e.clientY;
          const next = Math.min(max, Math.max(min, draftRef.current + dy * (max - min) / 160));
          setDraft(next); ctx.onControlTransient?.(next);
        }}
        onPointerUp={e => { e.stopPropagation(); if (!ctx.readOnly && dirty.current) { dirty.current = false; ctx.onControlCommit?.(draftRef.current); } }}
        onKeyDown={e => {
          e.stopPropagation();
          if (ctx.readOnly) return;
          const step = Math.max((max - min) / 100, Number(p.step ?? 0.01));
          const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
          if (!dir) return;
          e.preventDefault();
          const next = Math.min(max, Math.max(min, Number((draftRef.current + dir * step).toFixed(6))));
          dirty.current = false;
          setDraft(next);
          ctx.onControlCommit?.(next);
        }}>
        <circle cx={40} cy={40} r={32} fill="var(--rc-canvas)" stroke="var(--rc-border)" strokeWidth={2} />
        <line x1={40} y1={40} x2={40 + Math.cos(rad) * 24} y2={40 + Math.sin(rad) * 24} stroke="var(--rc-organic)" strokeWidth={4} strokeLinecap="round" />
      </svg>
      <span className="rc-mono">{draft.toFixed(2)}</span>
    </div>
  );
}

export function NodeRenderer(ctx: NodeRenderContext) {
  const { node, resolvedProps: p, variables, dark, readOnly } = ctx;
  const type = node.type;
  const definition = getComponent(type);
  const issues = useMemo(() => validateNodeProps(node), [node]);

  const shell = (children: React.ReactNode, extraStyle: React.CSSProperties = {}) => (
    <div style={{ width: '100%', height: ctx.inline ? 'auto' : '100%', padding: ctx.inline ? 0 : 10, boxSizing: 'border-box', overflow: ctx.inline ? 'visible' : 'hidden', borderRadius: ctx.inline ? 0 : 'var(--rc-radius-md)', ...extraStyle }}>
      {children}
    </div>
  );

  if (!definition) {
    return shell(
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 6, border: '1px dashed var(--rc-annotation)', borderRadius: 'var(--rc-radius-sm)', padding: 10 }}>
        <span className="rc-badge rc-badge-warn">Unknown component · read-only placeholder</span>
        <strong className="rc-mono">{node.type}</strong>
        <span className="rc-label">Original data preserved; component v{node.componentVersion} not registered.</span>
        <pre className="rc-mono rc-muted" style={{ margin: 0, overflow: 'auto', fontSize: 10 }}>{JSON.stringify(node.props).slice(0, 400)}</pre>
      </div>,
    );
  }

  if (issues.length) {
    return shell(<div className="rc-badge rc-badge-warn" title={issues.map(i => i.message).join('; ')}>Invalid component props: {issues[0].message}</div>);
  }

  switch (type) {
    case 'diagram.vector': return <VectorDiagram scene={p.scene as unknown as VectorScene} label={String(p.label ?? 'Vector diagram')}
      weights={Array.isArray(p.weights) ? p.weights : undefined} />;
    case 'primitive.rect': {
      const description = typeof p.description === 'string' ? p.description : '';
      return <div data-rcp-card="true" style={{ width: '100%', height: '100%', background: String(p.fill ?? 'var(--rc-surface)'), border: `${Number(p.strokeWidth ?? 1.5)}px solid ${String(p.stroke ?? 'var(--rc-organic)')}`, borderRadius: Number(p.radius ?? 12), opacity: Number(p.opacity ?? 1), boxSizing: 'border-box', display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: 14 }}>
        <div style={{ width: '100%', marginTop: 'auto', marginBottom: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: description ? 6 : 0 }}>
          <span style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.35, textAlign: 'center', overflowWrap: 'anywhere', wordBreak: 'break-word', maxWidth: '100%' }}>{String(p.label ?? '')}</span>
          {description ? <span style={{ fontSize: 12.5, lineHeight: 1.45, color: 'var(--rc-muted)', textAlign: 'center', overflowWrap: 'anywhere', wordBreak: 'break-word', maxWidth: '100%' }}>{description}</span> : null}
        </div>
      </div>;
    }
    case 'primitive.ellipse':
      return <div style={{ width: '100%', height: '100%', background: String(p.fill ?? 'var(--rc-organic)'), border: `${Number(p.strokeWidth ?? 1.5)}px solid ${String(p.stroke ?? 'var(--rc-border)')}`, borderRadius: '50%', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ fontSize: 12 }}>{String(p.label ?? '')}</span>
      </div>;
    case 'primitive.text':
      return shell(<div style={{ fontSize: Number(p.fontSize ?? 14), fontWeight: p.bold ? 600 : 400, textAlign: (p.align as 'left' | 'center' | 'right') ?? 'left', whiteSpace: 'pre-wrap' }}>{String(p.text ?? p.label ?? '')}</div>);
    case 'primitive.arrow':
      return <svg viewBox="0 0 160 40" width="100%" height="100%">
        <line x1={6} y1={20} x2={140} y2={20} stroke={String(p.color ?? 'var(--rc-muted)')} strokeWidth={Number(p.strokeWidth ?? 2)} />
        <polygon points={`150,20 ${140 - Number(p.headSize ?? 10)},${20 - Number(p.headSize ?? 10) / 2} ${140 - Number(p.headSize ?? 10)},${20 + Number(p.headSize ?? 10) / 2}`} fill={String(p.color ?? 'var(--rc-muted)')} />
      </svg>;
    case 'primitive.image': {
      const src = typeof p.src === 'string' ? p.src : '';
      const data = src && ctx.assets ? ctx.assets[src] : undefined;
      // Read-only Ghost previews never fetch remote media; only already-embedded data URLs render.
      const safeUrl = data ?? (!readOnly && /^https?:\/\//i.test(src) ? src : '');
      return shell(safeUrl
        ? <img src={safeUrl} alt={String(p.alt ?? p.label ?? '')} style={{ width: '100%', height: '100%', objectFit: (p.fit as 'cover' | 'contain') ?? 'cover', borderRadius: 8 }} draggable={false} />
        : <div className="rc-muted" style={{ fontSize: 12, textAlign: 'center', padding: 16 }}>Image asset not embedded in text export<br /><span className="rc-mono">{src || 'no src'}</span></div>);
    }
    case 'primitive.stroke': {
      const pts = Array.isArray(p.points) ? p.points as number[][] : [];
      const path = strokePath(pts, Number(p.size ?? 4), Number(p.thinning ?? 0.5), Number(p.smoothing ?? 0.5));
      return <svg viewBox="0 0 200 120" width="100%" height="100%" preserveAspectRatio="none"><path d={path} fill={String(p.color ?? 'var(--rc-text)')} /></svg>;
    }
    case 'primitive.group':
      return <div data-rcp-group="true" style={{ width: '100%', height: '100%', border: '1px dashed var(--rc-border)', borderRadius: 14, padding: '8px 12px', boxSizing: 'border-box', pointerEvents: 'none', background: 'color-mix(in srgb, var(--rc-surface) 45%, transparent)' }}>
        <span className="rc-label" style={{ display: 'block', fontSize: 12.5, lineHeight: '18px', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{String(p.label ?? 'Group')}</span>
      </div>;
    case 'primitive.frame':
      return <div style={{ width: '100%', height: '100%', border: '1px solid var(--rc-border)', borderRadius: 'var(--rc-radius-lg)', background: String(p.background ?? 'var(--rc-surface)'), boxShadow: 'var(--rc-shadow)', overflow: p.clip === false ? 'visible' : 'hidden', pointerEvents: 'none', boxSizing: 'border-box' }}>
        <div style={{ height: 30, borderBottom: '1px solid var(--rc-border)', padding: '6px 12px', fontSize: 12, fontWeight: 600 }}>{String(p.label ?? 'Frame')}</div>
      </div>;

    case 'rich.markdown': return shell(<MarkdownView markdown={String(p.markdown ?? '')} />);
    case 'rich.latex': return shell(<LatexView tex={String(p.tex ?? '')} displayMode={Boolean(p.displayMode)} />);
    case 'rich.code': return shell(<pre className="rc-mono" style={{ margin: 0, overflow: 'auto', height: '100%', fontSize: 11, background: 'var(--rc-canvas)', padding: 8, borderRadius: 8 }}><code>{String(p.code ?? '')}</code></pre>);
    case 'rich.table': {
      let rows: Json[][] = Array.isArray(p.rows) ? p.rows as Json[][] : [];
      if (p.linked === true) {
        const base = Number(variables.baseYield?.value ?? 0.02);
        const shock = Number(variables.scenarioRate?.value ?? 0.02);
        const horizon = Math.max(1, Math.min(20, Number(variables.horizonYears?.value ?? 5)));
        rows = Array.from({ length: horizon }, (_, i) => [i + 1, `${((base + shock * Math.sqrt(i + 1)) * 100).toFixed(2)}%`]);
      }
      const columns = Array.isArray(p.columns) ? p.columns as string[] : [];
      return shell(<div style={{ overflow: 'auto', height: '100%' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead><tr>{columns.map((c, i) => <th key={i} style={{ textAlign: 'left', borderBottom: '1px solid var(--rc-border)', padding: '4px 6px', color: 'var(--rc-muted)', fontWeight: 600 }}>{c}</th>)}</tr></thead>
          <tbody>{rows.slice(0, 40).map((r, i) => <tr key={i}>{(Array.isArray(r) ? r : [r]).map((cell, j) => <td key={j} style={{ padding: '4px 6px', borderBottom: '1px solid var(--rc-border)', fontVariantNumeric: 'tabular-nums' }}>{String(cell ?? '')}</td>)}</tr>)}</tbody>
        </table>
      </div>);
    }
    case 'rich.document': {
      const blocks = Array.isArray(p.blocks) ? p.blocks as Record<string, Json>[] : [];
      return shell(<div style={{ overflow: 'auto', height: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {String(p.title ?? '') ? <strong>{String(p.title)}</strong> : null}
        {blocks.map((b, i) => {
          if (b.type === 'objectRef') {
            const ref = String(b.objectId ?? '');
            return <div key={i} className="rc-badge rc-badge-organic">Embedded reference → {ref || '(missing)'}</div>;
          }
          return <div key={i}>{String(b.text ?? '')}</div>;
        })}
      </div>);
    }

    case 'control.slider': return shell(<SliderControl ctx={ctx} />, { padding: 8 });
    case 'control.knob': return shell(<KnobControl ctx={ctx} />, { padding: 6 });
    case 'control.switch':
      return shell(<button type="button" role="switch" aria-checked={Boolean(p.checked)} aria-label={String(p.label ?? 'Switch')}
        disabled={readOnly}
        onPointerDown={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
        onClick={() => ctx.onControlCommit?.(!p.checked)}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', height: '100%', background: 'transparent', border: 'none', padding: 4 }}>
        <span className="rc-label">{String(p.label ?? 'Switch')}</span>
        <span style={{ width: 38, height: 22, borderRadius: 999, background: p.checked ? 'var(--rc-organic)' : 'var(--rc-border)', position: 'relative' }}>
          <span style={{ position: 'absolute', top: 3, left: p.checked ? 19 : 3, width: 16, height: 16, borderRadius: '50%', background: '#fff', transition: 'left 150ms ease' }} />
        </span>
      </button>, { padding: 8 });
    case 'control.select':
      return shell(<div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span className="rc-label">{String(p.label ?? 'Select')}</span>
        <select className="rc-select" value={String(p.value ?? '')} disabled={readOnly} onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
          onChange={e => ctx.onControlCommit?.(e.target.value)}>
          {(Array.isArray(p.options) ? p.options as string[] : []).map(o => <option key={o} value={o}>{o}</option>)}
        </select>
      </div>, { padding: 8 });
    case 'control.joystick2d': return shell(<JoystickControl ctx={ctx} />, { padding: 6 });
    case 'control.point': {
      const v = Array.isArray(p.value) ? p.value as number[] : [0, 0];
      return <svg width="100%" height="100%" viewBox="0 0 48 48" onPointerDown={e => { e.stopPropagation(); if (!readOnly) ctx.onControlStart?.(); }} onKeyDown={e => e.stopPropagation()}>
        <circle cx={24 + (v[0] ?? 0) * 18} cy={24 + (v[1] ?? 0) * 18} r={10} fill={String(p.color ?? 'var(--rc-annotation)')} stroke="var(--rc-text)" />
      </svg>;
    }

    case 'display.line': case 'display.scatter': case 'display.bar':
      if (ctx.inline) return <InlinePlot type={type} props={p} />;
      return shell(<React.Suspense fallback={<span className="rc-label">Loading chart…</span>}>
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span className="rc-label">{String(p.label ?? '')}</span>
            {typeof p.unit === 'string' && p.unit ? <span className="rc-badge">unit: {p.unit}</span> : null}
          </div>
          <div style={{ flex: 1, minHeight: 0 }}><VegaChart type={type} props={p} dark={dark} /></div>
        </div>
      </React.Suspense>);
    case 'display.heatmap': case 'nn.activation': {
      const rows = Math.max(1, Math.min(20, Number(p.rows ?? 4))), cols = Math.max(1, Math.min(24, Number(p.cols ?? 8)));
      const values = Array.isArray(p.values) ? p.values as number[] : [];
      return shell(<div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="rc-label">{String(p.label ?? '')}</span>{p.illustrative ? <span className="rc-badge rc-badge-warn">schematic</span> : null}</div>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 2, flex: 1 }}>
          {Array.from({ length: rows * cols }, (_, i) => {
            const v = values[i] ?? (Math.sin(i * 12.9898 + 7) * 0.5 + 0.5);
            return <div key={i} title={`cell ${i}: ${Number(v).toFixed(3)}`} style={{ background: `color-mix(in srgb, var(--rc-organic) ${Math.round(Math.min(1, Math.max(0, Number(v))) * 100)}%, var(--rc-canvas))`, borderRadius: 2 }} />;
          })}
        </div>
      </div>);
    }
    case 'display.metric': {
      const val = p.value ?? 0;
      return shell(<div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', height: '100%', gap: 2 }}>
        <span className="rc-label">{String(p.label ?? 'Metric')}</span>
        <div className="rc-mono" style={{ fontSize: 22, fontWeight: 650, fontVariantNumeric: 'tabular-nums' }} data-metric-value="true">
          {formatValue(val, Number(p.precision ?? 4), typeof p.unit === 'string' ? p.unit : '')}
        </div>
        {typeof p.sourceNote === 'string' && p.sourceNote ? <span className="rc-label" style={{ fontSize: 10 }}>{p.sourceNote}</span> : null}
      </div>);
    }

    case 'math.function2d': {
      const scope: Record<string, number> = {};
      for (const [k, v] of Object.entries(variables)) if (v.type === 'number' && typeof v.value === 'number' && Number.isFinite(v.value)) scope[k] = v.value;
      const overlayVar = typeof p.overlay === 'string' ? p.overlay : '';
      const overlayValues = overlayVar ? variables[overlayVar]?.value : undefined;
      return shell(<React.Suspense fallback={<span className="rc-label">Loading plot…</span>}>
        {safeMathSvg(String(p.expression ?? 'x^2'), String(p.variable ?? 'x'), Number(p.xMin ?? -3), Number(p.xMax ?? 3), scope, dark, String(p.label ?? 'f(x)'), overlayValues)}
      </React.Suspense>);
    }
    case 'math.gradient': {
      const eta = Number(variables[String(p.etaVar ?? 'eta')]?.value ?? 0.2);
      const x0 = Number(variables[String(p.x0Var ?? 'x0')]?.value ?? 2.5);
      const steps = Math.max(1, Math.min(60, Number(p.steps ?? 20)));
      const currentStep = Number(variables[String(p.stepVar ?? 'stepIndex')]?.value ?? Math.floor(steps / 2));
      const W = 360, H = 185, pad = 22;
      const xs = Array.from({ length: steps + 1 }, (_, k) => x0 * Math.pow(1 - 2 * eta, k));
      const maxAbs = Math.max(0.5, ...xs.map(Math.abs));
      const toX = (k: number) => pad + (k / steps) * (W - pad * 2);
      const toY = (x: number) => H / 2 - (x / maxAbs) * (H / 2 - pad);
      const path = xs.map((x, k) => `${toX(k).toFixed(1)},${toY(x).toFixed(1)}`).join(' ');
      const oscillatory = Math.abs(Math.abs(1 - 2 * eta) - 1) < 1e-9;
      return shell(<div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="rc-label">{String(p.label ?? 'Gradient descent')} · f(x)=x²</span>
          <span className="rc-badge rc-badge-organic">{oscillatory ? 'η=1 · equal-amplitude oscillation' : `η=${eta.toFixed(2)}`}</span>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" role="img" aria-label="Gradient descent trajectory">
          <line x1={pad} y1={H / 2} x2={W - pad} y2={H / 2} stroke={dark ? '#46534D' : '#DCE5DF'} />
          <polyline fill="none" stroke={dark ? '#A4C7B7' : '#5A8A77'} strokeWidth={2.2} points={path} />
          {xs.map((x, k) => <circle key={k} cx={toX(k)} cy={toY(x)} r={k === Math.round(currentStep) ? 5 : 2.4} fill={k === Math.round(currentStep) ? 'var(--rc-annotation)' : 'var(--rc-organic)'} />)}
          <text x={pad} y={12} fontSize="10" fill={dark ? '#B4C4BC' : '#53665D'}>xₖ = x₀(1−2η)ᵏ   x₀={x0.toFixed(2)}   f(xₖ)={(xs[Math.round(currentStep)] ** 2).toFixed(6)}</text>
        </svg>
      </div>);
    }
    case 'math.vector': {
      const comps = Array.isArray(p.components) ? p.components as number[] : [0, 0];
      return shell(<div><span className="rc-label">{String(p.label ?? 'Vector')}</span><div className="rc-mono" style={{ fontSize: 18, marginTop: 8 }}>[ {comps.join(', ')} ]</div></div>);
    }
    case 'math.matrix': {
      const rows = Math.max(1, Number(p.rows ?? 2)), cols = Math.max(1, Number(p.cols ?? 2));
      const vals = Array.isArray(p.values) ? p.values as number[] : [];
      return shell(<div><span className="rc-label">{String(p.label ?? 'Matrix')}</span><table className="rc-mono" style={{ marginTop: 6, borderCollapse: 'collapse' }}>
        <tbody>{Array.from({ length: rows }, (_, r) => <tr key={r}>{Array.from({ length: cols }, (_, c) => <td key={c} style={{ padding: '4px 10px', textAlign: 'right', borderLeft: '1px solid var(--rc-border)', borderRight: '1px solid var(--rc-border)' }}>{vals[r * cols + c] ?? 0}</td>)}</tr>)}</tbody>
      </table></div>);
    }

    case 'sim.pendulum': {
      const theta = Number(variables[String(p.thetaVar ?? 'theta')]?.value ?? 0.8);
      const bobX = Number(variables[String(p.bobXVar ?? 'bobX')]?.value ?? Math.sin(theta));
      const bobY = Number(variables[String(p.bobYVar ?? 'bobY')]?.value ?? 1 - Math.cos(theta));
      const L = Number(variables[String(p.lengthVar ?? 'pendulumLength')]?.value ?? 1.6);
      const t = Number(variables[String(p.timeVar ?? 'simTime')]?.value ?? 0);
      const scale = 70 / Math.max(L, 0.5);
      const px = 150 + bobX * scale, py = 45 + (L - bobY) * scale;
      return shell(<div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="rc-label">{String(p.label ?? 'Pendulum')}</span><span className="rc-mono">t={t.toFixed(2)}s · θ={theta.toFixed(3)}rad</span></div>
        <svg viewBox="0 0 300 210" width="100%" height="100%" role="img" aria-label="Pendulum state">
          <line x1={30} y1={45} x2={270} y2={45} stroke="var(--rc-border)" strokeDasharray="4 4" />
          <line x1={150} y1={45} x2={px} y2={py} stroke="var(--rc-text)" strokeWidth={2} />
          <circle cx={150} cy={45} r={4} fill="var(--rc-muted)" />
          <circle cx={px} cy={py} r={10} fill="var(--rc-organic)" stroke="var(--rc-text)" />
        </svg>
      </div>);
    }
    case 'sim.particles': {
      const count = Math.min(300, Math.max(1, Number(p.count ?? 48)));
      const seed = Number(p.seed ?? 42);
      const t = Number(variables[String(p.timeVar ?? 'simTime')]?.value ?? 0);
      const rand = mulberry32(seed);
      const particles = Array.from({ length: count }, () => ({ x: rand() * 300, y: rand() * 160, phase: rand() * Math.PI * 2 }));
      return shell(<div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <span className="rc-label">{String(p.label ?? 'Particles')} · seed={seed} · t={t.toFixed(2)}s</span>
        <svg viewBox="0 0 300 160" width="100%" height="100%">
          {particles.map((pt, i) => <circle key={i} cx={pt.x + Math.sin(t + pt.phase) * 8} cy={pt.y + Math.cos(t * 0.7 + pt.phase) * 6} r={2.2} fill={dark ? '#A8BDE2' : '#7E95B8'} opacity={0.8} />)}
        </svg>
      </div>);
    }
    case 'sim.timeline': {
      const t = Number(variables[String(p.timeVar ?? 'simTime')]?.value ?? 0);
      const duration = Number(p.duration ?? 12);
      return shell(<div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 8, height: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="rc-btn rc-btn-icon" aria-label={ctx.simPlaying ? 'Pause simulation' : 'Play simulation'} disabled={readOnly}
            onPointerDown={e => e.stopPropagation()} onClick={() => ctx.onSimulationAction?.(ctx.simPlaying ? 'pause' : 'play')}>{ctx.simPlaying ? '❚❚' : '▶'}</button>
          <button className="rc-btn rc-btn-icon" aria-label="Step simulation" disabled={readOnly} onPointerDown={e => e.stopPropagation()} onClick={() => ctx.onSimulationAction?.('step')}>⏭</button>
          <button className="rc-btn rc-btn-icon" aria-label="Reset simulation" disabled={readOnly} onPointerDown={e => e.stopPropagation()} onClick={() => ctx.onSimulationAction?.('reset')}>↺</button>
          <span className="rc-mono">{t.toFixed(2)} / {duration.toFixed(0)} s</span>
        </div>
        <div style={{ height: 6, borderRadius: 999, background: 'var(--rc-border)', overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${Math.min(100, (t / Math.max(duration, 0.001)) * 100)}%`, background: 'var(--rc-organic)' }} />
        </div>
      </div>);
    }

    case 'nn.layer': case 'nn.attention':
      return shell(<div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 13 }}>{String(p.label ?? type)}</strong>
          {p.illustrative ? <span className="rc-badge rc-badge-warn">illustrative</span> : null}
        </div>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {Array.from({ length: Math.min(12, Number(p.units ?? p.heads ?? 8)) }, (_, i) => <span key={i} style={{ width: 10, height: 10, borderRadius: 3, background: 'color-mix(in srgb, var(--rc-agent) 55%, var(--rc-surface))', border: '1px solid var(--rc-agent)' }} />)}
        </div>
        <span className="rc-label">{type === 'nn.layer' ? `${p.units ?? '—'} units` : `${p.heads ?? '—'} heads`}{typeof p.note === 'string' ? ` · ${p.note}` : ''}</span>
      </div>);
    case 'workflow.node':
      return shell(<div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <strong style={{ fontSize: 13 }}>{String(p.label ?? 'Compute')}</strong>
        <span className="rc-mono rc-muted" style={{ fontSize: 10 }}>{String(p.op ?? 'math.expression')}: {String(p.expression ?? '')}</span>
        <span className="rc-label">{Array.isArray(p.inputs) ? `${p.inputs.length} inputs` : 'pure local'}</span>
      </div>);
    case '3d.surface': case '3d.points': case '3d.axes':
      return shell(<React.Suspense fallback={<span className="rc-label">Loading 3D…</span>}>
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          <span className="rc-label">{String(p.label ?? type)}</span>
          <div style={{ flex: 1, minHeight: 0 }}><Surface3D type={type} props={p} variables={variables} dark={dark} /></div>
        </div>
      </React.Suspense>);
    default:
      return shell(<span>{definition.summarize(node, p)}</span>);
  }
}
