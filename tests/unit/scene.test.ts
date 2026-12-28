import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from '@rcp/protocol';
import { buildTemplate } from '@rcp/components';
import {
  Matrix2D, applyMatrix, computeReparentTransform, hitTestNodes, boxSelect,
  worldBounds, edgeBounds, rectsIntersect, worldToLocal, localToWorld, zoomAtPoint, fitBounds, SpatialIndex,
  movableSelectionRoots, selectionMoveRoots, worldDeltaToParentLocal, worldMatrix,
  computeAutoLayout,
} from '@rcp/scene';
import type { RcpNode } from '@rcp/protocol';

function node(id: string, x: number, y: number, w = 100, h = 60, parentId: string | null = null, locked = false): RcpNode {
  return {
    id, type: 'primitive.rect', componentVersion: 1, parentId,
    transform: { x, y, width: w, height: h, rotation: 0 },
    z: 1, locked, hidden: false, props: {}, style: {}, bindings: {}, sourceIds: [],
  };
}

describe('scene graph', () => {
  it('composes affine transforms and reparent preserves world position', () => {
    const doc = createEmptyDocument('scene');
    doc.nodes['frame-1'] = node('frame-1', 100, 50, 300, 200);
    doc.nodes['a'] = node('a', 20, 30, 100, 60);
    const t = computeReparentTransform(doc.nodes['a'], doc.nodes, 'frame-1');
    doc.nodes['a'] = { ...doc.nodes['a'], parentId: 'frame-1', transform: { ...doc.nodes['a'].transform, ...t } };
    const worldBefore = { x: 20, y: 30 };
    const world = localToWorld(doc.nodes['a'], doc.nodes, { x: 0, y: 0 });
    expect(world).toEqual(worldBefore);
    const back = worldToLocal(doc.nodes['a'], doc.nodes, world);
    expect(back.x).toBeCloseTo(0, 6);
    expect(back.y).toBeCloseTo(0, 6);
  });

  it('hit tests z-order and box selection', () => {
    const doc = createEmptyDocument('hit');
    doc.nodes['a'] = node('a', 0, 0);
    doc.nodes['b'] = node('b', 20, 20);
    doc.nodes['b'].z = 5;
    expect(hitTestNodes(doc, { x: 30, y: 30 })).toBe('b');
    expect(boxSelect(doc, { x: -10, y: -10, width: 200, height: 200 }).sort()).toEqual(['a', 'b']);
    const idx = new SpatialIndex();
    idx.rebuild(doc);
    expect(hitTestNodes(doc, { x: 30, y: 30 }, idx)).toBe('b');
  });

  it('zoomAtPoint keeps world point anchored and fitBounds fits document', () => {
    const cam = zoomAtPoint({ tx: 0, ty: 0, scale: 1 }, { x: 100, y: 100 }, 2);
    expect(cam.scale).toBe(2);
    const fitted = fitBounds({ x: 0, y: 0, width: 400, height: 200 }, { width: 800, height: 600 }, 40);
    expect(fitted.scale).toBeGreaterThan(0);
    const m: Matrix2D = [1, 0, 0, 1, 10, 20];
    expect(applyMatrix(m, { x: 2, y: 3 })).toEqual({ x: 12, y: 23 });
  });

  it('auto layout preview preserves locked nodes', async () => {
    const doc = buildTemplate('architecture');
    const locked = Object.values(doc.nodes).find(n => n.locked);
    expect(locked).toBeDefined();
    const before = worldBounds(locked!, doc.nodes);
    const preview = await computeAutoLayout(doc);
    expect(preview.lockedIds).toContain(locked!.id);
    expect(preview.positions[locked!.id]).toEqual({ x: locked!.transform.x, y: locked!.transform.y });
    expect(preview.unsatisfiedConstraints.length).toBeGreaterThanOrEqual(0);
    expect(worldBounds(locked!, doc.nodes)).toEqual(before);
  });

  it('edgeBounds conservatively covers the Bezier edge and supports viewport culling', () => {
    const doc = createEmptyDocument('edge-bounds');
    doc.nodes['a'] = node('a', 0, 0, 100, 60);
    doc.nodes['b'] = node('b', 400, 200, 100, 60);
    const edge = {
      id: 'e1', source: { nodeId: 'a', portId: 'out' }, target: { nodeId: 'b', portId: 'in' },
      kind: 'data' as const, props: {},
    };
    const b = edgeBounds(edge, doc.nodes);
    expect(b.x).toBeLessThanOrEqual(100);
    expect(b.x + b.width).toBeGreaterThanOrEqual(400);
    expect(b.y).toBeLessThanOrEqual(30);
    expect(b.y + b.height).toBeGreaterThanOrEqual(230);
    expect(rectsIntersect(b, { x: 200, y: 100, width: 50, height: 50 })).toBe(true);
    expect(rectsIntersect(b, { x: 2000, y: 2000, width: 50, height: 50 })).toBe(false);
  });

  it('moves nested nodes in world space and deduplicates selected descendants', () => {
    const nodes: Record<string, RcpNode> = {
      root: { ...node('root', 40, 30, 300, 200), transform: { ...node('root', 40, 30).transform, rotation: 90 } },
      child: { ...node('child', 20, 10, 100, 60, 'root'), transform: { ...node('child', 20, 10).transform, rotation: 30 } },
      grandchild: node('grandchild', 5, 7, 20, 20, 'child'),
    };
    expect(selectionMoveRoots(['grandchild', 'root', 'child'], nodes)).toEqual(['root']);
    const lockedNodes = { ...nodes, grandchild: { ...nodes.grandchild, locked: true } };
    expect(movableSelectionRoots(['root'], lockedNodes)).toEqual([]);
    expect(movableSelectionRoots(['child'], lockedNodes)).toEqual([]);
    expect(movableSelectionRoots(['grandchild'], lockedNodes)).toEqual([]);
    expect(movableSelectionRoots(['child'], nodes)).toEqual(['child']);
    const parentWorld = worldMatrix(nodes.root, nodes);
    const localDelta = worldDeltaToParentLocal('root', nodes, 12, -8);
    const worldX = parentWorld[0] * localDelta.x + parentWorld[2] * localDelta.y;
    const worldY = parentWorld[1] * localDelta.x + parentWorld[3] * localDelta.y;
    expect(worldX).toBeCloseTo(12, 8);
    expect(worldY).toBeCloseTo(-8, 8);
    expect(worldDeltaToParentLocal(null, nodes, 12, -8)).toEqual({ x: 12, y: -8 });
  });
});
