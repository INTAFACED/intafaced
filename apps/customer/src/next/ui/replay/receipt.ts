import { abs, add, cmp, round, sub } from '../../base/dec';
import type { ReplayFutureOutcome, ReplayRunResult } from '../../plug/replay';

export const cents = (value: string) => round(value, 2, 'half-up');
export const displayedChange = (end: string, start: string) => sub(cents(end), cents(start));

/** A negative fee is a rebate. Keep the rounded net and expose any cent left by the two displayed inputs. */
export function fillTotals(gross: string, fee: string) {
  const net = cents(sub(gross, fee));
  return { gross: cents(gross), paid: cents(fee), net, adjustment: sub(net, displayedChange(gross, fee)) };
}

export function marketRows(result: ReplayRunResult) {
  const raw = result.priceByMarket;
  if (!raw?.length) return null;
  const rows = raw
    .map(({ symbol, a, b }) => ({ symbol, a: cents(a), b: cents(b), diff: displayedChange(b, a) }))
    .sort((l, r) => cmp(abs(r.diff), abs(l.diff)) || l.symbol.localeCompare(r.symbol));
  const sum = (which: 'a' | 'b') => rows.reduce((s, r) => add(s, r[which]), '0');
  const a = sub(cents(result.baseline.breakdown.pricePnl), sum('a'));
  const b = sub(cents(result.changed.breakdown.pricePnl), sum('b'));
  if (cmp(a, '0') || cmp(b, '0')) rows.push({ symbol: '', a, b, diff: sub(b, a) });
  return rows;
}

function column(o: ReplayFutureOutcome) {
  const { pricePnl, liquidationPnl, feesTotal, fundingTotal } = o.breakdown;
  const price = cents(pricePnl),
    liquidation = cents(liquidationPnl),
    fees = cents(feesTotal),
    funding = cents(fundingTotal);
  const total = displayedChange(o.endEquity, o.startEquity);
  return { price, liquidation, fees, funding, rounding: sub(total, add(price, liquidation, fees, funding)) };
}

export function receiptView(result: ReplayRunResult) {
  const a = column(result.baseline),
    b = column(result.changed);
  const totalA = displayedChange(result.baseline.endEquity, result.startEquity);
  const totalB = displayedChange(result.changed.endEquity, result.startEquity);
  const difference = sub(totalB, totalA);
  const seen = new Set<string>();
  const markets = result.priceByMarket;
  let verified =
    cmp(difference, result.differenceCents) === 0 &&
    cmp(result.baseline.startEquity, result.startEquity) === 0 &&
    cmp(result.changed.startEquity, result.startEquity) === 0;
  if (markets) {
    const sumRaw = (which: 'a' | 'b') => markets.reduce((s, r) => add(s, r[which]), '0');
    verified &&=
      new Set(markets.map((m) => m.symbol)).size === markets.length &&
      cmp(sumRaw('a'), result.baseline.breakdown.pricePnl) === 0 &&
      cmp(sumRaw('b'), result.changed.breakdown.pricePnl) === 0;
  }
  const rows = result.receipt.map((line) => {
    const key = line.key as keyof typeof a;
    if (!Object.hasOwn(a, key) || seen.has(key)) {
      verified = false;
      return { ...line, a: null, b: null };
    }
    seen.add(key);
    if (cmp(sub(b[key], a[key]), line.cents) !== 0) verified = false;
    return { ...line, a: a[key], b: b[key] };
  });
  const sum = (key: 'a' | 'b' | 'cents') => rows.reduce((acc, row) => add(acc, row[key] ?? '0'), '0');
  verified &&= rows.length > 0 && cmp(sum('a'), totalA) === 0 && cmp(sum('b'), totalB) === 0 && cmp(sum('cents'), difference) === 0;
  return { rows, totalA, totalB, difference, verified };
}
