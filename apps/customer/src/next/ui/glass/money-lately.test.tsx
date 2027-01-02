// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Plug } from '../../plug.ts';
import type { Activity, Line, Money, Sums } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Lately } from './money-lately.tsx';

const partial = <T,>(some: Partial<T>): T => some as T;

// Catches: $93.930772 from savings between lines of $5.00 and $100.00 (#22797).
it('says a savings move in cents, and any other to its last digit', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    line = partial<Line>({ id: 'one', at: 0, what: 'transfer', state: 'done', words: 'USDC moved to your wallet', amount: '93.930772' }),
    activity = () => ({
      ...still({
        is: 'known',
        value: partial<Activity>({
          lines: [
            { ...line, savings: true },
            { ...line, id: 'two' },
          ],
          sums: null,
          gaps: [],
          more: false,
        }),
        at: 0,
      } as const),
      older: () => Promise.resolve(false),
    });
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ money: partial<Money>({ activity }) }) })}>
          <Lately />
        </HouseIs.Provider>,
      ),
    );
    expect([...box.querySelectorAll('.item .n:not(.far)')].map((one) => one.textContent)).toEqual(['$93.93', '$93.930772']);
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});

// Catches: the total over "Recent transfers" gone for up to 20 seconds without a word, while a payment was still being read (#19916).
it('says why the total over the list is gone while a payment is still being read', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    line = partial<Line>({ id: 'one', at: 0, what: 'transfer', state: 'done', words: 'Moved to trading', amount: '10' }),
    head = (some: Partial<Activity>): string => {
      const activity = () => ({
        ...still({ is: 'known', value: partial<Activity>({ lines: [line], sums: null, gaps: [], more: false, ...some }), at: 0 } as const),
        older: () => Promise.resolve(false),
      });
      const plug = partial<Plug>({ money: partial<Money>({ activity }) });
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <Lately key={JSON.stringify(some)} />
          </HouseIs.Provider>,
        ),
      );
      return box.querySelector('header')!.textContent;
    };
  const why = 'Your latest transfers are still loading';
  try {
    expect(head({ coming: [why] })).toContain(why);
    expect(head({ coming: ['Your funding at the exchange couldn’t be read'] })).toContain('Loading one more list');
    expect(head({ sums: partial<Sums>({ in: '68000', out: '0', fees: '0', lines: 1 }) })).toBe('Recent transfers$68,000.00 came in');
    // What is there stands, and beside it that newer ones are missing.
    expect(
      head({ coming: ['Your funding at the exchange couldn’t be read', 'Your wallet transfers on Test since 04:23 are still loading'] }),
    ).toContain('Your wallet transfers on Test since 04:23 are still loading');
    expect(box.textContent).toContain('Moved to trading');
    // Without a line the list says it, and once is enough.
    expect(head({ lines: [], coming: [why] })).toBe('Recent transfers');
    expect(box.textContent).toContain('Loading transfers…');
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});
