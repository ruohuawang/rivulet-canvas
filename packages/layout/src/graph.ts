import type {
  Diagnostic,
  LayoutEdge,
  LayoutGroup,
  LayoutInput,
  LayoutNode,
  LayoutResult,
  Point,
  Rect,
} from './types';
import type { ElkNode } from 'elkjs/lib/elk.bundled.js';
import { estimateText } from './measure';

const DEFAULT_NODE_GAP = 24;
const DEFAULT_GROUP_GAP = 48;
const DEFAULT_LAYER_GAP = 64;
const DEFAULT_GROUP_PADDING = 16;
const DEFAULT_TITLE_PADDING = 38; // 8px header top + 18px label line + 12px clearance to children
const DEFAULT_COLUMNS = 3;
const DASHBOARD_BLOCK_GAP = 32;
const GROUP_MIN_WIDTH_EXTRA = 24;
const GROUP_MIN_HEIGHT_EXTRA = 8;
const GROUP_LABEL_FONT = 15;
const FALLBACK_NODE_WIDTH = 100;
const FALLBACK_NODE_HEIGHT = 60;

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function finiteSize(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function isLockedNode(node: LayoutNode): boolean {
  return !!(node.locked && node.position && Number.isFinite(node.position.x) && Number.isFinite(node.position.y));
}

function nodeSize(node: LayoutNode): { width: number; height: number } {
  return {
    width: finiteSize(node.size?.width, FALLBACK_NODE_WIDTH),
    height: finiteSize(node.size?.height, FALLBACK_NODE_HEIGHT),
  };
}

function lockedOverlapWarnings(
  nodes: LayoutNode[],
  rects: Record<string, Rect>,
): Diagnostic[] {
  const warnings: Diagnostic[] = [];
  for (const locked of nodes) {
    if (!isLockedNode(locked)) continue;
    const lr = rects[locked.id];
    if (!lr) continue;
    for (const other of nodes) {
      if (other.id === locked.id || isLockedNode(other)) continue;
      const or = rects[other.id];
      if (!or) continue;
      if (rectsOverlap(lr, or)) {
        warnings.push({
          code: 'LAYOUT_LOCKED_OVERLAP',
          severity: 'warning',
          path: `/nodes/${locked.id}`,
          message: `Locked node "${locked.id}" overlaps laid-out node "${other.id}".`,
        });
      }
    }
  }
  return warnings;
}

function sortByOrder(nodes: LayoutNode[]): LayoutNode[] {
  return nodes
    .map((node, index) => ({ node, index }))
    .sort((a, b) => {
      const ao = typeof a.node.order === 'number' && Number.isFinite(a.node.order) ? a.node.order : Number.MAX_SAFE_INTEGER;
      const bo = typeof b.node.order === 'number' && Number.isFinite(b.node.order) ? b.node.order : Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return a.index - b.index;
    })
    .map(entry => entry.node);
}

function layoutDashboard(input: LayoutInput, warnings: Diagnostic[]): LayoutResult {
  const nodeGap = finiteSize(input.spacing?.node, DEFAULT_NODE_GAP);
  const columns = Math.max(1, Math.floor(finiteSize(input.columns, DEFAULT_COLUMNS)));

  // Preserve unique nodes in input order.
  const seen = new Set<string>();
  const uniqueNodes: LayoutNode[] = [];
  for (const node of input.nodes) {
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    uniqueNodes.push(node);
  }

  const controls = sortByOrder(uniqueNodes.filter(n => n.kind === 'control'));
  const rest = sortByOrder(uniqueNodes.filter(n => n.kind !== 'control'));

  // Column widths are shared within each block (controls / rest) so each block stays compact
  // and aligned, without a narrow control column inheriting a wide chart column's gap.
  const columnWidthsOf = (list: LayoutNode[]): number[] => {
    const widths = new Array<number>(columns).fill(0);
    list.forEach((node, index) => {
      const col = index % columns;
      const width = nodeSize(node).width;
      if (width > widths[col]) widths[col] = width;
    });
    return widths;
  };
  const columnXsOf = (widths: number[]): number[] => {
    const xs: number[] = [];
    let cursor = 0;
    for (let c = 0; c < columns; c++) {
      xs.push(cursor);
      cursor += widths[c] + nodeGap;
    }
    return xs;
  };
  const controlColXs = columnXsOf(columnWidthsOf(controls));
  const restColXs = columnXsOf(columnWidthsOf(rest));

  const rowHeightsOf = (list: LayoutNode[]): number[] => {
    const rows = Math.ceil(list.length / columns);
    const heights = new Array<number>(rows).fill(0);
    list.forEach((node, index) => {
      const row = Math.floor(index / columns);
      const height = nodeSize(node).height;
      if (height > heights[row]) heights[row] = height;
    });
    return heights;
  };
  const controlRowHeights = rowHeightsOf(controls);
  const restRowHeights = rowHeightsOf(rest);

  const rowYsOf = (heights: number[], startY: number): number[] => {
    const ys: number[] = [];
    let cursorY = startY;
    for (const h of heights) {
      ys.push(cursorY);
      cursorY += h + nodeGap;
    }
    return ys;
  };

  let controlsBottom = 0;
  if (controlRowHeights.length > 0) {
    controlsBottom = controlRowHeights.reduce((sum, h) => sum + h, 0)
      + nodeGap * (controlRowHeights.length - 1);
  }
  const controlRowYs = rowYsOf(controlRowHeights, 0);
  const restStartY = controls.length > 0 ? controlsBottom + DASHBOARD_BLOCK_GAP : 0;
  const restRowYs = rowYsOf(restRowHeights, restStartY);

  const outNodes: Record<string, Rect & { group?: string }> = {};
  const place = (list: LayoutNode[], rowYs: number[], colXs: number[]) => {
    list.forEach((node, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const size = nodeSize(node);
      let x = colXs[col];
      let y = rowYs[row] ?? 0;
      if (isLockedNode(node) && node.position) {
        x = node.position.x;
        y = node.position.y;
      }
      outNodes[node.id] = { x, y, width: size.width, height: size.height };
    });
  };
  place(controls, controlRowYs, controlColXs);
  place(rest, restRowYs, restColXs);

  warnings.push(...lockedOverlapWarnings(uniqueNodes, outNodes));
  return { nodes: outNodes, groups: {}, direction: input.direction, warnings };
}

async function layoutWithElk(input: LayoutInput, warnings: Diagnostic[]): Promise<LayoutResult> {
  const nodeGap = finiteSize(input.spacing?.node, DEFAULT_NODE_GAP);
  const groupGap = finiteSize(input.spacing?.group, DEFAULT_GROUP_GAP);
  const layerGap = finiteSize(input.spacing?.layer, DEFAULT_LAYER_GAP);
  const padGroup = finiteSize(input.padding?.group, DEFAULT_GROUP_PADDING);
  const padTitle = finiteSize(input.padding?.title, DEFAULT_TITLE_PADDING);

  // Unique nodes and groups in stable input order.
  const nodeMap = new Map<string, LayoutNode>();
  const uniqueNodes: LayoutNode[] = [];
  for (const node of input.nodes) {
    if (nodeMap.has(node.id)) continue;
    nodeMap.set(node.id, node);
    uniqueNodes.push(node);
  }
  const groupMap = new Map<string, LayoutGroup>();
  const uniqueGroups: LayoutGroup[] = [];
  for (const group of input.groups) {
    if (groupMap.has(group.id)) continue;
    groupMap.set(group.id, group);
    uniqueGroups.push(group);
  }

  // Resolve group parents, treating unknown/cyclic parents as root-level.
  const groupParent = new Map<string, string | null>();
  const wouldCycle = (gid: string, parentId: string): boolean => {
    let current: string | null | undefined = parentId;
    const seen = new Set<string>();
    while (current) {
      if (current === gid || seen.has(current)) return true;
      seen.add(current);
      current = groupMap.get(current)?.parent ?? null;
    }
    return false;
  };
  for (const group of uniqueGroups) {
    if (group.parent && groupMap.has(group.parent) && group.parent !== group.id && !wouldCycle(group.id, group.parent)) {
      groupParent.set(group.id, group.parent);
    } else {
      groupParent.set(group.id, null);
    }
  }

  // Resolve node groups; unknown group references degrade to ungrouped + warning.
  const nodeGroup = new Map<string, string | undefined>();
  const ungroupedNodes: LayoutNode[] = [];
  const directNodesByGroup = new Map<string, LayoutNode[]>();
  for (const node of uniqueNodes) {
    let gid: string | undefined;
    if (node.group !== undefined) {
      if (groupMap.has(node.group)) {
        gid = node.group;
      } else {
        warnings.push({
          code: 'UNKNOWN_GROUP',
          severity: 'warning',
          path: `/nodes/${node.id}`,
          message: `Node "${node.id}" references unknown group "${node.group}"; treating it as ungrouped.`,
        });
      }
    }
    nodeGroup.set(node.id, gid);
    if (gid) {
      const list = directNodesByGroup.get(gid);
      if (list) list.push(node);
      else directNodesByGroup.set(gid, [node]);
    } else {
      ungroupedNodes.push(node);
    }
  }

  const childGroupsByParent = new Map<string, string[]>();
  const rootGroups: string[] = [];
  for (const group of uniqueGroups) {
    const parent = groupParent.get(group.id) ?? null;
    if (parent) {
      const list = childGroupsByParent.get(parent);
      if (list) list.push(group.id);
      else childGroupsByParent.set(parent, [group.id]);
    } else {
      rootGroups.push(group.id);
    }
  }

  const hasDescendantMemo = new Map<string, boolean>();
  const groupHasDescendant = (gid: string): boolean => {
    if (hasDescendantMemo.has(gid)) return hasDescendantMemo.get(gid) as boolean;
    hasDescendantMemo.set(gid, false); // cycle guard
    const direct = (directNodesByGroup.get(gid)?.length ?? 0) > 0;
    const kids = childGroupsByParent.get(gid) ?? [];
    const result = direct || kids.some(child => groupHasDescendant(child));
    hasDescendantMemo.set(gid, result);
    return result;
  };

  for (const group of uniqueGroups) {
    if (!groupHasDescendant(group.id)) {
      warnings.push({
        code: 'EMPTY_GROUP',
        severity: 'warning',
        path: `/groups/${group.id}`,
        message: `Group "${group.id}" has no descendant nodes and was not laid out.`,
      });
    }
  }

  const makeNodeElk = (node: LayoutNode): ElkNode => {
    const size = nodeSize(node);
    const elkNode: ElkNode = { id: node.id, width: size.width, height: size.height };
    if (isLockedNode(node) && node.position) {
      elkNode.layoutOptions = { 'elk.position': `(${node.position.x}, ${node.position.y})` };
    }
    return elkNode;
  };

  const makeGroupElk = (gid: string): ElkNode => {
    const children: ElkNode[] = [];
    for (const childGid of childGroupsByParent.get(gid) ?? []) {
      if (groupHasDescendant(childGid)) children.push(makeGroupElk(childGid));
    }
    for (const node of directNodesByGroup.get(gid) ?? []) {
      children.push(makeNodeElk(node));
    }
    return {
      id: gid,
      layoutOptions: {
        'elk.padding': `[top=${padTitle},left=${padGroup},bottom=${padGroup},right=${padGroup}]`,
      },
      children,
    };
  };

  const rootChildren: ElkNode[] = [];
  for (const gid of rootGroups) {
    if (groupHasDescendant(gid)) rootChildren.push(makeGroupElk(gid));
  }
  for (const node of ungroupedNodes) rootChildren.push(makeNodeElk(node));

  // All edges with existing endpoints drive layering; edges sit at root level.
  const usedEdgeIds = new Set<string>();
  const elkEdges: Array<{ id: string; sources: string[]; targets: string[] }> = [];
  const addEdge = (edge: LayoutEdge) => {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) return;
    let id = edge.id;
    let suffix = 1;
    while (usedEdgeIds.has(id)) {
      id = `${edge.id}#${suffix++}`;
    }
    usedEdgeIds.add(id);
    elkEdges.push({ id, sources: [edge.from], targets: [edge.to] });
  };
  // Feedback edges (DFS back edges) would force ELK's cycle breaker to reverse forward edges
  // (e.g. a "streaming output" back edge would push the entry group to the far right).
  // Ignore them for layering only; routing still handles them as normal edges.
  const forwardEdges: LayoutEdge[] = [];
  const backEdges = new Set<number>();
  {
    const adjacency = new Map<string, Array<{ to: string; index: number }>>();
    for (const [index, edge] of input.edges.entries()) {
      if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to) || edge.from === edge.to) continue;
      const list = adjacency.get(edge.from) ?? [];
      list.push({ to: edge.to, index });
      adjacency.set(edge.from, list);
    }
    const state = new Map<string, 0 | 1 | 2>();
    const visit = (id: string) => {
      state.set(id, 1);
      for (const next of adjacency.get(id) ?? []) {
        const st = state.get(next.to) ?? 0;
        if (st === 1) backEdges.add(next.index);
        else if (st === 0) visit(next.to);
      }
      state.set(id, 2);
    };
    for (const node of input.nodes) if ((state.get(node.id) ?? 0) === 0) visit(node.id);
  }
  for (const [index, edge] of input.edges.entries()) {
    if (backEdges.has(index)) continue;
    forwardEdges.push(edge);
    addEdge(edge);
  }

  // Compound-group ordering: ELK layered may ignore root-level edges whose endpoints are
  // nested in different compound parents when deciding the order of those parents.
  // Add one proxy edge between the top-level units (group or ungrouped node) per group pair.
  const topUnit = (nodeId: string): string | undefined => {
    let cur = nodeMap.get(nodeId)?.group;
    if (!cur) return nodeMap.has(nodeId) ? nodeId : undefined;
    const seen = new Set<string>();
    while (cur && groupMap.get(cur)?.parent && !seen.has(cur)) {
      seen.add(cur);
      cur = groupMap.get(cur)!.parent;
    }
    return cur;
  };
  const proxySeen = new Set<string>();
  for (const edge of forwardEdges) {
    const fromUnit = topUnit(edge.from);
    const toUnit = topUnit(edge.to);
    if (!fromUnit || !toUnit || fromUnit === toUnit) continue;
    const key = `${fromUnit}->${toUnit}`;
    if (proxySeen.has(key)) continue;
    proxySeen.add(key);
    const id = `__group__${fromUnit}__${toUnit}`;
    if (usedEdgeIds.has(id)) continue;
    usedEdgeIds.add(id);
    elkEdges.push({ id, sources: [fromUnit], targets: [toUnit] });
  }

  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': input.direction === 'LR' ? 'RIGHT' : 'DOWN',
      'elk.spacing.nodeNode': String(nodeGap),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(layerGap),
      'elk.spacing.componentComponent': String(groupGap),
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.cycleBreaking.strategy': 'GREEDY_MODEL_ORDER',
      'elk.padding': '[top=0,left=0,bottom=0,right=0]',
    },
    children: rootChildren,
    edges: elkEdges,
  };

  const { default: ELK } = await import('elkjs/lib/elk.bundled.js');
  const elk = new ELK();
  const laidOut = await elk.layout(graph);

  // Convert ELK's parent-relative coordinates into absolute world positions.
  const positions = new Map<string, Point>();
  const walk = (children: ElkNode[] | undefined, parentX: number, parentY: number) => {
    for (const child of children ?? []) {
      const absX = parentX + finiteNumber(child.x, 0);
      const absY = parentY + finiteNumber(child.y, 0);
      if (nodeMap.has(child.id)) {
        positions.set(child.id, { x: absX, y: absY });
      } else if (groupMap.has(child.id)) {
        walk(child.children, absX, absY);
      }
    }
  };
  walk(laidOut.children, 0, 0);

  for (const node of uniqueNodes) {
    if (!positions.has(node.id)) positions.set(node.id, { x: 0, y: 0 });
  }
  // Locked nodes keep their exact manual world position.
  for (const node of uniqueNodes) {
    if (isLockedNode(node) && node.position) {
      positions.set(node.id, { x: node.position.x, y: node.position.y });
    }
  }

  const computeGroupRects = (): Record<string, Rect> => {
    const rects: Record<string, Rect> = {};
    const computing = new Set<string>();
    const compute = (gid: string): Rect | undefined => {
      const cached = rects[gid];
      if (cached) return cached;
      if (computing.has(gid)) return undefined;
      computing.add(gid);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let hasChild = false;
      const include = (r: Rect) => {
        hasChild = true;
        if (r.x < minX) minX = r.x;
        if (r.y < minY) minY = r.y;
        if (r.x + r.width > maxX) maxX = r.x + r.width;
        if (r.y + r.height > maxY) maxY = r.y + r.height;
      };
      for (const node of directNodesByGroup.get(gid) ?? []) {
        const p = positions.get(node.id);
        if (!p) continue;
        const size = nodeSize(node);
        include({ x: p.x, y: p.y, width: size.width, height: size.height });
      }
      for (const childGid of childGroupsByParent.get(gid) ?? []) {
        if (!groupHasDescendant(childGid)) continue;
        const childRect = compute(childGid);
        if (childRect) include(childRect);
      }
      computing.delete(gid);
      if (!hasChild) return undefined;
      const x = minX - padGroup;
      const y = minY - padTitle;
      let width = maxX - minX + 2 * padGroup;
      let height = maxY - minY + padTitle + padGroup;
      const label = groupMap.get(gid)?.label ?? '';
      const minWidth = estimateText(label, GROUP_LABEL_FONT) + GROUP_MIN_WIDTH_EXTRA;
      const minHeight = padTitle + GROUP_MIN_HEIGHT_EXTRA;
      if (width < minWidth) width = minWidth;
      if (height < minHeight) height = minHeight;
      const rect: Rect = { x, y, width, height };
      rects[gid] = rect;
      return rect;
    };
    for (const group of uniqueGroups) {
      if (groupHasDescendant(group.id)) compute(group.id);
    }
    return rects;
  };

  // Normalize so the minimum coordinate is 0 without moving locked nodes.
  const preliminaryGroups = computeGroupRects();
  let minX = Infinity;
  let minY = Infinity;
  for (const node of uniqueNodes) {
    if (isLockedNode(node)) continue;
    const p = positions.get(node.id);
    if (!p) continue;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
  }
  for (const rect of Object.values(preliminaryGroups)) {
    if (rect.x < minX) minX = rect.x;
    if (rect.y < minY) minY = rect.y;
  }
  if (Number.isFinite(minX) && Number.isFinite(minY)) {
    const dx = -minX;
    const dy = -minY;
    if (dx !== 0 || dy !== 0) {
      for (const node of uniqueNodes) {
        if (isLockedNode(node)) continue;
        const p = positions.get(node.id);
        if (!p) continue;
        p.x += dx;
        p.y += dy;
      }
    }
  }

  const groupRects = computeGroupRects();
  for (const rect of Object.values(groupRects)) {
    if (rect.x < 0) {
      rect.width += -rect.x;
      rect.x = 0;
    }
    if (rect.y < 0) {
      rect.height += -rect.y;
      rect.y = 0;
    }
  }

  const outNodes: Record<string, Rect & { group?: string }> = {};
  for (const node of uniqueNodes) {
    const p = positions.get(node.id) ?? { x: 0, y: 0 };
    const size = nodeSize(node);
    const rect: Rect & { group?: string } = {
      x: finiteNumber(p.x, 0),
      y: finiteNumber(p.y, 0),
      width: size.width,
      height: size.height,
    };
    const gid = nodeGroup.get(node.id);
    if (gid) rect.group = gid;
    outNodes[node.id] = rect;
  }

  warnings.push(...lockedOverlapWarnings(uniqueNodes, outNodes));
  return { nodes: outNodes, groups: groupRects, direction: input.direction, warnings };
}

/**
 * Lay out a graph of nodes, groups and edges.
 * LR/TB use ELK's layered algorithm on a compound graph; dashboard uses a
 * deterministic controls-first grid.
 */
export async function layoutGraph(input: LayoutInput): Promise<LayoutResult> {
  const warnings: Diagnostic[] = [];
  if (input.direction === 'dashboard') {
    return layoutDashboard(input, warnings);
  }
  return layoutWithElk(input, warnings);
}
