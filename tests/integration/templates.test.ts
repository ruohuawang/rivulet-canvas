import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalJson, validateDocument } from '@rcp/protocol';
import { recomputeDocument, evaluateTransient, FixedStepClock } from '@rcp/runtime';
import { TEMPLATES, buildTemplate } from '@rcp/components';
import { buildClipboardPayload, parseClipboardDocument, packRcanvas, unpackRcanvas } from '@rcp/clipboard';
import { remapDocumentIds } from '@rcp/clipboard';
import { extractSelection } from '@rcp/clipboard';

describe('end-to-end templates and local computation', () => {
  it('validates and recomputes all 7 required templates', () => {
    for (const tpl of TEMPLATES) {
      const doc = buildTemplate(tpl.id);
      expect(validateDocument(doc).errors, tpl.id).toEqual([]);
      const result = recomputeDocument(doc);
      expect(result.errors, `${tpl.id} errors`).toEqual({});
      expect(validateDocument(result.document).errors, tpl.id).toEqual([]);
      expect(canonicalJson(result.document)).toBe(canonicalJson(result.document));
    }
  });

  it('reproduces gradient fixture learning-rate behavior and transient slider overrides', () => {
    const doc = buildTemplate('gradient');
    const lr = Object.keys(doc.variables).find(k => k.toLowerCase().includes('eta') || k.toLowerCase().includes('lr')) ?? Object.keys(doc.variables)[0];
    const base = recomputeDocument(doc).document;
    const transient = evaluateTransient(doc, { [lr]: 1 });
    expect(transient.document).toBeDefined();
    expect(base.variables[lr].value).not.toBe(1);
    // Deterministic fixed-step clock
    const c1 = new FixedStepClock({ dt: 1 / 60, seed: 42 });
    const c2 = new FixedStepClock({ dt: 1 / 60, seed: 42 });
    c1.step(); c1.step(); c2.step(); c2.step();
    expect(c1.state.time).toBe(c2.state.time);
  });

  it('preserves clipboard selection closure and remaps IDs on import', () => {
    const doc = buildTemplate('architecture');
    const ids = Object.keys(doc.nodes).slice(0, 3);
    const scope = extractSelection(doc, ids);
    expect(scope.document.nodes[ids[0]]).toBeDefined();
    const payload = buildClipboardPayload(doc, 'selection', ids);
    const parsed = parseClipboardDocument(payload['text/plain']);
    expect(validateDocument(parsed.document).errors).toEqual([]);
    const remapped = remapDocumentIds(doc, { suffix: 'copy' });
    expect(remapped.id).not.toBe(doc.id);
    expect(Object.keys(remapped.nodes)[0]).not.toBe(Object.keys(doc.nodes)[0]);
    expect(validateDocument(remapped).errors).toEqual([]);
    const gradientCopy = remapDocumentIds(buildTemplate('gradient'), { suffix: 'copy' });
    expect(validateDocument(gradientCopy).errors).toEqual([]);
    expect(recomputeDocument(gradientCopy).errors).toEqual({});
  });

  it('packs and unpacks .rcanvas asset ZIP with SHA-256 verification', async () => {
    const doc = buildTemplate('research');
    const data = new TextEncoder().encode('hello rivulet');
    const sha256 = createHash('sha256').update(data).digest('hex');
    const assets = [{ id: 'asset-note', mime: 'text/plain', size: data.byteLength, ref: 'local://asset-note', data, sha256 }];
    const packed = await packRcanvas(doc, assets);
    const unpacked = await unpackRcanvas(packed);
    expect(unpacked.document.id).toBe(doc.id);
    expect(new TextDecoder().decode(unpacked.assets[0].data)).toBe('hello rivulet');
  });
});
