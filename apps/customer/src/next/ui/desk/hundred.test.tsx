// @vitest-environment happy-dom
/** A hundred requests in traders' words, typed into the desk's Search as it is: its boxes, its reader of orders and what answers are the real ones. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, Component, useState, type JSX, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { keeper } from '../../live/kept';
import { createSay, seenNow, type SayDeps } from '../../live/say/index.ts';
import { readWait } from '../../live/waits/read';
import type { Account, Change, Draft, Exit, Known, Live, Market, Order, Plug, Position, Preview, Quote, Trade, Who } from '../../plug';
import type { MarketsPart } from '../../plug/markets';
import type { Money } from '../../plug/money';
import type { Rest } from '../../plug/rest';
import { Bench, Desk, useBench } from './boxes/Boxes';
import { DeskBar } from './boxes/DeskBar';
import { searchChart } from './chart-focus';
import { Commands, useDeskReader } from './Commands';
import { Engine, Shell } from './core';
import { HUNDRED } from './hundred.testkit.ts';

vi.mock('./parts/index', async () => {
  const { KINDS } = await import('./boxes/kinds.ts');
  return {
    default: Object.entries(KINDS)
      .filter(([kind]) => kind !== 'strip')
      .map(([kind, one]) => ({ kind, ...one, first: undefined, view: () => <section data-panel={kind} /> })),
  };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const UNREAD = { read: () => ({ is: 'unknown', why: '' }) as const, watch: () => () => {} };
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
  partial<Order>({ id: 'order-one', market: 'BTC-PERP', side: 'buy', kind: 'limit', size: '1', filled: '0', price: '90', trigger: null }),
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
const deps = {
  markets,
  quotes,
  account: live({ equity: '10000', free: '8000' }),
  positions: positions as never,
  orders: orders as never,
  holdings: live([]),
  watchlist: live([]),
  setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
  lastRisk: () => null,
} as unknown as SayDeps;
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
const plug = partial<Plug>({
  mode: 'test',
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
      (/withdraw/.test(t) ? { title: '$8,000.00 can leave now', lines: [{ words: 'From trading', amount: '8000' }] } : null) as never,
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
  money: partial<Money>({
    trades,
    gaps: live([]),
    days: () =>
      live([partial({ at: Date.now() - 3_600_000, closed: '40', funding: '0', fees: '0', booked: '40', won: 2, lost: 1 })]) as never,
    activity: () => live(partial({})) as never,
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

const broke: string[] = [];
let root: Root,
  look: (text: string | null) => void = () => {};
function Opened(props: { initial: string } & ReturnType<typeof useDeskReader>) {
  const [chart] = useState(searchChart);
  return <Commands {...props} chart={chart} />;
}
function Search({ text }: { text: string | null }) {
  const reader = useDeskReader();
  return text === null ? null : <Opened key={text} initial={text} {...reader} />;
}
/** One request that breaks is one miss, and the next are still asked. */
class Alone extends Component<{ children: ReactNode }, { broke: string | null }> {
  override state = { broke: null };
  static getDerivedStateFromError = (e: Error) => ({ broke: (e.stack ?? e.message).split('\n').slice(0, 3).join(' ') });
  override render() {
    return this.state.broke === null ? this.props.children : <div className="inkbody">BROKE {this.state.broke}</div>;
  }
}
function Page(): JSX.Element {
  const [text, open] = useState<string | null>(null);
  look = open;
  const shell = {
    page: 'desk',
    market: 'BTC-PERP',
    connected: true,
    popup: (next: unknown) => next === null && open(null),
    go: () => {},
    review: () => {},
    tell: () => {},
  };
  return (
    <Engine.Provider value={plug}>
      <Shell.Provider value={shell as never}>
        <Bench>
          <DeskBar />
          <Desk />
          <Alone key={text}>
            <Search text={text} />
          </Alone>
        </Bench>
      </Shell.Provider>
    </Engine.Provider>
  );
}
beforeAll(async () => {
  // The box goes on when one of its lists breaks, and reports it here. A test has to see that.
  vi.stubGlobal('reportError', (e: Error) => broke.push((e.stack ?? e.message).split('\n').slice(0, 3).join(' ')));
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, 'hidePopover', { value() {}, configurable: true });
  HTMLElement.prototype.scrollIntoView ??= () => {};
  vi.spyOn(window, 'matchMedia').mockImplementation(() =>
    partial<MediaQueryList>({ matches: true, addEventListener() {}, removeEventListener() {} }),
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(2400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1200);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(<Page />));
  // Home's own answers come with the first question.
  await import('../glass/stage-told.ts');
});
afterAll(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
});
/** The first thing somebody reads: the heading, the row under Enter, or the answer. */
async function first(text: string): Promise<string> {
  await act(async () => look(null));
  broke.length = 0;
  await act(async () => look(text));
  if (broke[0]) return `BROKE ${broke[0]}`;
  const row = document.querySelector('.inkbody [role=option]'),
    group = document.querySelector('.inkbody [role=group]')?.getAttribute('aria-label');
  const words = (el: Element | null): string => [...(el?.children ?? [])].map((x) => x.textContent).join(' · ') || (el?.textContent ?? '');
  return (row ? `${group ?? 'Answer'}: ${words(row).replace(/^ · /, '')}` : words(document.querySelector('.inkbody')))
    .replace(/\s+/g, ' ')
    .trim();
}

it('holds a hundred of them', () => expect(Object.values(HUNDRED).flat()).toHaveLength(100));
it.each(Object.entries(HUNDRED))(
  'answers what is asked to %s, and names every miss',
  async (_, asked) => {
    const missed: string[] = [];
    for (const [typed, want] of asked) {
      const said = await first(typed);
      if (!want.test(said)) missed.push(`“${typed}” → ${said.slice(0, 170)}`);
    }
    expect(missed).toEqual([]);
    // A busy machine needs longer, and one part must never run on into the next.
  },
  60_000,
);
