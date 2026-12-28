import { ID_PATTERN, isPatchOperation, type Annotation, type Json, type PatchOperation, type RcpDocument, type Transaction, type ValidationIssue } from '@rcp/protocol';
import { applyPatchOperations, parseOperations, PatchApplyError } from './patch';

export interface RevisionChangeSummary {
  fromRevision: number;
  toRevision: number;
  changedObjects: string[];
  actors: string[];
}

export interface PendingPreview {
  previewId: string;
  tx: Transaction;
  baseRevision: number;
  operations: PatchOperation[];
  inverseOperations: PatchOperation[];
  affectedObjects: string[];
  ghost: GhostChange[];
  reason: string;
  createdAt: string;
}

export interface GhostChange {
  objectKey: string;
  kind: 'added' | 'modified' | 'deleted';
  before?: Json;
  after?: Json;
  paths: string[];
  opIndices: number[];
}

export type EngineCommitResult =
  | { status: 'committed'; revision: number; transactionId: string; inverseOperations: PatchOperation[] }
  | { status: 'pending'; previewId: string; baseRevision: number; preview: PendingPreview }
  | { status: 'conflict'; expectedRevision: number; actualRevision: number; summary: RevisionChangeSummary }
  | { status: 'rejected'; code: string; message: string; issues?: ValidationIssue[] };

export interface EngineOptions {
  validate?: (doc: RcpDocument) => ValidationIssue[];
  recompute?: (doc: RcpDocument) => RcpDocument;
  maxHistory?: number;
  clock?: () => string;
  /** Called before a snapshot becomes visible. A failure leaves the engine unchanged. */
  persist?: (doc: RcpDocument, tx?: Transaction, result?: EngineCommitResult, history?: PersistedDocumentHistory) => Promise<void> | void;
}

export interface PersistedDocumentHistory {
  undo: { forwardTxId: string; forwardOperations: PatchOperation[]; inverseOperations: PatchOperation[]; affectedObjects: string[] }[];
  redo: { forwardTxId: string; forwardOperations: PatchOperation[]; inverseOperations: PatchOperation[]; affectedObjects: string[] }[];
  writers: [string, string][];
}

export interface StoredTx {
  tx: Transaction;
  docAfter: RcpDocument;
  changedObjects: string[];
  time: string;
}

export interface HistoryEntry {
  forwardTxId: string;
  forwardOperations: PatchOperation[];
  inverseOperations: PatchOperation[];
  affectedObjects: string[];
}

function clone<T>(v: T): T {
  return structuredClone(v);
}

function getAt(doc: RcpDocument, parts: string[]): unknown {
  let cur: unknown = doc;
  for (const p of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

export function computeGhostChanges(base: RcpDocument, ops: PatchOperation[]): { ghost: GhostChange[]; inverse: PatchOperation[]; affected: string[] } {
  const applied = applyPatchOperations(base, ops as unknown as Json[]);
  const map = new Map<string, GhostChange>();
  for (const objKey of applied.affectedObjects) {
    const parts = objKey.split('/');
    const before = parts.length === 2 ? getAt(base, parts) : getAt(base, [objKey]);
    const after = parts.length === 2 ? getAt(applied.document, parts) : getAt(applied.document, [objKey]);
    const kind: GhostChange['kind'] = before === undefined ? 'added' : after === undefined ? 'deleted' : 'modified';
    const opIndices: number[] = [];
    const paths: string[] = [];
    ops.forEach((op, idx) => {
      const segs = op.path.slice(1).split('/');
      const key = parts.length === 2 ? `${segs[0]}/${segs[1]}` : segs[0];
      if (key === objKey) { opIndices.push(idx); paths.push(op.path); }
    });
    map.set(objKey, { objectKey: objKey, kind, before: before === undefined ? undefined : clone(before) as Json, after: after === undefined ? undefined : clone(after) as Json, paths, opIndices });
  }
  return { ghost: [...map.values()], inverse: applied.inverseOperations, affected: applied.affectedObjects };
}

/** Expands node/source deletions into atomic cleanup operations (edges, annotations, child reparent/deletes, sourceIds). */
export function expandCascadeOperations(doc: RcpDocument, rawOps: PatchOperation[]): PatchOperation[] {
  const out: PatchOperation[] = rawOps.map(o => clone(o));
  const deletedNodes = new Set<string>();
  const deletedSources = new Set<string>();
  for (const op of out) {
    if (op.op !== 'remove') continue;
    const mNode = op.path.match(/^\/nodes\/([^/]+)$/);
    if (mNode) deletedNodes.add(mNode[1]);
    const mSrc = op.path.match(/^\/sources\/([^/]+)$/);
    if (mSrc) deletedSources.add(mSrc[1]);
  }

  // Deleting a node also deletes its descendants (reported in the same preview).
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, n] of Object.entries(doc.nodes)) {
      if (!deletedNodes.has(id) && n.parentId && deletedNodes.has(n.parentId)) {
        deletedNodes.add(id);
        changed = true;
      }
    }
  }
  // Add descendant removals at the end (leaf-most safe as map keys are independent).
  for (const id of deletedNodes) {
    if (!out.some(o => o.op === 'remove' && o.path === `/nodes/${id}`)) out.push({ op: 'remove', path: `/nodes/${id}` });
  }

  const hasPathOp = (prefix: string) => out.some(o => o.path === prefix || o.path.startsWith(`${prefix}/`));
  for (const [eid, e] of Object.entries(doc.edges)) {
    if (deletedNodes.has(e.source.nodeId) || deletedNodes.has(e.target.nodeId)) {
      const p = `/edges/${eid}`;
      if (!hasPathOp(p)) out.push({ op: 'remove', path: p });
    }
  }
  for (const [aid, a] of Object.entries(doc.annotations)) {
    if (a.targetId && deletedNodes.has(a.targetId)) {
      // Keep the stored free anchor unchanged so the pin never loses its preserved position.
      const orphan: Annotation = { ...a, targetId: null, originalTargetId: a.targetId };
      if (!hasPathOp(`/annotations/${aid}`)) out.push({ op: 'replace', path: `/annotations/${aid}`, value: orphan as unknown as Json });
    }
  }
  if (deletedSources.size) {
    for (const [nid, n] of Object.entries(doc.nodes)) {
      if (deletedNodes.has(nid)) continue;
      const nextSources = n.sourceIds.filter(s => !deletedSources.has(s));
      if (nextSources.length !== n.sourceIds.length && !hasPathOp(`/nodes/${nid}/sourceIds`)) {
        out.push({ op: 'replace', path: `/nodes/${nid}/sourceIds`, value: nextSources });
      }
    }
  }
  return out;
}

export class DocumentEngine {
  private docs = new Map<string, RcpDocument>();
  private txLog = new Map<string, StoredTx[]>();
  private events = new Map<string, { seq: number; event: RcpDocument extends never ? never : { eventId: string; documentId: string; revision: number; actor: string; kind: string; timestamp: string; payload: Json } }[]>();
  private seq = 0;
  private previews = new Map<string, PendingPreview>();
  private undoStack = new Map<string, HistoryEntry[]>();
  private redoStack = new Map<string, HistoryEntry[]>();
  private lastWriter = new Map<string, Map<string, string>>();
  private listeners = new Map<string, Set<(doc: RcpDocument) => void>>();
  private permissions: (actorId: string, documentId: string) => boolean;

  constructor(private readonly options: EngineOptions = {}, permissions?: (actorId: string, documentId: string) => boolean) {
    this.permissions = permissions ?? (() => true);
  }

  private now(): string { return this.options.clock ? this.options.clock() : new Date().toISOString(); }

  private assertAccess(actorId: string, id: string) {
    if (!this.permissions(actorId, id)) throw new Error(`PERMISSION_DENIED: actor "${actorId}" cannot access document "${id}"`);
  }

  async putInitial(doc: RcpDocument, opts: { persist?: boolean } = {}): Promise<void> {
    this.assertValid(doc);
    const stored = this.finalizeCandidate(doc, clone(doc), false);
    if (opts.persist !== false) await this.options.persist?.(clone(stored), undefined, undefined, { undo: [], redo: [], writers: [] });
    this.docs.set(stored.id, stored);
    this.txLog.set(stored.id, []);
    this.events.set(stored.id, []);
    this.lastWriter.set(stored.id, new Map());
    this.undoStack.set(stored.id, []);
    this.redoStack.set(stored.id, []);
  }

  exportHistory(documentId: string): PersistedDocumentHistory {
    const cloneEntry = (e: HistoryEntry): HistoryEntry => clone(e);
    return {
      undo: (this.undoStack.get(documentId) ?? []).map(cloneEntry),
      redo: (this.redoStack.get(documentId) ?? []).map(cloneEntry),
      writers: [...(this.lastWriter.get(documentId) ?? new Map<string, string>()).entries()],
    };
  }

  /** Restore persisted user undo/redo stacks on service startup (bounded and shape-checked). */
  restoreHistory(documentId: string, history: Partial<PersistedDocumentHistory> | undefined): void {
    const max = this.options.maxHistory ?? 100;
    const cleanEntry = (e: unknown): HistoryEntry | null => {
      if (!e || typeof e !== 'object') return null;
      const raw = e as Partial<HistoryEntry>;
      if (typeof raw.forwardTxId !== 'string' || !Array.isArray(raw.forwardOperations) || !Array.isArray(raw.inverseOperations) || !Array.isArray(raw.affectedObjects)) return null;
      if (raw.affectedObjects.some(a => typeof a !== 'string')) return null;
      try { return { forwardTxId: raw.forwardTxId, forwardOperations: parseOperations(raw.forwardOperations), inverseOperations: parseOperations(raw.inverseOperations), affectedObjects: [...raw.affectedObjects] }; }
      catch { return null; }
    };
    const cleanList = (list: unknown) => (Array.isArray(list) ? list.map(cleanEntry).filter((e): e is HistoryEntry => Boolean(e)) : []).slice(-max);
    this.undoStack.set(documentId, cleanList(history?.undo));
    this.redoStack.set(documentId, cleanList(history?.redo));
    const writers = new Map<string, string>();
    for (const pair of Array.isArray(history?.writers) ? history!.writers! : []) {
      if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') writers.set(pair[0], pair[1]);
    }
    this.lastWriter.set(documentId, writers);
  }

  async read(id: string, actorId = 'local-user'): Promise<RcpDocument> {
    this.assertAccess(actorId, id);
    const doc = this.docs.get(id);
    if (!doc) throw new Error(`Document "${id}" not found`);
    return clone(doc);
  }

  /** Synchronous local read for UI controllers (still enforces revision/permissions at commit). */
  readSync(id: string): RcpDocument | undefined {
    const d = this.docs.get(id);
    return d ? clone(d) : undefined;
  }

  listDocuments(): RcpDocument[] {
    return [...this.docs.values()].map(d => clone(d));
  }

  subscribe(id: string, fn: (doc: RcpDocument) => void): () => void {
    const s = this.listeners.get(id) ?? new Set();
    s.add(fn);
    this.listeners.set(id, s);
    return () => s.delete(fn);
  }

  private notify(doc: RcpDocument) {
    for (const fn of this.listeners.get(doc.id) ?? []) fn(clone(doc));
  }

  private assertValid(doc: RcpDocument): void {
    const issues = this.options.validate ? this.options.validate(doc) : [];
    if (issues.length) throw new PatchApplyError(issues.map(i => `${i.path}: ${i.message}`).join('; '), 'SEMANTIC_VALIDATION');
  }

  private finalizeCandidate(base: RcpDocument, appliedDoc: RcpDocument, increment = true): RcpDocument {
    const recomputed = this.options.recompute ? this.options.recompute(appliedDoc) : appliedDoc;
    const now = this.now();
    const next: RcpDocument = {
      ...recomputed,
      id: base.id,
      schemaVersion: '0.1.0',
      revision: increment ? base.revision + 1 : base.revision,
      metadata: { ...recomputed.metadata, createdAt: base.metadata.createdAt, updatedAt: now },
    };
    this.assertValid(next);
    return next;
  }

  private recordCommit(tx: Transaction, next: RcpDocument, affected: string[], history?: PersistedDocumentHistory) {
    this.docs.set(next.id, next);
    const log = this.txLog.get(next.id) ?? [];
    log.push({ tx: clone(tx), docAfter: clone(next), changedObjects: affected, time: next.metadata.updatedAt });
    if (log.length > 200) log.shift();
    this.txLog.set(next.id, log);
    const seq = ++this.seq;
    const list = this.events.get(next.id) ?? [];
    list.push({
      seq,
      event: {
        eventId: `evt-${seq}`,
        documentId: next.id,
        revision: next.revision,
        actor: tx.actorId,
        kind: `canvas.${tx.origin}`,
        timestamp: next.metadata.updatedAt,
        payload: { transactionId: tx.id, affectedObjects: affected, operationCount: tx.operations.length },
      },
    });
    if (list.length > 2000) list.shift();
    this.events.set(next.id, list);

    if (history) {
      this.undoStack.set(next.id, history.undo.map(e => clone(e)));
      this.redoStack.set(next.id, history.redo.map(e => clone(e)));
      this.lastWriter.set(next.id, new Map(history.writers));
    }
    this.notify(next);
  }

  private summarySince(id: string, fromRevision: number): RevisionChangeSummary {
    const current = this.docs.get(id)!;
    const log = (this.txLog.get(id) ?? []).filter(e => e.docAfter.revision > fromRevision);
    const changed = new Set<string>();
    for (const e of log) for (const a of e.changedObjects) changed.add(a);
    return {
      fromRevision,
      toRevision: current.revision,
      changedObjects: [...changed].sort(),
      actors: [...new Set(log.map(e => e.tx.actorId))],
    };
  }

  private requiresPreview(doc: RcpDocument, tx: Transaction, ops: PatchOperation[], affected: string[]): string | null {
    if (tx.origin !== 'agent') return null;
    for (const op of ops) {
      if (op.op === 'remove' && /^\/(nodes|edges|variables|computations|sources)\//.test(op.path)) return `Agent deletion requires user preview: ${op.path}`;
      if (op.path.startsWith('/computations') || op.path.startsWith('/sources')) return `Agent change to computation/source requires preview: ${op.path}`;
      if (op.path.endsWith('/sourceIds')) return 'Agent change to data sources requires preview';
      if (op.path.startsWith('/variables/') && !op.path.endsWith('/min') && !op.path.endsWith('/max')) return `Agent variable mutation requires preview: ${op.path}`;
    }
    const existingAffected = affected.filter(k => /^(nodes|edges)\//.test(k));
    if (existingAffected.length > 10) return `Batch modification touches ${existingAffected.length} objects (> 10 threshold)`;
    void doc;
    return null;
  }

  async commitTransaction(rawTx: Omit<Transaction, 'id'> & { id?: string }, opts: { approved?: boolean; allowLocked?: boolean; recordHistory?: boolean; skipCascade?: boolean; planHistory?: (base: { undo: HistoryEntry[]; redo: HistoryEntry[]; writers: Map<string, string>; txId: string; inverse: PatchOperation[]; affected: string[] }) => { undo: HistoryEntry[]; redo: HistoryEntry[]; writers: Map<string, string> } } = {}): Promise<EngineCommitResult> {
    const tx: Transaction = { ...clone(rawTx), id: rawTx.id ?? `tx-${Math.random().toString(36).slice(2, 10)}` };
    const doc = this.docs.get(tx.documentId);
    if (!doc) return { status: 'rejected', code: 'DOCUMENT_NOT_FOUND', message: `Document ${tx.documentId} does not exist` };
    try { this.assertAccess(tx.actorId, doc.id); } catch (e) { return { status: 'rejected', code: 'PERMISSION_DENIED', message: (e as Error).message }; }

    if (doc.revision !== tx.baseRevision) {
      return { status: 'conflict', expectedRevision: tx.baseRevision, actualRevision: doc.revision, summary: this.summarySince(doc.id, tx.baseRevision) };
    }

    try {
      let ops = parseOperations(tx.operations);
      if (!opts.skipCascade) ops = expandCascadeOperations(doc, ops);
      const normalizedTx: Transaction = { ...tx, operations: ops as unknown as Json[] };
      const applied = applyPatchOperations(doc, normalizedTx.operations);

      // Lock protection: locked nodes reject any non-unlock mutation; agent can never unlock implicitly.
      for (const [nid, baseNode] of Object.entries(doc.nodes)) {
        if (!baseNode.locked) continue;
        const after = applied.document.nodes[nid];
        if (!after) {
          if (!opts.allowLocked || tx.origin !== 'user') return { status: 'rejected', code: 'LOCKED_OBJECT', message: `Node "${nid}" is locked` };
          continue;
        }
        const otherFieldsEqual = Object.keys(after).every(k => k === 'locked' ? true : JSON.stringify((after as unknown as Record<string, unknown>)[k]) === JSON.stringify((baseNode as unknown as Record<string, unknown>)[k]));
        const unchanged = baseNode.locked === true && after.locked === true && otherFieldsEqual;
        const unlockOnly = after.locked === false && otherFieldsEqual;
        if (!unchanged && (!unlockOnly || tx.origin === 'agent')) {
          if (!(opts.allowLocked && tx.origin === 'user')) return { status: 'rejected', code: 'LOCKED_OBJECT', message: `Node "${nid}" is locked; unlock it explicitly first` };
        }
      }

      const previewReason = opts.approved ? null : this.requiresPreview(doc, normalizedTx, ops, applied.affectedObjects);
      if (previewReason) {
        const g = computeGhostChanges(doc, ops);
        const preview: PendingPreview = {
          previewId: `ghost-${Math.random().toString(36).slice(2, 10)}`,
          tx: normalizedTx,
          baseRevision: doc.revision,
          operations: ops,
          inverseOperations: g.inverse,
          affectedObjects: applied.affectedObjects,
          ghost: g.ghost,
          reason: previewReason,
          createdAt: this.now(),
        };
        this.previews.set(preview.previewId, preview);
        return { status: 'pending', previewId: preview.previewId, baseRevision: doc.revision, preview: clone(preview) };
      }

      const next = this.finalizeCandidate(doc, applied.document);
      const committed: EngineCommitResult = { status: 'committed', revision: next.revision, transactionId: tx.id, inverseOperations: applied.inverseOperations };
      const max = this.options.maxHistory ?? 100;
      const recordHistory = (opts.recordHistory !== false) && normalizedTx.origin === 'user';
      const writers = new Map(this.lastWriter.get(next.id) ?? new Map<string, string>());
      for (const a of applied.affectedObjects) writers.set(a, tx.id);
      let undo: HistoryEntry[] = (this.undoStack.get(next.id) ?? []).map(e => clone(e));
      let redo: HistoryEntry[] = (this.redoStack.get(next.id) ?? []).map(e => clone(e));
      if (recordHistory) {
        undo = [...undo, { forwardTxId: tx.id, forwardOperations: parseOperations(normalizedTx.operations), inverseOperations: clone(applied.inverseOperations), affectedObjects: [...applied.affectedObjects] }].slice(-max);
        redo = [];
      }
      if (opts.planHistory) {
        const planned = opts.planHistory({ undo, redo, writers, txId: tx.id, inverse: applied.inverseOperations, affected: applied.affectedObjects });
        undo = planned.undo; redo = planned.redo;
        writers.clear(); for (const [k, v] of planned.writers) writers.set(k, v);
      }
      const historySnapshot: PersistedDocumentHistory = { undo: clone(undo), redo: clone(redo), writers: [...writers.entries()] };
      try {
        await this.options.persist?.(clone(next), clone(tx), committed, historySnapshot);
      } catch {
        return { status: 'rejected', code: 'PERSISTENCE_FAILED', message: 'Snapshot persistence failed; no changes were committed' };
      }
      this.recordCommit(normalizedTx, next, applied.affectedObjects, historySnapshot);
      return committed;
    } catch (e) {
      if (e instanceof PatchApplyError) return { status: 'rejected', code: e.code, message: e.message };
      const domainCode = (e as { code?: unknown }).code;
      return { status: 'rejected', code: typeof domainCode === 'string' && domainCode ? domainCode : 'TRANSACTION_FAILED', message: (e as Error).message };
    }
  }

  listPreviews(documentId?: string): PendingPreview[] {
    return [...this.previews.values()].filter(p => !documentId || p.tx.documentId === documentId).map(clone);
  }

  getPreview(previewId: string): PendingPreview | undefined {
    const p = this.previews.get(previewId);
    return p ? clone(p) : undefined;
  }

  expandSelectionClosure(preview: PendingPreview, selectedKeys: string[]): Set<string> {
    const doc = this.docs.get(preview.tx.documentId)!;
    return computePreviewSelectionClosure(doc, preview, selectedKeys).keys;
  }

  async acceptPreview(previewId: string, selectedObjectKeys?: string[], actorId = 'local-user'): Promise<EngineCommitResult> {
    const preview = this.previews.get(previewId);
    if (!preview) return { status: 'rejected', code: 'PREVIEW_NOT_FOUND', message: `Preview ${previewId} not found` };
    if (!this.permissions(actorId, preview.tx.documentId)) return { status: 'rejected', code: 'PERMISSION_DENIED', message: 'Permission denied' };
    const current = this.docs.get(preview.tx.documentId);
    if (!current) return { status: 'rejected', code: 'DOCUMENT_NOT_FOUND', message: `Document ${preview.tx.documentId} does not exist` };
    if (current.revision !== preview.baseRevision) {
      this.previews.delete(previewId);
      return {
        status: 'conflict',
        expectedRevision: preview.baseRevision,
        actualRevision: current.revision,
        summary: this.summarySince(current.id, preview.baseRevision),
      };
    }
    let ops = preview.operations;
    if (selectedObjectKeys) {
      const keep = this.expandSelectionClosure(preview, selectedObjectKeys);
      ops = ops.filter(op => {
        const segs = op.path.slice(1).split('/');
        const key = segs.length > 1 ? `${segs[0]}/${segs[1]}` : segs[0];
        return keep.has(key);
      });
      if (!ops.length) return { status: 'rejected', code: 'EMPTY_SELECTION', message: 'No operations selected to accept' };
    }
    // Partial accepts are user-approved transactions executed as user origin for local history/undo.
    const res = await this.commitTransaction({ ...preview.tx, baseRevision: current.revision, actorId, origin: 'user', operations: ops as unknown as Json[] }, { approved: true, allowLocked: false });
    // Only consume the preview on commit; invalid partial selections stay reviewable/rejectable without changing revision.
    if (res.status === 'committed' && this.previews.get(previewId)?.baseRevision !== undefined) this.previews.delete(previewId);
    return res;
  }

  rejectPreview(previewId: string): boolean {
    return this.previews.delete(previewId);
  }

  async undo(documentId: string, actorId = 'local-user'): Promise<EngineCommitResult> {
    const stack = this.undoStack.get(documentId) ?? [];
    const entry = stack[stack.length - 1];
    const current = this.docs.get(documentId);
    if (!entry || !current) return { status: 'rejected', code: 'NOTHING_TO_UNDO', message: 'Nothing to undo' };
    const writers = this.lastWriter.get(documentId) ?? new Map<string, string>();
    for (const obj of entry.affectedObjects) {
      const last = writers.get(obj);
      if (last && last !== entry.forwardTxId) {
        return { status: 'conflict', expectedRevision: current.revision, actualRevision: current.revision, summary: this.summarySince(documentId, current.revision - 1) };
      }
    }
    const undoTxId = `undo-${entry.forwardTxId}-${current.revision + 1}`;
    return this.commitTransaction({ id: undoTxId, documentId, baseRevision: current.revision, actorId, origin: 'user', operations: entry.inverseOperations as unknown as Json[] }, {
      approved: true, allowLocked: true, recordHistory: false, skipCascade: true,
      planHistory: ({ undo, writers: postWriters }) => {
        const nextUndo = undo.slice(0, -1);
        const prior = nextUndo[nextUndo.length - 1];
        const mergedWriters = new Map(writers);
        for (const obj of entry.affectedObjects) mergedWriters.set(obj, prior && prior.affectedObjects.includes(obj) ? prior.forwardTxId : '');
        void postWriters;
        return { undo: nextUndo, redo: [...(this.redoStack.get(documentId) ?? []).map(e => clone(e)), clone(entry)], writers: mergedWriters };
      },
    });
  }

  async redo(documentId: string, actorId = 'local-user'): Promise<EngineCommitResult> {
    const rs = this.redoStack.get(documentId) ?? [];
    const entry = rs[rs.length - 1];
    const current = this.docs.get(documentId);
    if (!entry || !current) return { status: 'rejected', code: 'NOTHING_TO_REDO', message: 'Nothing to redo' };
    const redoTxId = `redo-${entry.forwardTxId}-${current.revision + 1}`;
    return this.commitTransaction({ id: redoTxId, documentId, baseRevision: current.revision, actorId, origin: 'user', operations: entry.forwardOperations as unknown as Json[] }, {
      approved: true, allowLocked: true, recordHistory: false, skipCascade: true,
      planHistory: ({ undo, txId }) => {
        const nextUndo = [...undo, { ...clone(entry), forwardTxId: txId }].slice(-(this.options.maxHistory ?? 100));
        const nextRedo = rs.slice(0, -1).map(e => clone(e));
        const nextWriters = new Map(this.lastWriter.get(documentId) ?? new Map<string, string>());
        for (const obj of entry.affectedObjects) nextWriters.set(obj, txId);
        return { undo: nextUndo, redo: nextRedo, writers: nextWriters };
      },
    });
  }

  getHistoryState(documentId: string): { undoDepth: number; redoDepth: number } {
    return { undoDepth: (this.undoStack.get(documentId) ?? []).length, redoDepth: (this.redoStack.get(documentId) ?? []).length };
  }

  getEvents(documentId: string, cursor = 0, limit = 100) {
    const list = (this.events.get(documentId) ?? []).filter(e => e.seq > cursor);
    const sliced = list.slice(0, Math.min(Math.max(limit, 1), 500));
    return { events: sliced.map(e => clone(e.event)), nextCursor: sliced.length ? sliced[sliced.length - 1].seq : cursor };
  }

  getEventCursor(documentId: string): number {
    return (this.events.get(documentId) ?? []).at(-1)?.seq ?? 0;
  }

  getOldestEventCursor(documentId: string): number {
    return (this.events.get(documentId) ?? [])[0]?.seq ?? this.seq + 1;
  }

  static isStableId(id: string): boolean { return ID_PATTERN.test(id); }
  static isPatch(op: unknown): op is PatchOperation { return isPatchOperation(op); }
}

/**
 * Dependency-closure expansion for partial Ghost Edit acceptance.
 * Pure function over the authoritative base snapshot and preview so UI and engine agree.
 */
export function computePreviewSelectionClosure(baseDoc: RcpDocument, preview: PendingPreview, selectedKeys: string[]): { keys: Set<string>; implied: string[] } {
  const ghostByKey = new Map(preview.ghost.map(g => [g.objectKey, g]));
  const keys = new Set(selectedKeys.filter(k => ghostByKey.has(k)));
  const implied = new Set<string>();
  const imply = (k: string) => { if (ghostByKey.has(k) && !keys.has(k)) { keys.add(k); implied.add(k); return true; } return false; };
  const keyOf = (path: string) => {
    const segs = path.slice(1).split('/');
    return segs.length > 1 ? `${segs[0]}/${segs[1]}` : segs[0];
  };
  // Collect ops contributing to an object key (including ops whose ghost key maps to a collection).
  const opsForKey = (k: string) => preview.operations.filter(op => keyOf(op.path) === k);

  let changed = true;
  let guard = 0;
  while (changed && guard++ < 1000) {
    changed = false;
    const deletedNodeIds = new Set<string>();
    for (const k of keys) {
      const g = ghostByKey.get(k)!;
      if (k.startsWith('nodes/') && (g.kind === 'deleted' || opsForKey(k).some(o => o.op === 'remove'))) deletedNodeIds.add(k.slice(6));
    }
    // Descendants and edges/annotations coupled to deleted nodes must move with them.
    for (const [id, node] of Object.entries(baseDoc.nodes)) {
      if (node.parentId && deletedNodeIds.has(node.parentId)) {
        deletedNodeIds.add(id);
        if (imply(`nodes/${id}`)) changed = true;
      }
    }
    for (const g of preview.ghost) {
      if (g.kind === 'deleted' && g.objectKey.startsWith('edges/')) {
        const edge = baseDoc.edges[g.objectKey.slice(6)];
        if (edge && (deletedNodeIds.has(edge.source.nodeId) || deletedNodeIds.has(edge.target.nodeId))) {
          if (imply(g.objectKey)) changed = true;
        }
      }
      if (g.objectKey.startsWith('annotations/')) {
        const annOp = opsForKey(g.objectKey).find(o => (o.op === 'replace' || o.op === 'add') && typeof o.value === 'object' && o.value !== null) as { value?: Annotation } | undefined;
        const targetId = annOp?.value?.targetId !== undefined ? annOp.value.targetId : baseDoc.annotations[g.objectKey.slice(12)]?.targetId;
        if (targetId && deletedNodeIds.has(targetId) && g.kind === 'modified') {
          // Orphaning update for an annotation whose target is deleted in the partial selection.
          if (imply(g.objectKey)) changed = true;
        }
      }
    }
    // Ancestor additions required by kept nodes' parentId, and variable/source additions required by bindings.
    for (const k of [...keys]) {
      if (k.startsWith('nodes/')) {
        const g = ghostByKey.get(k)!;
        const after = (g.after as { parentId?: string | null; bindings?: Record<string, string>; sourceIds?: string[] } | undefined) ?? baseDoc.nodes[k.slice(6)];
        const explicitParent = opsForKey(k).map(o => o.path.match(/^\/nodes\/[^/]+\/parentId$/) ? o : null).filter(Boolean).pop() as { value?: Json } | undefined;
        const parentId = explicitParent ? (explicitParent.value as string | null) : after?.parentId ?? null;
        if (parentId && !deletedNodeIds.has(parentId)) {
          const pg = ghostByKey.get(`nodes/${parentId}`);
          if (pg && pg.kind === 'added' && !baseDoc.nodes[parentId]) { if (imply(`nodes/${parentId}`)) changed = true; }
        }
        for (const ref of Object.values(after?.bindings ?? {})) {
          const v = ref.split('.')[0];
          if (!baseDoc.variables[v]) { if (imply(`variables/${v}`)) changed = true; }
        }
        for (const s of after?.sourceIds ?? []) {
          if (!baseDoc.sources[s]) { if (imply(`sources/${s}`)) changed = true; }
        }
      }
      if (k.startsWith('computations/')) {
        const g = ghostByKey.get(k)!;
        const comp = (g.after as { outputs?: string[]; inputs?: Record<string, Json> } | undefined);
        for (const out of comp?.outputs ?? []) if (!baseDoc.variables[out]) { if (imply(`variables/${out}`)) changed = true; }
        const scan = (val: Json | undefined) => {
          if (typeof val === 'string') for (const tok of val.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? []) {
            if ((baseDoc.variables[tok] || ghostByKey.has(`variables/${tok}`)) && !baseDoc.variables[tok]) { if (imply(`variables/${tok}`)) changed = true; }
          } else if (val && typeof val === 'object') for (const v of Object.values(val)) scan(v);
          else if (Array.isArray(val)) for (const v of val) scan(v);
        };
        if (comp?.inputs) for (const v of Object.values(comp.inputs)) scan(v);
      }
    }
    // Edge additions/modifications require both endpoints to survive the partial selection.
    for (const k of [...keys]) {
      if (!k.startsWith('edges/')) continue;
      const g = ghostByKey.get(k)!;
      const edge = (g.after as { source?: { nodeId: string }; target?: { nodeId: string } } | undefined) ?? baseDoc.edges[k.slice(6)];
      const surviving = (nid: string) => (baseDoc.nodes[nid] && !deletedNodeIds.has(nid)) || (keys.has(`nodes/${nid}`) && !deletedNodeIds.has(nid) && ghostByKey.get(`nodes/${nid}`)?.kind === 'added');
      for (const endpoint of [edge?.source?.nodeId, edge?.target?.nodeId]) {
        if (endpoint && !surviving(endpoint) && ghostByKey.get(`nodes/${endpoint}`)?.kind === 'added' && !deletedNodeIds.has(endpoint)) {
          if (imply(`nodes/${endpoint}`)) changed = true;
        }
      }
    }
  }
  return { keys, implied: [...implied].sort() };
}
