import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { USER_VENUE_READS, VENUE_LANE_HEADER } from '@intafaced/venue-contracts';
import type { FetchLike } from './core.js';
import { HL_TESTNET_WALLET_CHAIN_ID, requestLane, userVenueHandler } from './http-server.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

/**
 * Each read a request to the venue server makes runs in the lane the request names: `person` only when svc-trade says a
 * person's request waits on it, background otherwise, so a caller that names none never takes a person's room.
 */
describe('the lane a venue request reads in', () => {
  it('is person only when the request names it; none, or anything else, is background', async () => {
    const lanes: string[] = [];
    const listings: Record<string, unknown> = { meta: { universe: [] }, spotMeta: { universe: [], tokens: [] } };
    const fetch: FetchLike = async (_url, init) => {
      lanes.push(requestLane());
      const type = String((JSON.parse(init.body) as { type: string }).type);
      return { ok: true, status: 200, text: async () => JSON.stringify(listings[type] ?? []) };
    };
    const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch });
    const server = http.createServer(userVenueHandler(venue, { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null }));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const ask = async (headers: Record<string, string>) => {
      lanes.length = 0;
      await globalThis.fetch(`http://127.0.0.1:${port}${USER_VENUE_READS.markets.path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: '{}',
      });
      return [...new Set(lanes)];
    };
    try {
      expect(await ask({ [VENUE_LANE_HEADER]: 'person' })).toEqual(['person']);
      expect(await ask({})).toEqual(['background']);
      expect(await ask({ [VENUE_LANE_HEADER]: 'urgent' })).toEqual(['background']);
    } finally {
      server.close();
    }
    expect(requestLane()).toBe('background');
  });
});
