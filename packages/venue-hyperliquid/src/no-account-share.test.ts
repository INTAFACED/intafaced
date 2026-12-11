import { describe, expect, it } from 'vitest';
import { BOX_WEIGHT_BUDGET } from './budget.js';
import type { FetchLike } from './core.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

// regression: #14906, the public fee read names the zero address, which halved one tester's share of the box.
describe("the zero address's reads are nobody's", () => {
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
