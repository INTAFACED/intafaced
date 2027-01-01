import { beforeEach, describe, expect, it } from 'vitest';
import { Venue, doubt } from '../../test/support/look-venue.js';
import type { Finding, FirstHalf } from './look.js';
import { LOOK_TURN_MS, Looks, Prices, searchesFor, type Due, type Rounds } from './looks.js';

let venue: Venue;
beforeEach(() => void (venue = new Venue()));

/** The rounds with a room of so many points. Nothing is written down but what `done` gets. */
function rounds(room = 1_000, prices = new Prices()) {
  const state = {
    room,
    now: 0,
    kept: () => 0,
    fromOrders: false,
    due: [{ account: '0x1', orders: [doubt()] }] as Due[],
    concluded: [] as { first: FirstHalf; finding?: Finding }[],
    neverFits: [] as string[],
  };
  const on: Rounds = {
    room: {
      hasRoomForLook: (p) => p <= state.room * 0.85,
      hasAnyRoomForLook: (p) => p <= state.room,
      canEverLook: (p) => p <= 1_000,
      keepForLook: (points, fromOrders) => void Object.assign(state, { kept: points, fromOrders }),
    },
    prices,
    now: () => state.now,
    due: async () => state.due,
    time: async () => venue.now,
    asks: () => venue.asks(),
    inTurn: (_account, run) => run(),
    done: async (_account, first, findings) => {
      state.concluded.push({ first, finding: findings.get('a')! });
      state.due = [];
    },
    neverFits: async (orders) => void state.neverFits.push(orders.map((o) => o.id).join()),
    pauseMs: 1_000,
    warn: () => undefined,
  };
  return { on, state };
}

describe('whose turn it is', () => {
  it('the history fails in the second half: nothing of the look counts, and it begins again with the first question', async () => {
    const { on, state } = rounds();
    const looks = new Looks(on);
    venue.fails.add('history');
    await looks.step();
    expect(state.concluded).toEqual([]);
    // Straight on would be too soon, and after the pause the order has been filled.
    venue.fails.clear();
    venue.asked = [];
    await looks.step();
    expect(venue.asked).toEqual([]);
    state.now += 1_000;
    await looks.step();
    expect(venue.asked.slice(0, 4)).toEqual(['status', 'positions', 'trades', 'view']);
    expect(state.concluded).toHaveLength(1);
  });

  it('a restart between the halves: the new run knows nothing of the first half and begins again', async () => {
    const { on, state } = rounds();
    const old = new Looks(on);
    // Room for the first half only.
    venue.after = { view: () => void (state.room = 10) };
    await old.step();
    expect(venue.asked.at(-1)).toBe('view');
    venue.after = {};
    venue.asked = [];
    state.room = 1_000;
    const restarted = venue.now;
    await new Looks(on).step();
    expect(venue.asked[0]).toBe('status');
    expect(state.concluded.map((c) => c.first.began)).toEqual([restarted]);
  });

  it('one look at a time: the second account waits until the first one is through with both halves', async () => {
    const { on, state } = rounds();
    state.due.push({ account: '0x2', orders: [doubt('b')] });
    const seen: string[] = [];
    const inTurn: Rounds['inTurn'] = (account, run) => (seen.push(account), run());
    const done: Rounds['done'] = async (account) => void (state.due = state.due.filter((d) => d.account !== account));
    await new Looks({ ...on, inTurn, done }).step();
    expect(seen).toEqual(['0x1', '0x1', '0x2', '0x2']);
  });

  it('no room: long readings give way to it at once, and new orders only after a minute', async () => {
    const { on, state } = rounds(100);
    const looks = new Looks(on);
    await looks.step();
    state.now += LOOK_TURN_MS - 1;
    await looks.step();
    // 140 for a list that nobody knows yet, 20 for the overall view, and 2 for each short question.
    expect([venue.asked, state.kept(), state.fromOrders]).toEqual([[], 166, false]);
    state.now += 1;
    await looks.step();
    expect([venue.asked, state.kept(), state.fromOrders]).toEqual([[], 166, true]);
    // Now it may also use what otherwise stays free for new orders.
    state.room = 170;
    await looks.step();
    expect(venue.asked).toContain('view');
    // The second half waits now, and orders are free again.
    expect([state.kept(), state.fromOrders]).toEqual([146, false]);
  });

  it('it can never fit: nobody else is held up for it, nothing is asked, and that is said', async () => {
    const prices = new Prices();
    prices.noteTrades('0x1', 900, 5_000);
    const { on, state } = rounds(1_000, prices);
    await new Looks(on).step();
    expect([venue.asked, state.kept(), state.concluded, state.neverFits]).toEqual([[], 0, [], ['a']]);
  });

  it('one that stays in doubt does not keep the others waiting: also not the last search of the same account', async () => {
    const { on, state } = rounds();
    const again = { ...doubt('b'), again: true };
    // The first one is always due again, and always first.
    state.due = [
      { account: '0x1', orders: [doubt()] },
      { account: '0x1', orders: [again] },
      { account: '0x2', orders: [doubt('c')] },
    ];
    const looked: string[] = [];
    const looks = new Looks({ ...on, done: async (_account, first) => void looked.push(first.orders[0]!.id) });
    for (let n = 0; n < 3; n += 1, state.now += 1_000) await looks.step();
    expect(looked).toEqual(['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c']);
  });

  // Catches (#19679): the later order searched for from the start of the one that nobody can ever settle, or at what that search would cost.
  it('one whose search never fits does not decide about a later one of the same account: that is searched for by itself, at its own price', async () => {
    const prices = new Prices();
    prices.noteTrades('0x1', 900, 5_000);
    const { on, state } = rounds(1_000, prices);
    state.due = searchesFor(
      '0x1',
      [
        { ...doubt(), hole: true },
        { ...doubt('b'), from: 1_900 },
      ],
      20,
    );
    const looked: string[] = [];
    await new Looks({ ...on, done: async (_account, first) => void looked.push(first.orders.map((o) => o.id).join()) }).step();
    expect([looked, state.neverFits]).toEqual([['b'], ['a']]);
  });

  it('two that no search could settle: each by itself, and both together have no more turns than another account', async () => {
    const { on, state } = rounds();
    const holes = [doubt('a'), doubt('b')].map((o) => ({ ...o, hole: true }));
    state.due = [...searchesFor('0x1', holes, 20), { account: '0x2', orders: [doubt('c')] }];
    const looked: string[] = [];
    const looks = new Looks({ ...on, pauseMs: 0, done: async (_account, first) => void looked.push(first.orders[0]!.id) });
    await looks.step();
    expect(looked.filter((id) => id === 'c')).toHaveLength(looked.length / 2);
  });
});

it('the trades since a moment cost what the last search from there did, and before the first one no more than a search that goes back further', () => {
  const prices = new Prices();
  expect(prices.ofTrades('0x1', 500)).toBe(140);
  prices.noteTrades('0x1', 100, 5_000);
  expect([prices.ofTrades('0x1', 100), prices.ofTrades('0x1', 500)]).toEqual([5_000, 140]);
  prices.noteTrades('0x1', 200, 40);
  expect([prices.ofTrades('0x1', 500), prices.ofTrades('0x1', 150)]).toEqual([40, 140]);
});
