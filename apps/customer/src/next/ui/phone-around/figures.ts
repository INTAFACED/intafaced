/**
 * The example that the three pictures tell: one account, one order and one day. It is made up, each picture says so, and nothing here ever reaches a real
 * account. Dollars are whole cents and prices whole ticks, and every sum is worked out from its parts, so whatever stands on a picture adds up.
 */

/** "12,345" */
const thousands = (n: number): string => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
/** Cents as "$1,234.56". `plus`: with its sign, as a gain or a loss. */
export function dollars(cents: number, plus = false): string {
  const a = Math.abs(cents);
  return `${cents < 0 ? '−' : plus && cents > 0 ? '+' : ''}$${thousands(Math.floor(a / 100))}.${String(a % 100).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- one account, and every price in it falling

export interface Trade {
  readonly id: string;
  readonly side: 'Long' | 'Short';
  readonly lever: number;
  /** In ticks of its own market: now, where it ends with a loss, where it ends with a gain, and where it began. */
  readonly now: number;
  readonly stop: number;
  readonly target: number;
  readonly entry: number;
  /** Its result now, and at its stop, fees included, in cents. */
  readonly open: number;
  readonly lost: number;
  readonly digits: number;
}
export const TRADES: readonly Trade[] = [
  { id: 'BTC', side: 'Long', lever: 5, now: 48172, stop: 46612, target: 50380, entry: 46998, open: 29350, lost: -10174, digits: 0 },
  { id: 'GOLD', side: 'Long', lever: 5, now: 35954, stop: 34868, target: 37673, entry: 35480, open: 5688, lost: -7721, digits: 1 },
  { id: 'NVDA', side: 'Long', lever: 5, now: 13800, stop: 13154, target: 14415, entry: 13274, open: 16306, lost: -3720, digits: 2 },
  { id: 'CL', side: 'Short', lever: 3, now: 81000, stop: 87418, target: 77011, entry: 83396, open: 9584, lost: -16088, digits: 3 },
  { id: 'SOL', side: 'Short', lever: 3, now: 58500, stop: 65936, target: 54424, entry: 63103, open: 18412, lost: -11332, digits: 3 },
];
/** What it is worth now, and how much of that is coins: those move with their price alone. */
const WORTH = 33_385_518,
  COINS = 25_728_525;
export const FALL = 0.04;

export const price = (ticks: number, digits: number): string => {
  const one = 10 ** digits;
  return thousands(Math.floor(ticks / one)) + (digits ? `.${String(ticks % one).padStart(digits, '0')}` : '');
};
/** Where a trade stands when every price has moved by this share: how far between its stop (0) and its target (1), its result, and whether it ended on the way. */
export function tradeAt(t: Trade, move: number): { at: number; result: number; ended: 'stop' | 'target' | null } {
  const way = (p: number): number => (p - t.stop) / (t.target - t.stop),
    then = way(t.now * (1 + move)),
    at = Math.min(1, Math.max(0, then)),
    was = way(t.now);
  // Between its price now and its stop the result runs in a straight line, and on to its target.
  return {
    at,
    result: Math.round(t.open + ((at - was) / was) * (t.open - t.lost)),
    ended: then <= 0 ? 'stop' : then >= 1 ? 'target' : null,
  };
}
export const began = (t: Trade): number => (t.entry - t.stop) / (t.target - t.stop);
export function accountAt(move: number): { worth: number; all: number; trades: number; coins: number; open: number } {
  const open = TRADES.reduce((sum, t) => sum + tradeAt(t, move).result, 0),
    trades = open - TRADES.reduce((sum, t) => sum + t.open, 0),
    coins = Math.round(COINS * move),
    all = trades + coins;
  return { worth: WORTH + all, all, trades, coins, open };
}

// ---------------------------------------------------------------- one order, sized by what it may lose

/** Ethereum in tenths of a dollar, its size in ten-thousandths, and the fee of 0.045% on each side. */
export const TARGET = 15_800,
  STOP_FIRST = 15_090,
  STOP_THEN = 14_920,
  LAST = 15_323,
  RISK = 10_000;
const FEE = 45,
  WHOLE = 100_000;
/** What it costs at that stop decides how large it may be. The size is cut, never rounded up, so the loss is never above what was asked. */
export function orderAt(stop: number): { size: string; loss: number; gain: number } {
  const each = (LAST - stop) * WHOLE + (LAST + stop) * FEE,
    lots = Math.floor((RISK * WHOLE * 1000) / each),
    of = (per: number): number => Math.round((lots * per) / (WHOLE * 1000));
  return {
    size: `${Math.floor(lots / 10_000)}.${String(lots % 10_000).padStart(4, '0')} ETH`,
    loss: -of(each),
    gain: of((TARGET - LAST) * WHOLE - (TARGET + LAST) * FEE),
  };
}

// ---------------------------------------------------------------- one day of the markets

export interface Mover {
  readonly id: string;
  readonly name: string;
  readonly price: string;
  /** In hundredths of a percent. */ readonly move: number;
  /** Against a usual day, in tenths. */ readonly times: number;
}
/** The one that went furthest against its own usual day first. */
export const DAY: readonly Mover[] = [
  { id: 'GOLD', name: 'Gold', price: '3,595.4', move: -139, times: 36 },
  { id: 'NVDA', name: 'NVIDIA', price: '138.00', move: -271, times: 29 },
  { id: 'BTC', name: 'Bitcoin', price: '48,172', move: -322, times: 28 },
  { id: 'CL', name: 'US Oil', price: '81.000', move: 255, times: 26 },
  { id: 'ETH', name: 'Ethereum', price: '1,532.3', move: -403, times: 24 },
  { id: 'TSLA', name: 'Tesla', price: '385.18', move: 432, times: 23 },
  { id: 'SOL', name: 'Solana', price: '58.500', move: -293, times: 22 },
  { id: 'SILVER', name: 'Silver', price: '41.656', move: -260, times: 21 },
];
export const ROSE = 53,
  FELL = 63;
export const percent = (hundredths: number): string => {
  const a = Math.abs(hundredths);
  return `${hundredths < 0 ? '−' : '+'}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}%`;
};
export const times = (tenths: number): string => `${Math.floor(tenths / 10)}.${tenths % 10}×`;
/** Whatever fell, the furthest first, as the list stands under "Down". */
export const DOWN: readonly Mover[] = DAY.filter((m) => m.move < 0).sort((a, b) => a.move - b.move);
export const FURTHEST: readonly Mover[] = [...DAY].sort((a, b) => Math.abs(b.move) - Math.abs(a.move)).slice(0, 3);
