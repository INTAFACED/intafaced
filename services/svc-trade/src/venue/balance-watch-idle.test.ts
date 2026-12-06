import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import type { AsOf, UserVenue, UserVenueAccount } from '@intafaced/venue-contracts';
import { InMemoryBalanceWatchStore } from './balance-watch-store.js';
import { VenueBalanceWatch } from './balance-watch.js';
import { AccountPace } from './account-pace.js';

// The watch's idle cost stops growing with every account. The people on the desk have each of their accounts read
// every tick; everyone else's are read in turn at the pace, and the full list of accounts is read only every
// BALANCE_WATCH_LIST_EVERY_MS. Counted on a venue that answers every read at once with nothing in it.
describe('the venue balance watch at idle', () => {
  function idleWorld(accountCount: number, perMinute: number, signedSince: { userId: string; owner: string }[] = []) {
    let now = Date.UTC(2026, 11, 2, 3, 0, 0);
    const clock = () => new Date(now);
    const owner = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
    const everyone = Array.from({ length: accountCount }, (_, n) => ({ userId: `user-${n}`, owner: owner(n), subAccount: null }));
    const reads = { list: 0, mine: 0, balances: new Map<string, number>() };
    const nothing = <T>(): AsOf<readonly T[]> => ({ venueId: 'test-venue-sim', value: [], asOf: clock() });
    const venue = partial<UserVenue>({
      venue: partial<UserVenue['venue']>({ id: 'test-venue-sim' }),
      markets: async () => nothing(),
      balances: async (account: UserVenueAccount) => {
        reads.balances.set(account.owner, (reads.balances.get(account.owner) ?? 0) + 1);
        return nothing();
      },
      fills: async () => nothing(),
    });
    // The people on the desk now, as ActiveUsers answers them (its own test covers its window).
    const onDesk = new Map<string, number>();
    // Built apart from the constructor call, so this test also compiles, and fails by its expects, on the watch before
    // `onDesk` existed.
    const deps = {
      venue: async () => venue,
      accounts: async () => {
        reads.list++;
        return everyone;
      },
      onDesk: {
        users: () => onDesk,
        accountsOf: async (_venueId: string, userId: string) => {
          reads.mine++;
          return [...everyone, ...signedSince.map((a) => ({ ...a, subAccount: null }))]
            .filter((a) => a.userId === userId)
            .map(({ owner, subAccount }) => ({ owner, subAccount }));
        },
      },
      pace: new AccountPace(perMinute, clock),
      store: new InMemoryBalanceWatchStore(),
      publish: async () => {},
      now: clock,
    };
    const watch = new VenueBalanceWatch(deps);
    const second = async () => {
      now += 1000;
      return watch.tick();
    };
    return {
      watch,
      desk: { touch: (userId: string) => onDesk.set(userId, now), leave: (userId: string) => onDesk.delete(userId) },
      reads,
      owner,
      second,
      advance: (ms: number) => (now += ms),
    };
  }

  it('reads a minute of ticks at the pace, whatever the number of accounts', async () => {
    for (const count of [40, 400]) {
      const w = idleWorld(count, 60);
      w.advance(60_000);
      let read = 0;
      for (let i = 0; i < 60; i++) read += (await w.second()).read;
      // A minute's credit to start with, then one an elapsed second: never every account every second.
      expect(read).toBeLessThanOrEqual(120);
      expect(read).toBeGreaterThanOrEqual(60);
      // The full list is read twice a minute, never every second.
      expect(w.reads.list).toBe(2);
    }
  });

  it('reads each account of a person on the desk every tick, and theirs alone outside the pace', async () => {
    const w = idleWorld(400, 60);
    w.desk.touch('user-7');
    for (let i = 0; i < 10; i++) await w.second();
    expect(w.reads.balances.get(w.owner(7))).toBe(10);
    // Their accounts are listed once, and again only after they call the door again.
    expect(w.reads.mine).toBe(1);
    w.desk.touch('user-7');
    await w.second();
    expect(w.reads.mine).toBe(2);
    // Once they leave the desk their account goes back into the round.
    w.desk.leave('user-7');
    const before = w.reads.balances.get(w.owner(7));
    expect(before).toBe(11);
    for (let i = 0; i < 5; i++) await w.second();
    expect(w.reads.balances.get(w.owner(7)) ?? 0).toBeLessThanOrEqual((before ?? 0) + 1);
  });

  it('watches an account a person on the desk signed for a moment ago, before the full list is read again', async () => {
    const fresh = `0x${'f'.repeat(40)}`;
    const w = idleWorld(3, 60, [{ userId: 'user-new', owner: fresh }]);
    await w.second();
    expect(w.reads.list).toBe(1);
    w.desk.touch('user-new');
    await w.second();
    expect(w.reads.list).toBe(1);
    expect(w.reads.balances.get(fresh)).toBe(1);
  });
});
