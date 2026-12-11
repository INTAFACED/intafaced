import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenue, UserVenueAccount, UserVenueOrder, UserVenueOrderRecord } from '@intafaced/venue-contracts';
import { TradeLimitGuard, tradeLimitLoosens } from './trade-limit.js';
import { InMemoryTradeLimitStore, type TradeLimitTerms } from './trade-limit-store.js';
import { UserVenueDoorError } from './user-venue-door.js';

const a = parseAmount;
const owner = '0x00000000000000000000000000000000000000c2';
const principal = partial<Principal>({ userId: '11111111-1111-4111-8111-1111111111c2' });
const T0 = new Date('2026-12-11T10:00:00Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);

const placedAt = (at: Date, o: Partial<UserVenueOrder> = {}): UserVenueOrderRecord => ({
  placedAt: at,
  order: partial<UserVenueOrder>({ symbol: 'ETH-PERP', side: 'buy', status: 'open', reduceOnly: false, origin: 'user', ...o }),
});

describe('trade limit', () => {
  // Catches: a higher cap, a cap removed or "Warn me" in place of "Stop new trades" applying at once; types miss it, every change is valid terms.
  it('a higher or removed cap, warn in place of stop, or off loosens; a lower cap or a new one does not', () => {
    const t = (perHour: number | null, perDay: number | null, mode: TradeLimitTerms['mode'] = 'advisory') => ({ mode, perHour, perDay });
    expect(tradeLimitLoosens(t(3, 10), t(4, 10))).toBe(true);
    expect(tradeLimitLoosens(t(3, 10), t(3, null))).toBe(true);
    expect(tradeLimitLoosens(t(3, 10, 'blocking'), t(3, 10))).toBe(true);
    expect(tradeLimitLoosens(t(3, 10), null)).toBe(true);
    expect(tradeLimitLoosens(t(3, 10), t(2, 10, 'blocking'))).toBe(false);
    expect(tradeLimitLoosens(t(3, null), t(3, 10))).toBe(false);
  });

  // Catches: a reducing order counted or held, an order placed before the limit was turned on counted, or an unreadable history read as none; types miss it, every order record has the same shape.
  it('counts only opening orders since it was turned on, warns or refuses the one past the cap, and never holds a reducing order', async () => {
    const store = new InMemoryTradeLimitStore();
    const now = min(30);
    const guard = new TradeLimitGuard({ store, now: () => now });
    let history: UserVenueOrderRecord[] | null = [
      placedAt(min(-5)),
      placedAt(min(1)),
      placedAt(min(2), { reduceOnly: true }),
      placedAt(min(3), { origin: 'stop', reduceOnly: true }),
      placedAt(min(4), { status: 'rejected' }),
      placedAt(min(10)),
      placedAt(min(20), { side: 'sell' }),
    ];
    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: 'test-venue-sim', displayName: 'TEST venue' }),
      orderHistory: async () => {
        if (!history) throw new Error('venue down');
        return { venueId: 'test-venue-sim', value: history, asOf: now };
      },
    });
    const account = partial<UserVenueAccount>({ owner });
    const key = { userId: principal.userId, venueId: 'test-venue-sim', owner };
    const set = (mode: TradeLimitTerms['mode']) =>
      store.update(key, () => ({
        ...key,
        active: { mode, perHour: 3, perDay: 10 },
        pending: null,
        countsFrom: T0,
        createdAt: T0,
        updatedAt: T0,
      }));
    const order = (reduceOnly: boolean) => ({
      kind: 'place_order' as const,
      symbol: 'ETH-PERP',
      side: 'buy' as const,
      type: 'limit' as const,
      amount: a('1'),
      price: a('100'),
      timeInForce: 'GTC' as const,
      reduceOnly,
      clientOrderKey: `order:${owner}:tl-${reduceOnly}`,
      builderFee: null,
    });
    const admit = (reduceOnly: boolean) =>
      guard.admit({ principal, venue, account, intent: order(reduceOnly), kindOf: async () => 'perpetual' });

    await set('advisory');
    // Three opening orders since T0 (min 1, 10, 20): the fourth is past the hour's cap of 3, and fits once min 1's is an hour old.
    expect(await admit(false)).toEqual([
      expect.objectContaining({ code: 'trade.trade_limit_reached', reached: 'hour', count: 3, limit: 3, clearsAt: min(61).toISOString() }),
    ]);
    expect(await admit(true)).toEqual([]);

    await set('blocking');
    await expect(admit(false)).rejects.toMatchObject({ code: 'trade.trade_limit_reached', status: 422 });
    expect(await admit(true)).toEqual([]);

    history = null;
    const unread = await admit(false).catch((e: unknown) => e);
    expect(unread).toBeInstanceOf(UserVenueDoorError);
    expect(unread).toMatchObject({ code: 'trade.trade_limit_unreadable', status: 503 });
    expect(await admit(true)).toEqual([]);
  });
});
