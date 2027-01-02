// @vitest-environment happy-dom
/** Your trades, while the stop losses aren't read or are from an earlier reading. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../base/known.ts';
import type { Danger, Exit, Market, Plug, Position, Quote } from '../../plug.ts';
import { Stops } from './below.tsx';
import { broughtWords, type Soon } from './home.tsx';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const exit = (trigger: string, ahead: string): Exit => partial<Exit>({ trigger, ahead });

function told(more: Partial<Position>, now?: Parameters<typeof Stops>[0]['now'], dangers: readonly Danger[] = []): string {
  const position = partial<Position>({ market: 'BTC-PERP', side: 'long', size: '1', value: '90500', stop: null, target: null, ...more }),
    quote = still({ is: 'known', value: partial<Quote>({ mark: '90500' }), at: 0 }),
    plug = partial<Plug>({
      dangers: still({ is: 'known', value: dangers, at: 0 }),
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

// Catches: "no stop loss" and "no take profit" beside a trade that has both, because its orders were never read (#19364).
it('says that an exit isn’t read, and says "no" only once it is', () => {
  for (const guardsRead of ['unknown', 'old'] as const) {
    const text = told({ guardsRead });
    expect(text, guardsRead).toContain('stop loss not read');
    expect(text, guardsRead).toContain('take profit not read');
    expect(text, guardsRead).not.toMatch(/no (stop loss|target|take profit)/);
  }
  expect(told({ guardsRead: 'unknown', side: 'short' })).toContain('stop loss not read');
  expect(told({ guardsRead: 'known' })).toMatch(/no stop loss.*no take profit/);
});

// Catches: an earlier reading told as what stands now, with what it would bring and a sum of "every" stop loss.
it('calls an earlier reading that, and adds nothing up from it', () => {
  const both = { stop: exit('80000', '-10500'), target: exit('99000', '8500') };
  const old = told({ ...both, guardsRead: 'old' });
  expect(old.match(/not checked/g)).toHaveLength(2);
  expect(old).not.toMatch(/If every|10,500|8,500/);
  expect(told({ ...both, guardsRead: 'known' })).toMatch(/If every stop loss fires.*If every take profit is reached/);
});

// Catches: the stop that a review is about to set called unread, because the one before it was.
it('shows the stop that a review sets, whatever was read before', () => {
  const text = told({ guardsRead: 'unknown' }, { market: 'BTC-PERP', stop: '85000', brings: '-5500' });
  expect(text).toContain('5,500');
  expect(text).not.toContain('stop loss not read');
  expect(text).toContain('take profit not read');
});

// Catches: a stop loss of -$60.33 in this list and on its page beside -$60.34 in its review, and a sum a cent beside its rows (#21962).
it('says an exit in the cents of its review, and the sum of them is the rows as they are written', () => {
  const text = told({ stop: exit('80000', '-60.331'), target: exit('99000', '500.009'), guardsRead: 'known' });
  expect(text.match(/−\$60\.34/g)).toHaveLength(2);
  expect(text.match(/\+\$500\.00/g)).toHaveLength(2);
  const line = (k: 'exit' | 'next') =>
    broughtWords(partial<Soon>({ page: k === 'exit' ? partial<Soon['page']>({ k }) : { k } }), '-60.331');
  expect([line('exit'), line('next')]).toEqual(['−$60.34', '−$60.33']);
});
// Catches: the nearest of several stops told as all of them, beside Home and Search that count what the engine says every one costs (#22411).
it('says of a trade with several stops what all of them cost', () => {
  const cost = partial<Danger>({ kind: 'stop', market: 'BTC-PERP', cost: '75.001' });
  const text = told({ stop: exit('80000', '-60.331'), guardsRead: 'known' }, undefined, [cost]);
  expect(text.match(/−\$75\.01/g)).toHaveLength(2);
  expect(text).not.toContain('60.3');
});
