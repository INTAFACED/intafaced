import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { partial } from '@intafaced/service-kit/testing';
import type { PlaceUserOrderIntent, UserVenue } from '@intafaced/venue-contracts';
import { CoolDownGuard, VenueCoolDowns } from './cool-down.js';
import type { CoolDownRecord, CoolDownStore } from './cool-down-store.js';
import type { UserVenueDoor } from './user-venue-door.js';

const USER = '11111111-1111-4111-8111-1111111111d2';
const OWNER = '0x1111111111111111111111111111111111111111';
const principal = partial<Principal>({ userId: USER });
const account = { venueId: 'venue:test', owner: OWNER, subAccount: null };
const venue = partial<UserVenue>({ venue: partial<UserVenue['venue']>({ id: 'venue:test', displayName: 'TEST venue' }) });

function desk() {
  let at = Date.parse('2026-12-24T14:00:00Z');
  let row: CoolDownRecord | null = null;
  const now = () => new Date(at);
  const store = partial<CoolDownStore>({
    get: async () => row,
    update: async (_key, fn) => (row = fn(row)),
  });
  const coolDowns = new VenueCoolDowns({
    door: partial<UserVenueDoor>({ account: async () => account, venue: async () => venue }),
    store,
    now,
  });
  const guard = new CoolDownGuard({ store, now });
  const ask = (over: Partial<PlaceUserOrderIntent> = {}, kind: 'spot' | 'perpetual' = 'perpetual') =>
    guard
      .admit({
        principal,
        venue,
        account,
        intent: partial<PlaceUserOrderIntent>({ kind: 'place_order', symbol: 'BTC-PERP', side: 'buy', reduceOnly: false, ...over }),
        kindOf: async () => kind,
      })
      .then(
        () => 'goes',
        (error: { code: string }) => error.code,
      );
  return { coolDowns, ask, later: (ms: number) => void (at += ms) };
}

describe('no new trades until a moment the person chose', () => {
  it('holds every opening order until then and never a way out', async () => {
    const { coolDowns, ask, later } = desk();
    expect(await ask()).toBe('goes');
    expect(await coolDowns.hold(principal, { owner: OWNER, until: '2026-12-25T00:00:00.000Z' })).toEqual({
      until: '2026-12-25T00:00:00.000Z',
    });
    expect((await coolDowns.get(principal, OWNER)).held).toEqual({ until: '2026-12-25T00:00:00.000Z' });
    expect(await ask()).toBe('trade.trading_done');
    expect(await ask({ side: 'sell' })).toBe('trade.trading_done');
    expect(await ask({ side: 'sell', reduceOnly: true })).toBe('goes');
    expect(await ask({ side: 'sell' }, 'spot')).toBe('goes');
    later(10 * 3_600_000);
    expect(await ask()).toBe('goes');
    expect((await coolDowns.get(principal, OWNER)).held).toBeNull();
  });

  it('can be made longer and never shorter, whatever else is changed', async () => {
    const { coolDowns, ask } = desk();
    await coolDowns.hold(principal, { owner: OWNER, until: '2026-12-24T20:00:00.000Z' });
    expect(await coolDowns.hold(principal, { owner: OWNER, until: '2026-12-24T15:00:00.000Z' })).toEqual({
      until: '2026-12-24T20:00:00.000Z',
    });
    expect(await coolDowns.hold(principal, { owner: OWNER, until: '2026-12-24T22:00:00.000Z' })).toEqual({
      until: '2026-12-24T22:00:00.000Z',
    });
    await coolDowns.off(principal, OWNER);
    expect(await ask()).toBe('trade.trading_done');
  });

  it('takes only a moment within the next 24 hours', async () => {
    const { coolDowns, ask } = desk();
    for (const until of ['2026-12-24T13:59:00.000Z', '2026-12-25T14:00:01.000Z'])
      await expect(coolDowns.hold(principal, { owner: OWNER, until })).rejects.toMatchObject({ code: 'trade.cool_down_field_invalid' });
    expect(await ask()).toBe('goes');
  });
});
