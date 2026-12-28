import type { Json, PatchOperation, RcpDocument, RcpEdge, RcpNode } from '@rcp/protocol';
import { computeReparentTransform, IDENTITY, invert, worldBounds, worldMatrix, type Matrix2D } from '@rcp/scene';

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type ZOrderMode = 'front' | 'back' | 'forward' | 'backward';
export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

function worldDeltaToLocal(m: Matrix2D, dx: number, dy: number): { x: number; y: number } {
  const [a, b, c, d] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return { x: dx, y: dy };
  return { x: (d * dx - c * dy) / det, y: (-b * dx + a * dy) / det };
}

function parentMatrix(node: RcpNode, nodes: Record<string, RcpNode>): Matrix2D {
  return node.parentId && nodes[node.parentId] ? worldMatrix(nodes[node.parentId], nodes) : IDENTITY;
}

export function newNodeId(prefix: string, doc: RcpDocument): string {
  let id = `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
  while (doc.nodes[id]) id = `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
  return id;
}

export function moveOps(doc: RcpDocument, ids: string[], dx: number, dy: number): PatchOperation[] {
  const ops: PatchOperation[] = [];
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!node || node.locked) continue;
    const local = worldDeltaToLocal(parentMatrix(node, doc.nodes), dx, dy);
    ops.push({ op: 'replace', path: `/nodes/${id}/transform/x`, value: Number((node.transform.x + local.x).toFixed(4)) });
    ops.push({ op: 'replace', path: `/nodes/${id}/transform/y`, value: Number((node.transform.y + local.y).toFixed(4)) });
  }
  return ops;
}

export function resizeOps(doc: RcpDocument, id: string, handle: ResizeHandle, dx: number, dy: number): PatchOperation[] {
  const node = doc.nodes[id];
  if (!node || node.locked) return [];
  const local = worldDeltaToLocal(worldMatrix(node, doc.nodes), dx, dy);
  let { x, y, width, height } = node.transform;
  if (handle.includes('e')) width += local.x;
  if (handle.includes('w')) { width -= local.x; x += local.x; }
  if (handle.includes('s')) height += local.y;
  if (handle.includes('n')) { height -= local.y; y += local.y; }
  const min = 24;
  if (width < min) { if (handle.includes('w')) x += width - min; width = min; }
  if (height < min) { if (handle.includes('n')) y += height - min; height = min; }
  return [
    { op: 'replace', path: `/nodes/${id}/transform/x`, value: Number(x.toFixed(4)) },
    { op: 'replace', path: `/nodes/${id}/transform/y`, value: Number(y.toFixed(4)) },
    { op: 'replace', path: `/nodes/${id}/transform/width`, value: Number(width.toFixed(4)) },
    { op: 'replace', path: `/nodes/${id}/transform/height`, value: Number(height.toFixed(4)) },
  ];
}

export function rotateOps(doc: RcpDocument, id: string, center: { x: number; y: number }, pointer: { x: number; y: number }, startAngle: number): PatchOperation[] {
  const node = doc.nodes[id];
  if (!node || node.locked) return [];
  const angle = Math.atan2(pointer.y - center.y, pointer.x - center.x) * 180 / Math.PI;
  return [{ op: 'replace', path: `/nodes/${id}/transform/rotation`, value: Number((node.transform.rotation + angle - startAngle).toFixed(2)) }];
}

export function alignOps(doc: RcpDocument, ids: string[], mode: AlignMode): PatchOperation[] {
  const unlocked = ids.map(id => doc.nodes[id]).filter((n): n is RcpNode => Boolean(n) && !n.locked);
  if (unlocked.length < 2) return [];
  const bounds = unlocked.map(n => ({ node: n, b: worldBounds(n, doc.nodes) }));
  const target = {
    left: Math.min(...bounds.map(o => o.b.x)),
    right: Math.max(...bounds.map(o => o.b.x + o.b.width)),
    center: (Math.min(...bounds.map(o => o.b.x)) + Math.max(...bounds.map(o => o.b.x + o.b.width))) / 2,
    top: Math.min(...bounds.map(o => o.b.y)),
    bottom: Math.max(...bounds.map(o => o.b.y + o.b.height)),
    middle: (Math.min(...bounds.map(o => o.b.y)) + Math.max(...bounds.map(o => o.b.y + o.b.height))) / 2,
  };
  const ops: PatchOperation[] = [];
  for (const { node, b } of bounds) {
    let dx = 0, dy = 0;
    if (mode === 'left') dx = target.left - b.x;
    else if (mode === 'right') dx = target.right - (b.x + b.width);
    else if (mode === 'center') dx = target.center - (b.x + b.width / 2);
    else if (mode === 'top') dy = target.top - b.y;
    else if (mode === 'bottom') dy = target.bottom - (b.y + b.height);
    else if (mode === 'middle') dy = target.middle - (b.y + b.height / 2);
    const local = worldDeltaToLocal(parentMatrix(node, doc.nodes), dx, dy);
    ops.push({ op: 'replace', path: `/nodes/${node.id}/transform/x`, value: Number((node.transform.x + local.x).toFixed(4)) });
    ops.push({ op: 'replace', path: `/nodes/${node.id}/transform/y`, value: Number((node.transform.y + local.y).toFixed(4)) });
  }
  return ops;
}

export function distributeOps(doc: RcpDocument, ids: string[], axis: 'horizontal' | 'vertical'): PatchOperation[] {
  const items = ids.map(id => doc.nodes[id]).filter((n): n is RcpNode => Boolean(n) && !n.locked)
    .map(n => ({ node: n, b: worldBounds(n, doc.nodes) }))
    .sort((a, b) => axis === 'horizontal' ? a.b.x - b.b.x : a.b.y - b.b.y);
  if (items.length < 3) return [];
  const key = axis === 'horizontal' ? 'x' : 'y';
  const size = axis === 'horizontal' ? 'width' : 'height';
  const first = items[0].b[key], last = items[items.length - 1].b[key] + items[items.length - 1].b[size];
  const totalSize = items.reduce((s, o) => s + o.b[size], 0);
  const gap = (last - first - totalSize) / (items.length - 1);
  let cursor = first;
  const ops: PatchOperation[] = [];
  for (const item of items) {
    const delta = cursor - item.b[key];
    const local = worldDeltaToLocal(parentMatrix(item.node, doc.nodes), axis === 'horizontal' ? delta : 0, axis === 'vertical' ? delta : 0);
    ops.push({ op: 'replace', path: `/nodes/${item.node.id}/transform/x`, value: Number((item.node.transform.x + local.x).toFixed(4)) });
    ops.push({ op: 'replace', path: `/nodes/${item.node.id}/transform/y`, value: Number((item.node.transform.y + local.y).toFixed(4)) });
    cursor += item.b[size] + gap;
  }
  return ops;
}

export function zOrderOps(doc: RcpDocument, ids: string[], mode: ZOrderMode): PatchOperation[] {
  const all = Object.values(doc.nodes).sort((a, b) => a.z - b.z);
  const zs = all.map(n => n.z);
  const min = Math.min(...zs, 0), max = Math.max(...zs, 0);
  const ops: PatchOperation[] = [];
  for (const id of ids) {
    const n = doc.nodes[id];
    if (!n || n.locked) continue;
    let z = n.z;
    if (mode === 'front') z = max + 1;
    else if (mode === 'back') z = min - 1;
    else if (mode === 'forward') z = n.z + 1.5;
    else if (mode === 'backward') z = n.z - 1.5;
    ops.push({ op: 'replace', path: `/nodes/${id}/z`, value: z });
  }
  return ops;
}

export function reparentOps(doc: RcpDocument, id: string, newParentId: string | null): PatchOperation[] {
  const node = doc.nodes[id];
  if (!node || node.locked) return [];
  if (newParentId === node.parentId) return [];
  if (newParentId) {
    let cur: string | null = newParentId;
    while (cur) {
      if (cur === id) return []; // prevent parent cycle
      cur = doc.nodes[cur]?.parentId ?? null;
    }
  }
  const pos = computeReparentTransform(node, doc.nodes, newParentId);
  return [
    { op: 'replace', path: `/nodes/${id}/parentId`, value: newParentId },
    { op: 'replace', path: `/nodes/${id}/transform/x`, value: Number(pos.x.toFixed(4)) },
    { op: 'replace', path: `/nodes/${id}/transform/y`, value: Number(pos.y.toFixed(4)) },
  ];
}

export function groupOps(doc: RcpDocument, ids: string[]): { ops: PatchOperation[]; groupId: string } | null {
  const items = ids.map(id => doc.nodes[id]).filter((n): n is RcpNode => Boolean(n) && !n.locked);
  if (items.length < 2) return null;
  const bounds = items.map(n => worldBounds(n, doc.nodes));
  const x = Math.min(...bounds.map(b => b.x)), y = Math.min(...bounds.map(b => b.y));
  const right = Math.max(...bounds.map(b => b.x + b.width)), bottom = Math.max(...bounds.map(b => b.y + b.height));
  const groupId = newNodeId('group', doc);
  const group: RcpNode = {
    id: groupId, type: 'primitive.group', componentVersion: 1, parentId: null,
    transform: { x, y, width: right - x, height: bottom - y, rotation: 0 },
    z: Math.max(...items.map(n => n.z), 0) + 0.1,
    locked: false, hidden: false, props: { label: 'Group' }, style: {}, bindings: {}, sourceIds: [],
  };
  const ops: PatchOperation[] = [{ op: 'add', path: `/nodes/${groupId}`, value: group as unknown as Json }];
  const virtualDoc: RcpDocument = { ...doc, nodes: { ...doc.nodes, [groupId]: group } };
  for (const item of items) {
    ops.push(...reparentOps(virtualDoc, item.id, groupId));
  }
  return { ops, groupId };
}

export function ungroupOps(doc: RcpDocument, groupId: string): PatchOperation[] {
  const group = doc.nodes[groupId];
  if (!group || !group.type.endsWith('.group')) return [];
  const ops: PatchOperation[] = [];
  for (const child of Object.values(doc.nodes)) {
    if (child.parentId === groupId && !child.locked) ops.push(...reparentOps(doc, child.id, group.parentId));
  }
  ops.push({ op: 'remove', path: `/nodes/${groupId}` });
  return ops;
}

export function connectOps(doc: RcpDocument, from: string, to: string, kind: RcpEdge['kind'] = 'data', getPorts?: (type: string) => { id: string }[] | undefined): PatchOperation[] {
  if (!doc.nodes[from] || !doc.nodes[to] || from === to) return [];
  const srcPorts = getPorts?.(doc.nodes[from].type);
  const dstPorts = getPorts?.(doc.nodes[to].type);
  const edgeId = newNodeId('edge', doc);
  const edge: RcpEdge = {
    id: edgeId,
    source: { nodeId: from, portId: srcPorts?.some(p => p.id === 'out') ? 'out' : 'out' },
    target: { nodeId: to, portId: dstPorts?.some(p => p.id === 'in') ? 'in' : 'in' },
    kind, props: {},
  };
  return [{ op: 'add', path: `/edges/${edgeId}`, value: edge as unknown as Json }];
}

export interface SnapResult { dx: number; dy: number; guides: { axis: 'x' | 'y'; position: number }[] }
export function snapTranslation(doc: RcpDocument, ids: string[], dx: number, dy: number, thresholdWorld: number): SnapResult {
  const moving = ids.map(id => doc.nodes[id]).filter(Boolean);
  const others = Object.values(doc.nodes).filter(n => !n.hidden && !ids.includes(n.id));
  const movingBounds = moving.map(n => worldBounds(n, doc.nodes));
  const candidatesX = others.flatMap(n => { const b = worldBounds(n, doc.nodes); return [b.x, b.x + b.width / 2, b.x + b.width]; });
  const candidatesY = others.flatMap(n => { const b = worldBounds(n, doc.nodes); return [b.y, b.y + b.height / 2, b.y + b.height]; });
  let bestX = thresholdWorld + 1, adjustX = 0, guideX: number | undefined;
  let bestY = thresholdWorld + 1, adjustY = 0, guideY: number | undefined;
  for (const mb of movingBounds) for (const cx of candidatesX) for (const px of [mb.x, mb.x + mb.width / 2, mb.x + mb.width]) {
    const diff = cx - (px + dx);
    if (Math.abs(diff) < Math.abs(bestX) && Math.abs(diff) <= thresholdWorld) { bestX = diff; adjustX = diff; guideX = cx; }
  }
  for (const mb of movingBounds) for (const cy of candidatesY) for (const py of [mb.y, mb.y + mb.height / 2, mb.y + mb.height]) {
    const diff = cy - (py + dy);
    if (Math.abs(diff) < Math.abs(bestY) && Math.abs(diff) <= thresholdWorld) { bestY = diff; adjustY = diff; guideY = cy; }
  }
  const guides: { axis: 'x' | 'y'; position: number }[] = [];
  if (guideX !== undefined) guides.push({ axis: 'x', position: guideX });
  if (guideY !== undefined) guides.push({ axis: 'y', position: guideY });
  return { dx: dx + adjustX, dy: dy + adjustY, guides };
}

export function invertMatrix(m: Matrix2D): Matrix2D { return invert(m); }
