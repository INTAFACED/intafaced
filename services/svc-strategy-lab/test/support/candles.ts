import { parseAmount } from '@intafaced/money-math';
import type { Candle } from '../../src/fx.js';

/** The same numbers every time for the same seed (mulberry32). */
export function dice(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A market without memory, starting at 50,000: nothing in it can be predicted. */
export function randomCandles(seed: number, count: number, spanMs: number, startMs = 0, step = 0.004): Candle[] {
  const roll = dice(seed);
  let price = 50_000;
  return Array.from({ length: count }, (_, i) => {
    const open = price;
    let [high, low] = [open, open];
    for (let k = 0; k < 8; k += 1) {
      price *= 1 + (roll() + roll() - 1) * step;
      high = Math.max(high, price);
      low = Math.min(low, price);
    }
    const [o, h, l, c] = [open, high, low, price].map((p) => parseAmount(p.toFixed(1))) as [bigint, bigint, bigint, bigint];
    price = Number(price.toFixed(1));
    return { t: startMs + i * spanMs, o, h, l, c, v: parseAmount((100 + roll() * 900).toFixed(3)) };
  });
}
