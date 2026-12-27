// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Account, Change, Known, Live, Plug } from '../../../plug';
import type { Place } from '../../../plug/money';
import { HouseIs, type House } from '../../columns/kit';
import { useMadeInADay } from '../../glass/reach';
import { Engine, Shell } from '../core';
import { Wallet } from './Markets';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** The part of it that is read here, each field checked. */
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(now: Known<T>): Live<T> => ({ read: () => now, watch: () => () => {} });
const known = <T,>(value: T): Live<T> => live({ is: 'known', value, at: 0 });
/** A copied account on the beta, 25 December 2026. */
const day: Change = {
  from: '88755.39',
  to: '88844.97',
  deposits: '0',
  withdrawals: '0',
  trading: '84.22',
  coins: '0',
  funding: '5.36',
  fees: '0',
};

function Money({ sum }: { sum: string }) {
  return <p id="money">{useMadeInADay('place', sum) ?? 'waits'}</p>;
}
let root: Root;
/** The desk and Money beside each other, on the same balance. */
const draw = async (sum: string, change: Known<Change>, more: Partial<Account> = {}) => {
  const answer = live(change);
  const plug = partial<Plug>({
    mode: 'test',
    who: known({ as: 'person', name: 'TEST', blocked: null }),
    account: known(partial<Account>({ equity: sum, free: sum, marginUsed: '0', openProfit: '0', withdrawable: sum, ...more })),
    worth: () => known([]),
    change: () => answer,
    money: partial<NonNullable<Plug['money']>>({ places: known([partial<Place>({ where: 'trading', value: sum })]) }),
  });
  const shell = { popup: () => {} } as never;
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell}>
          <Wallet />
        </Shell.Provider>
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Money sum={sum} />
        </HouseIs.Provider>
      </Engine.Provider>,
    ),
  );
  return [document.querySelector('.wallet small')!.textContent, document.querySelector('#money')!.textContent];
};
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

// Catches: +$89.57 in Money and +$279.52 on the desk for the same 24 hours, both beside $88,844.97 (the beta, 25 Dec 2026).
test('the desk and Money say one gain for one balance', async () => {
  expect(await draw('88844.97', { is: 'known', value: day, at: 0 })).toEqual(['+$89.58 · 24h', '89.58']);
});

// Catches: the last gain that could be counted standing beside a balance that went on without it.
test('a gain that ends at an earlier balance waits, and one that still ends at this one stays', async () => {
  const old = { is: 'old', value: day, at: 0 } as const;
  expect(await draw('88943.89', old)).toEqual(['… · 24h', 'waits']);
  expect(await draw('88844.97', old)).toEqual(['+$89.58 · 24h', '89.58']);
});

// Catches: the parts of the trading account a cent beside the sum above them (the beta, 25 Dec 2026): each was rounded for itself.
test.each([
  ['5034.124', '0', '9858.118', '$9,858.12', ['$5,034.12', '$4,824.00']],
  ['5034.126', '100.006', '9858.137', '$9,858.14', ['$5,034.13', '$100.00', '$4,724.01']],
  ['5034.124', '4823.994', '9858.118', '$9,858.12', ['$5,034.12', '$4,824.00']],
  ['0.005', '0.005', '0.011', '$0.01', ['$0.01', '$0.00', '$0.00']],
  ['-1.005', '0', '10', '$10.00', ['−$1.01', '$11.01']],
])('what lies in trading adds up to the cent: %s for futures, %s beside it, %s in all', async (equity, dollars, all, sum, parts) => {
  await draw(equity, { is: 'known', value: day, at: 0 }, { inTrading: all, forCoins: { all: dollars, free: dollars } });
  const says = [...document.querySelectorAll('.wallet data')].map((one) => one.textContent!);
  expect(says.slice(0, parts.length + 1)).toEqual([sum, ...parts]);
  const cents = (text: string) => Number(text.replace('−', '-').replace(/[$,.]/g, ''));
  expect(parts.reduce((total, one) => total + cents(one), 0)).toBe(cents(sum));
  // the exact figure stays under each
  expect(document.querySelectorAll('.wallet data')[1]!.getAttribute('value')).toBe(equity);
});
