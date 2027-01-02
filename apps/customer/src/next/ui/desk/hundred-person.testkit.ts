/** The made-up person the hundred requests are asked for: 10,000 dollars, an open trade in Ethereum, an order in Bitcoin and three closed trades. TEST figures. */
import { keeper } from '../../live/kept.ts';
import { createSay, seenNow, type SayDeps } from '../../live/say/index.ts';
import { readWait } from '../../live/waits/read.ts';
import type { Account, Change, Draft, Exit, Known, Live, Market, Order, Plug, Position, Preview, Quote, Trade, Who } from '../../plug.ts';
import type { MarketsPart } from '../../plug/markets.ts';
import type { Money } from '../../plug/money.ts';
import type { Rest } from '../../plug/rest.ts';

export const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const unread = { is: 'unknown', why: '' } as const,
  UNREAD = { read: () => unread, watch: () => () => {} };
const COINS = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', LINK: 'Chainlink', HYPE: 'Hyperliquid' } as const;
const markets = live(
  Object.entries(COINS).map(([coin, name]) =>
    partial<Market>({
      id: `${coin}-PERP`,
      base: coin,
      name,
      quote: 'USDC',
      open: true,
      closed: null,
      kind: 'perp',
      group: 'crypto',
      maxLeverage: 20,
      sizeStep: '0.001',
      priceStep: () => '0.01',
      minValue: '10',
    }),
  ),
);
const quote = partial<Quote>({ mark: '100', bid: '100', ask: '100', change24h: '0.02', volume24h: '9000', low24h: '95', high24h: '105' });
const quotes = live(Object.fromEntries(Object.keys(COINS).map((c) => [`${c}-PERP`, quote])));
/** On the chart stands Bitcoin, and what they have open is in Ethereum. */
const positions = live([
  partial<Position>({
    market: 'ETH-PERP',
    side: 'long',
    size: '10',
    entry: '98',
    mark: '100',
    value: '1000',
    profit: '20',
    margin: '200',
    leverage: '5',
    marginMode: 'cross',
    liquidation: '60',
    stop: partial<Exit>({ orderId: 's1', trigger: '92', result: null, open: null }),
    target: null,
    guardsRead: 'known',
  }),
]);
const orders = live([
  partial<Order>({
    id: 'order-one',
    market: 'BTC-PERP',
    side: 'buy',
    kind: 'limit',
    size: '1',
    filled: '0',
    price: '90',
    trigger: null,
    role: 'entry',
  }),
]);
const account = live(partial<Account>({ equity: '10000', free: '8000', everything: '12000', openProfit: '20', marginUsed: '200' }));
/** Two won and one lost: 60 and 20 against 40. */
const trades = live(
  ['60', '20', '-40'].map((result, i) =>
    partial<Trade>({
      id: `t${i}`,
      market: 'SOL-PERP',
      side: 'long',
      size: '1',
      entry: '90',
      exit: '100',
      result,
      openedAt: Date.now() - (i + 2) * 3_600_000,
      closedAt: Date.now() - (i + 1) * 3_600_000,
      ended: 'by hand',
    }),
  ),
);
const person = live<Who>({ as: 'person', name: 'ann', blocked: null });
export const deps = partial<SayDeps>({
  markets,
  quotes,
  account: live({ equity: '10000', free: '8000' }),
  positions: positions as never,
  orders: orders as never,
  holdings: live([]),
  watchlist: live([]),
  setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
  lastRisk: () => null,
});
/** What is risked decides the size; everything else is as large as it was typed. */
const preview = (d: Draft): Preview =>
  partial<Preview>({
    price: '100',
    problems: [],
    ...(d.do === 'open' && d.size.in === 'risk' ? { size: '50', value: '5000' } : { value: '50000', slippage: '25' }),
  });
const CHANGE = live(
  partial<Change>({ from: '11988', to: '12000', deposits: '0', withdrawals: '0', trading: '14', coins: '0', funding: '-1', fees: '-1' }),
);
export const plug = partial<Plug>({
  mode: 'test',
  // Questions about the account are read as on the beta. Without it a request passes here that meets another answer there.
  lines: { on: true, now: live(null), ignore: () => {}, dismiss: () => {} } as never,
  // The check of the whole account, as it finds one trade with its stop.
  walkAway: live({ walk: { is: 'go', words: 'You can go', line: '', fix: null } }) as never,
  trails: live(true),
  manyTargets: live(true),
  who: person,
  markets,
  quotes,
  quote: () => live(quote),
  book: () => live({ bids: [], asks: [] }),
  watchlist: { ...live([]), set: () => {} },
  account,
  positions,
  orders,
  dangers: live([]),
  holdings: live([]),
  trades,
  holds: live([]),
  fills: live([]),
  past: live([]),
  events: live([]),
  change: () => CHANGE,
  changeSince: () => CHANGE,
  candles: () => ({ ...live([]), older: async () => false }),
  preview,
  rest: partial<Rest>({
    rules: live({
      dayLoss: { now: null, coming: null },
      pause: { now: null, coming: null },
      count: { now: null, coming: null },
      done: null,
      today: { lost: '0', trades: 0, until: Date.now() + 36_000_00 },
      met: null,
    }) as never,
    before: () => ({ takes: [], refused: null }) as never,
    do: async () => ({ done: true }) as never,
    told: (t: string) =>
      (/withdraw/.test(t)
        ? { title: '$8,000.00 can leave now', lines: [{ words: 'From trading', amount: '8000' }], about: { kind: 'move', id: null } }
        : null) as never,
    paid: live([]),
    uncounted: () => null,
    find: () => [],
    asks: live([]),
  }),
  person: {
    settings: live({ hideAmounts: false, sounds: true }),
    me: UNREAD,
    standing: UNREAD,
    devices: UNREAD,
    security: UNREAD,
  } as never,
  replay: (() => null) as never,
  since: (() => live('12')) as never,
  real: { read: () => {} } as never,
  notes: { read: live(partial({ of: new Map(), planned: new Map(), setups: [] })) } as never,
  money: partial<Money>({
    trades,
    gaps: live([]),
    days: () =>
      live([
        partial({ at: Date.now() - 3_600_000, closed: '40', funding: '0', fees: '0', booked: '40', cents: '40', won: 2, lost: 1 }),
      ]) as never,
    activity: () => live(partial({ lines: [], sums: null, gaps: [], more: false })) as never,
    moves: live([]),
    places: live([
      partial({
        where: 'trading',
        name: 'Trading account',
        keptBy: '',
        address: null,
        value: '10000',
        mayLeave: '8000',
        stuck: [],
        read: 'known',
        at: 0,
      }),
    ]) as never,
    ways: live([]),
    people: live([]),
    statements: live([]),
    preview: () => ({ problems: [], way: null, amount: '100', fee: '1', arrives: '99', takes: 300, from: null, to: null, risk: null }),
    mayLeave: live('8000'),
    results: () => live(partial({ fees: '-3', funding: '1' })) as never,
  }),
  daily: partial<MarketsPart>({
    board: live(
      partial({
        rows: { ETH: partial({ day: '0.02', counts: true }) as never },
        groups: [{ group: 'crypto', count: 3, rose: 2, fell: 1, middle: '0.02', volume: '1' }],
      }),
    ) as never,
    assets: live([]),
    asset: () => live(null) as never,
    find: () => [],
    alerts: { ...live({ list: [] }), ways: live([]), look: () => ({ way: 'up', away: '0.1', problem: null }) } as never,
    lists: live([]) as never,
    inbox: live([]) as never,
    away: live({ since: Date.now() - 8 * 3_600_000, moved: [], told: [] }),
  }),
  whatIf: () => ({ equity: '9900', change: '-100', positions: [] }) as never,
  say: createSay(deps),
  waits: {
    ...live([]),
    look: (line: string, here: string | null) => readWait({ ...seenNow(deps)!, now: 1_000, at: preview }, line, here),
  } as never,
  kept: keeper({ read: () => 'ann', watch: () => () => {} }) as never,
});
