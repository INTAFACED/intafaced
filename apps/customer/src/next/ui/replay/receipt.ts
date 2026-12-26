import { abs, add, cmp, div, min, mul, round, sub } from '../../base/dec';
import type { Dec } from '../../plug';
import type { ReplayFutureOutcome, ReplayHeld, ReplayPosition, ReplayRunResult, ReplayScenarioPublic } from '../../plug/replay';

export const cents = (value: string) => round(value, 2, 'half-up');
export const displayedChange = (end: string, start: string) => sub(cents(end), cents(start));

const SAME = '0.01';
/** What the trades of that moment lose in the ten minutes when nobody touches them, to the cent as the result will say it. Null: nothing, or nobody knows. */
export function lostInThem(held: ReplayHeld | null | undefined): Dec | null {
  if (!held) return null;
  const by = displayedChange(held.to, held.from);
  return cmp(by, '0') < 0 ? abs(by) : null;
}
/** The account did just that: it came out where they did. */
function leftThem({ from, to, traded }: ReplayHeld): boolean {
  const by = displayedChange(to, from);
  return traded !== null && cmp(abs(sub(traded, by)), mul(abs(by), SAME, 'half-up')) <= 0;
}
/** What the account itself came to in them. Where it held on, that is the sum of doing nothing, to the cent. Null: nobody knows. */
export const tradedInThem = (held: ReplayHeld | null | undefined): Dec | null =>
  !held ? null : leftThem(held) ? displayedChange(held.to, held.from) : held.traded;
/** "Its 4 trades", and "Its trade" where it had only one. Where the account closed or added something on the way it says whose sum this is: "Left alone, its 4 trades". */
export function theTrades(held: ReplayHeld, whose: 'Its' | 'its' | 'your' | 'these'): string {
  const them = held.trades === 1 ? (whose === 'these' ? 'this trade' : `${whose} trade`) : `${whose} ${held.trades} trades`;
  if (leftThem(held)) return them;
  return `${whose === 'Its' ? 'Left' : 'left'} alone, ${them.replace('Its', 'its')}`;
}

/** One line of what the account held: a trade, those that find no room, or what no single trade explains (a fee, funding, what a liquidation kept). */
export interface HeldRow {
  readonly key: string;
  readonly of: ReplayPosition | null;
  readonly name: string;
  readonly size: Dec | null;
  readonly sum: Dec | null;
}
/**
 * What it held when the ten minutes began. `made`: what each came to in them, and then the lines add up to what the account lost, to the cent. Without
 * it, what each was worth, because whoever is still asked what they would do isn't told which one it was.
 */
export function heldRows(held: ReplayHeld, made: boolean, most: number): readonly HeldRow[] {
  const known = held.each.every((one) => one.made !== null),
    all = held.each
      .map(({ of, made: by }) => ({ of, sum: made ? (known ? cents(by!) : null) : cents(mul(of.size, of.markPrice, 'half-up')) }))
      .sort((l, r) => (l.sum && r.sum ? cmp(abs(r.sum), abs(l.sum)) : 0) || l.of.symbol.localeCompare(r.of.symbol)),
    shown = all.length > most ? all.slice(0, most - 1) : all,
    others = all.slice(shown.length),
    total = (list: typeof all): Dec | null => list.reduce<Dec | null>((sum, one) => (sum && one.sum ? add(sum, one.sum) : null), '0'),
    rows: HeldRow[] = shown.map(({ of, sum }) => ({ key: of.symbol, of, name: of.symbol, size: of.size, sum }));
  if (others.length) rows.push({ key: 'others', of: null, name: `${others.length} more`, size: null, sum: total(others) });
  const together = made ? total(all) : null,
    rest = together && sub(displayedChange(held.to, held.from), together);
  if (rest && cmp(rest, '0'))
    rows.push({
      key: 'rest',
      of: null,
      name: cmp(abs(rest), '0.05') > 0 ? 'Fees, funding and the rest' : 'Rounding',
      size: null,
      sum: rest,
    });
  return rows;
}

/** A negative fee is a rebate. Keep the rounded net and expose any cent left by the two displayed inputs. */
export function fillTotals(gross: string, fee: string) {
  const net = cents(sub(gross, fee));
  return { gross: cents(gross), paid: cents(fee), net, adjustment: sub(net, displayedChange(gross, fee)) };
}

export function marketRows(result: ReplayRunResult) {
  const raw = result.priceByMarket;
  if (!raw?.length) return null;
  const rows = raw
    .map(({ symbol, pricePnlA, pricePnlB }) => ({
      symbol,
      a: cents(pricePnlA),
      b: cents(pricePnlB),
      diff: displayedChange(pricePnlB, pricePnlA),
    }))
    .sort((l, r) => cmp(abs(r.diff), abs(l.diff)) || cmp(abs(r.a), abs(l.a)) || l.symbol.localeCompare(r.symbol));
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
    const sumRaw = (which: 'pricePnlA' | 'pricePnlB') => markets.reduce((s, r) => add(s, r[which]), '0');
    verified &&=
      new Set(markets.map((m) => m.symbol)).size === markets.length &&
      cmp(sumRaw('pricePnlA'), result.baseline.breakdown.pricePnl) === 0 &&
      cmp(sumRaw('pricePnlB'), result.changed.breakdown.pricePnl) === 0;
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

/** Exact per-future component breakdown up through frame `stepIndex`, matching `run.ts` in exact decimal math. */
function futureStepComponents(
  outcome: ReplayFutureOutcome,
  startPositions: readonly ReplayPosition[],
  startEquity: Dec,
  stepIndex: number,
) {
  const clamped = Math.max(0, Math.min(stepIndex, outcome.frames.length - 1));
  const frame = outcome.frames[clamped];
  const byMarket = new Map<string, Dec>();
  const addMove = (symbol: string, delta: Dec) => byMarket.set(symbol, add(byMarket.get(symbol) ?? '0', delta));

  const initBySymbol = new Map<string, { readonly side: 'long' | 'short'; remainingSize: Dec; remainingUnrealised: Dec }>();
  for (const p of startPositions) {
    if (cmp(p.size, '0') > 0) {
      initBySymbol.set(p.symbol, { side: p.side, remainingSize: p.size, remainingUnrealised: p.unrealisedPnl });
    }
    addMove(p.symbol, sub('0', p.unrealisedPnl));
  }
  for (const p of frame?.positions ?? []) addMove(p.symbol, p.unrealisedPnl);

  let fees: Dec = '0';
  let funding: Dec = '0';
  for (let i = 0; i <= clamped; i += 1) {
    const events = outcome.frames[i]?.events ?? [];
    for (const e of events) {
      if (e.what === 'funding') {
        if (e.realisedPnl) funding = add(funding, e.realisedPnl);
        continue;
      }
      if (e.what !== 'fill' && e.what !== 'stop' && e.what !== 'target' && e.what !== 'liquidation') continue;
      if (e.fee) fees = sub(fees, e.fee);
      const isLiq = e.what === 'liquidation';
      const settled = e.realisedPnl ?? '0';
      if (!isLiq) addMove(e.symbol, settled);

      const init = initBySymbol.get(e.symbol);
      const reducesInit =
        init !== undefined &&
        cmp(init.remainingSize, '0') > 0 &&
        e.size !== null &&
        ((init.side === 'long' && e.side === 'sell') || (init.side === 'short' && e.side === 'buy'));
      if (reducesInit && e.size !== null) {
        const closedQty = min(init.remainingSize, e.size);
        let preT0Part: Dec;
        if (cmp(closedQty, init.remainingSize) === 0) {
          preT0Part = init.remainingUnrealised;
          init.remainingSize = '0';
          init.remainingUnrealised = '0';
        } else {
          preT0Part = div(mul(init.remainingUnrealised, closedQty, 'half-up'), init.remainingSize, 'half-up');
          init.remainingSize = sub(init.remainingSize, closedQty);
          init.remainingUnrealised = sub(init.remainingUnrealised, preT0Part);
        }
        if (isLiq) addMove(e.symbol, preT0Part);
      }
    }
  }

  let priceTotal: Dec = '0';
  for (const v of byMarket.values()) priceTotal = add(priceTotal, v);
  const equity = frame?.equity ?? startEquity;
  const totalChange = sub(equity, startEquity);
  const liquidation = sub(totalChange, add(priceTotal, fees, funding));
  return { byMarket, equity, fees, liquidation, funding, totalChange };
}

export interface StepMarketRow {
  readonly symbol: string;
  readonly markPrice: Dec | null;
  readonly a: Dec;
  readonly b: Dec;
  readonly diff: Dec;
}

export interface StepBreakdown {
  readonly stepIndex: number;
  readonly atMs: number;
  readonly equityA: Dec;
  readonly equityB: Dec;
  readonly changeA: Dec;
  readonly changeB: Dec;
  readonly heroDiff: Dec;
  readonly markets: readonly StepMarketRow[];
  readonly feesDiff: Dec;
  readonly liquidationDiff: Dec;
  readonly fundingDiff: Dec;
  readonly rounding: Dec;
}

/**
 * Exact engine-derived decomposition at any race frame `stepIndex`.
 * Guarantees: sum(markets.diff) + feesDiff + liquidationDiff + fundingDiff + rounding === heroDiff to the cent.
 */
export function stepBreakdown(result: ReplayRunResult, scenario: ReplayScenarioPublic, stepIndex: number): StepBreakdown {
  const totalSteps = Math.max(1, Math.min(result.baseline.frames.length, result.changed.frames.length));
  const idx = Math.max(0, Math.min(stepIndex, totalSteps - 1));
  const a = futureStepComponents(result.baseline, scenario.positions, result.startEquity, idx);
  const b = futureStepComponents(result.changed, scenario.positions, result.startEquity, idx);

  const markAt = new Map<string, Dec>();
  for (const m of result.stepMarks[idx]?.marks ?? []) markAt.set(m.symbol, m.markPrice);

  const symbols = new Set<string>([...a.byMarket.keys(), ...b.byMarket.keys()]);
  const markets: StepMarketRow[] = [...symbols]
    .map((symbol) => {
      const aCents = cents(a.byMarket.get(symbol) ?? '0');
      const bCents = cents(b.byMarket.get(symbol) ?? '0');
      return {
        symbol,
        markPrice: markAt.get(symbol) ?? null,
        a: aCents,
        b: bCents,
        diff: sub(bCents, aCents),
      };
    })
    .sort((l, r) => cmp(abs(r.diff), abs(l.diff)) || cmp(abs(r.a), abs(l.a)) || l.symbol.localeCompare(r.symbol));

  const heroDiff = displayedChange(b.equity, a.equity);
  const feesDiff = sub(cents(b.fees), cents(a.fees));
  const liquidationDiff = sub(cents(b.liquidation), cents(a.liquidation));
  const fundingDiff = sub(cents(b.funding), cents(a.funding));
  const marketsSum = markets.reduce((sum, m) => add(sum, m.diff), '0');
  const rounding = sub(heroDiff, add(marketsSum, feesDiff, liquidationDiff, fundingDiff));

  return {
    stepIndex: idx,
    atMs: result.stepMarks[idx]?.atMs ?? result.baseline.frames[idx]?.atMs ?? result.startMs,
    equityA: a.equity,
    equityB: b.equity,
    changeA: displayedChange(a.equity, result.startEquity),
    changeB: displayedChange(b.equity, result.startEquity),
    heroDiff,
    markets,
    feesDiff,
    liquidationDiff,
    fundingDiff,
    rounding,
  };
}

/** Caps visible market rows during the race and rolls any remaining markets into one exact summary row. */
export function visibleStepMarkets(
  markets: readonly StepMarketRow[],
  maxRows: number,
): { readonly shown: readonly StepMarketRow[]; readonly hiddenCount: number; readonly hiddenDiff: Dec } {
  if (markets.length <= maxRows) return { shown: markets, hiddenCount: 0, hiddenDiff: '0' };
  const keep = Math.max(1, maxRows - 1);
  const shown = markets.slice(0, keep);
  const rest = markets.slice(keep);
  const hiddenDiff = rest.reduce((sum, m) => add(sum, m.diff), '0');
  return { shown, hiddenCount: rest.length, hiddenDiff };
}
