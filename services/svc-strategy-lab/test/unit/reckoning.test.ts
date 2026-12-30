import { describe, expect, it } from 'vitest';
import type { Expr, Rules, Verdict } from '@intafaced/strategy-lab-contract';
import { jointOf } from '../../src/engine/joint.js';
import { lossOf } from '../../src/engine/loss.js';
import { moneyReport } from '../../src/engine/report.js';
import { runEngine, type Costs, type EngineInput, type EngineResult } from '../../src/engine/run.js';
import { judge, type Facts, type Tried } from '../../src/engine/trust.js';
import { nudged, workOut } from '../../src/engine/work-out.js';
import type { Candle } from '../../src/fx.js';
import { dice } from '../support/candles.js';
import {
  HUNDRED,
  RANK,
  fallOf,
  mine,
  most,
  n,
  num,
  per,
  reckon,
  sureOfIt,
  theirs,
  tooCheap,
  verdictOf,
  x,
  type MyRun,
  type Plan,
  type Wishes,
} from '../support/reckon.js';

/**
 * Random markets and results, each worked out by the lab and by test/support/reckon.ts, which shares no code with it. (`nudged` makes
 * candles, and judges nothing.)
 *
 * One seed again: `RECKON_SEED=123 npx vitest run --project unit test/unit/reckoning.test.ts`. Ten times as many: `RECKON_TIMES=10`.
 */
const ONE = process.env.RECKON_SEED;
const seeds = (usual: number): number[] =>
  ONE === undefined ? Array.from({ length: usual * Number(process.env.RECKON_TIMES ?? 1) }, (_, i) => i + 1) : [Number(ONE)];
const again = (seed: number, what: string): string => `RECKON_SEED=${seed} shows it again: ${what}`;
const HOUR = 3_600_000;

// ---- random markets, costs and signals ----

function randomPlan(seed: number): Plan {
  const roll = dice(seed);
  const between = (from: number, to: number): number => from + roll() * (to - from);
  const pick = <T>(...of: readonly T[]): T => of[Math.floor(roll() * of.length)] as T;
  const spanMs = pick(HOUR / 4, HOUR, 4 * HOUR, 24 * HOUR);
  const count = Math.floor(between(60, 200));
  const [first, wild] = [pick(0.5, 100, 50_000), pick(0, 0.02, 0.1)];
  const begin = 40 * 24 * HOUR;
  let price = first;
  const [crash, leap] = [() => between(0.05, 0.6), () => between(1.5, 3)];
  const jump = (): number => (roll() >= wild ? 1 : price > 20 * first ? crash() : price < first / 20 ? leap() : pick(crash, leap)());
  const bars = Array.from({ length: count }, (_, i): Candle => {
    const open = price * jump();
    const close = open * (1 + between(-0.03, 0.03)) * jump();
    const high = Math.max(open, close) * (1 + between(0, 0.02)) * Math.max(1, jump());
    const low = Math.min(open, close) * (1 - between(0, 0.02)) * Math.min(1, jump());
    price = close;
    const [o, h, l, c] = [open, high, low, close].map((v) => theirs(Math.max(v, 0.0001).toFixed(4))) as [bigint, bigint, bigint, bigint];
    return { t: begin + i * spanMs, o, h, l, c, v: theirs(roll() < 0.1 ? '0' : between(0, 1e6).toFixed(2)) };
  });
  const top = pick(0, 10, 10, 300, 15_000);
  const bps = (): string => between(0, top).toFixed(8);
  const often = pick(0.03, 0.15, 0.5);
  const [longs, shorts] = pick([1, 1], [1, 0], [0, 1]) as [number, number];
  const rate = pick(0, 0.00005, 0.01);
  const funding = new Map<number, string>();
  for (let hour = begin; hour <= begin + count * spanMs; hour += HOUR)
    if (roll() > 0.05) funding.set(hour, between(-rate, rate).toFixed(10));
  const money = pick(12, 1_000, 1_000_000) * between(0.9, 3);
  return {
    bars,
    spanMs,
    tradeFrom: pick(0, 0, Math.floor(between(1, 30))),
    wishes: bars.map(() => ({
      enterLong: roll() < often * longs,
      exitLong: roll() < often,
      enterShort: roll() < often * shorts,
      exitShort: roll() < often,
    })),
    size:
      roll() < 0.5
        ? { usd: Math.max(10, money * between(0.05, 1.1)).toFixed(2) }
        : { percentOfMoney: pick('100', between(1, 100).toFixed(2)) },
    stop: pick('0.1', '3', '50', between(0.1, 50).toFixed(1)),
    target: pick(null, '2', between(0.1, 30).toFixed(1)),
    money: money.toFixed(2),
    costs: { fee: bps(), app: bps(), spread: bps(), slip: bps(), delayMs: pick(0, 2_000, Math.floor(between(0, spanMs - 1))) },
    funding,
    decimals: pick(0, 2, 5),
    closeAtEnd: roll() < 0.8,
  };
}
const costsOf = (c: Plan['costs']): Costs => ({
  venueFeeBps: theirs(c.fee),
  appFeeBps: theirs(c.app),
  spreadBps: theirs(c.spread),
  slippageBps: theirs(c.slip),
  delayMs: c.delayMs,
});
function inputOf(p: Plan): EngineInput {
  let i = -1;
  return {
    bars: p.bars,
    spanMs: p.spanMs,
    tradeFrom: p.tradeFrom,
    signal: { next: () => p.wishes[(i += 1)] as Wishes },
    size: p.size,
    stopPercent: theirs(p.stop),
    targetPercent: p.target === null ? null : theirs(p.target),
    money: theirs(p.money),
    costs: costsOf(p.costs),
    funding: new Map([...p.funding].map(([hour, rate]) => [hour, theirs(rate)])),
    sizeDecimals: p.decimals,
    closeAtEnd: p.closeAtEnd,
  };
}

/**
 * The first thing in which the two differ, or null. All to 1e-12 of what is at stake; for a size under ten million coins that is its last
 * digit. Above, the lab's rounding up of every cost can cost it one: 0.00001 of 15 million coins, once in 16,000 markets.
 */
function difference(p: Plan, their: EngineResult, my: MyRun): string | null {
  const stake = my.trades.reduce((m, t) => most(m, x(t.entry.size, most(t.entry.base, t.exit?.base ?? 0n))), n(p.money));
  const near = (a: bigint, b: bigint, scale = stake): boolean => {
    const off = mine(a) - b;
    return (off < 0n ? -off : off) <= scale / 10n ** 12n;
  };
  if (their.trades.length !== my.trades.length) return `${their.trades.length} trades, not ${my.trades.length}`;
  for (const [i, m] of my.trades.entries()) {
    const t = their.trades[i] as EngineResult['trades'][number];
    const whole = {
      decidedAt: t.decidedAt === m.decidedAt,
      long: t.long === m.long,
      why: t.exitKind === m.why,
      funding: near(t.funding, m.funding),
      net: near(t.net, m.net),
    };
    for (const [side, f, g] of [
      ['entry', t.entry, m.entry],
      ['exit', t.exit, m.exit],
    ] as const) {
      if (f === null || g === null) {
        if (f !== g) return `trade ${i}: only one of the two left it`;
        continue;
      }
      const unit = most(g.base, n('0.0001'));
      const same = {
        at: f.at === g.at,
        size: near(f.size, g.size, g.size),
        base: near(f.base, g.base, unit),
        price: near(f.price, g.price, unit),
        spread: near(f.spread, g.spread),
        slippage: near(f.slippage, g.slip),
        delay: near(f.delay, g.delay),
        fees: near(f.venueFee + f.appFee, g.fees),
        cash: near(f.cash - f.venueFee - f.appFee, g.change),
      };
      const wrong = Object.entries(same).filter(([, ok]) => !ok);
      if (wrong.length > 0)
        return `trade ${i}, ${side}: ${wrong.map(([k]) => k).join()}. The lab bought or sold ${f.size} at ${f.base}, not ${g.size} at ${g.base}`;
    }
    const wrong = Object.entries(whole).filter(([, ok]) => !ok);
    if (wrong.length > 0) return `trade ${i}: ${wrong.map(([k]) => k).join()}`;
  }
  if (their.equity.length !== my.equity.length) return 'the money is not given for the same candles';
  const at = my.equity.findIndex((m, i) => !near(their.equity[i]?.money ?? 0n, m));
  if (at >= 0) return `the money at candle ${at}`;
  if (!near(their.end, my.end)) return 'the end';
  if (their.skipped.length !== my.skipped) return `${their.skipped.length} skipped, not ${my.skipped}`;
  if ((their.ranOutAt !== null) !== my.ranOut > 0) return 'whether the money ran out';
  return their.hoursWithoutFunding === my.unknownHours ? null : 'the hours without a funding rate';
}

describe('random markets, costs and signals', () => {
  it('the engine makes the same trades with the same money as a second reckoning, and never pays anybody for paying', async () => {
    const met = {
      trades: 0,
      stops: 0,
      targets: 0,
      turns: 0,
      refitted: 0,
      cutSales: 0,
      ranOut: 0,
      skipped: 0,
      unknownHours: 0,
      broke: 0,
      open: 0,
    };
    for (const seed of seeds(400)) {
      const p = randomPlan(seed);
      const my = reckon(p);
      const their = await runEngine(inputOf(p));
      const wrong = difference(p, their, my);
      if (wrong !== null) throw new Error(again(seed, wrong));
      const check = (ok: boolean, what: string): void => {
        if (!ok) throw new Error(again(seed, what));
      };

      let had = theirs(p.money);
      for (const [i, t] of their.trades.entries()) {
        for (const f of t.exit === null ? [t.entry] : [t.entry, t.exit])
          check(
            [f.venueFee, f.appFee, f.spread, f.slippage, f.delay, f.price].every((v) => v >= 0n),
            `trade ${i} has a cost under 0`,
          );
        // Exact, on the lab's own numbers: what a long pays is there, and is the most it can lose. Funding comes on top.
        const paid = t.entry.venueFee + t.entry.appFee - t.entry.cash;
        check(t.long ? paid <= had : x(mine(t.entry.size), mine(t.entry.base)) <= mine(had + 1n), `trade ${i} is larger than the money`);
        if (t.long) check(-t.net <= paid + t.funding, `trade ${i} loses more than was put in`);
        had += t.net;
      }

      const m = moneyReport(their, theirs(p.money), p);
      const costs = [m.venueFees, m.appFees, m.spread, m.slippage, m.delay, m.funding].reduce((s, c) => s + n(c), 0n);
      check(n(m.gross) - costs === n(m.net), 'the costs do not add up');
      const [start, fall] = [n(p.money), fallOf(n(p.money), my.equity)];
      const [first, last] = [p.bars[p.tradeFrom] as Candle, p.bars.at(-1) as Candle];
      const gross = my.trades.reduce(
        (s, t) => s + x(t.entry.size, (t.exit?.base ?? mine(last.c)) - t.entry.base) * (t.long ? 1n : -1n),
        0n,
      );
      const close = (said: string, own: bigint, what: string): void =>
        check(Math.abs(num(n(said) - own)) <= 1e-9 * Math.max(1, num(start)), `${what} is ${said}, not ${num(own)}`);
      close(m.gross, gross, 'gross');
      close(m.net, my.end - start, 'net');
      close(m.netPercent, per(x(my.end - start, HUNDRED), start), 'net in percent');
      close(m.deepestFallPercent, fall.percent, 'the deepest fall');
      close(m.coinPercent, per(x(mine(last.c - first.o), HUNDRED), mine(first.o)), "the coin's move");
      check(m.won === my.trades.filter((t) => t.net > 0n).length, 'won');

      if (seed % 4 === 0 || ONE !== undefined) {
        const { seen, oneTrade } = await lossOf({
          result: their,
          start: theirs(p.money),
          bars: p.bars,
          spanMs: p.spanMs,
          stopPercent: theirs(p.stop),
          size: p.size,
          costs: costsOf(p.costs),
        });
        close(seen.deepestFall.usd, fall.usd, 'the deepest fall in dollars');
        close(seen.deepestFall.percent, fall.percent, 'the deepest fall in the loss report');
        close(
          seen.worstTrade?.usd ?? '0',
          my.trades.reduce((w, t) => most(w, -t.net), 0n),
          'the worst trade',
        );
        if (oneTrade?.side === 'long') check(n(oneTrade.atFiveTimes.usd) <= start, 'a first long can lose more than there is');
      }

      for (const t of my.trades) {
        met.trades += 1;
        met.stops += Number(t.why === 'stop');
        met.targets += Number(t.why === 'target');
        met.turns += Number(t.why === 'turned');
        met.open += Number(t.why === null);
      }
      for (const k of ['refitted', 'cutSales', 'ranOut', 'skipped', 'unknownHours'] as const) met[k] += my[k];
      met.broke += Number(my.end < 0n);
    }
    console.log('Engine, met on the way:', JSON.stringify(met));
    // Nothing is proved about what never came up.
    if (ONE === undefined) for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(5);
  });

  it('higher costs never end with more, where the strategy made money', async () => {
    let compared = 0;
    for (const seed of seeds(60)) {
      // A target is measured from the price that was paid, so there other costs are another strategy. The size is as fine as it can be.
      const p: Plan = {
        ...randomPlan(seed),
        target: null,
        decimals: 12,
        money: '100000',
        size: seed % 2 ? { usd: '30000' } : { percentOfMoney: '70' },
        costs: { fee: '1', app: '1', spread: '1', slip: '1', delayMs: 1_000 },
      };
      const low = await runEngine(inputOf(p));
      for (const more of [{ fee: '9' }, { app: '9' }, { spread: '20' }, { slip: '9' }, { delayMs: Math.floor(p.spanMs / 2) }]) {
        const high = await runEngine(inputOf({ ...p, costs: { ...p.costs, ...more } }));
        if (high.end <= theirs('100000')) continue;
        compared += 1;
        if (high.end > low.end + theirs('0.000001')) throw new Error(again(seed, `${JSON.stringify(more)} ended with more`));
      }
    }
    if (ONE === undefined) expect(compared).toBeGreaterThan(30);
  });
});

// ---- the verdict ----

function randomFacts(seed: number): { facts: Facts; tried: Tried } {
  const roll = dice(seed);
  const between = (from: number, to: number): number => from + roll() * (to - from);
  const rare = <T>(chance: number, odd: T, usual: T): T => (roll() < chance ? odd : usual);
  const net = rare(0.15, between(-300, 0), between(1, 300));
  const near = (): string => rare(0.05, between(-50, 0), net * between(0.3, 1.1)).toFixed(4);
  const count = Math.floor(between(200, 5_000));
  const trades = Math.floor(rare(0.1, between(0, 30), between(30, 300)));
  const facts: Facts = {
    kind: rare<Facts['kind']>(0.3, 'final', 'try'),
    start: '1000',
    net: net.toFixed(4),
    trades,
    same: rare(0.02, false, true),
    cuts: rare(0.05, 0, 12),
    caughtAt: rare(0.02, 'then', null),
    shape: rare(0.05, null, { sharpe: between(0, 5) / Math.sqrt(count), skew: between(-1, 1), kurtosis: between(3, 9), count }),
    netAtDoubleCosts: near(),
    bestTrade: Math.max(0, net * rare(0.05, between(1, 1.2), between(0.01, 0.9))).toFixed(4),
    netOfNeighbours: rare(0.2, null, [near(), near()]),
    netOfNudged: [near(), near()],
    code: roll() < 0.3,
    datesInCode: [],
    priceLevels: Math.floor(rare(0.05, between(6, 9), between(0, 6))),
    numbers: Math.floor(rare(0.05, between(41, 60), between(0, 41))),
    costs: {
      venueFeeBps: rare(0.05, between(0, 1.44), between(1.44, 9)).toFixed(4),
      spreadBps: between(0.6, 5).toFixed(4),
      slippageBps: rare(0.05, 0, between(0.2, 5)).toFixed(4),
      delayMs: rare(0.1, 0, 2_000),
    },
    held: rare(0.1, net * between(0.9, 1.5), net * between(-3, 0.9)).toFixed(4),
    days: count / rare(0.3, 1, 24),
    coinMoved: between(-0.5, 0.5),
    crowdedEntries: rare(0.05, 200, 0),
    hoursWithoutFunding: rare(0.1, 7, 0),
    ...(trades < 30
      ? { luckIn100: null, noLuck: 'trades' }
      : rare<Pick<Facts, 'luckIn100' | 'noLuck'>>(
          0.1,
          { luckIn100: null, noLuck: rare(0.5, 'alike', 'money') },
          { luckIn100: Math.floor(roll() * 9), noLuck: null },
        )),
  };
  const [width, tries] = [rare(0.3, between(0, 2), 0.01), Math.ceil(rare(0.5, between(0, 40), 1))];
  return {
    facts,
    tried: {
      tries: tries + Math.floor(rare(0.2, between(0, 500), 0)),
      sharpes: Array.from({ length: tries }, () => between(-width, width)),
      finals: Math.floor(rare(0.3, between(0, 60), 1)),
    },
  };
}

describe('the verdict', () => {
  it('is what the table in the spec says, and more tries, higher costs or a missing fact never make it better', () => {
    const met = new Map<Verdict, number>();
    for (const seed of seeds(3_000)) {
      const { facts: f, tried } = randomFacts(seed);
      const { verdict } = judge(f, tried);
      // The lab's normal curve is a fit, good to 1e-7.
      const onTheEdge = Math.abs(sureOfIt(f, tried) - 0.95) < 1e-5;
      if (!onTheEdge) expect(verdict, again(seed, JSON.stringify([f, tried]))).toBe(verdictOf(f, tried));
      met.set(verdict, (met.get(verdict) ?? 0) + 1);

      const roll = dice(seed + 100_000);
      const by = roll() * 40;
      const less = (v: string, much = by): string => (Number(v) - much).toFixed(4);
      const dearer: Facts = {
        ...f,
        costs: {
          venueFeeBps: (Number(f.costs.venueFeeBps) + roll() * 5).toFixed(6),
          spreadBps: (Number(f.costs.spreadBps) + roll() * 5).toFixed(6),
          slippageBps: (Number(f.costs.slippageBps) + roll() * 5).toFixed(6),
          delayMs: f.costs.delayMs + 500,
        },
        shape: f.shape && { ...f.shape, sharpe: f.shape.sharpe - by / 10_000 },
        net: less(f.net),
        bestTrade: Math.max(0, Number(less(f.bestTrade, by * roll()))).toFixed(4),
        netAtDoubleCosts: less(f.netAtDoubleCosts),
        netOfNeighbours: f.netOfNeighbours?.map((v) => less(v)) ?? null,
        netOfNudged: f.netOfNudged.map((v) => less(v)),
      };
      const add = (count: number, sharpe: () => number): Tried => ({
        ...tried,
        tries: tried.tries + count,
        sharpes: [...tried.sharpes, ...Array.from({ length: count }, sharpe)],
      });
      const worse: [string, Facts, Tried][] = [
        ['more tries', f, add(9, () => roll() * 3 - 1.5)],
        ['copies of a try', f, add(30, () => tried.sharpes[0] ?? 0)],
        ['more held-back periods', f, { ...tried, finals: tried.finals + 5 }],
        ['no shape', { ...f, shape: null }, tried],
        ['no cuts', { ...f, cuts: 0 }, tried],
        ['hours without a funding rate', { ...f, hoursWithoutFunding: f.hoursWithoutFunding + 1 }, tried],
      ];
      if (f.luckIn100 !== null) worse.push(['chance doing as well', { ...f, luckIn100: Math.min(100, f.luckIn100 + 3) }, tried]);
      // Costs under what anybody pays are bad by themselves, so there higher ones really are the better test.
      if (!tooCheap(f.costs)) worse.push(['higher costs', dearer, tried]);
      // Moved prices that showed it fragile are not a missing fact but a known one.
      if (f.netOfNudged.every((v) => Number(v) > 0)) worse.push(['no moved prices', { ...f, netOfNudged: [] }, tried]);
      for (const [what, facts, then] of worse) {
        const after = judge(facts, then).verdict;
        if (RANK[after] > RANK[verdict]) throw new Error(again(seed, `${what} made ${after} of ${verdict}`));
      }
    }
    console.log('Verdicts, met on the way:', JSON.stringify(Object.fromEntries(met)));
    if (ONE === undefined) expect(met.size).toBe(8);
  });

  it('from candles to a verdict, and the same on several markets', async () => {
    const met = new Map<Verdict, number>();
    const COUNT = 1_000;
    for (const seed of seeds(12)) {
      const roll = dice(seed + 50);
      const drift = [0, 0.003, 0.006][seed % 3] as number;
      let price = 1_000;
      const bars = Array.from({ length: COUNT }, (_, i): Candle => {
        const o = price;
        // It goes one way for a while and then the other, which is what these rules look for.
        const c = o * (1 + drift * (Math.floor(i / 15) % 2 ? -0.9 : 1) + (roll() - 0.5) * 0.02);
        price = Number(c.toFixed(2));
        const [h, l] = [Math.max(o, price) * (1 + roll() * 0.002), Math.min(o, price) * (1 - roll() * 0.002)];
        return {
          t: i * HOUR * 4,
          o: theirs(o.toFixed(2)),
          h: theirs((h + 0.01).toFixed(2)),
          l: theirs((l - 0.01).toFixed(2)),
          c: theirs(price.toFixed(2)),
          v: theirs((roll() * (seed % 5 ? 1_000 : 60)).toFixed(3)),
        };
      });
      const back = 5 + Math.floor(roll() * 5);
      const of = (ago: number): Expr => ({ of: { price: 'close' }, ago });
      const rules: Rules = {
        kind: 'rules',
        inputs: [],
        lines: [],
        enterLong: { op: '>', a: { price: 'close' }, b: of(back) },
        exitLong: { op: '<', a: { price: 'close' }, b: of(back) },
      };
      const wishes = (shown: readonly Candle[], ago: number): Wishes[] =>
        shown.map((b, i) => {
          const then = shown[i - ago]?.c;
          return {
            enterLong: then !== undefined && b.c > then,
            exitLong: then !== undefined && b.c < then,
            enterShort: false,
            exitShort: false,
          };
        });
      const costs = { fee: '4.5', app: '2', spread: seed % 4 ? '1' : '0.1', slip: seed % 4 ? '1' : '0.1', delayMs: 2_000 };
      const funding = new Map(Array.from({ length: 4 * COUNT + 1 }, (_, h) => [h * HOUR, '0.00001'] as const));
      const plan: Plan = {
        bars,
        spanMs: 4 * HOUR,
        tradeFrom: 0,
        wishes: wishes(bars, back),
        size: { usd: '500' },
        stop: '5',
        target: null,
        money: '1000',
        costs,
        funding,
        decimals: 5,
        closeAtEnd: true,
      };
      const { facts: got, equity } = await workOut({
        kind: 'try',
        bars,
        tradeFrom: 0,
        spanMs: plan.spanMs,
        funding: inputOf(plan).funding,
        sizeDecimals: 5,
        money: theirs('1000'),
        costs: costsOf(costs),
        strategy: { format: 'strategy-lab/1', name: 'x', coin: 'BTC', interval: '4h', size: plan.size, stopPercent: '5', signal: rules },
      });

      const own = reckon(plan);
      const net = (p: Plan): string => (num(reckon(p).end) - 1_000).toFixed(8);
      const twice = (v: string, floor: number): string => String(2 * Math.max(Number(v), floor));
      const moved = [0.8, 1.2].map((by) => (Math.round(back * by) === back ? back + (by < 1 ? -1 : 1) : Math.round(back * by)));
      const money = [1_000, ...own.equity.map(num)];
      const steps = money.slice(1).map((m, i) => m / (money[i] as number) - 1);
      const mean = (vs: readonly number[]): number => vs.reduce((s, v) => s + v, 0) / vs.length;
      const moment = (k: number): number => mean(steps.map((s) => (s - mean(steps)) ** k));
      const wide = Math.sqrt(moment(2));
      const [first, last] = [num(mine(bars[0]?.o ?? 0n)), num(mine(bars.at(-1)?.c ?? 0n))];
      const inIt =
        own.trades.reduce((s, t) => s + num(t.entry.size) * ((t.why === 'end' ? COUNT * plan.spanMs : (t.exit?.at ?? 0)) - t.entry.at), 0) /
        (COUNT * plan.spanMs);
      const facts: Facts = {
        ...got,
        net: net(plan),
        trades: own.trades.length,
        shape: { sharpe: mean(steps) / wide, skew: moment(3) / wide ** 3, kurtosis: moment(4) / wide ** 4, count: COUNT },
        netAtDoubleCosts: net({
          ...plan,
          costs: { fee: '9', app: '4', spread: twice(costs.spread, 1), slip: twice(costs.slip, 1), delayMs: 8_000 },
        }),
        bestTrade: Math.max(0, ...own.trades.map((t) => num(t.net))).toFixed(8),
        netOfNeighbours: moved.map((ago) => net({ ...plan, wishes: wishes(bars, ago) })),
        netOfNudged: [1, 2].map((k) => nudged(bars, k)).map((other) => net({ ...plan, bars: other, wishes: wishes(other, back) })),
        held: (inIt * (last - first)).toFixed(8),
        days: COUNT / 6,
        coinMoved: last / first - 1,
        crowdedEntries: own.trades.filter((t) => 100n * t.entry.size > mine(bars.find((b) => b.t === t.entry.at)?.v ?? 0n)).length,
        hoursWithoutFunding: 0,
        // Which 100 random moments they are is the lab's own choice, so there is nothing to compare it with here. chance.test.ts tests it.
        luckIn100: got.luckIn100,
        noLuck: got.noLuck,
      };
      expect(got.noLuck === 'trades', again(seed, 'too few trades for luck')).toBe(own.trades.length < 30);
      expect(got.luckIn100 === null, again(seed, 'a number or a reason')).toBe(got.noLuck !== null);
      const numbers = (v: unknown): number[] =>
        v === null
          ? []
          : typeof v === 'object'
            ? Object.values(v as object).flatMap(numbers)
            : Number.isFinite(Number(v))
              ? [Number(v)]
              : [];
      for (const key of Object.keys(facts) as (keyof Facts)[]) {
        const [a, b] = [numbers(got[key]), numbers(facts[key])];
        if (a.length !== b.length || a.some((v, i) => Math.abs(v - (b[i] as number)) > 1e-6))
          throw new Error(again(seed, `${key} is ${a.join()}, not ${b.join()}`));
      }
      expect(got, again(seed, 'an honest strategy')).toMatchObject({ same: true, caughtAt: null });
      expect(got.cuts).toBeGreaterThan(5);
      expect(equity.length).toBe(COUNT);
      equity.forEach((m, i) => expect(Number(m), again(seed, `the money kept for candle ${i}`)).toBeCloseTo(money[i + 1] as number, 8));

      const tried: Tried = {
        tries: 1 + (seed % 7),
        sharpes: Array.from({ length: seed % 7 }, () => (roll() - 0.5) * (seed % 2)),
        finals: 0,
      };
      const { verdict } = judge(got, tried);
      expect(verdict, again(seed, JSON.stringify(facts))).toBe(verdictOf(facts, tried));
      met.set(verdict, (met.get(verdict) ?? 0) + 1);
      for (const k of [1, 2, 5]) {
        const joint = jointOf(
          theirs('1000'),
          Array.from({ length: k }, () => ({ facts: got, equity, tried })),
          COUNT,
        );
        expect(num(mine(joint.deepestFallPercent ?? -1n)), again(seed, 'the joint fall')).toBeCloseTo(
          num(fallOf(n('1000'), own.equity).percent),
          9,
        );
        if (facts.trades < 30) expect(joint.luck).toBeNull();
        else expect(joint.luck?.sure, again(seed, `the luck of ${k} copies`)).toBeCloseTo(sureOfIt(facts, tried), 5);
      }
    }
    console.log('Whole tests, met on the way:', JSON.stringify(Object.fromEntries(met)));
    if (ONE === undefined) expect(met.size).toBeGreaterThan(3);
  });
});
