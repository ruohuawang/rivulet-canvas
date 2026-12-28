import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@rcp/design-system';
import { CATALOG, getDefaultProps, getPorts, validateNodeProps } from '@rcp/components/catalog';
import { NodeRenderer } from '@rcp/components';
import { TEMPLATES, buildTemplate } from '@rcp/components';
import { evaluateAst, parseExpression } from '@rcp/runtime';
import type { Json, RcpNode } from '@rcp/protocol';

function Playground() {
  const types = Object.keys(CATALOG).sort();
  const [type, setType] = useState(types[0]);
  const [propsText, setPropsText] = useState(() => JSON.stringify(getDefaultProps(types[0]), null, 2));
  const [theme, setTheme] = useState<'mist' | 'paper' | 'midnight' | 'blueprint'>('mist');
  const [expr, setExpr] = useState('sum(range(1, 6)) + sin(0) * 2');
  const [width, setWidth] = useState(420);
  const [height, setHeight] = useState(260);

  const def = CATALOG[type];
  const node: RcpNode = useMemo(() => ({
    id: 'playground-node', type, componentVersion: 1, parentId: null,
    transform: { x: 0, y: 0, width, height, rotation: 0 },
    z: 1, locked: false, hidden: false,
    props: (() => { try { return JSON.parse(propsText) as Record<string, Json>; } catch { return {}; } })(),
    style: {}, bindings: {}, sourceIds: [],
  }), [type, propsText, width, height]);
  const issues = validateNodeProps(node);
  const ports = getPorts(type) ?? [];
  const exprResult = useMemo(() => {
    try { return String(evaluateAst(parseExpression(expr), {})); }
    catch (e) { return `ERROR: ${(e as Error).message}`; }
  }, [expr]);
  const dark = theme === 'midnight' || theme === 'blueprint';

  return (
    <div className="rc-app" data-theme={theme} style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header style={{ height: 52, display: 'flex', gap: 10, alignItems: 'center', padding: '0 16px', borderBottom: '1px solid var(--rc-border)', background: 'var(--rc-surface)' }}>
        <strong>Rivulet Canvas · Component Playground</strong>
        <span className="rc-badge">{types.length} components</span>
        <span style={{ flex: 1 }} />
        <select className="rc-select" style={{ width: 112 }} value={theme} onChange={e => setTheme(e.target.value as typeof theme)} aria-label="Theme">
          {['mist', 'paper', 'midnight', 'blueprint'].map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <button type="button" className="rc-btn" onClick={() => {
          const counts = TEMPLATES.map(t => `${t.title}: ${Object.keys(buildTemplate(t.id).nodes).length} nodes`).join(' · ');
          alert(counts);
        }}>Template summary</button>
      </header>
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <aside style={{ width: 240, borderRight: '1px solid var(--rc-border)', padding: 10, overflow: 'auto', maxHeight: 'calc(100vh - 52px)' }} className="rc-scroll">
          <div className="rc-label" style={{ marginBottom: 8 }}>Component catalog</div>
          {types.map(t => <button key={t} type="button" className={`rc-btn rc-btn-ghost ${type === t ? 'rc-btn-active' : ''}`}
            style={{ width: '100%', justifyContent: 'flex-start', marginBottom: 2 }} onClick={() => { setType(t); setPropsText(JSON.stringify(getDefaultProps(t), null, 2)); }}>
            {t}
          </button>)}
        </aside>
        <main style={{ flex: 1, padding: 20, display: 'flex', flexDirection: 'column', gap: 16, overflow: 'auto' }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <div><strong>{def?.label ?? type}</strong><div className="rc-label">{def?.category}</div></div>
            <span style={{ flex: 1 }} />
            <label className="rc-label">W <input className="rc-input" style={{ width: 70 }} type="number" value={width} onChange={e => setWidth(Number(e.target.value) || 100)} /></label>
            <label className="rc-label">H <input className="rc-input" style={{ width: 70 }} type="number" value={height} onChange={e => setHeight(Number(e.target.value) || 100)} /></label>
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <div data-testid="playground-preview" data-component-type={type} style={{ width, height, border: '1px solid var(--rc-border)', borderRadius: 'var(--rc-radius-md)', background: 'var(--rc-surface)', boxShadow: 'var(--rc-shadow)', overflow: 'hidden' }}>
              <NodeRenderer
                node={node}
                resolvedProps={node.props}
                variables={{}}
                dark={dark}
                onControlCommit={value => {
                  try {
                    const parsed = JSON.parse(propsText) as Record<string, Json>;
                    const key = 'checked' in parsed ? 'checked' : 'value';
                    setPropsText(JSON.stringify({ ...parsed, [key]: value }, null, 2));
                  } catch { /* keep user JSON draft intact */ }
                }}
              />
            </div>
            <div style={{ flex: 1, minWidth: 260 }}>
              <div className="rc-label">Props JSON</div>
              <textarea className="rc-textarea rc-mono" rows={14} value={propsText} onChange={e => setPropsText(e.target.value)} aria-label="Props JSON" />
              <div className="rc-label" style={{ marginTop: 8 }}>Validation: {issues.length ? issues.map(i => i.message).join('; ') : 'PASS'}</div>
              <div className="rc-label">Ports: {ports.map(p => `${p.id}(${p.direction})`).join(', ') || 'none'}</div>
            </div>
          </div>
          <div style={{ borderTop: '1px solid var(--rc-border)', paddingTop: 14 }}>
            <div className="rc-label">Safe expression evaluator (no eval / Function / host globals)</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <input className="rc-input rc-mono" value={expr} onChange={e => setExpr(e.target.value)} aria-label="Expression" />
              <span className="rc-badge rc-badge-organic">{exprResult}</span>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
createRoot(root).render(<React.StrictMode><Playground /></React.StrictMode>);
