// @vitest-environment happy-dom
/** Each figure of what is yours says what it is of, and what it is counted from. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../base/known.ts';
import type { Exit, Holding, Plug, Position, Quote } from '../../plug.ts';
import type { Asset, Board, Facts, Figures, MarketsPart } from '../../plug/markets.ts';
import { Own } from '../glass/stage-own.tsx';
import { Moves, Yours } from './coin.tsx';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const asset = partial<Asset>({ id: 'ETH', symbol: 'ETH', name: 'Ether', main: 'ETH-USDC', markets: ['ETH-USDC'] });
const held = (where: Holding['where'], day: string): Holding =>
  partial<Holding>({ asset: 'ETH', where, amount: '0.01', value: '30', price: '3000', change24h: '0.01', day });

function facts(holdings: readonly Holding[]): (string | null | undefined)[] {
  const known = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 }),
    quote = known(partial<Quote>({}));
  const plug = partial<Plug>({
    holdings: known(holdings),
    positions: known([]),
    orders: known([]),
    trades: known([]),
    markets: known([]),
    quote: () => quote,
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Yours a={asset} rows={0} />
      </HouseIs.Provider>,
    ),
  );
  const names = [...box.querySelectorAll('.fact .name')].map((x) => x.textContent);
  act(() => root.unmount());
  return names;
}

it('names the place of what each made in 24 hours, where the coin lies in more than one', () => {
  expect(facts([held('trading', '0.08'), held('wallet', '0.02')])).toEqual([
    'Made you in 24h in trading',
    'Made you in 24h in your wallet',
  ]);
  expect(facts([held('trading', '0.08')])).toEqual(['Made you in 24h']);
});

/** Every line of an open trade as its cells, each under the heading it stands under. */
function trade(more: Partial<Position>): { heads: string[]; name: string; cells: string[] }[] {
  const known = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 }),
    quote = known(partial<Quote>({ mark: '49935' }));
  const btc = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'] });
  const plug = partial<Plug>({
    holdings: known([]),
    orders: known([]),
    trades: known([]),
    markets: known([]),
    quote: () => quote,
    quotes: known({ 'BTC-PERP': partial<Quote>({ mark: '49935' }) }),
    whatIf: () => ({ positions: [], equity: '0' }) as never,
    positions: known([
      partial<Position>({
        market: 'BTC-PERP',
        side: 'long',
        size: '0.004',
        entry: '49934',
        mark: '49935',
        value: '199.74',
        profit: '0.02',
        share: '0.001',
        leverage: '5',
        liquidation: null,
        stop: null,
        target: null,
        guardsRead: 'known',
        paid: { fees: '0.1', funding: '0' },
        carry: { amount: '-0.01', next: Date.now() + 3_600_000 } as never,
        ...more,
      }),
    ]),
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Yours a={btc} rows={0} />
      </HouseIs.Provider>,
    ),
  );
  const cells = (x: Element) => ['a', 'b', 'c'].map((k) => x.querySelector(`.n.${k}`)?.textContent ?? '');
  let heads: string[] = [];
  const lines = [];
  for (const x of box.querySelectorAll('.part, .row'))
    if (x.classList.contains('part')) heads = cells(x);
    else lines.push({ heads, name: x.querySelector('.name')?.textContent ?? '', cells: cells(x) });
  act(() => root.unmount());
  return lines;
}

// Catches: the stop loss's loss from now under "from entry", and the entry's distance under "from now" like money made (#19695); the cells are all plain text, so no type sees which heading they stand under.
it('puts no result under a wrong starting point, and a distance between prices only under "away"', () => {
  const exit = (some: Partial<Exit>): Exit => ({ orderId: 'x', trigger: '48387', result: '-6.20', open: '-6.19', ...some });
  const lines = trade({ stop: exit({ ahead: '-6.17' }), target: exit({ trigger: '52000', result: '8.10' }) }),
    line = (name: string) => lines.find((x) => x.name.startsWith(name))!;
  for (const name of ['Entry', 'Stop loss', 'Take profit']) expect(line(name).heads, name).toEqual(['at', 'result', 'away']);
  expect(line('Stop loss').name).toBe('Stop loss, from now');
  expect(line('Stop loss').cells[1]).toBe('−$6.17');
  expect(line('Take profit').name).toBe('Take profit, from entry');
  expect(line('Take profit').cells[1]).toBe('+$8.10');
  // What is no price stands under no heading for one, and says itself what it is.
  for (const name of ['So far, from entry', 'Size and worth', 'Next funding', 'Fees and funding so far'])
    expect(line(name).heads, name).toEqual(['', '', '']);
});

/** The line of the funding, on the coin's page of the computer and in the list of how it moves. */
function funding(carry: string): (string | null | undefined)[] {
  const known = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 }),
    quote = known(partial<Quote>({ mark: '6900' }));
  const index = partial<Asset>({
    id: 'SP500',
    symbol: 'SP500',
    name: 'S&P 500',
    group: 'index',
    main: 'SP500-PERP',
    markets: ['SP500-PERP'],
  });
  const plug = partial<Plug>({
    who: known({ as: 'person', name: 'TEST', blocked: null } as const),
    holdings: known([]),
    positions: known([]),
    orders: known([]),
    trades: known([]),
    markets: known([]),
    quote: () => quote,
    daily: partial<MarketsPart>({
      asset: () => known(index),
      board: known(partial<Board>({ groups: [], rows: { SP500: partial<Figures>({ carry }) } })),
      facts: () => known(partial<Facts>({ alike: [], against: [], usual: [], best: null, worst: null })),
    }),
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Own id="SP500" />
        <Moves a={index} bare />
      </HouseIs.Provider>,
    ),
  );
  const lines = [...box.querySelectorAll('.past > *, .fact')].map((x) => x.textContent).filter((x) => x?.includes('$1,000'));
  act(() => root.unmount());
  return lines;
}

// Catches: "A long of $1,000 pays +$0.32" of a market whose funding is below zero, where the long is the one being paid (#19894).
it('says that a long pays funding, or gets it, by the way that money goes', () => {
  expect(funding('-0.32')).toEqual(['A long of $1,000 getsa day+$0.32', 'A long of $1,000 gets a day+$0.32']);
  expect(funding('0.30')).toEqual(['A long of $1,000 paysa day−$0.30', 'A long of $1,000 pays a day−$0.30']);
});
