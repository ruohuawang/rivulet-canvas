import type { Json } from '@rcp/protocol';
import type { HostAdapter, HostCapabilities } from '@rcp/sdk';

export interface McpAppsBridge {
  callTool?: (name: string, args: Json) => Promise<Json>;
  openLink?: (url: string, opts?: { displayMode?: 'inline' | 'fullscreen' }) => Promise<void>;
  sendPrompt?: (text: string) => Promise<void>;
  onEvent?: (handler: (event: Json) => void) => () => void;
  supportedFeatures?: Partial<HostCapabilities>;
}

/** Enabled only when the host explicitly advertises MCP Apps capabilities. */
export class McpAppsHostAdapter implements HostAdapter {
  constructor(private readonly bridge: McpAppsBridge) {}

  async capabilities(): Promise<HostCapabilities> {
    const f = this.bridge.supportedFeatures ?? {};
    const caps: HostCapabilities = {
      tools: Boolean(f.tools && this.bridge.callTool),
      inlineView: Boolean(f.inlineView && this.bridge.openLink),
      workspace: Boolean(f.workspace && this.bridge.openLink),
      composer: Boolean(f.composer && this.bridge.sendPrompt),
      events: Boolean(f.events && this.bridge.onEvent),
      fallbacks: {
        inlineView: f.inlineView ? undefined : 'MCP Apps inline display mode not advertised',
        workspace: f.workspace ? undefined : 'MCP Apps workspace display mode not advertised',
        composer: f.composer ? undefined : 'MCP Apps sendPrompt not advertised',
      },
    };
    return caps;
  }

  async registerTools(tools: unknown[]): Promise<() => void> {
    const caps = await this.capabilities();
    if (!caps.tools || !this.bridge.callTool) return () => undefined;
    await this.bridge.callTool('registerTools', { tools: tools as Json });
    return () => { void this.bridge.callTool?.('unregisterTools', { count: tools.length }); };
  }

  async openCanvas(ref: { id: string; revision: number; mode: 'inline' | 'workspace' }): Promise<void> {
    const caps = await this.capabilities();
    const allowed = ref.mode === 'inline' ? caps.inlineView : caps.workspace;
    if (!allowed || !this.bridge.openLink) {
      throw Object.assign(new Error(`MCP Apps ${ref.mode} display mode unsupported`), { code: 'HOST_CAPABILITY_UNSUPPORTED' });
    }
    return this.bridge.openLink(`rivulet-canvas://document/${ref.id}?revision=${ref.revision}`, { displayMode: ref.mode === 'inline' ? 'inline' : 'fullscreen' });
  }

  async sendContext(context: Json): Promise<void> {
    const caps = await this.capabilities();
    if (!caps.composer || !this.bridge.sendPrompt) throw Object.assign(new Error('MCP Apps composer unsupported'), { code: 'HOST_CAPABILITY_UNSUPPORTED' });
    return this.bridge.sendPrompt(typeof context === 'string' ? context : JSON.stringify(context));
  }

  onSessionEvent(handler: (event: Json) => void): () => void {
    return this.bridge.onEvent?.(handler) ?? (() => undefined);
  }
}
