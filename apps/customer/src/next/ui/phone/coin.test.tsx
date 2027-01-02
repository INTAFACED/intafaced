// @vitest-environment happy-dom
/** Phone coin trade card fails closed on stale ('old') and unknown stop/target guard reads. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Exit, Market, Plug, Position, Preview, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { CloseHalf } from '../columns/close-half.tsx';
import { Mine } from './coin.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const asset = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'] });
const market = partial<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', priceStep: () => '0.1' });

function renderMine(more: Partial<Position>): { text: string; buttons: string[]; className: string } {
  const position = partial<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '1',
    entry: '90000',
    mark: '90500',
    value: '90500',
    profit: '500',
    share: '0.05',
    margin: '10000',
    leverage: '5',
    marginMode: 'cross',
    liquidation: '80000',
    room: '0.1',
    stop: null,
    target: null,
    guardsRead: 'known',
    paid: null,
    openedAt: 0,
    ...more,
  });
  const quoteLive = still({ is: 'known', value: partial<Quote>({ mark: '90500' }), at: 0 });
  const plug = partial<Plug>({
    positions: still({ is: 'known', value: [position], at: 0 }),
    markets: still({ is: 'known', value: [market], at: 0 }),
    quote: () => quoteLive,
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Mine a={asset} market="BTC-PERP" go={() => {}} />
      </HouseIs.Provider>,
    ),
  );
  const text = box.textContent ?? '';
  const buttons = [...box.querySelectorAll('button')].map((b) => b.textContent ?? '');
  const className = box.firstElementChild?.className ?? '';
  act(() => root.unmount());
  return { text, buttons, className };
}

// Catches: Phone coin trade card showing "Set stop loss" / "Set a target" when stop guards are stale ('old') instead of failing closed like 'unknown' and coverOf.
it('fails closed on both unknown and old guard reads instead of showing "Set stop loss"', () => {
  for (const guardsRead of ['unknown', 'old'] as const) {
    const view = renderMine({ guardsRead });
    expect(view.buttons, guardsRead).toEqual(['Stop loss not read', 'Take profit not read']);
    expect(view.className, guardsRead).toBe('own-trade unread');
    expect(view.text, guardsRead).not.toContain('Set stop loss');
    expect(view.text, guardsRead).not.toContain('Set take profit');
  }

  const bare = renderMine({ guardsRead: 'known' });
  expect(bare.buttons).toEqual(['Set stop loss', 'Set take profit']);
  expect(bare.className).toBe('own-trade');

  const shortBare = renderMine({ side: 'short', guardsRead: 'known' });
  expect(shortBare.buttons).toEqual(['Set stop loss', 'Set take profit']);
  expect(shortBare.text).not.toContain('auto-sell');

  // A fired stop still reports "Stop loss fired" / "Stop loss fired" even when guardsRead is stale or unknown, matching coverOf.
  for (const guardsRead of ['known', 'old', 'unknown'] as const) {
    const fired = renderMine({ guardsRead, fired: { trigger: '89000', done: '0.2', left: '0.8' } });
    expect(fired.buttons[0], guardsRead).toBe('Stop loss fired');
    const shortFired = renderMine({ side: 'short', guardsRead, fired: { trigger: '91000', done: '0.2', left: '0.8' } });
    expect(shortFired.buttons[0], guardsRead).toBe('Stop loss fired');
  }
});

// Catches: "Close half" coming to the bar only once its size was read, so that "Close" moved away under the finger and the half was pressed instead (#19866).
it('keeps the place of "Close half" while its size is not known, and opens nothing then', () => {
  const go = vi.fn(),
    box = document.createElement('div'),
    root = createRoot(box);
  const press = (size: string | null): string => {
    const plug = partial<Plug>({
      positions: still({ is: 'known', value: [partial<Position>({ market: 'BTC-PERP', size: '1' })], at: 0 }),
      preview: () => partial<Preview>({ size }),
    });
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <CloseHalf market="BTC-PERP" symbol="BTC" go={go} />
        </HouseIs.Provider>,
      ),
    );
    const button = box.querySelector('button')!;
    act(() => button.click());
    return `${button.textContent}|${button.getAttribute('aria-disabled')}`;
  };
  expect(press(null)).toBe('Close halfreading…|true');
  expect(press('0')).toBe('Close halftoo small|true');
  expect(go).not.toHaveBeenCalled();
  expect(press('0.5')).toBe('Close half0.5 BTC|null');
  expect(go).toHaveBeenCalledExactlyOnceWith({ k: 'sure', draft: { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' } });
  act(() => root.unmount());
});

// Catches: -$60.33 here beside -$60.34 in the review of the same stop loss (#21962).
it('says what a stop loss costs in the cents of its review', () => {
  const view = renderMine({ stop: partial<Exit>({ trigger: '85000', ahead: '-60.331' }) });
  expect(view.buttons[0]).toBe('Stop loss −$60.34 from now');
});
