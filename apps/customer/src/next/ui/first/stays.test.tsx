// @vitest-environment happy-dom
/** What somebody new set for their first order stays as they set it. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import type { Account, Known, Market, Plug, Preview, Quote } from '../../plug.ts';
import type { CopyNow, CopyPart } from '../../plug/copy.ts';
import { still } from '../../base/known.ts';
import { cell } from '../../live/cell.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { useFirst, useFirstLine, type First } from './entry.ts';
import { Risk } from './risk.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const rootFor = (box: HTMLElement) => {
  const root = createRoot(box);
  onTestFinished(() => act(() => root.unmount()));
  return root;
};

// Catches: BTC or Short was chosen, the part was drawn anew, and "View order" opened a long of ETH.
it('opens the market and the side they chose, also after this part was away, and never another person’s', () => {
  const who = cell(known({ as: 'person', name: 'A' } as never));
  const plug = partial<Plug>({
    who,
    account: still(known(partial<Account>({ everything: '10000' }))),
    markets: still(known(['ETH', 'BTC'].map((base) => partial<Market>({ id: `${base}-PERP`, base, priceStep: () => '0.1' })))),
    quote: () => still(known(partial<Quote>({ mark: '3000', change24h: '0' }))),
    candles: () => ({ ...still({ is: 'loading' }), older: async () => false }),
    say: () => partial<ReturnType<Plug['say']>>({ problems: [] }),
    preview: () => partial<Preview>({ problems: [] }),
  });
  const said: string[] = [];
  const Page = ({ there }: { there: boolean }) => {
    useFirstLine(plug, (text) => void said.push(text));
    return there ? <Risk /> : null;
  };
  const box = document.createElement('div'),
    root = rootFor(box);
  const draw = (there: boolean) =>
    act(() => root.render(<HouseIs.Provider value={partial<House>({ plug })}>{<Page there={there} />}</HouseIs.Provider>));
  const press = (word: string) =>
    act(() => [...box.querySelectorAll('button')].find((b) => b.textContent!.replace(/^.*(?=View order)/, '').startsWith(word))!.click());
  draw(true);
  press('BTC');
  press('Short');
  draw(false);
  draw(true);
  press('View order');
  expect(said).toEqual(['short BTC risk $100 stop 2%']);
  act(() => who.set(known({ as: 'person', name: 'B' } as never)));
  press('View order');
  expect(said[1]).toBe('long ETH risk $100 stop 2%');
});

// Catches: the connection was away for a moment, Home put something else under their finger, and what they had chosen was gone.
it('the first page stays while a read is late, and goes once there is a trade', () => {
  const rows = <T,>(value: T) => cell<T>(known(value));
  const account = rows(partial<Account>({ everything: '10000', inTrading: '10000' } as never)),
    positions = rows<readonly unknown[]>([]),
    fills = rows<readonly unknown[]>([]);
  const plug = partial<Plug>({
    mode: 'practice',
    who: rows({ as: 'person', name: 'A', blocked: null } as never),
    copy: partial<CopyPart>({ now: rows<CopyNow>({ at: 'none' }) }),
    markets: rows([]),
    holdings: rows([]),
    orders: rows([]),
    positions: positions as never,
    fills: fills as never,
    account,
    daily: { todo: rows([{ id: 'trade', state: 'open' }]) } as never,
  });
  let first!: First;
  const Home = () => ((first = useFirst()), null);
  const root = rootFor(document.createElement('div'));
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Home />
      </HouseIs.Provider>,
    ),
  );
  expect(first.visible).toBe(true);
  act(() => {
    account.set({ ...known(partial<Account>({ everything: '10000', inTrading: '10000' } as never)), is: 'old' } as never);
    positions.set({ is: 'old', value: [], at: 1 } as never);
    fills.set({ is: 'loading' });
  });
  expect(first.visible).toBe(true);
  act(() => positions.set(known([{ market: 'BTC-PERP' }])));
  expect(first.visible).toBe(false);
});
