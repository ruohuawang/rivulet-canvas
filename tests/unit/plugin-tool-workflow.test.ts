import { describe, expect, it, vi } from 'vitest';
import { completeInlineCanvasWorkflow, validateTurnOptions } from '../../packages/adapter-deepseek/src/tool-workflow';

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
