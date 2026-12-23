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
    return { ...made, now, look, here };
  };
  return { state, page, meanwhile: (what: () => void) => (meanwhile = what) };
}

beforeEach(() => vi.stubGlobal('BroadcastChannel', undefined));

describe('a person’s lists of markets', () => {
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
});
