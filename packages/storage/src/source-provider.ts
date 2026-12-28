import { validateExternalUrl, type ExternalDataPolicy, type SourceProvider } from '@rcp/sdk';
import type { Json } from '@rcp/protocol';

export const LOCAL_ONLY_POLICY: ExternalDataPolicy = {
  authorized: false,
  maxBytes: 1024 * 1024,
  timeoutMs: 8000,
  maxRequestsPerMinute: 10,
};

/**
 * Explicitly authorized URL source fetcher. Importing a document never calls
 * fetch(); only a user-triggered refresh with authorized policy runs a request.
 */
export class AuthorizedSourceProvider implements SourceProvider {
  private timestamps: number[] = [];
  private lastSnapshots = new Map<string, { snapshot: Json; retrievedAt: string }>();

  constructor(private readonly policy: ExternalDataPolicy = LOCAL_ONLY_POLICY, private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

  async fetch(sourceId: string, signal: AbortSignal, uri?: string): Promise<{ snapshot: Json; retrievedAt: string }> {
    if (!this.policy.authorized || !uri) throw new Error('External source refresh is not authorized (standalone default is local-only)');
    const reason = validateExternalUrl(uri, this.policy);
    if (reason) throw new Error(`Source "${sourceId}" rejected: ${reason}`);
    const now = Date.now();
    this.timestamps = this.timestamps.filter(t => now - t < 60000);
    if (this.timestamps.length >= this.policy.maxRequestsPerMinute) throw new Error('Source refresh rate limit exceeded');
    this.timestamps.push(now);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Source fetch timeout')), this.policy.timeoutMs);
    const forwardAbort = () => controller.abort(signal.reason);
    if (signal.aborted) forwardAbort(); else signal.addEventListener('abort', forwardAbort, { once: true });
    try {
      // redirect:'error' prevents arbitrary redirect chains into private networks.
      const res = await this.fetchImpl(uri, { signal: controller.signal, redirect: 'error', credentials: 'omit' });
      if (!res.ok) throw new Error(`Source fetch HTTP ${res.status}`);
      const contentType = res.headers.get('content-type') ?? '';
      if (!/^application\/json\b|^text\/plain\b/.test(contentType)) throw new Error(`Unsupported source content-type "${contentType}"`);
      const reader = res.body?.getReader();
      let bytes = 0;
      let chunks: Uint8Array[] = [];
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > this.policy.maxBytes) { await reader.cancel(); throw new Error('Source response exceeds size limit'); }
          chunks.push(value);
        }
      } else {
        const buf = new TextEncoder().encode(await res.text());
        bytes = buf.byteLength;
        if (bytes > this.policy.maxBytes) throw new Error('Source response exceeds size limit');
        chunks = [buf];
      }
      const text = new TextDecoder().decode(concatBytes(chunks));
      const snapshot: Json = contentType.startsWith('application/json') ? JSON.parse(text) as Json : text;
      const result = { snapshot, retrievedAt: new Date().toISOString() };
      this.lastSnapshots.set(sourceId, result);
      return result;
    } catch (e) {
      // Preserve last successful snapshot on refresh failure.
      const last = this.lastSnapshots.get(sourceId);
      if (last) return { ...last, snapshot: { ...(typeof last.snapshot === 'object' && last.snapshot !== null && !Array.isArray(last.snapshot) ? last.snapshot : {}), stale: true, error: (e as Error).message } as Json };
      throw e;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', forwardAbort);
    }
  }
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.length; }
  return out;
}

/** Deterministic local source provider for offline demos and tests; no network calls. */
export class MockSourceProvider implements SourceProvider {
  private snapshots = new Map<string, Json>();
  constructor(initial: Record<string, Json> = {}, public failOnFetch = false) {
    for (const [k, v] of Object.entries(initial)) this.snapshots.set(k, v);
  }
  set(sourceId: string, snapshot: Json) { this.snapshots.set(sourceId, snapshot); this.failOnFetch = false; }
  async fetch(sourceId: string) {
    if (this.failOnFetch) throw new Error(`Mock refresh failed for "${sourceId}"; last successful snapshot retained`);
    const snap = this.snapshots.get(sourceId);
    if (!snap) throw new Error(`No snapshot for source "${sourceId}"`);
    return { snapshot: structuredClone(snap), retrievedAt: new Date().toISOString() };
  }
}
