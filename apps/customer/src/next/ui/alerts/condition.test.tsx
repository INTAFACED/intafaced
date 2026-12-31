// @vitest-environment happy-dom
/** An order that waits, set in the form of the alerts. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Candle, Market, Plug, Quote } from '../../plug.ts';
import type { WaitAsk, WaitLook } from '../../plug/waits.ts';
import { Condition } from './Condition.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;

// Catches: the form that fell over as it closed and began anew, so that nobody read that their order waits. A browser of today answers a scroll with a promise.
it('says that the order waits, and goes', async () => {
  Element.prototype.scrollIntoView = () => Promise.resolve();
  const ask = partial<WaitAsk>({ line: 'buy $500 stop 2%', market: 'ETH-PERP', when: { is: 'touch', way: 'up', price: '3100' } }),
    make = vi.fn(() => Promise.resolve({ id: 'w1' })),
    lookAt = (_watch: unknown, line: string): WaitLook =>
      partial<WaitLook>({
        ask: line ? ask : null,
        words: 'ETH RSI 14 goes below 30 on the 1h close',
        act: 'long ETH, 500 USDC, stop 2% away',
        effect: '',
        warns: null,
        problem: null,
        next: line ? [] : ['buy $500 stop 2%'],
        until: null,
      }),
    none = { ...still<readonly Candle[]>({ is: 'known', value: [], at: 0 }), older: () => Promise.resolve(false) },
    quote = still({ is: 'known', value: partial<Quote>({ mark: '3000' }), at: 0 }),
    plug = partial<Plug>({
      candles: () => none,
      quote: () => quote,
      waits: { ...still({ is: 'known', value: [], at: 0 }), lookAt, make } as Partial<Plug['waits']> as NonNullable<Plug['waits']>,
    }),
    box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    said = vi.fn(() => act(() => root.render(<p>Your order waits</p>)));
  act(() =>
    root.render(
      <Condition plug={plug} market={partial<Market>({ id: 'ETH-PERP', base: 'ETH', kind: 'perp' })} done={() => {}} waits={said} />,
    ),
  );
  const press = (words: string): Promise<void> =>
    act(async () => [...box.querySelectorAll('button')].find((b) => b.textContent === words)!.click());
  await press('Get an order ready');
  await press('buy $500 stop 2%');
  await press('Let it wait');
  expect(make).toHaveBeenCalledExactlyOnceWith(ask);
  expect(said).toHaveBeenCalledWith(
    'When ETH RSI 14 goes below 30 on the 1h close: long ETH, 500 USDC, stop 2% away. You are asked first.',
  );
  expect(box.textContent).toBe('Your order waits');
});
