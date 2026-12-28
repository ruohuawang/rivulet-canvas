import { describe, expect, it } from 'vitest';
import { createEmptyDocument, validateDocument, type Json, type PatchOperation, type RcpNode } from '@rcp/protocol';
import { applyPatchOperations, DocumentEngine, expandCascadeOperations } from '@rcp/core';
import { recomputeDocument } from '@rcp/runtime';
import { buildTemplate } from '@rcp/components';
import { localToWorld, selectionMoveRoots, worldDeltaToParentLocal } from '@rcp/scene';

function engine() {
  return new DocumentEngine({
    validate: doc => validateDocument(doc).errors,
    recompute: doc => recomputeDocument(doc).document,
  });
}

describe('DocumentEngine transactions', () => {
  it('commits user ops, increments revision, tracks events and undo/redo', async () => {
    const e = engine();
    const doc = createEmptyDocument('T');
    doc.nodes['n-1'] = {
      id: 'n-1', type: 'primitive.rect', componentVersion: 1, parentId: null,
      transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
      z: 1, locked: false, hidden: false, props: { label: 'A' }, style: {}, bindings: {}, sourceIds: [],
    };
    await e.putInitial(doc);
    const ops: PatchOperation[] = [{ op: 'replace', path: '/nodes/n-1/transform/x', value: 42 }];
    const r = await e.commitTransaction({ documentId: doc.id, baseRevision: 0, actorId: 'u1', origin: 'user', operations: ops as unknown as Json[] });
    expect(r.status).toBe('committed');
    expect((await e.read(doc.id)).nodes['n-1'].transform.x).toBe(42);
    expect(e.getEvents(doc.id).events).toHaveLength(1);
    expect((await e.undo(doc.id)).status).toBe('committed');
    expect((await e.read(doc.id)).nodes['n-1'].transform.x).toBe(0);
    expect((await e.redo(doc.id)).status).toBe('committed');
    expect((await e.read(doc.id)).nodes['n-1'].transform.x).toBe(42);
  });

  it('rejects stale revisions without silent loss', async () => {
    const e = engine();
    const doc = createEmptyDocument('rev');
    await e.putInitial(doc);
    const ops: PatchOperation[] = [{ op: 'replace', path: '/title', value: 'First' }];
    expect((await e.commitTransaction({ documentId: doc.id, baseRevision: 0, actorId: 'u1', origin: 'user', operations: ops as unknown as Json[] })).status).toBe('committed');
    const stale = await e.commitTransaction({ documentId: doc.id, baseRevision: 0, actorId: 'agent:1', origin: 'agent', operations: [{ op: 'replace', path: '/title', value: 'Stale' }] });
    expect(stale.status).toBe('conflict');
    expect((await e.read(doc.id)).title).toBe('First');
  });

  it('protects locked nodes and cascades deletions atomically', async () => {
    const e = engine();
    const doc = buildTemplate('architecture');
    await e.putInitial(doc);
    const locked = Object.values(doc.nodes).find(n => n.locked)!;
    const lockedRes = await e.commitTransaction({
      documentId: doc.id, baseRevision: doc.revision, actorId: 'agent:1', origin: 'agent',
      operations: [{ op: 'replace', path: `/nodes/${locked.id}/transform/x`, value: 999 }],
    });
    expect(lockedRes.status).toBe('rejected');
    if (lockedRes.status === 'rejected') expect(lockedRes.code).toBe('LOCKED_OBJECT');

    const target = Object.values(doc.nodes).find(n => !n.locked && Object.values(doc.edges).some(edge => edge.source.nodeId === n.id))!;
    const expanded = expandCascadeOperations(doc, [{ op: 'remove', path: `/nodes/${target.id}` }]);
    expect(expanded.some(o => o.op === 'remove' && o.path.startsWith('/edges/'))).toBe(true);
    const res = await e.commitTransaction({
      documentId: doc.id, baseRevision: doc.revision, actorId: 'u1', origin: 'user',
      operations: [{ op: 'remove', path: `/nodes/${target.id}` }],
    });
    expect(res.status).toBe('committed');
    const after = await e.read(doc.id);
    expect(after.nodes[target.id]).toBeUndefined();
    expect(Object.values(after.edges).some(edge => edge.source.nodeId === target.id)).toBe(false);
  });

  it('moves rotated nested selections in world space and supports undo/redo', async () => {
    const e = engine();
    const doc = createEmptyDocument('nested-move');
    const makeNode = (id: string, parentId: string | null, x: number, y: number, rotation: number): RcpNode => ({
      id, type: 'primitive.rect', componentVersion: 1, parentId,
      transform: { x, y, width: 100, height: 60, rotation },
      z: 1, locked: false, hidden: false, props: {}, style: {}, bindings: {}, sourceIds: [],
    });
    doc.nodes.root = makeNode('root', null, 50, 40, 37);
    doc.nodes.child = makeNode('child', 'root', 24, 18, -23);
    doc.nodes.grandchild = makeNode('grandchild', 'child', 8, 12, 11);
    const origin = (id: string, nodes: Record<string, RcpNode>) => localToWorld(nodes[id], nodes, { x: 0, y: 0 });
    const ids = ['root', 'child', 'grandchild'];
    const original = Object.fromEntries(ids.map(id => [id, origin(id, doc.nodes)]));
    await e.putInitial(doc);

    const moveSelected = selectionMoveRoots(['child', 'root'], doc.nodes);
    expect(moveSelected).toEqual(['root']);
    const parentDelta = worldDeltaToParentLocal(doc.nodes.root.parentId, doc.nodes, 13, -7);
    const parentMove: PatchOperation[] = [
      { op: 'replace', path: '/nodes/root/transform/x', value: doc.nodes.root.transform.x + parentDelta.x },
      { op: 'replace', path: '/nodes/root/transform/y', value: doc.nodes.root.transform.y + parentDelta.y },
    ];
    expect((await e.commitTransaction({ documentId: doc.id, baseRevision: 0, actorId: 'local-user', origin: 'user', operations: parentMove as unknown as Json[] })).status).toBe('committed');
    let current = await e.read(doc.id);
    for (const id of ids) {
      expect(origin(id, current.nodes).x).toBeCloseTo(original[id].x + 13, 6);
      expect(origin(id, current.nodes).y).toBeCloseTo(original[id].y - 7, 6);
    }
    expect((await e.undo(doc.id)).status).toBe('committed');
    current = await e.read(doc.id);
    for (const id of ids) expect(origin(id, current.nodes)).toEqual(original[id]);
    expect((await e.redo(doc.id)).status).toBe('committed');
    current = await e.read(doc.id);

    const childBefore = origin('child', current.nodes);
    const grandchildBefore = origin('grandchild', current.nodes);
    const childDelta = worldDeltaToParentLocal(current.nodes.child.parentId, current.nodes, -5, 9);
    const childMove: PatchOperation[] = [
      { op: 'replace', path: '/nodes/child/transform/x', value: current.nodes.child.transform.x + childDelta.x },
      { op: 'replace', path: '/nodes/child/transform/y', value: current.nodes.child.transform.y + childDelta.y },
    ];
    expect((await e.commitTransaction({ documentId: doc.id, baseRevision: current.revision, actorId: 'local-user', origin: 'user', operations: childMove as unknown as Json[] })).status).toBe('committed');
    current = await e.read(doc.id);
    expect(origin('child', current.nodes).x).toBeCloseTo(childBefore.x - 5, 6);
    expect(origin('child', current.nodes).y).toBeCloseTo(childBefore.y + 9, 6);
    expect(origin('grandchild', current.nodes).x).toBeCloseTo(grandchildBefore.x - 5, 6);
    expect(origin('grandchild', current.nodes).y).toBeCloseTo(grandchildBefore.y + 9, 6);
    expect((await e.undo(doc.id)).status).toBe('committed');
    expect((await e.redo(doc.id)).status).toBe('committed');
  });

  it('orphaned annotations retain their original spatial anchor when a target is deleted', async () => {
    const e = engine();
    const doc = buildTemplate('gradient');
    doc.nodes.target = {
      id: 'target', type: 'primitive.rect', componentVersion: 1, parentId: null,
      transform: { x: 20, y: 30, width: 80, height: 40, rotation: 0 },
      z: 10, locked: false, hidden: false, props: {}, style: {}, bindings: {}, sourceIds: [],
    };
    doc.annotations.note = {
      id: 'note', targetId: 'target', text: 'Keep this location', authorId: 'tester', resolved: false,
      anchor: { x: 123.5, y: 456.25 }, createdAt: '2026-12-25T00:00:00.000Z',
    };
    await e.putInitial(doc);
    const result = await e.commitTransaction({
      documentId: doc.id, baseRevision: 0, actorId: 'local-user', origin: 'user',
      operations: [{ op: 'remove', path: '/nodes/target' }],
    });
    expect(result.status).toBe('committed');
    const orphan = (await e.read(doc.id)).annotations.note;
    expect(orphan.targetId).toBeNull();
    expect(orphan.originalTargetId).toBe('target');
    expect(orphan.anchor).toEqual({ x: 123.5, y: 456.25 });
  });

  it('computes ghost candidates from full operations and preserves the base on rejection', async () => {
    const e = engine();
    const doc = buildTemplate('gradient');
    for (let i = 0; i < 11; i++) {
      const id = `ghost-${i}`;
      doc.nodes[id] = {
        id, type: 'primitive.rect', componentVersion: 1, parentId: null,
        transform: { x: i * 120, y: 20, width: 80, height: 40, rotation: 0 },
        z: 20 + i, locked: false, hidden: false, props: {}, style: {}, bindings: {}, sourceIds: [],
      };
    }
    await e.putInitial(doc);
    const changes: PatchOperation[] = Object.values(doc.nodes).slice(0, 11).map(node => ({
      op: 'replace', path: `/nodes/${node.id}/transform/x`, value: node.transform.x + 35,
    }));
    const proposal = await e.commitTransaction({
      documentId: doc.id, baseRevision: 0, actorId: 'agent:geometry', origin: 'agent', operations: changes as unknown as Json[],
    });
    expect(proposal.status).toBe('pending');
    if (proposal.status !== 'pending') return;
    const candidate = applyPatchOperations(doc, proposal.preview.operations as unknown as Json[]).document;
    for (const node of Object.values(doc.nodes).slice(0, 11)) {
      expect(candidate.nodes[node.id].transform.x).toBe(node.transform.x + 35);
      expect(proposal.preview.ghost.some(g => g.objectKey === `nodes/${node.id}` && (g.after as unknown as RcpNode).transform.x === node.transform.x + 35)).toBe(true);
    }
    expect((await e.acceptPreview(proposal.previewId)).status).toBe('committed');
    const accepted = await e.read(doc.id);
    for (const node of Object.values(doc.nodes).slice(0, 11)) {
      expect(accepted.nodes[node.id].transform.x).toBe(candidate.nodes[node.id].transform.x);
    }

    const rejectedProposal = await e.commitTransaction({
      documentId: doc.id, baseRevision: accepted.revision, actorId: 'agent:geometry', origin: 'agent',
      operations: Object.values(accepted.nodes).slice(0, 11).map(node => ({
        op: 'replace', path: `/nodes/${node.id}/transform/y`, value: node.transform.y + 18,
      })) as unknown as Json[],
    });
    expect(rejectedProposal.status).toBe('pending');
    if (rejectedProposal.status !== 'pending') return;
    expect(e.rejectPreview(rejectedProposal.previewId)).toBe(true);
    expect(await e.read(doc.id)).toEqual(accepted);
  });

  it('routes sensitive agent edits to Ghost Edit preview and supports partial acceptance', async () => {
    const e = engine();
    const doc = buildTemplate('gradient');
    await e.putInitial(doc);
    const varId = Object.keys(doc.variables)[0];
    const initial = doc.variables[varId].value;
    const res = await e.commitTransaction({
      documentId: doc.id, baseRevision: doc.revision, actorId: 'agent:1', origin: 'agent',
      operations: [
        { op: 'replace', path: `/variables/${varId}/value`, value: 1 },
        { op: 'replace', path: '/title', value: 'Agent renamed' },
      ],
    });
    expect(res.status).toBe('pending');
    if (res.status !== 'pending') return;
    expect(res.preview.ghost.length).toBeGreaterThanOrEqual(1);
    expect((await e.read(doc.id)).variables[varId].value).toBe(initial);
    const accept = await e.acceptPreview(res.previewId, ['title']);
    expect(accept.status).toBe('committed');
    const after = await e.read(doc.id);
    expect(after.title).toBe('Agent renamed');
    expect(after.variables[varId].value).toBe(initial);
  });

  it('rejects acceptance of an expired ghost preview after the document changes', async () => {
    const e = engine();
    const doc = buildTemplate('gradient');
    await e.putInitial(doc);
    const varId = Object.keys(doc.variables)[0];
    const original = doc.variables[varId].value;
    const proposal = await e.commitTransaction({
      documentId: doc.id, baseRevision: 0, actorId: 'agent:1', origin: 'agent',
      operations: [{ op: 'replace', path: `/variables/${varId}/value`, value: 0.5 }],
    });
    expect(proposal.status).toBe('pending');
    if (proposal.status !== 'pending') return;
    const userEdit = await e.commitTransaction({
      documentId: doc.id, baseRevision: 0, actorId: 'local-user', origin: 'user',
      operations: [{ op: 'replace', path: '/title', value: 'Kept user edit' }],
    });
    expect(userEdit.status).toBe('committed');
    const accept = await e.acceptPreview(proposal.previewId);
    expect(accept.status).toBe('conflict');
    const after = await e.read(doc.id);
    expect(after.title).toBe('Kept user edit');
    expect(after.variables[varId].value).toBe(original);
  });
});
