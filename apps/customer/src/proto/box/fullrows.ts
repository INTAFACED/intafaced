import { str, SCALE } from '../../data/decimal';
import type { Coin, Order } from './store';

export const FULL_MARKETS = 1_320;
export const FULL_ORDERS = 150;
const SEED = 20_261_219;

export const rowsWanted = (search: string) => new URLSearchParams(search).get('rows') === 'full';

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

const START = ['B', 'C', 'D', 'F', 'G', 'K', 'L', 'M', 'N', 'P', 'R', 'S', 'T', 'V', 'Z'];
const VOWEL = ['A', 'E', 'I', 'O', 'U'];
const END = ['N', 'R', 'L', 'X', 'M', 'T', 'K', 'S'];
const KIND = ['', '', ' Network', ' Protocol', ' Finance', ' Chain', ' Labs'];
const NOT_A_TICKER = new Set(['SELL', 'MOVE', 'CASH', 'SPOT', 'HALF', 'LONG', 'SWAP', 'SEND', 'LIST', 'SORT', 'MORE', 'BUY']);

const decimal = (units: bigint, places: bigint) => str((units * SCALE) / 10n ** places);

export function fullRows(taken: readonly string[]): { coins: Coin[]; orders: Order[] } {
  const next = seeded(SEED);
  const pick = <T>(list: readonly T[]) => list[next() % list.length]!;
  const seen = new Set([...taken, ...NOT_A_TICKER]);
  const coins: Coin[] = [];
  while (coins.length < FULL_MARKETS) {
    const ticker = `${pick(START)}${pick(VOWEL)}${pick(END)}${next() % 2 ? pick(VOWEL) : ''}${next() % 3 ? '' : pick(END)}`;
    if (seen.has(ticker)) continue;
    seen.add(ticker);
    const name = `${ticker[0]}${ticker.slice(1).toLowerCase()}${pick(VOWEL).toLowerCase()}${pick(KIND)}`;
    const venue = next() % 4;
    const change = BigInt(next() % 4_001) - 2_000n;
    coins.push({
      coin: ticker,
      name,
      perp: venue === 3 ? null : `${ticker}-PERP`,
      spot: venue === 2 ? null : `${ticker}-USDC`,
      last: decimal(BigInt(1 + (next() % 50_000_000)), 4n),
      change: decimal(change, 4n),
      volume: decimal(BigInt(1_000 + (next() % 900_000)), 0n),
    });
  }
  const orders: Order[] = [];
  for (let i = 0; i < FULL_ORDERS; i += 1) {
    const c = coins[next() % coins.length]!;
    orders.push({
      id: `full-${i + 1}`,
      symbol: c.perp ?? c.spot!,
      coin: c.coin,
      side: next() % 2 ? 'buy' : 'sell',
      price: c.last,
      amount: decimal(BigInt(1 + (next() % 100_000)), 2n),
    });
  }
  return { coins, orders };
}
