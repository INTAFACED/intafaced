import { PAR_ASSETS } from '../../../../data/derive';
import { ceilPlaces, dec, divDown, mulDown, mulUp, str, toPlaces } from './trade-math';

export function aboutValue(base: string, price: string): string | null {
  const amount = dec(base);
  const unit = dec(price);
  return amount === null || unit === null ? null : str(mulDown(amount, unit));
}

export function afterFee(base: string, fee: string | null, feeAsset: string | null, coin: string): string | null {
  if (fee === null || feeAsset !== coin) return null;
  const amount = dec(base);
  const taken = dec(fee);
  return amount === null || taken === null || taken > amount ? null : str(amount - taken);
}

export function afterQuoteFee(value: string | null, fee: string | null, feeAsset: string | null, quote: string): string | null {
  if (value === null || fee === null || feeAsset !== quote) return null;
  const amount = dec(value);
  const taken = dec(fee);
  return amount === null || taken === null || taken > amount ? null : str(amount - taken);
}

export function feeUsd(
  fee: string | null,
  feeAsset: string | null,
  baseAsset: string,
  quoteAsset: string,
  price: string | null,
): string | null {
  const taken = dec(fee);
  if (taken === null || feeAsset === null) return null;
  if (PAR_ASSETS.has(feeAsset.toUpperCase())) return str(taken);
  if (feeAsset !== baseAsset || !PAR_ASSETS.has(quoteAsset.toUpperCase())) return null;
  const unit = dec(price);
  return unit === null || unit <= 0n ? null : str(mulUp(taken, unit));
}

export interface Spread {
  bid: string;
  ask: string;
  width: string;
  ratio: string;
}

export function spreadOf(bid: string | null, ask: string | null): Spread | null {
  const low = dec(bid);
  const high = dec(ask);
  if (low === null || high === null || low <= 0n || high < low) return null;
  const width = high - low;
  const share = divDown(width * 2n, low + high);
  return share === null ? null : { bid: str(low), ask: str(high), width: str(width), ratio: str(share) };
}

export function protectedTotal(
  side: 'buy' | 'sell',
  amount: string,
  protectionPrice: string | null,
  fee?: { amount: string | null; asset: string | null; quote: string },
): string | null {
  const size = dec(amount);
  const limit = dec(protectionPrice);
  if (size === null || limit === null || limit <= 0n) return null;
  let charged = 0n;
  if (fee) {
    const taken = dec(fee.amount);
    if (taken === null || (fee.asset === null && taken > 0n)) return null;
    if (fee.asset === fee.quote) charged = taken;
  }
  if (side === 'buy') return str(ceilPlaces(mulUp(size, limit) + charged, 2));
  const net = mulDown(size, limit) - charged;
  return toPlaces(net > 0n ? net : 0n, 2);
}

export function limitFor(
  side: 'buy' | 'sell',
  amount: string,
  preview: { estimatedFee: string | null; feeAsset: string | null; protectionPrice: string | null },
  quoteAsset: string,
): string | null {
  return protectedTotal(side, amount, preview.protectionPrice, {
    amount: preview.estimatedFee,
    asset: preview.feeAsset,
    quote: quoteAsset,
  });
}

export interface CostInput {
  side: 'buy' | 'sell';
  base: string;
  price: string | null;
  baseAsset: string;
  quoteAsset: string;
  preview: { estimatedFee: string | null; feeAsset: string | null; protectionPrice: string | null } | null;
}

export interface CostRows {
  estimated: string | null;
  fee: { amount: string; asset: string | null; usd: string | null } | null;
  get: { kind: 'coin'; amount: string; afterFee: boolean } | { kind: 'money'; amount: string } | null;
  limit: string | null;
}

export function costRows(input: CostInput): CostRows {
  const { side, base, price, baseAsset, quoteAsset, preview } = input;
  const estimated = price === null ? null : aboutValue(base, price);
  const feeAmount = preview?.estimatedFee ?? null;
  const feeAsset = preview?.feeAsset ?? null;
  const fee =
    feeAmount === null ? null : { amount: feeAmount, asset: feeAsset, usd: feeUsd(feeAmount, feeAsset, baseAsset, quoteAsset, price) };
  let get: CostRows['get'] = null;
  if (preview) {
    if (side === 'buy') {
      const net = afterFee(base, feeAmount, preview.feeAsset, baseAsset);
      if (net !== null) get = { kind: 'coin', amount: net, afterFee: true };
      else if (feeAmount !== null && preview.feeAsset !== null && preview.feeAsset !== baseAsset)
        get = { kind: 'coin', amount: base, afterFee: false };
    } else if (estimated !== null) {
      const net = afterQuoteFee(estimated, feeAmount, preview.feeAsset, quoteAsset);
      if (net !== null) get = { kind: 'money', amount: net };
      else if (feeAmount !== null && preview.feeAsset !== null && preview.feeAsset !== quoteAsset)
        get = { kind: 'money', amount: estimated };
    }
  }
  return {
    estimated,
    fee,
    get,
    limit: preview ? limitFor(side, base, preview, quoteAsset) : null,
  };
}
