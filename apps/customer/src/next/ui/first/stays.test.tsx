// @vitest-environment happy-dom
/** What somebody new set for their first order stays as they set it. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import type { Account, Known, Market, Plug, Preview, Quote } from '../../plug.ts';
import type { CopyNow, CopyPart } from '../../plug/copy.ts';
import type { Asset } from '../../plug/markets.ts';
import { firstLook } from '../../base/first-look.ts';
import { still } from '../../base/known.ts';
import { cell } from '../../live/cell.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { FIRST_TRADE, TwoDoors, useDoorsOn } from './doors.tsx';
import { useFirst, useFirstLine, type First } from './entry.ts';
import { Risk } from './risk.tsx';
import { Welcome } from './welcome.tsx';
import { WithStop } from './with-stop.tsx';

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

// Catches: the connection was away for a moment, Home put something else under their finger, and both doors were gone. One door that closes the other.
it('both doors stay while a read is late, each leads on, and they go with the first order', () => {
  const rows = <T,>(value: T) => cell<T>(known(value));
  const HAS = partial<Account>({ everything: '10000', hasPlacedOrder: false }),
    account = rows(HAS),
    who = rows({ as: 'person', name: 'A', blocked: null } as never),
    positions = rows<readonly unknown[]>([]),
    dismissed = { ...rows<boolean | number>(false) };
  const plug = partial<Plug>({
    mode: 'practice',
    who,
    copy: partial<CopyPart>({ now: rows<CopyNow>({ at: 'none' }) }),
    markets: rows([]),
    holdings: rows([]),
    orders: rows([]),
    fills: rows([]),
    positions: positions as never,
    account,
    quote: () => still({ is: 'loading' }),
    kept: (() => dismissed) as never,
  });
  const went: unknown[] = [];
  let first!: First;
  let phone = false;
  const Home = () => {
    first = useFirst();
    return useDoorsOn(first) ? <TwoDoors phone={phone} first={first} go={(to) => went.push(to)} /> : <i>no doors</i>;
  };
  const box = document.createElement('div'),
    root = rootFor(box);
  const draw = () =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, desk: () => went.push('desk') })}>
          <Home />
        </HouseIs.Provider>,
      ),
    );
  draw();
  const press = (word: string) => act(() => [...box.querySelectorAll('button')].find((b) => b.textContent === word)!.click());
  act(() => {
    account.set({ is: 'old', value: HAS, at: 1 });
    positions.set({ is: 'loading' });
  });
  press('Buy Bitcoin');
  press('Open the desk');
  expect(went).toEqual([FIRST_TRADE, 'desk']);
  // The phone has no desk, and its house answers that press with nothing.
  phone = true;
  draw();
  expect(box.textContent).not.toMatch(/the desk/);
  press('Open Markets');
  expect(went.at(-1)).toEqual({ k: 'markets' });
  phone = false;
  draw();
  press('Import from Hyperliquid');
  expect([first.visible, box.textContent]).toEqual([true, 'no doors']);
  act(() => first.leave());
  expect(box.textContent).toContain('I’m new');
  // Their own wallet waits to be opened: then there is no import, and a door says nothing of it.
  act(() => who.set(known({ as: 'person', name: 'A', blocked: null, next: { wallet: true, words: 'Open your wallet' } } as never)));
  expect(box.textContent).toContain('Open the desk');
  expect(box.textContent).not.toContain('Hyperliquid');
  act(() => account.set(known({ ...HAS, everything: '0' })));
  press('Add money');
  expect(went.at(-1)).toEqual({ k: 'add' });
  act(() => positions.set(known([{ market: 'BTC-PERP' }])));
  expect(box.textContent).toBe('no doors');
});

// Catches: a stranger whose first screen asks for a Hyperliquid address, and one who pressed Import and finds no way back to the other door.
it('a stranger has both doors, and the import behind the second one leads back to them', () => {
  const now = cell<CopyNow>(known({ at: 'none' })),
    plug = partial<Plug>({
      mode: 'practice',
      who: cell(known({ as: 'visitor' } as never)),
      copy: partial<CopyPart>({ now, clear: async () => undefined as never }),
      markets: still(known([])),
      holdings: still({ is: 'loading' }),
      orders: still({ is: 'loading' }),
      fills: still({ is: 'loading' }),
      positions: still({ is: 'loading' }),
      account: still({ is: 'loading' }),
      quote: () => still({ is: 'loading' }),
    }),
    went: unknown[] = [],
    box = document.createElement('div'),
    root = rootFor(box);
  const Home = () => {
    const first = useFirst();
    return first.imports ? <Welcome first={first} beside={null} /> : <TwoDoors first={first} go={(to) => went.push(to)} />;
  };
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, desk: () => went.push('desk') })}>
        <Home />
      </HouseIs.Provider>,
    ),
  );
  const press = (word: string) => act(() => [...box.querySelectorAll('button')].find((b) => b.textContent === word)!.click());
  expect(box.textContent).not.toContain('Skip');
  press('Buy Bitcoin');
  press('Open the desk');
  expect(went).toEqual([FIRST_TRADE, 'desk']);
  press('Import from Hyperliquid');
  expect(box.querySelector('input')).not.toBeNull();
  press('Back');
  press('Buy Bitcoin');
  expect(went).toHaveLength(3);
  // “Use my own trades” on the desk, in Search and in a replay comes through here.
  act(() => firstLook(plug.copy!, () => went.push('home')));
  expect(went.at(-1)).toBe('home');
  expect(box.querySelector('input')).not.toBeNull();
});

// Catches: a newcomer pressed "Buy" in Markets, owned a coin without a stop loss, and no screen had said so.
it('whoever never ordered reads that a bought coin has no stop loss, and one press leads to the order that has one', () => {
  const rows = <T,>(value: T) => cell<T>(known(value)),
    account = rows(partial<Account>({ everything: '10000', hasPlacedOrder: false })),
    plug = partial<Plug>({
      mode: 'practice',
      who: rows({ as: 'person', name: 'A', blocked: null } as never),
      holdings: rows([]),
      orders: rows([]),
      fills: rows([]),
      positions: rows([]),
      account,
    }),
    went: unknown[] = [],
    box = document.createElement('div'),
    root = rootFor(box);
  const draw = (a: Partial<Asset>) =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <WithStop a={partial<Asset>(a)} go={(to) => went.push(to)} />
        </HouseIs.Provider>,
      ),
    );
  // A coin without a future has no such order, so nothing is promised.
  draw({ id: 'PURR' });
  expect(box.textContent).toBe('');
  draw({ id: 'BTC', future: 'BTC-PERP' });
  expect(box.textContent).toContain('It has no stop loss.');
  act(() => box.querySelector('button')!.click());
  expect(went).toEqual([FIRST_TRADE]);
  act(() => account.set(known(partial<Account>({ everything: '10000', hasPlacedOrder: true }))));
  expect(box.textContent).toBe('');
});
