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

// Catches: the total over "What moved lately" gone for up to 20 seconds without a word, while a payment was still being read (#19916).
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
  const why = 'What came in or went out just now is still being read';
  try {
    expect(head({ coming: [why] })).toContain(why);
    expect(head({ coming: ['Your funding at the exchange couldn’t be read'] })).toContain('Still reading one more list');
    expect(head({ sums: partial<Sums>({ in: '68000', out: '0', fees: '0', lines: 1 }) })).toBe('What moved lately$68,000.00 came in');
    // Without a line the list says it, and once is enough.
    expect(head({ lines: [], coming: [why] })).toBe('What moved lately');
    expect(box.textContent).toContain('Still reading what moved…');
  } finally {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  }
});
