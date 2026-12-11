import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, venueClientOrderId, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue, type FetchLike } from './venue.js';

// A stop or take profit resting on the venue guards a position: an amend that rebuilt it as a plain limit `modify` would
// trade at once where its trigger waits and leave the position unprotected, so it keeps its trigger or is refused.

const NOW = Date.UTC(2026, 10, 9, 0, 0, 0);
/** A TEST key derived from a label, so every run signs the same bytes. Never a real key. */
const ownerKey = privateKeyToAccount(keccak256(toHex('intafaced TEST hl wallet owner')));
const OWNER = ownerKey.address.toLowerCase();
const account: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner: OWNER, subAccount: null };
const META = {
  universe: [
    { name: 'BTC', szDecimals: 5, maxLeverage: 40 },
    { name: 'ETH', szDecimals: 4, maxLeverage: 25 },
  ],
};
const restingId = venueClientOrderId(HL_TESTNET_VENUE_ID, 'order:test-user:desk:resting-exit');

/** Hyperliquid's own record of one resting trigger order, and every exchange body this adapter sent. */
function venueHolding(resting: Record<string, unknown>) {
  const sent: Record<string, unknown>[] = [];
  const answers: Record<string, () => unknown> = {
    meta: () => META,
    spotMeta: () => ({ tokens: [], universe: [] }),
    predictedFundings: () => [],
    userFees: () => ({}),
    maxBuilderFee: () => 10,
    activeAssetData: () => ({ leverage: { type: 'cross', value: 10 } }),
    clearinghouseState: () => ({ marginSummary: { accountValue: '0' }, withdrawable: '0', assetPositions: [], time: NOW }),
    frontendOpenOrders: () => [],
    orderStatus: () => ({
      status: 'order',
      order: { status: resting.status, statusTimestamp: NOW, order: { ...resting, cloid: restingId } },
    }),
  };
  const fetch: FetchLike = async (url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    if (url.endsWith('/info')) {
      const answer = answers[String(body.type)];
      if (!answer) return { ok: false, status: 400, text: async () => 'unknown info type' };
      return { ok: true, status: 200, text: async () => JSON.stringify(answer()) };
    }
    sent.push(body);
    return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'ok', response: { type: 'default' } }) };
  };
  const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch, clock: () => new Date(NOW), timeoutMs: 50, readBackGapMs: 0 });
  return { venue, sent };
}

/** A resting stop loss or take profit as the venue lists it, on either side, and an amend of its size and price. */
const restingExit = fc
  .record({
    coin: fc.constantFrom('ETH', 'BTC'),
    side: fc.constantFrom('A', 'B'),
    orderType: fc.constantFrom('Stop Market', 'Stop Limit', 'Take Profit Market', 'Take Profit Limit'),
    status: fc.constantFrom('open', 'triggered'),
    triggerPx: fc.integer({ min: 1000, max: 99999 }),
    limitPx: fc.integer({ min: 1000, max: 99999 }),
    lots: fc.integer({ min: 1, max: 99999 }),
    amendLots: fc.integer({ min: 1, max: 99999 }),
    amendPx: fc.integer({ min: 1000, max: 99999 }),
  })
  .map((g) => {
    const decimals = g.coin === 'BTC' ? 5 : 4;
    const size = (lots: number) => (lots / 10 ** decimals).toFixed(decimals);
    return {
      ...g,
      takeProfit: /Take Profit/.test(g.orderType),
      resting: {
        coin: g.coin,
        side: g.side,
        limitPx: String(g.limitPx),
        sz: size(g.lots),
        origSz: size(g.lots),
        oid: 21,
        tif: null,
        orderType: g.orderType,
        isTrigger: true,
        triggerPx: String(g.triggerPx),
        triggerCondition: `Price ${g.side === 'A' ? 'below' : 'above'} ${g.triggerPx}`,
        reduceOnly: true,
        status: g.status,
      },
      amend: {
        kind: 'amend_order',
        symbol: `${g.coin}-PERP`,
        venueClientOrderId: restingId,
        amount: parseAmount(size(g.amendLots)),
        price: parseAmount(String(g.amendPx)),
      } satisfies VenueIntent,
    };
  });

describe('a resting stop or take profit keeps its trigger through any amend (stop-protection-lost, #12954)', () => {
  // Catches: an amend of a resting stop loss or take profit that the adapter rebuilds as a plain limit `modify`, dropping its
  // trigger, so the order would fill at once and leave the position unprotected. Examples pin one stop on one side; this
  // walks both coins, both sides, all four trigger kinds, open or triggered, and any size and price, judging what is sent.
  it('an amend of a resting trigger order is refused before anything is signed, or what is sent keeps its trigger', async () => {
    await fc.assert(
      fc.asyncProperty(restingExit, async (c) => {
        const { venue, sent } = venueHolding(c.resting);
        const prepared = await venue.prepare(account, { role: 'owner', address: OWNER }, c.amend).then(
          (p) => p,
          (e: unknown) => e,
        );
        if (prepared instanceof Error) {
          expect(prepared).toBeInstanceOf(VenueRefusalError);
          expect((prepared as VenueRefusalError).refusal).toMatchObject({
            code: 'not_offered',
            detail: expect.stringContaining(`${c.takeProfit ? 'a take profit' : 'a stop loss'} changes only by moving its trigger`),
          });
          expect(sent).toHaveLength(0);
          return;
        }
        // Prepared: what reaches the venue must still be the same stop or target, judged on its trigger, never a plain order.
        const p = prepared as Awaited<ReturnType<typeof venue.prepare>>;
        const typed = p.typedData as Parameters<typeof ownerKey.signTypedData>[0];
        const signature = { digest: p.digest, signature: await ownerKey.signTypedData(typed), signedBy: OWNER };
        await venue.submit(p, signature);
        expect(sent).toHaveLength(1);
        const order = (sent[0]!.action as { order?: { t?: { trigger?: { tpsl?: string; triggerPx?: string } } } }).order;
        expect(order?.t?.trigger, 'the amended order lost its trigger').toBeDefined();
        expect(order?.t?.trigger?.tpsl).toBe(c.takeProfit ? 'tp' : 'sl');
        expect(order?.t?.trigger?.triggerPx).toBe(String(c.triggerPx));
      }),
      { includeErrorInReport: true },
    );
  });
});
