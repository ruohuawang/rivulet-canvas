import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canonicalJson, createEmptyDocument, exportMarkdown, serializeYaml, validateDocument, type Camera, type Json, type PatchOperation, type RcpDocument, type Transaction } from '@rcp/protocol';
import { DocumentEngine, type PendingPreview } from '@rcp/core';
import { evaluateTransient, FixedStepClock } from '@rcp/runtime';
import { recomputeCompositions } from '@rcp/intent';
import { documentBounds, fitBounds, type Point } from '@rcp/scene';
import { EditorController, interpretShortcut, type ToolMode } from '@rcp/editor';
import { IndexedDbDocumentRepository, type StoredDocumentMeta } from '@rcp/storage';
import { buildClipboardPayload, parseClipboardDocument, remapDocumentIds, writeClipboard } from '@rcp/clipboard';
import { buildTemplate, type TemplateId } from '@rcp/components';
import { THEMES } from '@rcp/design-system';
import { BridgeClient, recordBridgeDiagnostic, type BridgeEvent } from '@rcp/bridge/client';

export type ThemeId = keyof typeof THEMES;
export type SaveState = 'saved' | 'saving' | 'error';
export interface Toast { kind: 'info' | 'error'; text: string }

function assertIssues(doc: RcpDocument): void {
  const result = validateDocument(doc);
  if (result.errors.length) throw new Error(result.errors.map(i => `${i.path}: ${i.message}`).join('; '));
}

export function useWorkspace() {
  const engine = useMemo(() => new DocumentEngine({
    validate: doc => validateDocument(doc).errors,
    recompute: recomputeCompositions,
  }), []);
  const repo = useMemo(() => new IndexedDbDocumentRepository({
    validate: assertIssues,
    recompute: recomputeCompositions,
  }), []);
  const controller = useMemo(() => new EditorController(), []);

  const [doc, setDoc] = useState<RcpDocument | null>(null);
  const [meta, setMeta] = useState<StoredDocumentMeta[]>([]);
  const [camera, setCamera] = useState<Camera>({ tx: 60, ty: 60, scale: 1 });
  const [selection, setSelection] = useState<string[]>([]);
  const [selectedAnnotation, setSelectedAnnotation] = useState<string | null>(null);
  const [tool, setTool] = useState<ToolMode>('select');
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('rcp-theme') : null;
    return saved && saved in THEMES ? saved as ThemeId : 'mist';
  });
  const [preview, setPreview] = useState<PendingPreview | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [ready, setReady] = useState(false);
  const [transientOverrides, setTransientOverrides] = useState<Record<string, Json> | null>(null);
  const [simPlaying, setSimPlaying] = useState(false);
  const [simFrame, setSimFrame] = useState(0);
  const clockRef = useRef<FixedStepClock | null>(null);
  const sharedRef = useRef<BridgeClient | null>(null);
  const bridgeCredsRef = useRef<{ url: string; token: string } | null>(null);
  const subSeqRef = useRef(0);
  const sseCursorRef = useRef<Record<string, { epoch?: string; cursor: number }>>({});
  const openSeqRef = useRef(0);
  // Document the user is switching to/opened; updated synchronously at open sites so an
  // in-flight SSE refresh for the previous document can detect the switch before re-render.
  const activeDocIdRef = useRef<string | null>(null);
  const connectionSeqRef = useRef(0);
  const [connection, setConnection] = useState<'offline' | 'connecting' | 'connected' | 'disconnected'>('offline');
  const [sharedHistory, setSharedHistory] = useState({ undoDepth: 0, redoDepth: 0 });
  const [draftOps, setDraftOps] = useState<PatchOperation[] | null>(null);
  const commitDraftRef = useRef<((ops: PatchOperation[]) => Promise<boolean>) | null>(null);

  const notify = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(cur => cur?.text === text ? null : cur), 4200);
  }, []);

  const refreshMeta = useCallback(async () => {
    try {
      if (sharedRef.current) {
        const { documents } = await sharedRef.current.list();
        setMeta(documents.map(d => ({ ...d, createdAt: '', updatedAt: '', archived: false })));
      } else setMeta(await repo.listMeta());
    }
    catch (e) { notify(`Storage list failed: ${(e as Error).message}`, 'error'); }
  }, [repo, notify]);

  const refreshShared = useCallback(async (id: string, isCurrent?: () => boolean) => {
    const client = sharedRef.current;
    if (!client) return;
    // activeDocIdRef is updated synchronously at every open/connect site, so an in-flight
    // refresh for a previously selected document can never land after a document switch.
    const stillCurrent = () => activeDocIdRef.current === id && (!isCurrent || isCurrent());
    if (!stillCurrent()) return;
    const loaded = await client.read(id);
    if (!stillCurrent()) return;
    await engine.putInitial(loaded);
    if (!stillCurrent()) return;
    setDoc(current => current?.id === id && current.revision > loaded.revision ? current : loaded);
    setTheme(loaded.theme.preset);
    const [previewsRes, historyRes] = await Promise.all([client.previews(id), client.history(id)]);
    if (!stillCurrent()) return;
    setPreview(previewsRes.previews.at(-1) ?? null);
    setSharedHistory(historyRes);
    await refreshMeta();
  }, [engine, refreshMeta]);

  const connectShared = useCallback(async (url: string, token: string) => {
    const seq = ++openSeqRef.current;
    const client = new BridgeClient(url, token);
    const health = await client.health();
    if (openSeqRef.current !== seq) return;
    const { documents } = await client.list();
    if (openSeqRef.current !== seq) return;
    connectionSeqRef.current = seq;
    bridgeCredsRef.current = { url, token };
    sharedRef.current = client;
    sseCursorRef.current = {};
    activeDocIdRef.current = documents[0]?.id ?? null;
    await refreshMeta();
    if (openSeqRef.current !== seq) return;
    if (documents.length) await refreshShared(documents[0].id, () => openSeqRef.current === seq);
    else setDoc(null);
    if (openSeqRef.current !== seq) return;
    setConnection('connected');
    recordBridgeDiagnostic({ client: client.clientId, event: 'connect', epoch: health.epoch, cursor: health.cursor, revision: documents[0]?.revision });
  }, [refreshMeta, refreshShared]);

  const reconnectShared = useCallback(async () => {
    const creds = bridgeCredsRef.current;
    if (!creds) return;
    const oldClient = sharedRef.current;
    const oldCursor = doc ? sseCursorRef.current[doc.id]?.cursor : undefined;
    const seq = ++openSeqRef.current;
    // A reconnect gets a fresh connection identity and epoch/cursor state: a stale
    // subscription from the previous client can never mutate the new connection.
    const client = new BridgeClient(creds.url, creds.token);
    recordBridgeDiagnostic({
      client: client.clientId, event: 'reconnect:start', seq, connection: 'connecting',
      epoch: oldClient?.epoch ?? undefined, cursor: oldCursor,
    });
    let health: Awaited<ReturnType<BridgeClient['health']>> | undefined;
    let lastError: unknown;
    // Bounded recovery: Chromium's socket pool can keep returning ERR_CONNECTION_REFUSED
    // for several seconds after a bridge restart on the same port, even once Node sees it up,
    // and a busy machine stretches that window. Each attempt also gets its own deadline so a
    // request stuck on a stale pooled socket cannot consume the whole recovery window.
    for (let attempt = 0; attempt < 24 && openSeqRef.current === seq; attempt++) {
      const controller = new AbortController();
      const deadline = window.setTimeout(() => controller.abort(), 2000);
      try { health = await client.health(controller.signal); break; }
      catch (e) {
        lastError = e;
        recordBridgeDiagnostic({ client: client.clientId, event: 'reconnect:health-retry', attempt: attempt + 1, error: (e as Error).message });
        await new Promise(resolve => window.setTimeout(resolve, Math.min(150 * (attempt + 1), 500)));
      } finally { window.clearTimeout(deadline); }
    }
    if (openSeqRef.current !== seq) return;
    if (!health) {
      setConnection('disconnected');
      notify(`Reconnect failed: ${(lastError as Error | undefined)?.message ?? 'bridge unreachable'}`, 'error');
      return;
    }
    connectionSeqRef.current = seq;
    sharedRef.current = client;
    sseCursorRef.current = {};
    // Only after real network recovery do we start the subscription; Shared is set
    // exclusively by this connection's connected handshake.
    setConnection('connecting');
    recordBridgeDiagnostic({ client: client.clientId, event: 'reconnect:ready', epoch: health.epoch, cursor: health.cursor });
  }, [notify]);

  const discardDraft = useCallback(() => { setDraftOps(null); notify('Local draft discarded'); }, [notify]);

  const applyDraft = useCallback(async () => {
    if (!draftOps || !draftOps.length || !doc) return;
    if (!sharedRef.current || connection !== 'connected') { notify('Reconnect before applying the local draft', 'error'); return; }
    // Explicit user-triggered submission on the current authoritative revision; never automatic.
    // Only clear the draft after a confirmed commit so a conflict/rejection never loses the local edits.
    const submitted = draftOps;
    const ok = await commitDraftRef.current?.(submitted);
    if (ok) setDraftOps(current => current === submitted ? null : current);
    else notify('Local draft could not be committed on the current revision; draft kept for review or discard.', 'error');
  }, [draftOps, doc, connection, notify]);

  const selectNodes = useCallback((ids: string[]) => {
    setSelection(ids);
    const client = sharedRef.current;
    const seq = connectionSeqRef.current;
    if (client && connection === 'connected' && doc) void client.select(doc.id, ids).catch(() => {
      if (sharedRef.current === client && connectionSeqRef.current === seq) setConnection('disconnected');
    });
  }, [connection, doc]);

  const sseActive = connection === 'connected' || connection === 'connecting';
  useEffect(() => {
    const client = sharedRef.current;
    if (!client || !doc || !sseActive) return;
    const docId = doc.id;
    const abort = new AbortController();
    const subId = ++subSeqRef.current;
    const seq = connectionSeqRef.current;
    const isReconnecting = connection === 'connecting';
    // A stale subscription (aborted, replaced client, or superseded connection sequence)
    // must never mutate the state of the current connection. Unlike openSeqRef, this
    // sequence does not increment on same-document reloads.
    const isCurrent = () => !abort.signal.aborted && sharedRef.current === client && connectionSeqRef.current === seq;
    // Opening, creating or importing another document updates activeDocIdRef synchronously.
    // An in-flight refresh started by this subscription must not land after that switch and
    // overwrite the newly opened document with the previous one.
    const isRefreshCurrent = () => isCurrent() && activeDocIdRef.current === docId;
    const fail = () => {
      if (!isCurrent()) return;
      recordBridgeDiagnostic({ client: client.clientId, event: 'sse:disconnect', seq, documentId: docId, connection: 'disconnected' });
      setConnection('disconnected');
    };
    const applyEvent = async (event: BridgeEvent) => {
      if (!isCurrent()) return;
      if (event.kind === 'preview' || event.kind === 'preview-rejected' || event.kind === 'commit' && event.revision > (engine.readSync(docId)?.revision ?? -1)) {
        await refreshShared(docId, isRefreshCurrent);
      }
      if (event.kind === 'selection') {
        const latest = await client.selection(docId);
        if (isCurrent()) setSelection(latest.nodeIds);
      }
    };
    void (async () => {
      let state = sseCursorRef.current[docId] ?? { cursor: 0 };
      let resyncs = 0;
      let networkRetries = 0;
      while (isCurrent()) {
        try {
          // C17: establish the event subscription first (connected handshake), then read the
          // authoritative snapshot, and discard buffered events already covered by that revision.
          const stream = client.events(docId, state.cursor, abort.signal);
          const first = await stream.next();
          if (first.done) { fail(); return; }
          let snapshotRevision = -1;
          if (first.value.kind === 'connected') {
            await refreshShared(docId, isRefreshCurrent);
            if (!isCurrent()) return;
            snapshotRevision = engine.readSync(docId)?.revision ?? -1;
            state = { epoch: first.value.epoch ?? state.epoch, cursor: Math.max(state.cursor, first.value.cursor) };
            sseCursorRef.current[docId] = state;
            recordBridgeDiagnostic({ client: client.clientId, event: 'sse:handshake', seq, documentId: docId, kind: 'connected', epoch: state.epoch, cursor: state.cursor, revision: snapshotRevision });
            // Only the current connection's confirmed handshake may mark the workspace Shared.
            setConnection('connected');
          }
          for await (const event of stream) {
            if (!isCurrent()) return;
            state = { epoch: event.epoch ?? state.epoch, cursor: Math.max(state.cursor, event.cursor) };
            sseCursorRef.current[docId] = state;
            // Only commit events advance the document revision; preview/selection events
            // carry the current revision and must still trigger a refresh.
            if (event.kind === 'commit' && event.revision <= snapshotRevision) continue;
            await applyEvent(event);
          }
          fail();
          return;
        } catch (e) {
          const err = e as { status?: number; value?: { resync?: boolean; cursor?: number; epoch?: string } };
          recordBridgeDiagnostic({
            client: client.clientId, event: 'sse:catch', seq, documentId: docId,
            httpStatus: err.status, error: (e as Error).message, resync: err.value?.resync,
          });
          if (!isCurrent()) return;
          if (err.status === 409 && err.value?.resync) {
            if (++resyncs > 3) { fail(); return; }
            try {
              await refreshShared(docId, isRefreshCurrent);
              if (!isCurrent()) return;
              const epoch = typeof err.value.epoch === 'string' ? err.value.epoch : state.epoch;
              client.observeEpoch(epoch, docId);
              state = { epoch, cursor: typeof err.value.cursor === 'number' ? err.value.cursor : 0 };
              sseCursorRef.current[docId] = state;
              recordBridgeDiagnostic({ client: client.clientId, event: 'sse:resync', seq, documentId: docId, epoch: state.epoch, cursor: state.cursor, attempt: resyncs });
              continue;
            } catch { fail(); return; }
          }
          // During reconnect, a stale pooled socket right after a restart can fail a
          // subscribe; retry a bounded number of times before disconnecting.
          if (isReconnecting && err.status === undefined && networkRetries < 5) {
            networkRetries++;
            recordBridgeDiagnostic({ client: client.clientId, event: 'sse:retry', seq, documentId: docId, attempt: networkRetries, error: (e as Error).message });
            await new Promise(resolve => window.setTimeout(resolve, Math.min(150 * networkRetries, 350)));
            if (isCurrent()) continue;
            return;
          }
          fail();
          return;
        }
      }
    })();
    return () => {
      recordBridgeDiagnostic({ client: client.clientId, event: 'sse:cleanup', seq, subId, documentId: docId });
      abort.abort();
    };
  }, [doc?.id, sseActive, engine, refreshShared]);

  useEffect(() => {
    let alive = true;
    // C13: the initial IndexedDB restore is asynchronous. A document opened/imported
    // while it is in flight increments openSeqRef; the stale restore must not overwrite it.
    const seq = openSeqRef.current;
    const isCurrent = () => alive && openSeqRef.current === seq;
    (async () => {
      try {
        await repo.open();
        const all = await repo.listMeta();
        if (!isCurrent()) return;
        setMeta(all);
        if (all.length) {
          const loaded = await repo.read(all[0].id);
          if (!isCurrent()) return;
          await engine.putInitial(loaded);
          if (!isCurrent()) return;
          setDoc(loaded);
          setTheme(loaded.theme.preset);
        } else {
          const starter = buildTemplate('gradient');
          await repo.saveDocument(starter);
          await engine.putInitial(starter);
          if (!isCurrent()) return;
          setDoc(starter);
          setMeta(await repo.listMeta());
        }
      } catch (e) {
        if (isCurrent()) {
          const starter = buildTemplate('gradient');
          await engine.putInitial(starter);
          if (!isCurrent()) return;
          setDoc(starter);
          notify(`IndexedDB unavailable, working in memory: ${(e as Error).message}`, 'error');
        }
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => { alive = false; };
  }, [repo, engine, notify]);

  useEffect(() => {
    try { localStorage.setItem('rcp-theme', theme); } catch { /* private mode */ }
    if (doc && doc.theme.preset !== theme) {
      const tx: Transaction = {
        id: `tx-theme-${Math.random().toString(36).slice(2, 8)}`,
        documentId: doc.id, baseRevision: doc.revision, actorId: 'local-user', origin: 'user',
        operations: [{ op: 'replace', path: '/theme/preset', value: theme }],
      };
      if (sharedRef.current && connection !== 'connected') return;
      void (sharedRef.current ? sharedRef.current.commit(tx) : engine.commitTransaction(tx)).then(async res => {
        if (res.status === 'committed') {
          const next = sharedRef.current ? await sharedRef.current.read(doc.id) : engine.readSync(doc.id)!;
          setDoc(next);
          if (!sharedRef.current) void repo.saveDocument(next).then(() => refreshMeta());
        }
      }).catch(() => setConnection('disconnected'));
    }
  }, [theme]);

  const persistTx = useCallback(async (tx: Transaction) => {
    setSaveState('saving');
    try {
      await repo.commit(tx);
      setSaveState('saved');
      void refreshMeta();
    } catch (e) {
      setSaveState('error');
      notify(`Save failed: ${(e as Error).message}`, 'error');
    }
  }, [repo, refreshMeta, notify]);

  const commit = useCallback(async (operations: PatchOperation[], origin: 'user' | 'agent' = 'user', actorId = 'local-user', expected?: { documentId: string; revision: number }): Promise<boolean> => {
    const active = doc;
    if (!active || !operations.length) return false;
    if (expected && active.id !== expected.documentId) { notify('Document changed during drag. Please retry.', 'error'); return false; }
    const tx: Transaction = {
      id: `tx-${Math.random().toString(36).slice(2, 10)}`,
      documentId: active.id,
      baseRevision: expected?.revision ?? active.revision,
      actorId,
      origin,
      operations: operations as unknown as Json[],
    };
    if (sharedRef.current && connection !== 'connected') {
      setDraftOps(operations);
      notify('Bridge disconnected. Edit retained as a local draft (not submitted); review and apply or discard after reconnect.', 'error');
      return false;
    }
    let result;
    try { result = sharedRef.current ? await sharedRef.current.commit(tx) : await engine.commitTransaction(tx); }
    catch (e) { setConnection('disconnected'); setDraftOps(operations); notify(`Bridge write failed: ${(e as Error).message}. Edit retained as a local draft.`, 'error'); return false; }
    if (result.status === 'committed') {
      const next = sharedRef.current ? await sharedRef.current.read(active.id) : engine.readSync(active.id)!;
      // A user may have opened another document while this commit was in flight; its
      // read-back must not overwrite the newly opened document or clear its Ghost preview.
      if (sharedRef.current && activeDocIdRef.current !== active.id) return true;
      setDoc(next);
      setPreview(null);
      if (!sharedRef.current) await persistTx(tx);
      return true;
    }
    if (result.status === 'pending') {
      setPreview(result.preview);
      notify(`Agent propose ${result.preview.ghost.length} changes awaiting your review`, 'info');
      return false;
    }
    if (result.status === 'conflict') {
      notify(`Revision conflict (expected ${result.expectedRevision}, now ${result.actualRevision}). Reload to continue.`, 'error');
      return false;
    }
    notify(`Rejected [${result.code}]: ${result.message}`, 'error');
    return false;
  }, [doc, engine, persistTx, notify, connection]);
  commitDraftRef.current = (ops: PatchOperation[]) => commit(ops, 'user', 'local-user');

  const undo = useCallback(async () => {
    if (!doc) return;
    if (sharedRef.current && connection !== 'connected') return;
    const result = sharedRef.current ? await sharedRef.current.undo(doc.id) : await engine.undo(doc.id);
    if (result.status === 'committed') {
      const next = sharedRef.current ? await sharedRef.current.read(doc.id) : engine.readSync(doc.id)!;
      if (sharedRef.current && activeDocIdRef.current !== doc.id) return;
      setDoc(next);
      if (sharedRef.current) { await refreshShared(doc.id); return; }
      // Persist full snapshot after undo/redo; engine inverse ops are not always the exact inverse of cascade-expanded tx.
      setSaveState('saving');
      try { await repo.saveDocument(next); setSaveState('saved'); void refreshMeta(); }
      catch (e) { setSaveState('error'); notify(`Save failed: ${(e as Error).message}`, 'error'); }
    } else if (result.status === 'conflict') notify('Undo conflict: another actor edited the same object', 'error');
    else if (result.status === 'rejected') notify(result.message, 'error');
    else notify('Undo requires user approval', 'info');
  }, [doc, engine, repo, refreshMeta, refreshShared, notify, connection]);

  const redo = useCallback(async () => {
    if (!doc) return;
    if (sharedRef.current && connection !== 'connected') return;
    const result = sharedRef.current ? await sharedRef.current.redo(doc.id) : await engine.redo(doc.id);
    if (result.status === 'committed') {
      const next = sharedRef.current ? await sharedRef.current.read(doc.id) : engine.readSync(doc.id)!;
      if (sharedRef.current && activeDocIdRef.current !== doc.id) return;
      setDoc(next);
      if (sharedRef.current) { await refreshShared(doc.id); return; }
      setSaveState('saving');
      try { await repo.saveDocument(next); setSaveState('saved'); void refreshMeta(); }
      catch (e) { setSaveState('error'); notify(`Save failed: ${(e as Error).message}`, 'error'); }
    } else if (result.status === 'rejected') notify(result.message, 'error');
    else notify('Redo requires user approval', 'info');
  }, [doc, engine, repo, refreshMeta, refreshShared, notify, connection]);

  const acceptPreview = useCallback(async (selectedKeys?: string[]) => {
    if (!preview) return;
    if (sharedRef.current && connection !== 'connected') return;
    const result = sharedRef.current ? await sharedRef.current.accept(preview.tx.documentId, preview.previewId, selectedKeys) : await engine.acceptPreview(preview.previewId, selectedKeys);
    if (result.status === 'committed') {
      const next = sharedRef.current ? await sharedRef.current.read(preview.tx.documentId) : engine.readSync(preview.tx.documentId)!;
      if (sharedRef.current && activeDocIdRef.current !== preview.tx.documentId) return;
      setDoc(next);
      setPreview(null);
      if (sharedRef.current) { await refreshShared(preview.tx.documentId); notify('Ghost Edit accepted and saved'); return; }
      setSaveState('saving');
      try { await repo.saveDocument(next); setSaveState('saved'); void refreshMeta(); }
      catch (e) { setSaveState('error'); notify(`Save failed: ${(e as Error).message}`, 'error'); }
      notify('Ghost Edit accepted and saved');
    } else if (result.status === 'rejected') notify(`Accept failed: ${result.message}`, 'error');
    else if (result.status === 'conflict') notify('Proposal is out of date with the current revision. Reject it and request a fresh preview.', 'error');
    else notify('Accept produced another proposal awaiting review', 'info');
  }, [preview, engine, repo, refreshMeta, refreshShared, notify, connection]);

  const syncPreview = useCallback(() => {
    if (!doc) return;
    if (sharedRef.current) { void sharedRef.current.previews(doc.id).then(r => setPreview(r.previews.at(-1) ?? null)); return; }
    const list = engine.listPreviews(doc.id);
    setPreview(list[list.length - 1] ?? null);
  }, [doc, engine]);

  const rejectPreview = useCallback(() => {
    if (!preview) return;
    if (sharedRef.current) void sharedRef.current.reject(preview.tx.documentId, preview.previewId);
    else engine.rejectPreview(preview.previewId);
    setPreview(null);
    notify('Ghost Edit rejected');
  }, [preview, engine, notify]);

  const loadDocument = useCallback(async (id: string) => {
    const seq = ++openSeqRef.current;
    activeDocIdRef.current = id;
    const isCurrent = () => openSeqRef.current === seq;
    try {
      if (sharedRef.current) {
        await refreshShared(id, isCurrent);
        if (!isCurrent()) return;
        setSelection([]); setSelectedAnnotation(null); setTransientOverrides(null);
        setCamera({ tx: 60, ty: 60, scale: 1 });
        return;
      }
      const loaded = await repo.read(id);
      if (!isCurrent()) return;
      await engine.putInitial(loaded);
      if (!isCurrent()) return;
      setDoc(loaded);
      setTheme(loaded.theme.preset);
      setSelection([]);
      setSelectedAnnotation(null);
      setPreview(null);
      setTransientOverrides(null);
      setCamera({ tx: 60, ty: 60, scale: 1 });
    } catch (e) { notify(`Load failed: ${(e as Error).message}`, 'error'); }
  }, [repo, engine, notify, refreshShared]);

  const createFromTemplate = useCallback(async (templateId: TemplateId | 'blank', title?: string) => {
    const seq = ++openSeqRef.current;
    const created = templateId === 'blank' ? createEmptyDocument(title || 'Untitled canvas') : buildTemplate(templateId);
    if (title) created.title = title;
    activeDocIdRef.current = created.id;
    if (sharedRef.current) {
      if (connection !== 'connected') return false;
      try {
        await sharedRef.current.create(created);
        await refreshShared(created.id);
        setTheme(created.theme.preset); setSelection([]); setSelectedAnnotation(null); setPreview(null);
        setCamera({ tx: 60, ty: 60, scale: 1 });
        notify(`Created "${created.title}"`);
        return true;
      } catch (e) { notify(`Create failed: ${(e as Error).message}`, 'error'); return false; }
    }
    await engine.putInitial(created);
    if (openSeqRef.current !== seq) return false;
    setDoc(created);
    setTheme(created.theme.preset);
    setSelection([]);
    setSelectedAnnotation(null);
    setPreview(null);
    setCamera({ tx: 60, ty: 60, scale: 1 });
    try {
      await repo.saveDocument(created);
      await refreshMeta();
      notify(`Created "${created.title}"`);
    } catch (e) { notify(`Created in memory; save failed: ${(e as Error).message}`, 'error'); }
    return true;
  }, [engine, repo, refreshMeta, refreshShared, notify, connection]);

  const importText = useCallback(async (text: string, format: 'yaml' | 'json' | 'markdown' = 'yaml') => {
    try {
      void format;
      const result = parseClipboardDocument(text);
      const imported = remapDocumentIds(result.document);
      const seq = ++openSeqRef.current;
      activeDocIdRef.current = imported.id;
      if (sharedRef.current) {
        if (connection !== 'connected') return false;
        await sharedRef.current.create(imported);
        await refreshShared(imported.id, () => openSeqRef.current === seq);
        if (openSeqRef.current !== seq) return false;
        setSelection([]); setSelectedAnnotation(null); setPreview(null);
        notify(`Imported "${imported.title}"`);
        return true;
      }
      await engine.putInitial(imported);
      if (openSeqRef.current !== seq) return false;
      setDoc(imported);
      setSelection([]);
      setSelectedAnnotation(null);
      setPreview(null);
      await repo.saveDocument(imported);
      await refreshMeta();
      notify(`Imported "${imported.title}" (revision ${imported.revision})`);
      return true;
    } catch (e) { notify(`Import rejected: ${(e as Error).message}`, 'error'); return false; }
  }, [engine, repo, refreshMeta, refreshShared, notify, connection]);

  const exportText = useCallback((format: 'yaml' | 'json' | 'markdown') => {
    if (!doc) return '';
    return format === 'yaml' ? serializeYaml(doc) : format === 'markdown' ? exportMarkdown(doc) : canonicalJson(doc);
  }, [doc]);

  const copySelection = useCallback(async (scope: 'document' | 'selection' | 'context' = 'selection') => {
    if (!doc) return;
    const payload = buildClipboardPayload(doc, scope, selection);
    try { await writeClipboard(payload); notify(`Copied ${scope} (application/vnd.rivulet.canvas+json)`); }
    catch (e) { notify(`Clipboard unavailable: ${(e as Error).message}`, 'error'); }
  }, [doc, selection, notify]);

  const pasteText = useCallback(async (text: string) => {
    try {
      const { document: parsed } = parseClipboardDocument(text);
      const pasted = remapDocumentIds(parsed);
      const seq = ++openSeqRef.current;
      const client = sharedRef.current;
      if (client) {
        if (connection !== 'connected') return;
        await client.create(pasted);
        if (openSeqRef.current !== seq || sharedRef.current !== client) { await refreshMeta(); return; }
        activeDocIdRef.current = pasted.id;
        await refreshShared(pasted.id, () => openSeqRef.current === seq && sharedRef.current === client);
        if (openSeqRef.current !== seq) return;
        setSelection([]);
        notify(`Imported clipboard canvas "${pasted.title}"`);
        return;
      }
      await engine.putInitial(pasted);
      await repo.saveDocument(pasted);
      if (openSeqRef.current !== seq) { await refreshMeta(); return; }
      activeDocIdRef.current = pasted.id;
      setDoc(pasted);
      setSelection([]);
      await refreshMeta();
      if (openSeqRef.current !== seq) return;
      notify(`Imported clipboard canvas "${pasted.title}"`);
    } catch (e) { notify(`Paste rejected: ${(e as Error).message}`, 'error'); }
  }, [engine, repo, refreshMeta, refreshShared, notify, connection]);

  const fitAll = useCallback(() => {
    if (!doc) return;
    const el = document.querySelector<HTMLElement>('[data-rcp-viewport]');
    if (!el) return;
    setCamera(fitBounds(documentBounds(doc), { width: el.clientWidth, height: el.clientHeight }, 72));
  }, [doc]);

  const history = sharedRef.current ? sharedHistory : doc ? engine.getHistoryState(doc.id) : { undoDepth: 0, redoDepth: 0 };
  const events = doc ? engine.getEvents(doc.id, 0, 50).events : [];

  // Coalesce input changes and discard work belonging to an older document or input.
  const [transientScene, setTransientScene] = useState<{ base: RcpDocument; document: RcpDocument } | null>(null);
  const previewGeneration = useRef(0);
  useEffect(() => {
    const generation = ++previewGeneration.current;
    if (!doc || (!transientOverrides && !simFrame)) { setTransientScene(null); return; }
    const timer = window.setTimeout(() => {
      try {
        const overrides = { ...(transientOverrides ?? {}), ...(simFrame ? { __rcpFrame: simFrame } : {}) };
        const evaluated = evaluateTransient(doc, overrides);
        const next = recomputeCompositions(evaluated.document);
        if (generation === previewGeneration.current) setTransientScene({ base: doc, document: next });
      } catch (e) {
        if (generation === previewGeneration.current) notify(`Composition preview: ${(e as Error).message}`, 'error');
      }
    }, 16);
    return () => { window.clearTimeout(timer); previewGeneration.current++; };
  }, [doc, transientOverrides, simFrame, notify]);
  const runtimeDoc = transientScene?.base === doc ? transientScene.document : doc;

  const setControlTransient = useCallback((varId: string, value: Json) => {
    setTransientOverrides({ [varId]: value });
  }, []);

  const commitControl = useCallback(async (varId: string, value: Json) => {
    setTransientOverrides(null);
    if (!doc || !doc.variables[varId]) return;
    if (doc.variables[varId].value === value) return;
    await commit([{ op: 'replace', path: `/variables/${varId}/value`, value }]);
  }, [doc, commit]);

  const simulationAction = useCallback((action: 'play' | 'pause' | 'step' | 'reset') => {
    if (!clockRef.current) clockRef.current = new FixedStepClock({ dt: 1 / 60 });
    const clock = clockRef.current;
    if (action === 'play') {
      clock.play();
      setSimPlaying(true);
      window.setInterval(() => setSimFrame(f => f + 1), 50);
    } else if (action === 'pause') { clock.pause(); setSimPlaying(false); }
    else if (action === 'step') { clock.step(); setSimFrame(f => f + 1); }
    else { clock.reset(); setSimPlaying(false); setSimFrame(0); }
  }, []);

  const applyShortcut = useCallback((e: KeyboardEvent) => {
    if (!doc) return;
    const res = interpretShortcut(e, selection, doc, camera);
    if (res.preventDefault) e.preventDefault();
    switch (res.action) {
      case 'undo': void undo(); break;
      case 'redo': void redo(); break;
      case 'delete': void commit(selection.filter(id => !doc.nodes[id]?.locked).map(id => ({ op: 'remove', path: `/nodes/${id}` }))); setSelection([]); break;
      case 'escape': setSelection([]); setPreview(null); break;
      case 'nudge': if (res.ops?.length) void commit(res.ops); break;
      case 'fitSelection': fitAll(); break;
      case 'fitAll': fitAll(); break;
      default: break;
    }
  }, [doc, selection, camera, undo, redo, commit, fitAll]);

  const themeTokens = THEMES[theme];

  return {
    engine, repo, controller, ready, doc, runtimeDoc, meta, camera, setCamera, selection, setSelection: selectNodes,
    connection, connectShared, reconnectShared, sharedClient: sharedRef.current, refreshMeta,
    draftOps, discardDraft, applyDraft,
    selectedAnnotation, setSelectedAnnotation, tool, setTool, theme, setTheme, themeTokens, preview, toast, notify, saveState,
    history, events, commit, undo, redo, acceptPreview, rejectPreview, syncPreview, loadDocument,
    createFromTemplate, importText, exportText, copySelection, pasteText, fitAll,
    setControlTransient, commitControl, simulationAction, simPlaying, applyShortcut,
  };
}

export type Workspace = ReturnType<typeof useWorkspace>;

/** Helper for pointer-to-world conversion from a viewport element. */
export function pointerWorld(e: { clientX: number; clientY: number }, el: HTMLElement, camera: Camera): Point {
  const rect = el.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  return { x: (sx - camera.tx) / camera.scale, y: (sy - camera.ty) / camera.scale };
}
