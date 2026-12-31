import { abs, add, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { leaves, mayLeave, SUB_ACCOUNTS, usd, type Leaves, type Sight } from '@intafaced/spendable';
import type { UserVenueHeldBack, UserVenuePosition } from '@intafaced/venue-contracts';
import type { AccountState, PlacedOrder } from './account.js';
import type { Market } from './engine.js';
import { BPS_PER_X } from './market.js';
import { coinOf } from './coins.js';

interface Reading {
  now: number;
  state: AccountState;
  positions: readonly UserVenuePosition[];
  /** What the exchange lets go. */
  free: Amount;
  /** What no trade and no order uses. Beside trades above 10× the exchange lets go less than that. */
  idle: Amount;
  equity: Amount;
  subAccountsInUse: number;
  market(symbol: string): Market;
  fee(m: Market): Amount | null;
}
type Account = Sight['account'];

function asOrder({ order, placedAt }: PlacedOrder): Account['orders'][number] {
  const { trigger, reduceOnly } = order;
  const role = trigger?.state === 'waiting' && reduceOnly ? trigger.role : null;
  return {
    id: order.venueClientOrderId ?? order.venueOrderId ?? '',
    coin: coinOf(order.symbol) ? order.symbol.replace('-USDC', '/USDC') : order.symbol,
    side: order.side,
    kind: !trigger ? 'limit' : role === 'stop_loss' ? 'stop' : role === 'take_profit' ? 'target' : 'unknown',
    size: order.remaining,
    price: order.price,
    trigger: trigger?.price ?? null,
    triggersLimit: Boolean(trigger) && order.type !== 'market',
    closesOnly: reduceOnly,
    placedAtMs: placedAt.getTime(),
  };
}

function accountOf({ state, positions, now, equity, subAccountsInUse }: Reading): Account {
  return {
    atMs: now,
    dollarsAtMs: now,
    terms: {
      role: 'person',
      marginMode: 'one for all',
      dollars: state.booked,
      loans: ZERO,
      fullMarkets: [],
      subAccountsInUse,
      tradingKeys: [...state.agents.values()].map((a) => ({ id: a.address, name: a.name, untilMs: a.validUntil?.getTime() ?? null })),
    },
    slicedOrders: [],
    orders: [...state.orders.values()].filter((o) => !o.order.waitsForEntry).map(asOrder),
    places: [
      {
        list: '',
        equity,
        positions: positions.map((p) => ({
          coin: p.symbol,
          side: p.side,
          size: p.size,
          value: mul(p.size, p.markPrice),
          profit: p.unrealisedPnl,
          margin: p.marginMode === 'isolated' ? add(p.margin, p.unrealisedPnl) : p.margin,
          marginOwn: p.marginMode === 'isolated',
          leverage: p.leverageBps / BPS_PER_X,
          forcedClose: p.liquidationPrice.known ? p.liquidationPrice.value : null,
        })),
      },
    ],
  };
}

const NAMES: Readonly<Record<string, UserVenueHeldBack['what']>> = {
  opens: 'order',
  works: 'order',
  old: 'unread',
  unread: 'unread',
  margin: 'unread',
};
/** What keeps the rest back, each part apart, the largest first. */
function heldBackBy({ kept, reason }: Pick<Leaves, 'kept' | 'reason'>): UserVenueHeldBack[] {
  const said = (words: string): string => words.replaceAll('-PERP', '');
  if (kept.length > 0) return kept.map(({ what, market, amount, words }) => ({ what, symbol: market, upTo: amount, words: said(words) }));
  return reason === null ? [] : [{ what: NAMES[reason.what] ?? 'trade', symbol: reason.market, upTo: null, words: said(reason.words) }];
}
const CENT = parseAmount('0.01');
/** Why less may leave than lies free (`idle`), and all of it named: what the trades still need of it stands beside what is missing for one of them. */
function whyLess(
  { positions, idle }: Reading,
  { held, amount, kept, reason }: Pick<Leaves, 'held' | 'amount' | 'kept' | 'reason'>,
): UserVenueHeldBack[] {
  const by = heldBackBy({ kept, reason });
  const shared = positions.filter(({ marginMode }) => marginMode !== 'isolated');
  if (amount === null || shared.length === 0) return by;
  // Exact, so that the sentence rounds what every screen rounds beside it ("Kept back"): once, half a cent up. Rounded before, it reads a cent more.
  const rest = sub(idle, amount);
  const about = (
    of: readonly UserVenuePosition[],
    upTo: Amount | null,
    words: (its: string, it: 'it' | 'them') => string,
  ): UserVenueHeldBack[] => {
    const [first] = of;
    if (first === undefined || rest <= CENT) return [];
    const coin = first.symbol.replace(/^[^:]*:/, '').replace('-PERP', '');
    return [
      of.length === 1
        ? { what: 'trade', symbol: first.symbol, upTo, words: words(`${coin} trade`, 'it') }
        : { what: 'trade', symbol: null, upTo, words: words(`${of.length} trades`, 'them') },
    ];
  };
  if (held === 'free') return by;
  // With less behind them the exchange would close one before its stop does.
  const early = (of: readonly UserVenuePosition[], it: 'it' | 'them'): string => {
    const stops = [...new Set(of.map(({ side }) => (side === 'long' ? 'auto-sell' : 'auto-close')))].sort().join(' or ');
    return `or the exchange could close ${it === 'it' ? 'it' : 'one'} before its ${stops} does.`;
  };
  if (held === 'trades')
    return about(
      shared,
      rest,
      (its, it) => `Your ${its} ${it === 'it' ? 'needs' : 'need'} ${usd(rest)} more behind ${it}, ${early(shared, it)}`,
    );
  const others = shared.filter(({ symbol }) => !kept.some((one) => one.what === 'trade' && one.market === symbol));
  const named = kept.reduce((all, one) => add(all, one.amount), ZERO);
  if (kept.length === 0 || rest <= named) return by;
  // How much of it each of them needs can't be told apart.
  return [
    ...by,
    ...about(others, null, (its, it) => `Your ${its} ${it === 'it' ? 'needs' : 'need'} some of it behind ${it} too, ${early(others, it)}`),
  ];
}
/** For whoever says it in one line. Null: nothing is known to say. */
const wordsOf = (by: readonly UserVenueHeldBack[]): string | null => by.map(({ words }) => words).join(' ') || null;

export interface Room {
  readonly allowed: boolean;
  /** Not there: nobody can tell, or all of it may. */
  readonly most?: Amount;
  readonly why?: string | null;
  readonly by?: readonly UserVenueHeldBack[];
}
/** `fee`: what paying it out costs; a move to an account of their own costs nothing. Read the very state being debited. No network calls or intervening writes between this judgment and the debit. */
export function withdrawalRoom(read: Reading, { out, fee: costs }: { readonly out: Amount; readonly fee: Amount }): Room | null {
  const { state, now, market, fee, free } = read;
  if (state.liquidating.size) return null;
  // The exchange knows its own owner-approved keys and separately funded strategies.
  // The debit can never touch a strategy balance. The venue has reserved unpaid hours in free.
  const known = new Set([...state.agents.values()].map((a) => a.address));
  known.add(SUB_ACCOUNTS);
  const sight: Sight = {
    account: accountOf(read),
    until: now + 86_400_000,
    known,
    look: {
      now,
      market(coin) {
        const m = market(coin);
        const rate = fee(m);
        if (rate === null) return null;
        return {
          coin,
          sizeDecimals: m.szDecimals,
          ownMarginOnly: m.onlyIsolated,
          takerRate: rate / 10000n,
          kind: null,
          money: 'USDC',
          steps: m.tiers.map((t) => ({ from: t.fromNotional, maxLeverage: t.maxLeverageBps / BPS_PER_X })),
        };
      },
      live(coin) {
        const m = market(coin);
        if (!m.fresh.prices || m.away || !m.prices) return null;
        const { mark, oracle, funding } = m.prices;
        return { mark, index: oracle, funding: funding ?? ZERO, change: null };
      },
      mark: (coin) => market(coin).prices?.mark ?? null,
    },
    pricedAt: (coin) => market(coin).prices?.at.getTime() ?? null,
    book(coin) {
      const { book, fresh } = market(coin);
      const p = state.positions.get(coin);
      if (!book || !fresh.book || !p) return null;
      const depth = (p.size > ZERO ? book.bids : book.asks).reduce((sum, l) => add(sum, l.size), ZERO);
      if (depth < abs(p.size)) return null;
      return { coin, bids: book.bids, asks: book.asks, atMs: book.at.getTime() };
    },
  };
  const way = { free, fee: costs, least: null, most: null };
  if (mayLeave(sight, way, out)) return { allowed: true };
  const answer = leaves(sight, way);
  const by = whyLess(read, answer);
  // Without `most` nobody can tell how much, and `why` says what couldn't be read.
  return { allowed: false, ...(answer.amount === null ? {} : { most: answer.amount }), why: wordsOf(by), by };
}
