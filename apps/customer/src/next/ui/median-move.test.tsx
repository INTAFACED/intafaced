// @vitest-environment happy-dom
/** "Median move" in Markets, on the laptop and on the phone. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { cell } from '../live/cell.ts';
import type { Dec, MarketId, Plug } from '../plug.ts';
import type { Asset, Figures, MarketsPart } from '../plug/markets.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { MarketsRoom } from './glass/markets.tsx';
import { MarketsRoom as PhoneMarkets } from './phone/room-markets.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./glass/stage.tsx', async (real) => ({ ...(await real<object>()), Dock: () => null }));
vi.mock('./glass/pool.tsx', () => ({ Pane: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T) => cell<T>({ is: 'known', value, at: 1 });

let root: Root;
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});
async function page(room: JSX.Element, moves: readonly Dec[]): Promise<HTMLElement> {
  const names = moves.map((_, i) => `TEST${i}`);
  const plug = partial<Plug>({
    markets: known([]),
    quotes: known({}),
    quote: () => cell({ is: 'loading' }) as never,
    holdings: known([]),
    positions: known([]),
    watchlist: { ...known<readonly MarketId[]>([]), set: () => undefined },
    daily: partial<MarketsPart>({
      assets: known(
        names.map((s) => partial<Asset>({ id: s, symbol: s, name: s, group: 'index', main: `${s}-PERP`, markets: [`${s}-PERP`] })),
      ),
      board: known({
        rows: Object.fromEntries(
          names.map((s, i) => [
            s,
            partial<Figures>({ day: moves[i]!, week: moves[i]!, month: moves[i]!, times: '1', volume: '1000', counts: true }),
          ]),
        ),
        groups: [],
      }),
      moved: () => cell({ is: 'loading' }),
      lists: cell({ is: 'loading' }) as never,
    }),
  });
  const box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(<HouseIs.Provider value={partial<House>({ plug, open: () => undefined })}>{room}</HouseIs.Provider>));
  return box;
}
const press = (box: HTMLElement, words: string) =>
  act(async () => [...box.querySelectorAll<HTMLElement>('[role=tab]')].find((x) => x.textContent === words)!.click());

const MOVES: readonly (readonly [string, readonly Dec[], string])[] = [
  ['two that fell', ['-0.0045', '-0.0009'], '−0.3%'],
  ['one that rose and one that fell', ['0.0051', '-0.0035'], '+0.1%'],
  ['four, in no order', ['0.09', '-0.02', '0.03', '0.01'], '+2.0%'],
  ['three', ['0.05', '-0.02', '0.01'], '+1.0%'],
];

// Catches: the upper of the two middle moves printed as the median of an even number of markets (#19891).
it.each(MOVES)('is the middle of %s on the laptop', async (_, moves, said) => {
  const box = await page(<MarketsRoom trail={[]} back={() => {}} shut={() => {}} />, moves);
  expect(box.querySelector('.w-head')!.textContent).toContain(`Median move ${said}`);
});
it.each(MOVES)('is the middle of %s on the phone, for a week and a month', async (_, moves, said) => {
  const box = await page(<PhoneMarkets />, moves);
  for (const back of ['Week', 'Month']) {
    await press(box, back);
    expect(box.textContent).toContain(`Median move ${said}`);
  }
});
