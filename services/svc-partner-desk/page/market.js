/** Prices and candles, straight from Hyperliquid. What isn't known yet is null, and the page says so instead of drawing something. */
import { D, venue } from './service.js';

export const MARKETS = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', HYPE: 'Hyperliquid', LINK: 'Chainlink', DOGE: 'Dogecoin' };
const STEP = 900_000;
const MANY = 78;
let mids = {};
let places = null;
const drawn = new Map();
const moved = new Set();

/** The price as Hyperliquid writes it, or null. */
export const priceOf = (coin) => mids[coin] ?? null;
/** How many decimals a size in this market has, or null. */
export const placesOf = (coin) => places?.[coin] ?? null;
/** What this many dollars buy or sell now, at most one hundredth away from the price. Null while the price isn't known. */
export function orderFor({ coin, side, usd }) {
  const price = priceOf(coin),
    step = placesOf(coin);
  if (price === null || step === null) return null;
  return {
    coin,
    side,
    size: D.say(D.trim(D.per(D.of(usd || '0'), D.of(price)), step)),
    limitPrice: String(Number((Number(price) * (side === 'buy' ? 1.01 : 0.99)).toPrecision(4))),
    tif: 'Ioc',
    reduceOnly: false,
  };
}
export const candlesOf = (coin) => drawn.get(coin)?.list ?? null;
/** Calls `f` whenever something new is here. Gives back how to stop it. While nobody listens, nobody asks. */
export const onPrice = (f) => {
  moved.add(f);
  void ask();
  return () => moved.delete(f);
};
const tell = () => {
  for (const f of moved) f();
};

export async function candlesFor(coin) {
  const had = drawn.get(coin);
  if (had && Date.now() - had.at < 60_000) return;
  drawn.set(coin, { at: Date.now(), list: had?.list ?? null });
  const end = Date.now();
  const rows = await venue('/info', {
    type: 'candleSnapshot',
    req: { coin, interval: '15m', startTime: end - MANY * STEP, endTime: end },
  }).catch(() => null);
  if (!Array.isArray(rows) || rows.length < 2) return void drawn.set(coin, { at: Date.now() - 45_000, list: had?.list ?? null });
  drawn.set(coin, {
    at: Date.now(),
    list: rows.map((c) => ({ o: Number(c.o), h: Number(c.h), l: Number(c.l), c: Number(c.c), v: Number(c.v) })),
  });
  tell();
}

let asking = false;
let asked = 0;
async function ask() {
  if (asking || moved.size === 0 || document.hidden || Date.now() - asked < 3_000) return;
  asking = true;
  asked = Date.now();
  try {
    places ??= Object.fromEntries((await venue('/info', { type: 'meta' })).universe.map((m) => [m.name, m.szDecimals]));
    mids = await venue('/info', { type: 'allMids' });
    for (const [coin, { list }] of drawn) {
      const last = list?.at(-1);
      const price = Number(mids[coin]);
      if (last && price) Object.assign(last, { c: price, h: Math.max(last.h, price), l: Math.min(last.l, price) });
    }
    tell();
  } catch {
    // Asked again in a moment. What is shown stays.
  } finally {
    asking = false;
  }
}
setInterval(ask, 4_000);
