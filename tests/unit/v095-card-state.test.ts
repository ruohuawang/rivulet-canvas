import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from '@rcp/protocol';
import { readCardForInsertion, refreshCard, type CanvasCardState } from '../../packages/adapter-deepseek/src/card-state';

const card = (): CanvasCardState => ({ id: 'doc', title: 'old', ids: ['missing'], revision: 0, thumbnail: [], owner: Symbol() });
describe('canvas card session lifecycle', () => {
  it('rejects an in-flight read after replacement, preserving the newer card', async () => {
    const first = card(), next = card(), cards = new Map([['session', first]]);
    let finish!: (doc: ReturnType<typeof createEmptyDocument>) => void;
    const pending = readCardForInsertion(cards, 'session', first, () => new Promise(resolve => { finish = resolve; }));
    cards.set('session', next);
    finish(createEmptyDocument('read'));
    await expect(pending).rejects.toThrow('提问卡片已变化');
    expect(cards.get('session')).toBe(next);
  });
  it('drops deleted selections and refreshes whole-document thumbnails at the new revision', () => {
    const doc = createEmptyDocument('new'); doc.revision = 2;
    expect(refreshCard(card(), doc)).toBeNull();
    expect(refreshCard({ ...card(), ids: [] }, doc)).toMatchObject({ revision: 2, title: doc.title, ids: [] });
  });
});
