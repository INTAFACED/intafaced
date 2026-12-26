/** An order that brings another leverage, beside own orders that wait: what they keep from then on can't leave for a bill either. */
import { expect, it } from 'vitest';
import type { HurtAccount } from '../../../features/trade/risk/hurt';
import type { VenueOrder } from '../../../features/trade/venue-api';
import type { Draft, Preview } from '../../plug';
import { assessLiveDraft } from './impact-adapter';

const market = {
  symbol: 'BTC-PERP',
  session: { known: false as const },
  kind: 'perpetual' as const,
  quoteAsset: 'USDC',
  mark: { known: true as const, value: '90000' },
  funding: { known: true as const, value: { rate: '0', intervalSeconds: 3600, nextFundingAt: '2026-12-25T13:00:00Z' } },
  tickSize: '1',
  lotSize: '0.001',
  minOrderNotional: '10',
  maxLeverageBps: 400_000,
  takerFeeBps: { known: true as const, value: '4.5' },
  makerFeeBps: { known: true as const, value: '1.5' },
  listedBy: { known: true as const, value: { kind: 'venue' as const, name: 'Hyperliquid' } },
  marginAccount: { known: false as const },
  marginTiers: {
    known: true as const,
    value: [{ fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' }],
  },
};
/** 0.1 at 80,000 waits at 5x and keeps 1,600 of 10,000. */
const waiting: VenueOrder = {
  venueOrderId: '1',
  venueClientOrderId: '1',
  symbol: 'BTC-PERP',
  side: 'buy',
  type: 'limit',
  timeInForce: 'GTC',
  price: '80000',
  amount: '0.1',
  filled: '0',
  remaining: '0.1',
  averagePrice: null,
  status: 'open',
  locked: '1600',
  lockedAsset: 'USDC',
  reduceOnly: false,
};
const some: Partial<HurtAccount> = { mode: 'standard', crossAvailable: '10000', positions: [], orders: [waiting], markets: [market] };
const account = some as HurtAccount;

const assessed = (leverage: string, free: string, waits: string | undefined, rent: string) => {
  const draft: Extract<Draft, { do: 'open' }> = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.01' },
    kind: 'limit',
    price: '80000',
    stop: 'none',
    target: 'none',
    leverage,
  };
  const then: Preview = {
    problems: [],
    size: '0.01',
    value: '800',
    margin: String(800 / Number(leverage)),
    ...(waits === undefined ? {} : { waits }),
    price: '80000',
    slippage: null,
    worst: null,
    fee: '0.36',
    liquidation: { before: null, after: null },
    ifStop: null,
    ifTarget: null,
    before: { equity: '10000', free: '8400', marginUsed: '1600' },
    after: { equity: '10000', free, marginUsed: null },
  };
  return assessLiveDraft(
    {
      account,
      venueMarkets: [market],
      tradingWithdrawable: '8400',
      openOrdersMarginHold: '1600',
      safeOutsideCash: '0',
      bills: [{ id: 'rent', name: 'Rent', amount: rent, dueDays: 0 }],
      draftBook: null,
      draftMarketId: 'BTC-PERP',
      now: Date.parse('2026-12-25T12:00:00Z'),
    },
    draft,
    then,
    { leverageBps: Number(leverage) * 10_000, marginMode: 'cross' },
  )!;
};

// Catches: "$1,603.28 can leave" beside $1.67 free, seen on the beta on 27 December 2026.
it('what waits keeps 6,400 more at 1x: that much less is left for the rent', () => {
  // 8,400 less 6,400. Once filled it holds 900 at the price of now, and its fee is paid.
  const one = assessed('1', '1200', '6400', '1500');
  expect([one.status, one.withdrawableAfter, one.billsInDanger[0]?.shortfallAfter]).toEqual(['danger', '1099.64', '400.36']);
  // A smaller one leaves enough, and that size is safe.
  expect(one.smallestCut).toMatchObject({ is: 'cut' });
  expect(assessed('1', '1200', '6400', '1000').status).toBe('safe');
});

it('at that leverage what waits alone leaves too little: no size of this order helps', () => {
  expect(assessed('1', '1200', '6400', '2500').smallestCut.is).toBe('skip_order');
});

it('at a higher leverage it keeps less, and more is left for the rent', () => {
  // 1,600 at 5x are 800 at 10x.
  const one = assessed('10', '9120', '-800', '9100');
  expect([one.status, one.withdrawableAfter]).toEqual(['safe', '9109.64']);
  expect(assessed('10', '9120', '-800', '9200').status).toBe('danger');
});

it('nothing changes for what waits: nothing changes for the rent', () => {
  expect(assessed('5', '8240', undefined, '8000').withdrawableAfter).toBe('8219.64');
});
