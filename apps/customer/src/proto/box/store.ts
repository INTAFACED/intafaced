import { useSyncExternalStore } from 'react';
import { add, dec, ratio, str, sub, times, SCALE, type Scaled } from '../../data/decimal';
import { isShown, whenShown } from './shown';
import { fullRows, rowsWanted } from './fullrows';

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
  id?: string;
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
export type Protection = { symbol: string; takeProfit: string | null; stopLoss: string | null };
export type PinSize = 1 | 2;
export type Pin = { thing: string; size: PinSize };
export type Word = { word: string; action: string; thing: string };

export type DayBars = { bars: { openAt: string; closePrice: string }[]; asOf?: string; readAt: number; test: boolean };

export type World = {
  ready: boolean;
  coins: Coin[];
  positions: Position[];
  orders: Order[];
  protections: Record<string, Protection>;
  cash: { spot: string; futures: string };
  held: Record<string, string>;
  feeBps: { spot: string | null; perp: string | null };
  alerts: Alert[];
  lines: Record<string, Scaled[]>;
  days: Record<string, DayBars>;
  readAt: number;
  version: number;
  refreshing: boolean;
  refreshFailed: boolean;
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
export const coinName = (coin: string) => NAMES[coin] ?? world.coins.find((c) => c.coin === coin)?.name ?? coin;

let world: World = {
  ready: false,
  coins: [],
  positions: [],
  orders: [],
  protections: {},
  cash: { spot: '0', futures: '0' },
  held: {},
  feeBps: { spot: null, perp: null },
  alerts: [],
  lines: {},
  days: {},
  readAt: 0,
  version: 0,
  refreshing: false,
  refreshFailed: false,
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
export const useWorld = () => useSyncExternalStore(subscribe, getWorld, getWorld);
const getVersion = () => world.version;
export const useWorldVersion = () => useSyncExternalStore(subscribe, getVersion, getVersion);

export const n = (value: string | null | undefined): Scaled => dec(value) ?? 0n;
export const coinOf = (coin: string) => world.coins.find((c) => c.coin === coin);
export const baseOf = (symbol: string) => symbol.replace(/-PERP$/, '').split('-')[0]!;

type Read = { json: { value?: unknown } & Record<string, unknown> };
export const readVenue = async (path: string): Promise<Read['json'] | null> => {
  if (!isShown()) await whenShown();
  try {
    const answer = await plainFetch(`/api/v1/venue/${path}`, { referrer: `${location.origin}/home` });
    return answer.ok ? ((await answer.json()) as Read['json']) : null;
  } catch {
    return null;
  }
};

export const READ_AGAIN_MS: readonly number[] = [1_000, 2_000, 4_000];
const rest = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
async function readAgain(path: string, missed: () => void = () => undefined): Promise<Read['json'] | null> {
  for (const ms of READ_AGAIN_MS) {
    missed();
    await rest(ms);
    const answer = await readVenue(path);
    if (answer) return answer;
  }
  return null;
}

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
        ? [
            {
              coin,
              name: coinName(coin),
              perp,
              spot,
              last: ticker.last,
              change: ticker.changePct ?? null,
              volume: ticker.quoteVolume ?? null,
            },
          ]
        : [];
    })
    .sort((a, b) => (n(b.volume) > n(a.volume) ? 1 : n(b.volume) < n(a.volume) ? -1 : 0));
}

let extraCoins: Coin[] = [];
let reading: Promise<void> | null = null;
export function readPrices(): Promise<void> {
  reading ??= (async () => {
    set({ refreshing: true });
    const tickers =
      (await readVenue('tickers')) ?? (await readAgain('tickers', () => world.coins.length > 0 && set({ refreshFailed: true })));
    const got = tickers?.value ? toCoins(tickers.value as Record<string, RawTicker>) : [];
    const nextCoins = got.length > 0 ? [...got, ...extraCoins] : got;
    if (nextCoins.length > 0) set({ coins: nextCoins, readAt: performance.now(), refreshing: false, refreshFailed: false });
    else set({ refreshing: false, refreshFailed: world.coins.length > 0 });
    reading = null;
  })();
  return reading;
}

if (typeof window !== 'undefined') {
  window.addEventListener('player:prices', (e) => {
    if (!world.ready) return;
    const now = (e as CustomEvent<Record<string, { last: string; changePct: string }>>).detail;
    set({
      coins: world.coins.map((c) => {
        const t = now[c.perp ?? ''] ?? now[c.spot ?? ''];
        return t ? { ...c, last: t.last, change: t.changePct } : c;
      }),
      readAt: performance.now(),
      refreshFailed: false,
    });
  });
}

let started = false;
export async function startWorld() {
  overlayFetch();
  if (started) return;
  started = true;
  const paths = ['markets', 'tickers', 'positions', 'orders/open', 'balances', 'fee-tier', 'status'] as const;
  const got = Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await readVenue(path)] as const))) as Record<
    (typeof paths)[number],
    Read['json'] | null
  >;
  rawMarkets = (got.markets?.value as RawMarket[]) ?? [];
  const positionsNow = () =>
    ((got.positions?.value as Position[]) ?? []).map((p) => ({ ...p, coin: baseOf(p.symbol), id: `${p.symbol}#1` }));
  const ordersNow = () =>
    ((got['orders/open']?.value as (Order & { venueOrderId: string; remaining: string })[]) ?? []).map((o) => ({
      id: o.venueOrderId,
      symbol: o.symbol,
      coin: baseOf(o.symbol),
      side: o.side,
      price: o.price,
      amount: o.remaining,
    }));
  const moneyNow = () => {
    const rows = (got.balances?.value as { asset: string; free: string }[]) ?? [];
    const free = (asset: string) => rows.find((row) => row.asset === asset)?.free ?? '0';
    return {
      cash: { spot: free('USDC'), futures: free('USDC-PERP') },
      held: Object.fromEntries(rows.filter((row) => !row.asset.startsWith('USDC') && n(row.free) > 0n).map((row) => [row.asset, row.free])),
    };
  };
  const feesNow = () => {
    type Known = { known: boolean; value?: string };
    const account = (got['fee-tier']?.value as { account?: Record<'spot' | 'perpetual', { takerFeeBps: Known }> } | undefined)?.account;
    const own = (got.status?.builder as { feeBps?: string } | undefined)?.feeBps ?? '0';
    const fee = (kind: 'spot' | 'perpetual') => {
      const taker = account?.[kind]?.takerFeeBps;
      return taker?.known && taker.value ? str(add(n(taker.value), n(own))) : null;
    };
    return { feeBps: { spot: fee('spot'), perp: fee('perpetual') } };
  };
  set({
    ready: true,
    coins: toCoins((got.tickers?.value as Record<string, RawTicker>) ?? {}),
    readAt: performance.now(),
    positions: positionsNow(),
    orders: ordersNow(),
    ...moneyNow(),
    ...feesNow(),
  });
  if (typeof location !== 'undefined' && rowsWanted(location.search)) {
    const full = fullRows(world.coins.map((c) => c.coin));
    extraCoins = full.coins;
    set({ coins: [...world.coins, ...full.coins], orders: [...world.orders, ...full.orders] });
  }
  const untouched = world.version;
  const late = async (path: (typeof paths)[number]) => {
    if (got[path]) return;
    if (path === 'tickers') return void (await readPrices());
    got[path] = await readAgain(path);
    if (!got[path]) return;
    if (path === 'markets') {
      rawMarkets = got.markets?.value as RawMarket[];
      await readPrices();
      await drawLines();
    } else if (path === 'fee-tier' || path === 'status') set(feesNow());
    else if (world.version !== untouched) return;
    else if (path === 'positions') set({ positions: positionsNow() });
    else if (path === 'orders/open') set({ orders: [...ordersNow(), ...world.orders] });
    else set(moneyNow());
  };
  void Promise.all(paths.map(late)).catch(() => undefined);
  await drawLines();
}

async function drawLines() {
  for (const coin of world.coins.filter((c) => !extraCoins.includes(c))) {
    if (world.lines[coin.coin]) continue;
    const candles = await readVenue(`candles?interval=1h&limit=240&symbol=${coin.perp ?? coin.spot}`);
    const bars = ((candles?.value as DayBars['bars']) ?? []).slice(-25);
    const closes = bars
      .slice(-24)
      .map((c) => dec(c.closePrice))
      .filter((v): v is Scaled => v !== null);
    if (closes.length > 1)
      set({
        lines: { ...world.lines, [coin.coin]: closes },
        days: {
          ...world.days,
          [coin.coin]: {
            bars,
            asOf: typeof candles?.asOf === 'string' ? candles.asOf : undefined,
            readAt: performance.now(),
            test: candles?.test === true,
          },
        },
      });
  }
}

const BPS = n('10000');
export function feeOn(usdc: Scaled, kind: 'spot' | 'perp'): Scaled | null {
  const bps = world.feeBps[kind];
  if (bps === null) return null;
  const exact = ratio(times(usdc, n(bps)), BPS) ?? 0n;
  const cent = SCALE / 100n;
  return ((exact + cent - 1n) / cent) * cent;
}

const confirmed = (next: Partial<World>) => set({ ...next, version: world.version + 1 });
export const positionId = (p: Position) => p.id ?? p.symbol;
export const demoSetPositions = (positions: Position[]) => confirmed({ positions });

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
  protect(symbol: string, takeProfit: string | null, stopLoss: string | null) {
    confirmed({
      protections: { ...world.protections, [symbol]: { symbol, takeProfit, stopLoss } },
    });
  },
  reverse(symbol: string, fee: Scaled) {
    confirmed({
      positions: world.positions.map((p) =>
        p.symbol === symbol ? { ...p, side: p.side === 'long' ? 'short' : 'long', entryPrice: p.markPrice, unrealisedPnl: '0' } : p,
      ),
      cash: { ...world.cash, futures: str(sub(n(world.cash.futures), fee)) },
    });
  },
  move(from: 'spot' | 'futures', amount: Scaled) {
    const to = from === 'spot' ? 'futures' : 'spot';
    confirmed({ cash: { ...world.cash, [from]: str(sub(n(world.cash[from]), amount)), [to]: str(add(n(world.cash[to]), amount)) } });
  },
  deposit(amount: Scaled) {
    confirmed({ cash: { ...world.cash, spot: str(add(n(world.cash.spot), amount)) } });
  },
  withdraw(amount: Scaled) {
    confirmed({ cash: { ...world.cash, spot: str(sub(n(world.cash.spot), amount)) } });
  },
  convert(from: string, to: string, give: Scaled, receive: Scaled) {
    const nextCash = { ...world.cash };
    const nextHeld = { ...world.held };
    if (from === 'USDC') nextCash.spot = str(sub(n(nextCash.spot), give));
    else {
      const left = sub(n(nextHeld[from]), give);
      if (left <= 0n) delete nextHeld[from];
      else nextHeld[from] = str(left);
    }
    if (to === 'USDC') nextCash.spot = str(add(n(nextCash.spot), receive));
    else nextHeld[to] = str(add(n(nextHeld[to]), receive));
    confirmed({ cash: nextCash, held: nextHeld });
  },
  cancel(id: string) {
    confirmed({ orders: world.orders.filter((o) => o.id !== id) });
  },
  alert(coin: string, price: string, when: 'above' | 'below') {
    confirmed({ alerts: [...world.alerts, { id: `${coin}:${price}:${world.version}`, coin, price, when }] });
  },
};
export const futuresAfterClose = (freed: Scaled, fee: Scaled): Scaled => sub(add(n(world.cash.futures), freed), fee);

type RawRow = Record<string, unknown>;
let plainFetch: typeof fetch = (input, init) => fetch(input, init);
let overlaid = false;
function overlayFetch() {
  if (overlaid || typeof window === 'undefined') return;
  overlaid = true;
  plainFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const answer = await plainFetch(input, init);
    if (world.version === 0 || !answer.ok) return answer;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
    const name = /^\/api\/v1\/venue\/(positions|balances|orders\/open)$/.exec(path)?.[1];
    if (method !== 'GET' || !name) return answer;
    const body = (await answer.json()) as { value: RawRow[] };
    const value =
      name === 'positions'
        ? body.value.flatMap((row) => {
            const p = world.positions.find((x) => x.symbol === row.symbol);
            return p
              ? [{ ...row, side: p.side, size: p.size, entryPrice: p.entryPrice, unrealisedPnl: p.unrealisedPnl, margin: p.margin }]
              : [];
          })
        : name === 'orders/open'
          ? body.value.filter((row) => world.orders.some((o) => o.id === row.venueOrderId))
          : [
              ...body.value
                .filter((row) => typeof row.asset === 'string' && row.asset.startsWith('USDC'))
                .map((row) => {
                  const free = row.asset === 'USDC' ? world.cash.spot : world.cash.futures;
                  const locked =
                    row.asset === 'USDC'
                      ? n(typeof row.locked === 'string' ? row.locked : '0')
                      : world.positions.reduce((sum, p) => add(sum, n(p.margin)), 0n);
                  const out: RawRow = { ...row, free, locked: str(locked), total: str(add(n(free), locked)) };
                  if (row.lockedBy && typeof row.lockedBy === 'object') out.lockedBy = { ...row.lockedBy, margin: str(locked) };
                  return out;
                }),
              ...Object.entries(world.held).map(([asset, amount]) => ({ asset, free: amount, locked: '0', total: amount })),
            ];
    return new Response(JSON.stringify({ ...body, value }), { status: answer.status, headers: { 'content-type': 'application/json' } });
  };
}
