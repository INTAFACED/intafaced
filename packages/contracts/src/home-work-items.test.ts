import { describe, expect, it } from 'vitest';
import { homeConfigOutputSchema, type WorkItem } from './home-work-items.js';
import { WORK_ITEMS_RECORDS } from './home-work-items-procedures.js';
import { replyAccepted } from './procedure.js';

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

describe('workItems.list records', () => {
  const takes = (source: keyof typeof WORK_ITEMS_RECORDS, reply: unknown) => {
    const record = WORK_ITEMS_RECORDS[source];
    const parsed = record.output.safeParse(reply);
    return parsed.success && replyAccepted(record, parsed.data);
  };

  it("takes an owner's own answer and refuses one holding another owner's kind", () => {
    expect(takes('bank', { items: [frozenCard] })).toBe(true);
    expect(takes('bank', { items: [] })).toBe(true);
    expect(takes('identity', { items: [frozenCard] })).toBe(false);
    expect(takes('pay', { items: [frozenCard] })).toBe(false);
  });
});
