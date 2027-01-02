// @vitest-environment happy-dom
/** What a person arranged on one computer stands on the other, and nothing of it is lost or anybody else's. */
import type { SetupPart } from '@intafaced/contracts/setup-preferences';
import { beforeEach, expect, it, vi } from 'vitest';
import { FIRST_DESK } from '../../base/around-desk';
import { Store as DeskStore } from '../../ui/desk/boxes/store';
import { kinds } from '../../ui/desk/boxes/desks';
import { keeper } from '../kept';
import { sweep } from '../left-behind';
import type { Store } from '../store';
import { createSetup, type SetupDeps } from './index';
import { wayOf } from './parts';

interface Row {
  version: number;
  value: Record<string, SetupPart> | null;
}
/** The account's side: a version on every record, and a write on an older one is refused. */
const account = () => {
  const rows = new Map<string, Row>(),
    state = { away: false, writes: 0 };
  const callAs = (user: string): ReturnType<SetupDeps['api']> => ({
    call: ((
      record: { name: string },
      input: { namespace: string; value: Row['value']; ifVersion: number },
      opts: { accept?: (x: unknown) => unknown },
    ) => {
      const key = `${user} ${input.namespace}`,
        row = rows.get(key) ?? { version: 0, value: null },
        no = (message: string) => Promise.resolve({ ok: false, message, status: 409 });
      if (state.away) return no('network');
      if (record.name.endsWith('.set')) {
        if (row.version !== input.ifVersion) return no('preferences.version_conflict');
        state.writes += 1;
        rows.set(key, { version: row.version + 1, value: JSON.parse(JSON.stringify(input.value)) as Row['value'] });
      }
      const data = { namespace: input.namespace, outcome: 'stored', ...(rows.get(key) ?? row) };
      if (!record.name.endsWith('.set')) delete (data as { outcome?: string }).outcome;
      opts.accept?.(data);
      return Promise.resolve({ ok: true, data });
    }) as never,
  });
  return { rows, state, callAs };
};
let clock = 1_000_000;
/** One computer: its own browser storage, which stands in the one of the test while it is used. */
function computer(there: ReturnType<typeof account>, first: string | null = 'ann') {
  let box: Record<string, string> = {},
    user = first;
  const watchers = new Set<() => void>(),
    userId: Store<string | null> = { read: () => user, watch: (run) => (watchers.add(run), () => void watchers.delete(run)) };
  const open = () => {
    const setup = createSetup({ api: () => there.callAs(user ?? ''), userId, now: () => (clock += 10) });
    return { ...setup, kept: keeper(userId, { follow: setup.follow }) };
  };
  let page = open();
  const at = async <T>(does: () => T | Promise<T>): Promise<T> => {
    localStorage.clear();
    for (const [key, value] of Object.entries(box)) localStorage.setItem(key, value);
    const out = await does();
    box = Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)!]));
    return out;
  };
  const value = <T>(name: string, none: T): T => {
    const now = page.kept<T>(name, none).read();
    return 'value' in now ? now.value : none;
  };
  return {
    /** Opens the app, or comes back to it: it looks at the account, and sends what is new here. */
    look: () =>
      at(async () => {
        const stop = page.start();
        await page.settled();
        stop();
      }),
    /** The app lies open here while `does` runs. */
    open: <T>(does: (kept: ReturnType<typeof keeper>, settled: () => Promise<void>) => Promise<T>) =>
      at(async () => {
        vi.useFakeTimers();
        const stop = page.start();
        await page.settled();
        const out = await does(page.kept, page.settled);
        stop();
        return out;
      }),
    reload: () => void (page = open()),
    set: <T>(name: string, next: T) => at(() => page.kept<T>(name, null as T).set(next)),
    change: <T>(name: string, none: T, does: (was: T) => T) =>
      at(() => {
        const one = page.kept<T>(name, none),
          was = one.read();
        one.set(does('value' in was ? was.value : none));
      }),
    get: <T>(name: string, none: T) => at(() => value(name, none)),
    raw: (name: string) => at(() => localStorage.getItem(`intafaced.next.${user}.${name}`)),
    old: (name: string, next: unknown) => at(() => localStorage.setItem(`intafaced.next.${user}.${name}`, JSON.stringify(next))),
    be: (next: string | null) =>
      at(() => {
        user = next;
        for (const run of watchers) run();
        sweep(next);
      }),
  };
}
interface Desks {
  on: string;
  all: { id: string; name?: string; made?: string | null; at: Record<string, unknown> }[];
  gone: { id: string; name?: string }[];
  links: Record<string, string>;
  by?: unknown;
}
const NONE: Desks = { on: '', all: [], gone: [], links: {} };
const desks: Desks = structuredClone(FIRST_DESK);
const scan = (id: string, name = id) => ({ id, name, set: { which: 'all' } });

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

// Catches: a second computer that opens on the desk everybody begins with, though this person arranged one; and another person who sees it.
it('brings the desk, keys, scans, words and drawings of one computer to a clean one, and to nobody else', async () => {
  const there = account(),
    [desktop, laptop, stranger] = [computer(there), computer(there), computer(there, 'ben')];
  // Arranged before the account kept any of it.
  await desktop.old('desk:boxes', { ...desks, by: { tab: 3 } });
  await desktop.old('desk:keys', { 'Buy at market': 'K' });
  await desktop.old('desk:scans', [scan('one', 'Leaders')]);
  await desktop.old('command', {
    uses: { btc: { points: 1, at: 1, texts: ['btc'] } },
    words: [{ word: 'gm', row: 'room-home', title: 'Home' }],
    recent: ['long btc 500'],
  });
  await desktop.old('desk:drawings:BTC-PERP', [
    { id: 'a', shape: 'line' },
    { id: 'told', shape: 'line', told: { seen: {}, by: {} } },
  ]);
  await desktop.look();
  await laptop.look();
  await stranger.look();

  const { by, ...arranged } = await laptop.get('desk:boxes', NONE);
  expect(arranged).toEqual(desks);
  expect(by).toBeUndefined();
  expect(await laptop.get('desk:keys', {})).toEqual({ 'Buy at market': 'K' });
  expect(await laptop.get('desk:scans', [])).toEqual([scan('one', 'Leaders')]);
  expect(await laptop.get('command', {})).toEqual({ uses: {}, recent: [], words: [{ word: 'gm', row: 'room-home', title: 'Home' }] });
  expect(await laptop.get('desk:drawings:BTC-PERP', [])).toEqual([{ id: 'a', shape: 'line' }]);
  expect(await stranger.get('desk:boxes', null)).toBeNull();
  expect(await stranger.get('desk:keys', {})).toEqual({});
});

// Catches: the last computer that saved wiping what was arranged on the other one.
it('keeps what both computers changed, and of the same thing the newest change', async () => {
  const there = account(),
    [desktop, laptop] = [computer(there), computer(there)];
  await desktop.old('desk:boxes', desks);
  await desktop.old('desk:keys', { Buy: 'B', Sell: 'S' });
  await desktop.look();
  await laptop.look();

  there.state.away = true;
  await desktop.change<Desks>('desk:boxes', NONE, (was) => ({
    ...was,
    all: was.all.map((one) => (one.id === 'first' ? { ...one, at: { ...one.at, ultra: 'desktop' } } : one)),
  }));
  await desktop.change<Record<string, string>>('desk:keys', {}, (was) => ({ ...was, Buy: 'D', Sell: 'D2' }));
  await desktop.change<unknown[]>('desk:scans', [], (was) => [...was, scan('desktop')]);
  await laptop.change<Desks>('desk:boxes', NONE, (was) => ({
    ...was,
    all: was.all.map((one) => (one.id === 'first' ? { ...one, at: { ...one.at, laptop: 'laptop' } } : one)),
  }));
  await laptop.change<Record<string, string>>('desk:keys', {}, (was) => ({ ...was, Buy: 'L' }));
  await laptop.change<unknown[]>('desk:scans', [], (was) => [...was, scan('laptop')]);
  there.state.away = false;
  for (const one of [laptop, desktop, laptop]) await one.look();

  for (const one of [desktop, laptop]) {
    const first = (await one.get('desk:boxes', NONE)).all.find((x) => x.id === 'first')!;
    expect(first.at).toMatchObject({ ultra: 'desktop', laptop: 'laptop' });
    expect(await one.get('desk:keys', {})).toEqual({ Buy: 'L', Sell: 'D2' });
    expect((await one.get<{ id: string }[]>('desk:scans', [])).map((x) => x.id).sort()).toEqual(['desktop', 'laptop']);
  }
});

// Catches: a deleted desk that comes back from the other computer, and one that is gone there without a way back.
it('deletes a desk everywhere, where it can still be brought back, unless it was changed since', async () => {
  const there = account(),
    [desktop, laptop] = [computer(there), computer(there)];
  await desktop.old('desk:boxes', desks);
  for (const one of [desktop, laptop]) await one.look();
  const without = (was: Desks): Desks => ({ ...was, all: was.all.filter((x) => x.id !== 'first') });
  await desktop.change('desk:boxes', NONE, without);
  for (const one of [desktop, laptop, desktop]) await one.look();
  const now = await laptop.get('desk:boxes', NONE);
  expect(now.all.map((x) => x.id)).not.toContain('first');
  expect(now.gone.map((x) => x.id)).toContain('first');

  // Back on the laptop, and then changed there while the desktop deletes it once more.
  await laptop.change<Desks>('desk:boxes', NONE, (was) => ({
    ...was,
    all: [...was.all, was.gone.at(-1) as Desks['all'][number]],
    gone: [],
  }));
  for (const one of [laptop, desktop]) await one.look();
  expect((await desktop.get('desk:boxes', NONE)).all.map((x) => x.id)).toContain('first');
  await desktop.change('desk:boxes', NONE, without);
  await laptop.change<Desks>('desk:boxes', NONE, (was) => ({
    ...was,
    all: was.all.map((one) => (one.id === 'first' ? { ...one, at: { ...one.at, laptop: 'newer' } } : one)),
  }));
  for (const one of [desktop, laptop, desktop]) await one.look();
  expect((await desktop.get('desk:boxes', NONE)).all.find((x) => x.id === 'first')).toMatchObject({
    name: 'Morning',
    at: { laptop: 'newer' },
  });
});

// Catches: two browsers that were both arranged before this existed, and the second one losing its desk without a word.
it('takes over both old setups, and puts a desk that gives way where it can be brought back', async () => {
  const there = account(),
    [desktop, laptop] = [computer(there), computer(there)],
    mine = (at: string): Desks => ({
      ...NONE,
      on: 'trading',
      all: [{ id: 'trading', name: 'Trading', made: 'trading', at: { laptop: at } }],
    });
  await desktop.old('desk:boxes', mine('desktop'));
  await laptop.old('desk:boxes', mine('laptop'));
  await laptop.old('desk:scans', [scan('laptop')]);
  for (const one of [desktop, laptop, desktop]) await one.look();
  const now = await laptop.get('desk:boxes', NONE);
  expect(now.all[0]!.at).toEqual({ laptop: 'desktop' });
  expect(now.gone).toMatchObject([{ name: 'Trading (this computer)', at: { laptop: 'laptop' } }]);
  expect(await desktop.get('desk:scans', [])).toEqual([scan('laptop')]);
});

// Catches: what everybody begins with, written by a clean browser before the account answers, standing above the desks somebody made.
it('never puts the first look of a clean browser above what is in the account', async () => {
  const there = account(),
    [desktop, laptop] = [computer(there), computer(there)];
  await desktop.old('desk:boxes', { ...NONE, on: 'trading', all: [{ id: 'trading', made: 'trading', at: { laptop: 'mine' } }] });
  await desktop.look();
  await laptop.set('desk:boxes', { ...NONE, on: 'focus', all: [{ id: 'trading', made: 'trading', at: { laptop: 'as it comes' } }] });
  await laptop.look();
  const now = await laptop.get('desk:boxes', NONE);
  expect(now.all[0]!.at).toEqual({ laptop: 'mine' });
  // Where they are in this window stays.
  expect(now.on).toBe('focus');
});

// Catches: a sign-out that takes their words out of the browser, read as if they had deleted them everywhere.
it('gives everything back after a sign-out, and leaves no private word behind', async () => {
  const there = account(),
    desktop = computer(there),
    pays = { word: 'rent', line: 'long {market} risk 2500', first: {} };
  await desktop.look();
  await desktop.set('command', { uses: {}, recent: ['long btc 2500'], words: [pays, { word: 'gm', row: 'room-home', title: 'Home' }] });
  await desktop.look();
  await desktop.be(null);
  await desktop.be('ann');
  expect(await desktop.raw('command')).not.toContain('2500');
  expect(await desktop.raw('setup')).not.toContain('rent');
  desktop.reload();
  await desktop.look();
  expect((await desktop.get('command', { words: [] as unknown[] })).words).toEqual([pays, { word: 'gm', row: 'room-home', title: 'Home' }]);
});

it('writes nothing while nothing changed, and goes on in this browser when the account can’t be reached', async () => {
  const there = account(),
    desktop = computer(there);
  await desktop.old('desk:boxes', desks);
  await desktop.look();
  const { writes } = there.state;
  await desktop.look();
  desktop.reload();
  await desktop.look();
  expect(there.state.writes).toBe(writes);
  there.state.away = true;
  await desktop.set('desk:keys', { Buy: 'Q' });
  await desktop.look();
  desktop.reload();
  expect(await desktop.get('desk:keys', {})).toEqual({ Buy: 'Q' });
  there.state.away = false;
  await desktop.look();
  expect(there.state.writes).toBe(writes + 1);
});

// Catches: an approval, an unsent order, a key or a permission to trade that follows somebody to another computer.
it('carries nothing that lets money move', () => {
  for (const name of [
    'desk:receipt:x',
    'typed',
    'main-key',
    'main-key-shown',
    'pay-links',
    'pay-waits',
    'pay-paid-at',
    'protected-requests',
    'protected-draft',
    'wallet',
    'wallet-passkey',
    'made-wallet',
    'last-risk',
    'safe-money',
    'alone-wallet-acts',
    'setup',
    'anything new',
  ])
    expect(wayOf(name), name).toBeNull();
  const ticket = wayOf('desk:order-preferences')!,
    pieces = ticket.apart({ kind: 'market', sounds: true, oneClick: true });
  expect([...pieces.keys()]).toEqual(['kind', 'sounds']);
  // And one that is switched on here isn't lost by what comes from the account.
  expect(ticket.together(new Map([['kind', 'limit']]), { kind: 'market', oneClick: true })).toEqual({ kind: 'limit', oneClick: true });
});

// Catches: a desk that was changed elsewhere, taken in while somebody worked here, and never shown to them when they come back to this window.
it('leaves the desk under a hand alone, and shows what changed elsewhere to whoever comes back', async () => {
  const there = account(),
    desktop = computer(there);
  await desktop.old('desk:boxes', desks);
  await desktop.look();
  await desktop.open(async (kept, settled) => {
    const store = new DeskStore(kinds, kept<unknown>('desk:boxes', null), undefined, () => [], undefined, undefined, { w: 1432, h: 838 }),
      stop = store.listen(),
      step = () => (store.read().desk.boxes['chart1']!.chosen as { step: string }).step;
    expect(step()).toBe('1h');
    // Another computer turns this chart to a day.
    const row = there.rows.get('ann trade.desk.layouts')!,
      part = 'desk:boxes#at/laptop/first',
      was = JSON.parse(JSON.stringify(row.value![part])) as { is: { desk: { boxes: Record<string, object> } } },
      { boxes } = was.is.desk,
      desk = { ...was.is.desk, boxes: { ...boxes, chart1: { ...boxes['chart1'], chosen: { step: '1d' } } } };
    there.rows.set('ann trade.desk.layouts', {
      version: row.version + 1,
      value: { ...row.value, [part]: { at: clock * 2, is: { desk } } } as Row['value'],
    });

    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(60_000);
    await settled();
    expect(localStorage.getItem('intafaced.next.ann.desk:boxes')).toContain('"1d"');
    expect(step()).toBe('1h');
    clock += 5_000;
    window.dispatchEvent(new Event('focus'));
    await settled();
    expect(step()).toBe('1d');
    stop();
  });
});

// Catches: a desk that somebody arranged before they had an account and that is gone the moment they make one, or that the next person gets as well.
it('brings along what a visitor arranged when they make an account, once, and never above what somebody has', async () => {
  const there = account(),
    shop = computer(there, null);
  await shop.set('desk:keys', { Buy: 'Y' });
  await shop.set('command', { uses: {}, recent: ['typed by a visitor'], words: [{ word: 'mine', row: 'x', title: '' }] });
  await shop.be('ann');
  await shop.look();
  expect(await shop.get('desk:keys', {})).toEqual({ Buy: 'Y' });
  expect(await shop.get('command', null)).toBeNull();
  const home = computer(there);
  await home.look();
  expect(await home.get('desk:keys', {})).toEqual({ Buy: 'Y' });

  await shop.be('bob');
  await shop.look();
  expect(await shop.get('desk:keys', {})).toEqual({});

  // Somebody else tries other keys there, and then Ann, who has her own, comes back to a computer of hers and to a new one.
  for (const one of [shop, computer(there, null)]) {
    await one.be(null);
    await one.set('desk:keys', { Buy: 'Z' });
    await one.be('ann');
    await one.look();
    expect(await one.get('desk:keys', {})).toEqual({ Buy: 'Y' });
  }
});

// Catches: a 100 that somebody typed in dollars and that turns into 100 coins because another computer counts in coins, and the leverage of a trade
// they thought of elsewhere that comes with the first order here.
it('never changes a ticket on a page that somebody works on, and leaves the leverage picked for a trade where it was picked', async () => {
  const there = account(),
    [desktop, laptop] = [computer(there), computer(there)];
  await desktop.set('desk:order-unit', 'quote');
  await desktop.set('order-margins', { 'ETH-PERP': { leverage: '7' } });
  await desktop.look();
  await laptop.look();
  expect(await laptop.get('desk:order-unit', 'none')).toBe('quote');
  expect(await laptop.get('order-margins', {})).toEqual({});
  expect(JSON.stringify([...there.rows])).not.toContain('ETH-PERP');
  await laptop.open(async (kept, settled) => {
    const unit = kept('desk:order-unit', 'none');
    expect(unit.read()).toMatchObject({ value: 'quote' });
    window.dispatchEvent(new Event('pointerdown'));
    const row = there.rows.get('ann trade.desk.settings')!;
    there.rows.set('ann trade.desk.settings', {
      version: row.version + 1,
      value: { ...row.value, 'desk:order-unit#': { at: clock * 2, is: 'base' } },
    });
    clock += 60_000;
    window.dispatchEvent(new Event('focus'));
    await settled();
    expect(localStorage.getItem('intafaced.next.ann.desk:order-unit')).toBe('"base"');
    expect(unit.read()).toMatchObject({ value: 'quote' });
  });
  laptop.reload();
  expect(await laptop.get('desk:order-unit', 'none')).toBe('base');
});
