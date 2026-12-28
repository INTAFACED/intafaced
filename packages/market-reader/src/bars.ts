import {
  add,
  compare,
  formatAmount,
  parseAmount,
  ZERO,
} from "@intafaced/ledger-client/money";
import type { RealCandle, RealTrade } from "./types.js";

export const DAY_MS = 86_400_000;

/** The first moment of the bar that holds a time. Null when it can't be known. */
export type OpenOf = (timeMs: number) => number | null;

/**
 * External: a bar of up to a day starts at a whole multiple of its length. One of three days or a week starts a whole number of
 * bars from any other, so it needs one that is known. A month has no fixed length, so nothing here can start one.
 */
export function openOfBars(barMs: number, known: number | undefined): OpenOf {
  if (barMs <= DAY_MS) return (timeMs) => Math.floor(timeMs / barMs) * barMs;
  if (known === undefined || barMs > 7 * DAY_MS) return () => null;
  return (timeMs) => known + Math.floor((timeMs - known) / barMs) * barMs;
}

const isEmpty = (bar: RealCandle): boolean => parseAmount(bar.volume) === ZERO;

/** External: a bar in which nobody traded stands at the last price, and the exchange lists it once a later trade follows it. */
function open(rows: RealCandle[], bar: RealCandle, barMs: number): void {
  const last = rows.at(-1);
  if (last)
    for (let openMs = last.openMs + barMs; openMs < bar.openMs; openMs += barMs)
      rows.push({
        openMs,
        open: last.close,
        high: last.close,
        low: last.close,
        close: last.close,
        volume: "0.0",
      });
  rows.push(bar);
}

/**
 * External: the exchange's longer bars are exactly its shorter ones joined, leaving out those in which nobody traded: 82 of 82
 * bars in its recorded answers, compared on 24 Dec 2026.
 */
export function joinBars(
  parts: readonly RealCandle[],
  barMs: number,
  openOf: OpenOf,
): RealCandle[] {
  const rows: RealCandle[] = [];
  for (const part of parts) {
    const openMs = openOf(part.openMs);
    if (openMs === null) return [];
    const last = rows.at(-1);
    if (last?.openMs !== openMs) open(rows, { ...part, openMs }, barMs);
    else if (isEmpty(last)) rows[rows.length - 1] = { ...part, openMs };
    else if (!isEmpty(part))
      rows[rows.length - 1] = {
        openMs,
        open: last.open,
        high:
          compare(parseAmount(part.high), parseAmount(last.high)) > 0
            ? part.high
            : last.high,
        low:
          compare(parseAmount(part.low), parseAmount(last.low)) < 0
            ? part.low
            : last.low,
        close: part.close,
        volume: formatAmount(
          add(parseAmount(last.volume), parseAmount(part.volume)),
        ),
      };
  }
  return rows;
}

/** Brings one new trade into a chart's newest bars. A trade that may already be in the volume moves the price only. */
export function growBars(
  rows: RealCandle[],
  { timeMs, px, sz }: RealTrade,
  {
    barMs,
    openOf,
    counts,
  }: {
    readonly barMs: number;
    readonly openOf: OpenOf;
    readonly counts: boolean;
  },
): void {
  const last = rows.at(-1);
  const openMs = openOf(timeMs);
  if (openMs === null || (last && openMs < last.openMs)) return;
  if (last?.openMs !== openMs || isEmpty(last)) {
    // The first trade opens a bar, also one that was listed as empty at the price before.
    if (last?.openMs === openMs) rows.pop();
    open(
      rows,
      { openMs, open: px, high: px, low: px, close: px, volume: sz },
      barMs,
    );
    return;
  }
  const price = parseAmount(px);
  rows[rows.length - 1] = {
    ...last,
    high: compare(price, parseAmount(last.high)) > 0 ? px : last.high,
    low: compare(price, parseAmount(last.low)) < 0 ? px : last.low,
    close: px,
    volume: counts
      ? formatAmount(add(parseAmount(last.volume), parseAmount(sz)))
      : last.volume,
  };
}
