// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { VenueListedWithdrawal } from '../../features/protocol/venue-wallet/venue-account-api';
import type { VenueArrival } from '../../features/trade/venue-api';
import { eventsOf } from './account';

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
