import { formatAmount, mul, parseAmount, type Amount } from '@intafaced/money-math';
import type { ValuationPrices } from '@intafaced/contracts/valuation-prices';
import type { VenueArrival, VenueBalance, VenueFill, VenuePosition } from '../../trade';
import { PAR_ASSETS, collateralPar } from './standing';

export interface VenueMarketSides {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  kind: 'spot' | 'perpetual';
}

export interface VenueVaultEquity {
  asset: string;
  equity: string;
}

/** Everything the venue lists for one account, from the account's beginning. */
export interface VenueHistory {
  arrivals: readonly Pick<VenueArrival, 'asset' | 'amount' | 'arrivedAt'>[];
  fills: readonly VenueFill[];
  funding: readonly { asset: string; amount: string; periodAt: string }[];
  /** What left, with what the venue kept for it on top of the amount. */
  departures: readonly { asset: string; amount: string; fee: string; leftAt: string }[];
}

export interface VenueChangeRow {
  assetId: string;
  /** `null`: not known. */
  startAmount: string | null;
  endAmount: string;
  change: string | null;
  startPriceUsd: string | null;
  endPriceUsd: string | null;
  startValueUsd: string | null;
  endValueUsd: string | null;
}

export interface VenueHoldingsChange {
  from: string;
  to: string;
  rows: VenueChangeRow[];
}

interface Movement {
  at: number;
  by: Amount;
  /** The futures market this trade was in, and what it added to the position there. */
  position?: { symbol: string; by: Amount };
}

/** Per coin, the movements that once added up to its whole balance, and when. What was held before that moment can't change any more. */
export type ProvenHistory = Map<string, { at: number; movements: readonly Movement[] }>;

/** External: the last decimal Hyperliquid rounds a fee, a funding payment and a balance to: 6 for its futures dollars, 8 for the finest spot coin. */
const ROUNDED_DOLLAR = parseAmount('0.000001');
const ROUNDED_COIN = parseAmount('0.00000001');

/** Futures dollars (`USDC-PERP`) are USDC: a move between the two accounts isn't listed, and a futures fill names plain USDC. */
const coinOf = (asset: string): string => collateralPar(asset) ?? asset;

function marketSides(
  fill: VenueFill,
  markets: ReadonlyMap<string, VenueMarketSides>,
): { base: string; quote: string; kind: 'spot' | 'perpetual' } {
  const listed = markets.get(fill.symbol);
  if (listed) return { base: listed.baseAsset, quote: listed.quoteAsset, kind: listed.kind };
  const [base = fill.symbol, quote = ''] = fill.symbol.split('-');
  if (!quote || quote === 'PERP') return { base, quote: fill.feeAsset, kind: 'perpetual' };
  return { base, quote, kind: 'spot' };
}

function movementsByCoin(history: VenueHistory, markets: ReadonlyMap<string, VenueMarketSides>): Map<string, Movement[]> {
  const byCoin = new Map<string, Movement[]>();
  const move = (asset: string, at: string, by: Amount, position?: Movement['position']) => {
    if (by === 0n && !position) return;
    const movement: Movement = { at: Date.parse(at), by, ...(position ? { position } : {}) };
    const known = byCoin.get(coinOf(asset));
    if (known) known.push(movement);
    else byCoin.set(coinOf(asset), [movement]);
  };
  for (const a of history.arrivals) move(a.asset, a.arrivedAt, parseAmount(a.amount));
  for (const d of history.departures) move(d.asset, d.leftAt, -(parseAmount(d.amount) + parseAmount(d.fee)));
  for (const f of history.funding) move(f.asset, f.periodAt, parseAmount(f.amount));
  for (const fill of history.fills) {
    const { base, quote, kind } = marketSides(fill, markets);
    const qty = parseAmount(fill.amount);
    const signed = fill.side === 'buy' ? qty : -qty;
    const notional = mul(parseAmount(fill.price), qty, 'ceil');
    const paid = fill.side === 'buy' ? -notional : notional;
    if (kind === 'spot') {
      move(base, fill.filledAt, signed);
      move(quote, fill.filledAt, paid);
    } else {
      // External: a fill's own result is off by its size times what Hyperliquid rounded off the average entry price (0.2484 for 0.24838).
      // What was paid and got is exact, and is the result once the position is closed.
      move(quote, fill.filledAt, paid, { symbol: fill.symbol, by: signed });
    }
    move(fill.feeAsset, fill.filledAt, -(parseAmount(fill.venueFee) + parseAmount(fill.builderFee)));
  }
  return byCoin;
}

const total = (movements: readonly Movement[]): Amount => movements.reduce((sum, m) => sum + m.by, 0n);

function nothingButRounding(coin: string, left: Amount, movements: readonly Movement[]): boolean {
  const most = (PAR_ASSETS.has(coin) ? ROUNDED_DOLLAR : ROUNDED_COIN) * BigInt(movements.length);
  return (left < 0n ? -left : left) <= most;
}

/** What was held at `fromMs`; `null` while a futures position was open then, because its result at that moment isn't published. */
function heldAt(coin: string, movements: readonly Movement[], fromMs: number): Amount | null {
  const before = movements.filter((m) => m.at < fromMs);
  const open = new Map<string, Amount>();
  for (const { position } of before) if (position) open.set(position.symbol, (open.get(position.symbol) ?? 0n) + position.by);
  if ([...open.values()].some((size) => size !== 0n)) return null;
  const held = total(before);
  if (nothingButRounding(coin, held, before)) return 0n;
  return held < 0n ? null : held;
}

/**
 * What was held then is what the venue lists up to then. A venue leaves movements out (Hyperliquid: a move to a sub-account or a vault, a
 * withdrawal made elsewhere), so a coin's list counts only once all of it adds up to the coin's balance now. Until then it is not known.
 */
export function venueHoldingsChange(input: {
  fromIso: string;
  toIso: string;
  balances: readonly VenueBalance[];
  vaults?: readonly VenueVaultEquity[];
  /** The futures positions open now. Some venues count their result so far in the balance, others don't. */
  positions?: readonly Pick<VenuePosition, 'symbol' | 'side' | 'size' | 'markPrice' | 'unrealisedPnl'>[];
  markets: readonly VenueMarketSides[];
  history: VenueHistory;
  prices: ValuationPrices | null;
  proven?: ProvenHistory;
}): VenueHoldingsChange {
  const fromMs = Date.parse(input.fromIso);
  const proven: ProvenHistory = input.proven ?? new Map();
  const markets = new Map(input.markets.map((m) => [m.symbol, m]));

  const endByCoin = new Map<string, Amount>();
  const addEnd = (asset: string, qty: Amount) => {
    if (qty !== 0n) endByCoin.set(coinOf(asset), (endByCoin.get(coinOf(asset)) ?? 0n) + qty);
  };
  for (const b of input.balances) addEnd(b.asset, parseAmount(b.total));
  for (const v of input.vaults ?? []) addEnd(v.asset, parseAmount(v.equity));

  const open = new Map<string, { worth: Amount; result: Amount }>();
  for (const p of input.positions ?? []) {
    const coin = coinOf(markets.get(p.symbol)?.quoteAsset ?? 'USDC');
    const { worth, result } = open.get(coin) ?? { worth: 0n, result: 0n };
    const size = parseAmount(p.size);
    const now = mul(parseAmount(p.markPrice), size, 'ceil');
    open.set(coin, { worth: worth + (p.side === 'long' ? now : -now), result: result + parseAmount(p.unrealisedPnl) });
  }

  const listed = movementsByCoin(input.history, markets);
  const published = input.prices?.published ? input.prices : null;
  const priceOf = new Map((published?.prices ?? []).map((row) => [row.asset, parseAmount(row.usd)]));

  const coins = [...new Set([...endByCoin.keys(), ...listed.keys()])].sort((a, b) => a.localeCompare(b));
  const rows: VenueChangeRow[] = [];
  for (const coin of coins) {
    const end = endByCoin.get(coin) ?? 0n;
    const movements = listed.get(coin) ?? [];
    const { worth, result } = open.get(coin) ?? { worth: 0n, result: 0n };
    const left = end - total(movements) - worth;
    if (nothingButRounding(coin, left, movements) || nothingButRounding(coin, left + result, movements))
      proven.set(coin, { at: Date.parse(input.toIso), movements });
    const proof = proven.get(coin);
    const start = proof && proof.at >= fromMs ? heldAt(coin, proof.movements, fromMs) : null;
    if (start === 0n && end === 0n) continue;
    const endPrice = priceOf.get(coin) ?? null;
    const startPrice = coin === 'USDT' || coin === 'USDC' ? endPrice : null;
    rows.push({
      assetId: coin,
      startAmount: start === null ? null : formatAmount(start),
      endAmount: formatAmount(end),
      change: start === null ? null : formatAmount(end - start),
      startPriceUsd: startPrice === null ? null : formatAmount(startPrice),
      endPriceUsd: endPrice === null ? null : formatAmount(endPrice),
      startValueUsd: start === null || startPrice === null ? null : formatAmount(mul(start, startPrice)),
      endValueUsd: endPrice === null ? null : formatAmount(mul(end, endPrice)),
    });
  }

  return { from: input.fromIso, to: input.toIso, rows };
}
