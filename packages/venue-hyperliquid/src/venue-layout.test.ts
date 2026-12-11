import { describe, expect, it } from 'vitest';
import { VenueRefusalError, type UserVenueAccount, type VenueIntent, type VenueSigner } from '@intafaced/venue-contracts';
import { NOT_OFFERED_INTENTS } from './fixtures/not-offered-intents.js';
import { NOT_OFFERED } from './not-offered.js';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue, type FetchLike } from './venue.js';

const NOW = Date.UTC(2026, 10, 9, 0, 0, 0);
const OWNER = '0x00000000000000000000000000000000000000a1';
const account: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner: OWNER, subAccount: null };
const ownerSigner: VenueSigner = { role: 'owner', address: OWNER };
/** The info answers `markets` reads: a perp listing, a spot listing and the account's fee rates. */
const INFO: Record<string, unknown> = {
  meta: { universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25, marginTableId: 25 }] },
  spotMeta: {
    tokens: [
      { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 },
      { name: 'PURR', szDecimals: 0, weiDecimals: 5, index: 1 },
    ],
    universe: [{ name: 'PURR/USDC', tokens: [1, 0], index: 0 }],
  },
  userFees: { userCrossRate: '0.00035', userAddRate: '0.0001', userSpotCrossRate: '0.0007', userSpotAddRate: '0.0004' },
  metaAndAssetCtxs: [
    { universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25 }] },
    [{ markPx: '2010', funding: '0.0000125', openInterest: '1500.5' }],
  ],
  predictedFundings: [['ETH', [['HlPerp', { fundingRate: '0.0000125', nextFundingTime: NOW + 3_600_000, fundingIntervalHours: 1 }]]]],
};

function venue(): { venue: HyperliquidTestnetUserVenue; exchangeCalls: () => number } {
  let exchange = 0;
  const fetch: FetchLike = async (url, init) => {
    if (!url.endsWith('/info')) {
      exchange += 1;
      return { ok: false, status: 500, text: async () => 'nothing is sent from these tests' };
    }
    const answer = INFO[String((JSON.parse(init.body) as { type?: unknown }).type)];
    if (answer === undefined) return { ok: false, status: 400, text: async () => 'unknown info type' };
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  };
  const v = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch, clock: () => new Date(NOW), timeoutMs: 50 });
  return { venue: v, exchangeCalls: () => exchange };
}

describe('the Hyperliquid adapter keeps each kind of change in its own file', () => {
  it('venue.ts writes no "not offered" refusal of its own: a kind this adapter does not build goes in not-offered.ts', async () => {
    const { venue: v, exchangeCalls } = venue();
    for (const [kind, why] of Object.entries(NOT_OFFERED)) {
      expect(why, kind).toMatch(/not offered/);
      const intent: VenueIntent = NOT_OFFERED_INTENTS[kind as keyof typeof NOT_OFFERED];
      const error = await v.prepare(account, ownerSigner, intent).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error, kind).toBeInstanceOf(VenueRefusalError);
      expect(
        (error as VenueRefusalError).refusal,
        "an intent kind this adapter does not build is one line in NOT_OFFERED (src/not-offered.ts), never a case in venue.ts' switch",
      ).toMatchObject({ code: 'not_offered', detail: why });
    }
    expect(exchangeCalls()).toBe(0);
  });
});
