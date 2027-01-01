/** What the lab's service says, as the screen's plug takes it. Pure, and every figure stays the service's own text. */
import type {
  CandleSource,
  DraftReply,
  ElsewhereRequest,
  IdeaReply,
  Interval,
  MarketsReply,
  Problem,
  Settings,
  StrategyReply,
  TestReply,
  marketReplySchema,
  testsReplySchema,
} from '@intafaced/strategy-lab-contract';
import type { z } from 'zod';
import { chartValue } from '../../../shared/chart-value';
import { compare, dec, ratio, str, times } from '../../../data/decimal';
import { centsNear } from '../../base/cents.ts';
import { utcDay } from '../../../shared/time';
import { asNamed } from '../../base/as-named';
import { tradePercent } from '../trade-percent';
import { apart, numbersOf } from './numbers';
import { failedAs } from './said';
import type {
  LabDraft,
  LabElsewhere,
  LabIdea,
  LabLoser,
  LabPoint,
  LabRates,
  LabRemark,
  LabResult,
  LabRow,
  LabSettings,
  LabSpan,
  LabStep,
  LabTest,
  LabTrade,
} from '../../plug/lab';

type MarketReply = z.infer<typeof marketReplySchema>;
type TestsReply = z.infer<typeof testsReplySchema>;

/** An idea whose words name no amount is tested with this much, in dollars: an amount anybody can hold beside their own. */
export const START = '1000';
/** What a test began with. One that broke has no result to say it. */
export const startOf = (t: Pick<TestReply, 'money' | 'startMoney'>): string => t.money?.start ?? t.startMoney ?? START;
/** What the test assumes of every order, beyond what the exchange charges: it is filled this much worse, and arrives this late. The page says both. */
const SLIPS_BPS = '1';
const LATE_MS = 2_000;
const HUNDRED = dec('100')!;

/** The app counts eighteen places. What the service says beyond them is cut, towards zero, and no screen writes that small. */
const fig = (said: string): string => said.replace(/(\.\d{18})\d+$/, '$1');
const at = (iso: string): number => Date.parse(iso);
const remark = ({ line, text, why }: Problem): LabRemark => ({ line, about: text.trim() || null, why });

export const ratesOf = (m: MarketReply): LabRates => ({
  fee: m.venueFeeBps,
  app: m.appFeeBps,
  spread: m.spreadBps,
  slips: SLIPS_BPS,
  lateMs: LATE_MS,
});
/** Null: one of them isn't known, so nothing may be tested. INTAFACED's own fee isn't sent: the service knows it. */
export const costsOf = (r: LabRates): ElsewhereRequest['costs'] | null =>
  r.spread === null || r.app === null ? null : { venueFeeBps: r.fee, spreadBps: r.spread, slippageBps: r.slips, delayMs: r.lateMs };
export function unsetIn(r: LabRates): string | null {
  if (r.app === null) return 'INTAFACED’s own fee isn’t set yet, and without it the answer would be too good. So this can’t be tested yet.';
  return r.spread === null
    ? 'How far buyers and sellers stand apart on this coin isn’t known right now, so it can’t be tested honestly.'
    : null;
}

export const settingsOf = (s: LabSettings): Settings | undefined => {
  const all: Settings = {
    ...(s.coin ? { coin: s.coin } : {}),
    ...(s.step ? { interval: s.step } : {}),
    ...(s.part ? { size: { percentOfMoney: s.part } } : {}),
    ...(s.stop ? { stopPercent: s.stop } : {}),
    ...(s.target ? { takeProfitPercent: s.target } : {}),
  };
  return Object.keys(all).length ? all : undefined;
};

// ---- the days

export interface Days {
  readonly from: string;
  readonly to: string;
}
/**
 * The days an idea is tested on: all there are. A second idea on the same coin takes the days of the first as long as the lab keeps the last stretch of
 * those closed, because a day later "all there are" would reach into it and cost the first one its final check.
 */
export function daysFor(
  ideas: readonly IdeaReply[],
  market: Pick<MarketReply, 'earliest'>,
  coin: string,
  step: Interval,
  now: number,
): Days | null {
  const same = ideas.find((one) => one.coin === coin && one.interval === step && one.heldBack.state === 'closed');
  if (same) return { from: same.test.from.slice(0, 10), to: same.heldBack.to.slice(0, 10) };
  const from = market.earliest.find((one) => one.interval === step)?.day;
  return from ? { from, to: utcDay(now) } : null;
}

export const spanOf = ({ from, to }: Days): LabSpan => ({ from: at(from), until: at(to) });
export const daysOf = ({ from, until }: LabSpan): Days => ({ from: utcDay(from), to: utcDay(until) });
/** The other ideas whose closed days lie among those of this one: they are opened together. */
export const twinsOf = (idea: IdeaReply, ideas: readonly IdeaReply[]): IdeaReply[] =>
  ideas.filter(
    ({ ideaId, coin, heldBack }) =>
      ideaId !== idea.ideaId && coin === idea.coin && heldBack.from < idea.heldBack.to && heldBack.to > idea.heldBack.from,
  );
export const losersOf = (all: readonly { readonly ideaId: string; readonly name: string }[], ideas: readonly IdeaReply[]): LabLoser[] =>
  all.map(({ ideaId, name }) => {
    const idea = ideas.find((one) => one.ideaId === ideaId);
    return { id: ideaId, name, idea: idea ? ideaOf(idea) : null };
  });

/** The lab borrows nothing, so with this size no trade would ever happen, and the try would be spent on nothing. */
function tooLargeIn({ strategy: { size }, startMoney = START }: DraftReply, isPine: boolean): string | null {
  if (!('usd' in size) || compare(dec(size.usd)!, dec(startMoney)!) <= 0) return null;
  const each = asNamed(size.usd);
  return `Each trade is ${each} and the test begins with ${asNamed(startMoney)}, so nothing could ever be bought. Make each trade smaller, or ${isPine ? 'set initial_capital in strategy(…) to as much' : `say what it begins with, as “start with ${each}”`}.`;
}
export const draftOf = (d: DraftReply, rates: LabRates | null, days: Days | null, cannot: string | null, isPine = false): LabDraft => ({
  id: d.draftId,
  name: d.strategy.name,
  coin: d.strategy.coin,
  step: d.strategy.interval,
  says: d.readBack,
  // What was filled in is asked for by itself, so the lab's own sentence about it isn't said a second time.
  notes: d.notes.filter((one) => !(d.notNamed?.length && one.line === null && one.why.startsWith('You named no '))).map(remark),
  assumed: (d.notNamed ?? []).map((one) => (one === 'interval' ? 'step' : 'part')),
  part: 'percentOfMoney' in d.strategy.size ? d.strategy.size.percentOfMoney : null,
  rates,
  money: d.startMoney ?? START,
  isMoneyNamed: d.startMoney !== undefined,
  from: days && at(days.from),
  until: days ? at(days.to) : Date.now(),
  cannot: cannot ?? tooLargeIn(d, isPine),
});

// ---- ideas and tests

export const ideaOf = (one: IdeaReply): LabIdea => ({
  id: one.ideaId,
  name: one.name,
  coin: one.coin,
  step: one.interval as LabStep,
  from: at(one.test.from),
  until: at(one.test.to),
  kept: {
    from: at(one.heldBack.from),
    until: at(one.heldBack.to),
    state: one.heldBack.state,
    openedAt: one.heldBack.openedAt && at(one.heldBack.openedAt),
  } as LabIdea['kept'],
  tries: { idea: one.tries.thisIdea, market: one.tries.thisMarket, elsewhere: one.tries.elsewhere },
});
export function rowsOf({ tests }: TestsReply, strategies: readonly StrategyReply[]): LabRow[] {
  const byId = new Map(strategies.map((one) => [one.strategyId, one.strategy])),
    inTime = [...tests].sort((a, b) => at(a.startedAt) - at(b.startedAt)),
    tries = inTime.filter((one) => one.kind === 'try');
  return inTime
    .map((one): LabRow => {
      const before = tries[tries.indexOf(one) - 1],
        [now, was] = [byId.get(one.strategyId), before && byId.get(before.strategyId)];
      return {
        id: one.testId,
        kind: one.kind,
        nr: one.tryNumber,
        name: now?.name ?? null,
        at: at(one.startedAt),
        state: one.state,
        netPercent: one.netPercent && fig(one.netPercent),
        trades: one.trades,
        verdict: one.verdict,
        apart: now && was && one.kind === 'try' ? apart(now, was) : [],
      };
    })
    .reverse();
}

const ENDED = { signal: 'rule', stop: 'stop', target: 'target', turned: 'turned', end: 'end' } as const;
const tradeOf = (one: TestReply['trades'][number]): LabTrade => ({
  n: one.n,
  side: one.side,
  inAt: at(one.openedAt),
  outAt: at(one.closedAt),
  entry: fig(one.openPrice),
  exit: fig(one.closePrice),
  net: fig(one.net),
  percent: tradePercent(fig(one.net), fig(one.size), fig(one.openPrice)),
  ended: ENDED[one.exit],
});
/**
 * A trade whose money ran out comes as one that ended at its stop, and only a check of the lab says on which day it was. After it hardly anything is left
 * to trade with, so it is the last stop of that day.
 */
function brokeIn(t: TestReply): number | null {
  const on = /\d{4}-\d\d-\d\d/.exec(t.trust?.checks.find((one) => one.name === 'money_ran_out')?.says ?? '')?.[0];
  return on ? (t.trades.filter((one) => one.exit === 'stop' && utcDay(one.closedAt) === on).at(-1)?.n ?? null) : null;
}
/** What the coin's own percent makes of the money, to the cent. A half goes up, as the service's own cents do. */
export function heldOf(start: string, coinPercent: string): string {
  const share = ratio(dec(coinPercent)!, HUNDRED)!;
  return str(centsNear(times(dec(start)!, share)));
}
function resultOf(t: TestReply): LabResult | null {
  if (!t.money) return null;
  const m = Object.fromEntries(Object.entries(t.money).map(([k, v]) => [k, typeof v === 'string' ? fig(v) : v])) as typeof t.money;
  const broke = brokeIn(t),
    row = t.loss?.seen.longestLosingRow,
    line = (of: (p: TestReply['curve'][number]) => string | undefined): LabPoint[] =>
      t.curve.flatMap((p) => {
        const v = of(p);
        return v === undefined ? [] : [{ t: at(p.at), v: chartValue(v) }];
      }),
    hold = line((p) => p.held),
    worst = t.loss?.seen.worstDay,
    starts = t.loss?.starts;
  return {
    start: m.start,
    end: m.end,
    net: m.net,
    netPercent: m.netPercent,
    gross: m.gross,
    costs: { fee: m.venueFees, app: m.appFees, spread: m.spread, slips: m.slippage, late: m.delay, funding: m.funding },
    coinPercent: m.coinPercent,
    held: heldOf(m.start, m.coinPercent),
    fallPercent: m.deepestFallPercent,
    fall: t.loss ? fig(t.loss.seen.deepestFall.usd) : null,
    trades: m.trades,
    won: m.won,
    row: row ? { trades: row.trades, usd: fig(row.usd) } : null,
    trust: t.trust && {
      verdict: t.trust.verdict,
      says: t.trust.says,
      checks: t.trust.checks,
      luckIn100: t.trust.luckIn100 ?? null,
      realCosts: t.trust.realCosts !== false,
    },
    hurts: t.loss && {
      underMs: t.loss.seen.longestUnderMs,
      stillUnder: t.loss.seen.stillUnder,
      stop: t.loss.oneTrade && fig(t.loss.oneTrade.atStop.usd),
      jump: t.loss.oneTrade && fig(t.loss.oneTrade.atFiveTimes.usd),
      shuffled: t.loss.wholeTest && { usd: fig(t.loss.wholeTest.oneIn20.usd), percent: fig(t.loss.wholeTest.oneIn20.percent) },
      day: worst ? { at: at(worst.day), usd: fig(worst.usd), percent: fig(worst.percent) } : worst === null ? 'none' : null,
    },
    starts: starts
      ? {
          days: starts.days,
          endLater: fig(starts.later),
          all: starts.all,
          up: starts.up,
          down: starts.down,
          worst: starts.worst && { day: at(starts.worst.day), percent: fig(starts.worst.percent) },
        }
      : starts === null
        ? null
        : 'old',
    skipped: { count: t.skippedCount, why: t.skipped[0]?.why ?? null },
    line: line((p) => p.money),
    // A line to look at. Its end is written from the service's own figure.
    hold: hold.length > 1 ? hold : null,
    list: t.trades.map((one) => (one.n === broke ? { ...tradeOf(one), ended: 'broke' } : tradeOf(one))),
  };
}
/** What a person wrote for it, every letter. */
export const textOf = ({ from, text }: Pick<StrategyReply, 'from' | 'text'>): string | null =>
  from === 'words' || from === 'pine' ? (text ?? null) : null;
export const isPretend = (data: CandleSource): boolean => data.network === 'pretend';
export function testOf(
  t: TestReply,
  of: Pick<StrategyReply, 'strategy' | 'readBack' | 'from' | 'text' | 'notNamed'>,
  coin: string,
  /** What the idea was when somebody first said it in these words. */ first: StrategyReply | null,
): LabTest {
  const result = t.state === 'done' ? resultOf(t) : null;
  return {
    id: t.testId,
    idea: t.ideaId,
    kind: t.kind,
    nr: t.tryNumber,
    coin,
    step: of.strategy.interval,
    name: of.strategy.name,
    // A changed number came as rules, which nobody typed: then it is the words it was changed from.
    words: textOf(of) ?? (first && textOf(first)),
    says: of.readBack,
    numbers: numbersOf(of.strategy),
    apart: (first && apart(of.strategy, first.strategy)) || [],
    from: at(t.from),
    until: at(t.to),
    rates: {
      fee: t.costs.venueFeeBps,
      app: t.costs.appFeeBps,
      spread: t.costs.spreadBps,
      slips: t.costs.slippageBps,
      lateMs: t.costs.delayMs,
    },
    asRun:
      coin === of.strategy.coin
        ? {
            stop: of.strategy.stopPercent,
            target: of.strategy.takeProfitPercent ?? null,
            // An answer that doesn't say what was named is taken as one that named nothing.
            open: (of.notNamed ?? ['interval', 'size']).map((one) => (one === 'interval' ? 'candle' : 'size')),
            each: t.loss?.oneTrade ? fig(t.loss.oneTrade.usd) : null,
          }
        : null,
    madeUp: isPretend(t.data),
    notAPromise: t.notAPromise,
    state: t.state === 'running' ? { is: 'running' } : result ? { is: 'done', result } : { is: 'failed', ...failedAs(t.failure?.code) },
  };
}
export const elsewhereOf = (m: MarketsReply): LabElsewhere => ({
  rows: m.markets.map(({ testId, coin, net, netPercent, coinPercent, trades, verdict }) => ({
    test: testId,
    coin,
    net: fig(net),
    netPercent: fig(netPercent),
    coinPercent: fig(coinPercent),
    trades,
    verdict,
  })),
  without: m.withoutResult,
  says: m.says,
});
