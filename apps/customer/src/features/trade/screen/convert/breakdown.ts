import { dec } from '../buy/trade-math';
import { localeTime } from '@intafaced/i18n/display';

/** The parts of a quote the breakdown needs. Loose on purpose: a reply may be missing a field. */
export interface BreakdownQuote {
  inAmount?: string | null;
  outAmount?: string | null;
  convertSpreadBps?: number | null;
}

const isBlankAmount = (value: string | null | undefined): boolean => {
  if (value === null || value === undefined || value.trim() === '') return true;
  return dec(value) === null;
};

export function spreadPercent(bps: number | null | undefined): string | null {
  if (bps === null || bps === undefined || typeof bps !== 'number' || !Number.isSafeInteger(bps) || bps < 0) return null;
  const whole = Math.floor(bps / 100);
  const part = String(bps % 100).padStart(2, '0');
  return `${whole}.${part}%`;
}

function blankParts(quote: BreakdownQuote | null | undefined): Array<'pay' | 'get' | 'spread'> {
  const missing: Array<'pay' | 'get' | 'spread'> = [];
  if (!quote || isBlankAmount(quote.inAmount)) missing.push('pay');
  if (!quote || isBlankAmount(quote.outAmount)) missing.push('get');
  if (!quote || spreadPercent(quote.convertSpreadBps) === null) missing.push('spread');
  return missing;
}

export function canAccept(quote: BreakdownQuote | null | undefined): boolean {
  return blankParts(quote).length === 0;
}

export function validUntilClock(expiresAt: string, options: { timeZone?: string; locale?: string } = {}): string | null {
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return null;
  return localeTime(
    new Date(ms),
    { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: options.timeZone },
    options.locale,
  );
}

export function holdProgress(secondsLeft: number | null, holdLengthMs: number): { now: number; max: number } {
  const max = Math.max(1, Math.ceil((holdLengthMs > 0 ? holdLengthMs : 15_000) / 1000));
  const now = Math.min(max, Math.max(0, secondsLeft ?? 0));
  return { now, max };
}
