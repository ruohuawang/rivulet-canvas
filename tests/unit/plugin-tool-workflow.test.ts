import { describe, expect, it } from 'vitest';
import { completeInlineCanvasWorkflow } from '../../packages/adapter-deepseek/src/tool-workflow';

describe('DeepSeek plugin tool workflow result', () => {
  it('concludes only successful inline creation and respects explicit continuation', () => {
    let count = 0;
    const exec = { concludeTurn: () => { count++; } };
    const inline = { id: 'doc-inline', presentation: 'inline' };
    completeInlineCanvasWorkflow('canvas_create_intent', inline, exec);
    completeInlineCanvasWorkflow('canvas_create_intent', inline, exec, true);
    completeInlineCanvasWorkflow('canvas_create_intent', { ...inline, presentation: 'workspace' }, exec);
    completeInlineCanvasWorkflow('canvas_import', { ...inline, status: 'pending' }, exec);
    completeInlineCanvasWorkflow('canvas_read', inline, exec);
    expect(count).toBe(1);
  });

  it('marks a successful inline creation complete and removes the export hint', () => {
    const result = completeInlineCanvasWorkflow('canvas_create_intent', {
      id: 'doc-inline',
      presentation: 'inline',
      exportHint: 'unneeded',
    });

    expect(result).toMatchObject({
      id: 'doc-inline',
      presentation: 'inline',
      workflow: {
        complete: true,
        nextAction: 'finish_and_respond',
        inlineReady: true,
        followUpRequired: false,
      },
    });
    expect(result).not.toHaveProperty('exportHint');
  });

  it('leaves workspace creation available for explicit export workflows', () => {
    const data = { id: 'doc-workspace', presentation: 'workspace' };
    expect(completeInlineCanvasWorkflow('canvas_create_intent', data)).toBe(data);
  });

  it('does not mark reads or edits complete', () => {
    const data = { id: 'doc-inline', presentation: 'inline' };
    expect(completeInlineCanvasWorkflow('canvas_read', data)).toBe(data);
    expect(completeInlineCanvasWorkflow('canvas_patch', data)).toBe(data);
  });
});
