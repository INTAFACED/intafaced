import { formatAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { amt, arr, int, leverageTiersOf, marginTablesOf, messageOf, obj, str, type Json } from '@intafaced/venue-hyperliquid/public-wire';
import { coinOf } from './door.js';
import type { RealMarket, RealPrices } from './types.js';

export interface MarketPlace {
  readonly coin: string;
  readonly listed: boolean;
  /** What was traded in a day, in dollars. */
  readonly dayVolume: Amount;
}

/** One list of markets. The exchange sends prices by a market's place in it, so a delisted market keeps its place. */
export interface MarketList {
  readonly places: readonly MarketPlace[];
  /** Listed, with open interest. */
  readonly markets: readonly RealMarket[];
}

export function listOf(answer: Json, dex: RealMarket['dex'], warn: (message: string) => void): MarketList {
  const both = arr(answer, 'metaAndAssetCtxs');
  const meta = obj(both[0], 'meta');
  const ctxs = arr(both[1], 'asset contexts');
  const tables = marginTablesOf(meta.marginTables);
  const universe = arr(meta.universe, 'universe');
  if (universe.length === 0 || universe.length !== ctxs.length) throw new Error('the list of markets and its prices differ in length');
  const places: MarketPlace[] = [];
  const markets: RealMarket[] = [];
  universe.forEach((raw, at) => {
    const entry = obj(raw, 'universe[]');
    const name = str(entry.name, 'market name');
    try {
      const coin = coinOf(name);
      if (dex === null ? coin.includes(':') : !coin.startsWith(`${dex.name}:`)) throw new Error('its name belongs to another list');
      if (entry.isDelisted === true) {
        places.push({ coin, listed: false, dayVolume: ZERO });
        return;
      }
      const tiers = leverageTiersOf(entry, tables);
      if (tiers === null) throw new Error('its margin table is not known');
      const market: RealMarket = {
        coin,
        dex,
        szDecimals: int(entry.szDecimals, 'szDecimals'),
        maxLeverage: int(entry.maxLeverage, 'maxLeverage'),
        onlyIsolated: entry.onlyIsolated === true,
        marginTiers: tiers.map(({ from, maxLeverage }) => ({ from: formatAmount(from), maxLeverage })),
        deployerFeeScale: worded(entry.deployerFeeScale, 'deployerFeeScale'),
        growthMode: worded(entry.growthMode, 'growthMode'),
      };
      const ctx = obj(ctxs[at], 'asset context');
      const open = amt(ctx.openInterest, 'openInterest') > ZERO;
      places.push({ coin, listed: true, dayVolume: amt(maybe(ctx.dayNtlVlm) ?? '0', 'day volume') });
      if (open) markets.push(market);
    } catch (error) {
      places.push({ coin: name, listed: false, dayVolume: ZERO });
      warn(`market reader: ${name.slice(0, 60)} is left out: ${messageOf(error)}`);
    }
  });
  return { places, markets };
}

const worded = (value: Json | undefined, what: string): string | null => (value === undefined || value === null ? null : str(value, what));

function price(value: Json | undefined, what: string): string {
  if (amt(value, what) <= ZERO) throw new Error(`${what} is not above zero`);
  return str(value, what);
}

function maybe(value: Json | undefined): string | null {
  if (typeof value !== 'string') return null;
  try {
    amt(value, 'figure');
    return value;
  } catch {
    return null;
  }
}

/** Throws when there is no mark or oracle price. Any other figure that can't be read is null. */
export function pricesOf(coin: string, raw: Json | undefined): RealPrices {
  const ctx = obj(raw, 'asset context');
  return {
    coin,
    mark: price(ctx.markPx, 'mark price'),
    oracle: price(ctx.oraclePx, 'oracle price'),
    dayOpen: maybe(ctx.prevDayPx),
    funding: maybe(ctx.funding),
    openInterest: maybe(ctx.openInterest),
    dayBaseVolume: maybe(ctx.dayBaseVlm),
    dayVolume: maybe(ctx.dayNtlVlm),
  };
}

/** The mark in one coin's quick price, null when there is none that can be read. */
export function quickMarkOf(raw: Json): string | null {
  try {
    return price(obj(raw, 'quick price').markPx, 'mark price');
  } catch {
    return null;
  }
}
