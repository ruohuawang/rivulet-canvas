import type { RcpDocument } from '@rcp/protocol';
import { pointInConvexPolygon, rectsIntersect, visibleBounds } from './geometry';
import { worldBounds, worldCorners, type Point, type Rect } from './matrix';

/** Uniform spatial grid index: equivalent viewport culling / candidate hit testing to an R-tree. */
export class SpatialIndex {
  private cells = new Map<string, Set<string>>();
  private itemBounds = new Map<string, Rect>();

  constructor(private readonly cellSize = 320) {}

  rebuild(doc: RcpDocument) {
    this.cells.clear();
    this.itemBounds.clear();
    for (const node of Object.values(doc.nodes)) {
      if (node.hidden) continue;
      const b = worldBounds(node, doc.nodes);
      this.itemBounds.set(node.id, b);
      const x0 = Math.floor(b.x / this.cellSize), x1 = Math.floor((b.x + b.width) / this.cellSize);
      const y0 = Math.floor(b.y / this.cellSize), y1 = Math.floor((b.y + b.height) / this.cellSize);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const key = `${x}:${y}`;
        const set = this.cells.get(key) ?? new Set<string>();
        set.add(node.id);
        this.cells.set(key, set);
      }
    }
  }

  query(bounds: Rect): string[] {
    const out = new Set<string>();
    const x0 = Math.floor(bounds.x / this.cellSize), x1 = Math.floor((bounds.x + bounds.width) / this.cellSize);
    const y0 = Math.floor(bounds.y / this.cellSize), y1 = Math.floor((bounds.y + bounds.height) / this.cellSize);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      for (const id of this.cells.get(`${x}:${y}`) ?? []) {
        const b = this.itemBounds.get(id);
        if (b && rectsIntersect(b, bounds)) out.add(id);
      }
    }
    return [...out];
  }

  viewportIds(camera: Parameters<typeof visibleBounds>[0], viewport: Parameters<typeof visibleBounds>[1]): string[] {
    return this.query(visibleBounds(camera, viewport));
  }
}

export function hitTestNodes(doc: RcpDocument, worldPoint: Point, spatialIndex?: SpatialIndex): string | null {
  const candidateIds = spatialIndex ? spatialIndex.query({ x: worldPoint.x, y: worldPoint.y, width: 0, height: 0 }) : Object.keys(doc.nodes);
  // Topmost z wins; hidden objects are not hit-testable.
  const sorted = candidateIds
    .map(id => doc.nodes[id])
    .filter((n): n is RcpNodeType => Boolean(n) && !n.hidden)
    .sort((a, b) => b.z - a.z);
  for (const node of sorted) {
    if (pointInConvexPolygon(worldPoint, worldCorners(node, doc.nodes))) return node.id;
  }
  return null;
}

type RcpNodeType = RcpDocument['nodes'][string];

export function boxSelect(doc: RcpDocument, worldRect: Rect): string[] {
  return Object.values(doc.nodes)
    .filter(n => !n.hidden && rectsIntersect(worldRect, worldBounds(n, doc.nodes)))
    .sort((a, b) => a.z - b.z)
    .map(n => n.id);
}
