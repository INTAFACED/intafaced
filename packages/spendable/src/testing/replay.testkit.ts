/**
 * The attack on "can leave trading". Made-up accounts on prices that really were, an exchange written from its documentation alone, and one question:
 * is somebody closed by force who wouldn't have been, had the money stayed? Plain numbers on purpose: it shares no line with what it tests.
 */
import type { PublicAccount, PublicOrder, PublicPosition } from '@intafaced/account-reader';
import { parseAmount } from '@intafaced/money-math';
import type { Sight, Way } from '../index.js';

/** Hour by hour: open, high, low, close. */
export type Bars = Readonly<Record<string, readonly (readonly number[])[]>>;
interface Trade {
  readonly coin: string;
  /** 1: long. -1: short. */
  readonly way: number;
  readonly size: number;
  readonly entry: number;
  readonly mark: number;
  readonly stop: number;
  readonly leverage: number;
}
export interface Made {
  readonly cash: number;
  readonly trades: readonly Trade[];
  readonly shares: boolean;
  /** The hour it stands in. */
  readonly at: number;
  /** How far past its price each stop fills, as a share. */
  readonly slip: number;
}

const MOST_LEVERAGE: Readonly<Record<string, number>> = { BTC: 40, ETH: 25, SOL: 20, HYPE: 10 };
const HOURS = 24;
const FEE = 0.0015;
const exact = (x: number) => parseAmount(x.toFixed(9));
const sum = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);

export function luckOf(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function make(bars: Bars, luck: () => number, at: number): Made {
  const between = (a: number, b: number): number => a + (b - a) * luck();
  const coins = Object.keys(bars)
    .map((coin) => ({ coin, by: luck() }))
    .sort((a, b) => a.by - b.by)
    .slice(0, 1 + Math.floor(luck() * 3));
  const cash = 10 ** between(2.5, 6);
  const total = between(0.5, 12);
  const trades = coins.map(({ coin }): Trade => {
    const mark = bars[coin]![at]![3]!;
    const way = luck() < 0.67 ? 1 : -1;
    const leverage = Math.max(1, Math.round(between(1, MOST_LEVERAGE[coin]!)));
    return {
      coin,
      way,
      mark,
      leverage,
      size: Number(((cash * total) / coins.length / mark).toFixed(6)),
      entry: Number((mark * (1 - way * between(-0.05, 0.12))).toPrecision(6)),
      stop: Number((mark * (1 - way * between(0.005, 0.09))).toPrecision(5)),
    };
  });
  const slips = [0, 0, 0, 0.01, 0.03, 0.071, 0.0999];
  return { cash, trades, shares: luck() < 0.5, at, slip: slips[Math.floor(luck() * slips.length)]! };
}

const profit = (t: Trade, price: number): number => t.way * t.size * (price - t.entry);
const kept = (t: Trade, price: number): number => (t.size * price) / MOST_LEVERAGE[t.coin]! / 2;
const worth = ({ cash, trades }: Made): number => cash + sum(trades.map((t) => profit(t, t.mark)));

/** External: what it lets go is what all is worth, less the margin of each trade, or a tenth of its value where that is more. */
export const lets = (made: Made): number =>
  Math.max(0, worth(made) - sum(made.trades.map((t) => t.size * t.mark * Math.max(1 / t.leverage, 0.1))));

/** Where the exchange closes this one while the others stand still. Null: nowhere. */
function forcedAt(made: Made, t: Trade): number | null {
  const others = sum(made.trades.filter((x) => x !== t).map((x) => kept(x, x.mark)));
  const rate = 0.5 / MOST_LEVERAGE[t.coin]!;
  // worth + way × size × (price − mark) − others = rate × size × price
  const price = (t.way * t.size * t.mark - worth(made) + others) / (t.size * (t.way - rate));
  return price > 0 ? price : null;
}

export function sightOf(made: Made): Sight {
  const now = Date.UTC(2026, 11, 4);
  const positions = made.trades.map((t): PublicPosition => {
    const forced = forcedAt(made, t);
    return {
      coin: t.coin,
      side: t.way === 1 ? 'long' : 'short',
      size: exact(t.size),
      value: exact(t.size * t.mark),
      profit: exact(profit(t, t.mark)),
      margin: exact((t.size * t.mark) / t.leverage),
      marginOwn: false,
      leverage: t.leverage,
      forcedClose: forced === null ? null : exact(forced),
    } as PublicPosition;
  });
  const orders = made.trades.map((t, i): PublicOrder => ({
    id: String(i),
    coin: t.coin,
    side: t.way === 1 ? 'sell' : 'buy',
    kind: 'stop',
    size: 0n,
    price: exact(t.stop * (1 - t.way * 0.1)),
    trigger: exact(t.stop),
    triggersLimit: false,
    closesOnly: true,
    placedAtMs: i + 1,
  }));
  const open = sum(made.trades.map((t) => profit(t, t.mark)));
  const account: PublicAccount = {
    atMs: now - 1_000,
    places: [{ list: '', equity: exact(made.shares ? open : worth(made)), positions }],
    orders,
    slicedOrders: [],
    dollarsAtMs: made.shares ? now - 1_000 : null,
    terms: {
      role: 'person',
      marginMode: made.shares ? 'one for all' : 'by list',
      tradingKeys: [],
      dollars: made.shares ? exact(made.cash) : null,
      loans: 0n,
      subAccountsInUse: 0,
      fullMarkets: [],
    },
  };
  const find = (id: string): Trade | undefined => made.trades.find(({ coin }) => coin === id);
  const live = (id: string) => {
    const t = find(id);
    return t === undefined ? null : { mark: exact(t.mark), index: exact(t.mark), funding: parseAmount('0.0000125'), change: null };
  };
  return {
    until: now + HOURS * 3_600_000,
    account,
    known: new Set(),
    pricedAt: () => now,
    look: {
      now,
      market: (id) => ({
        coin: id,
        sizeDecimals: 6,
        steps: [{ from: 0n, maxLeverage: MOST_LEVERAGE[id]! }],
        ownMarginOnly: false,
        takerRate: parseAmount('0.00045'),
        kind: null,
        money: 'USDC',
      }),
      live,
      mark: (id) => live(id)?.mark ?? null,
    },
    book: (id) => {
      const mark = find(id)!.mark;
      const levels = (way: number) => [{ price: exact(mark * (1 + way * 0.0001)), size: exact(1e12 / mark) }];
      return { coin: id, atMs: now, bids: levels(-1), asks: levels(1) };
    },
  };
}
export const wayOf = (made: Made): Way => ({
  free: exact(Math.floor(lets(made) * 100) / 100),
  fee: parseAmount('1'),
  least: null,
  most: null,
});

/**
 * What the next day did to it. Every coin goes to its worst price of the hour together, the forced close comes before a stop has paid, and a stop fills
 * at the open where the price leapt over it, and `slip` beyond that.
 */
export function after(made: Made, out: number, bars: Bars): 'forced' | 'stopped' | 'open' {
  let cash = made.cash - out;
  let open = made.trades.map((t) => ({ ...t }));
  for (let hour = made.at + 1; hour <= made.at + HOURS && open.length > 0; hour += 1) {
    const now = open.map((t) => {
      const [first, high, low] = bars[t.coin]![hour] as [number, number, number];
      const worst = t.way === 1 ? low : high;
      if (t.way === 1 ? worst > t.stop : worst < t.stop) return { t, price: worst, fills: false };
      const from = t.way === 1 ? Math.min(first, t.stop) : Math.max(first, t.stop);
      // Never beyond the last price the stop takes.
      const last = t.stop * (1 - t.way * 0.1);
      const price = from * (1 - t.way * made.slip);
      return { t, price: t.way === 1 ? Math.max(price, last) : Math.min(price, last), fills: true };
    });
    const left = cash + sum(now.map(({ t, price }) => profit(t, price)));
    if (left < sum(now.map(({ t, price }) => kept(t, price)))) return 'forced';
    for (const { t, price } of now.filter(({ fills }) => fills)) cash += profit(t, price) - FEE * t.size * price;
    open = now.filter(({ fills }) => !fills).map(({ t }) => t);
  }
  return open.length === 0 ? 'stopped' : 'open';
}
