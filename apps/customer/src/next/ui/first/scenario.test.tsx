// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it } from 'vitest';
import { add, mul, sub } from '../../base/dec.ts';
import type { Account, Dec, Holding, Known, Live, Market, Order, Owned, Plug, Position, Quote } from '../../plug.ts';
import { alsoOf } from '../../base/also.ts';
import type { AloneRun } from '../../plug/alone.ts';
import type { Also } from '../../plug/also.ts';
import type { Copied } from '../../plug/copy.ts';
import type { Gap } from '../../plug/money.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { cash } from '../columns/figure.ts';
import type { Times } from '../columns/times.tsx';
import { askedMove } from '../glass/if-asked.ts';
import { Line } from '../sheet/moment.ts';
import { uncountedWords } from '../sheet/rows.ts';
import { Finding, ReadLine } from './book.tsx';
import { FirstHome, Reading } from './reading.tsx';
import { PriceTotal, Scenario, useScenario, usePriceCommand } from './scenario.tsx';
import type { First } from './entry.ts';
import { TradeRisks } from './trade-risks.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// What shows a read account comes with the first one. These tests are about what stands there then.
beforeAll(() => Reading.prefetch());
const partial = <T,>(some: Partial<T>): T => some as T;
const READ = Date.now() - 3600000;
const known = <T,>(value: T) => ({ is: 'known' as const, value, at: READ });
function cell<T>(start: ReturnType<typeof known<T>>): Live<T> {
  return { read: () => start, watch: () => () => undefined };
}
function HomePanel() {
  const s = useScenario();
  return (
    <div data-home="">
      {s ? (
        <>
          <PriceTotal />
          <span>{cash(s.result?.ends.get('BTC-PERP')?.profit, true)}</span>
        </>
      ) : (
        <span>Live $5,200</span>
      )}
    </div>
  );
}
const worth = (everything: string): Account => partial<Account>({ everything });
// A held price question used to change only the rows. The balance stayed live and the question survived a trip out of Home.
it.each([false, true])('keeps the projected total and trades together and clears the question on exit (copy %s)', (copied) => {
  const plug = partial<Plug>({
    quotes: cell(known({})),
    markets: cell(known([])),
    who: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    positions: cell(known([partial<Position>({ market: 'BTC-PERP', side: 'long', mark: '100', profit: '20', size: '10', value: '1000' })])),
    holdings: cell(known([])),
    orders: cell(known([])),
    account: cell(known(worth('5200'))),
    whatIf: () => ({
      change: '-100',
      equity: '5100',
      openProfit: '-80',
      free: null,
      positions: [{ market: 'BTC-PERP', price: '90', profit: '-80', ends: null }],
    }),
  });
  const line = new Line();
  const made = partial<Copied>({ address: null, at: READ, copied: READ, past: null });
  const first = partial<First>({
    active: copied,
    copied,
    waits: false,
    now: copied ? { at: 'copied', made, found: null, asks: null, refused: null } : { at: 'none' },
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  const home = () =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, times: { line } as Times })}>
          <FirstHome first={first}>
            <HomePanel />
          </FirstHome>
        </HouseIs.Provider>,
      ),
    );
  const ask = () => act(() => line.put({ is: 'if', move: -0.1, typed: true }, true));
  home();
  const panel = box.querySelector('[data-home]');
  expect(panel).not.toBeNull();
  ask();
  expect(box.querySelector('[data-home]')).toBe(panel);
  expect(box.querySelector('table')).toBeNull();
  expect(box.textContent).toContain('If every price falls 10%');
  expect(box.textContent).toContain('$5,100');
  expect(box.textContent).toContain('−$80');
  expect(box.textContent).not.toContain('Live');
  const back = Array.from(box.querySelectorAll('button')).find((b) => b.textContent === 'Back to now')!;
  act(() => back.click());
  expect(box.textContent).toBe('Live $5,200');
  ask();
  act(() => root.render(null));
  home();
  expect(box.textContent).toBe('Live $5,200');
  act(() => root.unmount());
});

it('ends a held question before review and closes an unpinned question with one press', () => {
  const line = new Line();
  const box = document.createElement('div'),
    root = createRoot(box);
  let closed = 0;
  function Command({ move, home }: { move: number | null; home: boolean }) {
    const stays = usePriceCommand(line, move === null ? null : { move }, home, () => {
      closed += 1;
    });
    return (
      <button
        type="button"
        onClick={() => {
          stays.current = true;
        }}
      >
        Keep it so
      </button>
    );
  }
  const render = (move: number | null, home = true) => act(() => root.render(<Command move={move} home={home} />));
  render(-0.1);
  expect(line.moment).toEqual({ is: 'if', move: -0.1, typed: true });
  act(() => line.now());
  expect(closed).toBe(1);
  render(null);
  render(0.05);
  act(() => box.querySelector('button')!.click());
  render(null);
  expect(line.moment).toEqual({ is: 'if', move: 0.05, typed: true });
  render(null, false);
  expect(line.moment.is).toBe('now');
  render(-0.1, false);
  expect(line.moment.is).toBe('now');
  act(() => root.unmount());
});

const coin = (symbol: string, name: string): Asset =>
  partial<Asset>({ id: symbol, symbol, name, group: 'crypto', main: `${symbol}-PERP`, markets: [`${symbol}-PERP`], about: null });
const THINGS = [coin('ETH', 'Ethereum'), coin('SOL', 'Solana'), coin('BTC', 'Bitcoin'), coin('XRP', 'XRP')];
const trade = (market: string, size: Dec, mark: Dec, profit: Dec): Position =>
  partial<Position>({ market, side: 'long', size, mark, profit, value: mul(size, mark, 'half-up'), margin: '100', leverage: '5' });
const lies = (asset: string, amount: Dec, value: Dec, cents: Dec, where: Holding['where'] = 'wallet'): Holding =>
  partial<Holding>({ asset, name: asset, where, amount, value, cents, price: null });
const TRADES = [trade('ETH-PERP', '2', '1500.33', '10.004'), trade('SOL-PERP', '10', '60', '-3.335')];
const OWNED = [
  lies('ETH', '0.5', '750.165', '750.17'),
  lies('BTC', '0.01', '500.005', '500'),
  lies('USDC', '1000', '1000', '1000', 'trading'),
];
const LISTED = THINGS.map((a) =>
  partial<Market>({
    id: a.main,
    base: a.symbol,
    name: a.name,
    quote: 'USDC',
    kind: 'perp',
    group: 'crypto',
    open: true,
    priceStep: () => '0.01',
  }),
);
/** One long in ETH and one in SOL; 0.5 ETH, a little BTC and dollars are owned. Only what is named moves at the exchange. */
const mixed = partial<Plug>({
  quotes: cell(known({})),
  quote: () => cell(known(partial<Quote>({ mark: '100' }))),
  markets: cell(known(LISTED)),
  who: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
  positions: cell(known(TRADES)),
  holdings: cell(known(OWNED)),
  orders: cell(known([])),
  account: cell(known(partial<Account>({ everything: '2250.17', openProfit: '6.669' }))),
  daily: partial<MarketsPart>({
    assets: cell(known(THINGS)),
    asset: (id) => cell(known(THINGS.find((a) => a.id === id || a.main === id)!)),
  }),
  whatIf: (prices) => {
    const there = TRADES.map((p) => ({
      market: p.market,
      price: prices[p.market] ?? p.mark,
      profit: add(p.profit, mul(p.size, sub(prices[p.market] ?? p.mark, p.mark), 'half-up')),
      ends: null,
    }));
    const change = sub(add(...there.map((x) => x.profit)), add(...TRADES.map((p) => p.profit)));
    return { change, equity: null, openProfit: '0', free: null, positions: there };
  },
});

// Catches: "What if ethereum rises 5%" leading away to the coin instead of being answered on Home, or an answer in which another coin moves, or whose
// parts don't come to the total.
it('answers what one price does on Home itself, and leaves everything else as it stands', () => {
  let seen: ReturnType<typeof useScenario> = null;
  function See() {
    seen = useScenario();
    return seen ? <PriceTotal /> : null;
  }
  const line = new Line(),
    box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: mixed, times: { line } as Times })}>
        <FirstHome first={partial<First>({ active: false, copied: false, waits: false, now: { at: 'none' } })}>
          <See />
        </FirstHome>
      </HouseIs.Provider>,
    ),
  );
  const asked = askedMove(line.shows!, 'What if ethereum rises 5%')!;
  expect([asked.move, asked.only?.id]).toEqual([0.05, 'ETH']);
  act(() => line.put({ is: 'if', typed: true, ...asked }, true));
  expect(box.textContent).toContain('If Ethereum rises 5%');
  // 2 × 75.0165 in the trade and 37.50825 in the coin.
  expect(box.textContent).toContain('$2,437.71+$187.54Trades +$150.03Coins +$37.51');
  const { ends, coins, dollars, total, parts } = seen!.result!;
  expect([ends.get('ETH-PERP')!.change, ends.get('SOL-PERP')!.change]).toEqual([parts.trades, '0']);
  expect([cash(ends.get('SOL-PERP')!.profit), ends.get('SOL-PERP')!.price]).toEqual([cash('-3.335'), '60']);
  expect([coins.get('BTC')!.change, coins.get('BTC')!.value]).toEqual(['0', '500']);
  // What stood there, and the change beside it, make each new figure, and the rows make the total.
  expect([ends.get('ETH-PERP')!.profit, coins.get('ETH')!.value, dollars.get('trading')]).toEqual(['160.03', '787.68', '1150.03']);
  expect(add(coins.get('ETH')!.value, coins.get('BTC')!.value, dollars.get('trading')!)).toBe(total);
  act(() => root.unmount());
});

/** Something that can be read again. */
function moving<T>(start: Known<T>) {
  let now = start;
  const told = new Set<() => void>();
  return {
    read: () => now,
    watch: (f: () => void) => {
      told.add(f);
      return () => void told.delete(f);
    },
    set: (next: Known<T>) => {
      now = next;
      for (const f of told) f();
    },
  };
}
const idea = (holds: AloneRun['holds']) =>
  known(alsoOf({ runs: known([partial<AloneRun>({ id: 'i', coin: 'BTC', state: 'running', holds, made: null })]) }));

// Catches: "Reading your prices and trades…" for ever beside a chart that says what an idea holds can't be read (beta, 31 Dec 2026).
it.each([false, true])('says what the chart says when there is no answer, and that it reads only while it does (phone %s)', (phone) => {
  const also = moving<Also>({ is: 'loading' }),
    quotes = moving<Readonly<Record<string, Quote>>>({ is: 'loading' }),
    orders = moving<readonly Order[]>(known([])),
    account = moving<Account>(known(partial<Account>({ everything: '2250.17', openProfit: '6.669' }))),
    gaps = moving<readonly Gap[]>(known([]));
  const plug = { ...mixed, also, quotes, orders, account, money: partial<NonNullable<Plug['money']>>({ gaps, places: cell(known([])) }) };
  const line = new Line(),
    box = document.createElement('div'),
    root = createRoot(box);
  const Shows = () => (useScenario() ? <PriceTotal phone={phone} /> : null);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, times: { line } as Times })}>
        <FirstHome first={partial<First>({ active: false, copied: false, waits: false, now: { at: 'none' } })}>
          <Shows />
        </FirstHome>
      </HouseIs.Provider>,
    ),
  );
  const stands = () => [box.querySelector('strong')!.textContent, box.querySelector('.price-total > p')!.textContent];
  const READS = ['…', 'Reading your prices and trades…'];
  const HELD = [{ side: 'long' as const, size: '0.1', coin: 'BTC', stop: null }];
  for (const ask of [{ move: -0.1 }, { move: -0.1, only: THINGS[0]! }]) {
    act(() => also.set({ is: 'loading' }));
    act(() => line.put({ is: 'if', typed: true, ...ask }, true));
    expect(stands()).toEqual(READS);
    for (const dark of [idea(null), { is: 'unknown' as const, why: '' }]) {
      act(() => also.set(dark));
      expect(stands()).toEqual(['Not known', uncountedWords(plug)]);
      expect(stands()[1]).toBe('What your ideas hold can’t be read right now, so this isn’t known.');
    }
  }
  // Its price comes last, and the answer with it.
  act(() => also.set(idea(HELD)));
  expect(stands()).toEqual(READS);
  act(() => quotes.set(known({ 'BTC-PERP': partial<Quote>({ mark: '50000' }) })));
  expect(stands()[0]).toMatch(/^\$/);
  // What the chart does without: an order that is read, or can't be, and a total that waits for another place or has a gap.
  act(() => orders.set({ is: 'loading' }));
  expect(stands()).toEqual(READS);
  act(() => orders.set({ is: 'unknown', why: '' }));
  expect(stands()).toEqual(['Not known', 'That can’t be counted right now.']);
  act(() => orders.set(known([])));
  act(() => account.set(known(partial<Account>({ openProfit: '6.669' }))));
  expect(stands()).toEqual(READS);
  act(() => gaps.set(known([partial<Gap>({ id: 'wallet', words: 'Your wallet couldn’t be read' })])));
  expect(stands()).toEqual(['Not known', 'That can’t be counted right now.']);
  act(() => root.unmount());
});

// Catches: Home taking a question it can't show, or one about something they have nothing in.
it('leaves every other question to its answer in words', () => {
  const is = (text: string) => askedMove(mixed, text);
  for (const text of [
    'if eth drops 5%',
    'What if my ETH falls by 5 percent?',
    'what happens if the price of ethereum goes down 5%',
    'what if eth -5%',
    // Catches: a fall that is answered as a rise, because the word for it is taken for a part of the name.
    'what if eth fell 5%',
    'what if ethereum dropped 5%?',
    'what if eth crashed 5%',
    'what if eth falls -5%',
    "what if eth's price is down 5%",
  ])
    expect([text, is(text)?.move, is(text)?.only?.id]).toEqual([text, -0.05, 'ETH']);
  expect(is('what if bitcoin rises 5%')?.only?.id).toBe('BTC');
  for (const text of ['what if everything falls 10%?', 'what if everything fell 10%', 'what if everything falls -10%'])
    expect([text, is(text)]).toEqual([text, { move: -0.1 }]);
  for (const text of [
    'what if xrp rises 5%',
    'what if eth goes to 1200',
    'what if eth falls 5',
    'what if eth falls 50%',
    'what if eth and sol fall 5%',
    'what if my eth long falls 5%',
    'buy eth if it falls 5%',
    'eth +5%',
    'what if eth falls to 5%',
    'what if eth goes to 5%',
    'what if eth swings 5%',
    'what if eth rises -5%',
    'what if eth never falls 5%',
    'what if eth funding rises 5%',
    'what if everything rises -10%',
  ])
    expect([text, is(text)]).toEqual([text, null]);
});

// Catches: a copied account telling another trade's result under a question about one price, or nothing about a coin that is only owned.
it('tells a copied account what the one price does to its trade, or to the coin alone', () => {
  const line = new Line(),
    box = document.createElement('div'),
    root = createRoot(box),
    made = partial<Copied>({ address: null, at: READ, copied: READ, past: null });
  const ask = (text: string) => act(() => line.put({ is: 'if', typed: true, ...askedMove(mixed, text)! }, true));
  ask('what if solana falls 10%');
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: { ...mixed, worth: () => cell(known([])) }, times: { line } as Times })}>
        <FirstHome
          first={partial<First>({
            active: true,
            copied: true,
            waits: false,
            now: { at: 'copied', made, found: null, asks: null, refused: null },
          })}
        >
          <ReadLine />
          <Finding />
        </FirstHome>
      </HouseIs.Provider>,
    ),
  );
  expect(box.textContent).toContain('If only SOL moves');
  expect(box.textContent).toContain('SOL5× long');
  expect(box.textContent).toContain('Loss from now $60.00');
  ask('what if bitcoin rises 10%');
  expect(box.textContent).toContain('If only BTC moves');
  expect(box.textContent).toContain('No open trade in BTC. What you own of it gains $50.00.');
  act(() => root.unmount());
});

// Catches: a coin that lies in the wallet too being told as all sold, once the stop on the part in trading was reached.
it('keeps what lies elsewhere when the stop sells the part in trading', () => {
  const spot = partial<Market>({ id: 'ETH/USDC', base: 'ETH', name: 'Ethereum', quote: 'USDC', kind: 'spot', group: 'crypto', open: true }),
    own = [
      { ...lies('ETH', '1', '1000', '1000'), price: '1000' },
      { ...lies('ETH', '2', '2000', '2000', 'trading'), price: '1000' },
      lies('USDC', '500', '500', '500', 'trading'),
    ],
    plug: Plug = {
      ...mixed,
      markets: cell(known([...LISTED, spot])),
      positions: cell(known([])),
      holdings: cell(known(own)),
      owned: cell(
        known([
          partial<Owned>({
            market: 'ETH/USDC',
            asset: 'ETH',
            size: '2',
            value: '2000',
            guards: [{ price: '950', size: '2' }],
            stopsRead: 'known',
          }),
        ]),
      ),
      account: cell(known(partial<Account>({ everything: '3500', openProfit: '0' }))),
    };
  let seen: ReturnType<typeof useScenario> = null;
  function See() {
    seen = useScenario();
    return null;
  }
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <Scenario plug={plug} ask={askedMove(plug, 'what if eth falls 10%')} back={() => undefined}>
        <See />
      </Scenario>,
    ),
  );
  const { coins, dollars, total } = seen!.result!;
  // The wallet's one falls to 900. The two in trading were sold at 950.
  expect([coins.get('ETH')!.amount, coins.get('ETH')!.value, dollars.get('trading'), total]).toEqual(['1', '900', '2400', '3300']);
  act(() => root.unmount());
});

// Catches: an order that waits counted in the figure above the trades and standing in none of their rows (#19144), or one without a price left out unsaid.
it('gives an order that opens a trade on the way a row of its own, so that the rows come to the figure above them', () => {
  function Rows() {
    const s = useScenario();
    return (
      <>
        <span data-open="">{cash(s?.result?.profit, true)}</span>
        <TradeRisks repairs={new Map()} />
      </>
    );
  }
  const home = (priced: boolean, forced = false) => {
    const held = forced ? [] : TRADES;
    const plug = partial<Plug>({
      ...mixed,
      dangers: cell(known([])),
      positions: cell(known(held.map((p) => ({ ...p, room: null, stop: null, guardsRead: 'known' as const })))),
      quotes: cell(known<Readonly<Record<string, Quote>>>(priced ? { 'XRP-PERP': partial<Quote>({ mark: '0.8085' }) } : {})),
      orders: cell(
        known([partial<Order>({ id: 'x1', market: 'XRP-PERP', side: 'buy', kind: 'limit', size: '657', filled: '0', price: '0.76' })]),
      ),
      whatIf: (prices) => {
        const there = forced ? { ...mixed.whatIf({}), change: '0', positions: [] } : mixed.whatIf(prices);
        if (!prices['XRP-PERP']) return there;
        const profit = forced ? '-12.70' : '-14.9796',
          ends = forced ? 'liquidation' : 'stop',
          met = [
            { what: 'buy', price: '0.76' },
            { what: ends, price: forced ? '0.7407' : '0.7372' },
          ] as const,
          change = add(there.change!, profit);
        return {
          ...there,
          change,
          ...(forced ? { worst: add(change, '-12.27') } : {}),
          opened: [{ market: 'XRP-PERP', profit, met, ends }],
        };
      },
    });
    const line = new Line(),
      box = document.createElement('div'),
      root = createRoot(box);
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, times: { line } as Times })}>
          <FirstHome first={partial<First>({ active: false, copied: false, waits: false, now: { at: 'none' } })}>
            <HomePanel />
            <Rows />
          </FirstHome>
        </HouseIs.Provider>,
      ),
    );
    act(() => line.put({ is: 'if', typed: true, move: -0.1 }, true));
    const words = box.textContent!,
      rows = [...box.querySelectorAll('.risk-value')].map((x) => x.textContent),
      trades = box.querySelector('[data-open]')?.textContent;
    act(() => root.unmount());
    return { words, rows, trades };
  };
  // 360.066 in the two trades, 125.017 in the coins and 14.9796 of the order: the cents of both parts come to the −$500.06 above them.
  const counted = home(true);
  expect(counted.words).toContain('−$500.06Trades −$375.04Coins −$125.02');
  expect(counted.words).toContain('$1,750.11');
  // The rows come to the trades' part, and what stands above the open trades is without the order: 6.669 − 360.066.
  expect(counted.words).toContain('Change by trade−$375.04');
  expect(counted.rows).toEqual(['−$300.06', '−$60.00', '−$14.98']);
  expect(counted.trades).toBe('−$353.40');
  // Closed by force: at which price, and what it costs if the exchange keeps the rest of its margin too (#19187). 12.70 + 12.27 + 125.02
  expect(home(true, true).words).toContain('XRP buy at 0.76, liquidation at 0.74 −$12.70At worst −$149.99');
  const without = home(false);
  expect(without.words).toContain('−$485.08');
  expect(without.words).toContain('XRP: the waiting order isn’t counted');
  expect(without.rows.at(-1)).toBe('Unknown');
});
