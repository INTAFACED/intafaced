// @vitest-environment happy-dom
/** The two cards of results on the phone, with the sheet that draws them. */
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { preprocessCSS, resolveConfig } from 'vite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Known, Live, Market, Plug, Trade } from '../../plug.ts';
import type { Money } from '../../plug/money.ts';
import type { RealNow, RealPast, RealTrade, RealTrades } from '../../plug/real-trades.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Real } from './real.tsx';
import { Results } from './results.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Live<T> => {
    const now: Known<T> = { is: 'known', value, at: 1 };
    return { read: () => now, watch: () => () => {} };
  };

let box: HTMLDivElement, root: Root, sheet: HTMLStyleElement;
beforeEach(async () => {
  // happy-dom doesn't read a rule inside a rule, so the sheet is written out for a browser that doesn't either.
  const file = `${import.meta.dirname}/phone.css`,
    old = { transformer: 'lightningcss', lightningcss: { targets: { chrome: 100 << 16 } } } as const,
    config = await resolveConfig({ configFile: false, css: old }, 'build');
  sheet = document.head.appendChild(document.createElement('style'));
  sheet.textContent = (await preprocessCSS(readFileSync(file, 'utf8'), file, config)).code;
  box = document.body.appendChild(document.createElement('div'));
  box.className = 'ph';
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  sheet.remove();
});

// Six coins, and six trades in the first of them: more than either card shows at once, of coins and behind one.
const COINS = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'],
  NOW = Date.now(),
  ended = [...COINS, ...Array<string>(5).fill('AAA')].map((base, i) => ({
    id: `t${i}`,
    market: `${base}-PERP`,
    side: 'long' as const,
    size: '1',
    entry: '100',
    exit: '101',
    openedAt: NOW - (i + 2) * 3_600_000,
    closedAt: NOW - (i + 1) * 3_600_000,
    result: '1',
  }));

// Catches: "Show all 20" on the left border of its card, because `align-self` moves nothing in a card, which is no column (#21466).
test('every button for more stands in the middle of its card, also the one behind an opened line', () => {
  const real = partial<RealTrades>({
      last: known(''),
      now: known<RealNow>({
        at: 'here',
        past: partial<RealPast>({
          address: `0x${'a'.repeat(40)}`,
          byKey: false,
          trades: ended.map((t) => partial<RealTrade>({ ...t, made: '1', fees: '0', funding: '0', fundingWhole: true })),
          from: NOW - 86_400_000,
          coming: null,
          cut: 0,
          open: 0,
          apart: '0',
          fundingApart: '0',
          coinFills: 0,
          olderUnread: false,
        }),
      }),
    }),
    plug = partial<Plug>({
      markets: known(COINS.map((base) => partial<Market>({ id: `${base}-PERP`, base, name: base, group: 'crypto' }))),
      money: partial<Money>({ trades: known(ended.map((t) => partial<Trade>({ ...t, ended: 'by hand' }))) }),
      real,
    });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Results />
        <Real real={real} />
      </HouseIs.Provider>,
    ),
  );
  const cards = [...box.querySelectorAll('.pane')];
  expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual(['Your results', 'Your real trades']);
  for (const card of cards) {
    const line = [...card.querySelectorAll<HTMLElement>('button.ln-row')].find((b) => b.textContent!.includes('AAA'))!;
    act(() => line.click());
    const [behind, all, ...others] = [...card.querySelectorAll('.further')];
    expect(behind!.textContent).toMatch(/^Show (older|more)$/);
    expect(all!.textContent).toBe('Show all 6');
    expect(others).toEqual([]);
    for (const button of [behind!, all!]) {
      const { display, width, marginLeft, marginRight } = getComputedStyle(button);
      // Only a block as wide as its words is put in the middle by its margins.
      expect({ display, width, marginLeft, marginRight }).toEqual({
        display: 'flex',
        width: 'fit-content',
        marginLeft: 'auto',
        marginRight: 'auto',
      });
    }
    // The trades behind a line are set in, and their button takes half of that back.
    expect(getComputedStyle(behind!.parentElement!).getPropertyValue('--set-in')).toBe('37px');
  }
});
