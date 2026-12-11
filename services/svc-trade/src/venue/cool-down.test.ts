import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type UserVenue, type UserVenueAccount, type UserVenueFill } from '@intafaced/venue-contracts';
import { CoolDownGuard, coolDownChanged, coolDownLoosens, coolingSince } from './cool-down.js';
import { InMemoryCoolDownStore } from './cool-down-store.js';
import { LOOSENING_WAIT_MS } from './daily-loss-limit.js';
import { UserVenueDoorError } from './user-venue-door.js';

const a = parseAmount;
const owner = '0x00000000000000000000000000000000000000c1';
const principal = partial<Principal>({ userId: '11111111-1111-4111-8111-1111111111c1' });
const T0 = new Date('2026-12-11T10:00:00Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);

const fill = (id: string, at: Date, realised: string | null, fee = '0.05'): UserVenueFill => ({
  fillId: id,
  venueClientOrderId: null,
  symbol: 'ETH-PERP',
  side: 'sell',
  price: a('100'),
  amount: a('1'),
  role: 'taker',
  venueFee: a(fee),
  builderFee: a('0'),
  feeAsset: 'USDC',
  realisedPnl: realised === null ? null : a(realised),
  filledAt: at,
});

describe('cool down after a loss', () => {
  // Catches: an opening fill (no realised result, a fee) or a winning close starting the cool-down, or a close that lost only on its fees not starting it; types miss it, every fill has the same shape.
  it('starts only at a close that lost after its fees, and runs for its minutes from the newest one', () => {
    const fills = [fill('open', min(0), null), fill('won', min(1), '2'), fill('lost-on-fees', min(2), '0.01'), fill('lost', min(3), '-1')];
    expect(coolingSince(fills, 30, min(4))?.fillId).toBe('lost');
    expect(coolingSince(fills.slice(0, 3), 30, min(4))?.fillId).toBe('lost-on-fees');
    expect(coolingSince(fills.slice(0, 2), 30, min(4))).toBeNull();
    expect(coolingSince(fills, 30, min(33))).toBeNull();
  });

  // Catches: a shorter cool-down or "Warn me" in place of "Stop new trades" applying at once, so a person can loosen their own rule mid-tilt; types miss it, both directions are valid terms.
  it('a shorter cool-down, warn in place of stop, or off waits 24 hours; a longer or stricter one applies at once', () => {
    const adv = (minutes: number) => ({ mode: 'advisory' as const, minutes });
    expect(coolDownLoosens(adv(30), adv(10))).toBe(true);
    expect(coolDownLoosens({ mode: 'blocking', minutes: 30 }, adv(30))).toBe(true);
    expect(coolDownLoosens(adv(30), null)).toBe(true);
    expect(coolDownLoosens(adv(30), adv(60))).toBe(false);
    const on = coolDownChanged({ active: null, pending: null, updatedAt: T0 }, adv(30), T0);
    expect(on.active).toEqual(adv(30));
    const shorter = coolDownChanged(on, adv(10), T0);
    expect(shorter).toMatchObject({
      active: adv(30),
      pending: { terms: adv(10), effectiveAt: new Date(T0.getTime() + LOOSENING_WAIT_MS) },
    });
  });

  // Catches: a reduce-only close held by the cool-down, or a warned opening order left unrecorded so the journal counts it on the rules line; types miss it, both paths return the same shape.
  it('warns and records an opening order inside it, refuses one when set to stop, and never holds a reduce-only close', async () => {
    const store = new InMemoryCoolDownStore();
    let now = min(5);
    const guard = new CoolDownGuard({ store, now: () => now });
    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: 'test-venue-sim', displayName: 'TEST venue' }),
      fills: async () => ({ venueId: 'test-venue-sim', value: [fill('lost', min(3), '-1')], asOf: now }),
    });
    const account = partial<UserVenueAccount>({ owner });
    const key = { userId: principal.userId, venueId: 'test-venue-sim', owner };
    await store.update(key, () => ({ ...key, active: { mode: 'advisory', minutes: 30 }, pending: null, createdAt: T0, updatedAt: T0 }));
    const order = (reduceOnly: boolean) => ({
      kind: 'place_order' as const,
      symbol: 'ETH-PERP',
      side: 'buy' as const,
      type: 'limit' as const,
      amount: a('1'),
      price: a('100'),
      timeInForce: 'GTC' as const,
      reduceOnly,
      clientOrderKey: `order:${owner}:cd-${reduceOnly}`,
      builderFee: null,
    });
    const admit = (reduceOnly: boolean) =>
      guard.admit({ principal, venue, account, intent: order(reduceOnly), kindOf: async () => 'perpetual' });

    expect(await admit(true)).toEqual([]);
    expect(await admit(false)).toEqual([
      expect.objectContaining({ code: 'trade.cool_down_active', minutes: 30, lossFillId: 'lost', endsAt: min(33).toISOString() }),
    ]);
    expect(await store.warned(key)).toEqual([
      {
        venueClientOrderId: venueClientOrderId('test-venue-sim', order(false).clientOrderKey),
        minutes: 30,
        lossFillId: 'lost',
        lossAt: min(3),
        warnedAt: min(5),
      },
    ]);

    await store.update(key, (r) => ({ ...r!, active: { mode: 'blocking', minutes: 30 } }));
    await expect(admit(false)).rejects.toMatchObject({ code: 'trade.cool_down_active' });
    await expect(admit(false)).rejects.toBeInstanceOf(UserVenueDoorError);
    expect(await admit(true)).toEqual([]);
    now = min(34);
    expect(await admit(false)).toEqual([]);
  });
});
