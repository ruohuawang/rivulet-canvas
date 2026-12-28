/** Select a presentation without changing RCP data. */
import type { RcpNode } from '@rcp/protocol';
import type { ContentBlock } from '@rcp/sdk';

export type RendererKind = 'markdown' | 'math' | 'table' | 'chart' | 'scene' | 'control' | 'document' | 'component';

export function rendererFor(node: RcpNode): RendererKind {
  if (node.type === 'rich.markdown') return 'markdown';
  if (node.type === 'rich.latex') return 'math';
  if (node.type === 'rich.table') return 'table';
  if (node.type === 'rich.document') return 'document';
  if (node.type.startsWith('control.')) return 'control';
  if (node.type.startsWith('display.') || node.type.startsWith('math.function')) return 'chart';
  if (node.type.startsWith('primitive.') || node.type.startsWith('workflow.')) return 'scene';
  return 'component';
}

/** Interpret optional document blocks without rewriting unknown RCP fields. */
export function contentBlock(value: unknown, index: number): ContentBlock | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const b = value as Record<string, unknown>;
  const id = typeof b.id === 'string' ? b.id : `block-${index}`;
  const kind = b.kind ?? b.type;
  if (kind === 'markdown' || kind === 'text' || kind === 'paragraph') {
    const source = b.source ?? b.text;
    return typeof source === 'string' ? { kind: 'markdown', id, source } : null;
  }
  if (kind === 'math' && typeof (b.latex ?? b.tex) === 'string')
    return { kind, id, latex: String(b.latex ?? b.tex), display: b.display !== false };
  if ((kind === 'chart' || kind === 'control' || kind === 'objectRef') && typeof (b.componentId ?? b.objectId) === 'string')
    return { kind: kind === 'objectRef' ? 'chart' : kind, id, componentId: String(b.componentId ?? b.objectId) };
  if (kind === 'scene' && typeof b.sceneId === 'string') return { kind, id, sceneId: b.sceneId, mode: b.mode === 'editable' ? 'editable' : 'preview' };
  if ((kind === 'steps' || kind === 'comparison' || kind === 'books') && Array.isArray(b.items)) {
    const title = typeof b.title === 'string' ? b.title : '';
    const items = b.items.slice(0, 100).filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v));
    const str = (v: unknown) => typeof v === 'string' ? v : '';
    if (kind === 'steps') return { kind, id, title, items: items.map(v => ({ title: str(v.title), description: str(v.description) })) };
    if (kind === 'comparison') return { kind, id, title, items: items.map(v => ({ title: str(v.title), detail: str(v.detail),
      rating: str(v.rating), value: typeof v.value === 'number' && Number.isFinite(v.value) ? Math.max(0, Math.min(100, v.value)) : 0 })) };
    return { kind, id, title, items: items.map(v => ({ title: str(v.title), author: str(v.author), description: str(v.description),
      highlights: Array.isArray(v.highlights) ? v.highlights.filter((x): x is string => typeof x === 'string').slice(0, 20) : [],
      ...(typeof v.assetId === 'string' ? { assetId: v.assetId } : {}) })) };
  }
  if (kind === 'asset' && typeof b.assetId === 'string') return { kind, id, assetId: b.assetId };
  return null;
}
