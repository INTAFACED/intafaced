// @vitest-environment happy-dom
/** Catches: the order form calling the published hours of a share from outside the US unknown, or its market open once they are over (#22479). TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { cell } from '../../../live/cell.ts';
import type { Market, Plug } from '../../../plug.ts';
import { Engine, Shell } from '../core.tsx';
import { Exposure } from './Exposure.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = Date.parse('2027-01-05T12:00:00Z');
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T) => cell<T>({ is: 'known', value, at: NOW });
afterEach(() => vi.useRealTimers());

it.each<[string, Market['home'], string]>([
  ['off hours with a reopening', { open: false, opens: NOW + 61 * 60_000 }, 'Home exchangeOff hours · opens '],
  ['off hours, reopening not published', { open: false, opens: null }, 'Home exchangeOff hours'],
  ['a reopening that is over', { open: false, opens: NOW - 1 }, 'Home exchangeHours unknown'],
  ['no published hours', undefined, 'Home exchangeHours unknown'],
  ['open', { open: true, opens: null }, ''],
])('a Korean share: %s', async (_name, home, said) => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  const market = partial<Market>({ id: 'xyz:SKHX-PERP', base: 'SKHX', group: 'stock', ...(home ? { home } : {}) });
  const plug = partial<Plug>({ markets: known([market]), orders: known([]), positions: known([]) });
  const box = document.createElement('div');
  const root = createRoot(box);
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: market.id } as never}>
          <Exposure draft={null} preview={null} id={market.id} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const text = box.textContent ?? '';
  await act(async () => root.unmount());
  if (said.endsWith('opens ')) expect(text).toMatch(/^Home exchangeOff hours · opens \S*\d\d:\d\d$/);
  else expect(text).toBe(said);
});
