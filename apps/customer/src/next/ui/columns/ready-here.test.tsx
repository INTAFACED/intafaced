// @vitest-environment happy-dom
/** An order that waits, or is ready, on Home and on its coin's page. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Draft, Plug } from '../../plug.ts';
import type { Wait } from '../../plug/waits.ts';
import { ReadyHere } from './ready-here.tsx';
import { HouseIs, type House } from './kit.tsx';
import { soon } from './home.tsx';
import { isStanding, needs, pressOf } from './trail.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const order = partial<Draft>({ do: 'open', market: 'ETH-PERP', side: 'long', amount: '500' } as Partial<Draft>);
const orderOf = (more: Partial<Wait>): Wait =>
  partial<Wait>({
    id: 'w1',
    market: 'BTC-PERP',
    when: { is: 'touch', way: 'up', price: '52000' },
    draft: { ...order, wait: 'w1' },
    words: 'BTC rises to 52,000',
    act: 'long ETH, 500 USDC',
    state: 'ready',
    happened: { at: Date.now(), price: '52000', words: 'BTC rose to 52,000', late: false },
    why: null,
    ...more,
  });
function plugWith(all: readonly Wait[], drop = vi.fn(() => Promise.resolve({ id: 'w1' }))): Plug {
  const none = still({ is: 'known', value: [], at: 0 });
  return partial<Plug>({
    markets: none as Plug['markets'],
    dangers: none as Plug['dangers'],
    positions: none as Plug['positions'],
    orders: none as Plug['orders'],
    holds: none as Plug['holds'],
    quotes: still({ is: 'known', value: {}, at: 0 }),
    waits: { ...still({ is: 'known', value: all, at: 0 }), drop } as Partial<Plug['waits']> as NonNullable<Plug['waits']>,
  });
}
function page(plug: Plug, markets: string[], review: (draft: Draft) => void = () => {}) {
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <ReadyHere markets={markets} review={review} />
      </HouseIs.Provider>,
    ),
  );
  return box;
}

// Catches: "Nothing needs you now" while an order waits for their yes, as Home on a phone said.
it('names a ready order among what needs them, in the market it trades', () => {
  const plug = plugWith([orderOf({})]);
  const [one, ...more] = needs(plug);
  expect(more).toEqual([]);
  expect(one).toMatchObject({ market: 'ETH-PERP', words: 'ETH: your order is ready', says: 'Long ETH, 500 USDC', act: 'Review' });
  expect(isStanding(one!)).toBe(true);
  expect(pressOf(plug, one!)).toMatchObject({ k: 'coin' });
  expect(soon(plug)).toEqual([]);
});
// Catches: an order of another wallet offered without its name, which nothing would stop from going out twice.
it('offers no review of an order that was written for another wallet', () => {
  const plug = plugWith([orderOf({ draft: order, why: 'It was written for another wallet, 0x12…ab. Connect that one first.' })]);
  expect(needs(plug)).toEqual([]);
  const box = page(plug, ['ETH-PERP']);
  expect(box.textContent).toContain('another wallet');
  expect([...box.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Take away']);
});
it('says on the coin’s page what happened, and reviews or drops exactly that order', async () => {
  const drop = vi.fn(() => Promise.resolve({ id: 'w1' })),
    review = vi.fn(),
    plug = plugWith([orderOf({})], drop);
  expect(page(plug, ['BTC-PERP']).textContent).toBe('');
  const box = page(plug, ['ETH-PERP'], review),
    [look, pass] = box.querySelectorAll('button');
  expect(box.textContent).toMatch(/BTC rose to 52,000 at .*Long ETH, 500 USDC\./);
  act(() => look!.click());
  expect(review).toHaveBeenCalledWith({ ...order, wait: 'w1' });
  await act(async () => pass!.click());
  expect(drop).toHaveBeenCalledWith('w1');
});
it('lists one that still waits under what comes next, and it needs nobody', () => {
  const plug = plugWith([orderOf({ state: 'waiting', happened: null })]);
  expect(needs(plug)).toEqual([]);
  expect(soon(plug).map((x) => [x.name, x.more, x.at])).toEqual([['Asks you: long ETH, 500 USDC', 'When BTC rises to 52,000', '52000']]);
  expect(page(plug, ['ETH-PERP']).textContent).toContain('Waits until BTC rises to 52,000, then asks you.');
});
