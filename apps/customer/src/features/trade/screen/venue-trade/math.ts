import { venueBound } from '@intafaced/contracts/venue-price';
import { num } from '../../../../data';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueBalance } from '../../venue-api';
import type { CashOffer, ConvertPair, ConvertQuote } from '../../venue-convert-api';

export const PAY = 'USDC';
export const PERP_CASH = 'USDC-PERP';
export type TradeTab = 'buy' | 'sell' | 'convert';

const ONE = 10n ** 18n;
const WHOLE_BPS = 10_000n;

export function units(value: string | null | undefined): bigint | null {
  try {
    return value ? parseAmount(value.trim()) : null;
  } catch {
    return null;
  }
}

export const times = (a: bigint, b: bigint): bigint => (a * b) / ONE;
export const over = (a: bigint, b: bigint): bigint | null => (b > 0n ? (a * ONE) / b : null);

export function cutTo(value: string, places: number): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const kept = fraction.slice(0, places).replace(/0+$/, '');
  return kept ? `${whole}.${kept}` : whole;
}

export const placesOf = (step: string): number => (step.includes('.') ? step.split('.')[1]!.replace(/0+$/, '').length : 0);
export const cents = (value: string | null): string => (value === null ? '—' : num.exactPrice(cutTo(value, 2)));
export const shownAmount = (value: string | null, asset: string): string =>
  value === null ? '—' : asset === PAY ? cents(value) : num.coin(value);

export function roundUp(value: bigint, places: number): bigint {
  const step = 10n ** BigInt(18 - places);
  return ((value + step - 1n) / step) * step;
}

export const freeOf = (balances: readonly VenueBalance[] | null | undefined, asset: string): string | null =>
  balances ? (balances.find((b) => b.asset === asset)?.free ?? '0') : null;

/** The worst price an order is sent at, worked the way svc-trade works it (`marketProtectionBound`). */
export function protectionPrice(side: 'buy' | 'sell', best: string | null, bps: number | null, tick: string): string | null {
  const price = units(best);
  if (best === null || price === null || price <= 0n || bps === null) return null;
  const share = side === 'buy' ? WHOLE_BPS + BigInt(bps) : WHOLE_BPS - BigInt(bps);
  return venueBound(side, { moved: formatAmount((price * share) / WHOLE_BPS), reference: best, tick });
}

export type Joined = { pair: ConvertPair; side: 'buy' | 'sell'; cash: CashOffer | null };

export function joinOf(pairs: readonly ConvertPair[], cash: readonly CashOffer[], from: string, to: string): Joined | null {
  const buy = pairs.find((p) => p.quote === from && p.base === to);
  if (buy) return { pair: buy, side: 'buy', cash: null };
  const sell = pairs.find((p) => p.base === from && p.quote === to);
  if (sell) return { pair: sell, side: 'sell', cash: null };
  for (const offer of cash.filter((c) => c.asset === from)) {
    const pair = pairs.find((p) => p.quote === offer.via && p.base === to);
    if (pair) return { pair, side: 'buy', cash: offer };
  }
  return null;
}

export function reachable(pairs: readonly ConvertPair[], from: string, cash: readonly CashOffer[]): string[] {
  const via = cash.find((c) => c.asset === from)?.via;
  const list = via
    ? pairs.filter((p) => p.quote === via).map((p) => p.base)
    : pairs.flatMap((p) => (p.quote === from ? [p.base] : p.base === from ? [p.quote] : []));
  return inOrder([...new Set(list)]);
}

const FIRST = [PAY, 'BTC', 'ETH', 'SOL'];
export function inOrder(assets: readonly string[]): string[] {
  const rank = (asset: string) => (FIRST.includes(asset) ? FIRST.indexOf(asset) : FIRST.length);
  return [...assets].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** What a priced order leaves you with: its fill, less each fee taken in the coin you receive. */
export function netOf(q: ConvertQuote): string | null {
  if (!q.fill.known) return null;
  const amount = parseAmount(q.fill.amount);
  if (q.side === 'sell' && q.fill.averagePrice === null) return null;
  let net = q.side === 'buy' ? amount : times(amount, parseAmount(q.fill.averagePrice!));
  if (q.venueFee.known && q.venueFee.asset === q.to) net -= parseAmount(q.venueFee.amount);
  if (q.builderFee.kind === 'quote_asset' && q.builderFee.amount.known) net -= parseAmount(q.builderFee.amount.value);
  return net > 0n ? formatAmount(net) : '0';
}
