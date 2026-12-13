import { describe, expect, it } from 'vitest';
import { BOX_WEIGHT_BUDGET } from './budget.js';
import type { FetchLike } from './core.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

describe("the zero address's reads are nobody's", () => {
  // Catches: a read that names the zero address counted as a second person reading, halving one tester's share of the box so their desk is refused its open orders; types miss it, the budget's own tests name real accounts only.
  it("a public fee read leaves one tester the whole persons' room", async () => {
    const fetch: FetchLike = async (_url, init) => {
      const type = String((JSON.parse(init.body) as { type: string }).type);
      return { ok: true, status: 200, text: async () => JSON.stringify(type === 'userFees' ? { dailyUserVlm: [] } : []) };
    };
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch,
      shareReads: true,
      budget: BOX_WEIGHT_BUDGET,
      lane: () => 'person',
      ownRead: () => true,
    });
    await venue.feeStatus(null);
    const account = { venueId: venue.venue.id, owner: '0x00000000000000000000000000000000000000ab', subAccount: null };
    for (let i = 0; i < 30; i += 1) await expect(venue.openOrders(account)).resolves.toMatchObject({ value: [] });
  });
});
