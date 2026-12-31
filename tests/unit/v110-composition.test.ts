import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileComposition, compileIntent, recomputeCompositions } from '@rcp/intent';
import { DocumentEngine } from '@rcp/core';
import { validateDocument, type CompositionSource, type Json } from '@rcp/protocol';
import { extractSelection, remapDocumentIds } from '@rcp/clipboard';

const example = () => readFileSync('examples/compositions/06-reactive-shared-basis.yaml', 'utf8');

describe('bounded composition expansion', () => {
  it('charges skipped repetitions and connectors', () => {
    const skipped = { root: { row: { children: [{ repeat: 100, body: { repeat: 100, body: { when: false, rect: { size: 1 } } } }] } } };
    expect(() => compileComposition(skipped, { limits: { maxWork: 100 } })).toThrow(/work operations/);
    const connects = { root: { row: { children: Array.from({ length: 100 }, () => ({ connect: { from: 'a.right', to: 'b.left' } })) } } };
    expect(() => compileComposition(connects, { limits: { maxWork: 30 } })).toThrow(/work operations/);
  });
  it('bounds ordinary containers and values', () => {
    let root: unknown = { rect: { size: 1 } };
    for (let i = 0; i < 50; i++) root = { box: { children: [root] } };
    expect(() => compileComposition({ root })).toThrow(/depth/);
    expect(() => compileComposition({ root: { text: { value: 'x'.repeat(16385) } } })).toThrow(/text exceeds/);
    expect(() => compileComposition({ root: null })).toThrow();
  });
  it('uses stable keys for repeated items and rejects duplicates', () => {
    const make = (items: string[]) => ({ vars: { items }, root: { row: { children: [
      { map: '$items', as: 'item', key: '$item', body: { text: { value: '$item' } } },
    ] } } });
    const a = compileComposition(make(['alpha', 'beta'])).scene;
    const b = compileComposition(make(['beta', 'alpha'])).scene;
    expect(a.elements.length).toBe(b.elements.length);
    expect(() => compileComposition(make(['alpha', 'alpha']))).toThrow(/unique/);
  });
});

describe('editable reactive composition', () => {
  it('persists source, rebuilds on commit, undo, copy and rejects invalid changes atomically', async () => {
    const { document } = await compileIntent(example(), { documentId: 'reactive-test' });
    expect(validateDocument(document).valid).toBe(true);
    const source = document.nodes.diagram.props.compositionSource as unknown as CompositionSource;
    expect(source.bindings).toEqual({ sources: 'sources', targets: 'targets', dir: 'dir' });
    const engine = new DocumentEngine({ validate: d => validateDocument(d).errors, recompute: recomputeCompositions });
    await engine.putInitial(document);
    const tx = (operations: Json[]) => ({ documentId: document.id, baseRevision: engine.readSync(document.id)!.revision,
      actorId: 'local-user', origin: 'user' as const, operations });
    const original = engine.readSync(document.id)!;
    const changed = await engine.commitTransaction(tx([
      { op: 'replace', path: '/variables/sources/value', value: 5 },
      { op: 'replace', path: '/variables/targets/value', value: 4 },
      { op: 'replace', path: '/variables/dir/value', value: 'column' },
    ]));
    expect(changed.status).toBe('committed');
    const after = engine.readSync(document.id)!;
    expect(after.nodes.diagram.props.scene).not.toEqual(original.nodes.diagram.props.scene);
    expect(JSON.stringify(after.nodes.diagram.props.scene)).toContain('J5');
    const rejected = await engine.commitTransaction(tx([{ op: 'replace', path: '/variables/sources/value', value: 9999 }]));
    expect(rejected.status).toBe('rejected');
    expect(engine.readSync(document.id)).toEqual(after);
    expect((await engine.undo(document.id)).status).toBe('committed');
    expect(engine.readSync(document.id)!.nodes.diagram.props.scene).toEqual(original.nodes.diagram.props.scene);
    const copy = remapDocumentIds(JSON.parse(JSON.stringify(after)));
    expect(validateDocument(copy).valid).toBe(true);
    expect(() => recomputeCompositions(copy)).not.toThrow();
    const selection = extractSelection(after, ['diagram']).document;
    expect(selection.nodes.diagram.props.compositionSource).toBeUndefined();
  });
  it('rejects malformed sources on import', async () => {
    const { document } = await compileIntent(example());
    document.nodes.diagram.props.compositionSource = { version: 999 } as Json;
    expect(validateDocument(document).valid).toBe(false);
  });
  it('applies a matrix override to a scoped semantic path', async () => {
    const { document } = await compileIntent(example());
    const source = document.nodes.diagram.props.compositionSource as unknown as CompositionSource;
    const path = Object.keys(source.semanticIds).find(key => source.semanticIds[key] === 'matrix');
    expect(path).toBeTruthy();
    source.dsl.overrides = { [path!]: { rows: 2, cols: 2 } };
    const next = recomputeCompositions(document);
    expect(next.nodes.diagram.props.scene).not.toEqual(document.nodes.diagram.props.scene);
    expect(validateDocument(next).valid).toBe(true);
  });
});
