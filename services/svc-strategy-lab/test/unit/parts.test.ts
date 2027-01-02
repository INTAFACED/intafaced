import { describe, expect, it } from 'vitest';
import { parseAmount as a } from '@intafaced/money-math';
import { dollars, judge, type Facts } from '../../src/engine/trust.js';
import { jointOf, type OneMarket } from '../../src/engine/joint.js';
import { doubled, withLengths, workOut, writtenIn } from '../../src/engine/work-out.js';
import { luckyBest, notLuck, shapeOf } from '../../src/engine/luck.js';
import { refuseHoles } from '../../src/market/history.js';
import type { Expr, Rules, Strategy } from '@intafaced/strategy-lab-contract';
import { candleOf } from '../../src/fx.js';
import { CodeProcess, TEST_LIMITS } from '../../src/signal/code.js';
import { rulesSignal } from '../../src/signal/rules.js';
import { dice, randomCandles } from '../support/candles.js';

const HOUR = 3_600_000;
const FACTS: Facts = {
  kind: 'try',
  start: '1000',
  net: '200',
  trades: 120,
  same: true,
  cuts: 12,
  caughtAt: null,
  shape: { sharpe: 0.06, skew: 0, kurtosis: 3, count: 4000 },
  netAtDoubleCosts: '80',
  bestTrade: '30',
  netOfNeighbours: ['120', '90'],
  netOfNudged: ['150', '140'],
  code: false,
  datesInCode: [],
  priceLevels: 0,
  numbers: 4,
  costs: { venueFeeBps: '4.5', spreadBps: '1', slippageBps: '1', delayMs: 2000 },
  held: '50',
  days: 400,
  coinMoved: 0.1,
  crowdedEntries: 0,
  hoursWithoutFunding: 0,
  luckIn100: 5,
  noLuck: null,
};
describe('the verdict', () => {
  // A change, the tries on this market, the verdict, and the held-back periods opened.
  const cases: [Partial<Facts>, number, string, number?][] = [
    [{}, 1, 'nothing_against_it'],
    [{}, 500, 'maybe_luck'],
    // No try saw the held-back days, so tries do not count there; opened held-back periods do.
    [{ kind: 'final' }, 500, 'nothing_against_it'],
    [{ kind: 'final' }, 1, 'maybe_luck', 500],
    [{ netOfNudged: ['150', '0'] }, 1, 'fragile'],
    [{ hoursWithoutFunding: 1 }, 1, 'not_known'],
    [{ cuts: 0 }, 1, 'not_known'],
    // One version in twenty that began at random moments may do as well, and no more.
    [{ luckIn100: 6 }, 1, 'maybe_luck'],
    [{ luckIn100: 6, kind: 'final' }, 1, 'maybe_luck'],
    // Without a comparison it is never said that nothing speaks against it.
    [{ luckIn100: null, noLuck: 'alike' }, 1, 'not_known'],
    [{ luckIn100: null, noLuck: 'money', kind: 'final' }, 1, 'not_known'],
    [{ hoursWithoutFunding: 1, net: '-1' }, 1, 'lost_money'],
    [{ code: true, netOfNeighbours: null }, 1, 'nothing_against_it'],
    [{ costs: { ...FACTS.costs, venueFeeBps: '0' } }, 1, 'fragile'],
    [{ costs: { ...FACTS.costs, spreadBps: '0', slippageBps: '0' } }, 1, 'fragile'],
    // Nearly nothing is nothing.
    [{ costs: { venueFeeBps: '0.0001', spreadBps: '0', slippageBps: '0.0001', delayMs: 0 } }, 1, 'fragile'],
    [{ costs: { ...FACTS.costs, delayMs: 0 } }, 1, 'fragile'],
    [{ costs: { ...FACTS.costs, delayMs: 199 } }, 1, 'fragile'],
    [{ costs: { ...FACTS.costs, delayMs: 200 } }, 1, 'nothing_against_it'],
    [{ costs: { ...FACTS.costs, venueFeeBps: '1.43' } }, 1, 'fragile'],
    [{ costs: { ...FACTS.costs, venueFeeBps: '1.44' } }, 1, 'nothing_against_it'],
    [{ costs: { ...FACTS.costs, spreadBps: '0.5', slippageBps: '0.2' } }, 1, 'fragile'],
    [{ costs: { ...FACTS.costs, spreadBps: '0.5', slippageBps: '0.25' } }, 1, 'nothing_against_it'],
    [{ netOfNudged: [] }, 1, 'not_known'],
    [{ held: '200' }, 1, 'fragile'],
    [{ held: '-900' }, 1, 'nothing_against_it'],
    [{ crowdedEntries: 61 }, 1, 'fragile'],
    [{ crowdedEntries: 60 }, 1, 'nothing_against_it'],
    [{ priceLevels: 6 }, 1, 'fragile'],
    [{ priceLevels: 1 }, 1, 'nothing_against_it'],
    [{ numbers: 41 }, 1, 'fragile'],
    [{ caughtAt: 'x' }, 1, 'broken'],
    [{ same: false }, 1, 'broken'],
    [{ trades: 29 }, 1, 'too_little'],
    [{ net: '-1' }, 1, 'lost_money'],
    [{ net: '-1', trades: 5 }, 1, 'lost_money'],
    [{ net: '0', trades: 0 }, 1, 'too_little'],
    [{ net: '-1', kind: 'final' }, 1, 'failed_held_back'],
    [{ netAtDoubleCosts: '-1' }, 1, 'fragile'],
    [{ bestTrade: '201' }, 1, 'fragile'],
    [{ netOfNeighbours: ['1', '-1'] }, 1, 'fragile'],
    [{ shape: null }, 1, 'maybe_luck'],
  ];
  it.each(cases)('%j after %i tries is %s', (change, tries, verdict, finals = 1) => {
    expect(judge({ ...FACTS, ...change }, { tries, sharpes: [], finals }).verdict).toBe(verdict);
  });
  it('reports the final period without assuming the first period was good', () => {
    const out = judge({ ...FACTS, net: '-4.68', kind: 'final' }, { tries: 1, sharpes: [], finals: 1 });
    expect(out.verdict).toBe('failed_held_back');
    expect(out.says).toContain('lost $4.68');
    expect(out.says).not.toContain('looked good');
  });
  // Catches: an idea whose final check is gone that looks as well proven as one that still has it, or passed it.
  it('nothing speaks for an idea that can never be checked on days nobody had seen', () => {
    for (const noUnseen of ['lost', 'none'] as const)
      for (const [change, tries, verdict, finals = 1] of cases) {
        const f = { ...FACTS, ...change };
        const { verdict: now, says, checks } = judge(f, { tries, sharpes: [], finals }, noUnseen);
        const isTry = f.kind === 'try';
        // What was worse stays as bad as it was, and a final check is one of its own.
        expect(now).toBe(isTry && verdict === 'nothing_against_it' ? 'not_known' : verdict);
        const said = checks.find((c) => c.name === 'unseen_days');
        expect(said?.state).toBe(isTry ? 'not_known' : undefined);
        if (isTry && verdict === 'nothing_against_it') expect(says).toContain(said?.says);
      }
  });
  it('names the costs that are too low as they were given, never as 0', () => {
    const says = (costs: Partial<Facts['costs']>) =>
      judge({ ...FACTS, costs: { ...FACTS.costs, ...costs } }, { tries: 1, sharpes: [], finals: 1 }).checks.find((c) => c.name === 'costs');
    const low = says({ venueFeeBps: '0.0001', spreadBps: '0.0002', slippageBps: '0.0003' });
    expect(low).toMatchObject({
      state: 'bad',
      says: expect.stringMatching(/fee of 0\.000001%.*less than 0\.0144%.*0\.000002% between.*0\.000003% for a worse price/),
    });
    expect(says({ venueFeeBps: '4.4999' })).toMatchObject({
      state: 'watch',
      says: expect.stringContaining('a trading fee of 0.044999%. Most people pay 0.045%'),
    });
    expect(says({ delayMs: 0 })).toMatchObject({ state: 'bad', says: expect.stringContaining('arrive after 0 seconds') });
    expect(says({})).toBeUndefined();
  });
  it('without real costs every verdict says so, and none is ever that it held up', () => {
    const free = { ...FACTS.costs, spreadBps: '0', slippageBps: '0', delayMs: 0 };
    const seen = new Set<string>();
    for (const [change, tries, , finals = 1] of cases) {
      const real = judge({ ...FACTS, ...change, costs: FACTS.costs }, { tries, sharpes: [], finals });
      const none = judge({ ...FACTS, ...change, costs: free }, { tries, sharpes: [], finals });
      expect([real.realCosts, none.realCosts]).toEqual([true, false]);
      expect(none.verdict).not.toBe('nothing_against_it');
      expect(none.says).not.toContain('after costs');
      expect(real.says).not.toContain('without real costs');
      if (none.verdict !== 'broken') expect(none.says).toContain('without real costs');
      seen.add(none.verdict);
    }
    expect([...seen].sort()).toEqual(['broken', 'failed_held_back', 'fragile', 'lost_money', 'maybe_luck', 'too_little']);
  });
  it('every check is a sentence for somebody who never traded: no short forms, no hundredths of a percent, no thousandths of a second', () => {
    const odd: Partial<Facts>[] = [
      ...cases.map(([change]) => change),
      { datesInCode: ['2026-10-10'] },
      { costs: { ...FACTS.costs, venueFeeBps: '3' } },
      { luckIn100: null, noLuck: 'trades', trades: 12 },
      { bestTrade: '0', net: '-20' },
      { netOfNudged: ['-1', '-2'], netOfNeighbours: ['-3', '0'], netAtDoubleCosts: '-8' },
      { coinMoved: -0.2, hoursWithoutFunding: 3 },
    ];
    for (const change of odd)
      for (const tries of [1, 40]) {
        const t = judge({ ...FACTS, ...change }, { tries, sharpes: [0.01], finals: 2 });
        for (const says of [t.says, ...t.checks.map((c) => c.says)]) {
          expect(says).not.toMatch(/\b(bps|ms|pct|avg|vs|ema|sma|rsi|bias|sharpe|funding|slippage|spread|venue|NaN|undefined|null)\b/i);
          expect(says).toMatch(/^[A-Z0-9].*\.$/);
          expect(says).not.toMatch(/\.\.|\s\s|\$-|--|lost -/);
        }
      }
    const { checks } = judge({ ...FACTS, net: '-13.3', netAtDoubleCosts: '-28.8', bestTrade: '4' }, { tries: 1, sharpes: [], finals: 1 });
    const says = (name: string) => checks.find((c) => c.name === name)?.says;
    expect(says('double_costs')).toBe('If all of it cost twice as much, it would have lost $28.80. As it is, it lost $13.30.');
    expect(says('one_trade')).toBe('Without its best trade, which made $4, it would have lost $17.30.');
  });
  it('a loss is never called luck: there is no gain that luck could have made', () => {
    const said = (change: Partial<Facts>, name: string): string => {
      const { checks } = judge({ ...FACTS, net: '-390.12', ...change }, { tries: 3, sharpes: [0.01], finals: 1 });
      return checks.find((c) => c.name === name)?.says ?? '';
    };
    for (const kind of ['try', 'final'] as const)
      expect(said({ kind }, 'tries')).toMatch(/ It lost \$390\.12, so there is no gain here that luck could have made\.$/);
    expect(said({ luckIn100: 40 }, 'random_moments')).toMatch(
      /40 of them did at least as well\. So its moments were no better than chance\.$/,
    );
    expect(said({ luckIn100: 2 }, 'random_moments')).toMatch(/better than chance, but not good enough to make money\.$/);
    expect(said({ net: '390.12' }, 'tries')).toContain('worthless ideas');
  });
  it('is never surer than what is known of the cost of holding', () => {
    const known = judge(FACTS, { tries: 1, sharpes: [], finals: 1 });
    expect([known.verdict, known.says]).toEqual(['nothing_against_it', expect.stringMatching(/^It made \$200 after costs, /)]);
    // Whatever else is said of it: the gain is one after the costs that are known, and what is missing is said.
    for (const change of [
      {},
      { trades: 12 },
      { luckIn100: 40 },
      { netAtDoubleCosts: '-1' },
      { net: '-1' },
      { kind: 'final' },
    ] as Partial<Facts>[])
      for (const hoursWithoutFunding of [1, 3_000]) {
        const t = judge({ ...FACTS, ...change, hoursWithoutFunding }, { tries: 1, sharpes: [], finals: 1 });
        expect(t.verdict).not.toBe('nothing_against_it');
        expect(t.says).toContain('after the costs we know');
        expect(t.says).not.toContain('after costs');
        expect(t.checks.find((c) => c.name === 'funding')?.state).toBe('not_known');
      }
  });
  it('a gain from a few trades is praised nowhere', () => {
    const lucky = { shape: { sharpe: 0.2, skew: 0, kurtosis: 3, count: 4_000 }, luckIn100: null, noLuck: 'trades' } as const;
    const tries = (trades: number, net = '200') => {
      const t = judge({ ...FACTS, ...lucky, trades, net }, { tries: 1, sharpes: [], finals: 1 });
      return { says: t.says, check: t.checks.find((c) => c.name === 'tries') };
    };
    for (const trades of [1, 5, 29]) {
      expect(tries(trades).says).toMatch(/^Too few trades to say anything\. /);
      expect(tries(trades).check).toEqual({
        name: 'tries',
        state: 'not_known',
        says: expect.stringMatching(/too few trades to compare with luck\.$/),
      });
    }
    expect(tries(30).check).toMatchObject({ state: 'good', says: expect.stringContaining('Luck alone hardly does that.') });
    // Catches: "over 1 trades", under the result of an idea that buys once and holds.
    expect(tries(1, '0.72').says).toContain('It made $0.72 after costs, over 1 trade; that');
    expect(tries(2, '0.72').says).toContain('over 2 trades; that');
  });
  it('money that ran out is said, and never comes with praise', () => {
    const t = judge({ ...FACTS, ranOutAt: '2026-10-10T10:00:00.000Z' }, { tries: 1, sharpes: [], finals: 1 });
    expect([t.verdict, t.checks.find((c) => c.name === 'money_ran_out')?.state]).toEqual(['fragile', 'bad']);
    expect(judge(FACTS, { tries: 1, sharpes: [], finals: 1 }).checks.some((c) => c.name === 'money_ran_out')).toBe(false);
  });
  it('doubles from costs that somebody really pays', () => {
    const none = { venueFeeBps: 0n, appFeeBps: 0n, spreadBps: 0n, slippageBps: 0n, delayMs: 0 };
    // The price runs with the root of the time: four times as long is twice as far.
    expect(doubled(none, HOUR)).toEqual({ venueFeeBps: a('9'), appFeeBps: 0n, spreadBps: a('2'), slippageBps: a('2'), delayMs: 4_000 });
    expect(doubled({ venueFeeBps: a('6'), appFeeBps: a('2'), spreadBps: a('3'), slippageBps: a('4'), delayMs: HOUR / 2 }, HOUR)).toEqual({
      venueFeeBps: a('12'),
      appFeeBps: a('4'),
      spreadBps: a('6'),
      slippageBps: a('8'),
      delayMs: HOUR - 1,
    });
  });
  it('tries on other candle lengths count by what they show in a day', () => {
    // The Sharpe ratio of a day candle is as much as the root of 24 smaller ones of an hour.
    const hourly = judge({ ...FACTS, days: 4_000 / 24 }, { tries: 6, sharpes: [0.5, -0.5, 0.5, -0.5, 0.5, -0.5], finals: 0 });
    const daily = judge({ ...FACTS, days: 4_000 }, { tries: 6, sharpes: [0.5, -0.5, 0.5, -0.5, 0.5, -0.5], finals: 0 });
    const spread = 0.5 / Math.sqrt(24);
    const own = notLuck(
      FACTS.shape as NonNullable<Facts['shape']>,
      6,
      [1, -1, 1, -1, 1, -1].map((s) => s * spread),
    );
    expect(hourly.checks.find((c) => c.name === 'tries')?.says).toContain(
      `Of 100 people who try 6 worthless ideas each, ${Math.floor(own * 100)} would have a best one that looks worse.`,
    );
    expect(daily.checks.find((c) => c.name === 'tries')?.says).toContain('each, 0 would have');
  });
  it('says in its first sentence what it could not check', () => {
    const says = (change: Partial<Facts>): string => judge({ ...FACTS, ...change }, { tries: 1, sharpes: [], finals: 1 }).says;
    expect(says({ code: true, netOfNeighbours: null })).toContain('Not known: We cannot tell which numbers in your code are lengths');
    expect(says({ hoursWithoutFunding: 7 })).toContain('For 7 hours');
    expect(says({})).not.toContain('Not known');
  });
  it('making more copies of a try never makes it look better', () => {
    const shape = { sharpe: 0.045, skew: 0, kurtosis: 3, count: 4_000 };
    const roll = dice(11);
    const real = Array.from({ length: 12 }, () => (roll() - 0.5) * 0.1);
    let before = 1;
    for (let copies = 0; copies <= 400; copies += 20) {
      const all = [...real, ...Array.from({ length: copies }, (_, i) => 0.045 + i * 1e-7)];
      const sure = notLuck(shape, all.length, all);
      expect(sure).toBeLessThanOrEqual(before);
      before = sure;
    }
    expect(luckyBest(412, 1)).toBeGreaterThan(luckyBest(12, 1));
  });
  it('sees prices written into rules, and not the levels of an RSI', () => {
    const strategy = (enterLong: Expr, lines: Rules['lines'] = []): Strategy => ({
      format: 'strategy-lab/1',
      name: 'x',
      coin: 'BTC',
      interval: '1h',
      size: { usd: '100' },
      stopPercent: '2',
      signal: { kind: 'rules', inputs: [], lines, enterLong },
    });
    const close: Expr = { price: 'close' };
    const either = (a: Expr, b: Expr): Expr => ({ op: 'or', a, b });
    const at = (n: string): Expr => ({ op: '==', a: close, b: { num: n } });
    expect(writtenIn(strategy(either(at('101.5'), either(at('99'), at('98.25')))))).toMatchObject({ priceLevels: 3, numbers: 3 });
    expect(
      writtenIn(
        strategy({ op: '>', a: { line: 'mid' }, b: { num: '90000' } }, [{ name: 'mid', is: { fn: 'sma', args: [close, { num: '20' }] } }]),
      ),
    ).toMatchObject({ priceLevels: 1 });
    expect(writtenIn(strategy({ fn: 'crossover', args: [{ fn: 'rsi', args: [close, { num: '14' }] }, { num: '30' }] }))).toMatchObject({
      priceLevels: 0,
      numbers: 2,
    });
  });
  it('never promises anything', () => {
    const facts: Facts[] = [FACTS, { ...FACTS, kind: 'final' }, { ...FACTS, net: '-5' }];
    for (const t of [1, 1000].flatMap((n) => facts.map((f) => judge(f, { tries: n, sharpes: [], finals: n })))) {
      expect(`${t.says} ${t.checks.map((c) => c.says).join(' ')}`).not.toMatch(
        /will (earn|make|profit|return)|guarantee|expected (return|profit)|safe|recommend/i,
      );
    }
  });
});

describe('several markets together', () => {
  const COUNT = 1_000;
  const series = (seed: number, drift: number): string[] => {
    const roll = dice(seed);
    let money = 1_000;
    return Array.from({ length: COUNT }, () => (money += roll() - 0.5 + drift).toFixed(8));
  };
  const market = (equity: string[] | null, more: Partial<OneMarket['tried']> = {}, trades = 60): OneMarket => {
    const closes = (equity ?? []).map(Number);
    return {
      equity,
      tried: { tries: 1, sharpes: [], ...more },
      facts: { trades, days: COUNT / 24, shape: shapeOf(closes.map((m, i) => m / (closes[i - 1] ?? 1_000) - 1)) },
    };
  };
  const of = (...markets: OneMarket[]) => jointOf(a('1000'), markets, COUNT);
  const good = series(1, 0.03);

  it('the same market several times says what it says once', () => {
    const wide = { tries: 6, sharpes: [0.4, -0.4, 0.4, -0.4, 0.4, -0.4] };
    for (const tried of [{}, { tries: 40 }, wide]) {
      const one = of(market(good, tried));
      for (const k of [2, 3, 7]) {
        const all = of(...Array.from({ length: k }, () => market(good, tried)));
        expect(all.luck?.sure).toBeCloseTo(one.luck?.sure ?? -1, 9);
        expect(all.luck).toMatchObject({ tries: one.luck?.tries, alone: false });
        expect(Number(all.deepestFallPercent)).toBeCloseTo(Number(one.deepestFallPercent), -10);
        expect(all.likeSeparate).toBeCloseTo(1, 6);
      }
    }
    // Many and very different tries on one of the markets hold for the whole of it.
    expect(of(market(good)).luck?.sure).toBeGreaterThan(0.95);
    expect(of(market(good), market(good, wide)).luck?.sure).toBeCloseTo(of(market(good, wide)).luck?.sure ?? -1, 9);
    expect(of(market(good, wide)).luck?.sure).toBeLessThan(0.5);
  });

  it('never says more than the best market alone', () => {
    const weak = [11, 12, 13, 14, 15, 16].map((seed) => market(series(seed, 0.02)));
    const alone = Math.max(...weak.map((m) => of(m).luck?.sure ?? 0));
    expect(of(...weak).luck).toMatchObject({ sure: alone, alone: true });
  });

  it('finds a fall that lasted one candle', () => {
    const dip = Array.from({ length: COUNT }, (_, i) => (i === 102 ? '549.2' : '1000'));
    expect(of(market(dip), market(dip)).deepestFallPercent).toBe(a('45.08'));
    const other = Array.from({ length: COUNT }, (_, i) => (i === 500 ? '549.2' : '1000'));
    expect(of(market(dip), market(other)).deepestFallPercent).toBe(a('22.54'));
  });

  it('gives no number for too few trades, for the same trades twice, or for money that was not kept', () => {
    expect(of(market(good, {}, 14), market(series(2, 0.03), {}, 15)).luck).toBeNull();
    expect(of(market(good, {}, 20), market(series(2, 0.03), {}, 20)).luck).not.toBeNull();
    expect(of(market(good, {}, 20), market(good, {}, 20)).luck).toBeNull();
    for (const lost of [null, good.slice(1)])
      expect(of(market(good), { ...market(good), equity: lost })).toEqual({ deepestFallPercent: null, likeSeparate: null, luck: null });
  });

  it('is worked out also when the money went under nothing', () => {
    const gone = Array.from({ length: COUNT }, (_, i) => (i < 50 ? '1000' : i < 80 ? '-500' : String(-500 - (i % 3))));
    const both = of(market(gone), market(gone));
    expect(both.deepestFallPercent).toBe(a('150.2'));
    expect(both.luck?.sure).toBeLessThan(0.5);
  });
});

describe("a trader's code", () => {
  it('has a limit on all its work together, also when each candle stays under its own', async () => {
    const process = await CodeProcess.start({ ...TEST_LIMITS, candleMs: 2_000, totalMs: 300 });
    try {
      const signal = await process.signal({
        kind: 'code',
        language: 'javascript',
        inputs: [],
        source: 'function onBar() { let x = 0; for (let i = 0; i < 1e6; i += 1) x += i; }',
      });
      const candle = candleOf([0, '1', '1', '1', '1', '1']);
      const all = (async () => {
        for (let i = 0; i < 500; i += 1) await signal.next(candle, 'flat');
      })();
      await expect(all).rejects.toMatchObject({ code: 'lab.code_too_slow', detail: expect.stringContaining('in all') });
    } finally {
      process.end();
    }
  });
});

describe('prices learned by heart', () => {
  it('in code, hidden in a text without a number too many, they fail as soon as prices differ a little', async () => {
    const bars = randomCandles(8, 3_000, HOUR);
    // Buys at every close that the next ten candles rose from: known only because the past is written into the code.
    const at = bars.flatMap((b, i) =>
      i % 12 === 0 && (bars[i + 10]?.c ?? 0n) > (b.c * 101n) / 100n
        ? [
            String(Number(b.c / 10n ** 17n))
              .split('')
              .map((d) => 'abcdefghij'[Number(d)])
              .join(''),
          ]
        : [],
    );
    const source = `const known = '${at.join(' ')}'.split(' ');
let left = 0;
function onBar(bar) {
  const word = String(Math.round(bar.close * 10)).split('').map((d) => 'abcdefghij'[+d]).join('');
  if (known.includes(word)) { left = 10; return 'long'; }
  if (left > 0 && --left === 0) return 'flat';
}`;
    const { facts, report } = await workOut({
      kind: 'try',
      bars,
      tradeFrom: 0,
      spanMs: HOUR,
      funding: new Map(bars.map((b) => [b.t, 0n])),
      sizeDecimals: 5,
      money: a('1000'),
      costs: { venueFeeBps: a('4.5'), appFeeBps: a('2'), spreadBps: a('1'), slippageBps: a('1'), delayMs: 2_000 },
      strategy: {
        format: 'strategy-lab/1',
        name: 'x',
        coin: 'BTC',
        interval: '1h',
        size: { usd: '900' },
        stopPercent: '20',
        signal: { kind: 'code', language: 'javascript', source, inputs: [] },
      },
    });
    expect(report.trades).toBeGreaterThan(30);
    expect(Number(report.net)).toBeGreaterThan(300);
    const trust = judge(facts, { tries: 1, sharpes: [], finals: 0 });
    expect(trust.checks.find((c) => c.name === 'other_prices')?.state).toBe('bad');
    expect(trust.verdict).toBe('fragile');
  });
});

describe('small pieces', () => {
  it('still moves a length that is already the longest', () => {
    const longest = {
      kind: 'rules' as const,
      inputs: [],
      lines: [],
      enterLong: {
        op: '>' as const,
        a: { price: 'close' as const },
        b: { fn: 'sma' as const, args: [{ price: 'close' as const }, { num: '500' }] },
      },
    };
    expect(JSON.stringify(withLengths(longest, 1.2))).toContain('"600"');
    expect(() => rulesSignal(withLengths(longest, 1.2) as Rules)).not.toThrow();
  });
  it('names the holes and the longest whole stretch', () => {
    const rows = [0, 1, 4, 5, 6, 7, 9].map((h) => [h * HOUR, '1', '1', '1', '1', '1'] as const);
    expect(() => refuseHoles(rows, { from: 0, to: 10 * HOUR }, '1h')).toThrow(
      /2 holes.*1970-01-01T02:00:00.000Z to 1970-01-01T04:00:00.000Z.*longest.*T04:00:00.000Z to 1970-01-01T08:00:00.000Z/,
    );
  });
  it('moves lengths and nothing else', () => {
    const rules = {
      kind: 'rules' as const,
      inputs: [
        { name: 'n', value: '10' },
        { name: 'level', value: '30' },
      ],
      lines: [],
      enterLong: {
        op: '<' as const,
        a: { fn: 'rsi' as const, args: [{ price: 'close' as const }, { input: 'n' }] },
        b: { input: 'level' },
      },
    };
    expect(withLengths(rules, 1.2)?.inputs).toEqual([
      { name: 'n', value: '12' },
      { name: 'level', value: '30' },
    ]);
    expect(withLengths({ ...rules, enterLong: { op: '>', a: { price: 'close' }, b: { num: '5' } } }, 1.2)).toBeNull();
    // Looking far back is a length too. The shape of the last few candles is not.
    const back = (ago: number): Rules => ({
      kind: 'rules',
      inputs: [],
      lines: [],
      enterLong: { op: '>', a: { price: 'close' }, b: { of: { price: 'close' }, ago } },
    });
    expect([withLengths(back(5), 0.8), withLengths(back(24), 1.2), withLengths(back(4), 1.2)]).toEqual([back(4), back(29), null]);
  });
});

it.each([
  ['0', '$0'],
  ['28.8', '$28.80'],
  ['-13.3047', '-$13.30'],
  ['999.999', '$1,000'],
  ['1537.914', '$1,537.91'],
  ['1234567', '$1,234,567'],
  ['0.0004123', '$0.0004'],
  ['0.000000012', '$0.00000001'],
])('%s dollars are said as %s', (amount, said) => {
  expect(dollars(a(amount))).toBe(said);
});
