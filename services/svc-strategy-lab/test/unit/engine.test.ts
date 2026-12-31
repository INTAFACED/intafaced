import { describe, expect, it } from 'vitest';
import { formatAmount, mul, parseAmount } from '@intafaced/money-math';
import type { Expr, Rules } from '@intafaced/strategy-lab-contract';
import { likeSeparate, luckyBest, normalAt, normalBelow, notLuck, shapeOf } from '../../src/engine/luck.js';
import { falseFuture, lookForPeeking, type Play } from '../../src/engine/peek.js';
import { curveOf, moneyReport } from '../../src/engine/report.js';
import { feeOf, runEngine, type Costs, type EngineInput, type EngineResult, type Fill } from '../../src/engine/run.js';
import { returnsOf } from '../../src/engine/trust.js';
import type { Candle } from '../../src/fx.js';
import { rulesSignal } from '../../src/signal/rules.js';
import type { Signal, Wish } from '../../src/signal/signal.js';
import { randomCandles, dice } from '../support/candles.js';

const HOUR = 3_600_000;
const COIN = { start: 1n, open: 1n, bars: [] };
const a = parseAmount;
const FREE: Costs = { venueFeeBps: 0n, appFeeBps: 0n, spreadBps: 0n, slippageBps: 0n, delayMs: 0 };
const REAL: Costs = { venueFeeBps: a('4.5'), appFeeBps: a('2'), spreadBps: a('1'), slippageBps: a('1.5'), delayMs: 2_000 };
const ema = (n: number): Expr => ({ fn: 'ema', args: [{ price: 'close' }, { num: String(n) }] });
const sma = (n: number): Expr => ({ fn: 'sma', args: [{ price: 'close' }, { num: String(n) }] });
const cross = (fast: Expr, slow: Expr): Rules => ({
  kind: 'rules',
  inputs: [],
  lines: [],
  enterLong: { fn: 'crossover', args: [fast, slow] },
  exitLong: { fn: 'crossunder', args: [fast, slow] },
});
const input = (bars: readonly Candle[], signal: Signal, more: Partial<EngineInput> = {}): EngineInput => ({
  bars,
  spanMs: HOUR,
  tradeFrom: 0,
  signal,
  size: { usd: '500' },
  stopPercent: a('3'),
  targetPercent: null,
  money: a('1000'),
  costs: FREE,
  funding: new Map(),
  sizeDecimals: 5,
  closeAtEnd: true,
  ...more,
});
const bar = (i: number, o: string, h: string, l: string, c: string): Candle => ({
  t: i * HOUR,
  o: a(o),
  h: a(h),
  l: a(l),
  c: a(c),
  v: a('100'),
});
const NOTHING: Wish = { enterLong: false, exitLong: false, enterShort: false, exitShort: false };
/** Says what it is told at the n-th candle. */
const scripted = (at: Record<number, Partial<Wish>>): Signal => {
  let i = -1;
  return { next: () => ({ ...NOTHING, ...at[(i += 1)] }) };
};

describe('one trade, worked out by hand', () => {
  const bars = [
    bar(0, '100', '101', '99', '100'),
    bar(1, '100', '104', '99', '103'),
    bar(2, '104', '106', '103', '105'),
    bar(3, '106', '107', '105', '106'),
  ];

  it('decides at a close and fills at the next open, with every cost', async () => {
    const costs: Costs = { venueFeeBps: a('10'), appFeeBps: a('5'), spreadBps: a('20'), slippageBps: a('30'), delayMs: HOUR / 4 };
    const funding = new Map([
      [1 * HOUR, a('0.01')],
      [2 * HOUR, a('0.01')],
      [3 * HOUR, a('0.01')],
    ]);
    const r = await runEngine(input(bars, scripted({ 0: { enterLong: true }, 2: { exitLong: true } }), { costs, funding }));
    const [t] = r.trades;
    // $500 at the close of 100 is 5 coins. Bought at the open of 100: half of 20 bps spread 0.1, 30 bps slippage 0.3, half the way up in a quarter of the hour 2.
    expect(t?.entry).toMatchObject({
      at: HOUR,
      buy: true,
      size: a('5'),
      base: a('100'),
      price: a('102.4'),
      spread: a('0.5'),
      slippage: a('1.5'),
      delay: a('10'),
    });
    // Sold at the open of 106, moved down: 0.106 + 0.318 + half of (106 - 105).
    expect(formatAmount(t?.exit?.price ?? 0n)).toBe('105.076');
    // Funding at 02:00 on the open of 104 and at 03:00 on 106. At 01:00 it was not holding yet.
    expect(formatAmount(t?.funding ?? 0n)).toBe('10.5');
    // 512 in, 525.38 out, 0.15% of each in fees, 10.5 funding.
    expect(formatAmount(t?.net ?? 0n)).toBe(formatAmount(a('525.38') - a('512') - a('0.768') - a('0.78807') - a('10.5')));
    expect(r.end).toBe(a('1000') + (t?.net ?? 0n));
  });

  it('takes the stop when a candle could have hit it, and the open when the candle starts past it', async () => {
    const inside = [...bars.slice(0, 2), bar(2, '103', '110', '96', '109')];
    const r = await runEngine(input(inside, scripted({ 0: { enterLong: true } })));
    expect(r.trades[0]).toMatchObject({ exitKind: 'stop', exit: { base: a('97') } });
    const past = [...bars.slice(0, 2), bar(2, '90', '95', '88', '94')];
    expect((await runEngine(input(past, scripted({ 0: { enterLong: true } })))).trades[0]).toMatchObject({
      exitKind: 'stop',
      exit: { base: a('90') },
    });
    const short = [...bars.slice(0, 2), bar(2, '103', '104', '95', '96')];
    expect((await runEngine(input(short, scripted({ 0: { enterShort: true } })))).trades[0]).toMatchObject({
      exitKind: 'stop',
      exit: { base: a('103') },
      entry: { buy: false },
    });
  });

  it('charges funding on the candle that hits the stop, but never credits any', async () => {
    const day = 24 * HOUR;
    const bars = [0, 1, 2].map((i): Candle => ({
      t: i * day,
      o: a('100'),
      h: a(i === 1 ? '104' : '100'),
      l: a(i === 1 ? '96' : '100'),
      c: a('100'),
      v: a('100'),
    }));
    const funding = new Map(Array.from({ length: 72 }, (_, h) => [h * HOUR, a('0.001')] as const));
    const go = (wish: Partial<Wish>) => runEngine(input(bars, scripted({ 0: wish }), { spanMs: day, funding }));
    const [short, long] = [(await go({ enterShort: true })).trades[0], (await go({ enterLong: true })).trades[0]];
    expect([short?.exitKind, long?.exitKind]).toEqual(['stop', 'stop']);
    // The rate is positive: longs pay, shorts would receive. 5 coins at 100, 23 hours inside the candle.
    expect(short?.funding).toBe(0n);
    expect(long?.funding).toBe(a('11.5'));
  });
  describe('money that is gone does not come back', () => {
    const all = { size: { percentOfMoney: '100' }, stopPercent: a('50') } as const;
    const flat = (from: number, to: number, price: string) =>
      Array.from({ length: to - from }, (_, i) => bar(from + i, price, price, price, price));
    const hourly = (rate: string) => new Map(Array.from({ length: 40 }, (_, h) => [h * HOUR, a(rate)] as const));

    it('a short whose price doubles inside a candle and comes back has lost at its stop', async () => {
      const short = (high: string) =>
        runEngine(
          input([...flat(0, 3, '100'), bar(3, '100', high, '99', '100'), ...flat(4, 8, '80')], scripted({ 0: { enterShort: true } }), all),
        );
      const doubled = await short('210');
      expect(doubled.trades.map((t) => [t.exitKind, t.net])).toEqual([['stop', a('-500')]]);
      expect(doubled.end).toBe(a('500'));
      // Below its stop it goes on, and the fall to 80 is its gain.
      expect((await short('149')).end).toBe(a('1200'));
    });
    it('a short that jumps past everything ends there, and nothing is traded with money that is not there', async () => {
      const play = (jump: string) =>
        runEngine(
          input(
            [...flat(0, 3, '100'), ...flat(3, 5, jump), ...flat(5, 9, '50')],
            scripted({ 0: { enterShort: true }, 4: { enterShort: true } }),
            all,
          ),
        );
      const gone = await play('250');
      expect([gone.trades.length, gone.end, gone.skipped.length]).toEqual([1, a('-500'), 1]);
      expect((await play('140')).end).toBe(a('1500'));
    });
    it.each([
      ['long', '0.1', '0.01', '1000'],
      ['short', '-0.1', '-0.01', '10'],
    ] as const)(
      'a %s is closed when holding it has eaten the money behind it, and a later rise does not bring it back',
      async (side, eats, nibbles, later) => {
        const wish = side === 'long' ? { enterLong: true } : { enterShort: true };
        const play = (rate: string) =>
          runEngine(input([...flat(0, 15, '100'), ...flat(15, 20, later)], scripted({ 0: wish }), { ...all, funding: hourly(rate) }));
        const eaten = await play(eats);
        // 10 coins at 100, and $100 an hour: after nine of them $100 are left, less than a sixth of what is held.
        expect([eaten.trades.length, eaten.trades[0]?.exit?.at, eaten.end, eaten.ranOutAt]).toEqual([1, 10 * HOUR, a('100'), 10 * HOUR]);
        expect(eaten.equity.at(-1)?.money).toBe(a('100'));
        const held = await play(nibbles);
        expect(held.end).toBeGreaterThan(a('1500'));
        expect(held.ranOutAt).toBeNull();
      },
    );
  });
  it('turns around in one step, and leaves at the target only at a close', async () => {
    const turn = await runEngine(input(bars, scripted({ 0: { enterLong: true }, 1: { enterShort: true } }), { stopPercent: a('20') }));
    expect(turn.trades.map((t) => [t.long, t.exitKind, t.entry.at / HOUR])).toEqual([
      [true, 'turned', 1],
      [false, 'end', 2],
    ]);
    const target = await runEngine(input(bars, scripted({ 0: { enterLong: true } }), { targetPercent: a('4') }));
    // The high of 104 touched 4% inside candle 1; the close of candle 2 is the first one there.
    expect(target.trades[0]).toMatchObject({ exitKind: 'target', exitDecidedAt: 2 * HOUR, exit: { at: 3 * HOUR } });
  });

  it('does not borrow, and does not send what the venue would refuse', async () => {
    const poor = await runEngine(input(bars, scripted({ 0: { enterLong: true } }), { money: a('400') }));
    expect([poor.trades.length, poor.skipped[0]?.why]).toEqual([0, expect.stringContaining('not enough money')]);
    const small = await runEngine(input(bars, scripted({ 0: { enterLong: true } }), { size: { percentOfMoney: '0.5' } }));
    expect(small.skipped[0]?.why).toContain('$10');
    const both = await runEngine(input(bars, scripted({ 0: { enterLong: true, enterShort: true } })));
    expect([both.trades.length, both.skipped.length]).toEqual([0, 1]);
  });
});

describe('crashes and gaps', () => {
  const paid = (f: Fill): bigint => feeOf(f) - f.cash;

  it('a sale whose costs are more than the price brings nothing, and nobody is paid a fee', async () => {
    const costs: Costs = { venueFeeBps: a('500'), appFeeBps: a('200'), spreadBps: a('1000'), slippageBps: a('1000'), delayMs: HOUR - 1 };
    const crash = [bar(0, '100', '100', '100', '100'), bar(1, '100', '100', '5', '10'), bar(2, '10', '10', '10', '10')];
    const short = await runEngine(input(crash, scripted({ 0: { enterShort: true } }), { costs, stopPercent: a('50') }));
    // 5 coins at 100. Half the spread is 5, the slippage 10, and the delay takes the 85 that are left of each.
    expect(short.trades[0]?.entry).toMatchObject({
      price: 0n,
      cash: 0n,
      venueFee: 0n,
      appFee: 0n,
      spread: a('25'),
      slippage: a('50'),
      delay: a('425'),
    });
    // Bought back at 10 and 15% more, with 7% of fees.
    expect(formatAmount(short.trades[0]?.net ?? 0n)).toBe('-61.525');
    const m = moneyReport(short, a('1000'), { bars: crash, tradeFrom: 0 });
    expect([m.gross, m.venueFees, m.appFees, m.net]).toEqual(['450', '2.875', '1.15', '-61.525']);
    // A long sold into the same crash loses what it cost and not a cent more.
    const later = [bar(0, '100', '100', '100', '100'), bar(1, '100', '100', '100', '100'), bar(2, '100', '100', '5', '10')];
    const long = await runEngine(
      input(later, scripted({ 0: { enterLong: true }, 1: { exitLong: true } }), { costs, stopPercent: a('50') }),
    );
    expect(long.trades[0]?.exit).toMatchObject({ cash: 0n, venueFee: 0n, appFee: 0n });
    expect(-(long.trades[0]?.net ?? 0n)).toBe(paid(long.trades[0]?.entry as Fill));
  });

  it('a long never pays more than the money there is, also when the price jumps before the fill', async () => {
    const costs: Costs = { venueFeeBps: a('4.5'), appFeeBps: a('2'), spreadBps: a('2'), slippageBps: a('2'), delayMs: 0 };
    const jump = [bar(0, '100', '100', '100', '100'), bar(1, '200', '200', '199', '199'), bar(2, '50', '50', '50', '50')];
    const r = await runEngine(input(jump, scripted({ 0: { enterLong: true } }), { costs, size: { percentOfMoney: '100' } }));
    // 1000 / (200.06 x 1.00065) = 4.99525..., rounded down to the venue's five decimals. It was 10 at the close of 100.
    expect(formatAmount(r.trades[0]?.entry.size ?? 0n)).toBe('4.99525');
    expect(paid(r.trades[0]?.entry as Fill)).toBeLessThanOrEqual(a('1000'));
    expect(r.end).toBeGreaterThan(0n);
    // A short is not worth more than the money either, and half of the money still fits after a jump.
    const short = await runEngine(input(jump, scripted({ 0: { enterShort: true } }), { costs, size: { percentOfMoney: '100' } }));
    expect(formatAmount(short.trades[0]?.entry.size ?? 0n)).toBe('5');
    const part = await runEngine(input(jump, scripted({ 0: { enterLong: true } }), { size: { percentOfMoney: '40' } }));
    expect(formatAmount(part.trades[0]?.entry.size ?? 0n)).toBe('4');
  });

  it('skips the entry, with a reason, when too little is left for the smallest order', async () => {
    const r = await runEngine(
      input([bar(0, '100', '100', '100', '100'), bar(1, '100', '100', '100', '100')], scripted({ 0: { enterLong: true } }), {
        costs: REAL,
        money: a('10'),
        size: { percentOfMoney: '100' },
      }),
    );
    expect([r.trades.length, r.end, r.skipped]).toEqual([0, a('10'), [{ at: 0, why: expect.stringContaining('$10') }]]);
  });

  it.each(['95', '92', '85'])('an order of $10.50 decided at 100 is under $10 when it is filled at %s, so it is not sent', async (open) => {
    const bars = [bar(0, '100', '100', '100', '100'), bar(1, open, open, open, open), bar(2, open, open, open, open)];
    for (const wish of [{ enterLong: true }, { enterShort: true }]) {
      const r = await runEngine(input(bars, scripted({ 0: wish }), { size: { usd: '10.50' } }));
      expect([r.trades.length, r.end, r.skipped]).toEqual([0, a('1000'), [{ at: 0, why: expect.stringContaining('$10') }]]);
    }
  });
  it('at exactly $10 it is sent, and closing has no smallest order', async () => {
    const bars = [
      bar(0, '100', '100', '100', '100'),
      bar(1, '80', '80', '80', '80'),
      bar(2, '50', '50', '50', '50'),
      bar(3, '50', '50', '50', '50'),
    ];
    const r = await runEngine(
      input(bars, scripted({ 0: { enterLong: true }, 1: { exitLong: true } }), { size: { usd: '12.50' }, stopPercent: a('99') }),
    );
    expect(r.trades.map((t) => [formatAmount(t.entry.base), t.exitKind, formatAmount(t.exit?.base ?? 0n)])).toEqual([
      ['80', 'signal', '50'],
    ]);
    expect(r.skipped).toEqual([]);
  });

  it('the picture keeps the lowest and the highest moment', () => {
    const money = Array.from({ length: 1_680 }, (_, i) => a(i === 102 ? '549.2' : i === 777 ? '1200' : '1000'));
    const curve = curveOf({ equity: money.map((m, i) => ({ t: i * HOUR, money: m })) }, HOUR, COIN);
    expect(curve.length).toBeLessThanOrEqual(500);
    expect(curve.map((p) => p.at)).toEqual([...new Set(curve.map((p) => p.at))].sort());
    expect([curve[0]?.at, curve.at(-1)?.at]).toEqual([new Date(HOUR).toISOString(), new Date(1_680 * HOUR).toISOString()]);
    expect(curve.filter((p) => p.money !== '1000').map((p) => p.money)).toEqual(['549.2', '1200']);
    expect(curveOf({ equity: money.slice(0, 500).map((m, i) => ({ t: i, money: m })) }, HOUR, COIN)).toHaveLength(500);
  });
});

describe('the money adds up', () => {
  it('gross less every cost is net, over 60 random markets with every cost', async () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const bars = randomCandles(seed, 400, HOUR);
      const roll = dice(seed);
      const funding = new Map(bars.map((b) => [b.t, a((roll() / 1000 - 0.0005).toFixed(8))]));
      const rules = { ...cross(ema(3 + (seed % 5)), ema(9 + seed)), enterShort: { fn: 'crossunder', args: [ema(3), sma(12)] } as Expr };
      const r = await runEngine(
        input(bars, rulesSignal(rules), { costs: REAL, funding, size: seed % 2 ? { usd: '300' } : { percentOfMoney: '80' } }),
      );
      const m = moneyReport(r, a('1000'), { bars, tradeFrom: 0 });
      const costs = [m.venueFees, m.appFees, m.spread, m.slippage, m.delay, m.funding].reduce((s, x) => s + a(x), 0n);
      expect(a(m.gross) - costs).toBe(a(m.net));
      expect(r.trades.reduce((s, t) => s + t.net, 0n)).toBe(a(m.net));
      // Gross is what the same sizes make at the market's own prices.
      const gross = r.trades.reduce(
        (s, t) => s + (t.long ? 1n : -1n) * (mul(t.entry.size, t.exit?.base ?? 0n) - mul(t.entry.size, t.entry.base)),
        0n,
      );
      expect(a(m.gross)).toBe(gross);
      expect(r.trades.length).toBeGreaterThan(0);
    }
  });
});

describe('looking ahead', () => {
  const bars = randomCandles(7, 800, HOUR);
  const honest: Play = (shown) => runEngine(input(shown, rulesSignal(cross(ema(5), ema(20)))));

  it('an honest strategy passes', async () => {
    const found = await lookForPeeking(honest, { bars, tradeFrom: 0, truth: await honest(bars) });
    expect(found.caughtAt).toBeNull();
    expect(found.cuts).toBeGreaterThan(5);
  });

  it.each([1, 2, 5])('a planted strategy that knows the close %i candles ahead is caught', async (ahead) => {
    const play: Play = (shown) => {
      let i = -1;
      const cheat: Signal = {
        next: () => {
          i += 1;
          const [now, later] = [shown[i] as Candle, shown[i + ahead]];
          return { ...NOTHING, enterLong: later !== undefined && later.c > now.c, exitLong: later !== undefined && later.c < now.c };
        },
      };
      return runEngine(input(shown, cheat));
    };
    const truth = await play(bars);
    // It really cheats: nobody else turns random prices into this.
    expect(truth.end).toBeGreaterThan(a('1200'));
    expect((await lookForPeeking(play, { bars, tradeFrom: 0, truth })).caughtAt).not.toBeNull();
  });

  it('a planted strategy that peeks only once in a while is caught', async () => {
    const play: Play = (shown) => {
      const inner = rulesSignal(cross(ema(5), ema(20)));
      let i = -1;
      const cheat: Signal = {
        next: (b) => {
          i += 1;
          const wish = inner.next(b, 'flat') as Wish;
          const later = shown[i + 1];
          // Follows its rules, but skips the entries that are about to lose.
          return { ...wish, enterLong: wish.enterLong && later !== undefined && later.c > b.c };
        },
      };
      return runEngine(input(shown, cheat));
    };
    expect((await lookForPeeking(play, { bars, tradeFrom: 0, truth: await play(bars) })).caughtAt).not.toBeNull();
  });

  it('a planted engine that fills at the best price of the next candle is caught', async () => {
    const play: Play = async (shown): Promise<EngineResult> => {
      const r = await honest(shown);
      const next = (t: number): Candle => shown[Math.min(shown.length - 1, t / HOUR + 1)] as Candle;
      return { ...r, trades: r.trades.map((t) => ({ ...t, entry: { ...t.entry, price: next(t.entry.at).l } })) };
    };
    expect((await lookForPeeking(play, { bars, tradeFrom: 0, truth: await play(bars) })).caughtAt).not.toBeNull();
  });

  it('the false future leaves the past alone and keeps candles whole', () => {
    const shown = falseFuture(bars, 400);
    expect(shown.slice(0, 401)).toEqual(bars.slice(0, 401));
    expect(shown.slice(401).every((b) => b.l <= b.o && b.l <= b.c && b.h >= b.o && b.h >= b.c && b.l > 0n)).toBe(true);
    expect(shown[401]).not.toEqual(bars[401]);
  });
});

describe('luck', () => {
  it('the normal curve is the normal curve', () => {
    expect(normalBelow(0)).toBeCloseTo(0.5, 6);
    expect(normalBelow(1.959964)).toBeCloseTo(0.975, 5);
    expect(normalAt(0.95)).toBeCloseTo(1.644854, 4);
    expect(luckyBest(100, 1)).toBeCloseTo(2.53, 1);
  });

  it('markets that do the same count as one, and markets that do not as many', () => {
    const roll = dice(4);
    const series = (): number[] => Array.from({ length: 4_000 }, () => roll() - 0.5);
    const [x, y, z] = [series(), series(), series()] as const;
    expect(likeSeparate([x, x, x])).toBeCloseTo(1, 6);
    expect(likeSeparate([x, y, z])).toBeCloseTo(3, 0);
    // Half shared, half their own: a correlation of a half, and 3 / (1 + 2 / 2).
    const w = series();
    const mixed = [x, y, z].map((own) => own.map((v, i) => v + (w[i] as number)));
    expect(likeSeparate(mixed)).toBeCloseTo(1.5, 1);
    expect(likeSeparate([x])).toBeNull();
    expect(likeSeparate([x, x.map(() => 0)])).toBeNull();
  });
  it('the best of 100 random strategies on a random market is called luck, though alone it would pass', async () => {
    const bars = randomCandles(99, 1500, HOUR);
    const shapes = [];
    for (let k = 1; k <= 100; k += 1) {
      const roll = dice(1_000 + k);
      const random: Signal = {
        next: (_b, position) => ({
          ...NOTHING,
          enterLong: position === 'flat' && roll() < 0.05,
          exitLong: position === 'long' && roll() < 0.05,
        }),
      };
      const r = await runEngine(input(bars, random));
      const shape = shapeOf(
        returnsOf(
          a('1000'),
          r.equity.map((e) => e.money),
        ),
      );
      if (shape !== null) shapes.push(shape);
    }
    const best = shapes.reduce((m, s) => (s.sharpe > m.sharpe ? s : m));
    const sharpes = shapes.map((s) => s.sharpe);
    expect(notLuck(best, 1, [])).toBeGreaterThan(0.95);
    expect(notLuck(best, 100, sharpes)).toBeLessThan(0.95);
  });
});
