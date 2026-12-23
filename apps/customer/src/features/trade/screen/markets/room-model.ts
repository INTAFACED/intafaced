import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { dec, decOrNull, ratio, str, times } from '../../../../data/decimal';
import type { AccountHolding, MarketAccount } from '../../../../shared/market-account';
import { exposure } from '../../../../shared/trace';
import type { Decimal } from './deps';
import { isPerp, type Entry } from './select';

export type AssetMove = { base: string; entry: Entry; move: bigint };

const volumeOf = (entry: Entry) => dec(entry.ticker?.quoteVolume24h) ?? -1n;
const absolute = (value: bigint) => (value < 0n ? -value : value);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function leadMarkets(entries: readonly Entry[]): Map<string, Entry> {
  const lead = new Map<string, Entry>();
  for (const entry of entries) {
    if (!entry.market.orderable) continue;
    const held = lead.get(entry.market.base);
    if (!held || volumeOf(entry) > volumeOf(held)) lead.set(entry.market.base, entry);
  }
  return lead;
}

export function assetMoves(entries: readonly Entry[]): AssetMove[] {
  const moves: AssetMove[] = [];
  for (const [base, entry] of leadMarkets(entries.filter((e) => dec(e.ticker?.changePct24h) !== null))) {
    moves.push({ base, entry, move: dec(entry.ticker?.changePct24h)! });
  }
  return moves.sort((a, b) => (a.move === b.move ? byText(a.base, b.base) : a.move > b.move ? -1 : 1));
}

export function fitMoves(moves: readonly AssetMove[], slots: number): AssetMove[] {
  if (moves.length <= slots) return [...moves];
  const rising = moves.filter((m) => m.move > 0n);
  const falling = moves.filter((m) => m.move <= 0n);
  const up = Math.min(rising.length, Math.max(slots - falling.length, Math.ceil(slots / 2)));
  return [...rising.slice(0, up), ...falling.slice(falling.length - (slots - up))];
}

export type Breadth = { up: number; down: number; flat: number; unknown: number };

export function breadthOf(entries: readonly Entry[]): Breadth {
  const assets = new Set(entries.filter((e) => e.market.orderable).map((e) => e.market.base));
  const moves = assetMoves(entries);
  return {
    up: moves.filter((m) => m.move > 0n).length,
    down: moves.filter((m) => m.move < 0n).length,
    flat: moves.filter((m) => m.move === 0n).length,
    unknown: assets.size - moves.length,
  };
}

export type AssetFacts = {
  asset: string;
  holding: AccountHolding | null;
  positions: readonly VenuePosition[];
  spot: Decimal | null;
  leveraged: Decimal | null;
  net: Decimal | null;
  distance: Decimal | null;
  spotImpact: Decimal | null;
  positionImpact: Decimal | null;
  dayImpacts: readonly (Decimal | null)[];
  impact: Decimal | null;
};

const coinOf = (symbol: string) => symbol.replace(/-PERP$/, '');
const signedSize = (p: VenuePosition) => {
  const size = dec(p.size);
  return size === null ? null : p.side === 'short' ? -size : size;
};

function dayMove(entry: Entry | undefined): bigint | null {
  const change = dec(entry?.ticker?.change24h);
  if (change !== null) return change;
  const last = dec(entry?.ticker?.last),
    open = dec(entry?.ticker?.open24h);
  return last === null || open === null ? null : last - open;
}

export function accountFacts(account: MarketAccount, entries: readonly Entry[]): Map<string, AssetFacts> {
  const perps = new Map(entries.filter(isPerp).map((e) => [e.market.symbol, e]));
  const byCoin = new Map<string, VenuePosition[]>();
  for (const p of account.positions ?? []) byCoin.set(coinOf(p.symbol), [...(byCoin.get(coinOf(p.symbol)) ?? []), p]);
  const held = new Map(account.holdings.map((h) => [h.asset, h]));
  const assets = new Set([...held.keys(), ...byCoin.keys()]);
  const facts = new Map<string, AssetFacts>();
  for (const asset of assets) {
    const holding = held.get(asset) ?? null;
    const positions = byCoin.get(asset) ?? [];
    const risk = exposure(holding ? holding.usdValue : account.complete ? '0' : null, account.positions === null ? null : positions);
    let moved: bigint | null = account.positions === null ? null : 0n;
    const dayImpacts: (Decimal | null)[] = [];
    for (const p of positions) {
      const size = signedSize(p),
        move = dayMove(perps.get(p.symbol));
      const own = size === null || move === null ? null : times(size, move);
      moved = moved === null || own === null ? null : moved + own;
      dayImpacts.push(decOrNull(own));
    }
    const spotImpact = holding ? holding.usdChange24h : account.complete ? '0' : null;
    const spotMove = dec(spotImpact);
    facts.set(asset, {
      asset,
      holding,
      positions,
      spot: risk.spot,
      leveraged: risk.leveraged,
      net: risk.net,
      distance: risk.distance,
      spotImpact,
      positionImpact: decOrNull(moved),
      dayImpacts,
      impact: spotMove === null || moved === null ? null : str(spotMove + moved),
    });
  }
  return facts;
}

export function rankedImpact(facts: ReadonlyMap<string, AssetFacts>): AssetFacts[] {
  return [...facts.values()]
    .filter((f) => dec(f.impact) !== null && dec(f.impact) !== 0n)
    .sort((a, b) => {
      const x = absolute(dec(a.impact)!),
        y = absolute(dec(b.impact)!);
      return x === y ? byText(a.asset, b.asset) : x > y ? -1 : 1;
    });
}

export function sumOf(values: readonly (Decimal | null)[]): Decimal | null {
  let total = 0n;
  for (const value of values) {
    const v = dec(value);
    if (v === null) return null;
    total += v;
  }
  return str(total);
}

export type Nearest = { position: VenuePosition; distance: Decimal | null };

export function nearestLiquidations(positions: readonly VenuePosition[] | null): Nearest[] {
  return (positions ?? [])
    .map((position) => {
      const mark = dec(position.markPrice),
        liquidation = position.liquidationPrice?.known ? dec(position.liquidationPrice.value) : null;
      const gap =
        mark === null || mark <= 0n || liquidation === null
          ? null
          : ratio(position.side === 'short' ? liquidation - mark : mark - liquidation, mark);
      return { position, distance: decOrNull(gap) };
    })
    .sort((a, b) => {
      const x = dec(a.distance),
        y = dec(b.distance);
      if (x === null || y === null) return x === y ? byText(a.position.symbol, b.position.symbol) : x === null ? 1 : -1;
      return x === y ? byText(a.position.symbol, b.position.symbol) : x < y ? -1 : 1;
    });
}

export function firstChoice(entries: readonly Entry[], facts: ReadonlyMap<string, AssetFacts>): Entry | null {
  const lead = leadMarkets(entries);
  const held = [...facts.values()]
    .filter((f) => lead.has(f.asset) && (dec(f.net) ?? 0n) !== 0n)
    .sort((a, b) => {
      const x = absolute(dec(a.net)!),
        y = absolute(dec(b.net)!);
      return x === y ? byText(a.asset, b.asset) : x > y ? -1 : 1;
    });
  if (held[0]) return lead.get(held[0].asset) ?? null;
  if (lead.has('BTC')) return lead.get('BTC')!;
  return [...lead.values()].sort((a, b) => (volumeOf(a) === volumeOf(b) ? 0 : volumeOf(a) > volumeOf(b) ? -1 : 1))[0] ?? null;
}

export function premiumOf(perp: Entry | undefined, spot: Entry | undefined): Decimal | null {
  if (!perp || !spot || perp.market.quote !== spot.market.quote) return null;
  const a = dec(perp.ticker?.last),
    b = dec(spot.ticker?.last);
  return a === null || b === null || b <= 0n ? null : decOrNull(ratio(a - b, b));
}

export function yearlyFunding(rate: Decimal | null | undefined): Decimal | null {
  const hourly = dec(rate);
  return hourly === null ? null : str(hourly * 8760n);
}

export function mostTraded(entries: readonly Entry[], count: number): Entry[] {
  return [...leadMarkets(entries).values()]
    .filter((e) => dec(e.ticker?.quoteVolume24h) !== null)
    .sort((a, b) => (volumeOf(a) === volumeOf(b) ? 0 : volumeOf(a) > volumeOf(b) ? -1 : 1))
    .slice(0, count);
}

export function fundingExtremes(entries: readonly Entry[], count: number): Entry[] {
  return entries
    .filter((e) => isPerp(e) && dec(e.perp?.funding1h) !== null)
    .sort((a, b) => {
      const x = absolute(dec(a.perp?.funding1h)!),
        y = absolute(dec(b.perp?.funding1h)!);
      return x === y ? byText(a.market.symbol, b.market.symbol) : x > y ? -1 : 1;
    })
    .slice(0, count);
}

export function permille(
  value: Decimal | null | undefined,
  low: Decimal | null | undefined,
  high: Decimal | null | undefined,
): string | null {
  const v = dec(value),
    lo = dec(low),
    hi = dec(high);
  if (v === null || lo === null || hi === null || hi < lo) return null;
  if (hi === lo) return '500';
  const share = ((v - lo) * 1000n) / (hi - lo);
  return String(share < 0n ? 0n : share > 1000n ? 1000n : share);
}

export function barShare(value: Decimal | null | undefined, largest: bigint): string {
  const v = dec(value);
  if (v === null || largest <= 0n) return '0';
  const share = (absolute(v) * 1000n) / largest;
  return String(share > 1000n ? 1000n : share);
}

export function largestOf(values: readonly (Decimal | null | undefined)[]): bigint {
  return values.reduce<bigint>((max, value) => {
    const v = dec(value);
    return v !== null && absolute(v) > max ? absolute(v) : max;
  }, 0n);
}
