import { describe, expect, it } from 'vitest';
import { canvasReferences, redactAccessKey } from '../../packages/adapter-deepseek/src/client';

describe('client capability display and reference handling', () => {
  it('redacts accessKey recursively from user-visible tool JSON without mutating it', () => {
    const raw = { ok: true, data: { artifact: { documentId: 'doc-1', accessKey: 'v1.KEY.PAYLOAD' }, nested: [{ accessKey: 'v1.SECOND' }] } };
    const redacted = redactAccessKey(raw);
    expect(redacted.data.artifact.accessKey).toBe('[REDACTED]');
    expect(redacted.data.nested[0].accessKey).toBe('[REDACTED]');
    expect(raw.data.artifact.accessKey).toBe('v1.KEY.PAYLOAD');
    expect(redactAccessKey('{"artifact":{"accessKey":"v1.KEY.PAYLOAD"}}'))
      .toBe('{"artifact":{"accessKey":"[REDACTED]"}}');
  });

  it('still reads the legitimate accessKey transport channel into canvasReferences', () => {
    const block = {
      kind: 'tool-result', call: { name: 'canvas_create_intent', argsRaw: '{bad json' },
      content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { artifact: {
        documentId: 'doc-1', presentation: 'inline', accessKey: 'v1.KEY.PAYLOAD',
      } } }) }],
    };
    expect(canvasReferences([{ root: block }], 'session-1')).toEqual([
      { id: 'doc-1', sessionId: 'session-1', workspaceUrl: undefined, accessKey: 'v1.KEY.PAYLOAD' },
    ]);
  });
});
