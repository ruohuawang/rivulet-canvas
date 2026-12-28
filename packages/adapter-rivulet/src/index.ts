import type { Json } from '@rcp/protocol';
import type { HostAdapter, HostCapabilities } from '@rcp/sdk';
import { rcpToRivuletGraph, rcpToRivuletSurface } from './mapping';

export * from './mapping';

export interface RivuletBridge {
  /** Must be same-origin or an explicitly trusted local bridge; never auto-requested on import. */
  baseUrl: string;
  sessionTicket?: string;
  fetchImpl?: typeof fetch;
  openUrl?: (url: string) => Promise<void>;
  sendText?: (text: string) => Promise<void>;
  onSessionEvent?: (handler: (event: Json) => void) => () => void;
  publishSurface?: boolean;
}

/** Adapter for Rivulet's observed /v3 HTTP bridge (commit def00e7). */
export class RivuletHostAdapter implements HostAdapter {
  private probed: HostCapabilities | null = null;
  constructor(private readonly bridge: RivuletBridge) {}

  private async probe(): Promise<{ ok: boolean; reason?: string; manifest?: unknown }> {
    const base = this.bridge.baseUrl.replace(/\/$/, '');
    if (!/^https:\/\//i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(base)) {
      return { ok: false, reason: 'Rivulet baseUrl must be HTTPS or an explicitly trusted localhost bridge' };
    }
    const fetchImpl = this.bridge.fetchImpl ?? globalThis.fetch;
    if (!fetchImpl) return { ok: false, reason: 'fetch unavailable' };
    try {
      if (this.bridge.sessionTicket) {
        const res = await fetchImpl(`${base}/v3/browser/session`, {
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-Rivulet-CSRF': '1' },
          body: JSON.stringify({ ticket: this.bridge.sessionTicket }),
        });
        if (!res.ok) return { ok: false, reason: `Ticket exchange failed: HTTP ${res.status}` };
      }
      const res = await fetchImpl(`${base}/v3/canvas/manifest`, { credentials: 'same-origin', redirect: 'error' });
      if (!res.ok) return { ok: false, reason: `Manifest probe failed: HTTP ${res.status}` };
      return { ok: true, manifest: await res.json() };
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
  }

  async capabilities(): Promise<HostCapabilities> {
    if (this.probed) return this.probed;
    const p = await this.probe();
    const fallbacks: NonNullable<HostCapabilities['fallbacks']> = {};
    if (!p.ok) fallbacks.workspace = `Rivulet bridge not available: ${p.reason}`;
    fallbacks.inlineView = 'Rivulet canvas protocol has no RCP inline card slot';
    if (!this.bridge.sendText) fallbacks.composer = 'No command/text injection bridge; fallback is standard text paste';
    if (!this.bridge.onSessionEvent) fallbacks.events = 'No event stream bridge';
    this.probed = {
      tools: false,
      inlineView: false,
      workspace: p.ok && Boolean(this.bridge.openUrl),
      composer: Boolean(this.bridge.sendText),
      events: Boolean(this.bridge.onSessionEvent),
      fallbacks,
    };
    return this.probed;
  }

  async registerTools(_tools: unknown[]): Promise<() => void> {
    return () => undefined;
  }

  async openCanvas(ref: { id: string; revision: number; mode: 'inline' | 'workspace' }, doc?: import('@rcp/protocol').RcpDocument): Promise<void> {
    const caps = await this.capabilities();
    if (ref.mode !== 'workspace' || !caps.workspace || !this.bridge.openUrl) {
      throw Object.assign(new Error(`Rivulet ${ref.mode === 'inline' ? 'inline' : 'workspace'} capability unsupported`), {
        code: 'HOST_CAPABILITY_UNSUPPORTED',
        fallback: { unsupported: true, recommended: 'standalone-text-summary', id: ref.id, revision: ref.revision },
      });
    }
    const base = this.bridge.baseUrl.replace(/\/$/, '');
    const hash = this.bridge.sessionTicket ? `#${encodeURIComponent(this.bridge.sessionTicket)}` : '';
    if (doc && this.bridge.publishSurface) {
      const fetchImpl = this.bridge.fetchImpl ?? globalThis.fetch;
      const surface = rcpToRivuletSurface(doc);
      await fetchImpl(`${base}/v3/surfaces`, {
        method: 'POST', credentials: 'same-origin', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Rivulet-CSRF': '1' },
        body: JSON.stringify(surface),
      });
    }
    await this.bridge.openUrl(`${base}/v3/canvas/index.html${hash}`);
  }

  async sendContext(context: Json): Promise<void> {
    if (!this.bridge.sendText) throw Object.assign(new Error('Rivulet composer injection unsupported'), { code: 'HOST_CAPABILITY_UNSUPPORTED' });
    return this.bridge.sendText(typeof context === 'string' ? context : JSON.stringify(context));
  }

  onSessionEvent(handler: (event: Json) => void): () => void {
    return this.bridge.onSessionEvent?.(handler) ?? (() => undefined);
  }

  /** Expose deterministic mapping for contract round-trip tests. */
  mapGraph(doc: import('@rcp/protocol').RcpDocument) { return rcpToRivuletGraph(doc); }
  mapSurface(doc: import('@rcp/protocol').RcpDocument) { return rcpToRivuletSurface(doc); }
}
