import { createContext, useContext } from 'react';
import { dec, num, toFixedString } from './deps';

export type ValueUnit = { code: 'USD' } | { code: 'BTC'; priceUsd: string };

export const USD_UNIT: ValueUnit = { code: 'USD' };

const BTC_DP = 8n;
const SCALE_DOWN = 10n ** (18n - BTC_DP);

function usdToBtc(usd: string | null, priceUsd: string): string | null {
  const value = dec(usd);
  const price = dec(priceUsd);
  if (value === null || price === null || price <= 0n) return null;
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const sats = (abs * 10n ** BTC_DP * 2n + price) / (price * 2n);
  return toFixedString((negative ? -sats : sats) * SCALE_DOWN, 8);
}

function valueText(unit: ValueUnit, value: string | null, usd: (value: string) => string): string | null {
  if (value === null) return null;
  if (unit.code === 'USD') return usd(value);
  const btc = usdToBtc(value, unit.priceUsd);
  return btc === null ? null : `₿${btc}`;
}

export function changeText(
  unit: ValueUnit,
  usd: string | null,
  pct: string | null,
  usdLine: (usd: string | null, pct: string | null) => string,
  pctText: (pct: string) => string,
): string {
  if (unit.code === 'USD' || usd === null) return usdLine(usd, pct);
  const btc = usdToBtc(usd, unit.priceUsd);
  if (btc === null) return usdLine(null, pct);
  const negative = btc.startsWith('-');
  const zero = /^-?0\.0+$/.test(btc);
  const amount = `${zero ? '' : negative ? '−' : '+'}₿${negative ? btc.slice(1) : btc}`;
  return pct !== null && dec(pct) !== null ? `${amount} (${pctText(pct)})` : amount;
}

export const UnitContext = createContext<ValueUnit>(USD_UNIT);

export function useValueText(): (usd: string | null) => string | null {
  const unit = useContext(UnitContext);
  return (usd) => valueText(unit, usd, num.holdingUsd);
}
