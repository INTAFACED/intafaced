// @vitest-environment happy-dom
/** What stands beside the list of what somebody owns while a place couldn't be read (#18748). TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Account, Holding, Known, Live, Plug } from '../../plug.ts';
import type { Gap, Money } from '../../plug/money.ts';
import { HouseIs, type House } from './kit.tsx';
import { useHad, useListedThen } from './state.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 26, 15, 0) }));
afterEach(() => void vi.useRealTimers());

const partial = <T,>(some: Partial<T>): T => some as T;
const still = <T,>(now: Known<T>): Live<T> => ({ read: () => now, watch: () => () => undefined });
const THEN = new Date(2026, 11, 26, 14, 30).getTime();
const trading: Gap = {
  id: 'trading',
  where: 'trading',
  words: 'Your trading account couldn’t be read',
  asset: null,
  amount: null,
  since: THEN,
};
function beside(
  list: 'known' | 'old',
  sum: 'known' | 'old',
  gaps: readonly Gap[],
  says = useListedThen,
  of: Partial<Account> = {},
  then = THEN,
  missing: Known<readonly Gap[]> = { is: 'known', value: gaps, at: 0 },
): string {
  const at = (is: 'known' | 'old') => (is === 'old' ? then : Date.now()),
    account = still<Account>({ is: sum, value: partial<Account>(of), at: at(sum) }),
    holdings = still<readonly Holding[]>({ is: list, value: [], at: at(list) }),
    money = partial<Money>({ gaps: still(missing) }),
    plug = partial<Plug>({ account, holdings, seen: partial<NonNullable<Plug['seen']>>({ account, holdings }), money });
  const Beside = () => <>{says() ?? 'now'}</>;
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Beside />
      </HouseIs.Provider>,
    ),
  );
  const said = box.textContent;
  act(() => root.unmount());
  return said;
}

// Catches: a coin in trading and its dollars listed as the amounts of now, under a total that says the trading account couldn't be read.
it('says from when the amounts are as long as a place is silent, and nothing once all of them are of now', () => {
  expect(beside('old', 'old', [trading])).toMatch(/^as it was at (14:30|2:30)/);
  expect(beside('old', 'known', [trading])).toMatch(/^as it was at (14:30|2:30)/);
  expect(beside('known', 'old', [trading])).toMatch(/^some of it as it was at (14:30|2:30)/);
  expect(beside('known', 'known', [trading])).toBe('now');
  expect(beside('old', 'old', [])).toBe('now');
});

// Catches: "What you had at 14:30" over a sum that lacked the wallet at 14:30 as well (#23435).
it('calls an older total what they had only where nothing was missing in it', () => {
  expect(beside('old', 'old', [trading], useHad)).toMatch(/^What you had at (14:30|2:30)/);
  expect(beside('old', 'old', [trading], useHad, { part: true })).toMatch(/^What could be read at (14:30|2:30)/);
  expect(beside('known', 'known', [trading], useHad)).toBe('now');
});

// Catches: "Everything you have" over the sum of half a minute ago, after a reload, while our whole service is silent: nobody had said yet what was missing.
it('says from when a sum is that nobody can check, however short ago, and nothing of one that is only being read', () => {
  const lately = Date.now() - 20_000,
    of = (missing: Known<readonly Gap[]>) => beside('old', 'old', [], useHad, {}, lately, missing);
  expect(of({ is: 'unknown', why: 'The service could not be reached.' })).toMatch(/^What you had at (14:59|2:59)/);
  expect(of({ is: 'loading' })).toBe('now');
  expect(of({ is: 'known', value: [], at: 0 })).toBe('now');
});
