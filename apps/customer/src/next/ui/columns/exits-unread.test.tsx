// @vitest-environment happy-dom
/** Your trades, while the auto-exits aren't read or are from an earlier reading. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../base/known.ts';
import type { Exit, Market, Plug, Position, Quote } from '../../plug.ts';
import { Stops } from './below.tsx';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const exit = (trigger: string, ahead: string): Exit => partial<Exit>({ trigger, ahead });

function told(more: Partial<Position>, now?: Parameters<typeof Stops>[0]['now']): string {
  const position = partial<Position>({ market: 'BTC-PERP', side: 'long', size: '1', value: '90500', stop: null, target: null, ...more }),
    quote = still({ is: 'known', value: partial<Quote>({ mark: '90500' }), at: 0 }),
    plug = partial<Plug>({
      positions: still({ is: 'known', value: [position], at: 0 }),
      markets: still({
        is: 'known',
        value: [partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', priceStep: () => '0.1' })],
        at: 0,
      }),
      quote: () => quote,
      quotes: still({ is: 'known', value: { 'BTC-PERP': partial<Quote>({ mark: '90500' }) }, at: 0 }),
    });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Stops now={now} />
      </HouseIs.Provider>,
    ),
  );
  const text = box.textContent ?? '';
  act(() => root.unmount());
  return text;
}

// Catches: "no auto-sell" and "no target" beside a trade that has both, because its orders were never read (#19364).
it('says that an exit isn’t read, and says "no" only once it is', () => {
  for (const guardsRead of ['unknown', 'old'] as const) {
    const text = told({ guardsRead });
    expect(text, guardsRead).toContain('auto-sell not read');
    expect(text, guardsRead).toContain('target not read');
    expect(text, guardsRead).not.toMatch(/no (auto-sell|target)/);
  }
  expect(told({ guardsRead: 'unknown', side: 'short' })).toContain('auto-close not read');
  expect(told({ guardsRead: 'known' })).toMatch(/no auto-sell.*no target/);
});

// Catches: an earlier reading told as what stands now, with what it would bring and a sum of "every" auto-sell.
it('calls an earlier reading that, and adds nothing up from it', () => {
  const both = { stop: exit('80000', '-10500'), target: exit('99000', '8500') };
  const old = told({ ...both, guardsRead: 'old' });
  expect(old.match(/not checked/g)).toHaveLength(2);
  expect(old).not.toMatch(/If every|10,500|8,500/);
  expect(told({ ...both, guardsRead: 'known' })).toMatch(/If every auto-sell fires.*If every target is reached/);
});

// Catches: the stop that a review is about to set called unread, because the one before it was.
it('shows the stop that a review sets, whatever was read before', () => {
  const text = told({ guardsRead: 'unknown' }, { market: 'BTC-PERP', stop: '85000', brings: '-5500' });
  expect(text).toContain('5,500');
  expect(text).not.toContain('auto-sell not read');
  expect(text).toContain('target not read');
});
