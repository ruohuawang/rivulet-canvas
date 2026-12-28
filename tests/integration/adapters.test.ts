import { describe, expect, it } from 'vitest';
import { buildTemplate } from '@rcp/components';
import { rcpToRivuletGraph, rcpToRivuletSurface } from '@rcp/adapter-rivulet';
import { DeepSeekHostAdapter } from '@rcp/adapter-deepseek';
import { McpAppsHostAdapter } from '@rcp/adapter-mcp-apps';
import { validateExternalUrl } from '@rcp/sdk';

describe('host adapters', () => {
  it('maps RCP to Rivulet graph.v1 and surface.v1 DTOs', () => {
    const doc = buildTemplate('architecture');
    const graph = rcpToRivuletGraph(doc);
    expect(graph.version).toBe('rivulet.graph.v1');
    expect(graph.nodes.length).toBe(Object.keys(doc.nodes).length);
    expect(graph.edges.length).toBe(Object.keys(doc.edges).length);
    const surface = rcpToRivuletSurface(doc);
    expect(surface.version).toBe('rivulet.surface.v1');
    expect(surface.surface_id).toBe(doc.id);
  });

  it('DeepSeek adapter reports honest capabilities and rejects unsupported modes', async () => {
    const adapter = new DeepSeekHostAdapter({});
    const caps = await adapter.capabilities();
    expect(caps.inlineView).toBe(false);
    expect(caps.workspace).toBe(false);
    await expect(adapter.openCanvas({ id: 'd1', revision: 0, mode: 'workspace' }))
      .rejects.toMatchObject({ code: 'HOST_CAPABILITY_UNSUPPORTED' });
  });

  it('MCP Apps adapter gates on advertised capabilities', async () => {
    const none = new McpAppsHostAdapter({});
    expect((await none.capabilities()).inlineView).toBe(false);
    const full = new McpAppsHostAdapter({
      openLink: async () => undefined,
      supportedFeatures: { inlineView: true, workspace: true },
    });
    expect((await full.capabilities()).inlineView).toBe(true);
  });

  it('blocks private/loopback/credential URLs when external data is not authorized', () => {
    const authorized = { authorized: true, maxBytes: 1024 * 1024, timeoutMs: 8000, maxRequestsPerMinute: 10 };
    expect(validateExternalUrl('http://127.0.0.1:8080/data', authorized)).toContain('Private/local');
    expect(validateExternalUrl('https://user:pass@example.com/data', authorized)).toContain('Credentials');
    expect(validateExternalUrl('https://example.com/data', { ...authorized, authorized: false })).toContain('not authorized');
    expect(validateExternalUrl('https://example.com/data', authorized)).toBeNull();
  });
});
