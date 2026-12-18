/**
 * TRIAL ONLY, never merged. What the box knows, in memory: coins, positions, orders, balances, pins and short words.
 * Read once from the demo when the app starts, so opening the box and typing in it never waits for the network.
 * A confirmation changes this copy only. No order, signing or money endpoint is ever called.
 */
import { useSyncExternalStore } from 'react';
import { add, dec, ratio, str, sub, times, SCALE, type Scaled } from '../../data/decimal';

export type Coin = {
  coin: string;
  name: string;
  perp: string | null;
  spot: string | null;
  last: string;
  change: string | null;
  volume: string | null;
};
export type Position = {
  symbol: string;
  coin: string;
  side: 'long' | 'short';
  size: string;
  entryPrice: string;
  markPrice: string;
  unrealisedPnl: string;
  margin: string;
  leverageBps: number;
};
export type Order = { id: string; symbol: string; coin: string; side: 'buy' | 'sell'; price: string; amount: string };
export type Alert = { id: string; coin: string; price: string; when: 'above' | 'below' };
export type PinSize = 1 | 2;
export type Pin = { thing: string; size: PinSize };
export type Word = { word: string; action: string; thing: string };

export type World = {
  ready: boolean;
  coins: Coin[];
  positions: Position[];
  orders: Order[];
  /** Free to use in each account, USDC. */
  cash: { spot: string; futures: string };
  /** Coins in the Spot account. */
  held: Record<string, string>;
  /** Highest fee the demo publishes for this person, in basis points, our own fee included. Null: the demo has none. */
  feeBps: { spot: string | null; perp: string | null };
  alerts: Alert[];
  lines: Record<string, number[]>;
  /** performance.now() of the last price read. The demo stops Date, so ages come from here. */
  readAt: number;
  /** Goes up with each confirmation, so pages can read again. */
  version: number;
};

const NAMES: Record<string, string> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  HYPE: 'Hyperliquid',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  DOGE: 'Dogecoin',
  PURR: 'Purr',
};
export const coinName = (coin: string) => NAMES[coin] ?? coin;

let world: World = {
  ready: false,
  coins: [],
  positions: [],
  orders: [],
  cash: { spot: '0', futures: '0' },
  held: {},
  feeBps: { spot: null, perp: null },
  alerts: [],
  lines: {},
  readAt: 0,
  version: 0,
};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const set = (next: Partial<World>) => {
  world = { ...world, ...next };
  for (const listener of listeners) listener();
};
export const getWorld = () => world;
export const useWorld = () => useSyncExternalStore(subscribe, getWorld);
export const useWorldVersion = () => useSyncExternalStore(subscribe, () => world.version);

export const n = (value: string | null | undefined): Scaled => dec(value) ?? 0n;
export const coinOf = (coin: string) => world.coins.find((c) => c.coin === coin);
export const baseOf = (symbol: string) => symbol.replace(/-PERP$/, '').split('-')[0]!;

type Read = { json: { value?: unknown } & Record<string, unknown> };
/** Asked as if from Home, because the demo knows the whole market list only there. */
const read = async (path: string): Promise<Read['json'] | null> => {
  try {
    const answer = await plainFetch(`/api/v1/venue/${path}`, { referrer: `${location.origin}/home` });
    return answer.ok ? ((await answer.json()) as Read['json']) : null;
  } catch {
    return null;
  }
};

type RawMarket = { symbol: string; kind: string; baseAsset: string };
type RawTicker = { last: string; changePct?: string; quoteVolume?: string | null };

let rawMarkets: RawMarket[] = [];
function toCoins(tickers: Record<string, RawTicker>): Coin[] {
  const bases = [...new Set(rawMarkets.map((m) => m.baseAsset))].filter((base) => base !== 'USDC');
  return bases
    .flatMap((coin): Coin[] => {
      const perp = rawMarkets.find((m) => m.baseAsset === coin && m.kind === 'perpetual')?.symbol ?? null;
      const spot = rawMarkets.find((m) => m.baseAsset === coin && m.kind === 'spot')?.symbol ?? null;
      const ticker = tickers[perp ?? ''] ?? tickers[spot ?? ''];
      return ticker?.last
        ? [{ coin, name: coinName(coin), perp, spot, last: ticker.last, change: ticker.changePct ?? null, volume: ticker.quoteVolume ?? null }]
        : [];
    })
    .sort((a, b) => (n(b.volume) > n(a.volume) ? 1 : n(b.volume) < n(a.volume) ? -1 : 0));
}

let reading: Promise<void> | null = null;
export function readPrices(): Promise<void> {
  reading ??= (async () => {
    const tickers = await read('tickers');
    if (tickers?.value) set({ coins: toCoins(tickers.value as Record<string, RawTicker>), readAt: performance.now() });
    reading = null;
  })();
  return reading;
}

let started = false;
export async function startWorld() {
  if (started) return;
  started = true;
  const [markets, tickers, positions, orders, balances, tier, status] = await Promise.all(
    ['markets', 'tickers', 'positions', 'orders/open', 'balances', 'fee-tier', 'status'].map(read),
  );
  rawMarkets = (markets?.value as RawMarket[]) ?? [];
  const rows = (balances?.value as { asset: string; free: string }[]) ?? [];
  const free = (asset: string) => rows.find((row) => row.asset === asset)?.free ?? '0';
  type Known = { known: boolean; value?: string };
  const account = (tier?.value as { account?: Record<'spot' | 'perpetual', { takerFeeBps: Known }> } | undefined)?.account;
  const own = (status?.builder as { feeBps?: string } | undefined)?.feeBps ?? '0';
  const fee = (kind: 'spot' | 'perpetual') => {
    const taker = account?.[kind]?.takerFeeBps;
    return taker?.known && taker.value ? str(add(n(taker.value), n(own))) : null;
  };
  set({
    ready: true,
    coins: toCoins((tickers?.value as Record<string, RawTicker>) ?? {}),
    readAt: performance.now(),
    positions: ((positions?.value as Position[]) ?? []).map((p) => ({ ...p, coin: baseOf(p.symbol) })),
    orders: ((orders?.value as (Order & { venueOrderId: string; remaining: string })[]) ?? []).map((o) => ({
      id: o.venueOrderId,
      symbol: o.symbol,
      coin: baseOf(o.symbol),
      side: o.side,
      price: o.price,
      amount: o.remaining,
    })),
    cash: { spot: free('USDC'), futures: free('USDC-PERP') },
    held: Object.fromEntries(rows.filter((row) => !row.asset.startsWith('USDC') && n(row.free) > 0n).map((row) => [row.asset, row.free])),
    feeBps: { spot: fee('spot'), perp: fee('perpetual') },
  });
  for (const coin of world.coins) {
    const candles = await read(`candles?interval=1h&limit=240&symbol=${coin.perp ?? coin.spot}`);
    const closes = ((candles?.value as { closePrice: string }[]) ?? []).slice(-24).map((c) => Number.parseFloat(c.closePrice));
    if (closes.length > 1) set({ lines: { ...world.lines, [coin.coin]: closes } });
  }
}

/* ---- what a confirmation changes ---- */

const BPS = n('10000');
/** Never shown lower than it can be: rounded up to the cent. */
export function feeOn(usdc: Scaled, kind: 'spot' | 'perp'): Scaled | null {
  const bps = world.feeBps[kind];
  if (bps === null) return null;
  const exact = ratio(times(usdc, n(bps)), BPS) ?? 0n;
  const cent = SCALE / 100n;
  return ((exact + cent - 1n) / cent) * cent;
}

const confirmed = (next: Partial<World>) => set({ ...next, version: world.version + 1 });

export const apply = {
  trade(side: 'buy' | 'sell', coin: string, amount: Scaled, usdc: Scaled, fee: Scaled) {
    const now = n(world.held[coin]);
    const spot = n(world.cash.spot);
    const next = side === 'buy' ? add(now, amount) : sub(now, amount);
    const held = { ...world.held, [coin]: str(next) };
    if (next <= 0n) delete held[coin];
    confirmed({ held, cash: { ...world.cash, spot: str(side === 'buy' ? sub(sub(spot, usdc), fee) : sub(add(spot, usdc), fee)) } });
  },
  close(symbol: string, part: 'half' | 'all', freed: Scaled, fee: Scaled) {
    confirmed({
      positions: world.positions.flatMap((p) => {
        if (p.symbol !== symbol) return [p];
        if (part === 'all') return [];
        return [{ ...p, size: str(n(p.size) / 2n), unrealisedPnl: str(n(p.unrealisedPnl) / 2n), margin: str(n(p.margin) / 2n) }];
      }),
      cash: { ...world.cash, futures: str(futuresAfterClose(freed, fee)) },
    });
  },
  move(from: 'spot' | 'futures', amount: Scaled) {
    const to = from === 'spot' ? 'futures' : 'spot';
    confirmed({ cash: { ...world.cash, [from]: str(sub(n(world.cash[from]), amount)), [to]: str(add(n(world.cash[to]), amount)) } });
  },
  cancel(id: string) {
    confirmed({ orders: world.orders.filter((o) => o.id !== id) });
  },
  alert(coin: string, price: string, when: 'above' | 'below') {
    confirmed({ alerts: [...world.alerts, { id: `${coin}:${price}:${world.version}`, coin, price, when }] });
  },
};
/** The free balance already counts the open result, so closing frees the margin and costs the fee. */
export const futuresAfterClose = (freed: Scaled, fee: Scaled): Scaled => sub(add(n(world.cash.futures), freed), fee);

/* ---- the pages show the same demo state ---- */

/** Pages keep reading the demo themselves. After a confirmation their own reads are answered with this changed copy. */
const plainFetch: typeof fetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const answer = await plainFetch(input, init);
  if (world.version === 0 || !answer.ok) return answer;
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
  const name = /^\/api\/v1\/venue\/(positions|balances|orders\/open)$/.exec(path)?.[1];
  if (method !== 'GET' || !name) return answer;
  const body = (await answer.json()) as { value: Record<string, string>[] };
  const value =
    name === 'positions'
      ? body.value.flatMap((row) => {
          const p = world.positions.find((x) => x.symbol === row.symbol);
          return p ? [{ ...row, size: p.size, unrealisedPnl: p.unrealisedPnl, margin: p.margin }] : [];
        })
      : name === 'orders/open'
        ? body.value.filter((row) => world.orders.some((o) => o.id === row.venueOrderId))
        : [
            ...body.value
              .filter((row) => row.asset!.startsWith('USDC'))
              .map((row) => {
                const free = row.asset === 'USDC' ? world.cash.spot : world.cash.futures;
                const locked = row.asset === 'USDC' ? n(row.locked) : world.positions.reduce((sum, p) => add(sum, n(p.margin)), 0n);
                const out: Record<string, unknown> = { ...row, free, locked: str(locked), total: str(add(n(free), locked)) };
                if (row.lockedBy) out.lockedBy = { ...(row.lockedBy as unknown as object), margin: str(locked) };
                return out;
              }),
            ...Object.entries(world.held).map(([asset, amount]) => ({ asset, free: amount, locked: '0', total: amount })),
          ];
  return new Response(JSON.stringify({ ...body, value }), { status: answer.status, headers: { 'content-type': 'application/json' } });
};
