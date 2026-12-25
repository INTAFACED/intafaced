// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Event, Fill, Known, Live, Plug } from '../../../plug';
import { Engine, Shell } from '../core';
import { Activity } from './History';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Live<T> => {
  const state: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => state, watch: () => () => {} };
};

let root: Root;
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

// Catches: Desk Activity showing gross e.amount instead of net e.effect on closing perp fills, where fees turn a small gross gain into a net loss; types, lint, and existing tests miss it because both amount and effect are Dec | null.
test('Desk Activity shows net effect when present and falls back to amount otherwise', async () => {
  const events: readonly Event[] = [
    {
      id: 'close-flipped-by-fee',
      at: 4_000,
      what: 'trade',
      words: 'ETH-PERP sold',
      market: 'ETH-PERP',
      amount: '0.05',
      effect: '-0.04',
      state: 'done',
    },
    {
      id: 'close-net-gain',
      at: 3_000,
      what: 'trade',
      words: 'BTC-PERP sold',
      market: 'BTC-PERP',
      amount: '0.36',
      effect: '0.293',
      state: 'done',
    },
    {
      id: 'close-breakeven-minus-fee',
      at: 2_000,
      what: 'trade',
      words: 'SOL-PERP sold',
      market: 'SOL-PERP',
      amount: '0',
      effect: '-0.09',
      state: 'done',
    },
    {
      id: 'deposit-no-effect',
      at: 1_000,
      what: 'deposit',
      words: 'USDC deposited',
      market: null,
      amount: '100.125',
      state: 'done',
    },
    {
      id: 'entry-null-amount',
      at: 500,
      what: 'trade',
      words: 'BTC-PERP bought',
      market: 'BTC-PERP',
      amount: null,
      state: 'done',
    },
    {
      id: 'entry-fee',
      at: 400,
      what: 'trade',
      words: 'BTC-PERP bought',
      market: 'BTC-PERP',
      amount: null,
      effect: '-0.01005',
      state: 'done',
    },
    {
      id: 'small-entry-fee',
      at: 300,
      what: 'trade',
      words: 'BTC-PERP bought',
      market: 'BTC-PERP',
      amount: null,
      effect: '-0.0045',
      state: 'done',
    },
  ];
  const loading: Live<readonly Fill[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
  const plug = partial<Plug>({
    mode: 'test',
    fills: loading,
    events: known(events),
  });
  const shell = { go: () => {}, popup: () => {} } as never;

  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={shell}>
          <Activity />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );

  const activityTab = [...document.querySelectorAll<HTMLButtonElement>('.historyNav button')].find((b) => b.textContent === 'Activity')!;
  await act(async () => activityTab.click());

  const rows = [...document.querySelectorAll('tbody tr')].map((tr) => {
    const cell = tr.querySelectorAll('td')[1]!;
    return [tr.querySelectorAll('td')[0]!.textContent, cell.textContent, cell.className];
  });

  expect(rows).toEqual([
    ['ETH-PERP sold', '−$0.04', 'neg'],
    ['BTC-PERP sold', '+$0.29', 'pos'],
    ['SOL-PERP sold', '−$0.09', 'neg'],
    ['USDC deposited', '+$100.125', 'pos'],
    ['BTC-PERP bought', 'Unknown', ''],
    ['BTC-PERP bought', '−$0.01', 'neg'],
    ['BTC-PERP bought', '−$0.0045', ''],
  ]);
});
