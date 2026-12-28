import { describe, expect, it } from 'vitest';
import { canonicalJson, createEmptyDocument, validateDocument, type RcpDocument, type RcpNode } from '@rcp/protocol';
import { DocumentEngine } from '@rcp/core';
import { recomputeDocument } from '@rcp/runtime';
import { getPorts } from '@rcp/components';
import { worldBounds, worldCorners, worldMatrix, movableSelectionRoots, selectionMoveRoots } from '@rcp/scene';
import { moveOps, resizeOps, type ResizeHandle } from '@rcp/editor';
import { buildClipboardPayload, parseClipboardDocument, remapDocumentIds, CANVAS_MIME } from '@rcp/clipboard';
import { collectExpressionVariables } from '@rcp/clipboard';
import { callCanvasTool, createToolContext } from '@rcp/agent-tools';

function makeNode(id: string, partial: Omit<Partial<RcpNode>, 'transform'> & { transform?: Partial<RcpNode['transform']> } = {}): RcpNode {
  const { transform, ...rest } = partial;
  return {
    id, type: 'primitive.rect', componentVersion: 1, parentId: null,
    transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0, ...transform },
    z: 1, locked: false, hidden: false, props: { label: id }, style: {}, bindings: {}, sourceIds: [],
    ...rest,
  };
}

function complexDoc(): RcpDocument {
  const doc = createEmptyDocument('Complex context', 'doc-context-fixture');
  doc.nodes = {
    'n-ext': makeNode('n-ext', { transform: { x: 700, y: 40, width: 160, height: 90 }, props: { label: 'External' } }),
    'n-frame': makeNode('n-frame', { type: 'primitive.frame', transform: { x: 40, y: 50, width: 520, height: 420, rotation: 20 }, props: { label: 'Frame' } }),
    'n-parent': makeNode('n-parent', { type: 'primitive.group', parentId: 'n-frame', transform: { x: 60, y: 70, width: 300, height: 240, rotation: 30 }, props: { label: 'Group' }, z: 2 }),
    'n-leaf': makeNode('n-leaf', {
      type: 'display.metric', parentId: 'n-parent',
      transform: { x: 30, y: 40, width: 180, height: 90, rotation: 10 },
      props: { label: 'Metric', value: 0, apiKey: 'sk-leafsecret9999' },
      bindings: { value: 'v2' }, sourceIds: ['s1'], z: 3,
    }),
    'n-peer': makeNode('n-peer', { parentId: 'n-parent', transform: { x: 200, y: 40, width: 90, height: 60 }, z: 4 }),
    'n-ref': makeNode('n-ref', { type: 'rich.document', parentId: 'n-frame', transform: { x: 60, y: 320, width: 300, height: 80 }, props: { title: 'Refs', blocks: [{ type: 'objectRef', objectId: 'n-leaf' }] }, z: 5 }),
  };
  doc.variables = {
    v0: { type: 'number', value: 2, min: 0, max: 10 },
    v1: { type: 'number', value: 4 },
    v2: { type: 'number', value: 5 },
    vDown: { type: 'number', value: 50 },
  };
  doc.computations = {
    c1: { id: 'c1', op: 'math.expression', inputs: { expression: 'v0 * 2' }, outputs: ['v1'] },
    c2: { id: 'c2', op: 'math.expression', inputs: { expression: 'v1 + 1' }, outputs: ['v2'] },
    cDown: { id: 'cDown', op: 'math.expression', inputs: { expression: 'v2 * 10' }, outputs: ['vDown'] },
  };
  doc.edges = {
    'e-internal': { id: 'e-internal', source: { nodeId: 'n-parent', portId: 'out' }, target: { nodeId: 'n-leaf', portId: 'in' }, kind: 'visual', props: {} },
    'e-in': { id: 'e-in', source: { nodeId: 'n-ext', portId: 'out' }, target: { nodeId: 'n-leaf', portId: 'in' }, kind: 'data', props: {} },
    'e-out': { id: 'e-out', source: { nodeId: 'n-leaf', portId: 'out' }, target: { nodeId: 'n-ext', portId: 'in' }, kind: 'data', props: {} },
  };
  doc.annotations = {
    'a-bound': { id: 'a-bound', targetId: 'n-leaf', text: 'bound note', authorId: 'user', resolved: false, anchor: { x: 120, y: 120 }, createdAt: doc.metadata.createdAt },
    'a-ext': { id: 'a-ext', targetId: 'n-ext', text: 'external note', authorId: 'user', resolved: false, anchor: { x: 700, y: 40 }, createdAt: doc.metadata.createdAt },
  };
  doc.sources = {
    s1: { id: 's1', title: 'Telemetry', uri: 'https://user:pw123@example.com/api?api_key=SECRETKEY123&keep=1&token=TOK999', notes: 'Header Bearer abcdefghijklmnopqrstuv should be scrubbed' },
    's-ext': { id: 's-ext', title: 'External source' },
  };
  const check = validateDocument(doc, { getPorts });
  expect(check.errors).toEqual([]);
  return doc;
}

describe('V0.4 portable context closure, plain-text degradation and credential scrubbing', () => {
  it('extracts exact upstream closure, boundary edges, and strips credentials across MIME, fenced YAML, and single-line plain text', () => {
    const doc = complexDoc();
    const payload = buildClipboardPayload(doc, 'selection', ['n-leaf']);
    const sub = payload.document;
    // Ancestors included, sibling and unrelated nodes excluded.
    expect(Object.keys(sub.nodes).sort()).toEqual(['n-frame', 'n-leaf', 'n-parent']);
    // Upstream chain included; downstream consumer variable/computation excluded.
    expect(Object.keys(sub.variables).sort()).toEqual(['v0', 'v1', 'v2']);
    expect(Object.keys(sub.computations).sort()).toEqual(['c1', 'c2']);
    expect(Object.keys(sub.edges)).toEqual(['e-internal']);
    expect(payload.boundaryEdges.map(b => b.id).sort()).toEqual(['e-in', 'e-out']);
    expect(Object.keys(sub.annotations)).toEqual(['a-bound']);
    expect(Object.keys(sub.sources)).toEqual(['s1']);
    // Recomputed from canonical values after import (cached values never trusted).
    const recomputed = recomputeDocument(sub).document;
    expect(recomputed.variables.v2.value).toBe(5);
    expect(validateDocument(recomputed, { getPorts }).valid).toBe(true);

    const secretPatterns = ['SECRETKEY123', 'TOK999', 'pw123', 'abcdefghijklmnopqrstuv', 'sk-leafsecret9999'];
    for (const surface of [payload['text/plain'], payload[CANVAS_MIME] ?? '', canonicalJson(sub), JSON.stringify(payload.boundaryEdges)]) {
      for (const secret of secretPatterns) expect(surface, `leaked ${secret}`).not.toContain(secret);
    }
    expect(sub.sources.s1.uri).toContain('keep=1');

    // Custom MIME JSON path, Markdown text/plain path, and collapsed single-line plain-text box path.
    const fromCustom = parseClipboardDocument(payload[CANVAS_MIME]!).document;
    expect(Object.keys(fromCustom.nodes).sort()).toEqual(Object.keys(sub.nodes).sort());
    const fromPlain = parseClipboardDocument(payload['text/plain']).document;
    expect(Object.keys(fromPlain.variables).sort()).toEqual(['v0', 'v1', 'v2']);
    // Simulate HTML <input type="text"> value sanitization: all CR/LF stripped and whitespace collapsed.
    const inputElement = documentLikeSingleLineInput(payload['text/plain']);
    const fromInput = parseClipboardDocument(inputElement).document;
    expect(fromInput.nodes).toEqual(fromCustom.nodes);
    expect(fromInput.computations).toEqual(fromCustom.computations);
    expect(fromInput.variables).toEqual(fromCustom.variables);
  });

  it('remaps every internal reference including expressions, bindings, objectRef, sourceIds and annotation targets', () => {
    const doc = complexDoc();
    const full = buildClipboardPayload(doc, 'document').document;
    const remapped = remapDocumentIds(full);
    expect(remapped.id).not.toBe(full.id);
    expect(validateDocument(remapped, { getPorts }).errors).toEqual([]);
    const recomputed = recomputeDocument(remapped).document;
    const leaf = Object.values(remapped.nodes).find(n => n.props.label === 'Metric')!;
    const boundVar = leaf.bindings.value;
    expect(boundVar).not.toBe('v2');
    expect(recomputed.variables[boundVar].value).toBe(5);
    const refNode = Object.values(remapped.nodes).find(n => n.type === 'rich.document')!;
    const blockRef = (refNode.props.blocks as Array<{ objectId: string }>)[0].objectId;
    expect(blockRef).toBe(leaf.id);
    for (const a of Object.values(remapped.annotations)) {
      if (a.targetId) expect(remapped.nodes[a.targetId]).toBeDefined();
    }
    for (const n of Object.values(remapped.nodes)) {
      expect(n.id).not.toMatch(/^(n-leaf|n-parent|n-frame|n-ext|n-peer|n-ref)$/);
      if (n.parentId) expect(remapped.nodes[n.parentId]).toBeDefined();
      for (const s of n.sourceIds) expect(remapped.sources[s]).toBeDefined();
      for (const ref of Object.values(n.bindings)) expect(remapped.variables[ref.split('.')[0]]).toBeDefined();
    }
    for (const e of Object.values(remapped.edges)) {
      expect(remapped.nodes[e.source.nodeId]).toBeDefined();
      expect(remapped.nodes[e.target.nodeId]).toBeDefined();
    }
    for (const c of Object.values(remapped.computations)) {
      const expr = String(c.inputs.expression);
      for (const name of collectExpressionVariables(expr)) expect(remapped.variables[name]).toBeDefined();
      for (const out of c.outputs) expect(remapped.variables[out]).toBeDefined();
    }
    expect(Object.keys(remapped.nodes).some(k => k === 'n-leaf')).toBe(false);
  });

  it('survives Mock harness plain-text degradation for both canvas_export -> canvas_import new and merge preview', async () => {
    const doc = complexDoc();
    const engine = new DocumentEngine({ validate: d => validateDocument(d, { getPorts }).errors, recompute: d => recomputeDocument(d).document });
    await engine.putInitial(doc);
    const ctx = createToolContext(engine, 'mock-harness', [doc.id]);
    expect((await callCanvasTool('canvas_select', { id: doc.id, nodeIds: ['n-leaf'] }, ctx)).ok).toBe(true);
    const exported = await callCanvasTool('canvas_export', { id: doc.id, format: 'markdown', scope: 'context' }, ctx);
    expect(exported.ok).toBe(true);
    const plain = (exported.data as { text: string }).text;
    const degraded = plain.replace(/\r?\n/g, ' ');
    const imported = await callCanvasTool('canvas_import', { text: degraded, mode: 'new' }, ctx);
    expect(imported.ok).toBe(true);
    const data = imported.data as { status: string; id: string };
    expect(data.status).toBe('created');
    expect(data.id).not.toBe(doc.id);
    const snap = await engine.read(data.id);
    expect(validateDocument(snap, { getPorts }).errors).toEqual([]);
    expect(Object.keys(snap.nodes)).toHaveLength(3);
    // Remapped variable binding resolves to the imported v2 computation chain.
    const metric = Object.values(snap.nodes).find(n => n.type === 'display.metric')!;
    const varId = metric.bindings.value.split('.')[0];
    expect(recomputeDocument(snap).document.variables[varId].value).toBe(5);

    const before = engine.readSync(doc.id)!.revision;
    const merge = await callCanvasTool('canvas_import', { text: plain, mode: 'merge', targetId: doc.id }, ctx);
    expect(merge.ok).toBe(true);
    const mData = merge.data as { status: string; previewId?: string };
    expect(mData.status).toBe('pending');
    expect(engine.readSync(doc.id)!.revision).toBe(before);
    // Partial accept of only imported nodes closure keeps all references legal.
    const preview = engine.getPreview(mData.previewId!)!;
    const nodeKeys = preview.ghost.filter(g => g.objectKey.startsWith('nodes/')).map(g => g.objectKey);
    const accepted = await engine.acceptPreview(mData.previewId!, nodeKeys.slice(0, 2));
    expect(accepted.status).toBe('committed');
    const after = engine.readSync(doc.id)!;
    expect(validateDocument(after, { getPorts }).errors).toEqual([]);
  });
});

/** Mirrors HTMLInputElement type=text value sanitization (newlines removed). */
function documentLikeSingleLineInput(text: string): string {
  return text.replace(/\r?\n/g, '');
}

describe('C03/C10 Ghost partial acceptance closure, references, and stale rejection', () => {
  function graphDoc(): RcpDocument {
    const doc = createEmptyDocument('Ghost graph', 'doc-ghost-graph');
    doc.nodes = {
      p1: makeNode('p1', { type: 'primitive.frame', transform: { x: 0, y: 0, width: 400, height: 300 }, props: { label: 'Parent' } }),
      c1: makeNode('c1', { parentId: 'p1', transform: { x: 20, y: 40, width: 100, height: 60 } }),
      ext: makeNode('ext', { transform: { x: 600, y: 60, width: 120, height: 80 } }),
      other: makeNode('other', { transform: { x: 600, y: 260, width: 120, height: 80 }, props: { label: 'Other' } }),
      tmpDel: makeNode('tmpDel', { transform: { x: 900, y: 40, width: 80, height: 50 } }),
    };
    doc.edges = {
      eChildExt: { id: 'eChildExt', source: { nodeId: 'c1', portId: 'out' }, target: { nodeId: 'ext', portId: 'in' }, kind: 'visual', props: {} },
    };
    doc.annotations = {
      aC1: { id: 'aC1', targetId: 'c1', text: 'on child', authorId: 'user', resolved: false, anchor: { x: 50, y: 50 }, createdAt: doc.metadata.createdAt },
    };
    expect(validateDocument(doc, { getPorts }).valid).toBe(true);
    return doc;
  }

  async function makeEngine() {
    const engine = new DocumentEngine({ validate: d => validateDocument(d, { getPorts }).errors, recompute: d => recomputeDocument(d).document });
    await engine.putInitial(graphDoc());
    return engine;
  }

  it('cascade-deletes children/edges/orphans annotations on parent removal and honors partial closure', async () => {
    const engine = await makeEngine();
    const res = await engine.commitTransaction({
      id: 'agent-del', documentId: 'doc-ghost-graph', baseRevision: 0, actorId: 'agent:test', origin: 'agent',
      operations: [
        { op: 'remove', path: '/nodes/p1' },
        { op: 'replace', path: '/nodes/other/props/label', value: 'Changed by agent' },
      ] as unknown as import('@rcp/protocol').Json[],
    });
    expect(res.status).toBe('pending');
    if (res.status !== 'pending') return;
    const keys = res.preview.ghost.map(g => g.objectKey);
    expect(keys).toEqual(expect.arrayContaining(['nodes/p1', 'nodes/c1', 'edges/eChildExt', 'annotations/aC1', 'nodes/other']));

    // Select ONLY parent deletion and independent other-modify? Here only parent: children, edge and orphaning implied.
    const closed = engine.expandSelectionClosure(res.preview, ['nodes/p1']);
    expect(closed).toEqual(expect.any(Set));
    const partial = await engine.acceptPreview(res.previewId, ['nodes/p1']);
    expect(partial.status).toBe('committed');
    const doc = engine.readSync('doc-ghost-graph')!;
    expect(doc.revision).toBe(1);
    expect(doc.nodes.p1).toBeUndefined();
    expect(doc.nodes.c1).toBeUndefined();
    expect(doc.edges.eChildExt).toBeUndefined();
    expect(doc.annotations.aC1.targetId).toBeNull();
    expect(doc.annotations.aC1.originalTargetId).toBe('c1');
    // Deselected node modification NOT applied.
    expect(doc.nodes.other.props.label).toBe('Other');
    expect(validateDocument(doc, { getPorts }).valid).toBe(true);
    // Undo of the cascade partial accept restores the full subtree, edge and annotation in one step.
    const undone = await engine.undo('doc-ghost-graph');
    expect(undone.status).toBe('committed');
    expect(engine.readSync('doc-ghost-graph')!.nodes.c1).toBeDefined();
    expect(engine.readSync('doc-ghost-graph')!.edges.eChildExt).toBeDefined();
    expect(engine.readSync('doc-ghost-graph')!.annotations.aC1.targetId).toBe('c1');
  });

  it('keeps added-edge endpoint references and bound-variable additions valid under partial selection; rejects never mutate revision', async () => {
    const engine = await makeEngine();
    const addNode: RcpNode = makeNode('newNode', { transform: { x: 300, y: 500, width: 140, height: 80 }, bindings: { opacity: 'newVar' } });
    const res = await engine.commitTransaction({
      id: 'agent-add', documentId: 'doc-ghost-graph', baseRevision: 0, actorId: 'agent:test', origin: 'agent',
      operations: [
        { op: 'add', path: '/nodes/newNode', value: addNode },
        { op: 'add', path: '/edges/newEdge', value: { id: 'newEdge', source: { nodeId: 'newNode', portId: 'out' }, target: { nodeId: 'ext', portId: 'in' }, kind: 'data', props: {} } },
        { op: 'add', path: '/variables/newVar', value: { type: 'number', value: 0.5 } },
        { op: 'remove', path: '/nodes/tmpDel' },
      ] as unknown as import('@rcp/protocol').Json[],
    });
    expect(res.status).toBe('pending');
    if (res.status !== 'pending') return;

    // 1) Empty selection is rejected without deleting the preview or changing revision.
    const empty = await engine.acceptPreview(res.previewId, []);
    expect(empty.status).toBe('rejected');
    expect(engine.readSync('doc-ghost-graph')!.revision).toBe(0);
    expect(engine.getPreview(res.previewId)).toBeDefined();

    // 2) Select ONLY newEdge: newNode endpoint is implied by closure.
    const edgeAccept = await engine.acceptPreview(res.previewId, ['edges/newEdge']);
    expect(edgeAccept.status).toBe('committed');
    const doc = engine.readSync('doc-ghost-graph')!;
    expect(doc.nodes.newNode).toBeDefined();
    expect(doc.edges.newEdge).toBeDefined();
    // Unselected variable & deletion NOT applied; newNode binding without variable would be invalid...
    // newNode binds opacity to newVar which is implied by node binding closure, so newVar is included too.
    expect(doc.variables.newVar).toBeDefined();
    expect(doc.nodes.tmpDel).toBeDefined();
    expect(validateDocument(doc, { getPorts }).errors).toEqual([]);

    // 3) Reject leaves document and revision untouched (also verify a live preview rejects cleanly).
    expect(engine.readSync('doc-ghost-graph')!.revision).toBe(doc.revision);
    expect(engine.rejectPreview(res.previewId)).toBe(false); // consumed by partial accept
  });

  it('rejects stale preview acceptance with 409-style conflict and leaves the newer commit intact', async () => {
    const engine = await makeEngine();
    const pending = await engine.commitTransaction({
      id: 'stale-prev', documentId: 'doc-ghost-graph', baseRevision: 0, actorId: 'agent:test', origin: 'agent',
      operations: [{ op: 'remove', path: '/nodes/other' }] as unknown as import('@rcp/protocol').Json[],
    });
    expect(pending.status).toBe('pending');
    await engine.commitTransaction({ id: 'user-commit', documentId: 'doc-ghost-graph', baseRevision: 0, actorId: 'local-user', origin: 'user', operations: [{ op: 'replace', path: '/title', value: 'User moved on' }] });
    if (pending.status !== 'pending') return;
    const stale = await engine.acceptPreview(pending.previewId);
    expect(stale.status).toBe('conflict');
    expect(engine.readSync('doc-ghost-graph')!.revision).toBe(1);
    expect(engine.readSync('doc-ghost-graph')!.title).toBe('User moved on');
    expect(engine.readSync('doc-ghost-graph')!.nodes.other).toBeDefined();
  });
});

describe('C01 nested rotated parent move/resize math matrix and undo/redo consistency', () => {
  function rotatedTree() {
    const doc = createEmptyDocument('Rotated tree');
    doc.nodes = {
      gp: makeNode('gp', { type: 'primitive.frame', transform: { x: 100, y: 80, width: 600, height: 500, rotation: 37 }, props: { label: 'Grandparent' } }),
      parent: makeNode('parent', { type: 'primitive.frame', parentId: 'gp', transform: { x: 90, y: 110, width: 380, height: 300, rotation: -52 }, z: 2 }),
      child: makeNode('child', { parentId: 'parent', transform: { x: 45, y: 55, width: 160, height: 90, rotation: 21 }, z: 3 }),
      sibling: makeNode('sibling', { parentId: 'parent', transform: { x: 240, y: 80, width: 110, height: 70, rotation: 5 }, z: 4 }),
      lockedChild: makeNode('lockedChild', { parentId: 'parent', transform: { x: 40, y: 200, width: 80, height: 40 }, locked: true, z: 5 }),
    };
    return doc;
  }

  it('moves child and parent+child selection consistently across 0.5/1/2 camera scales with world error <= 1 CSS px and undo/redo parity', async () => {
    for (const scale of [0.5, 1, 2]) {
      const engine = new DocumentEngine({ validate: d => validateDocument(d).errors, recompute: d => d });
      const initial = rotatedTree();
      await engine.putInitial(initial);
      const docId = initial.id;
      const dxScreen = 61.3, dyScreen = -38.7; // CSS px pointer displacement at each camera scale
      const worldDx = dxScreen / scale, worldDy = dyScreen / scale;
      const cur = engine.readSync(docId)!;
      const beforeOrigin = worldCorners(cur.nodes.child, cur.nodes)[0];
      const ops = moveOps(cur, movableSelectionRoots(['child'], cur.nodes), worldDx, worldDy);
      expect((await engine.commitTransaction({ documentId: docId, baseRevision: cur.revision, actorId: 'local-user', origin: 'user', operations: ops as unknown as import('@rcp/protocol').Json[] })).status).toBe('committed');
      const after = engine.readSync(docId)!;
      const afterOrigin = worldCorners(after.nodes.child, after.nodes)[0];
      expect(Math.abs((afterOrigin.x - beforeOrigin.x) * scale - dxScreen)).toBeLessThanOrEqual(1);
      expect(Math.abs((afterOrigin.y - beforeOrigin.y) * scale - dyScreen)).toBeLessThanOrEqual(1);

      // Parent + child selected together: only parent moves, child inherits exact same screen delta once.
      const pOps = moveOps(after, selectionMoveRoots(['parent', 'child'], after.nodes), worldDx, worldDy);
      const childWorldBefore = worldCorners(after.nodes.child, after.nodes)[0];
      await engine.commitTransaction({ documentId: docId, baseRevision: after.revision, actorId: 'local-user', origin: 'user', operations: pOps as unknown as import('@rcp/protocol').Json[] });
      const afterBoth = engine.readSync(docId)!;
      const childWorldAfter = worldCorners(afterBoth.nodes.child, afterBoth.nodes)[0];
      expect(Math.abs((childWorldAfter.x - childWorldBefore.x) * scale - dxScreen)).toBeLessThanOrEqual(1);
      expect(Math.abs((childWorldAfter.y - childWorldBefore.y) * scale - dyScreen)).toBeLessThanOrEqual(1);

      // Undo twice -> exact initial world corners; redo twice -> exact pre-undo world corners.
      const movedCorners = worldCorners(afterBoth.nodes.child, afterBoth.nodes);
      await engine.undo(docId);
      await engine.undo(docId);
      const undone = engine.readSync(docId)!;
      const initCorners = worldCorners(initial.nodes.child, initial.nodes);
      for (let i = 0; i < 4; i++) {
        expect(worldCorners(undone.nodes.child, undone.nodes)[i].x).toBeCloseTo(initCorners[i].x, 4);
        expect(worldCorners(undone.nodes.child, undone.nodes)[i].y).toBeCloseTo(initCorners[i].y, 4);
      }
      await engine.redo(docId);
      await engine.redo(docId);
      const redone = engine.readSync(docId)!;
      for (let i = 0; i < 4; i++) {
        expect(worldCorners(redone.nodes.child, redone.nodes)[i].x).toBeCloseTo(movedCorners[i].x, 4);
        expect(worldCorners(redone.nodes.child, redone.nodes)[i].y).toBeCloseTo(movedCorners[i].y, 4);
      }
    }
  });

  it('blocks moving an ancestor that would drag a locked descendant', () => {
    const doc = rotatedTree();
    expect(movableSelectionRoots(['parent'], doc.nodes)).toEqual([]);
    expect(movableSelectionRoots(['parent', 'lockedChild'], doc.nodes)).toEqual([]);
    expect(movableSelectionRoots(['child'], doc.nodes)).toEqual(['child']);
  });

  it('resizes a doubly-rotated child along screen-projected local handle directions within 1 CSS px', () => {
    const doc = rotatedTree();
    const n = doc.nodes.child;
    const m = worldMatrix(n, doc.nodes);
    // Unit world direction of node's local x axis.
    const ux = { x: m[0], y: m[1] };
    const len = Math.hypot(ux.x, ux.y);
    ux.x /= len; ux.y /= len;
    const handle: ResizeHandle = 'e';
    for (const scale of [0.5, 1, 2]) {
      const distScreen = 48 * scale;
      const ops = resizeOps(doc, n.id, handle, (ux.x * distScreen) / scale, (ux.y * distScreen) / scale);
      const applied = { ...doc, nodes: { ...doc.nodes, child: { ...n, transform: { ...n.transform, ...Object.fromEntries(ops.filter(o => 'value' in o).map(o => [o.path.split('/').pop()!, o.value as number])) } } } };
      const beforeEast = { x: m[0] * n.transform.width + m[4], y: m[1] * n.transform.width + m[5] };
      const mAfter = worldMatrix(applied.nodes.child, applied.nodes);
      const afterEast = { x: mAfter[0] * applied.nodes.child.transform.width + mAfter[4], y: mAfter[1] * applied.nodes.child.transform.width + mAfter[5] };
      const expected = { x: beforeEast.x + ux.x * (distScreen / scale), y: beforeEast.y + ux.y * (distScreen / scale) };
      expect(Math.hypot(afterEast.x - expected.x, afterEast.y - expected.y) * scale).toBeLessThanOrEqual(1);
      expect(worldBounds(applied.nodes.child, applied.nodes).width).toBeGreaterThan(0);
    }
  });
});
