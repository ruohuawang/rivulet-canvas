import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeInlineCanvasWorkflow, validateTurnOptions } from '../../packages/adapter-deepseek/src/tool-workflow';
import { capabilityKeyStatus, clearKeyCache, rotateCapabilityKey, validCanvasCapability } from '../../packages/adapter-deepseek/src/capability';

const savedStore = process.env.RCP_STORE_DIR;
let temp = '';
afterEach(() => {
  clearKeyCache();
  vi.restoreAllMocks();
  if (temp) { rmSync(temp, { recursive: true, force: true }); temp = ''; }
  if (savedStore === undefined) delete process.env.RCP_STORE_DIR; else process.env.RCP_STORE_DIR = savedStore;
});

describe('inline creation workflow', () => {
  const inline = { id: 'doc-inline', presentation: 'inline', status: 'created', exportHint: 'unused' };
  it('completes the canvas while allowing a normal response without a second tool call', () => {
    const concludeTurn = vi.fn();
    const result = completeInlineCanvasWorkflow('canvas_create_intent', inline, { concludeTurn });
    expect(result).toMatchObject({ workflow: { complete: true, inlineReady: true,
      followUpRequired: false, nextAction: 'continue_normal_response' } });
    expect(result).not.toHaveProperty('exportHint');
    expect(concludeTurn).not.toHaveBeenCalled();
  });
  it('ends the turn only on an explicit successful request', () => {
    const concludeTurn = vi.fn();
    expect(completeInlineCanvasWorkflow('canvas_import', inline, { concludeTurn }, false, true))
      .toMatchObject({ workflow: { nextAction: 'finish_and_respond' } });
    expect(concludeTurn).toHaveBeenCalledTimes(1);
    for (const status of ['pending', 'preview', 'failed', 'conflict']) {
      const data = { ...inline, status };
      expect(completeInlineCanvasWorkflow('canvas_create', data, { concludeTurn }, false, true)).toBe(data);
    }
    expect(completeInlineCanvasWorkflow('canvas_read', inline, { concludeTurn }, false, true)).toBe(inline);
    expect(completeInlineCanvasWorkflow('canvas_create', { ...inline, presentation: 'workspace' },
      { concludeTurn }, false, true)).not.toHaveProperty('workflow');
    expect(concludeTurn).toHaveBeenCalledTimes(1);
  });
  it('preserves continuation compatibility and rejects conflicting or nonboolean flags', () => {
    const concludeTurn = vi.fn();
    validateTurnOptions({ continueAfterCreate: true });
    expect(completeInlineCanvasWorkflow('canvas_create', inline, { concludeTurn }, true))
      .toMatchObject({ workflow: { followUpRequired: true, nextAction: 'continue_requested_work' } });
    expect(concludeTurn).not.toHaveBeenCalled();
    expect(() => validateTurnOptions({ continueAfterCreate: true, finishTurn: true })).toThrow();
    expect(() => validateTurnOptions({ finishTurn: 'true' })).toThrow();
    expect(() => validateTurnOptions({ continueAfterCreate: 1 })).toThrow();
  });
});

describe('plugin entry lifecycle and capability issuance', () => {
  async function load() {
    process.env.RCP_STORE_DIR = temp;
    vi.resetModules();
    clearKeyCache();
    return await import('../../packages/adapter-deepseek/src/plugin-entry');
  }
  function mockCtx() {
    const tools = new Map<string, any>();
    const handlers = new Map<string, (payload?: unknown) => void>();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const ctx = {
      tools: { register(def: any) { tools.set(def.name, def); return () => { tools.delete(def.name); }; } },
      on(event: string, fn: (payload?: unknown) => void) { handlers.set(event, fn); return () => { handlers.delete(event); }; },
    };
    return { ctx, tools, handlers, info };
  }

  it('never concludes a turn on failed creation, issues TTL capabilities and revokes grants on disposal', async () => {
    temp = mkdtempSync(path.join(os.tmpdir(), 'rcp-plugin-test-'));
    const entry = await load();
    const { ctx, tools, handlers, info } = mockCtx();
    const dispose = entry.apply(ctx);
    try {
      expect(info.mock.calls.some(([message]) => String(message).includes(temp))).toBe(false);
      expect(handlers.has('session/disposed')).toBe(true);
      expect(handlers.has('agent/disposed')).toBe(true);
      const create = tools.get('canvas_create');
      expect(create).toBeDefined();
      const concludeTurn = vi.fn();
      const failed = await create.execute({ title: 'Bad', document: '{invalid', finishTurn: true },
        { agent: { id: 'session-1' }, concludeTurn });
      expect(failed.ok).toBe(false);
      expect(concludeTurn).not.toHaveBeenCalled();

      const created = await create.execute({ title: 'Good', presentation: 'inline', finishTurn: false },
        { agent: { id: 'session-1' }, concludeTurn });
      expect(created.ok).toBe(true);
      expect(created.data.workflow).toMatchObject({ complete: true, nextAction: 'continue_normal_response' });
      expect(concludeTurn).not.toHaveBeenCalled();
      const key = created.data.artifact.accessKey;
      expect(key).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
      expect(key.split('.')[1]).toBe(capabilityKeyStatus().keyId);
      expect(validCanvasCapability('session-1', created.data.id, key)).toBe(true);
      expect(validCanvasCapability('session-2', created.data.id, key)).toBe(false);
      rotateCapabilityKey();
      expect(validCanvasCapability('session-1', created.data.id, key)).toBe(false);

      handlers.get('session/disposed')?.({ agent: { id: 'session-1' } });
      await expect(create.execute({ title: 'After dispose' }, { agent: { id: 'session-1' } }))
        .rejects.toThrow(/disposed/);
      // agent/disposed uses the same revocation handler
      const created2 = await create.execute({ title: 'Second', presentation: 'inline' }, { agent: { id: 'session-2' } });
      expect(created2.ok).toBe(true);
      handlers.get('agent/disposed')?.('session-2');
      await expect(create.execute({ title: 'After dispose' }, { agent: { id: 'session-2' } }))
        .rejects.toThrow(/disposed/);
    } finally { dispose(); }
  }, process.platform === 'win32' ? 120_000 : 20_000);
});
