// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { AGAIN } from '../base/again.ts';
import { still } from '../base/known.ts';
import { askedReplay, endReplay } from '../base/replay-of.ts';
import type { Known, Plug, Trade } from '../plug.ts';
import type { Line } from '../plug/money.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { TradeReceipt } from './desk/after/SaidWas.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { Story } from './glass/activity-story.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const HOUR = 3_600_000,
  opened = Date.now() - 2 * HOUR,
  lost = partial<Trade>({
    id: 't-1',
    market: 'xyz:TSLA-PERP',
    side: 'long',
    size: '1',
    entry: '400.01',
    exit: '396',
    openedAt: opened,
    closedAt: opened + HOUR / 2,
    result: '-4.42',
    ended: 'by hand',
    said: null,
  });

afterEach(() => endReplay());

// Catches: a losing trade in gold, oil or a share without the way to its replay, on Home or on the desk (#19351): the two ask one rule from places of their
// own, and every other test of them trades a coin.
it('the question under a losing trade in a share opens the replay of that trade, on Home and on the desk', () => {
  const went: string[] = [],
    plug = partial<Plug>({
      markets: still(known([])),
      quotes: still(known({})),
      candles: () => ({ ...still(known([])), older: () => Promise.resolve(false) }),
      steps: () => still(known([])),
      replay: partial<NonNullable<Plug['replay']>>({
        ownOwner: still(known({ address: `0x${'a'.repeat(40)}`, unknown: false })),
        ownAccount: () => Promise.reject(new Error('only the room asks')),
      }),
    }),
    places: Record<string, JSX.Element> = {
      Home: (
        <HouseIs.Provider value={partial<House>({ plug, leave: (to) => void went.push(`Home ${to.room}`) })}>
          <Story
            of={[partial<Line>({ id: 'l-1', at: lost.closedAt, market: lost.market, what: 'trade', amount: lost.result })]}
            trade={lost}
          />
        </HouseIs.Provider>
      ),
      desk: (
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ market: lost.market, popup: () => {}, go: (page: string) => void went.push(`desk ${page}`) } as never}>
            <TradeReceipt trade={lost} />
          </Shell.Provider>
        </Engine.Provider>
      ),
    };
  for (const [name, place] of Object.entries(places)) {
    const box = document.createElement('div'),
      root = createRoot(box);
    act(() => root.render(place));
    const question = [...box.querySelectorAll('button')].find((b) => b.textContent!.includes(AGAIN));
    expect(question, `the question on ${name}`).toBeDefined();
    act(() => question!.click());
    expect(went.at(-1)).toBe(`${name} replay`);
    expect(askedReplay()).toEqual({ market: 'xyz:TSLA-PERP', openedAt: lost.openedAt, closedAt: lost.closedAt });
    act(() => root.unmount());
    endReplay();
  }
});
