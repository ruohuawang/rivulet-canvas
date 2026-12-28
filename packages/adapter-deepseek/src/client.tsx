import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { InlineCanvasView } from '../../../apps/standalone/src/InlineCanvasView';
import { CanvasAction, CanvasActionStyles } from '../../../apps/standalone/src/CanvasActions';
import { buildClipboardPayload, buildContextEnvelope, createContextEnvelope, encodeContextToken } from '@rcp/clipboard';
import type { RcpDocument } from '@rcp/protocol';
import { readCardForInsertion, refreshCard, type CanvasCardState } from './card-state';

type ThumbNode = { x: number; y: number; width: number; height: number };
type Card = CanvasCardState;
function Thumbnail({ nodes }: { nodes: ThumbNode[] }) {
  if (!nodes.length) return null;
  const left = Math.min(...nodes.map(n => n.x)), top = Math.min(...nodes.map(n => n.y));
  const width = Math.max(1, ...nodes.map(n => n.x + n.width - left));
  const height = Math.max(1, ...nodes.map(n => n.y + n.height - top));
  return <svg aria-label="画布缩略图" width="72" height="42" viewBox={`${left} ${top} ${width} ${height}`}>
    {nodes.map((n, i) => <rect key={i} x={n.x} y={n.y} width={n.width} height={n.height} rx="5" fill="currentColor" opacity=".55" />)}
  </svg>;
}
const cards = new Map<string, Card>();
const listeners = new Set<() => void>();
function notify() { for (const fn of listeners) fn(); }
function putCard(session: string, card: Card) {
  cards.delete(session); cards.set(session, card);
  while (cards.size > 64) cards.delete(cards.keys().next().value!);
  notify();
}
function thumbnail(doc: RcpDocument, ids: string[]) {
  return ids.map(key => doc.nodes[key]?.transform).filter(Boolean).slice(0, 100);
}
function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
async function request(action: string, id: string, extra: Record<string, unknown> = {}, signal?: AbortSignal) {
  const response = await fetch('/api/rivulet-canvas', { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'X-Rivulet-Canvas': '1' },
    body: JSON.stringify({ action, id, ...extra }) });
  if (!response.ok) throw new Error('Canvas request failed');
  return response.json();
}
function parseResult(block: any): any {
  for (const part of block?.content ?? []) {
    if (part.type === 'text' && typeof part.text === 'string') {
      try { return JSON.parse(part.text); } catch { /* ordinary text */ }
    }
  }
  return null;
}
function safeWorkspaceUrl(data: any, id: string): string | undefined {
  try {
    const url = new URL(String(data?.workspaceUrl ?? data?.artifact?.workspaceUrl ?? ''));
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password && url.searchParams.get('doc') === id) return url.toString();
  } catch { /* Offline documents have no shared workspace URL. */ }
  return undefined;
}
type CanvasReference = { id: string; sessionId: string; workspaceUrl?: string };
/** Read only the tool results belonging to this turn, including nested calls. */
export function canvasReferences(nodes: any[], sessionId: string): CanvasReference[] {
  const found = new Map<string, CanvasReference>();
  function visit(block: any) {
    if (!block || typeof block !== 'object') return;
    if (block.kind === 'tool-result' && !block.isError && ['canvas_create', 'canvas_create_intent', 'canvas_import'].includes(block.call?.name)) {
      const result = parseResult(block);
      const data = result?.data ?? result;
      const id = data?.artifact?.documentId;
      if (typeof id === 'string' && data.artifact.presentation === 'inline') {
        found.set(id, { id, sessionId, workspaceUrl: safeWorkspaceUrl(data, id) });
      }
    }
    for (const child of block.subCalls ?? []) visit(child);
  }
  for (const node of nodes ?? []) visit(node?.root ?? node?.data?.root);
  return [...found.values()];
}
function TurnCanvases({ turn, sessionId, useCanvasCalls }: any) {
  const nodes = useCanvasCalls(String(turn.turn));
  const references = canvasReferences(nodes ?? [], String(sessionId));
  if (!references.length) return null;
  return <div data-rivulet-turn-canvases="true" style={{ display: 'grid', gap: 16, minWidth: 0, marginTop: 12 }}>
    {references.map(ref => <CanvasCard key={JSON.stringify([ref.sessionId, ref.id])} {...ref} />)}
  </div>;
}
function CounterProbe() {
  const [count, setCount] = useState(0);
  useEffect(() => () => { console.info('[rivulet-canvas] counter unmounted'); }, []);
  return <button onClick={() => setCount(n => n + 1)}>Canvas host probe {count}</button>;
}
function CanvasCard({ id, sessionId, workspaceUrl }: { id: string; sessionId: string; workspaceUrl?: string }) {
  const [doc, setDoc] = useState<RcpDocument>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const pendingFrame = React.useRef(0);
  const mountedAt = React.useRef(0);
  const firstPaintRecorded = React.useRef(false);
  const owner = React.useRef(Symbol('canvas-card'));
  const generation = React.useRef(0);
  const current = React.useRef<RcpDocument | undefined>(undefined);
  const queue = React.useRef<Promise<boolean>>(Promise.resolve(true));
  const busy = React.useRef(false);
  const active = React.useRef(true);
  const call = (action: string, extra: Record<string, unknown> = {}, signal?: AbortSignal) => request(action, id, { ...extra, session: sessionId }, signal);
  async function refresh(signal?: AbortSignal) {
    const epoch = generation.current;
    const started = performance.now();
    const result = await call('read', {}, signal);
    if (!firstPaintRecorded.current) performance.measure('rivulet.canvas.initialRead', { start: started, end: performance.now() });
    if (!signal?.aborted && active.current && generation.current === epoch) {
      if (!current.current || result.document.revision >= current.current.revision) {
        current.current = result.document;
        setDoc(previous => previous && previous.id === result.document.id && previous.revision === result.document.revision ? previous : result.document);
      }
    }
  }
  useEffect(() => {
    active.current = true;
    mountedAt.current = performance.now();
    firstPaintRecorded.current = false;
    const epoch = ++generation.current;
    const abort = new AbortController();
    void refresh(abort.signal).catch(e => { if (!abort.signal.aborted && generation.current === epoch) setError(String(e)); });
    const timer = setInterval(() => { if (!busy.current) void refresh(abort.signal).catch(() => {}); }, 5000);
    return () => {
      active.current = false; generation.current++; abort.abort(); clearInterval(timer);
      if (cards.get(sessionId)?.owner === owner.current) { cards.delete(sessionId); notify(); }
    };
  }, [id, sessionId]);
  React.useEffect(() => {
    if (!doc || firstPaintRecorded.current) return;
    const frame = requestAnimationFrame(() => {
      pendingFrame.current = requestAnimationFrame(() => {
        if (firstPaintRecorded.current) return;
        firstPaintRecorded.current = true;
        performance.measure('rivulet.canvas.mountToFrame', { start: mountedAt.current, end: performance.now() });
      });
    });
    pendingFrame.current = frame;
    return () => cancelAnimationFrame(pendingFrame.current);
  }, [doc]);
  function commit(next: RcpDocument, variableId?: string): Promise<boolean> {
    const desired = variableId ? next.variables[variableId]?.value : undefined;
    if (!variableId || typeof desired !== 'number') return Promise.resolve(false);
    const epoch = generation.current;
    const task = queue.current.then(async () => {
      const base = current.current;
      if (!base || !active.current || epoch !== generation.current) return false;
      if (base.variables[variableId]?.value === desired) return true;
      busy.current = true;
      try {
        const result = await call('values', { revision: base.revision, values: { [variableId]: desired } });
        if (!active.current || epoch !== generation.current) return false;
        if (result.status !== 'committed') throw new Error('Revision changed. Reload and retry.');
        setError(''); await refresh(); return true;
      } catch (e) { if (active.current && epoch === generation.current) { setError(String(e)); await refresh().catch(() => {}); } return false; }
      finally { if (epoch === generation.current) busy.current = false; }
    });
    queue.current = task.catch(() => false);
    return task;
  }
  function undo() {
    const epoch = generation.current;
    const task = queue.current.then(async () => {
      if (!active.current || epoch !== generation.current) return false;
      busy.current = true;
      try { await call('undo'); if (!active.current || epoch !== generation.current) return false; await refresh(); if (epoch !== generation.current) return false; setError(''); return true; }
      catch (e) { if (active.current && epoch === generation.current) setError(String(e)); return false; }
      finally { if (epoch === generation.current) busy.current = false; }
    });
    queue.current = task;
  }
  if (!doc) return <p>{error || 'Loading canvas…'}</p>;
  return <div style={{ minWidth: 0, width: '100%' }}>
    <InlineCanvasView snapshot={doc} artifact={{ documentId: doc.id, revision: doc.revision, presentation: 'inline', selection: selected }}
      hostCapabilities={{ tools: true, inlineView: true, workspace: Boolean(workspaceUrl), composer: true, events: false }}
      workspaceUrl={workspaceUrl}
      allowSelection
      onSelection={setSelected}
      actions={<CanvasAction icon="undo" onClick={undo}>撤销</CanvasAction>}
      onCommit={commit}
      onAskSelection={ids => {
        putCard(sessionId, { id, owner: owner.current, title: doc.title, ids, revision: doc.revision,
          thumbnail: thumbnail(doc, ids.length ? ids : Object.keys(doc.nodes)) });
      }} />
    {error && <p role="alert">{error}</p>}
  </div>;
}
function ToolView({ phase, block, sessionId }: any) {
  if (phase === 'result' && block?.call?.name === 'canvas_host_probe') return <CounterProbe />;
  if (phase !== 'result' || block.isError) return <span>Rivulet Canvas · {phase}</span>;
  const result = parseResult(block);
  const data = result?.data ?? result;
  const id = data?.artifact?.documentId;
  const workspaceUrl = safeWorkspaceUrl(data, id);
  if (typeof id === 'string' && data.artifact.presentation === 'inline') return <div className="rc-action-row">
    <CanvasActionStyles />
    {workspaceUrl ? <CanvasAction icon="external" href={workspaceUrl}>独立画布</CanvasAction> : <span>Rivulet Canvas · {data.artifact.title ?? id}</span>}
    <span>已添加到对话</span>
  </div>;
  if (data?.status === 'pending' && data.previewId) return <GhostView id={data.id ?? JSON.parse(block.call?.argsRaw ?? '{}').id} previewId={data.previewId} sessionId={String(sessionId)} />;
  return <details><summary>调用了 {block?.call?.name ?? 'Rivulet Canvas'}</summary>
    <pre style={{ whiteSpace: 'pre-wrap', overflow: 'auto', maxHeight: 320 }}>{JSON.stringify(result ?? block.content, null, 2)}</pre>
  </details>;
}
function GhostView({ id, previewId, sessionId }: { id: string; previewId: string; sessionId: string }) {
  const [status, setStatus] = useState('待审核');
  async function decide(action: string) {
    try { const result = await request(action, id, { previewId, session: sessionId }); setStatus(result.status ?? (result.rejected ? '已拒绝' : '已处理')); }
    catch (e) { setStatus(String(e)); }
  }
  return <div className="rc-action-row"><CanvasActionStyles />Ghost Edit · {status} <CanvasAction icon="check" onClick={() => void decide('accept')}>接受</CanvasAction> <CanvasAction icon="close" onClick={() => void decide('reject')}>拒绝</CanvasAction></div>;
}
function Dock({ sessionId, inputActions }: any) {
  const card = useSyncExternalStore(subscribe, () => cards.get(String(sessionId)));
  const [error, setError] = useState('');
  if (!card) return null;
  async function insert() {
    try {
      const insertion = inputActions.captureInsertion();
      const document = await readCardForInsertion(cards, String(sessionId), card!, async () =>
        (await request('read', card!.id, { session: String(sessionId) })).document);
      if (document.revision !== card!.revision) {
        const refreshed = refreshCard(card!, document);
        if (!refreshed) { cards.delete(String(sessionId)); notify(); throw new Error('所选节点已删除，请重新选择'); }
        putCard(String(sessionId), refreshed);
        setError('画布已更新，已重新读取。请检查后再次插入。'); return;
      }
      const payload = buildClipboardPayload(document, card!.ids.length ? 'selection' : 'document', card!.ids);
      const envelope = buildContextEnvelope(document, card!.ids);
      const submission = createContextEnvelope(document, card!.ids);
      const scalarState = Object.fromEntries(Object.entries(envelope.state).filter(([, value]) =>
        typeof value === 'number' || typeof value === 'boolean'));
      const text = `### ${card!.title}\nDocument ${envelope.documentId} · revision ${envelope.revision}\n`
        + 'Context envelope: ' + JSON.stringify({
          ...submission, selectedIds: envelope.selectedIds,
          state: scalarState, computedResults: envelope.computedResults, dependencies: envelope.dependencies
        }) + '\n' + encodeContextToken(payload.document);
      if (!inputActions.insertText(text, insertion)) throw new Error('草稿已变化，请重试');
      if (cards.get(String(sessionId)) === card) { cards.delete(String(sessionId)); notify(); }
    } catch (e) { setError(String(e)); }
  }
  return <div style={{ padding: 8, border: '1px solid currentColor', borderRadius: 8 }}>
    <CanvasActionStyles />
    <Thumbnail nodes={card.thumbnail} />
    <strong>{card.title}</strong> · rev {card.revision} · {card.ids.length} selected
    <span>请在对话中描述需要分析的部分。</span>
    <CanvasAction icon="share" onClick={() => void insert()} primary>插入草稿</CanvasAction>
    <CanvasAction icon="close" onClick={() => { cards.delete(String(sessionId)); notify(); }}>移除</CanvasAction>
    {error && <span role="alert">{error}</span>}
  </div>;
}
export const inject = ['slots', 'sessions', 'uiConversation'];
export function apply(ctx: any) {
  ctx.slots.inject('tool.call.toolview', () => {
    const dispose = ['canvas_host_probe', 'canvas_create', 'canvas_create_intent', 'canvas_import', 'canvas_read', 'canvas_patch'].map(key =>
      ctx.slots.register({ name: 'tool.call.toolview', key, locale: 'conversation', inject: (sessionId: string) => ({ sessionId }) }, ToolView));
    return () => dispose.forEach((fn: () => void) => fn());
  });
  ctx.slots.inject('conversation.input.dock', () =>
    ctx.slots.register({ name: 'conversation.input.dock', id: 'rivulet-canvas', order: 30, locale: 'conversation', inject: (sessionId: string) => ({ sessionId }) }, Dock));
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'rivulet-canvas', order: 25, locale: 'conversation',
    inject: (sessionId: string) => {
      const binding = ctx.sessions.binding(sessionId);
      const chat = binding && ctx.uiConversation.binding(binding).target('chat');
      return { sessionId, keyedHooks: { canvasCalls: (turn: string) => {
        const snapshot = chat?.getSnapshot();
        return snapshot?.nodes.turnDataSource(Number(turn), 'tool-call') ?? { getSnapshot: () => [], subscribe: () => () => {} };
      } } };
    },
  }, TurnCanvases));
}
