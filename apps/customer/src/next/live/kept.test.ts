// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Mine, shelfOf } from '../base/command/mine';
import type { Known, Live, Plug } from '../plug';
import { accountScope, keeper, noticeScope } from './kept';
import type { Store } from './store';

const here = <T>(first: T): Store<T> & { set(next: T): void } => {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch(onChange) {
      all.add(onChange);
      return () => void all.delete(onChange);
    },
    set(next) {
      now = next;
      for (const run of all) run();
    },
  };
};

const readValue = <T>(live: Live<T>): T | null => {
  const now: Known<T> = live.read();
  return 'value' in now ? now.value : null;
};

function setup(initial?: {
  user?: string | null;
  wallet?: string | null;
  venue?: { id: string; practice?: boolean } | null;
  standing?: string | null;
  copyAccount?: string | null;
}) {
  const userId = here<string | null>(initial?.user === undefined ? 'ann' : initial.user);
  const wallet = here<string | null>(initial?.wallet === undefined ? '0xAbCd' : initial.wallet);
  const venue = here<{ id: string; practice?: boolean } | null>(initial?.venue === undefined ? { id: 'v', practice: true } : initial.venue);
  const standing = here<string | null>(initial?.standing === undefined ? '1' : initial.standing);
  const copyAccount = here<string | null>(initial?.copyAccount === undefined ? null : initial.copyAccount);
  const scope = accountScope({
    userId,
    owner: (get) => get(wallet),
    venue: (get) => get(venue),
    standing: (get) => get(standing),
    copyAccount: (get) => get(copyAccount),
  });
  const make = () => keeper(scope, { visitor: false })<string | null>('last-risk', null);
  return { userId, wallet, venue, standing, copyAccount, scope, make, lastRisk: make() };
}

afterEach(() => localStorage.clear());

describe('account-scoped last-risk storage', () => {
  // Catches: a copied whale account's large dollar risk leaking into the user's smaller original account or another copy, including across reloads; bare userId keying misses copy standing.
  it('isolates last-risk across copy standing switches and reloads', () => {
    const { standing, make, lastRisk } = setup({ standing: '2' });

    lastRisk.set('10000');
    expect(readValue(lastRisk)).toBe('10000');

    // Clearing the copy back to the user's own account must not see the whale's risk.
    standing.set('1');
    expect(readValue(lastRisk)).toBeNull();

    lastRisk.set('50');
    expect(readValue(lastRisk)).toBe('50');

    // A second copy starts clean rather than inheriting either prior account's risk.
    standing.set('3');
    expect(readValue(lastRisk)).toBeNull();

    // Fresh keeper instances (page reload) read each account's own stored risk only.
    standing.set('1');
    expect(readValue(make())).toBe('50');
    standing.set('2');
    expect(readValue(make())).toBe('10000');
  });

  // Catches: last-risk leaking across wallet switches, user switches, sign-out, or unresolved copy standing falling back to a shared visitor key.
  it('isolates across wallet/user/venue changes and never leaks into visitor when scope is null', () => {
    const { userId, wallet, venue, standing, copyAccount, scope, lastRisk } = setup({ standing: '1' });
    const changed = vi.fn();
    const stop = lastRisk.watch(changed);

    lastRisk.set('500');
    expect(readValue(lastRisk)).toBe('500');

    wallet.set('0x9999');
    expect(readValue(lastRisk)).toBeNull();

    wallet.set('0xabcd');
    expect(readValue(lastRisk)).toBe('500');

    userId.set('ben');
    expect(readValue(lastRisk)).toBeNull();

    userId.set(null);
    expect(scope.read()).toBeNull();
    expect(readValue(lastRisk)).toBeNull();
    lastRisk.set('999');
    expect(localStorage.getItem('intafaced.next.visitor.last-risk')).toBeNull();
    expect(readValue(lastRisk)).toBeNull();

    // Before the standing account is known on a copy-capable venue, nothing is read or stored.
    userId.set('ann');
    standing.set(null);
    copyAccount.set(null);
    expect(scope.read()).toBeNull();
    expect(readValue(lastRisk)).toBeNull();

    // Once the copy service reports standing '2', it resolves to '2' (not '1').
    copyAccount.set('2');
    expect(scope.read()).toBe('ann:0xabcd:v:2');
    expect(readValue(lastRisk)).toBeNull();

    // Single-account venues scope by user, wallet, and venue without requiring copy standing.
    venue.set({ id: 'live-venue' });
    expect(scope.read()).toBe('ann:0xabcd:live-venue:own');
    lastRisk.set('75');
    expect(readValue(lastRisk)).toBe('75');

    expect(changed).toHaveBeenCalled();
    stop();
  });
});

describe('what the page remembers of a person', () => {
  const NAME = 'intafaced.next.ann.pay-links';
  // Catches: the keys of links and signed payments that a sign-out took out of the browser, back from the page's memory once they sign in in the same tab.
  it('goes with their sign-out, also for whoever comes back, and a list that stays open hears of it', () => {
    const who = here<string | null>('ann'),
      links = keeper(who)<Record<string, string>>('pay-links', {}),
      changed = vi.fn(),
      stop = links.watch(changed);
    links.set({ one: 'TEST secret' });
    who.set(null);
    localStorage.removeItem(NAME);
    who.set('ann');
    expect(readValue(links)).toEqual({});
    changed.mockClear();
    links.set({ two: 'TEST' });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(NAME)!)).toEqual({ two: 'TEST' });
    // The same without a sign-out in between, when somebody else signs in.
    who.set('ben');
    localStorage.removeItem(NAME);
    who.set('ann');
    expect(readValue(links)).toEqual({});
    stop();
  });
  // Catches: a choice lost by the sign-out that nobody meant to clear, or by an account that isn't known for a moment while its person stays signed in.
  it('leaves what the browser still has, and what a person who stays set, also where the browser keeps nothing', () => {
    const { userId, standing, lastRisk } = setup();
    lastRisk.set('500');
    userId.set(null);
    userId.set('ann');
    expect(readValue(lastRisk)).toBe('500');
    vi.stubGlobal('localStorage', {
      getItem: () => '"500"',
      setItem: () => {
        throw new Error('TEST full');
      },
    });
    lastRisk.set('750');
    standing.set(null);
    expect(readValue(lastRisk)).toBeNull();
    standing.set('1');
    expect(readValue(lastRisk)).toBe('750');
    userId.set(null);
    userId.set('ann');
    expect(readValue(lastRisk)).toBe('500');
    vi.unstubAllGlobals();
  });
});

// Catches: notice preferences restored for a different trading account or while the standing is still being read.
it('gives each confirmed account a stable opaque notice scope', () => {
  const { scope, userId, wallet, venue, standing } = setup();
  const notices = noticeScope(scope);
  const key = () => readValue(notices);
  const original = key();
  expect(original).toMatch(/^[a-f0-9]{64}$/);
  expect(readValue(noticeScope(scope))).toBe(original);
  userId.set(null);
  expect(key()).toBeNull();
  userId.set('ben');
  const other = key();
  userId.set('ann');
  wallet.set('another');
  const switched = key();
  wallet.set('0xabcd');
  standing.set(null);
  expect(key()).toBeNull();
  standing.set('2');
  const copy = key();
  standing.set('1');
  expect(key()).toBe(original);
  venue.set({ id: 'other', practice: true });
  expect(new Set([original, other, switched, copy, key(), null]).size).toBe(6);
});

describe('two tabs of one browser', () => {
  const tab = () => keeper(here<string | null>('ann'))<readonly string[]>('list', []);

  // Catches: a tab that goes on with what it read at its start, and writes over what the other one has kept since.
  it('has what the other one wrote once it looks, and tells whoever watches', () => {
    const [one, two] = [tab(), tab()];
    expect([readValue(one), readValue(two)]).toEqual([[], []]);
    const told = vi.fn();
    two.watch(told);
    one.set(['a']);
    two.look();
    expect(readValue(two)).toEqual(['a']);
    expect(told).toHaveBeenCalledTimes(1);
    two.look();
    expect(told).toHaveBeenCalledTimes(1);
    two.set([...(readValue(two) ?? []), 'b']);
    one.look();
    expect(readValue(one)).toEqual(['a', 'b']);
  });

  // Catches: what this page knows, lost by a look at a browser that had no room to keep it.
  it('keeps what the browser had no room for', () => {
    const one = tab();
    one.set(['a']);
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    one.set(['a', 'b']);
    full.mockRestore();
    one.look();
    expect(readValue(one)).toEqual(['a', 'b']);
  });
});

// Catches: a line about paying somebody that an older version wrote down, offered again with the name until Search next saves something (#20745).
it('never hands Search a payment line that was kept before, from this page or another tab', () => {
  const key = 'intafaced.next.ann.command',
    old = (name: string) =>
      JSON.stringify({
        uses: { 'page:money': { points: 1, at: 1, texts: [`pay @${name} 50`, 'money'] } },
        words: [
          { word: 'key', line: `0x${'ab'.repeat(32)}`, first: {} },
          { word: 'scalp', line: 'long {market}', first: {} },
        ],
        recent: [`split the dinner bill with ${name}`, 'long btc 500'],
        last: { row: 'line', act: 'review', text: `request @${name} 20` },
      }),
    clean = {
      uses: { 'page:money': { points: 1, at: 1, texts: ['money'] } },
      words: [{ word: 'scalp', line: 'long {market}', first: {} }],
      recent: ['long btc 500'],
    };
  localStorage.setItem(key, old('zed'));
  const who = here<string | null>('ann'),
    kept = keeper(who)<unknown>('command', null),
    plug: Partial<Plug> = { kept: () => kept as never },
    shelf = shelfOf(plug as Plug),
    mine = new Mine(shelf, () => 1);
  expect(mine.kept).toEqual(clean);
  expect(shelf.read()).toBe(shelf.read());

  const heard = vi.fn();
  mine.watch(heard);
  localStorage.setItem(key, old('yan'));
  kept.look();
  expect(heard).toHaveBeenCalledOnce();
  expect(mine.kept).toEqual(clean);
  expect(shelf.read()).toBe(shelf.read());

  mine.recent('ethereum');
  expect(mine.kept.recent).toEqual(['ethereum', 'long btc 500']);
  expect(localStorage.getItem(key)).not.toMatch(/zed|yan|abab/);

  localStorage.setItem('intafaced.next.ben.command', '{"recent":[null]}');
  who.set('ben');
  expect(mine.kept).toEqual({ uses: {}, words: [], recent: [] });
});
