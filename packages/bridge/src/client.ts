import type { RcpDocument, Transaction } from '@rcp/protocol';
import type { EngineCommitResult, PendingPreview } from '@rcp/core';

export interface BridgeEvent {
  cursor: number;
  documentId: string;
  revision: number;
  kind: string;
  epoch?: string;
}

export interface BridgeHealth {
  protocolVersion: string;
  status: string;
  epoch?: string;
  cursor?: number;
}

/** Bounded, token-free diagnostics for connection/handshake recovery (C17/C20). */
export interface BridgeDiagnostic {
  at: number;
  client: number;
  event: string;
  documentId?: string;
  kind?: string;
  epoch?: string | null;
  cursor?: number;
  revision?: number;
  httpStatus?: number;
  resync?: boolean;
  aborted?: boolean;
  error?: string;
  seq?: number;
  subId?: number;
  path?: string;
  attempt?: number;
  connection?: string;
}

const diagnostics: BridgeDiagnostic[] = [];
const DIAGNOSTIC_LIMIT = 120;

export function recordBridgeDiagnostic(entry: Omit<BridgeDiagnostic, 'at'>): void {
  diagnostics.push({ at: Date.now(), ...entry });
  if (diagnostics.length > DIAGNOSTIC_LIMIT) diagnostics.splice(0, diagnostics.length - DIAGNOSTIC_LIMIT);
}

export function getBridgeDiagnostics(): BridgeDiagnostic[] {
  return [...diagnostics];
}

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__rcpBridgeDiagnostics = getBridgeDiagnostics;
}

let clientSeq = 0;

export class BridgeClient {
  readonly clientId = ++clientSeq;
  private serverEpoch: string | null = null;
  private readonly documentEpochs = new Map<string, string>();

  constructor(readonly baseUrl: string, private readonly token: string) {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('Bridge must use http://127.0.0.1');
    if (!token && (typeof window === 'undefined' || url.origin !== window.location.origin)) throw new Error('Cookie sessions require the same workspace origin');
    recordBridgeDiagnostic({ client: this.clientId, event: 'created' });
  }

  get epoch(): string | null { return this.serverEpoch; }

  observeEpoch(epoch: string | undefined, documentId?: string): void {
    if (!epoch) return;
    this.serverEpoch = epoch;
    if (documentId) this.documentEpochs.set(documentId, epoch);
    recordBridgeDiagnostic({ client: this.clientId, event: 'epoch', documentId, epoch });
  }

  async request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await fetch(new URL(path, this.baseUrl), {
      method, signal, headers: { ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json() as T & { error?: string };
    const domainResult = (response.status === 409 && (value as { status?: string }).status === 'conflict')
      || ((response.status === 400 || response.status === 503) && (value as { status?: string }).status === 'rejected');
    if (path === '/v1/health' || !response.ok) {
      recordBridgeDiagnostic({
        client: this.clientId, event: 'request', path, httpStatus: response.status,
        epoch: (value as { epoch?: string }).epoch, cursor: (value as { cursor?: number }).cursor,
        resync: (value as { resync?: boolean }).resync,
      });
    }
    if (!response.ok && !domainResult) throw Object.assign(new Error(value.error ?? `Bridge HTTP ${response.status}`), { status: response.status, value });
    return value;
  }

  async health(signal?: AbortSignal): Promise<BridgeHealth> {
    const value = await this.request<BridgeHealth>('/v1/health', 'GET', undefined, signal);
    this.observeEpoch(value.epoch);
    return value;
  }
  list() { return this.request<{ documents: { id: string; title: string; revision: number }[] }>('/v1/documents'); }
  create(document: RcpDocument) { return this.request<{ id: string; revision: number }>('/v1/documents', 'POST', { document }); }
  read(id: string) { return this.request<RcpDocument>(`/v1/documents/${encodeURIComponent(id)}`); }
  commit(tx: Transaction) { return this.request<EngineCommitResult>(`/v1/documents/${encodeURIComponent(tx.documentId)}/transactions`, 'POST', tx); }
  previews(id: string) { return this.request<{ previews: PendingPreview[] }>(`/v1/documents/${encodeURIComponent(id)}/previews`); }
  history(id: string) { return this.request<{ undoDepth: number; redoDepth: number }>(`/v1/documents/${encodeURIComponent(id)}/history`); }
  selection(id: string) { return this.request<{ nodeIds: string[]; revision: number }>(`/v1/documents/${encodeURIComponent(id)}/selection`); }
  select(id: string, nodeIds: string[]) { return this.request<{ nodeIds: string[]; revision: number }>(`/v1/documents/${encodeURIComponent(id)}/selection`, 'POST', { nodeIds }); }
  accept(id: string, previewId: string, selectedObjectKeys?: string[]) { return this.request<EngineCommitResult>(`/v1/documents/${encodeURIComponent(id)}/previews/${encodeURIComponent(previewId)}/accept`, 'POST', { selectedObjectKeys }); }
  reject(id: string, previewId: string) { return this.request<{ rejected: boolean }>(`/v1/documents/${encodeURIComponent(id)}/previews/${encodeURIComponent(previewId)}/reject`, 'POST', {}); }
  undo(id: string) { return this.request<EngineCommitResult>(`/v1/documents/${encodeURIComponent(id)}/undo`, 'POST', {}); }
  redo(id: string) { return this.request<EngineCommitResult>(`/v1/documents/${encodeURIComponent(id)}/redo`, 'POST', {}); }
  tool(id: string, name: string, args: Record<string, unknown>, sessionId = 'browser-agent') {
    return this.request<{ ok: boolean; data?: unknown; error?: { message: string } }>(`/v1/documents/${encodeURIComponent(id)}/tools`, 'POST', { name, args, sessionId });
  }
  toolGlobal(name: string, args: Record<string, unknown>, sessionId = 'bridge-agent') {
    return this.request<{ ok: boolean; data?: unknown; error?: { message: string } }>('/v1/tools', 'POST', { name, args, sessionId });
  }

  async *events(id: string, cursor = 0, signal?: AbortSignal): AsyncGenerator<BridgeEvent> {
    const epoch = this.documentEpochs.get(id) ?? this.serverEpoch;
    const headers: Record<string, string> = { ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), 'Last-Event-ID': String(cursor) };
    if (epoch) headers['X-RCP-Server-Epoch'] = epoch;
    recordBridgeDiagnostic({ client: this.clientId, event: 'events:subscribe', documentId: id, cursor, epoch, aborted: signal?.aborted });
    let response: Response;
    try {
      response = await fetch(new URL(`/v1/documents/${encodeURIComponent(id)}/events`, this.baseUrl), { headers, signal });
    } catch (e) {
      recordBridgeDiagnostic({ client: this.clientId, event: 'events:network-error', documentId: id, cursor, epoch, aborted: signal?.aborted, error: (e as Error).message });
      throw e;
    }
    if (!response.ok || !response.body) {
      let value: Record<string, unknown> = {};
      try { value = await response.json() as Record<string, unknown>; } catch { /* non-json */ }
      if (typeof value.epoch === 'string') this.observeEpoch(value.epoch, id);
      recordBridgeDiagnostic({
        client: this.clientId, event: 'events:rejected', documentId: id,
        cursor: typeof value.cursor === 'number' ? value.cursor : cursor,
        epoch: typeof value.epoch === 'string' ? value.epoch : epoch,
        httpStatus: response.status, resync: value.resync === true,
      });
      throw Object.assign(new Error(typeof value.error === 'string' ? value.error : `Bridge event stream HTTP ${response.status}`), { status: response.status, value });
    }
    recordBridgeDiagnostic({ client: this.clientId, event: 'events:open', documentId: id, cursor, epoch, httpStatus: response.status });
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        pending += value;
        let end: number;
        while ((end = pending.indexOf('\n\n')) >= 0) {
          const frame = pending.slice(0, end); pending = pending.slice(end + 2);
          const data = frame.split('\n').find(line => line.startsWith('data: '));
          if (data) {
            const event = JSON.parse(data.slice(6)) as BridgeEvent;
            if (event.epoch) this.observeEpoch(event.epoch, id);
            recordBridgeDiagnostic({
              client: this.clientId, event: 'events:frame', documentId: id, kind: event.kind,
              cursor: event.cursor, revision: event.revision, epoch: event.epoch,
            });
            yield event;
          }
        }
      }
    } finally {
      recordBridgeDiagnostic({ client: this.clientId, event: 'events:finally', documentId: id, aborted: signal?.aborted });
      // C20: cancel the underlying stream before releasing the lock so server quota is returned promptly.
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}
