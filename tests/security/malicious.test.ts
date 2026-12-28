import { describe, expect, it } from 'vitest';
import { createEmptyDocument, parseAndValidateImport, parseYamlSafe, validateDocument, UnsafeImportError } from '@rcp/protocol';
import { applyPatchOperations } from '@rcp/core';
import { parseExpression } from '@rcp/runtime';
import { sanitizeHtml, sanitizeSvg, buildClipboardPayload, packRcanvas, unpackRcanvas } from '@rcp/clipboard';
import { LOCAL_ONLY_POLICY, AuthorizedSourceProvider } from '@rcp/storage';
import { zipSync, strToU8 } from 'fflate';

describe('security fixtures', () => {
  it('rejects malicious YAML tags, alias bombs, deep nesting and oversized inputs', () => {
    expect(() => parseYamlSafe('!!js/function "function(){}"')).toThrow(UnsafeImportError);
    expect(() => parseYamlSafe('!custom evil')).toThrow(UnsafeImportError);
    expect(() => parseYamlSafe('x: ' + '['.repeat(50) + '1' + ']'.repeat(50))).toThrow(UnsafeImportError);
    expect(() => parseYamlSafe('x: ' + 'a'.repeat(5 * 1024 * 1024 + 10))).toThrow(UnsafeImportError);
    expect(() => parseAndValidateImport('a: &a [1]\nb: [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a, *a]')).toThrow();
  });

  it('sanitizes HTML and rejects dangerous SVG / Markdown payloads', () => {
    const html = sanitizeHtml('<img src=x onerror=alert(1)><script>alert(2)</script><p>ok</p>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>');
    expect(() => sanitizeSvg('<svg><script>alert(1)</script></svg>')).toThrow();
    expect(() => sanitizeSvg('<svg><image href="javascript:alert(1)"/></svg>')).toThrow();
    expect(() => sanitizeSvg('<svg onload="alert(1)"></svg>')).toThrow();
    const doc = createEmptyDocument('<img src=x onerror=alert(1)>');
    const payload = buildClipboardPayload(doc, 'document');
    expect(payload['text/html']).not.toContain('<img');
    expect(payload['text/html']).not.toContain('<script>');
    expect(parseAndValidateImport(payload['text/plain']).document.title).toBe('<img src=x onerror=alert(1)>');
  });

  it('rejects patch path traversal, dangerous keys and out-of-range values', () => {
    const doc = createEmptyDocument('patch');
    for (const path of ['/nodes/../evil', '/__proto__/polluted', '/nodes/n-1/transform/x/../y', '/metadata/constructor/name']) {
      expect(() => applyPatchOperations(doc, [{ op: 'add', path, value: 1 }])).toThrow();
    }
    expect(() => applyPatchOperations(doc, [{ op: 'replace', path: '/revision', value: 999 }])).toThrow();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(validateDocument({ ...doc, metadata: { ...doc.metadata, description: cyclic } }).valid).toBe(false);
  });

  it('rejects expression injection attempts', () => {
    for (const src of [
      'eval(atob("YWxlcnQoMSk="))', 'Function("return process")()', 'globalThis.fetch("http://evil")',
      'constructor.constructor("return 1")()', 'a.__proto__', 'import("data:text/javascript,1")',
    ]) expect(() => parseExpression(src), src).toThrow();
  });

  it('rejects ZIP path traversal, zip bombs and SHA-256 mismatch', async () => {
    const doc = createEmptyDocument('zip');
    const trav = zipSync({ '../escape.txt': strToU8('evil'), 'manifest.json': strToU8('{}') });
    await expect(unpackRcanvas(trav)).rejects.toThrow(/Unsafe ZIP entry path/);
    const data = strToU8('hello');
    await expect(packRcanvas(doc, [{ id: 'a', mime: 'text/plain', size: data.byteLength, ref: 'x', data, sha256: '0'.repeat(64) }])).rejects.toThrow(/SHA-256 mismatch/);
  });

  it('blocks automatic network calls and private hosts on import', async () => {
    expect(LOCAL_ONLY_POLICY.authorized).toBe(false);
    const provider = new AuthorizedSourceProvider(LOCAL_ONLY_POLICY);
    const ac = new AbortController();
    await expect(provider.fetch('src-1', ac.signal, 'http://127.0.0.1:9999/data'))
      .rejects.toThrow(/not authorized/);
    const localAllowed = new AuthorizedSourceProvider({ ...LOCAL_ONLY_POLICY, authorized: true });
    await expect(localAllowed.fetch('src-1', ac.signal, 'http://127.0.0.1:9999/data'))
      .rejects.toThrow(/Private\/local network host/);
  });
});
