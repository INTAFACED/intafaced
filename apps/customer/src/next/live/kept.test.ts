// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Known, Live } from '../plug';
import { accountScope, keeper } from './kept';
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

describe('one setting shown in two places', () => {
  const who = { read: () => 'ann', watch: () => () => {} };

  // Catches: a switch in a window that the open ticket never hears of, so that it goes on with what was set before (seen in a browser, 27 December).
  it('is heard in the other place at once', () => {
    const kept = keeper(who);
    const [shown, changed] = [kept('one', 'off'), kept('one', 'off')];
    const heard = vi.fn();
    shown.watch(heard);
    changed.set('on');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(readValue(shown)).toBe('on');
    expect(readValue(kept('other', 'off'))).toBe('off');
  });

  // Catches: the page going on with a setting that another tab has changed since, when it is asked again or shown anew.
  it('follows another tab when it is read again or shown anew', async () => {
    const kept = keeper(who);
    const one = kept('one', 'off');
    one.set('on');
    localStorage.setItem('intafaced.next.ann.one', '"off"');
    expect(readValue(one)).toBe('on');
    one.again();
    expect(readValue(one)).toBe('off');
    localStorage.setItem('intafaced.next.ann.one', '"on"');
    kept('one', 'off');
    await Promise.resolve();
    expect(readValue(one)).toBe('on');
  });

  // Catches: something switched off that comes back on, because the browser couldn't write the change down.
  it('keeps what this page was told when the browser can’t write it down', () => {
    const one = keeper(who)('one', 'off');
    one.set('on');
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    one.set('off');
    one.again();
    full.mockRestore();
    expect(readValue(one)).toBe('off');
  });
});
