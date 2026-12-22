import type { JournalTrade } from '@intafaced/contracts/trade-journal-procedures';
import { SCALE, add, dec, ratio, str, sub, ZERO, type Scaled } from '../../../data/decimal';

const HOUR_MS = 3_600_000;
const HOLDS = [
  { id: 'hour', below: HOUR_MS },
  { id: 'day', below: 24 * HOUR_MS },
  { id: 'week', below: 7 * 24 * HOUR_MS },
  { id: 'longer', below: Number.POSITIVE_INFINITY },
] as const;
export type Hold = (typeof HOLDS)[number]['id'];

export type Group = { readonly key: string; readonly count: number; readonly wins: number; readonly net: string | null };

export type Lessons = {
  readonly count: number;
  readonly known: number;
  readonly wins: number;
  readonly losses: number;
  readonly winRate: string | null;
  readonly net: string | null;
  readonly grossWin: string;
  readonly grossLoss: string;
  readonly profitFactor: string | null;
  readonly averageWin: string | null;
  readonly averageLoss: string | null;
  readonly expectancy: string | null;
  readonly averageR: string | null;
  readonly fees: string | null;
  readonly funding: string | null;
  readonly best: JournalTrade | null;
  readonly worst: JournalTrade | null;
  readonly kept: number;
  readonly byMarket: readonly Group[];
  readonly bySide: readonly Group[];
  readonly byHold: readonly (Group & { key: Hold })[];
};

const value = (text: string | null | undefined): Scaled | null => dec(text);
const each = (n: number): Scaled => BigInt(n) * SCALE;
const mean = (total: Scaled, n: number): string | null => (n === 0 ? null : str(ratio(total, each(n)) ?? ZERO));

function group(trades: readonly JournalTrade[], keyOf: (t: JournalTrade) => string): Group[] {
  const groups = new Map<string, { count: number; wins: number; net: Scaled | null }>();
  for (const trade of trades) {
    const key = keyOf(trade);
    const now = groups.get(key) ?? { count: 0, wins: 0, net: ZERO };
    const net = value(trade.netPnl);
    groups.set(key, {
      count: now.count + 1,
      wins: now.wins + (net !== null && net > ZERO ? 1 : 0),
      net: now.net === null || net === null ? null : add(now.net, net),
    });
  }
  return [...groups].map(([key, g]) => ({ key, count: g.count, wins: g.wins, net: g.net === null ? null : str(g.net) }));
}

const byNet = (a: Group, b: Group) => {
  const x = value(a.net) ?? ZERO;
  const y = value(b.net) ?? ZERO;
  return x === y ? a.key.localeCompare(b.key) : x > y ? -1 : 1;
};

export function lessonsOf(trades: readonly JournalTrade[]): Lessons {
  let net = ZERO;
  let grossWin = ZERO;
  let grossLoss = ZERO;
  let fees = ZERO;
  let funding: Scaled | null = ZERO;
  let rTotal = ZERO;
  let rCount = 0;
  let wins = 0;
  let losses = 0;
  let known = 0;
  let kept = 0;
  let best: JournalTrade | null = null;
  let worst: JournalTrade | null = null;
  for (const trade of trades) {
    fees = add(fees, add(value(trade.venueFees) ?? ZERO, value(trade.builderFees) ?? ZERO));
    const paid = value(trade.funding);
    funding = funding === null || paid === null ? null : add(funding, paid);
    const r = value(trade.rMultiple);
    if (r !== null) {
      rTotal = add(rTotal, r);
      rCount += 1;
    }
    if (trade.rules.verdict === 'kept') kept += 1;
    const result = value(trade.netPnl);
    if (result === null) continue;
    known += 1;
    net = add(net, result);
    if (result > ZERO) {
      wins += 1;
      grossWin = add(grossWin, result);
    } else if (result < ZERO) {
      losses += 1;
      grossLoss = add(grossLoss, result);
    }
    if (best === null || result > (value(best.netPnl) ?? ZERO)) best = trade;
    if (worst === null || result < (value(worst.netPnl) ?? ZERO)) worst = trade;
  }
  const oneAsset = new Set(trades.map((t) => t.feeAsset)).size <= 1;
  const lossSize = sub(ZERO, grossLoss);
  const holdOf = (trade: JournalTrade): Hold => {
    const held = Date.parse(trade.closedAt) - Date.parse(trade.openedAt);
    return HOLDS.find((h) => held < h.below)?.id ?? 'longer';
  };
  const holds = group(trades, holdOf);
  return {
    count: trades.length,
    known,
    wins,
    losses,
    winRate: known === 0 ? null : str(ratio(each(wins), each(known)) ?? ZERO),
    net: known === 0 || !oneAsset ? null : str(net),
    grossWin: str(grossWin),
    grossLoss: str(grossLoss),
    profitFactor: lossSize === ZERO ? null : str(ratio(grossWin, lossSize) ?? ZERO),
    averageWin: mean(grossWin, wins),
    averageLoss: mean(grossLoss, losses),
    expectancy: mean(net, known),
    averageR: mean(rTotal, rCount),
    fees: oneAsset ? str(fees) : null,
    funding: funding === null ? null : str(funding),
    best,
    worst,
    kept,
    byMarket: group(trades, (t) => t.symbol).sort(byNet),
    bySide: group(trades, (t) => t.side).sort(byNet),
    byHold: HOLDS.map((h) => ({ ...(holds.find((g) => g.key === h.id) ?? { count: 0, wins: 0, net: '0' }), key: h.id })),
  };
}
