import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import type { UserVenueOrder, UserVenuePosition } from '@intafaced/venue-contracts';
import { describe, expect, it } from 'vitest';
import { openPosition, Unreadable } from './whole-day.js';

const n = parseAmount;
const trade = (over: Partial<UserVenuePosition> = {}): UserVenuePosition => ({
  symbol: 'BTC-PERP',
  side: 'long',
  size: n('1'),
  entryPrice: n('50000'),
  markPrice: n('50000'),
  unrealisedPnl: ZERO,
  marginMode: 'cross',
  margin: n('5000'),
  leverageBps: 100_000,
  liquidationPrice: { known: true, value: n('45500') },
  ...over,
});
const stop = (price: string, over: Partial<UserVenueOrder> = {}): UserVenueOrder => ({
  venueOrderId: price,
  venueClientOrderId: price,
  symbol: 'BTC-PERP',
  side: 'sell',
  type: 'market',
  timeInForce: 'GTC',
  price: n(price),
  amount: n('1'),
  filled: ZERO,
  remaining: n('1'),
  averagePrice: null,
  status: 'open',
  locked: ZERO,
  lockedAsset: 'USDC',
  reduceOnly: true,
  trigger: { role: 'stop_loss', source: 'mark', price: n(price), state: 'waiting', triggeredAt: null, failure: null },
  ...over,
});
const look = (position: UserVenuePosition, ...orders: UserVenueOrder[]) => openPosition(position, orders, async () => ZERO);

// Catches: a run that counts its trade as protected by another rule than the screens and the notices, and so adds to it, or closes one that is protected.
describe('what protects a trade of a run', () => {
  it('is a stop that closes all of it, and its loss counts down to there', async () => {
    expect(await look(trade(), stop('48000'))).toMatchObject({ covered: true, lossAtStop: n('2000'), stop: { at: n('48000') } });
    const part = { amount: n('0.5'), remaining: n('0.5') };
    expect(await look(trade(), stop('48000', part), stop('47000', part))).toMatchObject({ covered: true, lossAtStop: n('3000') });
  });
  it('is a stop for the whole position, which the exchange writes without a size', async () => {
    expect(await look(trade(), stop('48000', { amount: ZERO, remaining: ZERO }))).toMatchObject({ covered: true, lossAtStop: n('2000') });
  });
  it.each([
    ['one that turns into a limit order', stop('48000', { type: 'limit' })],
    ['one the forced close comes before', stop('45000')],
    ['one for half of it', stop('48000', { amount: n('0.5'), remaining: n('0.5') })],
  ])('is not %s', async (_what, order) => {
    expect(await look(trade(), order)).toMatchObject({ covered: false, lossAtStop: n('50000') });
  });
  it('is not known where the exchange does not say when it closes by force', async () => {
    const silent = trade({ liquidationPrice: { known: false } });
    await expect(look(silent, stop('48000'))).rejects.toThrow(Unreadable);
    expect(await look(silent)).toMatchObject({ covered: false });
    expect(await look(trade({ liquidationPrice: { known: false, none: true } }), stop('100'))).toMatchObject({ covered: true });
  });
});
