import { describe, expect, it } from 'vitest';
import { WORK_ITEM_SOURCES, workItemSchema, homeConfigOutputSchema, type WorkItem } from './home-work-items.js';

const frozenCard: WorkItem = {
  id: 'card_frozen:card-1',
  kind: 'card_frozen',
  source: 'bank',
  severity: 'action',
  titleKey: 'work.card_frozen',
  link: '/bank/cards/card-1',
  reasonCode: 'card.frozen_by_owner',
};

describe('Home work items (HM-dashboard-03)', () => {
  it('refuses a kind answered by a service that does not own it', () => {
    expect(workItemSchema.safeParse({ ...frozenCard, source: 'pay' }).success).toBe(false);
    const rooms = { identity: '/verification', bank: '/bank/cards', pay: '/pay/settlements', trade: '/trade/positions' };
    for (const [kind, source] of Object.entries(WORK_ITEM_SOURCES))
      expect(workItemSchema.safeParse({ ...frozenCard, id: `${kind}:1`, kind, source, link: rooms[source] }).success, kind).toBe(true);
  });

  it('keeps a blank owner value blank', () => {
    const blank = {
      workListCap: null,
      workListOrder: null,
      searchResultCap: null,
      noticeStripLimit: null,
      recentActivityLimit: null,
      revision: 0,
    };
    expect(homeConfigOutputSchema.parse(blank)).toEqual(blank);
    const { noticeStripLimit: _absent, ...older } = blank;
    expect(homeConfigOutputSchema.parse(older).noticeStripLimit).toBeNull();
    const { recentActivityLimit: _none, ...beforeLimit } = blank;
    expect(homeConfigOutputSchema.parse(beforeLimit).recentActivityLimit).toBeNull();
    expect(homeConfigOutputSchema.safeParse({ ...blank, recentActivityLimit: 0 }).success).toBe(false);
    expect(homeConfigOutputSchema.safeParse({ ...blank, noticeStripLimit: 0 }).success).toBe(false);
    expect(homeConfigOutputSchema.safeParse({ ...blank, noticeStripLimit: 11 }).success).toBe(false);
    expect(homeConfigOutputSchema.safeParse({ ...blank, workListCap: 0 }).success).toBe(false);
    expect(homeConfigOutputSchema.safeParse({ ...blank, searchResultCap: 0 }).success).toBe(false);
    expect(homeConfigOutputSchema.safeParse({ ...blank, workListOrder: [] }).success).toBe(false);
    expect(homeConfigOutputSchema.safeParse({ ...blank, workListOrder: ['unknown'] }).success).toBe(false);
    expect(homeConfigOutputSchema.safeParse({ ...blank, workListOrder: ['card_frozen', 'card_frozen'] }).success).toBe(false);
    expect(
      homeConfigOutputSchema.parse({ ...blank, workListCap: 5, workListOrder: ['verification'], searchResultCap: 3 }).searchResultCap,
    ).toBe(3);
  });
});
