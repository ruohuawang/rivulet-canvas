import type { RcpDocument } from '@rcp/protocol';
import type { ElkNode } from 'elkjs/lib/elk.bundled.js';
import { worldBounds, type Rect } from './matrix';

export interface LayoutPreview {
  positions: Record<string, { x: number; y: number }>;
  lockedIds: string[];
  unsatisfiedConstraints: string[];
  graph: ElkNode;
}

/**
 * ELK-based auto layout for DAG/tree/architecture graphs.
 * Returns a preview only; caller commits via one transaction after user confirmation.
 * ELK is loaded on demand so the initial core bundle stays small.
 */
export async function computeAutoLayout(
  doc: RcpDocument,
  opts: { direction?: 'RIGHT' | 'DOWN'; spacing?: number; lockedIds?: string[] } = {},
): Promise<LayoutPreview> {
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  const lockedIds = new Set(opts.lockedIds ?? Object.values(doc.nodes).filter(n => n.locked).map(n => n.id));
  const direction = opts.direction ?? 'RIGHT';
  const spacing = opts.spacing ?? 64;
  const nodes = Object.values(doc.nodes).filter(n => !n.hidden && n.parentId === null);
  const children: ElkNode[] = nodes.map(n => ({
    id: n.id,
    width: n.transform.width,
    height: n.transform.height,
    layoutOptions: lockedIds.has(n.id) ? { 'elk.position': `(${Math.round(n.transform.x)}, ${Math.round(n.transform.y)})` } : undefined,
  }));
  const edges = Object.values(doc.edges)
    .filter(e => e.kind === 'data' && nodes.some(n => n.id === e.source.nodeId) && nodes.some(n => n.id === e.target.nodeId))
    .map(e => ({ id: e.id, sources: [e.source.nodeId], targets: [e.target.nodeId] }));
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': direction,
      'elk.spacing.nodeNode': String(spacing),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(spacing * 2),
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
    },
    children,
    edges,
  };
  const laidOut = await elk.layout(graph);
  const positions: Record<string, { x: number; y: number }> = {};
  const unsatisfied: string[] = [];
  for (const child of laidOut.children ?? []) {
    if (lockedIds.has(child.id)) {
      const orig = doc.nodes[child.id];
      if (orig) positions[child.id] = { x: orig.transform.x, y: orig.transform.y };
      continue;
    }
    positions[child.id] = { x: child.x ?? 0, y: child.y ?? 0 };
    // Check collision with locked nodes; ELK does not always avoid fixed positions.
    const b: Rect = { x: positions[child.id].x, y: positions[child.id].y, width: child.width ?? 0, height: child.height ?? 0 };
    for (const lid of lockedIds) {
      const ln = doc.nodes[lid];
      if (ln) {
        const lb = worldBounds(ln, doc.nodes);
        if (!(b.x + b.width < lb.x || lb.x + lb.width < b.x || b.y + b.height < lb.y || lb.y + lb.height < b.y)) {
          unsatisfied.push(`Layout overlaps locked node "${lid}"; manual review required`);
        }
      }
    }
  }
  return { positions, lockedIds: [...lockedIds], unsatisfiedConstraints: unsatisfied, graph: laidOut };
}
