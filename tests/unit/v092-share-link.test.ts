import { describe, expect, it } from 'vitest';
import { buildTemplate } from '@rcp/components';
import { createCanvasShareLink, parseClipboardDocument, readCanvasShareLink } from '@rcp/clipboard';

describe('portable canvas links', () => {
  it('round trips a snapshot from a URL without a sender database', () => {
    const doc = buildTemplate('finance');
    const link = createCanvasShareLink(doc, 'http://127.0.0.1:4318/?doc=old');
    expect(new URL(link).search).toBe('');
    expect(new URL(link).hash).toMatch(/^#RCPCTX1:/);
    const restored = parseClipboardDocument(link).document;
    expect(restored.id).toBe(doc.id);
    expect(restored.nodes).toEqual(doc.nodes);
  });
  it('rejects external destinations and credentials', () => {
    const doc = buildTemplate('finance');
    expect(() => createCanvasShareLink(doc, 'https://example.com/')).toThrow();
    expect(() => createCanvasShareLink(doc, 'http://user@127.0.0.1:4318/')).toThrow();
  });
  it('recognizes only valid portable canvas links for composer display', () => {
    const doc = buildTemplate('finance');
    const link = createCanvasShareLink(doc);
    expect(readCanvasShareLink(link)?.id).toBe(doc.id);
    expect(readCanvasShareLink('https://example.com/#RCPCTX1:abcd1234')).toBeNull();
    expect(readCanvasShareLink('http://127.0.0.1:4318/#RCPCTX1:abcd1234')).toBeNull();
    expect(readCanvasShareLink(link + '!')).toBeNull();
    expect(readCanvasShareLink(link.replace('127.0.0.1', '127.0.0.1.evil.test'))).toBeNull();
  });
});

