import { describe, expect, it } from 'vitest';
import { readFillPages, type UserVenueFillsPage } from './fills-pages.js';
import { VenueRefusalError, type UserVenueFill } from './user-venue.js';

const T = Date.UTC(2026, 11, 11, 0, 0, 0);
const fill = (id: string, at: number) => ({ fillId: id, filledAt: new Date(at) }) as UserVenueFill;
/** A venue that pages like Hyperliquid: oldest first from `since`, inclusive, `size` at a time, `more` while more remain. */
const pager =
  (all: readonly UserVenueFill[], size: number) =>
  async (since: Date): Promise<UserVenueFillsPage> => {
    const from = all.filter((f) => f.filledAt.getTime() >= since.getTime());
    return { venueId: 'v', asOf: new Date(T), value: from.slice(0, size), ...(from.length > size ? { more: true } : {}) };
  };

describe('readFillPages', () => {
  // Catches: a reader that stops paging when a page brings no new fill, returning a short list with no error, so the
  // journal silently drops trades; types cannot see it and the stack's pages never repeat whole.
  it('reads every fill once across pages, and refuses rather than return a short list when it cannot page past a millisecond', async () => {
    const spread = [fill('a', T), fill('b', T + 1), fill('c', T + 1), fill('d', T + 2), fill('e', T + 3)];
    expect((await readFillPages('v', pager(spread, 3), new Date(T))).value.map((f) => f.fillId)).toEqual(['a', 'b', 'c', 'd', 'e']);
    // From T0 a full page lands in millisecond T; the next page from T repeats only what was seen.
    const stuck = [fill('a', T + 5), fill('b', T + 5), fill('c', T + 5), fill('d', T + 6)];
    await expect(readFillPages('v', pager(stuck, 2), new Date(T))).rejects.toBeInstanceOf(VenueRefusalError);
  });
});
