// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dec } from '../../data/decimal';
import type { VenueListedWithdrawal } from '../../features/protocol/venue-wallet/venue-account-api';
import type { VenueArrival, VenueFill, VenueFundingPayment } from '../../features/trade/venue-api';
import { reloadAllVenueReads } from '../../features/trade/venue/shared-read';
import { VENUE_POLL_MS } from '../../features/trade/venue/poll';

const w = vi.hoisted(() => {
  let spotUsdc = '100';
  const calls: string[] = [];
  const fillCalls: string[] = [];
  const fundingCalls: string[] = [];
  let fillsRows: VenueFill[] = [];
  let fundingRows: VenueFundingPayment[] = [];
  const store = <T>(value: T) => ({ read: () => value, watch: () => () => {} });
  return {
    setSpot: (next: string) => void (spotUsdc = next),
    setFills: (next: VenueFill[]) => void (fillsRows = [...next]),
    setFunding: (next: VenueFundingPayment[]) => void (fundingRows = [...next]),
    calls,
    fillCalls,
    fundingCalls,
    owner: store({ address: '0x00000000000000000000000000000000000000aa' as string | null, unknown: false }),
    userId: store<string | null>('ann'),
    venue: store({
      accountMode: async (owner: string) => {
        calls.push(owner);
        return {
          ok: true as const,
          data: {
            value: {
              mode: 'standard' as const,
              spot: [{ asset: 'USDC', free: spotUsdc, locked: '0', total: spotUsdc }],
              perps: [],
              actions: null,
            },
            asOf: new Date().toISOString(),
          },
        };
      },
      fills: async (_owner: string, sinceIso: string) => {
        fillCalls.push(sinceIso);
        const sinceMs = Date.parse(sinceIso);
        return {
          ok: true as const,
          data: {
            value: fillsRows.filter((row) => Date.parse(row.filledAt) >= sinceMs),
            asOf: new Date().toISOString(),
          },
        };
      },
      fundingPayments: async (_owner: string, sinceIso: string) => {
        fundingCalls.push(sinceIso);
        const sinceMs = Date.parse(sinceIso);
        return {
          ok: true as const,
          data: {
            value: fundingRows.filter((row) => Date.parse(row.periodAt) >= sinceMs),
            asOf: new Date().toISOString(),
          },
        };
      },
      arrivals: async () => ({ ok: true as const, data: { value: [], asOf: new Date().toISOString() } }),
      departures: async () => ({ ok: true as const, data: { value: [], asOf: new Date().toISOString() } }),
      ownMoves: async () => ({ ok: true as const, data: { value: [], asOf: new Date().toISOString() } }),
    }),
  };
});

vi.mock('./services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./services')>();
  return { ...actual, owner: w.owner, userId: w.userId, venue: w.venue };
});

import { eventsOf, funding, mode, readFills, resetFillsAndFunding } from './account';
import { tradingReads } from './money/lists';
import { totalOf } from './moves/owned';
import { derive, has } from './store';

afterEach(() => void vi.useRealTimers());

const arrival = (over: Partial<VenueArrival> = {}): VenueArrival => ({
  arrivalId: 'a1',
  kind: 'deposit',
  asset: 'USDC',
  amount: '500',
  arrivedAt: '2026-12-25T00:00:00.000Z',
  ...over,
});

const withdrawal = (over: Partial<VenueListedWithdrawal> = {}): VenueListedWithdrawal => ({
  nonce: 'w1',
  asset: 'USDC',
  amount: '100',
  destination: null,
  status: 'done',
  fee: { known: false },
  networkFee: { known: false },
  askedAt: '2026-12-25T01:00:00.000Z',
  ...over,
});

describe('eventsOf', () => {
  // Catches: raw coin quantities like `0.05 ETH` emitted into USD `Event.amount` and rendered as `+$0.05` / `−$0.05` across screens; types and schemas allow any decimal string in `Event.amount`.
  it('emits null Event.amount for non-USD coin deposits and withdrawals while preserving the coin quantity in words', () => {
    const out = eventsOf(
      [
        arrival({ arrivalId: 'eth-dep', kind: 'deposit', asset: 'ETH', amount: '0.05', arrivedAt: '2026-12-25T03:00:00.000Z' }),
        arrival({ arrivalId: 'sol-in', kind: 'transfer_in', asset: 'SOL', amount: '2', arrivedAt: '2026-12-25T02:00:00.000Z' }),
      ],
      [withdrawal({ nonce: 'eth-out', asset: 'ETH', amount: '0.05', askedAt: '2026-12-25T04:00:00.000Z' })],
      [],
      [],
    );

    expect(out).toMatchObject([
      { id: 'withdrawal:eth-out', what: 'withdrawal', words: '0.05 ETH withdrawn', amount: null, state: 'done' },
      { id: 'eth-dep', what: 'deposit', words: '0.05 ETH deposited', amount: null, state: 'done' },
      { id: 'sol-in', what: 'transfer', words: '2 SOL received', amount: null, state: 'done' },
    ]);
  });

  // Catches: dropping USD `Event.amount` for dollar assets or failing to normalize futures collateral names like `USDC-PERP`; types allow `amount: null` for every event.
  it('keeps signed USD Event.amount for dollar deposits and withdrawals', () => {
    const out = eventsOf(
      [
        arrival({ arrivalId: 'usdc-dep', kind: 'deposit', asset: 'USDC', amount: '500', arrivedAt: '2026-12-25T02:00:00.000Z' }),
        arrival({ arrivalId: 'perp-dep', kind: 'deposit', asset: 'USDC-PERP', amount: '700', arrivedAt: '2026-12-25T03:00:00.000Z' }),
        arrival({ arrivalId: 'usdt-in', kind: 'transfer_in', asset: 'USDT', amount: '250', arrivedAt: '2026-12-25T01:00:00.000Z' }),
      ],
      [withdrawal({ nonce: 'usdc-out', asset: 'USDC', amount: '100', askedAt: '2026-12-25T04:00:00.000Z' })],
      [],
      [],
    );

    expect(out).toMatchObject([
      { id: 'withdrawal:usdc-out', what: 'withdrawal', words: 'USDC withdrawn', amount: '-100', state: 'done' },
      { id: 'perp-dep', what: 'deposit', words: 'USDC deposited', amount: '700', state: 'done' },
      { id: 'usdc-dep', what: 'deposit', words: 'USDC deposited', amount: '500', state: 'done' },
      { id: 'usdt-in', what: 'transfer', words: 'USDT received', amount: '250', state: 'done' },
    ]);
  });

  // Catches: a non-dollar fee on a later fill being subtracted from the whole order's dollar result.
  it('omits the effect of a mixed-fee order and keeps the dollar effect of a separate order', () => {
    const fill = {
      fillId: 'first',
      venueClientOrderId: 'mixed',
      symbol: 'BTC-PERP',
      side: 'sell',
      role: 'taker',
      amount: '1',
      price: '100',
      positionBefore: '2',
      realisedPnl: '5',
      venueFee: '0.5',
      builderFee: '0',
      feeAsset: 'USDC-PERP',
      filledAt: '2026-12-25T05:01:00.000Z',
    } as const;
    const out = eventsOf(
      [],
      [],
      [
        { ...fill, fillId: 'second', positionBefore: '1', feeAsset: 'HYPE', filledAt: '2026-12-25T05:02:00.000Z' },
        fill,
        { ...fill, fillId: 'other', venueClientOrderId: 'dollar', realisedPnl: '10', filledAt: '2026-12-25T05:00:00.000Z' },
      ],
      [],
    );

    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'first', what: 'trade', amount: '10' });
    expect(out[0]).not.toHaveProperty('effect');
    expect(out[1]).toMatchObject({ id: 'other', what: 'trade', amount: '10', effect: '9.5' });
  });
});

describe('shared account.mode cadence', () => {
  // Catches: slowing account.mode to 60s starving standard-account spot/perps balances in coin buy/sell/stop previews.
  it('refreshes standard-account spot balances on the default 2s cadence', async () => {
    vi.useFakeTimers();
    const watched = derive((get) => mode(get));
    const stop = watched.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(10);

    const first = watched.read();
    expect(has(first)).toBe(true);
    if (!has(first)) throw new Error('expected mode');
    expect(totalOf([], first.value, 'USDC')).toBe(dec('100'));

    w.setSpot('250');
    await vi.advanceTimersByTimeAsync(VENUE_POLL_MS + 100);

    const next = watched.read();
    expect(has(next)).toBe(true);
    if (!has(next)) throw new Error('expected refreshed mode');
    expect(totalOf([], next.value, 'USDC')).toBe(dec('250'));
    expect(w.calls.length).toBeGreaterThanOrEqual(2);
    stop();
  });
});

describe('incremental fills and funding through shared-read', () => {
  // Catches: Home Cold Open firing 2x fills + 2x funding, 2s polls re-downloading full 7d history, or reloadAllVenueReads returning stale cache.
  it('coalesces cold-open all+recent reads, polls incrementally on 2s cadence, and refreshes immediately on reloadAllVenueReads', async () => {
    vi.useFakeTimers();
    resetFillsAndFunding();
    w.fillCalls.length = 0;
    w.fundingCalls.length = 0;

    const now = Date.now();
    const oldMs = now - 30 * 86_400_000;
    const recentMs = now - 120_000;
    const makeFill = (id: string, atMs: number): VenueFill => ({
      fillId: id,
      venueClientOrderId: null,
      symbol: 'BTC-PERP',
      side: 'buy',
      price: '95000',
      amount: '0.1',
      role: 'taker',
      venueFee: '1',
      builderFee: '0',
      feeAsset: 'USDC',
      realisedPnl: '5',
      filledAt: new Date(atMs).toISOString(),
    });
    const makeFund = (id: string, atMs: number): VenueFundingPayment => ({
      paymentId: id,
      symbol: 'BTC-PERP',
      side: 'long',
      size: '0.1',
      markPrice: '95000',
      rate: '0.0001',
      amount: '-0.5',
      asset: 'USDC',
      periodAt: new Date(atMs).toISOString(),
    });

    w.setFills([makeFill('f-old', oldMs), makeFill('f-1', recentMs)]);
    w.setFunding([makeFund('p-old', oldMs), makeFund('p-1', recentMs)]);

    const watched = derive((get) => ({
      all: tradingReads(get),
      recentFills: readFills(get),
      recentFunding: funding(get),
    }));
    const stop = watched.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(10);

    // Cold open coalesced into 1 fills call (BEGINNING) + 1 funding call (BEGINNING)
    expect(w.fillCalls).toEqual(['1970-01-01T00:00:00.000Z']);
    expect(w.fundingCalls).toEqual(['1970-01-01T00:00:00.000Z']);
    const first = watched.read();
    expect(has(first.all[0]!) && (first.all[0]!.value as VenueFill[]).map((f) => f.fillId)).toEqual(['f-old', 'f-1']);
    expect(has(first.recentFills) && first.recentFills.value.map((f) => f.fillId)).toEqual(['f-1']);
    expect(has(first.all[1]!) && (first.all[1]!.value as VenueFundingPayment[]).map((p) => p.paymentId)).toEqual(['p-old', 'p-1']);
    expect(has(first.recentFunding) && first.recentFunding.value.map((p) => p.paymentId)).toEqual(['p-1']);

    // 2s poll uses incremental watermark (~recentMs - 60s), NOT 7d ago, and merges a new fill
    const secondMs = Date.now() + 1_500;
    w.setFills([makeFill('f-old', oldMs), makeFill('f-1', recentMs), makeFill('f-2', secondMs)]);
    await vi.advanceTimersByTimeAsync(VENUE_POLL_MS + 100);

    expect(w.fillCalls).toHaveLength(2);
    expect(w.fillCalls[1]).toBe(new Date(Math.floor((recentMs - 60_000) / 1000) * 1000).toISOString());
    const afterPoll = watched.read();
    expect(has(afterPoll.recentFills) && afterPoll.recentFills.value.map((f) => f.fillId)).toEqual(['f-1', 'f-2']);

    // Order placed -> reloadAllVenueReads() coalesces allFills + readFills into 1 fresh incremental fetch immediately
    const thirdMs = Date.now() + 50;
    w.setFills([makeFill('f-old', oldMs), makeFill('f-1', recentMs), makeFill('f-2', secondMs), makeFill('f-3', thirdMs)]);
    reloadAllVenueReads();
    await vi.advanceTimersByTimeAsync(10);

    expect(w.fillCalls).toHaveLength(3);
    expect(w.fillCalls[2]).toBe(new Date(Math.floor((secondMs - 60_000) / 1000) * 1000).toISOString());
    const afterReload = watched.read();
    expect(has(afterReload.recentFills) && afterReload.recentFills.value.map((f) => f.fillId)).toEqual(['f-1', 'f-2', 'f-3']);
    expect(has(afterReload.all[0]!) && (afterReload.all[0]!.value as VenueFill[]).map((f) => f.fillId)).toEqual([
      'f-old',
      'f-1',
      'f-2',
      'f-3',
    ]);

    stop();
    resetFillsAndFunding();
  });
});
