import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { abs, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, UserVenueAccount } from '@intafaced/venue-contracts';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue } from './venue.js';

/**
 * The preview's liquidation price against the one the venue itself reports, on answers recorded from the test
 * network (`fixtures/liquidation-positions.json`). Every figure is TEST.
 */

interface Position {
  coin: string;
  szi: string;
  liquidationPx: string | null;
  leverage: { type: 'isolated' | 'cross'; value: number };
}
interface Recorded {
  meta: { universe: { name: string; marginTableId?: number }[] };
  opened: { fill: { coin: string; px: string; sz: string; side: 'A' | 'B' }; userFees: Record<string, string>; position: Position }[];
  accounts: {
    userAbstraction: string;
    clearinghouseState: { assetPositions: { position: Position }[] };
    spotClearinghouseState: unknown;
  }[];
}
const recorded: Recorded = JSON.parse(fs.readFileSync(new URL('./fixtures/liquidation-positions.json', import.meta.url), 'utf8'));

const a = parseAmount;
const account: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner: `0x${'1'.repeat(40)}`, subAccount: null };
const EMPTY = { marginSummary: { accountValue: '0' }, withdrawable: '0', assetPositions: [] };

/** A venue that answers `info` from the recorded answers. */
function venueOn(info: Record<string, unknown>) {
  const answers: Record<string, unknown> = {
    meta: recorded.meta,
    spotMeta: { tokens: [], universe: [] },
    l2Book: { levels: [[], []] },
    userFees: { userCrossRate: '0', userAddRate: '0' },
    frontendOpenOrders: [],
    ...info,
  };
  return new HyperliquidTestnetUserVenue({
    appEnv: 'test',
    fetch: async (_url, init) => {
      const { type } = JSON.parse(init.body);
      const answer = answers[type];
      return { ok: answer !== undefined, status: answer === undefined ? 400 : 200, text: async () => JSON.stringify(answer ?? null) };
    },
  });
}

/** The preview's liquidation price of one order, on a venue that answers `info`. */
async function liquidation(info: Record<string, unknown>, intent: Partial<PlaceUserOrderIntent>) {
  const venue = venueOn(info);
  const order: PlaceUserOrderIntent = {
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: a('1'),
    price: a('1'),
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: 'order:test-liquidation:1',
    builderFee: null,
    ...intent,
  };
  return (await venue.preview(account, order)).value.perpetual?.liquidationPrice;
}

const known = (value: Amount) => ({ known: true, value });
const NONE = { known: false, none: true };
/** The account's own answers, for a positions read. */
const answersOf = (held: Recorded['accounts'][number]) => ({ clearinghouseState: held.clearinghouseState });

describe('the preview’s liquidation price is the venue’s own', () => {
  for (const { fill, userFees, position } of recorded.opened) {
    const { value: leverageX } = position.leverage;
    const order = {
      symbol: `${fill.coin}-PERP`,
      side: fill.side === 'B' ? ('buy' as const) : ('sell' as const),
      amount: a(fill.sz),
      price: a(fill.px),
    };
    const info = {
      userFees,
      activeAssetData: { leverage: { type: 'isolated', value: leverageX } },
      clearinghouseState: EMPTY,
      l2Book: { levels: fill.side === 'B' ? [[], [{ px: fill.px, sz: fill.sz }]] : [[{ px: fill.px, sz: fill.sz }], []] },
    };

    it(`an isolated ${order.side} of ${fill.sz} ${fill.coin} at ${leverageX}x: the price reported after it filled`, async () => {
      const price = await liquidation(info, order);
      if (!price?.known) throw new Error('not known');
      // Funding paid since the fill and the price's last decimal: under one basis point of the fill's price.
      expect(abs(sub(price.value, a(position.liquidationPx!))) * 10_000n).toBeLessThan(a(fill.px));
    });
  }

  // A reduce-only order on a position's own side fills nothing, so the price is that of the position as it stands.
  recorded.accounts.forEach((held, i) => {
    for (const { position: p } of held.clearinghouseState.assetPositions) {
      it(`account ${i} (${held.userAbstraction}), ${p.leverage.type} ${p.szi} ${p.coin}`, async () => {
        const order = {
          symbol: `${p.coin}-PERP`,
          side: p.szi.startsWith('-') ? ('sell' as const) : ('buy' as const),
          amount: a(p.szi.replace('-', '')),
          reduceOnly: true,
        };
        const price = await liquidation({ ...held, activeAssetData: { leverage: p.leverage } }, order);
        // The venue reports none for a long no fall can liquidate: the review and the position both say none, never 0 or
        // "not known" (account 4's cross long of 0.32 ETH at 20x on about 25 USDC of margin is the small one).
        if (p.liquidationPx === null) {
          const position = (await venueOn(answersOf(held)).positions(account)).value.find((x) => x.symbol === order.symbol);
          expect(position?.liquidationPrice).toEqual(NONE);
          return expect(price).toEqual(NONE);
        }
        if (!price?.known) throw new Error('not known');
        expect(abs(sub(price.value, a(p.liquidationPx))) * 10_000n).toBeLessThan(a(p.liquidationPx));
      });
    }
  });

  it('an isolated order that adds to, reduces, closes or turns over the position held', async () => {
    // 0.1 BTC bought at 50,000 on 10x: 500 of margin.
    const position = { coin: 'BTC', szi: '0.1', positionValue: '5000', leverage: { type: 'isolated', value: 10, rawUsd: '-4500' } };
    const info = {
      activeAssetData: { leverage: position.leverage },
      clearinghouseState: { ...EMPTY, assetPositions: [{ position }] },
    };
    const after = (side: 'buy' | 'sell', amount: string) => liquidation(info, { side, amount: a(amount), price: a('50000') });
    // Twice the size or half of it, 4,500 / (0.1 x 0.9875) a unit; turned over, 5,500 / (0.1 x 1.0125).
    expect(await after('buy', '0.1')).toEqual(known(a('45569.7')));
    expect(await after('sell', '0.05')).toEqual(known(a('45569.7')));
    expect(await after('sell', '0.2')).toEqual(known(a('54320.9')));
    expect(await after('sell', '0.1')).toEqual({ known: false });
  });

  it('a market whose tiers the venue doesn’t list, or an account it reports no cross margin for: not known', async () => {
    const universe = recorded.meta.universe.map((u) => ({ ...u, marginTableId: undefined }));
    const isolated = { activeAssetData: { leverage: { type: 'isolated', value: 5 } }, clearinghouseState: EMPTY };
    const order = { symbol: 'BTC-PERP', amount: a('0.001'), price: a('50000') };
    expect(await liquidation({ ...isolated, meta: { universe } }, order)).toEqual({ known: false });
    expect((await liquidation(isolated, order))?.known).toBe(true);
    const cross = { ...isolated, activeAssetData: { leverage: { type: 'cross', value: 5 } } };
    expect(await liquidation({ ...cross, userAbstraction: 'portfolioMargin' }, order)).toEqual({ known: false });
  });
});
