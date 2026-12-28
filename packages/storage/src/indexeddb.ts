import { applyPatchOperations } from '@rcp/core';
import type { DocumentEvent, Json, RcpDocument, Transaction } from '@rcp/protocol';

export interface StoredDocumentMeta {
  id: string;
  title: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  description?: string;
}

export interface StoredRevision {
  documentId: string;
  revision: number;
  transaction: Transaction | null;
  timestamp: string;
}

export interface BackupPayload {
  format: 'rivulet-canvas-backup';
  version: '0.1.0';
  exportedAt: string;
  documents: RcpDocument[];
  revisions: StoredRevision[];
  assets: { id: string; mime: string; sha256: string; size: number; ref: string; data: string }[];
  sessionRefs: { sessionId: string; documentId: string; revision: number }[];
}

export interface StorageOptions {
  dbName?: string;
  validate?: (doc: RcpDocument) => void;
  recompute?: (doc: RcpDocument) => RcpDocument;
  maxRevisions?: number;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class IndexedDbDocumentRepository {
  private db: IDBDatabase | null = null;
  private listeners = new Map<string, Set<(event: Json) => void>>();
  private readonly dbName: string;
  private readonly maxRevisions: number;

  constructor(private readonly options: StorageOptions = {}) {
    this.dbName = options.dbName ?? 'rivulet-canvas';
    this.maxRevisions = options.maxRevisions ?? 100;
  }

  async open(): Promise<void> {
    if (this.db) return;
    if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is unavailable in this environment');
    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('documents')) {
          const store = db.createObjectStore('documents', { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('revisions')) {
          const store = db.createObjectStore('revisions', { keyPath: ['documentId', 'revision'] });
          store.createIndex('documentId', 'documentId');
        }
        if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('sessionRefs')) db.createObjectStore('sessionRefs', { keyPath: 'sessionId' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    });
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  private async getDb(): Promise<IDBDatabase> {
    await this.open();
    return this.db!;
  }

  private publish(event: DocumentEvent) {
    for (const fn of this.listeners.get(event.documentId) ?? []) fn(structuredClone(event) as unknown as Json);
  }

  subscribe(id: string, listener: (event: Json) => void): () => void {
    const set = this.listeners.get(id) ?? new Set();
    set.add(listener);
    this.listeners.set(id, set);
    return () => set.delete(listener);
  }

  async read(id: string): Promise<RcpDocument> {
    const db = await this.getDb();
    const tx = db.transaction('documents', 'readonly');
    const doc = await request<RcpDocument | undefined>(tx.objectStore('documents').get(id));
    if (!doc) throw new Error(`Document "${id}" not found`);
    return structuredClone(doc);
  }

  /** Persists a full document (new doc, import, or source edit). Always validated before write. */
  async saveDocument(doc: RcpDocument, meta?: { archived?: boolean }): Promise<void> {
    const db = await this.getDb();
    const candidate = this.options.recompute ? this.options.recompute(structuredClone(doc)) : structuredClone(doc);
    this.options.validate?.(candidate);
    const tx = db.transaction(['documents', 'revisions'], 'readwrite');
    tx.objectStore('documents').put(structuredClone(candidate));
    tx.objectStore('revisions').put({
      documentId: candidate.id,
      revision: candidate.revision,
      transaction: null,
      timestamp: candidate.metadata.updatedAt,
    } satisfies StoredRevision);
    await transactionDone(tx);
    void meta;
  }

  /** RFC6902 commit in one atomic IndexedDB readwrite transaction (documents + revisions). */
  async commit(txInput: Transaction): Promise<{ revision: number }> {
    const db = await this.getDb();
    const tx = db.transaction(['documents', 'revisions'], 'readwrite');
    const docs = tx.objectStore('documents');
    const revs = tx.objectStore('revisions');
    try {
      const current = await request<RcpDocument | undefined>(docs.get(txInput.documentId));
      if (!current) throw Object.assign(new Error(`Document "${txInput.documentId}" not found`), { code: 'DOCUMENT_NOT_FOUND' });
      if (current.revision !== txInput.baseRevision) throw Object.assign(
        new Error(`Revision conflict: expected ${txInput.baseRevision}, actual ${current.revision}`),
        { code: 'REVISION_CONFLICT', actual: current.revision },
      );
      const applied = applyPatchOperations(current, txInput.operations);
      const recomputed = this.options.recompute ? this.options.recompute(applied.document) : applied.document;
      const next: RcpDocument = {
        ...recomputed,
        id: current.id,
        schemaVersion: '0.1.0',
        revision: current.revision + 1,
        metadata: { ...recomputed.metadata, createdAt: current.metadata.createdAt, updatedAt: new Date().toISOString() },
      };
      this.options.validate?.(next);
      docs.put(structuredClone(next));
      const revEntry: StoredRevision = { documentId: next.id, revision: next.revision, transaction: structuredClone(txInput), timestamp: next.metadata.updatedAt };
      revs.put(revEntry);
      await transactionDone(tx);
      this.publish({
        eventId: `idb-${next.revision}-${next.id}`,
        documentId: next.id,
        revision: next.revision,
        actor: txInput.actorId,
        kind: 'canvas.commit',
        timestamp: next.metadata.updatedAt,
        payload: { operationCount: txInput.operations.length, origin: txInput.origin },
      });
      return { revision: next.revision };
    } catch (e) {
      try { tx.abort(); } catch { /* already finished */ }
      throw e;
    }
  }

  async listMeta(): Promise<StoredDocumentMeta[]> {
    const db = await this.getDb();
    const docs = await request<RcpDocument[]>(db.transaction('documents', 'readonly').objectStore('documents').getAll());
    return docs.map(d => ({ id: d.id, title: d.title, revision: d.revision, createdAt: d.metadata.createdAt, updatedAt: d.metadata.updatedAt, archived: false, description: d.metadata.description }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async search(query: string, includeArchived = false): Promise<StoredDocumentMeta[]> {
    const all = await this.listMeta();
    const q = query.trim().toLowerCase();
    return all.filter(m => (includeArchived || !m.archived) && (!q || m.title.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || (m.description ?? '').toLowerCase().includes(q)));
  }

  async rename(id: string, title: string): Promise<RcpDocument> {
    const doc = await this.read(id);
    const next: RcpDocument = { ...doc, title: title.trim() || doc.title, revision: doc.revision + 1, metadata: { ...doc.metadata, updatedAt: new Date().toISOString() } };
    await this.saveDocument(next);
    return next;
  }

  async duplicate(id: string, newId?: string): Promise<RcpDocument> {
    const doc = await this.read(id);
    const targetId = newId ?? `${doc.id}-copy-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const next: RcpDocument = { ...structuredClone(doc), id: targetId, title: `${doc.title} (copy)`, revision: 0, metadata: { ...doc.metadata, createdAt: now, updatedAt: now } };
    await this.saveDocument(next);
    return next;
  }

  async setArchived(id: string, archived: boolean): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction('sessionRefs', 'readwrite');
    // Archive state is stored in sessionRefs metadata under a reserved key so canonical RCP stays untouched.
    const existing = await request<{ sessionId: string; documentId: string; revision: number; archived?: boolean } | undefined>(tx.objectStore('sessionRefs').get(`archive:${id}`));
    tx.objectStore('sessionRefs').put({ sessionId: `archive:${id}`, documentId: id, revision: existing?.revision ?? 0, archived });
    await transactionDone(tx);
  }

  async listArchivedIds(): Promise<Set<string>> {
    const db = await this.getDb();
    const all = await request<{ sessionId: string; documentId: string; archived?: boolean }[]>(db.transaction('sessionRefs', 'readonly').objectStore('sessionRefs').getAll());
    return new Set(all.filter(r => r.sessionId.startsWith('archive:') && r.archived).map(r => r.documentId));
  }

  async deleteDocument(id: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(['documents', 'revisions', 'sessionRefs'], 'readwrite');
    tx.objectStore('documents').delete(id);
    const revIndex = tx.objectStore('revisions').index('documentId');
    const keys = await request<IDBValidKey[]>(revIndex.getAllKeys(id));
    for (const k of keys) tx.objectStore('revisions').delete(k);
    tx.objectStore('sessionRefs').delete(`archive:${id}`);
    await transactionDone(tx);
  }

  async getRevisions(id: string): Promise<StoredRevision[]> {
    const db = await this.getDb();
    const revs = await request<StoredRevision[]>(db.transaction('revisions', 'readonly').objectStore('revisions').index('documentId').getAll(id));
    return revs.sort((a, b) => a.revision - b.revision).filter((_, i, arr) => i >= arr.length - this.maxRevisions);
  }

  async putAsset(asset: { id: string; mime: string; sha256: string; size: number; ref: string }, dataBase64: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction('assets', 'readwrite');
    tx.objectStore('assets').put({ ...asset, data: dataBase64 });
    await transactionDone(tx);
  }

  async getAsset(id: string): Promise<({ id: string; mime: string; sha256: string; size: number; ref: string; data: string }) | undefined> {
    const db = await this.getDb();
    return request(db.transaction('assets', 'readonly').objectStore('assets').get(id));
  }

  async putSessionRef(sessionId: string, documentId: string, revision: number): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction('sessionRefs', 'readwrite');
    tx.objectStore('sessionRefs').put({ sessionId, documentId, revision });
    await transactionDone(tx);
  }

  async getSessionRefs(): Promise<{ sessionId: string; documentId: string; revision: number }[]> {
    const db = await this.getDb();
    const all = await request<{ sessionId: string; documentId: string; revision: number }[]>(db.transaction('sessionRefs', 'readonly').objectStore('sessionRefs').getAll());
    return all.filter(r => !r.sessionId.startsWith('archive:'));
  }

  async backup(): Promise<BackupPayload> {
    const db = await this.getDb();
    const [documents, revisions, assets, sessionRefs] = await Promise.all([
      request<RcpDocument[]>(db.transaction('documents', 'readonly').objectStore('documents').getAll()),
      request<StoredRevision[]>(db.transaction('revisions', 'readonly').objectStore('revisions').getAll()),
      request<{ id: string; mime: string; sha256: string; size: number; ref: string; data: string }[]>(db.transaction('assets', 'readonly').objectStore('assets').getAll()),
      this.getSessionRefs(),
    ]);
    return { format: 'rivulet-canvas-backup', version: '0.1.0', exportedAt: new Date().toISOString(), documents, revisions, assets, sessionRefs };
  }

  async restore(payload: BackupPayload): Promise<{ restored: number }> {
    if (payload?.format !== 'rivulet-canvas-backup' || payload.version !== '0.1.0') throw new Error('Unsupported backup format');
    for (const doc of payload.documents) await this.saveDocument(doc);
    const db = await this.getDb();
    const tx = db.transaction(['assets', 'sessionRefs'], 'readwrite');
    for (const a of payload.assets ?? []) tx.objectStore('assets').put(a);
    for (const r of payload.sessionRefs ?? []) tx.objectStore('sessionRefs').put(r);
    await transactionDone(tx);
    return { restored: payload.documents.length };
  }
}
