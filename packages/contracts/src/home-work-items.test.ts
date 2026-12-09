import { describe, expect, it } from 'vitest';
import { homeConfigOutputSchema } from './home-work-items.js';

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
    // An answer from before the strip count existed reads it as blank, never as a number.
    const { noticeStripLimit: _absent, ...older } = blank;
    expect(homeConfigOutputSchema.parse(older).noticeStripLimit).toBeNull();
    // Likewise an answer from before the number of recent movements existed (J-home-ia-01 #5).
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
