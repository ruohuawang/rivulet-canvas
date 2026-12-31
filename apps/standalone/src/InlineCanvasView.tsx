import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NodeRenderer, resolveNodeProps, rendererFor, contentBlock, MarkdownView, LatexView, getPorts } from '@rcp/components';
import { recomputeCompositions } from '@rcp/intent';
import { geometryForEdge, computeEdgeLanes, worldBounds, worldMatrix, boundsOf, rectCorners } from '@rcp/scene';
import type { Json, RcpDocument, RcpNode } from '@rcp/protocol';
import { createCanvasShareLink, copyCanvasShareLink, copyCanvasUrl, extractSelection } from '@rcp/clipboard';
import { THEMES } from '../../../packages/design-system/src/tokens';
import type { ArtifactRef, DocumentStore, HostCapabilities } from '@rcp/sdk';
import { CanvasAction, CanvasActionStyles } from './CanvasActions';

type ScenePart = { id: string; nodes: string[] };

function lines(text: string, width: number): string[] {
  const limit = Math.max(4, Math.floor(width / 7));
  const out: string[] = []; let line = '';
  for (const char of text) {
    if (char === '\n' || line.length >= limit) { out.push(line); line = ''; }
    if (char !== '\n') line += char;
  }
  if (line) out.push(line);
  return out.slice(0, 8);
}

/** A compact vector preview uses the same world transforms and edge geometry as Workspace. */
function ScenePreview({ doc, ids, selected = [], onSelect }: { doc: RcpDocument; ids: string[]; selected?: string[]; onSelect?: (id: string) => void }) {
  const marker = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const nodes = ids.map(id => doc.nodes[id]).filter(n => n && !n.hidden).sort((a, b) => a.z - b.z);
  if (!nodes.length) return null;
  const idSet = new Set(ids);
  const lanes = computeEdgeLanes(doc.edges);
  const edges = Object.values(doc.edges).filter(e => idSet.has(e.source.nodeId) && idSet.has(e.target.nodeId))
    .map(e => ({ id: e.id, geometry: geometryForEdge(e, doc.nodes, getPorts, lanes.get(e.id)) }));
  const bounds = boundsOf([...nodes.flatMap(n => rectCorners(worldBounds(n, doc.nodes))),
    ...edges.flatMap(e => e.geometry ? rectCorners(e.geometry.bounds) : [])]);
  const pad = 12;
  return <><svg role="img" aria-label="Diagram preview" style={{ width: '100%', height: 'auto', maxHeight: 520, display: 'block' }}
    viewBox={`${bounds.x - pad} ${bounds.y - pad} ${Math.max(1, bounds.width + pad * 2)} ${Math.max(1, bounds.height + pad * 2)}`}>
    <defs><marker id={marker} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto">
      <path d="M 0 0 L 10 5 L 0 10 Z" fill="var(--rc-muted, #53665D)" />
    </marker></defs>
    {nodes.filter(n => n.type === 'primitive.frame' || n.type === 'primitive.group').map(n => {
      const m = worldMatrix(n, doc.nodes);
      return <g key={n.id} transform={`matrix(${m.join(' ')})`}>
        <rect width={n.transform.width} height={n.transform.height} rx={12} fill="none" stroke="var(--rc-border)" />
        <text x={10} y={20} fontSize={13} fill="var(--rc-muted)">{String(n.props.label ?? '')}</text>
      </g>;
    })}
    {edges.map(e => {
      const g = e.geometry;
      return g && <path key={e.id} d={g.path} fill="none" stroke="var(--rc-muted, #53665D)" strokeWidth="1.7" markerEnd={`url(#${marker})`} strokeDasharray={g.warning ? '5 3' : undefined}>{g.warning && <title>{g.warning}</title>}</path>;
    })}
    {nodes.filter(n => n.type !== 'primitive.frame' && n.type !== 'primitive.group').map(n => {
      const m = worldMatrix(n, doc.nodes), w = n.transform.width, h = n.transform.height;
      const p = resolveNodeProps(n, doc.variables);
      const text = String(p.text ?? p.label ?? '');
      const label = lines(text, w - 20);
      const plain = n.type === 'primitive.text';
      return <g key={n.id} transform={`matrix(${m.join(' ')})`}
        role={onSelect ? 'button' : undefined} tabIndex={onSelect ? 0 : undefined} aria-label={String(p.label ?? n.id)}
        aria-pressed={onSelect ? selected.includes(n.id) : undefined}
        onClick={onSelect ? e => { e.stopPropagation(); onSelect(n.id); } : undefined}
        onKeyDown={onSelect ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onSelect(n.id); } } : undefined}>
        {selected.includes(n.id) && <rect x={-3} y={-3} width={w + 6} height={h + 6} rx={12} fill="none" stroke="var(--rc-organic, #619783)" strokeWidth={2} />}
        {!plain && (n.type === 'primitive.ellipse'
          ? <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill="var(--rc-surface, #fff)" stroke="var(--rc-border, #DCE5DF)" />
          : <rect width={w} height={h} rx={10} fill="var(--rc-surface, #fff)" stroke="var(--rc-border, #DCE5DF)" />)}
        <text x={plain ? 0 : w / 2} y={plain ? 18 : h / 2 - (label.length - 1) * 8 + 5}
          textAnchor={plain ? 'start' : 'middle'} fontSize="14" fill="var(--rc-text, #24332D)">
          {label.map((line, i) => <tspan key={i} x={plain ? 0 : w / 2} dy={i ? 16 : 0}>{line}</tspan>)}
        </text>
      </g>;
    })}
  </svg>{edges.some(e => e.geometry?.warning) && <div role="status">部分连线无法避开节点，请调整节点位置。</div>}</>;
}

/** Portable document-flow presentation. The owner supplies persistence and revision updates. */
export function InlineCanvasView({ snapshot, live, artifact, hostCapabilities, onCommit, onOpen, workspaceUrl, actions, onContext, onSelection, allowSelection = true }: {
  snapshot: RcpDocument;
  artifact?: ArtifactRef;
  hostCapabilities?: HostCapabilities;
  live?: RcpDocument;
  onCommit?: (document: RcpDocument, variableId?: string) => void | boolean | Promise<void | boolean>;
  onOpen?: () => void;
  workspaceUrl?: string;
  actions?: React.ReactNode;
  allowSelection?: boolean;
  onContext?: (text: string) => void;
  onSelection?: (ids: string[]) => void;
}) {
  const [follow, setFollow] = useState(false);
  const [local, setLocal] = useState(snapshot);
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const draft = useRef(snapshot);
  const frame = useRef<number | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    draft.current = snapshot; setLocal(snapshot); setSelected(ids => ids.filter(id => Boolean(snapshot.nodes[id])));
    return () => { generation.current++; if (frame.current !== null) cancelAnimationFrame(frame.current); };
  }, [snapshot]);
  const doc = follow && live ? live : local;
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const media = matchMedia('(prefers-color-scheme: dark)');
    const change = () => setSystemDark(media.matches);
    change(); media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  const theme = THEMES[systemDark ? 'midnight' : doc.theme.preset];
  const tokens = Object.fromEntries(Object.entries(theme).map(([key, value]) => [`--rc-${key}`, value])) as React.CSSProperties;

  function update(nodeId: string, value: Json, commit: boolean) {
    if (follow && live) setFollow(false);
    const binding = doc.nodes[nodeId]?.bindings.value ?? doc.nodes[nodeId]?.bindings.checked;
    if (!binding || !doc.variables[binding]) return;
    const next = structuredClone(draft.current);
    next.variables[binding].value = value;
    draft.current = next;
    const current = ++generation.current;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    const render = () => {
      if (current !== generation.current) return;
    let computed: RcpDocument;
    try { computed = recomputeCompositions(next); }
    catch (e) { setNotice(`参数更新失败 · ${(e as Error).message}`); return; }
    if (commit) {
      if (!onCommit) computed.revision = doc.revision + 1;
      if (onCommit) {
        const base = snapshot;
        void Promise.resolve().then(() => onCommit(computed, binding)).then(ok => {
          if (ok === false) { draft.current = base; setLocal(base); setNotice('文档已变化，请重新读取后重试'); }
        }).catch(() => { draft.current = base; setLocal(base); setNotice('更新失败，请重试'); });
      }
    }
    draft.current = computed; setLocal(computed);
    };
    if (commit) render();
    else frame.current = requestAnimationFrame(render);
  }
  function select(ids: string[]) { setSelected(ids); onSelection?.(ids); }
  function toggleSelect(id: string) { select(selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id]); }
  async function copy() {
    try {
      const link = createCanvasShareLink(doc, workspaceUrl);
      if (onContext) onContext(link); else await copyCanvasUrl(link);
      setNotice('已复制画布链接');
    } catch (e) { setNotice(`复制失败 · ${String(e)}`); }
  }
  async function copySelection() {
    try {
      const closure = extractSelection(doc, selected);
      await copyCanvasShareLink(closure.document);
      setNotice('已复制选区及其依赖');
    } catch (e) { setNotice(`复制失败 · ${String(e)}`); }
  }
  const weightedFlow = Object.values(doc.nodes).some(n => n.type === 'diagram.vector' && n.bindings.weights);
  const parts = useMemo(() => {
    const all = Object.values(doc.nodes).filter(n => !n.hidden).sort((a, b) => a.z - b.z || a.transform.y - b.transform.y);
    if (weightedFlow) {
      // Keep the introduction, formula, diagram and chart together above their controls.
      all.sort((a, b) => Number(a.type.startsWith('control.')) - Number(b.type.startsWith('control.')));
    } else if (!all.some(n => ['rich.document', 'rich.markdown', 'rich.latex', 'diagram.vector'].includes(n.type)) && all.some(n => n.type === 'control.slider') && all.some(n => n.type === 'display.line')) {
      const rank = (n: RcpNode) => n.type.startsWith('control.') ? 2 : n.type === 'display.metric' ? 3 : 1;
      all.sort((a, b) => rank(a) - rank(b));
    }
    const referenced = new Set<string>();
    for (const n of all.filter(n => n.type === 'rich.document')) {
      for (const b of Array.isArray(n.props.blocks) ? n.props.blocks : []) {
        const block = contentBlock(b, 0);
        if (block && 'componentId' in block) referenced.add(block.componentId);
        if (block?.kind === 'scene') referenced.add(block.sceneId);
      }
    }
    const sceneIds = all.filter(n => !referenced.has(n.id) && rendererFor(n) === 'scene').map(n => n.id);
    const scenes: ScenePart[] = sceneIds.length ? [{ id: sceneIds[0], nodes: sceneIds }] : [];
    const membership = new Map(scenes.flatMap(s => s.nodes.map(id => [id, s] as const)));
    const emitted = new Set<string>();
    return all.filter(n => !referenced.has(n.id)).flatMap(n => {
      const scene = membership.get(n.id);
      if (scene) { if (emitted.has(scene.id)) return []; emitted.add(scene.id); return [{ node: n, scene }]; }
      return [{ node: n, scene: undefined as ScenePart | undefined }];
    });
  }, [doc, weightedFlow]);
  function renderNode(node: RcpNode, depth = 0): React.ReactNode {
    if (depth > 3) return null;
    const p = resolveNodeProps(node, doc.variables);
    if (node.type === 'rich.markdown') return <MarkdownView markdown={String(p.markdown ?? '')} />;
    if (node.type === 'rich.latex') return <LatexView tex={String(p.tex ?? '')} displayMode={p.displayMode !== false} />;
    if (node.type === 'rich.document') return <div className="rc-inline-document">
      {p.title && p.title !== doc.title ? <h3>{String(p.title)}</h3> : null}
      {(Array.isArray(p.blocks) ? p.blocks : []).map((raw, i) => {
        const b = contentBlock(raw, i);
        if (!b) return null;
        if (b.kind === 'markdown') return <MarkdownView key={b.id} markdown={b.source} />;
        if (b.kind === 'math') return <LatexView key={b.id} tex={b.latex} displayMode={b.display} />;
        if ('componentId' in b) return doc.nodes[b.componentId] && <div key={b.id}>{renderNode(doc.nodes[b.componentId], depth + 1)}</div>;
        if (b.kind === 'scene') return doc.nodes[b.sceneId] && <ScenePreview key={b.id} doc={doc} selected={selected} onSelect={allowSelection ? toggleSelect : undefined} ids={[b.sceneId, ...Object.values(doc.nodes).filter(n => n.parentId === b.sceneId).map(n => n.id)]} />;
        if (b.kind === 'steps') return <div key={b.id}>
          {b.title && <h3>{b.title}</h3>}
          <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {b.items.map((item, index) => <li key={index} style={{ display: 'grid', gridTemplateColumns: '26px minmax(0,1fr)', gap: 10, padding: '6px 0' }}>
              <span style={{ color: 'var(--rc-muted)' }}>{index + 1}</span>
              <div><strong>{item.title}</strong><div>{item.description}</div></div>
            </li>)}
          </ol>
        </div>;
        if (b.kind === 'comparison') return <div key={b.id}>
          {b.title && <h3>{b.title}</h3>}
          {b.items.map((item, index) => <div key={index} style={{ padding: '12px 0', borderBottom: '1px solid var(--rc-border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><strong>{item.title}</strong><span>{item.rating}</span></div>
            <div style={{ fontSize: 13, color: 'var(--rc-muted)' }}>{item.detail}</div>
            <div role="meter" aria-label={item.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.value}
              style={{ height: 6, borderRadius: 8, background: 'var(--rc-border)', marginTop: 8 }}>
              <div style={{ height: '100%', width: `${item.value}%`, background: 'var(--rc-organic)', borderRadius: 8 }} />
            </div>
          </div>)}
        </div>;
        if (b.kind === 'books') return <div key={b.id}>
          {b.title && <h3>{b.title}</h3>}
          {b.items.map((item, index) => {
            const ref = item.assetId ? doc.assets[item.assetId]?.ref : undefined;
            const image = ref && /^data:image\/(png|jpeg|webp|gif);base64,/i.test(ref) ? ref : undefined;
            return <div key={index} style={{ display: 'flex', gap: 14, padding: '14px 0', borderBottom: '1px solid var(--rc-border)' }}>
              {image && <img src={image} alt={item.title} style={{ width: 76, height: 108, objectFit: 'contain', flexShrink: 0 }} />}
              <div><strong>{index + 1}. {item.title}</strong><div style={{ color: 'var(--rc-muted)', fontSize: 13 }}>{item.author}</div>
                <div>{item.description}</div>
                {item.highlights.length > 0 && <ul style={{ paddingLeft: 20, margin: '6px 0' }}>{item.highlights.map((h, j) => <li key={j}>{h}</li>)}</ul>}
              </div>
            </div>;
          })}
        </div>;
        const asset = doc.assets[b.assetId];
        return asset && /^data:image\/(png|jpeg|webp|gif);base64,/i.test(asset.ref)
          ? <img key={b.id} src={asset.ref} alt={b.assetId} style={{ maxWidth: '100%' }} /> : null;
      })}
    </div>;
    const kind = rendererFor(node);
    return <div style={kind === 'chart' && !['display.line', 'display.scatter', 'display.bar', 'display.metric'].includes(node.type) ? { height: 'clamp(200px, 52vw, 340px)', minWidth: 0 } : undefined}>
      <NodeRenderer node={node} resolvedProps={p} variables={doc.variables} dark={doc.theme.preset === 'midnight' || doc.theme.preset === 'blueprint'}
        inline readOnly={Boolean(follow && live && !onCommit)}
        onControlTransient={value => update(node.id, value, false)}
        onControlCommit={value => update(node.id, value, true)} />
    </div>;
  }
  return <article className="rc-inline" data-document-id={artifact?.documentId ?? doc.id} data-revision={doc.revision} data-host-inline={hostCapabilities?.inlineView} style={{ ...tokens, width: '100%', minWidth: 0, color: 'inherit', fontFamily: 'inherit', fontSize: 15, lineHeight: 1.6 }}>
    <CanvasActionStyles />
    <header style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
      <strong style={{ fontSize: 18 }}>{doc.title}</strong>
      {workspaceUrl && <CanvasAction icon="external" href={workspaceUrl} primary>独立画布</CanvasAction>}
      {live && <CanvasAction icon="redo" onClick={() => setFollow(!follow)}>{follow ? '快照' : '实时'}</CanvasAction>}
    </header>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, maxHeight: expanded ? undefined : 1200, overflowY: 'auto' }}>
      {parts.map(({ node, scene }) => <section key={node.id} tabIndex={0}
        aria-label={String(node.props.label ?? node.type)}
        onClick={allowSelection && !scene ? () => toggleSelect(node.id) : undefined}
        onKeyDown={e => { if (allowSelection && e.key === 'Enter' && e.target === e.currentTarget) select(scene?.nodes ?? [node.id]); }}
        style={{ minWidth: 0, flex: node.type === 'display.metric' ? '1 1 90px' :
          node.type === 'control.slider' && weightedFlow ? '1 1 220px' : '1 0 100%',
          outline: selected.includes(node.id) ? '1px solid var(--rc-border, #DCE5DF)' : undefined, outlineOffset: 4 }}>
        {scene ? <ScenePreview doc={doc} ids={scene.nodes} selected={selected} onSelect={allowSelection ? toggleSelect : undefined} /> : renderNode(node)}
      </section>)}
    </div>
    <footer style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 12, fontSize: 13 }}>
      <CanvasAction icon="copy" onClick={() => void copy()}>复制画布</CanvasAction>
      <CanvasAction icon="expand" onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '展开'}</CanvasAction>
      {allowSelection && selected.length > 0 && <CanvasAction icon="copy" onClick={() => void copySelection()}>复制选区</CanvasAction>}
      {onOpen && !workspaceUrl && <CanvasAction icon="external" onClick={onOpen}>工作区</CanvasAction>}
      {actions}
      <span role="status">{notice}</span>
    </footer>
  </article>;
}

/** Connect a presentation to the shared document store. Stale reads are discarded on switch. */
export function ArtifactCanvasView({ artifact, store, hostCapabilities, onOpen, onContext }: {
  artifact: ArtifactRef;
  store: DocumentStore;
  hostCapabilities: HostCapabilities;
  onOpen?: (ref: ArtifactRef) => void;
  onContext?: (text: string) => void;
}) {
  const [document, setDocument] = useState<RcpDocument>();
  const [error, setError] = useState('');
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setDocument(undefined); setError('');
    const read = () => {
      void store.read(artifact.documentId).then(next => {
        if (generation.current !== current || next.id !== artifact.documentId) return;
        setDocument(previous => previous && previous.id === next.id && previous.revision > next.revision ? previous : next);
      }).catch(e => { if (generation.current === current) setError(String(e)); });
    };
    const unsubscribe = store.subscribe(artifact.documentId, read);
    read();
    return () => { generation.current++; unsubscribe(); };
  }, [artifact.documentId, store]);
  if (error) return <p role="alert">{error}</p>;
  if (!document || document.id !== artifact.documentId) return <p role="status">正在读取画布…</p>;
  const ref: ArtifactRef = { ...artifact, revision: document.revision };
  return <InlineCanvasView key={document.id + ':' + document.revision} snapshot={document} artifact={ref}
    hostCapabilities={hostCapabilities} onContext={onContext}
    onOpen={onOpen && hostCapabilities.workspace ? () => onOpen({ ...ref, presentation: 'workspace' }) : undefined}
    onCommit={async (next, variableId) => {
      if (!variableId || !next.variables[variableId]) return false;
      const current = generation.current;
      try {
        await store.commit({ id: crypto.randomUUID(), documentId: document.id, baseRevision: document.revision,
          actorId: 'local-user', origin: 'user', operations: [
            { op: 'replace', path: `/variables/${variableId}/value`, value: next.variables[variableId].value },
          ] });
        const latest = await store.read(document.id);
        if (generation.current === current) setDocument(latest);
        return true;
      } catch (e) {
        if (generation.current === current) setError(String(e));
        return false;
      }
    }} />;
}
