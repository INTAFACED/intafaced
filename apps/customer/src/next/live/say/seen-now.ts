/** What a typed line is read against: this person's account and the market, as they are now. The page has this from the start, the reader comes after it. */
import { dec, str, times, ZERO } from '../../../data/decimal';
import { buysWith, freeAt, freeIn, modeIn, type Rests, type Spendable } from '../../base/free-in';
import { isOld } from '../../base/old';
import { unreadOf } from '../../base/total';
import type { Account, Exit, Holding, Known, Live, MarketId, Market, Position, Quote, Trade } from '../../plug';
import type { Gap } from '../../plug/money';
import { ONE, type Look, type Mine } from './seen';

type Held = Pick<Position, 'market' | 'side' | 'size' | 'entry' | 'leverage' | 'marginMode' | 'margin'> & {
  readonly profit?: Position['profit'];
  readonly openedAt?: Position['openedAt'];
  readonly liquidation?: Position['liquidation'];
  readonly noLiquidation?: Position['noLiquidation'];
  readonly guardsRead?: Position['guardsRead'];
} & { readonly [role in 'stop' | 'target']: Pick<Exit, 'trigger'> | null };
type Closed = Pick<Trade, 'market' | 'side' | 'size' | 'entry' | 'openedAt' | 'closedAt' | 'said'> & Partial<Pick<Trade, 'result'>>;
/** What a line is read against: the contract's own answers, and of each only what the reader needs. */
export interface SayDeps {
  readonly markets: Live<readonly Market[]>;
  readonly quotes: Live<Readonly<Record<MarketId, Pick<Quote, 'mark' | 'bid' | 'ask'>>>>;
  readonly account: Live<Pick<Account, 'equity'> & Spendable>;
  readonly positions: Live<readonly Held[]>;
  readonly orders: Live<readonly (Rests & { readonly id?: string })[]>;
  readonly holdings: Live<readonly Pick<Holding, 'asset' | 'amount' | 'where'>[]>;
  /** What of their money couldn't be read. The list of coins is there without it, and then says nothing about what lies in trading. */
  readonly gaps?: Live<readonly Gap[]>;
  readonly watchlist: Live<readonly MarketId[]>;
  /** Recent closed trades, newest first, for "same as yesterday" / "repeat my last trade". */
  readonly trades?: Live<readonly Closed[]>;
  /** The leverage and margin a new trade there would use. Null: not read yet. */
  readonly setting: (id: MarketId) => { readonly leverageBps: number; readonly marginMode: 'cross' | 'isolated' } | null;
  /** The practice exchange counts own orders on both sides of a market. */
  readonly practice?: () => boolean;
  /** What the last trade sized by its risk could lose. */
  readonly lastRisk: () => string | null;
  /** The engine's own answer to a draft: a target in R is measured by it. */
  readonly preview?: Look['preview'];
  readonly reads?: Look['reads'];
}

const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);

const TRADES_SETTLE_KEEP_MS = 15_000;
const TRADES_WAIT_MS = 30_000;
const tradeReaders = new WeakMap<Live<readonly Closed[]>, () => void>();

/** Start reading a lazy `trades` store once on demand, lingering briefly once settled so a retry finds it warm. */
function tradesReader(trades: SayDeps['trades']): (() => void) | undefined {
  if (!trades) return undefined;
  const existing = tradeReaders.get(trades);
  if (existing) return existing;
  let stop: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    clearTimeout(timer);
    timer = undefined;
    stop?.();
    stop = null;
  };
  const schedule = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(release, ms);
    const handle: unknown = timer;
    if (typeof handle === 'object' && handle !== null && 'unref' in handle && typeof (handle as { unref?: unknown }).unref === 'function') {
      (handle as { unref: () => void }).unref();
    }
  };
  const start = () => {
    const now = trades.read();
    if (now.is === 'known' || now.is === 'old') return;
    if (!stop) {
      stop = trades.watch(() => {
        const next = trades.read();
        if (next.is === 'known' || next.is === 'old' || next.is === 'unknown') schedule(TRADES_SETTLE_KEEP_MS);
      });
    }
    const after = trades.read();
    schedule(after.is === 'known' || after.is === 'old' || after.is === 'unknown' ? TRADES_SETTLE_KEEP_MS : TRADES_WAIT_MS);
  };
  tradeReaders.set(trades, start);
  return start;
}

/** The account as the reader sees it. Without a wallet it is empty, and a line can still be read. */
function mineOf(deps: SayDeps, all: readonly Market[]): Mine {
  const read = <T>(one: Live<T>): T | null => valueOf(one.read());
  const [positions, holdings, account] = [read(deps.positions), read(deps.holdings), read(deps.account)];
  const tradesKnown = deps.trades?.read();
  const pastTrades = tradesKnown ? valueOf(tradesKnown) : null;
  const tradesWhy = tradesKnown?.is === 'unknown' ? tradesKnown.why : undefined;
  const equity = dec(account?.equity ?? null);
  const guard = (one: { trigger: string } | null) => {
    const price = dec(one?.trigger ?? null);
    return price === null ? null : { price };
  };
  return {
    pos: (positions ?? []).map((one) => {
      const size = dec(one.size) ?? ZERO;
      const profit = dec(one.profit ?? null);
      const liquidation = dec(one.liquidation ?? null);
      return {
        market: one.market,
        dir: one.side === 'long' ? 1 : -1,
        size,
        cost: times(size, dec(one.entry) ?? ZERO),
        ...(profit !== null ? { profit } : {}),
        lev: dec(one.leverage) ?? ONE,
        iso: one.marginMode === 'isolated' ? dec(one.margin) : null,
        stop: guard(one.stop),
        ...(one.guardsRead === 'unknown' || one.guardsRead === 'old' ? { stopUnread: true } : {}),
        target: guard(one.target),
        ...(liquidation !== null ? { liquidation } : one.noLiquidation ? { liquidation: null } : {}),
        ...(one.openedAt ? { since: one.openedAt } : {}),
      };
    }),
    unread: positions === null || holdings === null,
    old: isOld(deps.positions) || isOld(deps.holdings),
    coinsUnread: unreadOf((deps.gaps && read(deps.gaps)) ?? []).some((one) => one.id === 'trading'),
    coins: (holdings ?? []).flatMap((one) => {
      const amount = dec(one.amount) ?? ZERO;
      const market = one.where === 'trading' ? all.find((m) => m.kind === 'spot' && m.base === one.asset && m.quote === 'USDC') : undefined;
      return market && amount > ZERO ? [{ where: 'trading' as const, market: market.id, amount }] : [];
    }),
    ordersUnread: read(deps.orders) === null,
    beside: (holdings ?? []).reduce(
      (sum, one) => (one.where !== 'trading' && one.asset === 'USDC' ? sum + (dec(one.amount) ?? ZERO) : sum),
      ZERO,
    ),
    orders: (read(deps.orders) ?? []).map((one) => ({
      market: one.market,
      ...(one.id && one.price && one.kind === 'limit' && !one.closesOnly && !one.trigger
        ? { id: one.id, side: one.side, price: one.price, ...(one.size ? { size: one.size } : {}) }
        : {}),
    })),
    watch: read(deps.watchlist) ?? [],
    setting: (id) => {
      const one = deps.setting(id);
      return one && { lev: (BigInt(one.leverageBps) * ONE) / 10_000n, mode: one.marginMode };
    },
    lastRisk: dec(deps.lastRisk()),
    // A part of an account can only be worked out where the exchange says what all of it is worth.
    money:
      account && equity !== null
        ? {
            equity,
            cash: dec(account.free),
            free: (market, leverage, side) => {
              if (market.kind === 'spot') return dec(buysWith(account));
              const open = positions?.find((one) => one.market === market.id)?.marginMode;
              const set = deps.setting(market.id);
              const free = freeIn(account, market.id, modeIn(market, open, set?.marginMode));
              if (open || leverage === null) return dec(free);
              const from = set && str((BigInt(set.leverageBps) * ONE) / 10_000n);
              return dec(
                freeAt(free, market.id, {
                  orders: read(deps.orders),
                  set: from,
                  picked: str(leverage),
                  side,
                  adds: deps.practice?.() === true,
                }),
              );
            },
          }
        : null,
    ...(tradesWhy ? { tradesWhy } : {}),
    ...(pastTrades
      ? {
          trades: pastTrades.map((t) => ({
            market: t.market,
            dir: t.side === 'long' ? (1 as const) : (-1 as const),
            size: dec(t.size) ?? ZERO,
            entry: dec(t.entry) ?? ZERO,
            openedAt: t.openedAt,
            closedAt: t.closedAt,
            stop: dec(t.said?.stop ?? null),
            ...((result) => (result === null ? {} : { result }))(dec(t.result ?? null)),
          })),
        }
      : {}),
  };
}

/** What a line is read against right now. Null while the list of markets isn't there. */
export function seenNow(deps: SayDeps): { readonly mine: Mine; readonly look: Look; readonly all: readonly Market[] } | null {
  const all = valueOf(deps.markets.read()) ?? [];
  if (all.length === 0) return null;
  const quotes = valueOf(deps.quotes.read()) ?? {};
  const by = new Map(all.map((one) => [one.id, one]));
  const readTrades = tradesReader(deps.trades);
  const look: Look = {
    market: (id) => by.get(id) ?? null,
    mark: (id) => dec(quotes[id]?.mark ?? null),
    best: (id) => ({ bid: dec(quotes[id]?.bid ?? null), ask: dec(quotes[id]?.ask ?? null) }),
    ...(deps.preview ? { preview: deps.preview } : {}),
    ...(deps.reads ? { reads: deps.reads } : {}),
    ...(readTrades ? { readTrades } : {}),
  };
  return { mine: mineOf(deps, all), look, all };
}
