import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket, VenuePriceBand } from '../../venue-api';
import { deskName } from '../../venue/desk-name';

const ONE = parseAmount('1');

export function takenAssets(market: VenueMarket): string[] | null {
  return market.collateral?.known ? market.collateral.value.map((c) => c.asset) : null;
}

export function clampToBand(
  price: string,
  band: Pick<VenuePriceBand, 'bandLow' | 'bandHigh'>,
  tickSize: string,
): { outside: false; adjusted: string } | { outside: true; side: 'low' | 'high'; adjusted: string } {
  const p = parseAmount(price);
  const low = parseAmount(band.bandLow);
  const high = parseAmount(band.bandHigh);
  const tick = parseAmount(tickSize);
  if (p < low) {
    const edge = tick > 0n ? ((low + tick - 1n) / tick) * tick : low;
    return { outside: true, side: 'low', adjusted: formatAmount(edge) };
  }
  if (p > high) {
    const edge = tick > 0n ? (high / tick) * tick : high;
    return { outside: true, side: 'high', adjusted: formatAmount(edge) };
  }
  return { outside: false, adjusted: formatAmount(p) };
}

export type SplitPlan =
  { splitable: true; parts: string[]; capLabel: string } | { splitable: false; reason: 'lot_above_cap'; capLabel: string };

export function planSplitOrders(
  size: string,
  price: string,
  market: Pick<VenueMarket, 'baseAsset' | 'quoteAsset' | 'lotSize' | 'maxOrderQty' | 'maxOrderNotional'>,
): SplitPlan | null {
  const qty = parseAmount(size);
  const px = parseAmount(price);
  const lot = parseAmount(market.lotSize);
  if (qty <= 0n || px <= 0n || lot <= 0n) return null;
  const maxQty = market.maxOrderQty ? parseAmount(market.maxOrderQty) : null;
  const maxNotional = market.maxOrderNotional ? parseAmount(market.maxOrderNotional) : null;
  if (maxQty === null && maxNotional === null) return null;

  const notional = (qty * px + ONE - 1n) / ONE;
  const overQty = maxQty !== null && qty > maxQty;
  const overNotional = maxNotional !== null && notional > maxNotional;
  if (!overQty && !overNotional) return null;

  const byQty = maxQty !== null ? (maxQty / lot) * lot : null;
  let byNotional: bigint | null = null;
  if (maxNotional !== null) {
    let raw = ((maxNotional * ONE) / px / lot) * lot;
    while (raw > 0n && (raw * px + ONE - 1n) / ONE > maxNotional) raw -= lot;
    byNotional = raw;
  }
  const perOrder = byQty !== null && byNotional !== null ? (byQty < byNotional ? byQty : byNotional) : (byQty ?? byNotional ?? 0n);
  const capLabel =
    overNotional && market.maxOrderNotional
      ? `${market.maxOrderNotional} ${market.quoteAsset}`
      : `${market.maxOrderQty} ${deskName(market.baseAsset)}`;

  if (perOrder <= 0n) return { splitable: false, reason: 'lot_above_cap', capLabel };

  const count = Number((qty + perOrder - 1n) / perOrder);
  const totalLots = qty / lot;
  const baseLots = totalLots / BigInt(count);
  const remainderLots = totalLots % BigInt(count);
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const partLots = baseLots + (BigInt(i) < remainderLots ? 1n : 0n);
    parts.push(formatAmount(partLots * lot));
  }
  return { splitable: true, parts, capLabel };
}
