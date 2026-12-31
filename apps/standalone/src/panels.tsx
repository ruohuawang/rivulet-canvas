import React, { useMemo, useState } from 'react';
import { Eye, EyeOff, Lock, Unlock, Trash2, Check, X, Copy, Plus, Database, History, Code2, Layers, SlidersHorizontal, AlertTriangle } from 'lucide-react';
import type { Annotation, CompositionSource, Json } from '@rcp/protocol';
import { CompositionInspector } from './CompositionInspector';
import { computePreviewSelectionClosure } from '@rcp/core';
import { summarizeNode, CATALOG } from '@rcp/components/catalog';
import type { Workspace, ThemeId } from './state';

export type PanelId = 'layers' | 'inspector' | 'sources' | 'history' | 'code' | 'ghost';

export function LayersPanel({ ws }: { ws: Workspace }) {
  const doc = ws.doc;
  const [query, setQuery] = useState('');
  const nodes = useMemo(() => {
    if (!doc) return [];
    return Object.values(doc.nodes).filter(n =>
      !query || n.id.toLowerCase().includes(query.toLowerCase()) || String(n.props.label ?? '').toLowerCase().includes(query.toLowerCase()) || n.type.includes(query.toLowerCase())
    ).sort((a, b) => b.z - a.z);
  }, [doc, query]);
  if (!doc) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, height: '100%' }}>
      <input className="rc-input" placeholder="Filter layers…" value={query} onChange={e => setQuery(e.target.value)} aria-label="Filter layers" />
      <div className="rc-scroll" style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {nodes.map(n => {
          const selected = ws.selection.includes(n.id);
          return (
            <div key={n.id} data-layer-id={n.id} onClick={() => ws.setSelection([n.id])}
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 8px', borderRadius: 8, cursor: 'pointer',
                background: selected ? 'color-mix(in srgb, var(--rc-organic) 16%, transparent)' : 'transparent',
                border: '1px solid transparent', fontSize: 12 }}>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${n.id} · ${n.type}`}>
                {n.parentId ? '↳ ' : ''}{summarizeNode(n, n.props)}
              </span>
              <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost" style={{ width: 22, height: 22 }} aria-label={n.hidden ? 'Show' : 'Hide'}
                onClick={e => { e.stopPropagation(); void ws.commit([{ op: 'replace', path: `/nodes/${n.id}/hidden`, value: !n.hidden }]); }}>
                {n.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
              </button>
              <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost" style={{ width: 22, height: 22 }} aria-label={n.locked ? 'Unlock' : 'Lock'}
                onClick={e => { e.stopPropagation(); void ws.commit([{ op: 'replace', path: `/nodes/${n.id}/locked`, value: !n.locked }]); }}>
                {n.locked ? <Lock size={12} /> : <Unlock size={12} />}
              </button>
            </div>
          );
        })}
        {!nodes.length && <div className="rc-muted" style={{ padding: 12 }}>No matching objects</div>}
      </div>
      <div className="rc-label">{Object.keys(doc.nodes).length} nodes · {Object.keys(doc.edges).length} edges · r{ws.doc?.revision}</div>
    </div>
  );
}

function parseJsonField(text: string): Json | undefined {
  try { return JSON.parse(text) as Json; } catch { return undefined; }
}

export function InspectorPanel({ ws }: { ws: Workspace }) {
  const doc = ws.doc;
  const [propsText, setPropsText] = useState('');
  const [propsError, setPropsError] = useState('');
  const [titleText, setTitleText] = useState('');
  React.useEffect(() => { if (doc) setTitleText(doc.title); }, [doc?.id]);
  const selectedId = ws.selection[0];
  const node = doc && selectedId ? doc.nodes[selectedId] : undefined;
  const [editingProps, setEditingProps] = useState(false);

  React.useEffect(() => {
    setEditingProps(false);
    setPropsError('');
    if (node) setPropsText(JSON.stringify(node.props, null, 2));
  }, [selectedId, node?.props]);

  if (!doc) return null;

  const setTransform = (field: 'x' | 'y' | 'width' | 'height' | 'rotation', value: number) => {
    if (!node) return;
    if (!Number.isFinite(value)) return;
    void ws.commit([{ op: 'replace', path: `/nodes/${node.id}/transform/${field}`, value }]);
  };

  if (!node) {
    return (
      <div className="rc-scroll" style={{ overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="rc-label">Document</div>
        <input className="rc-input" aria-label="Document title" value={titleText}
          onChange={e => setTitleText(e.target.value)}
          onBlur={() => { if (titleText.trim() && titleText !== doc.title) void ws.commit([{ op: 'replace', path: '/title', value: titleText.trim() }]); }}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <div className="rc-label">Theme</div>
        <select className="rc-select" aria-label="Theme" value={ws.theme} onChange={e => ws.setTheme(e.target.value as ThemeId)}>
          <option value="mist">mist</option><option value="paper">paper</option>
          <option value="midnight">midnight</option><option value="blueprint">blueprint</option>
        </select>
        <div className="rc-label">Variables ({Object.keys(doc.variables).length})</div>
        {Object.entries(doc.variables).map(([id, v]) => (
          <div key={id} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: 8, borderRadius: 8, border: '1px solid var(--rc-border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="rc-mono" style={{ fontWeight: 600 }}>{id}</span>
              <span className="rc-badge">{v.type}</span>
            </div>
            {v.type === 'number' && typeof v.value === 'number' && typeof v.min === 'number' && typeof v.max === 'number'
              ? <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input type="range" min={v.min} max={v.max} step={v.step ?? 0.1} value={v.value}
                    onChange={e => ws.setControlTransient(id, Number(e.target.value))}
                    onMouseUp={e => void ws.commitControl(id, Number((e.target as HTMLInputElement).value))}
                    onTouchEnd={e => void ws.commitControl(id, Number((e.target as HTMLInputElement).value))}
                    aria-label={`Variable ${id}`} style={{ flex: 1 }} />
                  <span className="rc-mono" style={{ minWidth: 42, textAlign: 'right' }}>{v.value}</span>
                </div>
              : <span className="rc-mono">{JSON.stringify(v.value)}</span>}
          </div>
        ))}
        <div className="rc-label">Computations ({Object.keys(doc.computations).length})</div>
        {Object.entries(doc.computations).map(([id, c]) => (
          <div key={id} className="rc-mono" style={{ padding: 8, borderRadius: 8, border: '1px solid var(--rc-border)', fontSize: 11 }}>
            <strong>{id}</strong> · {c.op}<br />{JSON.stringify(c.inputs).slice(0, 140)} → {c.outputs.join(', ')}
          </div>
        ))}
        <div className="rc-label">Selected objects: {ws.selection.length}</div>
        {ws.selection.length > 1 && <div className="rc-label">Selected objects: {ws.selection.join(', ')}</div>}
      </div>
    );
  }

  const catalog = CATALOG[node.type];
  return (
    <div className="rc-scroll" style={{ overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
        <div>
          <div className="rc-label">{node.id}</div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{catalog?.label ?? node.type}</div>
        </div>
        <button type="button" className="rc-btn rc-btn-icon rc-btn-danger" aria-label="Delete selected"
          onClick={() => { void ws.commit([{ op: 'remove', path: `/nodes/${node.id}` }]); ws.setSelection([]); }}>
          <Trash2 size={15} />
        </button>
      </div>
      {node.props.compositionSource && <CompositionInspector key={`${doc.id}:${node.id}:${doc.revision}`} ws={ws} nodeId={node.id}
        source={node.props.compositionSource as unknown as CompositionSource} />}
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" className={`rc-btn ${node.locked ? 'rc-btn-active' : ''}`} onClick={() => void ws.commit([{ op: 'replace', path: `/nodes/${node.id}/locked`, value: !node.locked }])}>
          {node.locked ? <Lock size={13} /> : <Unlock size={13} />}{node.locked ? 'Locked' : 'Unlocked'}
        </button>
        <button type="button" className="rc-btn" onClick={() => void ws.commit([{ op: 'replace', path: `/nodes/${node.id}/hidden`, value: !node.hidden }])}>
          {node.hidden ? <EyeOff size={13} /> : <Eye size={13} />}{node.hidden ? 'Hidden' : 'Visible'}
        </button>
      </div>
      <div className="rc-label">Transform</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        {(['x', 'y', 'width', 'height', 'rotation'] as const).map(field => (
          <label key={field} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="rc-label">{field}</span>
            <input className="rc-input" type="number" step={field === 'rotation' ? 5 : 1} value={node.transform[field]}
              onChange={e => setTransform(field, Number(e.target.value))} aria-label={`Transform ${field}`} />
          </label>
        ))}
      </div>
      <div className="rc-label">Bindings</div>
      {Object.keys(node.bindings).length
        ? Object.entries(node.bindings).map(([prop, varRef]) => (
            <div key={prop} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <span>{prop}</span><span className="rc-mono" style={{ color: 'var(--rc-organic)' }}>{varRef}</span>
            </div>
          ))
        : <div className="rc-muted" style={{ fontSize: 12 }}>None</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="rc-label">Props (JSON)</span>
        <button type="button" className="rc-btn rc-btn-ghost" style={{ height: 24 }} onClick={() => {
          if (!editingProps) { setPropsText(JSON.stringify(node.props, null, 2)); setEditingProps(true); }
          else {
            const parsed = parseJsonField(propsText);
            if (parsed === undefined || typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) { setPropsError('Must be a JSON object'); return; }
            setPropsError('');
            setEditingProps(false);
            void ws.commit([{ op: 'replace', path: `/nodes/${node.id}/props`, value: parsed }]);
          }
        }}>{editingProps ? <><Check size={12} /> Apply</> : 'Edit'}</button>
      </div>
      {editingProps
        ? <textarea className="rc-textarea rc-mono" rows={10} value={propsText} onChange={e => setPropsText(e.target.value)} aria-label="Node props JSON" />
        : <pre className="rc-mono rc-scroll" style={{ margin: 0, padding: 8, background: 'var(--rc-canvas)', borderRadius: 8, maxHeight: 180, overflow: 'auto', fontSize: 11 }}>{JSON.stringify(node.props, null, 2)}</pre>}
      {propsError && <div style={{ color: 'var(--rc-danger)', fontSize: 12 }}>{propsError}</div>}
      <button type="button" className="rc-btn" onClick={() => void ws.commit([{ op: 'replace', path: `/nodes/${node.id}/z`, value: node.z + 1 }])}>
        Bring forward
      </button>
    </div>
  );
}

export function GhostPanel({ ws }: { ws: Workspace }) {
  const preview = ws.preview;
  const [selected, setSelected] = useState<string[] | null>(null);
  React.useEffect(() => { setSelected(null); }, [preview?.previewId]);
  if (!preview) return <div className="rc-muted" style={{ padding: 8, fontSize: 12 }}>No pending Agent proposals.</div>;
  const keys = preview.ghost.map(g => g.objectKey);
  const active = (selected ?? keys).filter(k => keys.includes(k));
  const stale = preview.baseRevision !== ws.doc?.revision;
  const closure = ws.doc ? computePreviewSelectionClosure(ws.doc, preview, active) : { keys: new Set(active), implied: [] as string[] };
  const variableChanges = preview.ghost.filter(g => g.objectKey.startsWith('variables/') || g.objectKey.startsWith('computations/'));
  const edgeCount = preview.ghost.filter(g => g.objectKey.startsWith('edges/')).length;
  const nodeCount = preview.ghost.filter(g => g.objectKey.startsWith('nodes/')).length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="rc-badge rc-badge-agent">{preview.ghost.length} ghost changes · r{preview.baseRevision}</div>
      <div className="rc-label" data-testid="ghost-summary">{nodeCount} nodes · {edgeCount} edges · {variableChanges.length} variables/computations · {Object.values(ws.doc?.annotations ?? {}).length} annotations in doc</div>
      {stale && <div role="alert" className="rc-badge rc-badge-warn">Document changed since this proposal. Reject it and request a fresh preview.</div>}
      <div className="rc-muted" style={{ fontSize: 12 }}>{preview.reason}</div>
      <div className="rc-scroll" style={{ maxHeight: 180, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {preview.ghost.map(g => (
          <label key={g.objectKey} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: 4, borderRadius: 6, background: 'var(--rc-canvas)' }}>
            <input type="checkbox" aria-label={`Select ${g.objectKey}`} checked={active.includes(g.objectKey)} onChange={e => {
              const next = e.target.checked ? [...active, g.objectKey] : active.filter(k => k !== g.objectKey);
              setSelected(next);
            }} />
            <span className={`rc-badge ${g.kind === 'added' ? 'rc-badge-agent' : g.kind === 'deleted' ? 'rc-badge-warn' : ''}`}>{g.kind}</span>
            <span className="rc-mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }} title={g.objectKey}>{g.objectKey}</span>
          </label>
        ))}
      </div>
      <div className="rc-label" data-testid="ghost-closure" data-implied-count={closure.implied.length} style={{ fontSize: 11 }}>
        Dependency closure: {closure.keys.size} object(s) affected{closure.implied.length ? ` (+${closure.implied.length} required: ${closure.implied.slice(0, 6).join(', ')}${closure.implied.length > 6 ? '…' : ''})` : ''}
      </div>
      {variableChanges.length > 0 && (
        <div className="rc-scroll" data-testid="ghost-variable-changes" style={{ maxHeight: 110, overflow: 'auto', fontSize: 11, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {variableChanges.map(g => (
            <div key={`diff-${g.objectKey}`} className="rc-mono" data-var-change={g.objectKey}>
              {g.objectKey}: {g.before ? JSON.stringify((g.before as Record<string, Json>).value ?? g.before).slice(0, 40) : '—'} → {g.after ? JSON.stringify((g.after as Record<string, Json>).value ?? g.after).slice(0, 40) : 'deleted'}
            </div>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" className="rc-btn rc-btn-primary" style={{ flex: 1 }} disabled={stale || !active.length} onClick={() => void ws.acceptPreview(active.length === keys.length ? undefined : active)}>
          <Check size={13} /> Accept
        </button>
        <button type="button" className="rc-btn rc-btn-danger" onClick={ws.rejectPreview}><X size={13} /> Reject</button>
      </div>
    </div>
  );
}

function AnnotationEditor({ a, selected, ws }: { a: Annotation; selected: boolean; ws: Workspace }) {
  const [text, setText] = useState(a.text);
  React.useEffect(() => setText(a.text), [a.text]);
  const hasAnchor = !!a.anchor && Number.isFinite(a.anchor.x) && Number.isFinite(a.anchor.y);
  const location = a.targetId
    ? `Target ${a.targetId}`
    : a.originalTargetId
      ? `Orphaned from ${a.originalTargetId} · free anchor preserved`
      : hasAnchor ? 'Free anchor' : 'Unlocated · no valid anchor';
  return (
    <div data-annotation-editor={a.id} onClick={() => ws.setSelectedAnnotation(a.id)}
      style={{ border: `1px solid ${selected ? 'var(--rc-organic)' : 'var(--rc-border)'}`, borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
        <span className="rc-mono">{a.id}</span>
        <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost" aria-label={`Delete annotation ${a.id}`}
          onClick={() => void ws.commit([{ op: 'remove', path: `/annotations/${a.id}` }])}><Trash2 size={13} /></button>
      </div>
      <textarea className="rc-textarea" rows={3} aria-label={`Annotation text ${a.id}`} value={text} onChange={e => setText(e.target.value)} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
        <span className="rc-label">by {a.authorId} · {location}</span>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
          <input type="checkbox" aria-label={`Annotation ${a.id} resolved`} checked={a.resolved}
            onChange={e => void ws.commit([{ op: 'replace', path: `/annotations/${a.id}/resolved`, value: e.target.checked }])} />Resolved
        </label>
      </div>
      <button type="button" className="rc-btn" disabled={text === a.text || !text.trim()} aria-label={`Save annotation ${a.id}`}
        onClick={() => void ws.commit([{ op: 'replace', path: `/annotations/${a.id}/text`, value: text.trim() }])}>Save annotation</button>
    </div>
  );
}

export function SourcesPanel({ ws }: { ws: Workspace }) {
  const doc = ws.doc;
  if (!doc) return null;
  const sources = Object.values(doc.sources);
  return (
    <div className="rc-scroll" style={{ overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="rc-badge rc-badge-organic">Local-only by default · no automatic network calls</div>
      {sources.length === 0 && <div className="rc-muted" style={{ fontSize: 12 }}>No external sources declared. All content in this canvas is local / schematic unless a source is explicitly attached.</div>}
      {sources.map(s => (
        <div key={s.id} style={{ border: '1px solid var(--rc-border)', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 13 }}>{s.title}</strong>
            <span className="rc-badge">{s.id}</span>
          </div>
          {s.uri && <div className="rc-mono" style={{ fontSize: 11, wordBreak: 'break-all' }}>{s.uri}</div>}
          {s.retrievedAt && <div className="rc-label">Retrieved: {s.retrievedAt}</div>}
          {s.notes && <div className="rc-label">{s.notes}</div>}
        </div>
      ))}
      <div className="rc-label">Annotations ({Object.keys(doc.annotations).length})</div>
      {Object.values(doc.annotations).map(a => (
        <AnnotationEditor key={a.id} a={a} ws={ws} selected={ws.selectedAnnotation === a.id} />
      ))}
    </div>
  );
}

export function HistoryPanel({ ws }: { ws: Workspace }) {
  return (
    <div className="rc-scroll" style={{ overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="rc-label">Revision {ws.doc?.revision} · {ws.events.length} events in session</div>
      {[...ws.events].reverse().map(ev => (
        <div key={ev.eventId} style={{ border: '1px solid var(--rc-border)', borderRadius: 8, padding: 6, fontSize: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span className="rc-mono">r{ev.revision} · {ev.kind}</span>
            <span className="rc-badge">{String(ev.actor)}</span>
          </div>
          <div className="rc-label">{ev.timestamp.slice(11, 19)} · {String((ev.payload as Record<string, unknown>).operationCount ?? 0)} ops</div>
        </div>
      ))}
      {!ws.events.length && <div className="rc-muted" style={{ fontSize: 12 }}>No transactions recorded yet.</div>}
    </div>
  );
}

export function CodePanel({ ws }: { ws: Workspace }) {
  const [format, setFormat] = useState<'yaml' | 'markdown' | 'json'>('yaml');
  const [text, setText] = useState(() => ws.exportText(format));
  const [split, setSplit] = useState(true);
  React.useEffect(() => { setText(ws.exportText(format)); }, [ws.doc?.revision, format]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, height: '100%' }}>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <select className="rc-select" style={{ width: 110 }} value={format} onChange={e => setFormat(e.target.value as typeof format)} aria-label="Source format">
          <option value="yaml">YAML</option><option value="markdown">Markdown</option><option value="json">JSON</option>
        </select>
        <button type="button" className="rc-btn" onClick={() => setSplit(v => !v)}>{split ? 'Hide source' : 'Show source'}</button>
        <button type="button" className="rc-btn" onClick={() => void navigator.clipboard.writeText(text).then(() => ws.notify('Source copied'))}><Copy size={13} /> Copy</button>
      </div>
      {split && <textarea className="rc-textarea rc-mono rc-scroll" style={{ flex: 1, minHeight: 160, resize: 'none', fontSize: 11 }} value={text}
        onChange={e => setText(e.target.value)} aria-label="RCP source" spellCheck={false} />}
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" className="rc-btn rc-btn-primary" onClick={() => void ws.importText(text, format)}>
          <Plus size={13} /> Validate & import source
        </button>
        <button type="button" className="rc-btn" onClick={() => setText(ws.exportText(format))}>Reset</button>
      </div>
      <div className="rc-label">Canonical JSON is the single source of truth; YAML and Markdown are transport containers.</div>
    </div>
  );
}

export function PanelDock({ ws, active, onClose }: { ws: Workspace; active: PanelId; onClose: () => void }) {
  const title: Record<PanelId, { label: string; icon: React.ReactNode }> = {
    layers: { label: 'Layers', icon: <Layers size={14} /> },
    inspector: { label: 'Inspector', icon: <SlidersHorizontal size={14} /> },
    sources: { label: 'Sources & notes', icon: <Database size={14} /> },
    history: { label: 'History', icon: <History size={14} /> },
    code: { label: 'Source', icon: <Code2 size={14} /> },
    ghost: { label: 'Ghost Edits', icon: <AlertTriangle size={14} /> },
  };
  return (
    <aside aria-label={title[active].label} style={{ width: 300, flexShrink: 0, minHeight: 0, maxHeight: '100%', borderLeft: '1px solid var(--rc-border)', background: 'var(--rc-surface)', display: 'flex', flexDirection: 'column', zIndex: 20 }}>
      <div style={{ height: 44, padding: '0 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--rc-border)' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>{title[active].icon}{title[active].label}</span>
        <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost" aria-label="Close panel" onClick={onClose}><X size={14} /></button>
      </div>
      <div style={{ flex: 1, padding: 12, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {active === 'layers' && <LayersPanel ws={ws} />}
        {active === 'inspector' && <InspectorPanel ws={ws} />}
        {active === 'sources' && <SourcesPanel ws={ws} />}
        {active === 'history' && <HistoryPanel ws={ws} />}
        {active === 'code' && <CodePanel ws={ws} />}
        {active === 'ghost' && <GhostPanel ws={ws} />}
      </div>
    </aside>
  );
}
