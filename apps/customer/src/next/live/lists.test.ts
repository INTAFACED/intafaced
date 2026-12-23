import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WATCHLISTS_NAMESPACE, type WatchlistsValue } from '@intafaced/contracts/watchlists-preferences';
import type { MarketId } from '../plug';
import { cell } from './cell';
import { createLists, type ListsRecord } from './lists';
import type { Answer, Store } from './store';

const START = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'];
const list = (id: string, symbols: string[], name = id): WatchlistsValue[number] => ({
  id,
  name,
  flag: null,
  sections: [{ id: 'main', title: 'Main', collapsed: false, symbols }],
});

/** The account's record at our service, with as many pages on it as a test wants. It takes a write only on the version that stands. */
function world(first: WatchlistsValue | null = null) {
  const state = { version: first ? 1 : 0, value: first, user: 'u1' as string | null, dead: false, lost: false, writes: 0 };
  /** Runs before the next write is judged: what another machine did in the meantime. */
  let meanwhile: (() => void) | null = null;
  const api = {
    call: async (record: { path: string }, input: { ifVersion: number; value: WatchlistsValue }) => {
      if (state.dead) return { ok: false, reason: 'unreachable', message: 'No answer.' };
      const now = () => ({ namespace: WATCHLISTS_NAMESPACE, version: state.version, value: state.value });
      if (record.path === 'preferences.get') return { ok: true, data: now() };
      meanwhile?.();
      meanwhile = null;
      if (input.ifVersion !== state.version) return { ok: false, reason: 'error', status: 409, message: 'preferences.version_conflict' };
      state.writes += 1;
      Object.assign(state, { version: state.version + 1, value: structuredClone(input.value) });
      if (state.lost) return { ok: false, reason: 'uncertain', message: 'cut' };
      return { ok: true, data: { ...now(), outcome: 'stored' } };
    },
  };
  const page = () => {
    const here = cell<readonly MarketId[]>({ is: 'known', value: START, at: 1 });
    const watchers = new Set<() => void>();
    let seen: Answer<ListsRecord> = { missing: 'loading' };
    const look = () => {
      seen = state.dead ? { missing: 'unread', why: 'no' } : { value: { version: state.version, value: state.value }, at: 1 };
      for (const tell of watchers) tell();
    };
    look();
    const record: Store<Answer<ListsRecord>> = {
      read: () => seen,
      watch: (tell) => (watchers.add(tell), () => void watchers.delete(tell)),
    };
    const made = createLists({
      api: () => api as never,
      userId: { read: () => state.user, watch: () => () => undefined },
      here: { read: here.read, watch: here.watch, set: (next) => here.set({ is: 'known', value: next, at: 1 }) },
      read: () => record,
      again: look,
    });
    const now = () => {
      const all = made.lists.read();
      return 'value' in all ? all.value.map(({ id, name, markets }) => [id, name, markets.join(' ')]) : all.is;
    };
    const watched = () => {
      const all = made.watchlist.read();
      return 'value' in all ? all.value : all.is;
    };
    return { ...made, now, watched, look, here };
  };
  return { state, page, meanwhile: (what: () => void) => (meanwhile = what) };
}

beforeEach(() => vi.stubGlobal('BroadcastChannel', undefined));

describe('a person’s lists of markets', () => {
  // Catches: a first list that is another one than the watchlist beside it, and an account written to by somebody who only looked.
  it('starts from this browser’s watchlist, and keeps it with the account at the first change', async () => {
    const w = world();
    const one = w.page();
    expect(one.now()).toEqual([['watchlist', 'Watchlist', 'BTC-PERP ETH-PERP SOL-PERP']]);
    expect(w.state.writes).toBe(0);
    const made = await one.lists.make('Metals', ['xyz:GOLD-USDC']);
    expect(made).toEqual({ id: 'metals', name: 'Metals', markets: ['xyz:GOLD-USDC'] });
    expect(w.page().now()).toEqual([
      ['watchlist', 'Watchlist', 'BTC-PERP ETH-PERP SOL-PERP'],
      ['metals', 'Metals', 'xyz:GOLD-USDC'],
    ]);
    expect(await one.lists.drop('watchlist')).toMatchObject({ refused: 'next.list_first' });
    expect(await one.lists.drop('metals')).toEqual({ done: true });
    expect(one.now()).toHaveLength(1);
  });

  it('adds, takes out, renames and puts in order, and the watchlist beside it follows', async () => {
    const w = world([list('main', ['BTC-PERP', 'ETH-PERP']), list('two', [])]);
    const one = w.page();
    expect(await one.lists.change('main', { name: 'Mine', add: ['SOL-PERP', 'BTC-PERP'], remove: ['ETH-PERP'] })).toEqual({ done: true });
    expect(await one.lists.change('main', { order: ['SOL-PERP', 'BTC-PERP'] })).toEqual({ done: true });
    expect(one.now()).toEqual([
      ['main', 'Mine', 'SOL-PERP BTC-PERP'],
      ['two', 'two', ''],
    ]);
    // what an order leaves out goes last, and is never lost
    await one.lists.change('main', { add: ['ETH-PERP'], order: ['ETH-PERP'] });
    expect(one.watched()).toEqual(['ETH-PERP', 'SOL-PERP', 'BTC-PERP']);
    one.watchlist.set(['BTC-PERP', 'HYPE-PERP']);
    // a screen has it at once
    expect(one.watched()).toEqual(['BTC-PERP', 'HYPE-PERP']);
    await vi.waitFor(() => expect(w.page().watched()).toEqual(['BTC-PERP', 'HYPE-PERP']));
  });

  // Catches: the whole list written over what another tab or machine changed a moment ago.
  it('loses nothing that another machine changed at the same moment', async () => {
    const w = world([list('main', ['BTC-PERP'])]);
    const one = w.page();
    w.meanwhile(() => Object.assign(w.state, { version: 2, value: [list('main', ['BTC-PERP', 'ETH-PERP']), list('new', ['SOL-PERP'])] }));
    expect(await one.lists.change('main', { add: ['HYPE-PERP'] })).toEqual({ done: true });
    expect(one.now()).toEqual([
      ['main', 'main', 'BTC-PERP ETH-PERP HYPE-PERP'],
      ['new', 'new', 'SOL-PERP'],
    ]);
    // and two changes made at once both hold
    await Promise.all([one.lists.change('main', { remove: ['BTC-PERP'] }), one.lists.change('new', { add: ['BTC-PERP'] })]);
    expect(w.page().now()).toEqual([
      ['main', 'main', 'ETH-PERP HYPE-PERP'],
      ['new', 'new', 'SOL-PERP BTC-PERP'],
    ]);
    w.meanwhile(() => Object.assign(w.state, { version: w.state.version + 1, value: [list('main', [])] }));
    expect(await one.lists.change('new', { name: 'x' })).toMatchObject({ refused: 'next.list_gone' });
  });

  // Catches: a change that wasn't saved left standing on the screen, and "saved" said without an answer.
  it('says when it was not saved, and shows what stands', async () => {
    const w = world([list('main', ['BTC-PERP'])]);
    const one = w.page();
    w.state.lost = true;
    expect(await one.lists.change('main', { add: ['ETH-PERP'] })).toMatchObject({ refused: 'next.list_unanswered' });
    // it had arrived, and the next look shows it
    expect(one.watched()).toEqual(['BTC-PERP', 'ETH-PERP']);
    w.state.lost = false;
    w.state.dead = true;
    const going = one.lists.change('main', { add: ['SOL-PERP'] });
    expect(one.watched()).toEqual(['BTC-PERP', 'ETH-PERP', 'SOL-PERP']);
    expect(await going).toHaveProperty('refused');
    expect(one.watched()).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect(await one.lists.change('gone', { name: 'x' })).toMatchObject({ refused: 'next.list_gone' });
    // a page that never read the account changes nothing in it
    const blind = w.page();
    expect([blind.now(), blind.watched()]).toEqual(['unknown', 'unknown']);
    expect(await blind.lists.make('Metals')).toMatchObject({ refused: 'next.list_unread' });
    expect(w.state.writes).toBe(1);
  });

  it.each([
    ['', 'next.list_name'],
    ['   ', 'next.list_name'],
    ['x'.repeat(41), 'next.list_name'],
  ])('refuses the name "%s"', async (name, refused) => {
    const w = world([list('main', [])]);
    expect(await w.page().lists.make(name)).toMatchObject({ refused });
    expect(w.state.writes).toBe(0);
  });

  it('refuses a market that can’t be one, and more than twenty lists', async () => {
    const w = world(Array.from({ length: 20 }, (_, i) => list(`l${i}`, [])));
    const one = w.page();
    expect(await one.lists.change('l0', { add: ['not a market'] })).toMatchObject({ refused: 'next.list_market' });
    expect(await one.lists.make('More')).toMatchObject({ refused: 'next.list_many' });
    expect(one.now()).toHaveLength(20);
    expect(w.state.writes).toBe(0);
  });

  it('keeps a visitor’s watchlist in the browser, and asks to sign in for more', async () => {
    const w = world([list('main', ['HYPE-PERP'])]);
    w.state.user = null;
    const one = w.page();
    expect(await one.lists.change('watchlist', { add: ['HYPE-PERP'], remove: ['ETH-PERP'] })).toEqual({ done: true });
    expect(one.watched()).toEqual(['BTC-PERP', 'SOL-PERP', 'HYPE-PERP']);
    one.watchlist.set(['ETH-PERP']);
    expect(one.watched()).toEqual(['ETH-PERP']);
    expect(await one.lists.make('Metals')).toMatchObject({ refused: 'next.list_sign_in' });
    expect(await one.lists.change('watchlist', { name: 'x' })).toMatchObject({ refused: 'next.list_sign_in' });
    expect(w.state.writes).toBe(0);
  });
});
