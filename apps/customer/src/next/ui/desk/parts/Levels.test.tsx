// @vitest-environment happy-dom
import { act, type ContextType } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known';
import type { Market, Order, Plug, Position, Quote } from '../../../plug';
import { Engine, Shell } from '../core';
import { AtLevels } from './Levels';
import type { Plan } from './plan';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const live = <T,>(value: T) => still({ is: 'known', value, at: 1 });
const partial = <T,>(some: Partial<T>): T => some as T;
const market = partial<Market>({ id: 'X-PERP', base: 'X', kind: 'perp', priceStep: () => '1', sizeStep: '1' });

/** What the box says, and how often it asked the account what a price would do. */
function box(many: number, whole?: string): { said: string; asked: number } {
  const orders = Array.from({ length: many }, (_, i) =>
      partial<Order>({ id: `o${i}`, market: 'X-PERP', side: 'sell', kind: 'limit', price: String(2000 - i), size: '1', filled: '0' }),
    ),
    whatIf = vi.fn<Plug['whatIf']>((prices) =>
      partial<ReturnType<Plug['whatIf']>>({
        positions: [partial({ market: 'X-PERP', whole, profit: prices['X-PERP']!, price: prices['X-PERP']!, ends: null })],
      }),
    ),
    plug = partial<Plug>({ orders: live<readonly Order[]>(orders), whatIf }),
    t = partial<Plan>({
      p: plug,
      kind: 'market',
      pos: partial<Position>({ market: 'X-PERP', side: 'long', entry: '900', size: '1', guards: [], stop: null, target: null }),
      quote: partial<Quote>({ mark: '1000' }),
    }),
    host = document.createElement('div'),
    root = createRoot(host);
  act(() =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={partial<NonNullable<ContextType<typeof Shell>>>({ at: () => {} })}>
          <AtLevels m={market} t={t} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  const said = host.textContent ?? '';
  act(() => root.unmount());
  return { said, asked: whatIf.mock.calls.length };
}

// Catches: with 990 orders against one trade the box asked the whole account 990 times at every new price, and each page stood still for 5 to 10 seconds.
it('asks for the orders nearest to the price, however many wait', () => {
  const few = box(3),
    many = box(990);
  expect(few.said.match(/Sell limit/g)).toHaveLength(3);
  expect(few.said).not.toContain('Nearest');
  // 2,000 down to 1,011 wait: the last ones are next.
  expect(many.said).toContain('1,011');
  expect(many.said).toContain('1,018');
  expect(many.said).not.toContain('1,019');
  expect(many.said).toContain('Nearest 8 of 990 order prices');
  expect(many.asked).toBeLessThanOrEqual(few.asked + 5);
});

// Catches: a trade older than the fills we can read silently showing the move as net proceeds (#20121).
it('says when costs and earlier closes are missing, even if a full result would be zero', () => {
  expect(box(0).said).toContain('Price move only · before costs');
  expect(box(0, '0').said).not.toContain('before costs');
});
