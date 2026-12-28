import React, { useEffect, useRef, useState } from 'react';
import { Plus, Search, Upload, Download, Layers, SlidersHorizontal, Database, History, Code2, AlertTriangle, Sparkles, Save, FileJson, FileText, Image, Home, PanelLeft, CheckCircle2, AlertCircle } from 'lucide-react';
import { TEMPLATES, buildTemplate, type TemplateId } from '@rcp/components';
import { InlineCanvasView } from './InlineCanvasView';
import { buildClipboardPayload, writeClipboard } from '@rcp/clipboard';
import { getBridgeDiagnostics } from '@rcp/bridge/client';
import { exportSvg, exportPng } from '@rcp/renderer';
import { callCanvasTool, createToolContext } from '@rcp/agent-tools';
import type { Json, PatchOperation } from '@rcp/protocol';
import { CanvasView } from './CanvasView';
import { PanelDock, type PanelId } from './panels';
import { useWorkspace } from './state';
import release from '../../../release.json';

function downloadBlob(name: string, data: BlobPart, mime: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PlainTextImport({ ws, onImported }: { ws: ReturnType<typeof useWorkspace>; onImported: () => void }) {
  const [value, setValue] = useState('');
  return (
    <form style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); void ws.importText(value, 'markdown').then(ok => { if (ok) { setValue(''); onImported(); } }); }}>
      <input className="rc-input" type="text" aria-label="Import context text" placeholder="Paste plain-text clipboard / RCPCTX1 context token…" value={value} onChange={e => setValue(e.target.value)} style={{ flex: 1, minWidth: 260 }} />
      <button className="rc-btn" type="submit" disabled={!value.trim()}>Import plain text</button>
    </form>
  );
}

const FlowEditor = React.lazy(() => import('@rcp/adapter-react-flow').then(m => ({ default: m.FlowEditor })));

function WorkspaceCanvas({ ws, onAnnotationClick }: { ws: ReturnType<typeof useWorkspace>; onAnnotationClick: (id: string) => void }) {
  const [flow, setFlow] = useState(false);
  return <div style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
    <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '4px 8px' }}>
      <button type="button" className="rc-btn rc-btn-ghost" onClick={() => setFlow(v => !v)} aria-pressed={flow}>
        {flow ? '基础画布' : '节点编辑器'}
      </button>
    </div>
    {flow && ws.doc ? <React.Suspense fallback={<p>正在加载节点编辑器…</p>}>
      <FlowEditor document={ws.doc} onCommit={(ops, revision) => {
        if (ws.doc?.revision !== revision) { ws.notify('文档已更新，请重试', 'error'); return; }
        void ws.commit(ops);
      }} />
    </React.Suspense> : <CanvasView ws={ws} onAnnotationClick={onAnnotationClick} />}
  </div>;
}

export function App() {
  const ws = useWorkspace();
  const [previewSnapshot] = useState(() => buildTemplate('math'));
  const [view, setView] = useState<'home' | 'editor'>('home');
  const [panel, setPanel] = useState<PanelId | null>('inspector');
  const [searchText, setSearchText] = useState('');
  const [showExport, setShowExport] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [bridgeUrl, setBridgeUrl] = useState('http://127.0.0.1:4317');
  const [bridgeToken, setBridgeToken] = useState('');
  const [requestedDocId] = useState(() => new URLSearchParams(window.location.search).get('doc'));
  const [sharedSnapshot, setSharedSnapshot] = useState(() => window.location.hash.startsWith('#RCPCTX1:') ? window.location.hash.slice(1) : '');
  const fileInput = useRef<HTMLInputElement>(null);
  const wsRef = useRef(ws);
  wsRef.current = ws;
  useEffect(() => {
    let cancelled = false;
    void fetch('/__rcp_session', { cache: 'no-store' }).then(async response => {
      if (!response.ok || cancelled) return;
      const session = await response.json().catch(() => null) as { connected?: boolean } | null;
      if (session?.connected && !cancelled) await wsRef.current.connectShared(window.location.origin, '');
    }).catch(() => { /* Standalone development mode remains available. */ });
    return () => { cancelled = true; };
  }, []);
  const shortcutRef = useRef(ws.applyShortcut);
  shortcutRef.current = ws.applyShortcut;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (view === 'editor') shortcutRef.current(e); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);

  useEffect(() => {
    if (ws.ready && requestedDocId && ws.connection === 'connected') {
      void ws.loadDocument(requestedDocId);
      setView('editor');
    }
  }, [ws.ready, ws.connection, requestedDocId]);

  async function importSharedSnapshot() {
    if (await ws.importText(sharedSnapshot, 'markdown')) {
      window.history.replaceState(null, '', window.location.pathname);
      setSharedSnapshot(''); setView('editor');
    }
  }

  useEffect(() => {
    if (ws.preview) setPanel('ghost');
  }, [ws.preview]);
  useEffect(() => {
    if (ws.selectedAnnotation) setPanel('sources');
  }, [ws.selectedAnnotation]);

  // Measurement hook for scripts/perf.mjs (no UI effect; allows reproducible frame-time sampling).
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__rcpPerf = {
      loadSynthetic: async (nodeCount: number, edgeCount: number) => {
        const doc = {
          schemaVersion: '0.1.0', id: `perf-${nodeCount}-${edgeCount}`, title: `Perf ${nodeCount} nodes`,
          revision: 0, nodes: {}, edges: {}, variables: {}, computations: {}, annotations: {}, assets: {}, sources: {},
          theme: { preset: wsRef.current.theme, overrides: {} },
          metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        } as import('@rcp/protocol').RcpDocument;
        const cols = Math.ceil(Math.sqrt(nodeCount));
        for (let i = 0; i < nodeCount; i++) {
          const id = `perf-n-${i}`;
          doc.nodes[id] = {
            id, type: 'primitive.rect', componentVersion: 1, parentId: null,
            transform: { x: (i % cols) * 240, y: Math.floor(i / cols) * 130, width: 200, height: 96, rotation: 0 },
            z: i + 1, locked: false, hidden: false, props: { label: `Node ${i}` },
            style: {}, bindings: {}, sourceIds: [],
          };
        }
        for (let i = 0; i < Math.min(edgeCount, nodeCount * 2); i++) {
          const id = `perf-e-${i}`;
          doc.edges[id] = {
            id, source: { nodeId: `perf-n-${i % nodeCount}`, portId: 'out' }, target: { nodeId: `perf-n-${(i + 1) % nodeCount}`, portId: 'in' },
            kind: 'data', props: {},
          };
        }
        await wsRef.current.engine.putInitial(doc);
        await wsRef.current.repo.saveDocument(doc).catch(() => undefined);
        await wsRef.current.loadDocument(doc.id);
        setView('editor');
        return { nodes: Object.keys(doc.nodes).length, edges: Object.keys(doc.edges).length };
      },
      loadDoc: async (doc: import('@rcp/protocol').RcpDocument) => {
        await wsRef.current.repo.saveDocument(doc).catch(() => undefined);
        await wsRef.current.engine.putInitial(doc);
        await wsRef.current.loadDocument(doc.id);
        setView('editor');
      },
      commitOps: (ops: import('@rcp/protocol').PatchOperation[]) => wsRef.current.commit(ops),
      panBy: (dx: number, dy: number) => wsRef.current.setCamera(c => ({ ...c, tx: c.tx + dx, ty: c.ty + dy })),
      setCamera: (camera: { tx: number; ty: number; scale: number }) => wsRef.current.setCamera(camera),
      setSnapEnabled: (enabled: boolean) => { wsRef.current.controller.snapEnabled = enabled; },
      camera: () => wsRef.current.camera,
      doc: () => wsRef.current.doc,
      stats: () => ({ nodes: Object.keys(wsRef.current.doc?.nodes ?? {}).length, edges: Object.keys(wsRef.current.doc?.edges ?? {}).length, revision: wsRef.current.doc?.revision ?? 0 }),
    };
    return () => { delete w.__rcpPerf; };
  }, []);

  const openTemplate = async (id: TemplateId | 'blank') => {
    if (!await ws.createFromTemplate(id)) return;
    setView('editor');
    setShowTemplates(false);
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    const name = file.name.toLowerCase();
    if (name.endsWith('.html') || name.endsWith('.png') || name.endsWith('.svg')) {
      ws.notify('Use YAML / Markdown / JSON RCP files for import', 'error');
      return;
    }
    const text = await file.text();
    const ok = await ws.importText(text, name.endsWith('.json') ? 'json' : 'yaml');
    if (ok) setView('editor');
  };

  const runAgentDemo = async () => {
    const doc = ws.doc;
    if (!doc) return;
    const variable = Object.entries(doc.variables).find(([k, v]) => v.type === 'number' && typeof v.value === 'number' && !k.endsWith('min') && !k.endsWith('max'));
    const ops: PatchOperation[] = [];
    if (variable) {
      const [id, v] = variable;
      const next = Math.min(v.max ?? Number(v.value) + 1, Math.max(v.min ?? Number(v.value) - 1, Number(v.value) * 1.15));
      ops.push({ op: 'replace', path: `/variables/${id}/value`, value: Number(next.toFixed(4)) });
    }
    const newNodeId = `agent-note-${Math.random().toString(36).slice(2, 7)}`;
    const z = Math.max(0, ...Object.values(doc.nodes).map(n => n.z)) + 1;
    ops.push({
      op: 'add', path: `/nodes/${newNodeId}`, value: {
        id: newNodeId, type: 'primitive.rect', componentVersion: 1, parentId: null,
        transform: { x: 120 + (doc.revision % 5) * 30, y: 80 + (doc.revision % 4) * 28, width: 180, height: 72, rotation: 0 },
        z, locked: false, hidden: false, props: { label: 'Agent proposal', fill: 'var(--rc-agent)' },
        style: {}, bindings: {}, sourceIds: [],
      } as unknown as Json,
    });
    const args = {
      id: doc.id, baseRevision: doc.revision, operations: ops as unknown as Json[],
      reason: 'Demonstration of agent-sensitive Ghost Edit proposal',
    };
    const result = ws.sharedClient
      ? await ws.sharedClient.tool(doc.id, 'canvas_patch', args)
      : await callCanvasTool('canvas_patch', args, createToolContext(ws.engine, 'standalone-agent-demo', [doc.id]));
    if (result.ok) {
      ws.syncPreview();
      const data = result.data as Record<string, unknown>;
      if (data?.status === 'pending') ws.notify('Agent proposed changes — review in Ghost Edits');
      else if (data?.status === 'committed') ws.notify('Agent patch committed');
    } else ws.notify(`Agent tool error: ${result.error?.message ?? 'unknown'}`, 'error');
  };

  const doExport = async (kind: 'yaml' | 'markdown' | 'json' | 'svg' | 'png') => {
    setShowExport(false);
    const doc = ws.doc;
    if (!doc) return;
    if (kind === 'yaml' || kind === 'markdown' || kind === 'json') {
      downloadBlob(`${doc.id}.${kind === 'markdown' ? 'md' : kind}`, ws.exportText(kind), 'text/plain;charset=utf-8');
    } else if (kind === 'svg') {
      downloadBlob(`${doc.id}.svg`, exportSvg(doc, ws.themeTokens), 'image/svg+xml;charset=utf-8');
    } else {
      const blob = await exportPng(doc, ws.themeTokens, 2);
      downloadBlob(`${doc.id}.png`, blob, 'image/png');
    }
    ws.notify(`Exported ${kind.toUpperCase()}`);
  };

  const recent = ws.meta.filter(m => !searchText || m.title.toLowerCase().includes(searchText.toLowerCase()) || m.id.includes(searchText));

  return (
    <div className={`rc-app ${view === 'home' ? 'rc-home' : ''}`} data-theme={ws.theme} style={{ minHeight: '100vh', height: view === 'home' ? undefined : '100vh', overflow: view === 'home' ? undefined : 'hidden', display: 'flex', flexDirection: 'column' }}>
      {sharedSnapshot && <section role="dialog" aria-label="导入分享画布" className="rc-glass" style={{ padding: 16, margin: 12, borderRadius: 12 }}>
        <strong>收到画布快照</strong><p>导入后会创建一份新的本地画布。</p>
        <button className="rc-btn" disabled={!ws.ready} onClick={() => void importSharedSnapshot()}>导入画布</button>{' '}
        <button className="rc-btn" onClick={() => { setSharedSnapshot(''); window.history.replaceState(null, '', window.location.pathname); }}>取消</button>
      </section>}
      <input ref={fileInput} type="file" accept=".yaml,.yml,.json,.md,.markdown,text/plain" style={{ display: 'none' }}
        onChange={e => { void handleImportFile(e.target.files?.[0]); e.target.value = ''; }} />

      {view === 'home' ? (
        <main style={{ maxWidth: 1080, margin: '0 auto', padding: '48px 32px', width: '100%' }}>
          <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 36 }}>
            <div>
              <div className="rc-badge rc-badge-organic" style={{ marginBottom: 12 }}>v{release.version} · Local-first canvas</div>
              <h1 className="rc-title" style={{ fontSize: 30, margin: 0 }}>Rivulet Canvas</h1>
              <p className="rc-muted" style={{ margin: '6px 0 0' }}>A soft, open canvas for diagrams, computation, and agent collaboration.</p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <select className="rc-select" style={{ width: 116 }} value={ws.theme} onChange={e => ws.setTheme(e.target.value as typeof ws.theme)} aria-label="Theme">
                <option value="mist">mist</option><option value="paper">paper</option>
                <option value="midnight">midnight</option><option value="blueprint">blueprint</option>
              </select>
              <button type="button" className="rc-btn" onClick={() => fileInput.current?.click()}><Upload size={14} /> Import</button>
              <button type="button" className="rc-btn rc-btn-primary" onClick={() => void openTemplate('blank')}><Plus size={15} /> New canvas</button>
            </div>
          </header>

          <section className="rc-glass" style={{ padding: 16, marginBottom: 24, borderRadius: 'var(--rc-radius-lg)' }}>
            <div style={{ fontWeight: 600, marginBottom: 8 }}>Workspace connection: {ws.connection === 'offline' ? 'Local offline' : ws.connection === 'connected' ? 'Shared' : ws.connection === 'connecting' ? 'Connecting…' : 'Disconnected · read only'}</div>
            {requestedDocId && ws.connection !== 'connected' && <div className="rc-badge rc-badge-warn" role="status" style={{ display: 'inline-block', marginBottom: 8 }}>
              Connect the shared workspace to open document <code>{requestedDocId}</code>
            </div>}
            {ws.connection === 'offline' && <form style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={e => {
              e.preventDefault();
              void ws.connectShared(bridgeUrl, bridgeToken).then(() => setBridgeToken('')).catch(error => ws.notify(`Connection failed: ${(error as Error).message}`, 'error'));
            }}>
              <input className="rc-input" aria-label="Bridge URL" value={bridgeUrl} onChange={e => setBridgeUrl(e.target.value)} style={{ width: 240 }} />
              <input className="rc-input" type="password" autoComplete="off" aria-label="Bridge token" placeholder="Token from local token file" value={bridgeToken} onChange={e => setBridgeToken(e.target.value)} style={{ width: 260 }} />
              <button className="rc-btn rc-btn-primary" type="submit">Connect shared workspace</button>
            </form>}
            {ws.connection === 'disconnected' && <>
              <button className="rc-btn" type="button" onClick={() => void ws.reconnectShared()}>Reconnect</button>
              <button className="rc-btn" type="button" onClick={() => {
                const diagnostics = JSON.stringify(getBridgeDiagnostics(), null, 2);
                void navigator.clipboard.writeText(diagnostics).then(() => ws.notify('连接诊断已复制')).catch(e => ws.notify(String(e), 'error'));
              }}>Copy diagnostics</button>
            </>}
            <PlainTextImport ws={ws} onImported={() => setView('editor')} />
          </section>

          <section style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 17 }}>Interactive preview</h2>
            <InlineCanvasView snapshot={previewSnapshot} onOpen={() => void openTemplate('math')} />
          </section>
          <section style={{ marginBottom: 36 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ fontSize: 17, margin: 0 }}>Templates</h2>
              <button type="button" className="rc-btn rc-btn-ghost" onClick={() => setShowTemplates(v => !v)}>{showTemplates ? 'Show less' : 'Show all 7'}</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
              {(showTemplates ? TEMPLATES : TEMPLATES.slice(0, 4)).map(t => (
                <button key={t.id} type="button" data-template={t.id} onClick={() => void openTemplate(t.id)}
                  className="rc-glass" style={{ textAlign: 'left', padding: 16, borderRadius: 'var(--rc-radius-lg)' }}>
                  <div className="rc-badge" style={{ marginBottom: 10 }}>{t.category}</div>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{t.title}</div>
                  <div className="rc-muted" style={{ fontSize: 12 }}>{t.description}</div>
                </button>
              ))}
            </div>
          </section>

          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 style={{ fontSize: 17, margin: 0 }}>Recent canvases</h2>
              {ws.connection === 'connected' && <button type="button" className="rc-btn" onClick={() => void ws.refreshMeta()}>Refresh list</button>}
              <div style={{ position: 'relative', width: 240 }}>
                <Search size={14} style={{ position: 'absolute', left: 10, top: 9, color: 'var(--rc-muted)' }} />
                <input className="rc-input" style={{ paddingLeft: 30 }} placeholder="Search by title or ID" value={searchText} onChange={e => setSearchText(e.target.value)} aria-label="Search canvases" />
              </div>
            </div>
            <div style={{ border: '1px solid var(--rc-border)', borderRadius: 'var(--rc-radius-lg)', background: 'var(--rc-surface)', overflow: 'hidden' }}>
              {recent.length === 0 && <div className="rc-muted" style={{ padding: 24 }}>No canvases yet. Pick a template above to begin.</div>}
              {recent.map(m => (
                <div key={m.id} data-doc-id={m.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid var(--rc-border)' }}>
                  <div style={{ cursor: 'pointer', flex: 1 }} onClick={() => { void ws.loadDocument(m.id); setView('editor'); }}>
                    <div style={{ fontWeight: 600 }}>{m.title}</div>
                    <div className="rc-label">{m.id} · r{m.revision} · updated {m.updatedAt.slice(0, 16).replace('T', ' ')}</div>
                  </div>
                  <button type="button" className="rc-btn rc-btn-ghost" onClick={() => { void ws.loadDocument(m.id); setView('editor'); }}>Open</button>
                </div>
              ))}
            </div>
          </section>
        </main>
      ) : (
        <>
          <header style={{ height: 56, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px', borderBottom: '1px solid var(--rc-border)', background: 'var(--rc-surface)', zIndex: 40 }}>
            <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost" aria-label="Home" data-tooltip="Home" onClick={() => setView('home')}><Home size={16} /></button>
            <span style={{ fontWeight: 600, fontSize: 15, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ws.doc?.title}</span>
            <span className="rc-badge">r{ws.doc?.revision ?? 0}</span>
            <span className="rc-badge">{ws.connection === 'offline' ? 'Local offline' : ws.connection === 'connected' ? 'Shared' : ws.connection === 'connecting' ? 'Connecting…' : 'Disconnected · read only'}</span>
            {ws.connection === 'disconnected' && <button type="button" className="rc-btn" onClick={() => void ws.reconnectShared()}>Reconnect</button>}
            {ws.draftOps && <span className="rc-badge rc-badge-warn" data-testid="draft-banner" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              Local draft · {ws.draftOps.length} ops (not submitted)
              <button type="button" className="rc-btn" style={{ height: 22, fontSize: 11 }} disabled={ws.connection !== 'connected'} data-testid="apply-draft" onClick={() => void ws.applyDraft()}>Apply draft</button>
              <button type="button" className="rc-btn" style={{ height: 22, fontSize: 11 }} data-testid="discard-draft" onClick={ws.discardDraft}>Discard</button>
            </span>}
            <span className="rc-badge rc-badge-organic" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {ws.saveState === 'saved' ? <CheckCircle2 size={11} /> : ws.saveState === 'saving' ? <Save size={11} /> : <AlertCircle size={11} />}
              {ws.saveState === 'saved' ? 'Saved' : ws.saveState === 'saving' ? 'Saving…' : 'Save failed'}
            </span>
            <span style={{ flex: 1 }} />
            <button type="button" className="rc-btn" onClick={() => void runAgentDemo()} data-tooltip="Run agent Ghost Edit demo"><Sparkles size={14} /> Agent demo</button>
            <button type="button" className="rc-btn rc-btn-ghost" onClick={() => void ws.copySelection(ws.selection.length ? 'context' : 'document')}><PanelLeft size={14} /> Copy {ws.selection.length ? 'context' : 'doc'}</button>
            {ws.selection.length > 0 && ws.doc && <button type="button" className="rc-btn" onClick={() => {
              const question = window.prompt('关于选区的问题');
              if (!question?.trim() || !ws.doc) return;
              const payload = buildClipboardPayload(ws.doc, 'context', ws.selection);
              payload['text/plain'] = question + '\n\n' + payload['text/plain'];
              void writeClipboard(payload).then(() => ws.notify('问题和选区已复制，可粘贴到提示词')).catch(e => ws.notify(String(e), 'error'));
            }}>Ask about selection</button>}
            {ws.doc && <button type="button" className="rc-btn rc-btn-ghost" onClick={() => {
              if (!ws.doc) return;
              void exportPng(ws.doc, ws.themeTokens).then(blob => navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]))
                .then(() => ws.notify('画布图像已复制')).catch(e => ws.notify(String(e), 'error'));
            }}><Image size={14} /> Copy image</button>}
            <div style={{ position: 'relative' }}>
              <button type="button" className="rc-btn rc-btn-primary" onClick={() => setShowExport(v => !v)}><Download size={14} /> Export</button>
              {showExport && <div className="rc-glass" style={{ position: 'absolute', right: 0, top: 38, width: 180, padding: 6, borderRadius: 'var(--rc-radius-md)', display: 'flex', flexDirection: 'column', gap: 2, zIndex: 60 }}>
                {([['yaml', 'Canonical YAML', <FileText key="y" size={13} />], ['markdown', 'Markdown + YAML', <FileText key="m" size={13} />], ['json', 'Canonical JSON', <FileJson key="j" size={13} />], ['svg', 'Static SVG', <Image key="s" size={13} />], ['png', 'PNG (2x)', <Image key="p" size={13} />]] as const).map(([k, label, icon]) => (
                  <button key={k} type="button" className="rc-btn rc-btn-ghost" style={{ justifyContent: 'flex-start', height: 30 }} onClick={() => void doExport(k)}>{icon} {label}</button>
                ))}
              </div>}
            </div>
            <span style={{ width: 1, height: 22, background: 'var(--rc-border)' }} />
            {([['layers', <Layers size={15} />, 'Layers'], ['inspector', <SlidersHorizontal size={15} />, 'Inspector'], ['sources', <Database size={15} />, 'Sources'], ['history', <History size={15} />, 'History'], ['code', <Code2 size={15} />, 'Source'], ['ghost', <AlertTriangle size={15} />, 'Ghost Edits']] as const).map(([id, icon, label]) => (
              <button key={id} type="button" className={`rc-btn rc-btn-icon rc-btn-ghost rc-tooltip ${panel === id ? 'rc-btn-active' : ''}`}
                data-tooltip={label} aria-label={label} aria-pressed={panel === id}
                onClick={() => setPanel(cur => cur === id ? null : id)}>{icon}</button>
            ))}
          </header>
          <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
            <WorkspaceCanvas ws={ws} onAnnotationClick={id => { ws.setSelectedAnnotation(id); setPanel('sources'); }} />
            {panel && <PanelDock ws={ws} active={panel} onClose={() => setPanel(null)} />}
          </div>
        </>
      )}

      {ws.toast && <div role="status" className="rc-glass" style={{ position: 'fixed', left: '50%', top: 68, transform: 'translateX(-50%)', padding: '9px 16px', borderRadius: 'var(--rc-radius-md)', fontSize: 13, zIndex: 100, borderColor: ws.toast.kind === 'error' ? 'var(--rc-danger)' : 'var(--rc-border)' }}>
        {ws.toast.text}
      </div>}
    </div>
  );
}
