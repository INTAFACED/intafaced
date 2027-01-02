// @vitest-environment happy-dom
/** The first trade on Home while its figures are on their way. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Account, Draft, Market, Plug, Preview, Problem, Quote } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { LONG_MS } from '../columns/fresh.tsx';
import { Risk } from './risk.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 });

// Catches: a sentence that stood for a moment on every load and then moved what is below it (#19619), and a real refusal or a long wait left unsaid.
it('keeps quiet about what is only on its way, and says what is wrong or takes long', () => {
  vi.useFakeTimers();
  const draft = {
    do: 'open',
    market: 'ETH-PERP',
    side: 'long',
    size: { in: 'risk', amount: '100' },
    kind: 'market',
    stop: '2940',
  } as Draft;
  let problem: Problem = { field: 'size', words: 'Reading the fees.', weight: 'stops', reading: true };
  const plug = partial<Plug>({
    account: live(partial<Account>({ everything: '10000' })),
    markets: live([partial<Market>({ id: 'ETH-PERP', base: 'ETH', priceStep: () => '0.1' })]),
    quote: () => live(partial<Quote>({ mark: '3000', change24h: '0' })),
    candles: () => ({ ...still({ is: 'loading' }), older: async () => false }),
    say: () => partial<ReturnType<Plug['say']>>({ draft, problems: [] }),
    preview: () => partial<Preview>({ problems: [problem], size: null, fee: null, ifStop: null }),
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  onTestFinished(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });
  const draw = () => act(() => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{<Risk />}</HouseIs.Provider>));
  const said = () => box.querySelector('[role=status]')?.textContent;
  draw();
  expect(said()).toBe('');
  expect(box.querySelector('.ft-figures')?.getAttribute('aria-busy')).toBe('true');
  act(() => void vi.advanceTimersByTime(LONG_MS));
  expect(said()).toBe('Reading the fees.');
  problem = { field: 'size', words: 'The fees aren’t known right now.', weight: 'stops' };
  draw();
  expect(said()).toBe('The fees aren’t known right now.');
  expect(box.querySelector('.ft-figures')?.hasAttribute('aria-busy')).toBe(false);
});
