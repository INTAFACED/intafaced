import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { FetchLike } from './core.js';
import { HyperliquidWalletReads } from './wallet-reads.js';

const account = { venueId: 'hyperliquid-testnet', owner: `0x${'1'.repeat(40)}`, subAccount: null };
const a = parseAmount;

/** What the exchange answered for one account in the same second, 23 Dec 2026. */
const LONG_AT_20X = {
  state: { accountValue: '19.243369', totalNtlPos: '93.588', totalMarginUsed: '4.6794', withdrawable: '9.884569' },
  room: { leverage: { type: 'cross', value: 20 }, maxTradeSzs: ['0.00622', '0.01022'], availableToTrade: ['14.552934', '23.911734'] },
};
const WITH_RESTING_ORDERS = {
  accountValue: '147531.772685',
  totalNtlPos: '22582.799842',
  totalMarginUsed: '1295.6089',
  withdrawable: '144310.999974',
};
const ALL_IN = { accountValue: '18.898236', totalNtlPos: '377.21601', totalMarginUsed: '18.8608', withdrawable: '0.0' };

function reader({ withdrawable, ...margin }: typeof LONG_AT_20X.state, room: object = {}, orders: readonly object[] | null = []) {
  const answers: Record<string, unknown> = {
    meta: { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }] },
    spotMeta: { tokens: [], universe: [] },
    userAbstraction: 'default',
    clearinghouseState: {
      marginSummary: margin,
      crossMarginSummary: margin,
      crossMaintenanceMarginUsed: '0',
      withdrawable,
      assetPositions: [],
    },
    spotClearinghouseState: { balances: [] },
    ...(orders ? { frontendOpenOrders: orders } : {}),
    activeAssetData: { coin: 'BTC', markPx: '46794.0', ...room },
  };
  const fetch: FetchLike = async (_url, init) => {
    const answer = answers[(JSON.parse(init.body) as { type: string }).type];
    return { ok: answer !== undefined, status: answer === undefined ? 400 : 200, text: async () => JSON.stringify(answer ?? null) };
  };
  return new HyperliquidWalletReads({ fetch, warn: () => {} });
}

describe('with a position open, what may be traded is not what may leave (#16689)', () => {
  // Catches: the tenth of a position's value that the exchange keeps back from a withdrawal also taken off the next order, so the
  // desk offers a third less than the exchange does; both are valid amounts of the same account.
  it('a long at 20x: the account may trade its value less the margin in use, and withdraw less than that', async () => {
    const reads = reader(LONG_AT_20X.state, LONG_AT_20X.room);
    const { value } = await reads.accountSummary(account);
    expect([value.free, value.withdrawable]).toEqual([a('14.563969'), a('9.884569')]);
    expect(value.free).toBe(value.equity - value.usedMargin);
    expect((await reads.balances(account)).value[0]!.free).toBe(a('9.884569'));
  });

  it('each side of a market opens what the exchange itself says: buy first, then sell', async () => {
    const { value } = await reader(LONG_AT_20X.state, LONG_AT_20X.room).openingRoom(account, 'BTC-PERP');
    expect(value).toEqual({
      symbol: 'BTC-PERP',
      leverageBps: 200_000,
      markPrice: a('46794'),
      buy: { margin: a('14.552934'), size: a('0.00622') },
      sell: { margin: a('23.911734'), size: a('0.01022') },
    });
  });

  it('the margin that resting orders hold is not free, and an account that is all in has only what is left of its value', async () => {
    const free = async (state: typeof LONG_AT_20X.state) => (await reader(state).accountSummary(account)).value.free;
    expect(await free(WITH_RESTING_ORDERS)).toBe(a('145273.6710582'));
    expect(await free(ALL_IN)).toBe(a('0.037436'));
    expect(await free({ ...ALL_IN, accountValue: '18' })).toBe(0n);
  });

  // Catches: an account whose money is all held back told that it can use what its resting orders hold ($231,780 where the exchange
  // said $190,885): once nothing may leave, the exchange's figures no longer tell the margin of the orders from the rest.
  it('all of it held back while an order rests: what is free is not known', async () => {
    const free = async (orders: readonly object[] | null, state: typeof LONG_AT_20X.state = ALL_IN) =>
      (await reader(state, {}, orders).accountSummary(account)).value.free;
    const rests = { coin: 'BTC', side: 'B', limitPx: '40000', sz: '0.001', oid: 1, reduceOnly: false };
    expect(await free([rests])).toBeNull();
    // An order that only closes holds no margin.
    expect(await free([{ ...rests, reduceOnly: true }])).toBe(a('0.037436'));
    // Orders that couldn't be read may be there.
    expect(await free(null)).toBeNull();
    // Where something may still leave, the exchange has already taken the orders' margin off.
    expect(await free([rests], WITH_RESTING_ORDERS)).toBe(a('145273.6710582'));
  });
});
