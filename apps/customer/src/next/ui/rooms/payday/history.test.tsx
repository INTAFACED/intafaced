// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import type { Plug, Trade } from '../../../plug.ts';
import type { Drawn } from '../../../plug/money.ts';
import { still } from '../../../base/still.ts';
import { HouseIs, type House } from '../../columns/kit.tsx';
import History from './history.tsx';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T) => still({ is: 'known', value, at: Date.now() });
it('shows both bill outcomes, clears them for a public reading and returns to my own trades', async () => {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  vi.setSystemTime(new Date('2026-04-05T12:00:00Z'));
  const closedAt = Date.parse('2026-01-10T12:00:00Z');
  const plug = partial<Plug>({
    readPayHistory: vi.fn(),
    positions: live([]),
    fills: live([]),
    seen: partial<NonNullable<Plug['seen']>>({
      activity: live(
        partial<Drawn>({
          trades: [partial<Trade>({ openedAt: closedAt - 1, closedAt, result: '8000', market: 'BTC' })],
          gaps: [],
          untold: [],
        }),
      ),
    }),
  });
  const house = partial<House>({ plug });
  const close = vi.fn();
  try {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={house}>
          <History close={close} />
        </HouseIs.Provider>,
      ),
    );
    expect(el.textContent).not.toContain('Rent · first shortfall');
    const bill = el.querySelectorAll('input')[1]!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(bill, '500');
      bill.dispatchEvent(new Event('input', { bubbles: true }));
      const cash = el.querySelectorAll('input')[2]!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(cash, '0');
      cash.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(el.textContent).toContain('Rent · first shortfall');
    expect(el.textContent).toContain('With paydayNone');
    expect(el.textContent).toContain('$2,000.00');
    await act(async () => el.querySelectorAll('nav button')[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(el.textContent).not.toContain('first shortfall');
    expect(plug.readPayHistory).not.toHaveBeenCalled();
    await act(async () => el.querySelectorAll('nav button')[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(el.textContent).toContain('Enter the bill and your starting cash');
    await act(async () => el.querySelector('header button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(close).toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    el.remove();
  }
});
