import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Hand, MousePointer2, Square, Circle, Frame, GitBranch, Type, PenTool, MessageSquare, ZoomIn, ZoomOut, Maximize2, Undo2, Redo2, Lock, Grid2x2, Zap, LayoutGrid } from 'lucide-react';
import type { Annotation, Camera, Json, PatchOperation, RcpDocument, RcpEdge, RcpNode } from '@rcp/protocol';
import { applyPatchOperations } from '@rcp/core';
import { NodeRenderer, resolveNodeProps } from '@rcp/components';
import { boxSelect, computeEdgeLanes, geometryForEdge, hitTestNodes, rectsIntersect, svgPathFromEdge, worldBounds, worldMatrix, visibleBounds, computeAutoLayout, movableSelectionRoots, selectionMoveRoots, worldDeltaToParentLocal, type Matrix2D, type Point, type Rect } from '@rcp/scene';
import { connectOps, newNodeId, resizeOps, snapTranslation, type ResizeHandle } from '@rcp/editor';
import { getPorts } from '@rcp/components/catalog';
import { pointerWorld, type Workspace } from './state';

const TOOLS: { id: Workspace['tool']; icon: React.ReactNode; label: string; key: string }[] = [
  { id: 'select', icon: <MousePointer2 size={16} />, label: 'Select (V)', key: 'V' },
  { id: 'hand', icon: <Hand size={16} />, label: 'Pan (H / Space)', key: 'H' },
  { id: 'rect', icon: <Square size={16} />, label: 'Rectangle (R)', key: 'R' },
  { id: 'ellipse', icon: <Circle size={16} />, label: 'Ellipse (O)', key: 'O' },
  { id: 'frame', icon: <Frame size={16} />, label: 'Frame (F)', key: 'F' },
  { id: 'connect', icon: <GitBranch size={16} />, label: 'Connect (C)', key: 'C' },
  { id: 'text', icon: <Type size={16} />, label: 'Text (T)', key: 'T' },
  { id: 'pen', icon: <PenTool size={16} />, label: 'Ink (P)', key: 'P' },
  { id: 'annotation', icon: <MessageSquare size={16} />, label: 'Annotate (A)', key: 'A' },
];

const RESIZE_HANDLES: { id: ResizeHandle; x: number; y: number; cursor: string }[] = [
  { id: 'nw', x: 0, y: 0, cursor: 'nwse-resize' }, { id: 'n', x: 0.5, y: 0, cursor: 'ns-resize' },
  { id: 'ne', x: 1, y: 0, cursor: 'nesw-resize' }, { id: 'e', x: 1, y: 0.5, cursor: 'ew-resize' },
  { id: 'se', x: 1, y: 1, cursor: 'nwse-resize' }, { id: 's', x: 0.5, y: 1, cursor: 'ns-resize' },
  { id: 'sw', x: 0, y: 1, cursor: 'nesw-resize' }, { id: 'w', x: 0, y: 0.5, cursor: 'ew-resize' },
];

interface DragState {
  kind: 'pan' | 'marquee' | 'move' | 'resize' | 'connect' | 'pen';
  startScreen: Point;
  startWorld: Point;
  startCamera: Camera;
  ids: string[];
  documentId?: string;
  baseRevision?: number;
  baseDocument?: RcpDocument;
  handle?: ResizeHandle;
  fromId?: string;
  points?: Point[];
  accumOps?: PatchOperation[];
}

interface DragOverlay {
  nodes: Map<string, RcpNode>;
  nodeMatrices: Map<string, Matrix2D>;
  nodeBounds: Map<string, Rect>;
  edgeGeometry: Map<string, { bounds: Rect; path: string; kind: RcpEdge['kind']; label?: string; labelAt?: { x: number; y: number } }>;
}

function nodeStyle(node: RcpNode, m: Matrix2D, camera: Camera): React.CSSProperties {
  const angle = Math.atan2(m[1], m[0]) * 180 / Math.PI;
  return {
    position: 'absolute', left: 0, top: 0,
    boxSizing: 'border-box',
    width: node.transform.width * camera.scale,
    height: node.transform.height * camera.scale,
    transform: `translate(${(m[4] * camera.scale + camera.tx).toFixed(2)}px, ${(m[5] * camera.scale + camera.ty).toFixed(2)}px) rotate(${angle.toFixed(2)}deg)`,
    transformOrigin: '0 0',
    zIndex: Math.max(1, Math.min(900, node.z + 10)),
  };
}

export function CanvasView({ ws, onAnnotationClick }: { ws: Workspace; onAnnotationClick?: (id: string) => void }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const latestDocRef = useRef<RcpDocument | null>(null);
  latestDocRef.current = ws.doc;
  const dragRef = useRef<DragState | null>(null);
  const frameRef = useRef<number | null>(null);
  const capturedPointerRef = useRef<number | null>(null);
  const frameCallbackRef = useRef<(() => void) | null>(null);
  const pendingDragRef = useRef<{ base: RcpDocument; drag: DragState; dx: number; dy: number } | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [penPreview, setPenPreview] = useState<Point[] | null>(null);
  const [connectLine, setConnectLine] = useState<{ from: Point; to: Point } | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [lowPerf, setLowPerf] = useState(false);
  const [dragOverlay, setDragOverlay] = useState<DragOverlay | null>(null);
  const [minimapOverlay, setMinimapOverlay] = useState<Map<string, Rect> | undefined>();
  const latestMinimapOverlay = useRef<Map<string, Rect> | undefined>(undefined);
  const [viewportSize, setViewportSize] = useState({ width: 1200, height: 800 });
  const doc = ws.runtimeDoc ?? ws.doc;
  const preview = ws.preview;
  const activeDoc = doc;
  latestMinimapOverlay.current = dragOverlay?.nodeBounds;
  useEffect(() => {
    if (!dragOverlay) {
      setMinimapOverlay(undefined);
      return;
    }
    setMinimapOverlay(latestMinimapOverlay.current);
    const timer = window.setInterval(() => {
      const latest = latestMinimapOverlay.current;
      if (latest) {
        setMinimapOverlay(latest);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [Boolean(dragOverlay)]);
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const observer = new ResizeObserver(entries => {
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) setViewportSize(current =>
        current.width === width && current.height === height ? current : { width, height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { cancelTransientDrag(); }, [ws.doc?.id]);
  useEffect(() => {
    const drag = dragRef.current;
    if (drag?.baseRevision !== undefined && (drag.documentId !== ws.doc?.id || drag.baseRevision !== ws.doc?.revision)) {
      cancelTransientDrag();
      ws.notify('Canvas changed during drag. Please retry.', 'error');
    }
  }, [ws.doc?.id, ws.doc?.revision]);
  const childrenByParent = useMemo(() => {
    const children = new Map<string, string[]>();
    if (doc) for (const node of Object.values(doc.nodes)) {
      if (!node.parentId) continue;
      const list = children.get(node.parentId) ?? [];
      list.push(node.id);
      children.set(node.parentId, list);
    }
    return children;
  }, [doc]);
  const edgeLanes = useMemo(() => computeEdgeLanes(doc?.edges ?? {}), [doc]);
  const edgesByNode = useMemo(() => {
    const edges = new Map<string, Set<string>>();
    if (doc) for (const edge of Object.values(doc.edges)) {
      for (const id of [edge.source.nodeId, edge.target.nodeId]) {
        const list = edges.get(id) ?? new Set<string>();
        list.add(edge.id);
        edges.set(id, list);
      }
    }
    return edges;
  }, [doc]);
  const scheduleFrame = React.useCallback((callback: () => void) => {
    frameCallbackRef.current = callback;
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const run = frameCallbackRef.current;
      frameCallbackRef.current = null;
      run?.();
    });
  }, []);
  const queueDragPosition = React.useCallback((base: RcpDocument, drag: DragState, dx: number, dy: number) => {
    pendingDragRef.current = { base, drag, dx, dy };
    scheduleFrame(() => {
      const pending = pendingDragRef.current;
      pendingDragRef.current = null;
      if (!pending) { setDragOverlay(null); return; }
      const ops = pending.drag.kind === 'move'
        ? (() => {
            const snap = ws.controller.snapEnabled ? snapTranslation(pending.base, pending.drag.ids, pending.dx, pending.dy, 6 / ws.camera.scale) : { dx: pending.dx, dy: pending.dy, guides: [] };
            return moveOpsLocal(pending.base, pending.drag.ids, snap.dx, snap.dy);
          })()
        : pending.drag.kind === 'resize' && pending.drag.ids[0] && pending.drag.handle
          ? resizeOps(pending.base, pending.drag.ids[0], pending.drag.handle, pending.dx, pending.dy)
          : [];
      pending.drag.accumOps = ops;
      setDragOverlay(ops.length ? buildDragOverlay(pending.base, ops, childrenByParent, edgesByNode, edgeLanes) : null);
    });
  }, [scheduleFrame, childrenByParent, edgesByNode, edgeLanes, ws.controller, ws.camera.scale]);
  const cancelTransientDrag = React.useCallback(() => {
    dragRef.current = null;
    const pointerId = capturedPointerRef.current;
    capturedPointerRef.current = null;
    if (pointerId !== null) {
      try { if (viewportRef.current?.hasPointerCapture(pointerId)) viewportRef.current.releasePointerCapture(pointerId); } catch { /* pointer already cancelled */ }
    }
    pendingDragRef.current = null;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    frameCallbackRef.current = null;
    setDragOverlay(null);
    setMarquee(null);
    setPenPreview(null);
    setConnectLine(null);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { cancelTransientDrag(); return; }
      if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === 'v') ws.setTool('select');
      else if (k === 'h') ws.setTool('hand');
      else if (k === 'r') ws.setTool('rect');
      else if (k === 'o') ws.setTool('ellipse');
      else if (k === 'f') ws.setTool('frame');
      else if (k === 'c') ws.setTool('connect');
      else if (k === 't') ws.setTool('text');
      else if (k === 'p') ws.setTool('pen');
      else if (k === 'a') ws.setTool('annotation');
      else if (k === ' ') ws.controller.spaceDown = true;
    };
    const onUp = (e: KeyboardEvent) => { if (e.key === ' ') ws.controller.spaceDown = false; };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onUp);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onUp); };
  }, [ws.setTool, ws.controller, cancelTransientDrag]);

  const screenPoint = (e: React.PointerEvent): Point => {
    const rect = viewportRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const toWorld = (e: React.PointerEvent): Point => pointerWorld(e, viewportRef.current!, ws.camera);

  const onViewportPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    viewportRef.current?.setPointerCapture(e.pointerId);
    capturedPointerRef.current = e.pointerId;
    const sp = screenPoint(e);
    const wp = toWorld(e);
    const pan = ws.tool === 'hand' || ws.controller.spaceDown || e.button === 1;
    if (pan) {
      dragRef.current = { kind: 'pan', startScreen: sp, startWorld: wp, startCamera: ws.camera, ids: [] };
      return;
    }
    if (ws.tool === 'select') {
      ws.setSelection([]);
      dragRef.current = { kind: 'marquee', startScreen: sp, startWorld: wp, startCamera: ws.camera, ids: [] };
      setMarquee({ x: sp.x, y: sp.y, w: 0, h: 0 });
      return;
    }
    if (ws.tool === 'pen') {
      dragRef.current = { kind: 'pen', startScreen: sp, startWorld: wp, startCamera: ws.camera, ids: [], points: [wp], documentId: ws.doc!.id, baseRevision: ws.doc!.revision, baseDocument: ws.doc! };
      setPenPreview([wp]);
      return;
    }
    if (ws.tool === 'annotation') {
      const aid = newNodeId('ann', doc!);
      const annotation: Annotation = { id: aid, targetId: null, text: 'New annotation', authorId: 'local-user', resolved: false, anchor: { x: wp.x, y: wp.y }, createdAt: new Date().toISOString() };
      void ws.commit([{ op: 'add', path: `/annotations/${aid}`, value: annotation as unknown as Json }]);
      return;
    }
    if (['rect', 'ellipse', 'frame', 'text'].includes(ws.tool)) {
      const typeMap: Record<string, string> = { rect: 'primitive.rect', ellipse: 'primitive.ellipse', frame: 'primitive.frame', text: 'rich.text' };
      const size = ws.tool === 'frame' ? { width: 360, height: 240 } : ws.tool === 'text' ? { width: 240, height: 80 } : { width: 180, height: 120 };
      const id = newNodeId('node', doc!);
      const props: Record<string, Json> = ws.tool === 'text' ? { text: 'New text' } : ws.tool === 'frame' ? { label: 'Frame' } : { label: ws.tool === 'rect' ? 'Rectangle' : 'Ellipse' };
      const z = Math.max(0, ...Object.values(doc!.nodes).map(n => n.z)) + 1;
      const node: RcpNode = {
        id, type: typeMap[ws.tool], componentVersion: 1, parentId: null,
        transform: { x: Math.round(wp.x), y: Math.round(wp.y), width: size.width, height: size.height, rotation: 0 },
        z, locked: false, hidden: false, props, style: {}, bindings: {}, sourceIds: [],
      };
      void ws.commit([{ op: 'add', path: `/nodes/${id}`, value: node as unknown as Json }]);
      ws.setSelection([id]);
      ws.setTool('select');
    }
  };

  const onNodePointerDown = (e: React.PointerEvent, node: RcpNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const sp = screenPoint(e);
    const wp = toWorld(e);
    if (ws.tool === 'connect') {
      viewportRef.current?.setPointerCapture(e.pointerId);
      capturedPointerRef.current = e.pointerId;
      dragRef.current = { kind: 'connect', startScreen: sp, startWorld: wp, startCamera: ws.camera, ids: [], fromId: node.id, documentId: ws.doc!.id, baseRevision: ws.doc!.revision, baseDocument: ws.doc! };
      const b = worldBounds(node, doc!.nodes);
      setConnectLine({ from: { x: b.x + b.width / 2, y: b.y + b.height / 2 }, to: wp });
      return;
    }
    if (ws.tool !== 'select') return;
    const additive = e.shiftKey;
    const next = additive ? (ws.selection.includes(node.id) ? ws.selection.filter(x => x !== node.id) : [...ws.selection, node.id]) : (ws.selection.includes(node.id) ? ws.selection : [node.id]);
    ws.setSelection(next);
    if (node.locked) return;
    viewportRef.current?.setPointerCapture(e.pointerId);
    capturedPointerRef.current = e.pointerId;
    dragRef.current = { kind: 'move', startScreen: sp, startWorld: wp, startCamera: ws.camera, ids: movableSelectionRoots(next, doc!.nodes), documentId: ws.doc!.id, baseRevision: ws.doc!.revision, baseDocument: ws.doc! };
  };

  const onHandlePointerDown = (e: React.PointerEvent, node: RcpNode, handle: ResizeHandle) => {
    e.stopPropagation();
    if (node.locked) return;
    viewportRef.current?.setPointerCapture(e.pointerId);
    capturedPointerRef.current = e.pointerId;
    dragRef.current = { kind: 'resize', startScreen: screenPoint(e), startWorld: toWorld(e), startCamera: ws.camera, ids: [node.id], handle, documentId: ws.doc!.id, baseRevision: ws.doc!.revision, baseDocument: ws.doc! };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !doc) return;
    if (drag.baseRevision !== undefined && (drag.documentId !== ws.doc?.id || drag.baseRevision !== ws.doc?.revision)) { cancelTransientDrag(); return; }
    const sp = screenPoint(e);
    const wp = toWorld(e);
    const dx = wp.x - drag.startWorld.x;
    const dy = wp.y - drag.startWorld.y;
    if (drag.kind === 'pan') {
      const nextCamera = { ...drag.startCamera, tx: drag.startCamera.tx + (sp.x - drag.startScreen.x), ty: drag.startCamera.ty + (sp.y - drag.startScreen.y) };
      scheduleFrame(() => ws.setCamera(nextCamera));
    } else if (drag.kind === 'marquee') {
      setMarquee({ x: Math.min(drag.startScreen.x, sp.x), y: Math.min(drag.startScreen.y, sp.y), w: Math.abs(sp.x - drag.startScreen.x), h: Math.abs(sp.y - drag.startScreen.y) });
    } else if (drag.kind === 'move' || drag.kind === 'resize') {
      queueDragPosition(drag.baseDocument ?? doc, drag, dx, dy);
    } else if (drag.kind === 'connect' && drag.fromId) {
      const b = worldBounds(doc.nodes[drag.fromId], doc.nodes);
      setConnectLine({ from: { x: b.x + b.width / 2, y: b.y + b.height / 2 }, to: wp });
    } else if (drag.kind === 'pen') {
      const next = [...(drag.points ?? []), wp];
      drag.points = next;
      setPenPreview(next);
    }
  };

  const onPointerUp = async (e: React.PointerEvent) => {
    const drag = dragRef.current;
    dragRef.current = null;
    capturedPointerRef.current = null;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    frameCallbackRef.current = null;
    pendingDragRef.current = null;
    try { viewportRef.current?.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (!drag || !doc) return;
    const wp = toWorld(e);
    if (drag.kind === 'pan') {
      const sp = screenPoint(e);
      ws.setCamera({ ...drag.startCamera, tx: drag.startCamera.tx + (sp.x - drag.startScreen.x), ty: drag.startCamera.ty + (sp.y - drag.startScreen.y) });
    } else if (drag.kind === 'marquee' && marquee) {
      if (marquee.w > 4 && marquee.h > 4) {
        const x0 = (marquee.x - ws.camera.tx) / ws.camera.scale;
        const y0 = (marquee.y - ws.camera.ty) / ws.camera.scale;
        ws.setSelection(boxSelect(doc, { x: x0, y: y0, width: marquee.w / ws.camera.scale, height: marquee.h / ws.camera.scale }));
      }
      setMarquee(null);
    } else if (drag.kind === 'move' || drag.kind === 'resize') {
      setDragOverlay(null);
      if (drag.documentId !== ws.doc?.id || drag.baseRevision !== ws.doc?.revision) { ws.notify('Canvas changed during drag. Please retry.', 'error'); return; }
      const base = drag.baseDocument ?? doc;
      const dx = wp.x - drag.startWorld.x;
      const dy = wp.y - drag.startWorld.y;
      const ops = drag.kind === 'move'
        ? (() => {
            const snap = ws.controller.snapEnabled ? snapTranslation(base, drag.ids, dx, dy, 6 / ws.camera.scale) : { dx, dy, guides: [] };
            return moveOpsLocal(base, drag.ids, snap.dx, snap.dy);
          })()
        : drag.ids[0] && drag.handle && (dx !== 0 || dy !== 0) ? resizeOps(base, drag.ids[0], drag.handle, dx, dy) : [];
      if (ops.length) await ws.commit(ops, 'user', 'local-user', { documentId: drag.documentId!, revision: drag.baseRevision! });
    } else if (drag.kind === 'connect' && drag.fromId) {
      setConnectLine(null);
      if (drag.documentId !== ws.doc?.id || drag.baseRevision !== ws.doc?.revision) { ws.notify('Canvas changed during connect. Please retry.', 'error'); return; }
      const target = hitTestNodes(doc, wp);
      if (target && target !== drag.fromId) {
        const ops = connectOps(doc, drag.fromId, target, 'visual', getPorts);
        if (ops.length) await ws.commit(ops, 'user', 'local-user', { documentId: drag.documentId!, revision: drag.baseRevision! });
        else ws.notify('No compatible ports for this connection', 'error');
      }
    } else if (drag.kind === 'pen' && drag.points && drag.points.length >= 2) {
      setPenPreview(null);
      if (drag.documentId !== ws.doc?.id || drag.baseRevision !== ws.doc?.revision) { ws.notify('Canvas changed during drawing. Please retry.', 'error'); return; }
      const id = newNodeId('ink', doc);
      const xs = drag.points.map(p => p.x), ys = drag.points.map(p => p.y);
      const minX = Math.min(...xs), minY = Math.min(...ys);
      const rel = drag.points.map(p => [Math.round((p.x - minX) * 10) / 10, Math.round((p.y - minY) * 10) / 10]);
      const z = Math.max(0, ...Object.values(doc.nodes).map(n => n.z)) + 1;
      const node: RcpNode = {
        id, type: 'sketch.ink', componentVersion: 1, parentId: null,
        transform: { x: minX, y: minY, width: Math.max(12, Math.max(...xs) - minX), height: Math.max(12, Math.max(...ys) - minY), rotation: 0 },
        z, locked: false, hidden: false,
        props: { points: rel, color: 'var(--rc-text)', size: 3, thinning: 0.5, smoothing: 0.5 },
        style: {}, bindings: {}, sourceIds: [],
      };
      await ws.commit([{ op: 'add', path: `/nodes/${id}`, value: node as unknown as Json }], 'user', 'local-user', { documentId: drag.documentId!, revision: drag.baseRevision! });
    } else if (drag.kind === 'pen') setPenPreview(null);
  };

  const onPointerCancel = () => cancelTransientDrag();
  const onLostPointerCapture = () => { if (dragRef.current) cancelTransientDrag(); };

  const onAutoLayout = async () => {
    if (!ws.doc) return;
    const baseId = ws.doc.id;
    const baseRev = ws.doc.revision;
    const baseDoc = ws.doc;
    try {
      const preview = await computeAutoLayout(baseDoc);
      const current = latestDocRef.current;
      if (!current || current.id !== baseId || current.revision !== baseRev) { ws.notify('Canvas changed during auto layout. Please retry.', 'error'); return; }
      const ops: PatchOperation[] = Object.entries(preview.positions)
        .filter(([id]) => !baseDoc.nodes[id]?.locked)
        .map(([id, pos]) => ({ op: 'replace', path: `/nodes/${id}/transform/x`, value: pos.x }) as PatchOperation)
        .concat(Object.entries(preview.positions)
          .filter(([id]) => !baseDoc.nodes[id]?.locked)
          .map(([id, pos]) => ({ op: 'replace', path: `/nodes/${id}/transform/y`, value: pos.y }) as PatchOperation));
      if (ops.length) await ws.commit(ops, 'user', 'local-user', { documentId: baseId, revision: baseRev });
      ws.notify(preview.unsatisfiedConstraints.length
        ? `Auto layout applied with ${preview.unsatisfiedConstraints.length} unsatisfied constraint(s) (locked nodes preserved)`
        : 'Auto layout applied (locked nodes preserved)');
    } catch (e) { ws.notify(`Auto layout failed: ${(e as Error).message}`, 'error'); }
  };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const rect = viewportRef.current!.getBoundingClientRect();
    const next = ws.controller.zoomOnWheel(ws.camera, e, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    ws.setCamera(next);
  };

  // World geometry depends only on document content, not on camera position.
  const geometryCache = useMemo(() => {
    const nodeBounds = new Map<string, Rect>();
    const nodeMatrices = new Map<string, Matrix2D>();
    const routeWarnings: string[] = [];
    const edgeGeometry = new Map<string, { bounds: Rect; path: string; kind: RcpEdge['kind']; label?: string; labelAt?: { x: number; y: number } }>();
    if (activeDoc) {
      for (const n of Object.values(activeDoc.nodes)) {
        const m = worldMatrix(n, activeDoc.nodes);
        nodeMatrices.set(n.id, m);
        nodeBounds.set(n.id, worldBounds(n, activeDoc.nodes));
      }
      const lanes = computeEdgeLanes(activeDoc.edges);
      for (const e of Object.values(activeDoc.edges)) {
        const geometry = geometryForEdge(e, activeDoc.nodes, getPorts, lanes.get(e.id));
        if (!geometry) continue;
        if (geometry.warning) routeWarnings.push(`${e.id} · ${geometry.warning}`);
        const bounds = geometry.bounds;
        const label = typeof e.props?.label === 'string' && e.props.label ? e.props.label : undefined;
        edgeGeometry.set(e.id, {
          bounds,
          path: geometry.path,
          kind: e.kind,
          ...(label ? { label, labelAt: geometry.labelPoint } : {}),
        });
      }
    }
    return { nodeBounds, nodeMatrices, edgeGeometry, routeWarnings };
  }, [activeDoc]);
  const boundsCache = geometryCache.nodeBounds;
  const previewCandidate = useMemo(() => {
    if (!preview || !ws.doc || preview.baseRevision !== ws.doc.revision) return null;
    try { return applyPatchOperations(ws.doc, preview.operations as unknown as Json[]).document; }
    catch { return null; }
  }, [preview, ws.doc]);
  const ghostRects = useMemo(() => {
    if (!preview || !previewCandidate || !ws.doc) return [] as { key: string; bounds: Rect; className: string; label: string }[];
    const base = ws.doc;
    const rects: { key: string; bounds: Rect; className: string; label: string }[] = [];
    const explicitIds = new Set<string>();
    const addRect = (key: string, node: RcpNode | undefined, nodes: Record<string, RcpNode>, className: string, label: string) => {
      if (!node) return;
      rects.push({ key, bounds: worldBounds(node, nodes), className, label });
    };
    for (const change of preview.ghost) {
      const [kind, id] = change.objectKey.split('/');
      if (kind !== 'nodes') continue;
      explicitIds.add(id);
      const before = base.nodes[id] ?? (change.before as RcpNode | undefined);
      const after = previewCandidate.nodes[id] ?? (change.after as RcpNode | undefined);
      if (before && after && change.kind === 'modified') {
        const oldBounds = worldBounds(before, base.nodes);
        const nextBounds = worldBounds(after, previewCandidate.nodes);
        if (Math.abs(oldBounds.x - nextBounds.x) > 0.01 || Math.abs(oldBounds.y - nextBounds.y) > 0.01 ||
            Math.abs(oldBounds.width - nextBounds.width) > 0.01 || Math.abs(oldBounds.height - nextBounds.height) > 0.01) {
          rects.push({ key: `${change.objectKey}:before`, bounds: oldBounds, className: 'rc-ghost-before', label: 'Current position' });
        }
      }
      addRect(`${change.objectKey}:after`, after, previewCandidate.nodes, change.kind === 'added' ? 'rc-ghost-add' : 'rc-ghost-modify', 'Proposed position');
      if (change.kind === 'deleted') addRect(`${change.objectKey}:deleted`, before, base.nodes, 'rc-ghost-delete', 'Proposed deletion');
    }
    const modifiedRoots = [...explicitIds].filter(id => base.nodes[id] && previewCandidate.nodes[id]);
    for (const node of Object.values(base.nodes)) {
      if (explicitIds.has(node.id) || !previewCandidate.nodes[node.id]) continue;
      let parentId = node.parentId;
      let inheritedChange = false;
      const seen = new Set<string>();
      while (parentId && !seen.has(parentId)) {
        if (modifiedRoots.includes(parentId)) { inheritedChange = true; break; }
        seen.add(parentId);
        parentId = base.nodes[parentId]?.parentId ?? null;
      }
      if (!inheritedChange) continue;
      const oldBounds = worldBounds(node, base.nodes);
      const nextNode = previewCandidate.nodes[node.id];
      const nextBounds = worldBounds(nextNode, previewCandidate.nodes);
      if (Math.abs(oldBounds.x - nextBounds.x) > 0.01 || Math.abs(oldBounds.y - nextBounds.y) > 0.01 ||
          Math.abs(oldBounds.width - nextBounds.width) > 0.01 || Math.abs(oldBounds.height - nextBounds.height) > 0.01) {
        rects.push({ key: `nodes/${node.id}:inherited-before`, bounds: oldBounds, className: 'rc-ghost-before', label: 'Current inherited position' });
        rects.push({ key: `nodes/${node.id}:inherited-after`, bounds: nextBounds, className: 'rc-ghost-modify', label: 'Proposed inherited position' });
      }
    }
    return rects;
  }, [preview, previewCandidate, ws.doc]);

  const view = useMemo(() => {
    if (!activeDoc) return { vb: { x: 0, y: 0, width: 1200, height: 800 }, nodes: [] as RcpNode[], edges: [] as { id: string; path: string; kind: RcpEdge['kind']; label?: string; labelAt?: { x: number; y: number } }[] };
    const vb = visibleBounds(ws.camera, viewportSize);
    const padded: Rect = { x: vb.x - 100, y: vb.y - 100, width: vb.width + 200, height: vb.height + 200 };
    const nodes = Object.values(activeDoc.nodes).filter(n => !n.hidden).filter(n => {
      const b = dragOverlay?.nodeBounds.get(n.id) ?? boundsCache.get(n.id);
      return b ? rectsIntersect(b, padded) : false;
    }).sort((a, b) => a.z - b.z);
    const edges: { id: string; path: string; kind: RcpEdge['kind']; label?: string; labelAt?: { x: number; y: number } }[] = [];
    for (const [id, baseGeometry] of geometryCache.edgeGeometry) {
      const g = dragOverlay?.edgeGeometry.get(id) ?? baseGeometry;
      if (rectsIntersect(g.bounds, padded)) edges.push({ id, path: g.path, kind: g.kind, ...(g.label ? { label: g.label, labelAt: g.labelAt } : {}) });
    }
    return { vb, nodes, edges };
  }, [activeDoc, geometryCache, dragOverlay, ws.camera, viewportSize]);
  // Browser-side text correction for auto-sized cards: only when rendered content overflows
  // by more than 1 CSS px, coalesced into RAF, limited to 3 grow-only rounds per node and
  // committed through the normal optimistic-revision transaction path.
  const fitRoundsRef = useRef<Map<string, number>>(new Map());
  const fitDocRef = useRef<string | null>(null);
  const fitBusyRef = useRef(false);
  useEffect(() => {
    if (!activeDoc) return;
    if (fitDocRef.current !== activeDoc.id) {
      fitDocRef.current = activeDoc.id;
      fitRoundsRef.current.clear();
    }
    let cancelled = false;
    const run = () => {
      if (cancelled || fitBusyRef.current || !viewportRef.current || !activeDoc) return;
      const ops: PatchOperation[] = [];
      for (const node of Object.values(activeDoc.nodes)) {
        if (node.style?.autoSize !== true) continue;
        const el = viewportRef.current.querySelector(`[data-node-id="${node.id}"] [data-rcp-card="true"]`) as HTMLElement | null;
        if (!el) continue;
        const dw = el.scrollWidth - el.clientWidth;
        const dh = el.scrollHeight - el.clientHeight;
        if (dw <= 1 && dh <= 1) continue;
        const rounds = fitRoundsRef.current.get(node.id) ?? 0;
        if (rounds >= 3) continue;
        fitRoundsRef.current.set(node.id, rounds + 1);
        ops.push(
          { op: 'replace', path: `/nodes/${node.id}/transform/width`, value: Math.ceil(node.transform.width + Math.max(0, dw) + 2) },
          { op: 'replace', path: `/nodes/${node.id}/transform/height`, value: Math.ceil(node.transform.height + Math.max(0, dh) + 2) },
        );
      }
      if (ops.length) {
        fitBusyRef.current = true;
        void ws.commit(ops).finally(() => { fitBusyRef.current = false; });
      }
    };
    const raf = requestAnimationFrame(run);
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts?.ready) void fonts.ready.then(() => { if (!cancelled) requestAnimationFrame(run); });
    return () => { cancelled = true; cancelAnimationFrame(raf); };
  }, [activeDoc, ws.commit]);

  const gridStep = 20 * ws.camera.scale;
  const dark = ws.theme === 'midnight' || ws.theme === 'blueprint';

  if (!activeDoc) return null;

  const renderNodeEl = (node: RcpNode) => {
    const renderNode = dragOverlay?.nodes.get(node.id) ?? node;
    const isGroupNode = renderNode.type === 'primitive.group';
    const selected = ws.selection.includes(node.id);
    const resolved = resolveNodeProps(node, activeDoc.variables);
    const matrix = dragOverlay?.nodeMatrices.get(node.id) ?? geometryCache.nodeMatrices.get(node.id) ?? worldMatrix(node, activeDoc.nodes);
    return (
      <div
        key={node.id}
        data-node-id={node.id}
        data-node-type={node.type}
        onPointerDown={e => onNodePointerDown(e, node)}
        style={{
          ...nodeStyle(renderNode, matrix, ws.camera),
          pointerEvents: isGroupNode ? 'none' : 'auto',
          borderRadius: renderNode.type === 'primitive.ellipse' ? '50%' : 'var(--rc-radius-md)',
          border: selected ? '1.5px solid var(--rc-organic)' : isGroupNode ? 'none' : renderNode.type === 'primitive.frame' ? '1px solid var(--rc-border)' : '1px solid color-mix(in srgb, var(--rc-border) 80%, transparent)',
          background: isGroupNode || renderNode.type === 'primitive.frame' ? 'transparent' : 'var(--rc-surface)',
          boxShadow: selected ? '0 0 0 3px color-mix(in srgb, var(--rc-organic) 18%, transparent)' : isGroupNode ? 'none' : 'var(--rc-shadow)',
          opacity: node.locked ? 0.92 : 1,
          overflow: 'visible',
          cursor: node.locked ? 'not-allowed' : ws.tool === 'connect' ? 'crosshair' : 'move',
        }}
      >
        <div style={{ width: renderNode.transform.width, height: renderNode.transform.height, transform: `scale(${ws.camera.scale})`, transformOrigin: '0 0', overflow: node.type === 'primitive.frame' ? 'visible' : 'hidden', borderRadius: 'inherit', pointerEvents: isGroupNode ? 'none' : 'auto' }}>
          <NodeRenderer
            node={node}
            resolvedProps={resolved}
            variables={activeDoc.variables}
            dark={dark}
            selected={selected}
            onControlStart={() => { /* transient begins on first input */ }}
            onControlTransient={value => {
              const v = Object.entries(node.bindings).find(([, target]) => target && activeDoc.variables[target.split('.')[0]])?.[1];
              if (v) ws.setControlTransient(v.split('.')[0], value);
            }}
            onControlCommit={value => {
              const v = Object.entries(node.bindings).find(([, target]) => target && activeDoc.variables[target.split('.')[0]])?.[1];
              if (v) void ws.commitControl(v.split('.')[0], value);
            }}
            onSimulationAction={ws.simulationAction}
            simPlaying={ws.simPlaying}
          />
        </div>
        {node.locked && <span title="Locked" style={{ position: 'absolute', top: -8, right: -8, borderRadius: 999, background: 'var(--rc-surface)', border: '1px solid var(--rc-border)', padding: 2, display: 'flex' }}><Lock size={11} /></span>}
        {selected && !node.locked && ws.tool === 'select' && RESIZE_HANDLES.map(h => (
          <div key={h.id} data-handle={h.id}
            onPointerDown={e => onHandlePointerDown(e, node, h.id)}
            style={{ position: 'absolute', left: `calc(${h.x * 100}% - 4px)`, top: `calc(${h.y * 100}% - 4px)`, width: 9, height: 9, borderRadius: 2, background: 'var(--rc-surface)', border: '1.5px solid var(--rc-organic)', cursor: h.cursor, pointerEvents: 'auto' }} />
        ))}
        {ws.tool === 'connect' && selected && <div data-port-out="true" style={{ position: 'absolute', right: -6, top: '50%', width: 12, height: 12, borderRadius: '50%', background: 'var(--rc-organic)', border: '2px solid var(--rc-surface)' }} />}
      </div>
    );
  };

  return (
    <div className="rc-canvas-shell" style={{ position: 'relative', flex: 1, minWidth: 0, overflow: 'hidden', background: 'var(--rc-canvas)' }}>
      {geometryCache.routeWarnings.length > 0 && <div role="status" style={{ position: 'absolute', zIndex: 5, top: 8, left: 8, padding: '6px 10px', borderRadius: 8, background: 'var(--rc-surface)', color: 'var(--rc-danger)' }}>{geometryCache.routeWarnings.join('；')}</div>}
      <div
        ref={viewportRef}
        data-rcp-viewport="true"
        aria-label="Rivulet canvas viewport"
        data-drag-invalidated-nodes={dragOverlay?.nodeBounds.size ?? 0}
        data-drag-invalidated-edges={dragOverlay?.edgeGeometry.size ?? 0}
        onPointerDown={onViewportPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onLostPointerCapture}
        onWheel={onWheel}
        onDragStart={e => e.preventDefault()}
        style={{
          position: 'absolute', inset: 0, touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none',
          cursor: ws.tool === 'hand' || ws.controller.spaceDown ? 'grab' : ws.tool === 'select' ? 'default' : 'crosshair',
          backgroundImage: showGrid ? `radial-gradient(circle, var(--rc-grid) 1px, transparent 1px)` : undefined,
          backgroundSize: showGrid ? `${Math.max(8, gridStep)}px ${Math.max(8, gridStep)}px` : undefined,
          backgroundPosition: `${ws.camera.tx}px ${ws.camera.ty}px`,
        }}
      >
        {/* Group boxes sit below edges so connectors are never hidden behind group chrome. */}
        <div data-rcp-group-layer="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 4 }}>
          {view.nodes.filter(n => n.type === 'primitive.group').map(renderNodeEl)}
        </div>

        {/* Edges stay behind DOM nodes. */}
        <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 5 }} aria-label="Canvas edges">
          <defs>
            <marker id="rcp-edge-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" markerUnits="strokeWidth" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
            </marker>
          </defs>
          <g transform={`translate(${ws.camera.tx} ${ws.camera.ty}) scale(${ws.camera.scale})`}>
            {view.edges.map(edge => (
              <path key={edge.id} d={edge.path} fill="none"
                className={edge.kind === 'data' ? 'rc-edge-data' : 'rc-edge-visual'}
                strokeWidth={1.8 / ws.camera.scale} data-edge-id={edge.id}
                markerEnd="url(#rcp-edge-arrow)" />
            ))}
            {view.edges.map(edge => edge.label && edge.labelAt ? (
              <text key={`label-${edge.id}`} x={edge.labelAt.x} y={edge.labelAt.y - 5 / ws.camera.scale}
                textAnchor="middle" fontSize={11 / ws.camera.scale} fill="var(--rc-muted)"
                style={{ paintOrder: 'stroke', stroke: 'var(--rc-canvas)', strokeWidth: 3 / ws.camera.scale }}>{edge.label}</text>
            ) : null)}
          </g>
        </svg>

        {/* DOM node layer */}
        <div data-rcp-node-layer="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 10 }}>
          {view.nodes.filter(n => n.type !== 'primitive.group').map(renderNodeEl)}
        </div>

        {/* Candidate edges from the Ghost candidate document (read-only, above base edges, below nodes). */}
        {previewCandidate && preview && preview.baseRevision === ws.doc?.revision && (
          <svg data-ghost-edges="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 6 }} aria-label="Ghost candidate edges">
            <g transform={`translate(${ws.camera.tx} ${ws.camera.ty}) scale(${ws.camera.scale})`}>
              {preview.ghost.filter(g => g.objectKey.startsWith('edges/')).map(g => {
                const id = g.objectKey.slice(6);
                const candEdge = previewCandidate.edges[id];
                const baseEdge = activeDoc.edges[id];
                const edge = candEdge ?? baseEdge;
                if (!edge) return null;
                const d = svgPathFromEdge(edge, candEdge ? previewCandidate.nodes : activeDoc.nodes);
                return <path key={id} data-ghost-edge-id={id} data-ghost-edge-kind={g.kind} d={d} fill="none"
                  stroke={g.kind === 'deleted' ? 'var(--rc-danger)' : 'var(--rc-agent)'} strokeWidth={2 / ws.camera.scale}
                  strokeDasharray={g.kind === 'deleted' ? `${4 / ws.camera.scale} ${4 / ws.camera.scale}` : `${8 / ws.camera.scale} ${4 / ws.camera.scale}`} opacity={0.85} />;
              })}
            </g>
          </svg>
        )}

        {/* Read-only candidate nodes reusing NodeRenderer on the candidate document. */}
        {previewCandidate && preview && preview.baseRevision === ws.doc?.revision && (
          <div data-ghost-layer="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 15 }} aria-label="Ghost candidate content">
            {preview.ghost.filter(g => g.objectKey.startsWith('nodes/') && g.kind !== 'deleted').map(g => {
              const id = g.objectKey.slice(6);
              const candNode = previewCandidate.nodes[id];
              if (!candNode || candNode.hidden) return null;
              const matrix = worldMatrix(candNode, previewCandidate.nodes);
              const angle = Math.atan2(matrix[1], matrix[0]) * 180 / Math.PI;
              return (
                <div key={id} data-ghost-candidate-id={id} style={{
                  position: 'absolute', left: 0, top: 0, width: candNode.transform.width * ws.camera.scale, height: candNode.transform.height * ws.camera.scale,
                  transform: `translate(${(matrix[4] * ws.camera.scale + ws.camera.tx).toFixed(2)}px, ${(matrix[5] * ws.camera.scale + ws.camera.ty).toFixed(2)}px) rotate(${angle.toFixed(2)}deg)`,
                  transformOrigin: '0 0', pointerEvents: 'none', opacity: 0.88,
                  outline: '2px dashed var(--rc-agent)', outlineOffset: 2, borderRadius: 'var(--rc-radius-md)',
                  background: 'color-mix(in srgb, var(--rc-surface) 82%, transparent)', boxSizing: 'border-box',
                }}>
                  <NodeRenderer
                    node={candNode}
                    resolvedProps={resolveNodeProps(candNode, previewCandidate.variables)}
                    variables={previewCandidate.variables}
                    dark={dark}
                    readOnly
                  />
                </div>
              );
            })}
          </div>
        )}

        {/* Pins and interaction guides stay above nodes. */}
        <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 20 }} aria-label="Canvas annotations and guides">
          <g transform={`translate(${ws.camera.tx} ${ws.camera.ty}) scale(${ws.camera.scale})`}>
            {Object.values(activeDoc.annotations).map(a => {
              const target = a.targetId ? activeDoc.nodes[a.targetId] : undefined;
              const b = target ? (dragOverlay?.nodeBounds.get(target.id) ?? boundsCache.get(target.id) ?? worldBounds(target, activeDoc.nodes)) : undefined;
              const anchored = a.anchor && Number.isFinite(a.anchor.x) && Number.isFinite(a.anchor.y) ? a.anchor : null;
              const point = b ? { x: b.x + b.width - 8, y: b.y - 8 } : anchored;
              if (!point) return null;
              return <g key={a.id} data-annotation-pin-id={a.id} transform={`translate(${point.x} ${point.y})`}
                style={{ pointerEvents: 'all', cursor: 'pointer' }} onPointerDown={e => e.stopPropagation()}
                onClick={e => { e.stopPropagation(); onAnnotationClick?.(a.id); }}>
                <circle r={Math.max(7, 9 / ws.camera.scale)} className="rc-annotation-pin" />
                <title>{`${a.text} — click to edit`}</title>
              </g>;
            })}
            {ghostRects.map(g => <rect key={g.key} data-ghost-rect={g.key} x={g.bounds.x - 4} y={g.bounds.y - 4}
              width={g.bounds.width + 8} height={g.bounds.height + 8} rx={8} className={g.className}
              strokeWidth={2 / ws.camera.scale}><title>{g.label}</title></rect>)}
            {connectLine && <line x1={connectLine.from.x} y1={connectLine.from.y} x2={connectLine.to.x} y2={connectLine.to.y}
              stroke="var(--rc-organic)" strokeWidth={2 / ws.camera.scale} strokeDasharray={`${6 / ws.camera.scale} ${4 / ws.camera.scale}`} />}
            {penPreview && penPreview.length > 1 && <polyline fill="none" stroke="var(--rc-text)" strokeWidth={3 / ws.camera.scale}
              points={penPreview.map(p => `${p.x},${p.y}`).join(' ')} />}
          </g>
          {marquee && <rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h}
            fill="color-mix(in srgb, var(--rc-organic) 12%, transparent)" stroke="var(--rc-organic)" strokeDasharray="4 3" strokeWidth={1} />}
        </svg>

      </div>

      {/* Floating toolbar */}
      <div className="rc-glass rc-toolbar" role="toolbar" aria-label="Canvas tools"
        style={{ position: 'absolute', left: '50%', bottom: 20, transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 4, padding: 6, borderRadius: 'var(--rc-radius-lg)', zIndex: 30 }}>
        {TOOLS.map(t => (
          <button key={t.id} type="button" className={`rc-btn rc-btn-icon rc-btn-ghost rc-tooltip ${ws.tool === t.id ? 'rc-btn-active' : ''}`}
            data-tooltip={t.label} aria-label={t.label} aria-pressed={ws.tool === t.id} onClick={() => ws.setTool(t.id)}>
            {t.icon}
          </button>
        ))}
        <span style={{ width: 1, height: 20, background: 'var(--rc-border)', margin: '0 4px' }} />
        <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost rc-tooltip" data-tooltip="Undo (Ctrl+Z)" aria-label="Undo" disabled={!ws.history.undoDepth} onClick={() => void ws.undo()}><Undo2 size={16} /></button>
        <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost rc-tooltip" data-tooltip="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!ws.history.redoDepth} onClick={() => void ws.redo()}><Redo2 size={16} /></button>
        <button type="button" className={`rc-btn rc-btn-icon rc-btn-ghost rc-tooltip ${showGrid ? 'rc-btn-active' : ''}`} data-tooltip="Toggle grid" aria-label="Toggle grid" aria-pressed={showGrid} onClick={() => setShowGrid(v => !v)}><Grid2x2 size={16} /></button>
        <button type="button" className={`rc-btn rc-btn-icon rc-btn-ghost rc-tooltip ${lowPerf ? 'rc-btn-active' : ''}`} data-tooltip="Low performance mode" aria-label="Low performance mode" aria-pressed={lowPerf} onClick={() => { setLowPerf(v => !v); document.documentElement.classList.toggle('rc-low-perf', !lowPerf); }}><Zap size={16} /></button>
        <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost rc-tooltip" data-tooltip="Auto layout (ELK preview, locked nodes preserved)" aria-label="Auto layout" onClick={() => void onAutoLayout()}><LayoutGrid size={16} /></button>
      </div>

      {/* Zoom & fit controls */}
      <div className="rc-glass" style={{ position: 'absolute', right: 16, bottom: 20, display: 'flex', alignItems: 'center', gap: 4, padding: 5, borderRadius: 'var(--rc-radius-md)', zIndex: 30 }}>
        <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost" aria-label="Zoom out" onClick={() => ws.setCamera(c => ({ ...c, scale: Math.max(0.2, c.scale / 1.2) }))}><ZoomOut size={15} /></button>
        <span className="rc-mono" style={{ minWidth: 44, textAlign: 'center' }}>{Math.round(ws.camera.scale * 100)}%</span>
        <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost" aria-label="Zoom in" onClick={() => ws.setCamera(c => ({ ...c, scale: Math.min(3, c.scale * 1.2) }))}><ZoomIn size={15} /></button>
        <button type="button" className="rc-btn rc-btn-icon rc-btn-ghost" aria-label="Fit all" data-tooltip="Fit all (Shift+))" onClick={ws.fitAll}><Maximize2 size={15} /></button>
      </div>

      {/* Minimap */}
      <Minimap doc={activeDoc} camera={ws.camera} viewportRef={viewportRef} boundsCache={boundsCache} overlayBounds={minimapOverlay} onNavigate={c => ws.setCamera(c)} />
    </div>
  );
}

function moveOpsLocal(doc: RcpDocument, ids: string[], dx: number, dy: number): PatchOperation[] {
  const ops: PatchOperation[] = [];
  if (dx === 0 && dy === 0) return ops;
  for (const id of selectionMoveRoots(ids, doc.nodes)) {
    const n = doc.nodes[id];
    if (!n || n.locked) continue;
    const delta = worldDeltaToParentLocal(n.parentId, doc.nodes, dx, dy);
    const nx = Number((n.transform.x + delta.x).toFixed(4));
    const ny = Number((n.transform.y + delta.y).toFixed(4));
    if (nx !== n.transform.x) ops.push({ op: 'replace', path: `/nodes/${id}/transform/x`, value: nx });
    if (ny !== n.transform.y) ops.push({ op: 'replace', path: `/nodes/${id}/transform/y`, value: ny });
  }
  return ops;
}

function buildDragOverlay(
  doc: RcpDocument,
  ops: PatchOperation[],
  childrenByParent: Map<string, string[]>,
  edgesByNode: Map<string, Set<string>>,
  lanes: Map<string, number>,
): DragOverlay {
  const transformUpdates = new Map<string, Partial<RcpNode['transform']>>();
  for (const op of ops) {
    if (op.op !== 'add' && op.op !== 'replace') continue;
    if (typeof op.value !== 'number') continue;
    const match = op.path.match(/^\/nodes\/([^/]+)\/transform\/(x|y|width|height|rotation)$/);
    if (!match) continue;
    const [, id, field] = match;
    const update = transformUpdates.get(id) ?? {};
    update[field as keyof RcpNode['transform']] = op.value;
    transformUpdates.set(id, update);
  }
  const nodes = new Map<string, RcpNode>();
  const lookup = Object.create(doc.nodes) as Record<string, RcpNode>;
  for (const [id, transform] of transformUpdates) {
    const base = doc.nodes[id];
    if (!base) continue;
    const updated = { ...base, transform: { ...base.transform, ...transform } };
    nodes.set(id, updated);
    lookup[id] = updated;
  }

  const affected = new Set(nodes.keys());
  const queue = [...affected];
  for (let i = 0; i < queue.length; i++) {
    for (const child of childrenByParent.get(queue[i]) ?? []) {
      if (!affected.has(child)) { affected.add(child); queue.push(child); }
    }
  }
  const nodeMatrices = new Map<string, Matrix2D>();
  const nodeBounds = new Map<string, Rect>();
  const affectedEdges = new Set<string>();
  for (const id of affected) {
    const node = lookup[id];
    if (!node) continue;
    nodeMatrices.set(id, worldMatrix(node, lookup));
    nodeBounds.set(id, worldBounds(node, lookup));
    for (const edgeId of edgesByNode.get(id) ?? []) affectedEdges.add(edgeId);
  }
  const edgeGeometry = new Map<string, { bounds: Rect; path: string; kind: RcpEdge['kind'] }>();
  for (const id of affectedEdges) {
    const edge = doc.edges[id];
    if (!edge) continue;
    const geometry = geometryForEdge(edge, lookup, getPorts, lanes.get(id), true);
    if (geometry) edgeGeometry.set(id, { bounds: geometry.bounds, path: geometry.path, kind: edge.kind });
  }
  return { nodes, nodeMatrices, nodeBounds, edgeGeometry };
}

function Minimap({ doc, camera, viewportRef, boundsCache, overlayBounds, onNavigate }: { doc: RcpDocument; camera: Camera; viewportRef: React.RefObject<HTMLDivElement | null>; boundsCache: Map<string, Rect>; overlayBounds?: Map<string, Rect>; onNavigate: (c: Camera) => void }) {
  const bounds = useMemo(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of Object.values(doc.nodes)) {
      if (node.hidden) continue;
      const b = overlayBounds?.get(node.id) ?? boundsCache.get(node.id);
      if (!b) continue;
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.width); maxY = Math.max(maxY, b.y + b.height);
    }
    if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 600, height: 400 };
    const x = minX - 40, y = minY - 40;
    return { x, y, width: Math.max(200, maxX - x + 40), height: Math.max(160, maxY - y + 40) };
  }, [doc, boundsCache, overlayBounds]);
  const rects = useMemo(() => Object.values(doc.nodes).filter(n => !n.hidden).map(n => {
    const b = overlayBounds?.get(n.id) ?? boundsCache.get(n.id);
    return b ? { id: n.id, b } : null;
  }).filter((r): r is { id: string; b: Rect } => !!r), [doc, boundsCache, overlayBounds]);
  const W = 168, H = 112;
  const sx = W / bounds.width, sy = H / bounds.height;
  const vp = viewportRef.current;
  const vw = (vp?.clientWidth ?? 1200) / camera.scale, vh = (vp?.clientHeight ?? 800) / camera.scale;
  const vx = -camera.tx / camera.scale, vy = -camera.ty / camera.scale;
  return (
    <div className="rc-glass" style={{ position: 'absolute', right: 16, bottom: 70, padding: 6, borderRadius: 'var(--rc-radius-sm)', zIndex: 29 }}
      data-minimap-overlay-x={overlayBounds?.size ? (overlayBounds.values().next().value?.x ?? '') : ''}
      aria-label="Minimap" title="Click to navigate">
      <svg width={W} height={H} style={{ display: 'block', cursor: 'pointer' }} onClick={e => {
        const r = e.currentTarget.getBoundingClientRect();
        const wx = bounds.x + (e.clientX - r.left) / sx;
        const wy = bounds.y + (e.clientY - r.top) / sy;
        const cv = viewportRef.current;
        onNavigate({ ...camera, tx: (cv?.clientWidth ?? 1200) / 2 - wx * camera.scale, ty: (cv?.clientHeight ?? 800) / 2 - wy * camera.scale });
      }}>
        <rect width={W} height={H} fill="var(--rc-canvas)" rx={4} />
        {rects.map(({ id, b }) => <rect key={id} x={(b.x - bounds.x) * sx} y={(b.y - bounds.y) * sy}
          width={Math.max(2, b.width * sx)} height={Math.max(2, b.height * sy)} fill="var(--rc-organic)" opacity={0.55} rx={1} />)}
        <rect x={(vx - bounds.x) * sx} y={(vy - bounds.y) * sy} width={vw * sx} height={vh * sy}
          fill="none" stroke="var(--rc-agent)" strokeWidth={1.5} />
      </svg>
    </div>
  );
}
