// @vitest-environment happy-dom
/** "Live" stands over an account only once it was read. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { Account, Known, Live, Plug, Who } from '../plug.ts';
import { READY, ageNow, pricesSay, useAge, usePrices, useUnsure } from './prices.ts';
import { clockTime, dayDate } from './shared.ts';
import { useLive } from './use-live.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const still = <T,>(one: Known<T>): Live<T> => ({ read: () => one, watch: () => () => undefined });
type Is = 'known' | 'old' | 'loading' | 'unknown';
const of = <T,>(is: Is, value: T): Known<T> =>
  is === 'loading' ? { is } : is === 'unknown' ? { is, why: 'It can’t be read right now.' } : { is, value, at: 1 };

function said(as: 'person' | 'visitor', parts: Partial<Record<'account' | 'holdings' | 'positions' | 'orders', Is>>): string {
  const plug = partial<Plug>({
    who: still(of('known', partial<Who>({ as }))),
    account: still(of(parts.account ?? 'known', partial<Account>({}))),
    holdings: still(of(parts.holdings ?? 'known', [])),
    positions: still(of(parts.positions ?? 'known', [])),
    orders: still(of(parts.orders ?? 'known', [])),
  });
  const Head = () => {
    const p = usePrices(of('known', null), useUnsure(plug));
    return <>{p.live ? 'Live' : p.say}</>;
  };
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() => root.render(<Head />));
  const words = box.textContent;
  act(() => root.unmount());
  return words;
}

it('waits with "Live" until what somebody has was read', () => {
  expect(said('person', {})).toBe('Live');
  for (const part of ['account', 'holdings', 'positions', 'orders'] as const)
    expect(said('person', { [part]: 'loading' }), part).toBe('Checking your account…');
  for (const part of ['account', 'positions', 'orders'] as const)
    expect(said('person', { [part]: 'old' }), part).toBe('Checking your account…');
});
it('doesn’t wait for a visitor, who has nothing to read, or for a place that can’t be read', () => {
  expect(said('visitor', { account: 'loading', holdings: 'loading', positions: 'loading', orders: 'loading' })).toBe('Live');
  expect(said('person', { holdings: 'unknown' })).toBe('Live');
});
it('lets trading-only surfaces omit holdings without waiting on wallet/bank reads', () => {
  const plug = partial<Plug>({
    who: still(of('known', partial<Who>({ as: 'person' }))),
    account: still(of('known', partial<Account>({}))),
    holdings: still(of('loading', [])),
    positions: still(of('known', [])),
    orders: still(of('known', [])),
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  const DeskHead = () => {
    const p = usePrices(
      of('known', null),
      useUnsure({ who: plug.who, account: plug.account, positions: plug.positions, orders: plug.orders }),
    );
    return <>{p.live ? 'Live' : p.say}</>;
  };
  act(() => root.render(<DeskHead />));
  expect(box.textContent).toBe('Live');
  act(() => root.unmount());
});

// Catches: omitted-holdings READY stand-in returning a fresh Known object on every .read(), breaking Live's referential stability contract and useSyncExternalStore.
it('keeps the READY stand-in snapshot referentially stable across reads and useLive', () => {
  expect(Object.is(READY.read(), READY.read())).toBe(true);
  expect(READY.read()).toEqual({ is: 'known', value: [], at: 0 });
  const box = document.createElement('div'),
    root = createRoot(box);
  const Probe = () => <>{useLive(READY).is}</>;
  act(() => root.render(<Probe />));
  expect(box.textContent).toBe('known');
  act(() => root.unmount());
});

// Catches: "Live prices" at the foot of the desk while the last price stood still after a cut (the beta, 28 Dec 2026).
it('isn’t live while the trades stand still, and says it only where nothing worse is said', () => {
  const box = document.createElement('div'),
    root = createRoot(box);
  const Foot = ({ is, unsure = false }: { is: Is; unsure?: boolean }) => {
    const p = usePrices(of(is, null), unsure, true);
    return <>{`${p.live} ${p.say}`}</>;
  };
  act(() => root.render(<Foot is="known" />));
  expect(box.textContent).toBe('false Trades late');
  act(() => root.render(<Foot is="known" unsure />));
  expect(box.textContent).toContain('Checking your account…');
  act(() => root.unmount());
});

// Catches: a remembered price under a minute old hiding behind "Connecting…" during the first ten seconds, leaving useAge/ageNow null.
it('names the time of an old price from the first moment, at 30 seconds, 5 minutes and 23 hours, calmly while waking', () => {
  const now = new Date(2027, 0, 2, 12, 0).getTime();
  for (const [label, ageMs, withDay] of [
    ['30s', 30_000, false],
    ['5m', 5 * 60_000, false],
    ['23h', 23 * 3_600_000, true],
  ] as const) {
    const at = now - ageMs;
    const expected = withDay ? `${dayDate(at)}, ${clockTime(at)}` : clockTime(at);
    const old: Known<null> = { is: 'old', value: null, at };
    expect(pricesSay(old, true, true), label).toBe(`Prices of ${expected}`);
    expect(pricesSay(old, true, false), label).toBe(`Prices of ${expected}`);
    expect(pricesSay(old, false, true), label).toBe(`Offline, prices of ${expected}`);
    expect(ageNow(still(old)), label).toBe(`Prices of ${expected}`);
    const box = document.createElement('div'),
      root = createRoot(box);
    const Read = () => {
      const a = useAge(still(old));
      return <>{a ? `${a.say}|${a.at}|${a.quiet}` : 'null'}</>;
    };
    act(() => root.render(<Read />));
    expect(box.textContent, label).toBe(`Prices of ${expected}|${expected}|true`);
    act(() => root.unmount());
  }
  expect(pricesSay({ is: 'loading' }, true, true)).toBe('Connecting…');
  expect(pricesSay({ is: 'loading' }, true, false)).toBe('Reading prices…');
  expect(ageNow(still({ is: 'loading' }))).toBeNull();
});
