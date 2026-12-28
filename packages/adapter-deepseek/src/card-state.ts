import type { RcpDocument } from '@rcp/protocol';

export type CanvasCardState = {
  id: string; title: string; ids: string[]; revision: number;
  thumbnail: { x: number; y: number; width: number; height: number }[]; owner: symbol;
};

/** Reject a read that completed after the user replaced or removed the card. */
export async function readCardForInsertion(
  cards: Map<string, CanvasCardState>, session: string, card: CanvasCardState,
  read: () => Promise<RcpDocument>,
): Promise<RcpDocument> {
  const document = await read();
  if (cards.get(session) !== card) throw new Error('提问卡片已变化，请重新选择');
  return document;
}

export function refreshCard(card: CanvasCardState, document: RcpDocument): CanvasCardState | null {
  const ids = card.ids.filter(id => Boolean(document.nodes[id]));
  if (card.ids.length && !ids.length) return null;
  const thumbIds = ids.length ? ids : Object.keys(document.nodes);
  return { ...card, ids, title: document.title, revision: document.revision,
    thumbnail: thumbIds.map(id => document.nodes[id]?.transform).filter(Boolean).slice(0, 100) };
}
