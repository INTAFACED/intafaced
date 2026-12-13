import { fmtAmount, fmtPct, fmtPrice, fmtUsd, type TickerRow } from '../../../../data';
import { dec } from '../../../../data/decimal';
import type { DeskMarket } from './market';

const DAY_MS = 24 * 60 * 60 * 1000;

export const isUsdQuote = (quote: string): boolean => quote === 'USDT' || quote === 'USDC' || quote === 'USD';

export function dollarPrice(value: string | null, market: Pick<DeskMarket, 'quote' | 'tickSize'>): string {
  return fmtPrice(value, market.tickSize);
}

function signedPrice(change: string | null, tickSize: string): string {
  const text = fmtPrice(change, tickSize);
  const value = dec(change);
  return value !== null && value > 0n ? `+${text}` : text;
}

export function changeLine(ticker: Pick<TickerRow, 'change24h' | 'changePct24h'>, tickSize: string): string {
  if (dec(ticker.change24h) === null) return dec(ticker.changePct24h) === null ? '—' : fmtPct(ticker.changePct24h);
  const amount = signedPrice(ticker.change24h, tickSize);
  return dec(ticker.changePct24h) === null ? amount : `${amount} (${fmtPct(ticker.changePct24h)})`;
}

export function partialWindowStart(ticker: Pick<TickerRow, 'windowStart'>, nowMs: number): number | null {
  const start = ticker.windowStart;
  return start !== null && start > nowMs - DAY_MS ? start : null;
}

export function turnoverText(value: string | null, quote: string): string {
  return isUsdQuote(quote) ? fmtUsd(value, { compact: true }) : fmtAmount(value, { places: 2 });
}

export function quotePlaces(quote: string): number {
  return isUsdQuote(quote) ? 6 : 8;
}

export function placesOf(step: string): number {
  const [, fraction = ''] = step.replace(/^-/, '').split('.');
  return fraction.replace(/0+$/, '').length;
}
