import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { InlineCanvasView } from '../../../apps/standalone/src/InlineCanvasView';
import { CanvasAction, CanvasActionStyles } from '../../../apps/standalone/src/CanvasActions';
import { readCanvasShareLink } from '@rcp/clipboard';
import type { RcpDocument } from '@rcp/protocol';
import { isWritableInlineValue, sameInlineControlValue } from './inline-values';

async function request(action: string, id: string, extra: Record<string, unknown> = {}, signal?: AbortSignal, accessKey?: string) {
  const response = await fetch('/api/rivulet-canvas', { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'X-Rivulet-Canvas': '1', 'X-Rivulet-Capability': accessKey ?? '' },
    body: JSON.stringify({ action, id, ...extra }) });
  if (!response.ok) {
    if (response.status === 403) throw new Error('画布访问已过期或被撤销。请在独立画布中重新打开文档，或导入已保存的画布。');
    throw new Error('Canvas request failed');
  }
  return response.json();
}
function friendlyError(error: unknown): string {
  return error instanceof Error ? error.message : 'Canvas request failed';
}
function parseResult(block: any): any {
  for (const part of block?.content ?? []) {
    if (part.type === 'text' && typeof part.text === 'string') {
      try { return JSON.parse(part.text); } catch { /* ordinary text */ }
    }
  }
  return null;
}
function parseArgsRaw(block: any): Record<string, unknown> {
  try {
    const parsed = JSON.parse(block?.call?.argsRaw ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}
/** Redact the transport capability from user-visible raw tool JSON; canvasReferences still uses the real value. */
export function redactAccessKey(value: any): any {
  if (typeof value === 'string') return value.replace(/("accessKey"\s*:\s*)"(?:[^"\\]|\\.)*"/g, '$1"[REDACTED]"');
  if (Array.isArray(value)) return value.map(redactAccessKey);
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, entry] of Object.entries(value)) out[key] = key === 'accessKey' ? '[REDACTED]' : redactAccessKey(entry);
    return out;
  }
  return value;
}
function safeWorkspaceUrl(data: any, id: string): string | undefined {
  try {
    const url = new URL(String(data?.workspaceUrl ?? data?.artifact?.workspaceUrl ?? ''));
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password && url.searchParams.get('doc') === id) return url.toString();
  } catch { /* Offline documents have no shared workspace URL. */ }
  return undefined;
}
type CanvasReference = { id: string; sessionId: string; workspaceUrl?: string; accessKey?: string };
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
        found.set(id, { id, sessionId, workspaceUrl: safeWorkspaceUrl(data, id), ...(typeof data.artifact.accessKey === 'string' ? { accessKey: data.artifact.accessKey } : {}) });
      }
    }
    for (const child of block.subCalls ?? []) visit(child);
  }
  for (const node of nodes ?? []) visit(node?.root ?? node?.data?.root);
  return [...found.values()];
}
function TurnCanvases({ turn, sessionId, useChat }: any) {
  // DSH supplies useChat as a session-standard prop. Chat nodes wrap tool calls.
  const source = useChat((snapshot: any) => snapshot.nodes.turnDataSource(turn.turn, 'tool-call'));
  const nodes = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  const references = canvasReferences(Array.isArray(nodes) ? nodes : [], String(sessionId));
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
function CanvasCard({ id, sessionId, workspaceUrl, accessKey }: CanvasReference) {
  const [doc, setDoc] = useState<RcpDocument>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const pendingFrame = React.useRef(0);
  const mountedAt = React.useRef(0);
  const firstPaintRecorded = React.useRef(false);
  const generation = React.useRef(0);
  const current = React.useRef<RcpDocument | undefined>(undefined);
  const queue = React.useRef<Promise<boolean>>(Promise.resolve(true));
  const busy = React.useRef(false);
  const active = React.useRef(true);
  const call = (action: string, extra: Record<string, unknown> = {}, signal?: AbortSignal) => request(action, id, { ...extra, session: sessionId }, signal, accessKey);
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
    if (!accessKey) return;
    active.current = true;
    mountedAt.current = performance.now();
    firstPaintRecorded.current = false;
    const epoch = ++generation.current;
    const abort = new AbortController();
    void refresh(abort.signal).catch(e => { if (!abort.signal.aborted && generation.current === epoch) setError(friendlyError(e)); });
    const timer = setInterval(() => {
      if (!busy.current) void refresh(abort.signal).catch(e => {
        if (!abort.signal.aborted && generation.current === epoch) setError(friendlyError(e));
      });
    }, 5000);
    return () => {
      active.current = false; generation.current++; abort.abort(); clearInterval(timer);
    };
  }, [id, sessionId, accessKey]);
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
    if (!variableId) return Promise.resolve(false);
    const epoch = generation.current;
    const task = queue.current.then(async () => {
      const base = current.current;
      if (!base || !active.current || epoch !== generation.current) return false;
      if (!isWritableInlineValue(base, variableId, desired)) return false;
      if (sameInlineControlValue(base.variables[variableId].value, desired)) return true;
      busy.current = true;
      try {
        const result = await call('values', { revision: base.revision, values: { [variableId]: desired } });
        if (!active.current || epoch !== generation.current) return false;
        if (result.status !== 'committed') throw new Error('Revision changed. Reload and retry.');
        setError(''); await refresh(); return true;
      } catch (e) { if (active.current && epoch === generation.current) { setError(friendlyError(e)); await refresh().catch(() => {}); } return false; }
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
      try { const result = await call('undo'); if (result.status !== 'committed') throw new Error('Undo was not committed'); if (!active.current || epoch !== generation.current) return false; await refresh(); if (epoch !== generation.current) return false; setError(''); return true; }
      catch (e) { if (active.current && epoch === generation.current) setError(friendlyError(e)); return false; }
      finally { if (epoch === generation.current) busy.current = false; }
    });
    queue.current = task;
  }
  if (!accessKey) return <p>此历史画布缺少访问凭据。{workspaceUrl
    ? <a href={workspaceUrl} target="_blank" rel="noreferrer">在独立画布中重新打开</a>
    : '请导入已保存的画布或重新创建。'}</p>;
  if (!doc) return <p>{error || 'Loading canvas…'}</p>;
  return <div style={{ minWidth: 0, width: '100%' }}>
    <InlineCanvasView snapshot={doc} artifact={{ documentId: doc.id, revision: doc.revision, presentation: 'inline', selection: selected }}
      hostCapabilities={{ tools: true, inlineView: true, workspace: Boolean(workspaceUrl), composer: true, events: false }}
      workspaceUrl={workspaceUrl}
      allowSelection
      onSelection={setSelected}
      actions={<CanvasAction icon="undo" onClick={undo}>撤销</CanvasAction>}
      onCommit={commit}
      />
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
  if (data?.status === 'pending' && data.previewId) return <GhostView id={data.id ?? String(parseArgsRaw(block).id ?? '')} previewId={data.previewId} sessionId={String(sessionId)} accessKey={data.artifact?.accessKey} />;
  return <details><summary>调用了 {block?.call?.name ?? 'Rivulet Canvas'}</summary>
    <pre style={{ whiteSpace: 'pre-wrap', overflow: 'auto', maxHeight: 320 }}>{JSON.stringify(redactAccessKey(result ?? block.content), null, 2)}</pre>
  </details>;
}
function GhostView({ id, previewId, sessionId, accessKey }: { id: string; previewId: string; sessionId: string; accessKey?: string }) {
  const [status, setStatus] = useState('待审核');
  async function decide(action: string) {
    try { const result = await request(action, id, { previewId, session: sessionId }, undefined, accessKey); setStatus(result.status ?? (result.rejected ? '已拒绝' : '已处理')); }
    catch (e) { setStatus(friendlyError(e)); }
  }
  return <div className="rc-action-row"><CanvasActionStyles />Ghost Edit · {status} <CanvasAction icon="check" onClick={() => void decide('accept')}>接受</CanvasAction> <CanvasAction icon="close" onClick={() => void decide('reject')}>拒绝</CanvasAction></div>;
}
/** Use the host's atomic quote node to retain the full portable URL in the draft. */
function Dock({ inputActions }: any) {
  const marker = React.useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!inputActions?.insertQuote) return;
    const paste = (event: ClipboardEvent) => {
      const target = event.target;
      const composer = target instanceof Element ? target.closest('[data-composer-input]') : null;
      let owner: HTMLElement | null = marker.current;
      while (owner && !owner.querySelector('[data-composer-input]')) owner = owner.parentElement;
      if (!composer || !owner || !owner.contains(composer) || owner.querySelectorAll('[data-composer-input]').length !== 1) return;
      const link = event.clipboardData?.getData('text/plain').trim();
      if (!link) return;
      const shared = readCanvasShareLink(link);
      if (!shared) return;
      if (inputActions.insertQuote(link, { label: 'Rivulet Canvas', title: shared.title, body: shared.title })) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener('paste', paste, true);
    return () => document.removeEventListener('paste', paste, true);
  }, [inputActions]);
  return <span ref={marker} hidden aria-hidden="true" />;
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
    inject: (sessionId: string) => ({ sessionId }),
  }, TurnCanvases));
}
