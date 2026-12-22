import { dec, decOrNull, ratio } from '../../../../data/decimal';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';

const subtractDecimals = (a: string, b: string): string => formatAmount(parseAmount(a) - parseAmount(b));

export type PnlSeries = { known: true; value: readonly { at: string; value: string }[] } | { known: false };

const DAY_MS = 86_400_000;
const DAY_START_NEAR_MS = 90 * 60_000;

export function dayPnl(pnl: PnlSeries | null): string | null {
  const span = daySpan(pnl);
  return span ? subtractDecimals(span.last.value, span.from.value) : null;
}

function daySpan(pnl: PnlSeries | null): { from: { at: string; value: string }; last: { at: string; value: string } } | null {
  if (!pnl?.known || pnl.value.length === 0) return null;
  const last = pnl.value[pnl.value.length - 1]!;
  const lastAt = Date.parse(last.at);
  if (Number.isNaN(lastAt)) return null;
  const start = Math.floor(lastAt / DAY_MS) * DAY_MS;
  const near = (p: { at: string }) => Math.abs(Date.parse(p.at) - start) <= DAY_START_NEAR_MS;
  const before = pnl.value.filter((p) => Date.parse(p.at) <= start && near(p)).at(-1);
  const from = before ?? pnl.value.find((p) => Date.parse(p.at) > start && near(p));
  return from ? { from, last } : null;
}

export function dayPnlSince(pnl: PnlSeries | null): { change: string; since: string | null; sameDay: boolean } | null {
  const exact = dayPnl(pnl);
  if (exact !== null) return { change: exact, since: null, sameDay: true };
  if (!pnl?.known || pnl.value.length < 2) return null;
  const last = pnl.value[pnl.value.length - 1]!;
  const lastAt = Date.parse(last.at);
  if (Number.isNaN(lastAt)) return null;
  const start = Math.floor(lastAt / DAY_MS) * DAY_MS;
  const today = pnl.value.find((p) => Date.parse(p.at) >= start);
  const sameDay = today !== undefined && today !== last;
  const from = sameDay ? today : pnl.value[0]!;
  return { change: subtractDecimals(last.value, from.value), since: from.at, sameDay };
}

export function dayChangeRatio(history: { pnl: PnlSeries; accountValue: PnlSeries } | null): string | null {
  const span = daySpan(history?.pnl ?? null);
  const values = history?.accountValue;
  if (!span || !values?.known) return null;
  const at = Date.parse(span.from.at);
  const start = dec(values.value.find((p) => Date.parse(p.at) === at)?.value);
  const change = dec(subtractDecimals(span.last.value, span.from.value));
  return start === null || change === null ? null : decOrNull(ratio(change, start));
}

export function todayChange(pnl: PnlSeries | null): string | null {
  const change = dayPnl(pnl);
  return change === null ? null : displayAmount(change);
}

export function rangeChange(pnl: PnlSeries | null): string | null {
  if (!pnl?.known || pnl.value.length < 2) return null;
  return displayAmount(subtractDecimals(pnl.value[pnl.value.length - 1]!.value, pnl.value[0]!.value));
}
