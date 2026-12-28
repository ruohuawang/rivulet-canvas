import type { Camera, Json, PatchOperation, RcpDocument } from '@rcp/protocol';
import { clampScale, zoomAtPoint, type Point } from '@rcp/scene';

export type ToolMode = 'select' | 'hand' | 'rect' | 'ellipse' | 'frame' | 'connect' | 'text' | 'pen' | 'annotation';
export type GestureKind = 'idle' | 'selecting' | 'dragging' | 'resizing' | 'connecting' | 'drawing' | 'editing';
export type ShortcutAction = 'undo' | 'redo' | 'delete' | 'group' | 'ungroup' | 'fitSelection' | 'fitAll' | 'escape' | 'nudge' | 'none';

export interface GestureSnapshot {
  camera: Camera;
  selection: string[];
  startWorld: Point;
  startScreen: Point;
  startDoc: RcpDocument;
}

export class EditorController {
  mode: ToolMode = 'select';
  gesture: GestureKind = 'idle';
  snapshot: GestureSnapshot | null = null;
  spaceDown = false;
  snapEnabled = true;

  begin(kind: GestureKind, snapshot: Omit<GestureSnapshot, 'startDoc'>, doc: RcpDocument): void {
    if (this.gesture !== 'idle') throw new Error(`Cannot begin gesture "${kind}" while "${this.gesture}" is active`);
    this.gesture = kind;
    this.snapshot = { ...snapshot, startDoc: structuredClone(doc) };
  }

  cancel(): boolean {
    if (this.gesture === 'idle') return false;
    this.gesture = 'idle';
    this.snapshot = null;
    return true; // caller restores snapshot
  }

  commit(): boolean {
    if (this.gesture === 'idle') return false;
    this.gesture = 'idle';
    this.snapshot = null;
    return true;
  }

  zoomOnWheel(camera: Camera, e: { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; metaKey: boolean }, localPoint: Point): Camera {
    const isPinch = e.ctrlKey || e.metaKey;
    const isMouseWheel = e.deltaMode !== 0 || (Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
    if (isPinch || isMouseWheel) {
      const factor = Math.exp(-e.deltaY * (isPinch ? 0.01 : 0.0022));
      return zoomAtPoint(camera, localPoint, factor);
    }
    return { ...camera, tx: camera.tx - e.deltaX, ty: camera.ty - e.deltaY, scale: clampScale(camera.scale) };
  }
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function interpretShortcut(e: KeyboardEvent, selection: string[], doc: RcpDocument, camera: Camera): { action: ShortcutAction; ops?: PatchOperation[]; preventDefault?: boolean } {
  if (isEditableTarget(e.target)) return { action: 'none' };
  const meta = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (meta && key === 'z') return { action: e.shiftKey ? 'redo' : 'undo', preventDefault: true };
  if (meta && key === 'y') return { action: 'redo', preventDefault: true };
  if (meta && key === 'g') return { action: e.shiftKey ? 'ungroup' : 'group', preventDefault: true };
  if (e.key === 'Delete' || e.key === 'Backspace') return { action: 'delete', preventDefault: true };
  if (e.key === 'Escape') return { action: 'escape', preventDefault: true };
  if (e.shiftKey && e.key === '!') return { action: 'fitSelection', preventDefault: true };
  if (e.shiftKey && e.key === ')') return { action: 'fitAll', preventDefault: true };
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    const step = (e.shiftKey ? 10 : 1) / camera.scale;
    const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
    const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
    const ops: PatchOperation[] = [];
    for (const id of selection) {
      const n = doc.nodes[id];
      if (!n || n.locked || n.parentId) continue;
      ops.push({ op: 'replace', path: `/nodes/${id}/transform/x`, value: Number((n.transform.x + dx).toFixed(4)) });
      ops.push({ op: 'replace', path: `/nodes/${id}/transform/y`, value: Number((n.transform.y + dy).toFixed(4)) });
    }
    return { action: 'nudge', ops, preventDefault: true };
  }
  return { action: 'none' };
}

export function nodeCreationOps(doc: RcpDocument, id: string, type: string, worldPoint: Point, size: { width: number; height: number }, props: Record<string, Json>, z: number): PatchOperation[] {
  const node = {
    id, type, componentVersion: 1, parentId: null,
    transform: { x: worldPoint.x, y: worldPoint.y, width: size.width, height: size.height, rotation: 0 },
    z, locked: false, hidden: false, props, style: {}, bindings: {}, sourceIds: [],
  };
  return [{ op: 'add', path: `/nodes/${id}`, value: node as unknown as Json }];
}
