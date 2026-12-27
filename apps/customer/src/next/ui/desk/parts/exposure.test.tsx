// @vitest-environment happy-dom
/** Whether the ticket names New York's hours. TEST markets and a TEST moment. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Market } from '../../../plug';
import { newYork } from '../../../base/sessions';
import { Exposure } from './Exposure';

const SUNDAY = Date.UTC(2026, 11, 27, 12);
const partial = <T,>(some: Partial<T>): T => some as T;
vi.mock('../../../base/sessions', async (load) => {
  const real = await load<typeof import('../../../base/sessions')>();
  return { ...real, newYork: vi.fn(real.newYork) };
});
vi.mock('../core', async (load) => ({
  ...(await load<object>()),
  usePlug: () => ({}),
  useShell: () => ({}),
  useFeed: () => ({ is: 'loading' }),
  useNow: () => SUNDAY,
  useMarket: (id: string) => partial<Market>({ base: id.split('-')[0]!, group: id === 'AAPL-PERP' ? 'stock' : 'crypto' }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const says = (id: string): string => {
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() => root.render(<Exposure draft={null} preview={null} id={id} />));
  const words = box.textContent ?? '';
  act(() => root.unmount());
  return words;
};

// Catches: a coin's ticket that starts New York's clock, which cost every opening of the desk 12 ms, and a share's ticket that stops saying the market is shut.
it('asks New York only for a share, and then says that it is closed', () => {
  expect(says('BTC-PERP')).toBe('');
  expect(newYork).not.toHaveBeenCalled();
  expect(says('AAPL-PERP')).toMatch(/^New York closedOpens \w{3} 09:30 ET$/);
});
