import type { Json } from '@rcp/protocol';
import type { HostAdapter, HostCapabilities } from '@rcp/sdk';

export interface DeepSeekBridge {
  registerTools?: (tools: unknown[]) => Promise<() => void>;
  openCanvas?: (ref: { id: string; revision: number; mode: 'inline' | 'workspace' }) => Promise<void>;
  sendContext?: (context: Json) => Promise<void>;
  onSessionEvent?: (handler: (event: Json) => void) => () => void;
  /** Explicitly probed UI capabilities; absent capabilities are reported as unsupported. */
  capabilities?: Partial<HostCapabilities>;
}

/**
 * Adapter for Rivulet's own HostAdapter contract, targeting DeepSeek Harness
 * extension points verified in docs/host/deepseek-capabilities.md.
 * These method names are NOT official DeepSeek API names.
 */
export class DeepSeekHostAdapter implements HostAdapter {
  constructor(private readonly bridge: DeepSeekBridge = {}, private readonly standaloneUrl = (id: string) => `/?doc=${encodeURIComponent(id)}`) {}

  async capabilities(): Promise<HostCapabilities> {
    const c = this.bridge.capabilities ?? {};
    const fallbacks: NonNullable<HostCapabilities['fallbacks']> = {};
    const tools = c.tools ?? Boolean(this.bridge.registerTools);
    const inlineView = c.inlineView ?? false;
    const workspace = c.workspace ?? Boolean(this.bridge.openCanvas);
    const composer = c.composer ?? Boolean(this.bridge.sendContext);
    const events = c.events ?? Boolean(this.bridge.onSessionEvent);
    if (!inlineView) fallbacks.inlineView = 'tool.call.toolview slot exists in source but client rendering is not live-verified; fallback returns Markdown summary + canvas reference';
    if (!workspace) fallbacks.workspace = 'No verified workspace split slot; fallback opens standalone URL';
    if (!composer) fallbacks.composer = 'No verified programmatic composer injection; fallback is standard text paste / clipboard card';
    if (!events) fallbacks.events = 'No session event bridge configured';
    return { tools, inlineView, workspace, composer, events, fallbacks };
  }

  async registerTools(tools: unknown[]): Promise<() => void> {
    if (!this.bridge.registerTools) return () => undefined;
    return this.bridge.registerTools(tools);
  }

  async openCanvas(ref: { id: string; revision: number; mode: 'inline' | 'workspace' }): Promise<void> {
    const caps = await this.capabilities();
    if (ref.mode === 'inline' && caps.inlineView && this.bridge.openCanvas) return this.bridge.openCanvas(ref);
    if (ref.mode === 'workspace' && caps.workspace && this.bridge.openCanvas) return this.bridge.openCanvas(ref);
    // Honest fallback: never claim an inline/workspace slot was used.
    const fallback = { unsupported: true, mode: ref.mode, id: ref.id, revision: ref.revision, url: this.standaloneUrl(ref.id), reason: caps.fallbacks?.[ref.mode === 'inline' ? 'inlineView' : 'workspace'] };
    throw Object.assign(new Error(`Host capability unsupported: ${fallback.reason}`), { code: 'HOST_CAPABILITY_UNSUPPORTED', fallback });
  }

  async sendContext(context: Json): Promise<void> {
    const caps = await this.capabilities();
    if (!caps.composer || !this.bridge.sendContext) {
      throw Object.assign(new Error('Composer injection unsupported; use standard text paste'), { code: 'HOST_CAPABILITY_UNSUPPORTED', fallback: { unsupported: true, action: 'clipboard', context } });
    }
    return this.bridge.sendContext(context);
  }

  onSessionEvent(handler: (event: Json) => void): () => void {
    return this.bridge.onSessionEvent?.(handler) ?? (() => undefined);
  }
}

export function describeDeepSeekCapabilities(caps: HostCapabilities): Json {
  return {
    tools: caps.tools ? 'PASS' : 'UNSUPPORTED',
    inlineView: caps.inlineView ? 'PASS' : 'UNSUPPORTED',
    workspace: caps.workspace ? 'PASS' : 'UNSUPPORTED',
    composer: caps.composer ? 'PASS' : 'UNSUPPORTED',
    events: caps.events ? 'PASS' : 'UNSUPPORTED',
    fallbacks: caps.fallbacks ?? {},
  };
}
