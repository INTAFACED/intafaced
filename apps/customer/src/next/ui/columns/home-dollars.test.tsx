// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Holding, Known, Plug } from '../../plug.ts';
import type { SpendNow, SpendPart } from '../../plug/spend.ts';
import { HouseIs, type House } from './kit.tsx';
import { useHomeDollars } from './home-dollars.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('only free Spending can be spent, even when the owned total never changes', () => {
  const fresh = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
  const rows = [{ asset: 'USDC', where: 'spending', value: '951', cents: '951' }] as Holding[];
  const held = cell(fresh(rows));
  const pay = (amount: string | null): SpendNow => ({
    now: '1021',
    atShop: '25',
    bills: null,
    stillComing: '0',
    parts: [
      { pocket: 'wallet', amount: '870' },
      { pocket: 'spending', amount },
    ],
  });
  const now = cell(fresh(pay('151')));
  const partial = <T,>(some: Partial<T>): T => some as T;
  const plug = partial<Plug>({ holdings: held, spend: partial<SpendPart>({ now }) });
  let shown: ReturnType<typeof useHomeDollars> = [];
  function Probe() {
    shown = useHomeDollars(plug, rows, true);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <HouseIs.Provider value={{ plug } as House}>
        <Probe />
      </HouseIs.Provider>,
    ),
  );
  try {
    const amounts = () => shown.map((row) => ('value' in row ? row.value : null));
    expect(shown.map((row) => ('name' in row ? row.name : null))).toEqual(['Dollars to spend', 'Set aside']);
    expect(amounts()).toEqual(['151', '800']);
    act(() => now.set(fresh(pay('0'))));
    expect(amounts()).toEqual(['0', '951']);
    act(() => now.set(fresh(pay('950.99'))));
    expect(amounts()).toEqual(['950.99', '0.01']);
    act(() => now.set(fresh(pay('951'))));
    expect(amounts()).toEqual(['951']);
    // Catches: the cent that the total was rounded up by, told as set aside (#23265). A real reserve stands beside the same fraction, the smallest too.
    const fraction = [{ ...rows[0]!, value: '105.509999', cents: '105.51' }];
    act(() => {
      held.set(fresh(fraction));
      now.set(fresh(pay('105.5')));
    });
    expect(shown).toEqual([{ where: 'spending' }]);
    for (const [free, aside] of [
      ['105.49', '0.02'],
      ['95.5', '10.01'],
      ['0', '105.51'],
    ] as const) {
      act(() => now.set(fresh(pay(free))));
      expect(amounts()).toEqual([free, aside]);
    }
    act(() => held.set(fresh(rows)));
    for (const missing of [fresh(pay(null)), fresh(pay('952')), { is: 'old', value: pay('951'), at: 1 } as const]) {
      act(() => now.set(missing));
      expect(shown).toEqual([{ where: 'spending' }]);
    }
    act(() => {
      now.set(fresh(pay('951')));
      held.set({ is: 'old', value: rows, at: 1 });
    });
    expect(shown).toEqual([{ where: 'spending' }]);
  } finally {
    act(() => root.unmount());
  }
});

// Catches: a loan taken off "Dollars in trading" on Home without a word, while Money shows both (#21737).
it('gives a loan a line of its own, and takes it away once it is paid back', () => {
  const dollars = (borrowed?: string): Holding[] =>
    [
      { asset: 'USDC', where: 'trading', value: '200', cents: '200', ...(borrowed && { borrowed: { amount: borrowed, cents: borrowed } }) },
    ] as Holding[];
  const held = cell<readonly Holding[]>({ is: 'known', value: dollars('100.25'), at: 1 });
  const plug = { holdings: held } as Partial<Plug> as Plug;
  let shown: ReturnType<typeof useHomeDollars> = [];
  function Probe() {
    shown = useHomeDollars(plug, dollars(), true);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <HouseIs.Provider value={{ plug } as House}>
        <Probe />
      </HouseIs.Provider>,
    ),
  );
  try {
    expect(shown).toEqual([{ where: 'trading' }, { where: 'trading', name: 'Borrowed', value: '-100.25' }]);
    act(() => held.set({ is: 'known', value: dollars(), at: 2 }));
    expect(shown).toEqual([{ where: 'trading' }]);
  } finally {
    act(() => root.unmount());
  }
});
