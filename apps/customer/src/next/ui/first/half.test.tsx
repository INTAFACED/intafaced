// @vitest-environment happy-dom
/** "Close half of sol" on the copied account, offered as the line reads it. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it } from 'vitest';
import type { Account, Live, Market, Plug, Position, Preview, Who } from '../../plug.ts';
import type { Copied } from '../../plug/copy.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Times } from '../columns/times.tsx';
import { bringReader } from '../glass/line-reader.ts';
import { formsOf } from '../glass/stage-ask.ts';
import { Line } from '../sheet/moment.ts';
import { Finding } from './book.tsx';
import { FirstHome, Reading } from './reading.tsx';
import { useFirstLine, type First } from './entry.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// What shows a read account comes with the first one. These tests are about what stands there then.
beforeAll(() => Reading.prefetch());
const partial = <T,>(some: Partial<T>): T => some as T;
const at = Date.now();
const cell = <T,>(value: T): Live<T> => {
  const now = { is: 'known' as const, value, at };
  return { read: () => now, watch: () => () => undefined };
};

// Catches: the offer gone from Home since its reader comes later, or another one standing in its place for a moment and then jumping away.
it('is offered as soon as the reader of the line is here, and until then nothing else stands in its place', () => {
  const sol = partial<Market>({
      id: 'SOL-PERP',
      base: 'SOL',
      name: null,
      quote: 'USDC',
      kind: 'perp',
      group: 'crypto',
      open: true,
      priceStep: () => '0.01',
    }),
    trade = partial<Position>({
      market: 'SOL-PERP',
      side: 'long',
      size: '3',
      entry: '100',
      mark: '100',
      value: '300',
      margin: '60',
      profit: '0',
      leverage: '5',
      stop: partial<NonNullable<Position['stop']>>({ trigger: '90' }),
      target: null,
      guardsRead: 'known',
    }),
    solana = partial<Asset>({
      id: 'SOL',
      symbol: 'SOL',
      name: 'Solana',
      group: 'crypto',
      main: 'SOL-PERP',
      markets: ['SOL-PERP'],
      own: null,
    }),
    plug = partial<Plug>({
      daily: partial<MarketsPart>({ assets: cell([solana]), asset: () => cell(solana), find: () => [] }),
      markets: cell([sol]),
      quotes: cell({}),
      who: cell<Who>({ as: 'person', name: null, blocked: null }),
      positions: cell([trade]),
      holdings: cell([]),
      orders: cell([]),
      dangers: cell([]),
      account: cell(partial<Account>({ everything: '5200' })),
      worth: () => cell([]) as never,
      whatIf: () => ({ change: '0', equity: '5200', openProfit: '0', free: null, positions: [] }),
      say: () => ({ draft: null, parts: [], problems: [], next: [] }),
      preview: () => partial<Preview>({ size: '1.5', problems: [] }),
    }),
    made = partial<Copied>({ address: null, at, copied: at, past: null, there: '5200', here: '5200', left: [], turned: [], others: [] }),
    said: string[] = [];
  function Home() {
    useFirstLine(plug, (text) => void said.push(text));
    return <Finding />;
  }
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times: { line: new Line() } as Times })}>
        <FirstHome
          first={partial<First>({
            active: true,
            copied: true,
            waits: false,
            now: { at: 'copied', made, found: null, asks: null, refused: null },
          })}
        >
          <Home />
        </FirstHome>
      </HouseIs.Provider>,
    ),
  );
  expect(box.querySelector('.ft-follow')).toBeNull();
  act(() => bringReader(formsOf));
  expect(box.querySelector('.ft-follow')?.textContent).toBe('Closing half would leave you long 1.5 SOL.close half of solSee it ↗');
  act(() => box.querySelector<HTMLButtonElement>('.ft-follow button')!.click());
  expect(said).toEqual(['close half of sol']);
  act(() => root.unmount());
});
