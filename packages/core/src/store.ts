import type { DocumentEvent, Json, RcpDocument, Transaction } from '@rcp/protocol';

export interface DocumentStore {
  read(id: string): Promise<RcpDocument>;
  commit(tx: Transaction): Promise<{ revision: number }>;
  subscribe(id: string, listener: (event: Json) => void): () => void;
}

export interface StoredRevision {
  document: RcpDocument;
  transaction: Transaction | null;
  timestamp: string;
}

export class DocumentNotFoundError extends Error {
  constructor(id: string) {
    super(`Document "${id}" does not exist`);
    this.name = 'DocumentNotFoundError';
  }
}

/**
 * Atomic in-memory DocumentStore. Validation and revision comparison happen
 * before swapping the immutable snapshot, so failed commits never leak state.
 */
export class MemoryDocumentStore implements DocumentStore {
  protected docs = new Map<string, RcpDocument>();
  protected history = new Map<string, StoredRevision[]>();
  protected listeners = new Map<string, Set<(event: Json) => void>>();
  protected events: DocumentEvent[] = [];
  protected eventSeq = 0;

  constructor(private readonly validate: (doc: RcpDocument) => void = () => undefined) {}

  async putInitial(doc: RcpDocument): Promise<void> {
    const cloned = structuredClone(doc);
    this.validate(cloned);
    if (this.docs.has(cloned.id)) throw new Error(`Document already exists: ${cloned.id}`);
    this.docs.set(cloned.id, cloned);
    this.history.set(cloned.id, [{ document: cloned, transaction: null, timestamp: new Date().toISOString() }]);
  }

  protected applyValidated(current: RcpDocument | undefined, tx: Transaction, candidate: RcpDocument): { revision: number } {
    this.validate(candidate);
    this.docs.set(candidate.id, candidate);
    const revs = this.history.get(candidate.id) ?? [];
    revs.push({ document: candidate, transaction: structuredClone(tx), timestamp: candidate.metadata.updatedAt });
    if (revs.length > 200) revs.splice(0, revs.length - 200);
    this.history.set(candidate.id, revs);
    this.publish({
      eventId: `evt-${++this.eventSeq}`,
      documentId: candidate.id,
      revision: candidate.revision,
      actor: tx.actorId,
      kind: `canvas.${tx.origin}_commit`,
      timestamp: candidate.metadata.updatedAt,
      payload: { origin: tx.origin, operationCount: tx.operations.length, reason: candidate.metadata.description ?? null },
    });
    void current;
    return { revision: candidate.revision };
  }

  async read(id: string): Promise<RcpDocument> {
    const doc = this.docs.get(id);
    if (!doc) throw new DocumentNotFoundError(id);
    return structuredClone(doc);
  }

  async commit(tx: Transaction): Promise<{ revision: number }> {
    const current = this.docs.get(tx.documentId);
    if (!current) throw new DocumentNotFoundError(tx.documentId);
    if (current.revision !== tx.baseRevision) {
      const err = new Error(`Revision conflict: expected ${tx.baseRevision}, current ${current.revision}`) as Error & { code: string };
      err.code = 'REVISION_CONFLICT';
      throw err;
    }
    // Default RFC6902 apply without policy (used when store is used standalone).
    const { applyPatchOperations } = await import('./patch');
    const applied = applyPatchOperations(current, tx.operations);
    const now = new Date().toISOString();
    const next: RcpDocument = { ...applied.document, revision: current.revision + 1, metadata: { ...applied.document.metadata, updatedAt: now } };
    return this.applyValidated(current, tx, next);
  }

  subscribe(id: string, listener: (event: Json) => void): () => void {
    const set = this.listeners.get(id) ?? new Set();
    set.add(listener);
    this.listeners.set(id, set);
    return () => set.delete(listener);
  }

  protected publish(event: DocumentEvent): void {
    this.events.push(event);
    if (this.events.length > 5000) this.events.splice(0, this.events.length - 5000);
    for (const fn of this.listeners.get(event.documentId) ?? []) fn(structuredClone(event) as unknown as Json);
  }

  list(): RcpDocument[] {
    return [...this.docs.values()].map(d => structuredClone(d));
  }

  getEvents(id: string, afterSeq = 0, limit = 100): { events: DocumentEvent[]; nextCursor: number } {
    const matching = this.events.filter(e => e.documentId === id && Number(e.eventId.slice(4)) > afterSeq);
    const sliced = matching.slice(0, Math.min(Math.max(limit, 1), 500));
    const nextCursor = sliced.length ? Number(sliced[sliced.length - 1].eventId.slice(4)) : afterSeq;
    return { events: sliced.map(e => structuredClone(e)), nextCursor };
  }

  getRevisions(id: string): StoredRevision[] {
    return (this.history.get(id) ?? []).map(r => structuredClone(r));
  }
}
