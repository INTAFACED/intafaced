// @vitest-environment happy-dom
/** What stands on the page from the last visit. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { forgetDeviceSessionKeys } from '../../shared/device-session-key';
import type { Known, Live } from '../plug';
import type { Copied, CopyNow, Found } from '../plug/copy';
import { cell } from './cell';
import { copyHistory } from './copy/line';
import { createRemembered } from './remembered';
import type { Store } from './store';

const here = <T>(first: T): Store<T> & { set(next: T): void } => {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f) => {
      all.add(f);
      return () => void all.delete(f);
    },
    set(next) {
      now = next;
      for (const f of all) f();
    },
  };
};
const NOW = Date.now();
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: NOW });
/** One visit: who is signed in, with which wallet, at which exchange, which account stands behind it, and what the services have said so far. */
function visit(user: string | null, wallet: string | null = '0xann', venue: string | null = 'one', account: string | null = null) {
  const [userId, walletNow, venueNow, accountNow, sum] = [here(user), here(wallet), here(venue), here(account), cell<string>()];
  const { remembered, start } = createRemembered({
    userId,
    wallet: (get) => get(walletNow),
    venue: (get) => get(venueNow),
    account: (get) => get(accountNow),
  });
  const shown: Live<string> = remembered('sum', sum, { stays: true });
  const plain: Live<string> = remembered('plain', sum);
  return { userId, walletNow, venueNow, accountNow, sum, shown, plain, leave: start() };
}
beforeEach(() => {
  const first = visit('ann');
  first.sum.set(known('100'));
  first.leave();
});
afterEach(() => localStorage.clear());

it('stands at once as an old figure with its time, and goes as soon as the new one is there', () => {
  const back = visit('ann', null, null);
  expect(back.shown.read()).toEqual({ is: 'old', value: '100', at: NOW });
  back.sum.set(known('90'));
  expect(back.shown.read()).toMatchObject({ is: 'known', value: '90' });
  back.leave();
});

it('stays where the newest answer can’t be read only if it was asked to', () => {
  const back = visit('ann');
  back.sum.set({ is: 'unknown', why: 'It could not be read.' });
  expect(back.shown.read()).toMatchObject({ is: 'old', value: '100' });
  expect(back.plain.read()).toEqual({ is: 'unknown', why: 'It could not be read.' });
  back.leave();
});

// Catches: a page that was left just as its first figures grew old, and that says "reading" the next time instead of what stood there. And an old figure that
// takes the place of a newer one.
it('keeps a figure that grew old before the page was left, with its own time, and never in place of a newer one', () => {
  localStorage.clear();
  const first = visit('ann');
  first.sum.set({ is: 'old', value: '80', at: NOW - 40_000 });
  first.leave();
  const back = visit('ann');
  expect(back.shown.read()).toEqual({ is: 'old', value: '80', at: NOW - 40_000 });
  back.sum.set(known('90'));
  back.leave();
  const again = visit('ann');
  again.sum.set({ is: 'old', value: '80', at: NOW - 40_000 });
  again.leave();
  expect(visit('ann').shown.read()).toEqual({ is: 'old', value: '90', at: NOW });
});

// Catches: the money of the last person who used this browser on the page of the next one, for as long as theirs is being read.
it('shows nothing to a visitor, to somebody else, for another wallet, for none, or for another exchange', () => {
  for (const one of [visit(null), visit('ben'), visit('ann', '0xother'), visit('ann', ''), visit('ann', '0xann', 'two')]) {
    expect(one.shown.read()).toEqual({ is: 'loading' });
    one.leave();
  }
});

it('leaves nothing behind for the next person who signs in here, nor after signing out', () => {
  visit('ben').leave();
  expect(visit('ann').shown.read()).toEqual({ is: 'loading' });

  const again = visit('ann');
  again.sum.set(known('100'));
  forgetDeviceSessionKeys();
  again.userId.set(null);
  again.leave();
  expect(Object.keys(localStorage).filter((name) => name.includes('last-seen'))).toEqual([]);
});

// Catches: the total of the account from before on the page of its copy, or the copy's after it was cleared, for as long as the newest is being read.
it('shows nothing of another account behind the same wallet, and keeps no part of it beside the new one', () => {
  const own = visit('ann', '0xann', 'one', '1');
  own.sum.set(known('100'));
  own.leave();
  const back = visit('ann', null, null);
  // nothing has said yet which one stands there, so the last figure stands as an old one
  expect(back.shown.read()).toMatchObject({ is: 'old', value: '100' });
  back.accountNow.set('2');
  expect(back.shown.read()).toEqual({ is: 'loading' });
  back.leave();

  const copy = visit('ann', '0xann', 'one', '2');
  copy.sum.set(known('460000'));
  copy.leave();
  expect(localStorage.getItem('intafaced.next.ann.last-seen')).not.toContain('"100"');
  expect(visit('ann', '0xann', 'one', '1').shown.read()).toEqual({ is: 'loading' });
  expect(visit('ann', '0xann', 'one', '2').shown.read()).toMatchObject({ is: 'old', value: '460000' });
});

// Catches: $11,000 falling to $17 and coming back while trading had answered and the wallet hadn't.
it('keeps the last whole sum while the newest answer still lacks a part', () => {
  const now = cell<{ free: string; all?: string }>();
  const make = () =>
    createRemembered({ userId: here<string | null>('ann'), wallet: () => '0xann', venue: () => 'one', account: () => null }).remembered(
      'whole',
      now,
      {
        fill: (_get, one, last) => (one.all === undefined && last.all !== undefined ? { ...one, all: last.all } : null),
      },
    );
  localStorage.setItem(
    'intafaced.next.ann.last-seen',
    JSON.stringify({ wallet: '0xann', venue: 'one', all: { whole: { value: { free: '5', all: '11000' }, at: NOW - 1 } } }),
  );
  const shown = make();
  now.set(known({ free: '17' }));
  expect(shown.read()).toEqual({ is: 'old', value: { free: '17', all: '11000' }, at: NOW - 1 });
  // and when trading's own answer is one of a moment ago
  now.set({ is: 'old', value: { free: '17' }, at: NOW - 2 });
  expect(shown.read()).toEqual({ is: 'old', value: { free: '17', all: '11000' }, at: NOW - 1 });
  now.set(known({ free: '17', all: '11017' }));
  expect(shown.read()).toMatchObject({ is: 'known', value: { all: '11017' } });
});

// Catches: after a reload the first day and peak vanish with the public read, or stand on the next copy.
it('a signed-in return visit keeps only that copy’s chart, and only until it is cleared or forgotten', () => {
  const history = {
    words: 'Deposits affect the line.',
    points: [
      { t: 1, v: 100 },
      { t: 2, v: 50 },
    ],
  };
  const open = (stamp: number, source: Found | null = null, address: string | null = 'public address') => {
    const made = { at: 2, copied: stamp, address } as Copied;
    const state: CopyNow = { at: 'copied', found: source, made, asks: null, refused: null };
    const now = cell(known<CopyNow>(state));
    const { remembered, start } = createRemembered({
      userId: here<string | null>('ann'),
      wallet: () => '0xann',
      venue: () => 'one',
      account: () => null,
    });
    const view = copyHistory(now, remembered);
    return { now, view, leave: start() };
  };
  const source: Partial<Found> = { history, address: 'public address' };
  const first = open(10, source as Found);
  first.leave();
  const saved = localStorage.getItem('intafaced.next.ann.last-seen')!;
  expect(saved).not.toContain('public address');
  const back = open(10);
  expect(back.view.read()).toMatchObject({ is: 'old', value: history });
  back.now.set({ is: 'loading' });
  expect(back.view.read()).toEqual({ is: 'loading' });
  back.leave();
  const other = open(20);
  expect(other.view.read()).toMatchObject({ value: null });
  other.leave();
  const forgotten = open(10, null, null);
  expect(forgotten.view.read()).toMatchObject({ value: null });
  forgotten.leave();
  expect(localStorage.getItem('intafaced.next.ann.last-seen')).not.toContain(history.words);
});

// Catches: a tab that didn't hear of the sign-out in another one writes the page back when it is left.
it('a sign-out in another tab also holds where this tab never hears of it', () => {
  const name = 'intafaced.next.ann.last-seen';
  const userId = here<string | null>('ann');
  const sum = cell<string>();
  const { remembered, start } = createRemembered({ userId, wallet: () => '0xann', venue: () => 'one', account: () => null });
  remembered('sum', sum);
  sum.set(known('11000'));
  const leave = start();
  const away = () => window.dispatchEvent(new Event('pagehide'));
  const fromAnotherTab = (value: string | null) => {
    if (value === null) localStorage.removeItem(name);
    else localStorage.setItem(name, value);
    window.dispatchEvent(new StorageEvent('storage', { key: name, newValue: value }));
  };
  away();
  const kept = localStorage.getItem(name)!;
  expect(kept).toContain('11000');
  fromAnotherTab(null);
  away();
  expect(localStorage.getItem(name)).toBeNull();
  // signed in again, there and then here
  fromAnotherTab(kept);
  sum.set({ ...known('12000'), at: NOW + 1 } as Known<string>);
  away();
  expect(localStorage.getItem(name)).toContain('12000');
  fromAnotherTab(null);
  userId.set(null);
  userId.set('ann');
  away();
  expect(localStorage.getItem(name)).toContain('12000');
  leave();
});
