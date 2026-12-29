import { describe, expect, it } from 'vitest';
import { canvasReferences } from '../../packages/adapter-deepseek/src/client';

function result(id: string, workspaceUrl?: string, presentation = 'inline') {
  return { kind: 'tool-result', call: { name: 'canvas_create_intent' }, content: [{ type: 'text',
    text: JSON.stringify({ ok: true, data: { workspaceUrl, artifact: { documentId: id, presentation } } }) }], subCalls: [] };
}
describe('conversation canvas references', () => {
  it('reads the turn projection, deduplicates documents and preserves local workspace links', () => {
    const block = result('doc-a', 'http://127.0.0.1:4318/?doc=doc-a');
    expect(canvasReferences([{ kind: 'tool-call', data: { root: block } }, { root: { subCalls: [block] } }], 'session')).toEqual([
      { id: 'doc-a', sessionId: 'session', workspaceUrl: 'http://127.0.0.1:4318/?doc=doc-a' },
    ]);
  });
  it('keeps offline canvases inline without accepting external or mismatched links', () => {
    const refs = canvasReferences([
      { root: result('doc-a', 'https://example.com/?doc=doc-a') },
      { root: result('doc-b', 'http://127.0.0.1:4318/?doc=other') },
      { root: result('doc-c', undefined, 'workspace') },
    ], 'session');
    expect(refs).toEqual([
      { id: 'doc-a', sessionId: 'session', workspaceUrl: undefined },
      { id: 'doc-b', sessionId: 'session', workspaceUrl: undefined },
    ]);
  });
});
