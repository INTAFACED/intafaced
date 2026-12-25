import { beforeEach, describe, expect, it, vi } from 'vitest';
import { add, compare, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { holdBook } from '../../../features/trade/plain';
import type { VenueApi } from '../../../features/trade/venue-api';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { Orders, OrdersDeps } from './engine';
import { exchange, OWNER, type Exchange, type Fault } from './exchange.testkit';
import type { Facts } from './facts';
import { judgeLadder, planLadder, type Ladder } from './ladder';

/**
 * A ladder is several orders behind one yes. So these ask, of each of them: is it exactly what was reviewed, and can it ever go out twice, or go out after
 * one that has no answer? TEST figures throughout.
 */
const BTC = 'BTC-PERP';
const T0 = Date.parse('2026-12-13T00:00:00.000Z');
const ladder = (over: Partial<Ladder> = {}): Ladder => ({
  do: 'ladder',
  market: BTC,
  side: 'long',
  size: { in: 'base', amount: '0.03' },
  from: '49000',
  to: '49500',
  count: 3,
  stop: 'none',
  target: 'none',
  ...over,
});

/* ---- the sums, without an exchange ---- */

const known = <T>(value: T) => ({ known: true as const, value });
/** BTC between 49,999 and 50,001 at five times, 80,000 free, and 2.5 in 10,000 for an order that waited, 5.5 for one that didn't. */
const facts = ({ market = {}, ...over }: { market?: object } & Omit<Partial<Facts>, 'market'> = {}): Facts =>
  ({
    owner: OWNER,
    status: { venue: { id: 'sim' }, builder: { feeBps: '1' }, exitsWithEntry: true, closeSlippageBps: 1000 },
    market: {
      symbol: BTC,
      kind: 'perpetual',
      baseAsset: 'BTC',
      quoteAsset: 'USDC',
      status: 'open',
      tickSize: '1',
      lotSize: '0.001',
      minOrderNotional: '10',
      orderTypes: ['market', 'limit'],
      timeInForce: ['GTC', 'IOC', 'ALO'],
      triggerSources: ['mark'],
      marginModes: ['cross', 'isolated'],
      maxLeverageBps: 500_000,
      mark: known('50000'),
      takerFeeBps: known('4.5'),
      makerFeeBps: known('1.5'),
      ...market,
    },
    best: { symbol: BTC, bid: '49999', ask: '50001' },
    capBps: '50',
    leverage: { symbol: BTC, leverageBps: 50_000, marginMode: 'cross' },
    positions: [],
    orders: [],
    owed: [],
    summary: { asset: 'USDC', equity: '100000', free: '80000', usedMargin: '0', crossAvailable: known('80000') },
    soFar: null,
    feeAllowed: true,
    stopsAllowed: true,
    ownRule: null,
    ...over,
  }) as never as Facts;
const rungs = (draft: Ladder, f = facts()) => (judgeLadder(draft, f).preview.rungs ?? []).map(({ price, size }) => `${size} at ${price}`);
const stopsIt = (draft: Ladder, f = facts()) => {
  const { order, problems } = judgeLadder(draft, f);
  expect(order).toBeNull();
  return problems.filter(({ weight }) => weight === 'stops').map(({ code, words }) => [code, words]);
};
const exact = (value: string) => dec(value)!;
const times = (a: string, b: string): Scaled => {
  const whole = exact(a) * exact(b);
  // Everything in here is exact: a digit that got lost would hide the very fault these look for.
  expect(whole % 10n ** 18n).toBe(0n);
  return whole / 10n ** 18n;
};

describe('where the orders of a ladder go', () => {
  it('puts them evenly apart, the one that the price meets first in front', () => {
    expect(rungs(ladder())).toEqual(['0.01 at 49500', '0.01 at 49250', '0.01 at 49000']);
    expect(rungs(ladder({ from: '49500', to: '49000' }))).toEqual(rungs(ladder()));
    expect(rungs(ladder({ side: 'short', from: '51000', to: '50500' }))).toEqual(['0.01 at 50500', '0.01 at 50750', '0.01 at 51000']);
  });

  // Catches: a bid that a rounding puts above the top of the band, or a sale below its bottom.
  it('puts a price between two steps away from the price of now, never out of the band towards it', () => {
    // A third of 100 is 33.33: a purchase goes down to the step, a sale up.
    expect(rungs(ladder({ from: '49000', to: '49100', count: 4, size: { in: 'base', amount: '0.04' } }))).toEqual([
      '0.01 at 49100',
      '0.01 at 49066',
      '0.01 at 49033',
      '0.01 at 49000',
    ]);
    expect(rungs(ladder({ side: 'short', from: '51000', to: '51100', count: 4, size: { in: 'base', amount: '0.04' } }))).toEqual([
      '0.01 at 51000',
      '0.01 at 51034',
      '0.01 at 51067',
      '0.01 at 51100',
    ]);
    expect(rungs(ladder({ from: '49000.7', to: '49500.7' }))[0]).toBe('0.01 at 49500');
    expect(rungs(ladder({ side: 'short', from: '50500.2', to: '51000' }))[0]).toBe('0.01 at 50501');
  });

  it('refuses prices that come out the same, and a number of orders that is none', () => {
    expect(stopsIt(ladder({ from: '49000', to: '49001' }))).toEqual([
      ['next.ladder_too_close', 'Those prices are too close for 3 separate orders.'],
    ]);
    expect(stopsIt(ladder({ from: '49000', to: '49000', count: 2 }))).toEqual([
      ['next.ladder_too_close', 'Those prices are too close for 2 separate orders.'],
    ]);
    for (const count of [0, 1, 11, 2.5, Number.NaN])
      expect(stopsIt(ladder({ count }))).toEqual([['next.ladder_count', 'Choose from 2 to 10 orders.']]);
    for (const from of ['0', '-1', '', 'x'])
      expect(stopsIt(ladder({ from }))).toEqual([['next.price_missing', 'Set both ends of the price range above zero.']]);
  });

  // Catches: a ladder of which one order buys at the market, because one end of the band lies past the price.
  it('refuses all of it when one would fill at once, and when there is no price to hold it against', () => {
    expect(stopsIt(ladder({ to: '50001' }))).toEqual([
      [
        'next.fills_at_once',
        'At 50,001 it would buy at once, and every one of these orders is there to wait. Keep both ends below 50,001.',
      ],
    ]);
    expect(rungs(ladder({ to: '50000' }))).toHaveLength(3);
    expect(stopsIt(ladder({ side: 'short', from: '49999', to: '51000' }))).toEqual([
      [
        'next.fills_at_once',
        'At 49,999 it would sell at once, and every one of these orders is there to wait. Keep both ends above 49,999.',
      ],
    ]);
    expect(stopsIt(ladder(), facts({ best: null }))).toEqual([['next.no_price', 'There is no price to trade BTC at right now.']]);
  });

  it('is for futures only, and says so of a coin', () => {
    expect(stopsIt(ladder(), facts({ market: { kind: 'spot' } }))).toEqual([
      ['next.not_a_future', 'Several orders across a price range are possible in futures only, and BTC is a coin.'],
    ]);
  });
});

describe('how big each order of a ladder is', () => {
  const sizes = (draft: Ladder, f = facts()) => (judgeLadder(draft, f).preview.rungs ?? []).map((one) => one.size);
  const worth = (draft: Ladder, f = facts()) => sumOf((judgeLadder(draft, f).preview.rungs ?? []).map((one) => times(one.price, one.size)));

  it('shares a value evenly, and gives what is left to the nearest ones, a step each', () => {
    // 333.33 each buys 6 steps at every price, 886.5 in all. Of the 113.5 left, 49.5 goes to the first and 49.25 to the second; 14.75 buys no third.
    const draft = ladder({ size: { in: 'quote', amount: '1000' } });
    expect(rungs(draft)).toEqual(['0.007 at 49500', '0.007 at 49250', '0.006 at 49000']);
    expect(judgeLadder(draft, facts()).preview).toMatchObject({ size: '0.02', value: '985.25' });
  });

  // Catches: a ladder that is worth more than was asked for, or leaves money out that would have bought another step.
  it('is never worth more than the value that was asked for, and leaves out less than a step', () => {
    for (const side of ['long', 'short'] as const)
      for (const count of [2, 3, 7, 10])
        for (const amount of ['600', '999.99', '1000', '12345.67', '77777.777777']) {
          const [from, to] = side === 'long' ? ['41037', '49911'] : ['50123', '58321'];
          const got = worth(ladder({ side, from, to, count, size: { in: 'quote', amount } }));
          expect(got).toBeGreaterThan(ZERO);
          expect(got <= exact(amount)).toBe(true);
          expect(sub(exact(amount), got) < times('58321', '0.001')).toBe(true);
        }
  });

  it('shares coins in whole steps, and never sends more of them than was asked for', () => {
    expect(sizes(ladder({ size: { in: 'base', amount: '0.011' } }))).toEqual(['0.004', '0.004', '0.003']);
    expect(sizes(ladder({ size: { in: 'base', amount: '0.0119' } }))).toEqual(['0.004', '0.004', '0.003']);
    for (const amount of ['0.01', '0.0107', '0.123', '1.9999'])
      expect(sumOf(sizes(ladder({ count: 7, size: { in: 'base', amount } })).map(exact))).toBe(
        exact(amount) - (exact(amount) % exact('0.001')),
      );
  });

  /** What so many steps lose at a stop, by a sum of its own: from every entry to the stop, with the dearer fee in and the fee out. */
  const loses = (stop: string, each: readonly { price: string; size: string }[]) =>
    sumOf(
      each.map(({ price, size }) => {
        const [moved, both] = [sub(exact(price), exact(stop)), add(exact(price), exact(stop))];
        return add(
          times(str(moved < ZERO ? -moved : moved), size),
          times(times(str(both), size) === ZERO ? '0' : str(times(str(both), size)), '0.00055'),
        );
      }),
    );

  // Catches: a size by risk that loses more than the person said, because the fees or the farther entries weren't counted.
  it('is as big as the risk allows with every order filled and every fee paid, and one step more would be too much', () => {
    for (const [side, from, to, stop] of [
      ['long', '49000', '49500', '48000'],
      ['short', '50500', '51000', '52000'],
    ] as const)
      for (const amount of ['40', '137.5', '1000']) {
        const { preview, order } = judgeLadder(ladder({ side, from, to, stop, size: { in: 'risk', amount } }), facts());
        expect(order).not.toBeNull();
        const each = preview.rungs!;
        expect(loses(stop, each) <= exact(amount)).toBe(true);
        // The next step goes to the nearest one that has the fewest.
        const fewest = each.findIndex((one) => compare(exact(one.size), exact(each[0]!.size)) < 0);
        const more = each.map((one, i) => (i === Math.max(fewest, 0) ? { ...one, size: str(add(exact(one.size), exact('0.001'))) } : one));
        expect(loses(stop, more) > exact(amount)).toBe(true);
        // What it says it loses is never more than that either, and never less than the entries alone make it.
        expect(-exact(preview.ifStop!) <= exact(amount)).toBe(true);
      }
  });

  it('needs a stop to be sized by risk, and one that all of the orders are clear of', () => {
    const size = { in: 'risk', amount: '100' } as const;
    expect(stopsIt(ladder({ size }))).toEqual([['next.risk_needs_stop', 'Set a stop to size this trade by what it may lose.']]);
    expect(stopsIt(ladder({ size, stop: '49100' }))).toEqual([
      ['trade.protection_wrong_side', 'For a long, the stop has to be below 49,000.'],
    ]);
    expect(stopsIt(ladder({ size, stop: '48990', from: '49000', to: '49010' }))).toEqual([
      [
        'next.fees_eat_risk',
        'That stop is so close to these prices that fees would take more than half of what you risk. Put it further away.',
      ],
    ]);
    expect(stopsIt(ladder({ size, stop: '48000' }), facts({ market: { takerFeeBps: { known: false } } }))).toEqual([
      ['trade.risk_size.fee_unpublished', "The fees aren't known right now, so a size by risk can't be worked out."],
    ]);
  });

  // Catches: "use all of it" that is turned down for the fee, or a share that spends what isn't free.
  it('fits all of what is free with its fee, and a share of that', () => {
    const all = judgeLadder(ladder({ size: { in: 'free', amount: '1' } }), facts());
    expect(all.order).not.toBeNull();
    const { margin, fee, size, rungs: each } = all.preview;
    const cost = add(exact(margin!), exact(fee!));
    expect(cost <= exact('80000')).toBe(true);
    // One more step of the dearest, 49.5 worth, needs 9.9 of margin.
    expect(sub(exact('80000'), cost) < exact('10')).toBe(true);
    expect(each).toHaveLength(3);
    const half = judgeLadder(ladder({ size: { in: 'free', amount: '0.5' } }), facts()).preview;
    expect(sub(exact(size!), 2n * exact(half.size!)) <= exact('0.006')).toBe(true);
    expect(exact(half.margin!) * 2n <= exact('80000')).toBe(true);
    expect(stopsIt(ladder({ size: { in: 'free', amount: '1.1' } }))[0]![0]).toBe('next.size_share');
    const poor = facts({ summary: { asset: 'USDC', equity: '5', free: '5', usedMargin: '0', crossAvailable: known('5') } as never });
    expect(stopsIt(ladder({ size: { in: 'free', amount: '1' } }), poor)).toEqual([
      ['next.margin_short', 'You need 24.59 USDC more in your trading account for this size.'],
    ]);
    expect(stopsIt(ladder({ size: { in: 'free', amount: '1' } }), facts({ leverage: null }))[0]![0]).toBe('next.most_unread');
  });

  // Catches: an order too small for the exchange, which would be refused after the first ones had gone.
  it('refuses all of it when one of them would be too small, and says how much it takes', () => {
    expect(stopsIt(ladder({ size: { in: 'base', amount: '0.002' } }))).toEqual([
      [
        'trade.below_min_notional',
        'Each of these 3 orders has to be at least 0.001 BTC, worth at least 10 USDC. Together that takes 0.003 BTC, about 148.5 USDC.',
      ],
    ]);
    const dear = facts({ market: { minOrderNotional: '100' } });
    const small = stopsIt(ladder({ size: { in: 'quote', amount: '400' } }), dear);
    expect(small[0]![1]).toBe(
      'Each of these 3 orders has to be at least 0.003 BTC, worth at least 100 USDC. Together that takes 0.009 BTC, about 445.5 USDC.',
    );
    // What it says is enough: neither the size nor the value it names is turned down.
    expect(judgeLadder(ladder({ size: { in: 'quote', amount: '445.5' } }), dear).order).not.toBeNull();
    expect(judgeLadder(ladder({ size: { in: 'base', amount: '0.009' } }), dear).order).not.toBeNull();
    const risk = stopsIt(ladder({ stop: '48000', size: { in: 'risk', amount: '1' } }));
    expect(risk[0]![1]).toMatch(/ and would lose 3\.92 USDC at that stop\.$/);
    expect(judgeLadder(ladder({ stop: '48000', size: { in: 'risk', amount: '3.92' } }), facts()).order).not.toBeNull();
    expect(stopsIt(ladder({ size: { in: 'base', amount: '0' } }))).toEqual([['next.size_missing', 'Set a size above zero.']]);
  });
});

describe('what a ladder comes to', () => {
  it('adds up exactly: the average, the margin, the fee and what goes at the stop', () => {
    const { order, preview } = judgeLadder(ladder({ stop: '48000', target: '52000' }), facts());
    expect(order).not.toBeNull();
    expect(preview.rungs).toEqual([
      { price: '49500', size: '0.01', value: '495', margin: '99' },
      { price: '49250', size: '0.01', value: '492.5', margin: '98.5' },
      { price: '49000', size: '0.01', value: '490', margin: '98' },
    ]);
    // At the stop 0.01 × (1,500 + 1,250 + 1,000) = 37.5 goes, 1,477.5 × 2.5 in 10,000 was paid on the way in, and 1,440 × 5.5 on the way out.
    // At the target 0.01 × (2,500 + 2,750 + 3,000) = 82.5 comes in, less the same 0.369375 and 1,560 × 5.5 in 10,000.
    expect(preview).toMatchObject({
      average: '49250',
      price: '49250',
      size: '0.03',
      value: '1477.5',
      margin: '295.5',
      fee: '0.369375',
      feeParts: { venue: '0.221625', platform: '0.14775' },
      ifStop: '-38.661375',
      ifTarget: '81.272625',
      before: { equity: '100000', free: '80000' },
      after: { equity: '100000', free: '79704.5', marginUsed: '295.5' },
      effect: 'opens',
      problems: [],
    });
  });

  // Catches: an average that makes the entry look better than it is by its last digit.
  it('weighs the average by size, and rounds its last digit against the person', () => {
    const uneven = ladder({ from: '49000', to: '49500', count: 2, size: { in: 'base', amount: '0.003' } });
    // (0.002 × 49,500 + 0.001 × 49,000) ÷ 0.003 = 49,333.33…
    expect(judgeLadder(uneven, facts()).preview.average).toBe('49333.333333333333333334');
    expect(judgeLadder({ ...uneven, side: 'short', from: '50500', to: '51000' }, facts()).preview.average).toBe('50666.666666666666666666');
  });

  it('refuses a stop or a target on the wrong side of any one of them, by the price it has to clear', () => {
    expect(stopsIt(ladder({ stop: '49000' }))).toEqual([['trade.protection_wrong_side', 'For a long, the stop has to be below 49,000.']]);
    expect(stopsIt(ladder({ stop: '49300' }))).toEqual([['trade.protection_wrong_side', 'For a long, the stop has to be below 49,000.']]);
    expect(stopsIt(ladder({ target: '49400' }))).toEqual([
      ['trade.protection_wrong_side', 'For a long, the target has to be above 49,500.'],
    ]);
    const short = { side: 'short', from: '50500', to: '51000' } as const;
    expect(stopsIt(ladder({ ...short, stop: '50900' }))).toEqual([
      ['trade.protection_wrong_side', 'For a short, the stop has to be above 51,000.'],
    ]);
    expect(stopsIt(ladder({ ...short, target: '50600' }))).toEqual([
      ['trade.protection_wrong_side', 'For a short, the target has to be below 50,500.'],
    ]);
  });

  /** Margin of its own at ten times, on a market that keeps 5% of the value. */
  const alone = facts({
    leverage: { symbol: BTC, leverageBps: 100_000, marginMode: 'isolated' } as never,
    market: { marginTiers: known([{ fromNotional: '0', maxLeverageBps: 500_000, maintenanceRate: '0.05', maintenanceDeduction: '0' }]) },
  });
  const wide = { from: '45000', to: '49500' } as const;
  // Catches: a stop that lies before the liquidation of the whole ladder, and behind that of its first order, which can be all that ever fills.
  it('refuses a stop behind the liquidation, of all of it or of only the first ones that fill', () => {
    const whole = judgeLadder(ladder({ ...wide, stop: '44700' }), alone);
    // All of it, at 47,250 on average, would be closed below the stop. The first alone, at 49,500, would be closed far above it.
    expect(exact(whole.preview.liquidation.after!) < exact('44900')).toBe(true);
    expect(whole.order).toBeNull();
    expect(whole.problems).toMatchObject([
      {
        code: 'next.stop_past_liquidation',
        field: 'stop',
        words: expect.stringMatching(
          /^Once only the first of these orders has filled, the exchange would close the trade near 46,9\d\d(\.\d+)?, before your stop is reached\.$/,
        ),
      },
    ]);
    expect(judgeLadder(ladder({ stop: '48000' }), alone).order).not.toBeNull();
    expect(stopsIt(ladder({ stop: '46000' }), alone)[0]![0]).toBe('next.stop_past_liquidation');
  });

  it('refuses what is too big for the account, a stop that nobody may set, and a market that is closed', () => {
    expect(stopsIt(ladder({ size: { in: 'base', amount: '9' } }))).toEqual([
      ['next.margin_short', 'You need 8,760.82 USDC more in your trading account for this size.'],
    ]);
    expect(stopsIt(ladder({ stop: '48000' }), facts({ stopsAllowed: false }))[0]![0]).toBe('next.stops_not_allowed');
    expect(stopsIt(ladder({ stop: '48000' }), facts({ status: { venue: { id: 'sim' }, builder: { feeBps: '1' } } as never }))[0]![0]).toBe(
      'next.stop_not_together',
    );
    expect(stopsIt(ladder(), facts({ feeAllowed: false }))[0]![0]).toBe('next.fee_not_allowed');
    expect(stopsIt(ladder(), facts({ market: { status: 'halted' } }))).toEqual([['next.market_halted', 'BTC is halted by the exchange.']]);
    expect(stopsIt(ladder({ from: '0' }), facts({ market: { status: 'halted' } })).map(([code]) => code)).toEqual([
      'next.market_halted',
      'next.price_missing',
    ]);
  });
});

describe('the plan of a ladder', () => {
  const planned = (draft: Ladder, f = facts()) => {
    const made = planLadder(draft, f);
    if (!made.ok) throw new Error(made.refusal.words);
    return made.plan;
  };
  const orders = (draft: Ladder, f = facts()) => planned(draft, f).steps.flatMap((step) => (step.do === 'order' ? [step] : []));

  // Catches: two orders of one ladder under one key, so that the second is taken for the first sent again, or for another ladder's.
  it('gives each order a key of its own, made once with the review', () => {
    const [one, other] = [planned(ladder({ count: 10, size: { in: 'base', amount: '0.1' } })), planned(ladder())];
    const keys = one.steps.map((step) => (step.do === 'order' ? step.intent.clientOrderKey : ''));
    expect(new Set(keys).size).toBe(10);
    const [name] = keys[0]!.split(':r1');
    expect(keys).toEqual(Array.from({ length: 10 }, (_, i) => `${name}:r${i + 1}`));
    expect(name).toMatch(/^order:0x0*a1:BTC-PERP:.+/i);
    expect(other.steps.some((step) => step.do === 'order' && step.intent.clientOrderKey.startsWith(name!))).toBe(false);
    for (const key of keys) expect(key.length).toBeLessThanOrEqual(200);
  });

  // Catches: an order that fills with nothing under it, because only the first one took the stop along.
  it('signs the stop and the target together with every one of them, for the size of that one', () => {
    const steps = orders(ladder({ stop: '48000', target: '52000', size: { in: 'base', amount: '0.031' } }));
    expect(
      steps.map(({ intent, together, rung }) => ({
        rung: `${rung?.index} of ${rung?.of}: ${rung?.name}`,
        legs: together?.intent.orders.map((one) => [one.side, one.amount, one.trigger?.price ?? one.price, one.reduceOnly]),
        own: together?.intent.orders.every((one) => one.clientOrderKey.startsWith(together.intent.actionKey)),
        parent: together?.intent.orders.slice(1).every((one) => one.parentClientOrderKey === intent.clientOrderKey),
      })),
    ).toEqual(
      [
        ['0.011', '49500'],
        ['0.01', '49250'],
        ['0.01', '49000'],
      ].map(([size, price], i) => ({
        rung: `${i + 1} of 3: buy ${size} BTC at ${Number(price).toLocaleString('en-US')}`,
        legs: [
          ['buy', size, price, false],
          ['sell', size, '48000', true],
          ['sell', size, '52000', true],
        ],
        own: true,
        parent: true,
      })),
    );
    expect(new Set(steps.map((step) => step.together!.intent.actionKey)).size).toBe(3);
  });

  it('rests until it is cancelled, or is post only, every one of them', () => {
    expect(orders(ladder()).map(({ intent }) => intent.timeInForce)).toEqual(['GTC', 'GTC', 'GTC']);
    expect(orders(ladder({ lasts: 'maker only' })).map(({ intent }) => intent.timeInForce)).toEqual(['ALO', 'ALO', 'ALO']);
  });

  it('says in the review what the one press does, and what becomes of the rest when one of them does not go', () => {
    expect(planned(ladder({ stop: '48000', target: '52000' })).words).toBe(
      'Buy 0.03 BTC with 3 orders from 49,000 to 49,500, at 49,250 on average if all of them fill. Together they set 295.5 USDC of margin aside. Each has its stop at 48,000. If all of them fill and it fires there, you lose about 38.67 USDC, fees included. If the price leaps past it, it may fill down to 43,200, for a loss of about 182.59 USDC. Each has its target at 52,000. They are sent one after another. If one is turned down or has no answer, those after it are not sent.',
    );
    expect(planned(ladder({ size: { in: 'base', amount: '0.004' }, leverage: '3' })).words).toBe(
      'Set your leverage in BTC to 3x, cross margin. Buy 0.004 BTC with 3 orders from 49,000 to 49,500, at about 49,313 on average if all of them fill. Together they set 65.75 USDC of margin aside. They have no stop. They are sent one after another. If one is turned down or has no answer, those after it are not sent.',
    );
  });

  // Catches: a ladder of which the first order buys at once, because the price came down to it between the review and the yes.
  it('is judged again before it goes: the price, the account, the market', () => {
    const { again } = planned(ladder({ stop: '48000' }));
    expect(again(facts())).toBeNull();
    expect(again(facts({ best: { symbol: BTC, bid: '49500', ask: '49501' } as never }))).toBeNull();
    expect(again(facts({ best: { symbol: BTC, bid: '49499', ask: '49500' } as never }))).toMatchObject({ refused: 'next.price_moved' });
    expect(again(facts({ best: null }))).toMatchObject({ refused: 'next.no_price' });
    expect(again(facts({ market: { status: 'halted' } }))).toMatchObject({ refused: 'next.market_halted' });
    expect(again(facts({ stopsAllowed: false }))).toMatchObject({ refused: 'next.stops_not_allowed' });
    const position = {
      symbol: BTC,
      side: 'long',
      size: '0.1',
      entryPrice: '50000',
      liquidationPrice: { known: false },
      leverageBps: 50_000,
    };
    expect(again(facts({ positions: [position] as never }))).toMatchObject({ refused: 'next.account_changed' });
  });

  // Catches: a ladder by the share of what is free that gets another size between the yes and the exchange.
  it('keeps the sizes that were reviewed, whatever the account has free by then', () => {
    const { again, steps } = planned(ladder({ size: { in: 'free', amount: '0.5' } }));
    const richer = facts({
      summary: { asset: 'USDC', equity: '900000', free: '900000', usedMargin: '0', crossAvailable: known('900000') } as never,
    });
    const poorer = facts({
      summary: { asset: 'USDC', equity: '100', free: '100', usedMargin: '0', crossAvailable: known('100') } as never,
    });
    const before = JSON.stringify(steps);
    expect(again(richer)).toBeNull();
    expect(again(poorer)).toMatchObject({ refused: 'next.margin_short' });
    expect(JSON.stringify(steps)).toBe(before);
  });
});

/* ---- one press, on an exchange that can lose an answer ---- */

/** What this browser keeps, for whoever looks into it: a reload is another page on the same one. */
function browser(kept = new Map<string, string>()) {
  const box: NonNullable<OrdersDeps['box']> = {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => void kept.set(k, v),
    removeItem: (k) => void kept.delete(k),
    key: (i) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  };
  return { box, kept, held: () => holdBook(OWNER, box).list() };
}
/** Every action that left this browser, by its key, and what each was. */
function watched(x: Exchange) {
  const venue = x.asked.venue as VenueApi;
  const [submit, prepare] = [vi.spyOn(venue, 'submit'), vi.spyOn(venue, 'prepare')];
  return { left: () => submit.mock.calls.map(([key]) => String(key)), ready: () => prepare.mock.calls.length };
}
const rungOf = (key: string) => /:(r\d+)$/.exec(key)?.[1] ?? key;

describe('sending a ladder', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0, shouldAdvanceTime: true, advanceTimeDelta: 200 });
    vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
    return () => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    };
  });
  async function running<T>(job: Promise<T>): Promise<T> {
    let done = false;
    const mark = () => void (done = true);
    job.then(mark, mark);
    while (!done) await vi.advanceTimersByTimeAsync(100);
    return job;
  }
  async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
    const made = await running(tab.review(draft));
    if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
    return made;
  }
  async function press(tab: Orders, draft: Draft): Promise<Outcome> {
    const answer = await running(tab.send(await reviewed(tab, draft)));
    await vi.advanceTimersByTimeAsync(1_000);
    return answer;
  }
  const lines = (answer: Outcome): string[] =>
    answer.result === 'accepted' ? (answer.parts ?? []).map((one) => `${one.state}: ${one.words}`) : [`${answer.result}: ${answer.words}`];
  /** The orders that wait, without what is signed with them. */
  const bids = (x: Exchange) => x.resting(BTC).flatMap((o) => (o.trigger ? [] : [`${o.amount} at ${o.price}`]));
  /** What the page says once the exchange has answered after all. */
  async function later(tab: Orders, ms = 5_000) {
    const stop = tab.start();
    await vi.advanceTimersByTimeAsync(ms);
    stop();
    const told = tab.told.read();
    return 'value' in told ? told.value.map(({ words, reached, whole }) => ({ words, reached, whole })) : [];
  }
  /** What goes wrong with each action on its way, one after the other. After the last one nothing does. */
  const faulty = (x: Exchange, ...plan: (Fault | null)[]) => {
    let sent = 0;
    x.state.onTheWay = () => {
      const fault = plan[sent++];
      if (fault) x.faults.set(BTC, fault);
      else x.faults.delete(BTC);
    };
  };
  const single: Draft = {
    do: 'open',
    market: BTC,
    side: 'long',
    kind: 'limit',
    price: '48000',
    size: { in: 'base', amount: '0.01' },
    stop: 'none',
    target: 'none',
  };
  const NAMES = [
    'Order 1 of 3 (buy 0.01 BTC at 49,500)',
    'Order 2 of 3 (buy 0.01 BTC at 49,250)',
    'Order 3 of 3 (buy 0.01 BTC at 49,000)',
  ] as const;
  const ALL = ['0.01 at 49500', '0.01 at 49250', '0.01 at 49000'];

  it('places every one of them once, nearest first, and answers for each', async () => {
    const x = exchange();
    const [out, tab] = [watched(x), x.tab()];
    const answer = await press(tab, ladder());
    expect(lines(answer)).toEqual(NAMES.map((name) => `done: ${name} was placed.`));
    expect(bids(x)).toEqual(ALL);
    expect(out.left().map(rungOf)).toEqual(['r1', 'r2', 'r3']);
    expect(new Set(out.left()).size).toBe(3);
    expect(answer).toMatchObject({ result: 'accepted', filled: '0', price: null, orders: x.resting(BTC).map((o) => o.venueClientOrderId) });
    expect(tab.holds.read()).toMatchObject({ value: [] });
  });

  it('places the stop and the target with each of them, and names every order that stands', async () => {
    const x = exchange();
    const answer = await press(x.tab(), ladder({ stop: '48000', target: '52000' }));
    expect(lines(answer)).toEqual(NAMES.map((name) => `done: ${name} was placed.`));
    expect(x.resting(BTC).map((o) => [o.amount, o.trigger?.price ?? null, o.reduceOnly])).toEqual(
      NAMES.flatMap(() => [
        ['0.01', null, false],
        ['0.01', '48000', true],
        ['0.01', '52000', true],
      ]),
    );
    expect(answer.result === 'accepted' && new Set(answer.orders)).toEqual(new Set(x.resting(BTC).map((o) => o.venueClientOrderId)));
    // Each of them covers what it buys itself.
    x.priceTo(BTC, '49250');
    expect(x.held(BTC)).toBe('0.02');
    x.priceTo(BTC, '48000');
    expect(x.held(BTC)).toBe('0');
  });

  it('adds up what filled at once, when the price came down while it was being sent', async () => {
    const x = exchange();
    const tab = x.tab();
    const made = await reviewed(tab, ladder());
    x.state.onTheWay = () => (x.state.submits === 2 ? x.priceTo(BTC, '49200') : undefined);
    const answer = await running(tab.send(made));
    // The first had waited and filled at its own price. The second got the better one of that moment.
    expect(answer).toMatchObject({ result: 'accepted', filled: '0.01', price: '49201' });
    expect(lines(answer)[1]).toBe(`done: ${NAMES[1]} was placed. 0.01 of it filled at once.`);
    expect(x.held(BTC)).toBe('0.02');
  });

  // Catches: a second press, or a press in another tab, that places all of it once more.
  it('never sends one of them twice, however often the same yes is given', async () => {
    const x = exchange();
    const [out, tab] = [watched(x), x.tab()];
    const made = await reviewed(tab, ladder({ stop: '48000' }));
    const answers = await running(Promise.all([tab.send(made), tab.send(made), tab.send(made)]));
    expect(new Set(answers.map((one) => JSON.stringify(one))).size).toBe(1);
    expect(await running(tab.send(made))).toEqual(answers[0]);
    expect(out.left().map(rungOf)).toEqual(['r1', 'r2', 'r3']);
    expect(bids(x)).toEqual(ALL);
  });

  // Catches: two pages that both had the review open, and both send it.
  it('takes only the first of two reviews of the same ladder', async () => {
    const x = exchange();
    const [one, other] = [x.tab(), x.tab()];
    const [first, second] = [await reviewed(one, ladder()), await reviewed(other, ladder())];
    const [a, b] = await running(Promise.all([one.send(first), other.send(second)]));
    expect([a.result, b.result].sort()).toEqual(['accepted', 'refused']);
    expect(bids(x)).toEqual(ALL);
  });

  describe('when an answer is lost', () => {
    /** The second of three has no answer. `reaches`: it did arrive. */
    async function lost(reaches: boolean, draft = ladder({ stop: '48000' })) {
      const x = exchange();
      const [out, own] = [watched(x), browser()];
      const tab = x.tab({ box: own.box });
      const made = await reviewed(tab, draft);
      faulty(x, null, reaches ? 'cut after' : 'cut before');
      const answer = await running(tab.send(made));
      return { x, out, own, tab, made, answer };
    }

    // Catches: the third order going out although nobody knows about the second.
    it.each([true, false])(
      'stops there, writes down which one it is, and lets nothing else out in that market (it arrived: %s)',
      async (reaches) => {
        const { x, out, own, tab, made, answer } = await lost(reaches);
        expect(out.left().map(rungOf)).toEqual(['r1', 'r2']);
        expect(bids(x)).toEqual(ALL.slice(0, reaches ? 2 : 1));
        expect(answer.result).toBe('unanswered');
        const [second] = [out.left()[1]!];
        const held = own.held();
        expect(held).toHaveLength(1);
        expect(held[0]).toMatchObject({
          market: BTC,
          does: 'open',
          lost: true,
          sent: [{ by: 'order', key: second }],
          after: [`${NAMES[2]} wasn't sent.`],
        });
        expect(held[0]!.words).toMatch(
          /^Order 2 of 3 \(buy 0\.01 BTC at 49,250\) was sent at .+ and has no answer yet: we are asking the exchange\. Order 3 of 3 \(buy 0\.01 BTC at 49,000\) wasn't sent\. This did go through before it: Order 1 of 3 \(buy 0\.01 BTC at 49,500\) was placed\.$/,
        );
        expect(answer).toMatchObject({ words: held[0]!.words });
        // Neither another order, nor the same ladder, nor the same yes, here or on a page that opens now.
        for (const page of [tab, x.tab({ box: own.box })])
          for (const draft of [single, ladder(), ladder({ stop: '48000' })])
            expect(await running(page.review(draft))).toMatchObject({ refused: 'next.held' });
        expect(await running(tab.send(made))).toEqual(answer);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(out.left()).toHaveLength(2);
      },
    );

    // Catches: what is written down only after it left. A page that dies in between would know nothing of it.
    it('has it written down before it leaves', async () => {
      const x = exchange();
      const own = browser();
      const tab = x.tab({ box: own.box });
      const made = await reviewed(tab, ladder());
      const seen: unknown[] = [];
      x.state.onTheWay = () => seen.push(own.held().map(({ does, sent, after, words }) => [does, sent.length, after, words.slice(0, 12)]));
      await running(tab.send(made));
      const unsent = NAMES.map((name) => `${name} wasn't sent.`);
      expect(seen).toEqual([
        [['open', 1, unsent.slice(1), 'Order 1 of 3']],
        [['open', 1, unsent.slice(2), 'Order 2 of 3']],
        [['open', 1, [], 'Order 3 of 3']],
      ]);
      expect(own.held()).toEqual([]);
    });

    it('sends nothing that could not be written down, and nothing after it', async () => {
      const x = exchange();
      const [out, own] = [watched(x), browser()];
      const { setItem } = own.box;
      own.box.setItem = (k, v) => {
        if (v.includes('"words":"Order 2 of 3')) throw new Error('the browser is full');
        setItem(k, v);
      };
      // The sender also lets go of one copy of that failure that nobody waits for. Only that copy is quieted here: the ladder still hears of it.
      const { finally: after_ } = Promise.prototype;
      vi.spyOn(Promise.prototype, 'finally').mockImplementation(function (this: Promise<unknown>, then) {
        const copy = after_.call(this, then);
        copy.catch(() => undefined);
        return copy;
      });
      const answer = await press(x.tab({ box: own.box }), ladder());
      vi.mocked(Promise.prototype.finally).mockRestore();
      expect(out.left().map(rungOf)).toEqual(['r1']);
      expect(bids(x)).toEqual(ALL.slice(0, 1));
      expect(lines(answer)[0]).toBe(`done: ${NAMES[0]} was placed.`);
      expect(
        lines(answer)
          .slice(1)
          .map((one) => one.split(':')[0]),
      ).toEqual(['refused', 'refused']);
    });

    // Catches: after a reload, a ladder that is finished by itself, sent once more, or said to have arrived as a whole.
    it.each([
      [true, 'did reach the exchange.'],
      [false, "never reached the exchange, and it can't any more."],
    ])('finds out about that one after a reload, and never sends any of them again (it arrived: %s)', async (reaches, became) => {
      const { x, out, own } = await lost(reaches);
      x.state.onTheWay = null;
      x.faults.clear();
      const before = { left: out.left(), ready: out.ready(), bids: bids(x) };
      const next = x.tab({ box: own.box });
      expect(await later(next, 180_000)).toEqual([
        {
          words: `${NAMES[1]} ${became} ${NAMES[2]} wasn't sent. This did go through before it: ${NAMES[0]} was placed.`,
          // Something of that press stands there in both cases.
          reached: true,
          whole: undefined,
        },
      ]);
      expect(own.held()).toEqual([]);
      expect(next.holds.read()).toMatchObject({ value: [] });
      expect({ left: out.left(), ready: out.ready(), bids: bids(x) }).toEqual(before);
      expect(before.bids).toEqual(ALL.slice(0, reaches ? 2 : 1));
      // Whoever asks for the same ladder again hears first what is there already. After that it is their own to repeat.
      const again = x.tab({ box: own.box });
      expect(await running(again.review(ladder({ stop: '48000' })))).toMatchObject({
        refused: 'next.arrived',
        words: expect.stringContaining(`${NAMES[0]} was placed.`),
      });
      expect(await running(again.review(ladder({ stop: '48000' })))).toHaveProperty('preview');
      expect(out.left()).toEqual(before.left);
    });

    // Catches: "it never reached the exchange, send it again" that then can't be sent, or an answer that a ladder of one lost order never gets.
    it('knows that nothing is there when the very first one never arrived', async () => {
      const x = exchange();
      const [out, own] = [watched(x), browser()];
      const tab = x.tab({ box: own.box });
      const made = await reviewed(tab, ladder());
      faulty(x, 'cut before');
      expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
      expect(out.left().map(rungOf)).toEqual(['r1']);
      expect(own.held()[0]).toMatchObject({ does: 'open', after: NAMES.slice(1).map((name) => `${name} wasn't sent.`) });
      x.faults.clear();
      x.state.onTheWay = null;
      const next = x.tab({ box: own.box });
      expect(await later(next)).toEqual([
        {
          words: `${NAMES[0]} never reached the exchange, and it can't any more. ${NAMES[1]} wasn't sent. ${NAMES[2]} wasn't sent.`,
          reached: false,
          whole: undefined,
        },
      ]);
      expect(bids(x)).toEqual([]);
      expect(await press(next, ladder())).toMatchObject({ result: 'accepted' });
      expect(bids(x)).toEqual(ALL);
    });

    it('keeps the market held for as long as nobody can say what became of it', async () => {
      const { x, out, own } = await lost(false);
      x.state.settle = false;
      const next = x.tab({ box: own.box });
      expect(await later(next, 600_000)).toEqual([]);
      expect(own.held()).toHaveLength(1);
      expect(await running(next.review(ladder()))).toMatchObject({ refused: 'next.held' });
      expect(out.left()).toHaveLength(2);
    });

    // Catches: a page that goes away between two orders, and a next one that knows nothing of the first or sends the rest by itself.
    it('knows after a reload what was placed when the page went away between two of them', async () => {
      const x = exchange();
      const { prepare } = x.asked.venue as VenueApi;
      const [out, own] = [watched(x), browser()];
      const tab = x.tab({ box: own.box });
      const made = await reviewed(tab, ladder());
      const kept = new Map<string, string>();
      // The second is only being made ready when the page goes: from there on nothing of that page runs any more.
      vi.spyOn(x.asked.venue as VenueApi, 'prepare').mockImplementation((asked) => {
        if (x.state.submits === 0) return prepare(asked);
        for (const [k, v] of own.kept) kept.set(k, v);
        return new Promise(() => {});
      });
      void tab.send(made);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(bids(x)).toEqual(ALL.slice(0, 1));
      const after = browser(kept);
      const there = { request: async (_: string, a: unknown, b?: unknown) => ((b ?? a) as (lock: object) => unknown)({ name: 'own' }) };
      const next = x.tab({ box: after.box, locks: there as never });
      expect(await running(next.review(ladder()))).toMatchObject({ refused: 'next.held' });
      expect(await later(next)).toEqual([
        { words: `${NAMES[0]} did reach the exchange. ${NAMES[1]} wasn't sent. ${NAMES[2]} wasn't sent.`, reached: true, whole: undefined },
      ]);
      expect(out.left().map(rungOf)).toEqual(['r1']);
      expect(bids(x)).toEqual(ALL.slice(0, 1));
    });

    it('sends none of them when the leverage before them has no answer', async () => {
      const x = exchange();
      const own = browser();
      const tab = x.tab({ box: own.box });
      const made = await reviewed(tab, ladder({ leverage: '10' }));
      faulty(x, 'cut after');
      const answer = await running(tab.send(made));
      expect(answer.result).toBe('unanswered');
      expect(bids(x)).toEqual([]);
      expect(own.held()[0]).toMatchObject({ does: 'other', after: NAMES.map((name) => `${name} wasn't sent.`) });
      x.faults.clear();
      x.state.onTheWay = null;
      expect(await later(x.tab({ box: own.box }))).toMatchObject([
        { words: `The new leverage in BTC did reach the exchange. ${NAMES.map((name) => `${name} wasn't sent.`).join(' ')}` },
      ]);
      expect(bids(x)).toEqual([]);
    });
  });

  describe('when one is turned down', () => {
    // Catches: "the ladder was placed" over one of which a part isn't there, or a third order placed below a hole nobody was told of.
    it('stops there, and says of each what became of it', async () => {
      const x = exchange();
      const [out, own] = [watched(x), browser()];
      const tab = x.tab({ box: own.box });
      const made = await reviewed(tab, ladder({ stop: '48000' }));
      faulty(x, null, 'orders');
      const answer = await running(tab.send(made));
      expect(answer).toMatchObject({ result: 'accepted', filled: '0' });
      expect(lines(answer)).toEqual([
        `done: ${NAMES[0]} was placed.`,
        `refused: ${NAMES[1]} wasn't placed. Not today.`,
        `refused: ${NAMES[2]} wasn't sent.`,
      ]);
      expect(out.left().map(rungOf)).toEqual(['r1', 'r2']);
      expect(bids(x)).toEqual(ALL.slice(0, 1));
      // It has an answer, so nothing is held back.
      expect(own.held()).toEqual([]);
      expect(await running(tab.send(made))).toEqual(answer);
      expect(out.left()).toHaveLength(2);
    });

    it('says so of one that is post only and would have traded', async () => {
      const x = exchange();
      const tab = x.tab();
      const made = await reviewed(tab, ladder({ lasts: 'maker only' }));
      x.state.onTheWay = () => (x.state.submits === 2 ? x.priceTo(BTC, '49240') : undefined);
      expect(lines(await running(tab.send(made)))).toEqual([
        `done: ${NAMES[0]} was placed.`,
        `refused: ${NAMES[1]} wasn't placed. The price moved, so at 49,250 it would have traded at once. It is post only, so the exchange turned it down.`,
        `refused: ${NAMES[2]} wasn't sent.`,
      ]);
    });

    it('is refused as a whole when the first one is, and nothing went before it', async () => {
      const x = exchange();
      const [out, tab] = [watched(x), x.tab()];
      const made = await reviewed(tab, ladder());
      x.faults.set(BTC, 'orders');
      expect(await running(tab.send(made))).toEqual({
        result: 'refused',
        code: expect.any(String),
        words: `${NAMES[0]} wasn't placed. Not today. ${NAMES[1]} wasn't sent. ${NAMES[2]} wasn't sent.`,
      });
      expect(out.left()).toHaveLength(1);
      // What went before it is told: the leverage is another one now.
      const other = await reviewed(tab, ladder({ leverage: '10' }));
      faulty(x, null, 'orders');
      expect(await running(tab.send(other))).toMatchObject({
        result: 'refused',
        words: `${NAMES[0]} wasn't placed. Not today. ${NAMES[1]} wasn't sent. ${NAMES[2]} wasn't sent. This did go through before it: Set your leverage in BTC to 10x, cross margin.`,
      });
    });

    // Catches: a ladder that goes on although the exchange took no stop, so that the next one could fill with nothing under it.
    it('stops when the exchange takes one of them without its stop, and takes that one back', async () => {
      const x = exchange();
      const tab = x.tab();
      const made = await reviewed(tab, ladder({ stop: '48000' }));
      faulty(x, null, 'stops', null);
      const answer = await running(tab.send(made));
      expect(lines(answer)).toEqual([
        `done: ${NAMES[0]} was placed.`,
        `refused: ${NAMES[1]} wasn't placed. The exchange turned down the stop, so the order was taken back. Nothing was bought or sold.`,
        `refused: ${NAMES[2]} wasn't sent.`,
      ]);
      expect(bids(x)).toEqual(ALL.slice(0, 1));
    });

    it('stops when one stands without its target, and says so', async () => {
      const x = exchange();
      const tab = x.tab();
      const made = await reviewed(tab, ladder({ target: '52000' }));
      faulty(x, 'stops', null);
      const answer = await running(tab.send(made));
      expect(answer.result).toBe('accepted');
      expect(lines(answer)).toEqual([
        `refused: ${NAMES[0]} was placed. The exchange turned down the target at 52,000.`,
        `refused: ${NAMES[1]} wasn't sent.`,
        `refused: ${NAMES[2]} wasn't sent.`,
      ]);
      expect(bids(x)).toEqual(ALL.slice(0, 1));
    });

    // Catches: the rest of a ladder that is signed by the wallet that was connected meanwhile.
    it('sends nothing more once another wallet stands here', async () => {
      const x = exchange();
      const out = watched(x);
      let owner = OWNER;
      const acting = () => ({
        owner,
        venue: x.asked.venue,
        sign: async () => ({ status: 'signed', signature: '0x1' }),
        connect: async () => ({ ok: true }),
        session: () => null,
        say: (words: string) => words,
      });
      const tab = x.tab({ acting: acting as never });
      const made = await reviewed(tab, ladder());
      x.state.onTheWay = () => void (owner = '0x00000000000000000000000000000000000000c3');
      const positions = vi.spyOn(x.asked.venue as VenueApi, 'positions');
      const answer = await running(tab.send(made));
      expect(out.left().map(rungOf)).toEqual(['r1']);
      expect(lines(answer).map((one) => one.split(':')[0])).toEqual(['done', 'refused', 'refused']);
      // The answer is about the wallet that pressed: the other one's account isn't asked for it.
      expect(positions.mock.calls.map(([owner]) => owner).filter((owner) => owner !== OWNER)).toEqual([]);
    });
  });

  describe('before the first of them leaves', () => {
    const limited = (x: Exchange, counted: object | null, terms: object = { perHour: 5, perDay: null }) =>
      x.tab({
        api: () =>
          ({
            call: async (record: { name: string }, input: never) =>
              record.name === 'trade.tradeLimit.get'
                ? { ok: true, data: { active: { mode: 'blocking', ...terms }, counted } }
                : x.asked.api.call(record, input),
          }) as never,
      });

    // Catches: a ladder that places two orders and is turned down by the person's own limit at the third.
    it('refuses all of it when the own limit on new orders has no room for every one', async () => {
      const x = exchange();
      const out = watched(x);
      expect(await running(limited(x, { hour: { count: 3 }, day: { count: 3 } }).review(ladder()))).toEqual({
        refused: 'trade.trade_limit_reached',
        words: 'Your own limit leaves room for 2 new orders this hour, and each of these 3 counts as new.',
      });
      expect(
        await running(limited(x, { hour: { count: 2 }, day: { count: 9 } }, { perHour: null, perDay: 11 }).review(ladder())),
      ).toMatchObject({
        refused: 'trade.trade_limit_reached',
        words: 'Your own limit leaves room for 2 new orders today, and each of these 3 counts as new.',
      });
      expect(await running(limited(x, null).review(ladder()))).toMatchObject({
        refused: 'next.count_unread',
        words: "Your own limit on new orders can't be read right now, so nothing is sent. Try again in a moment.",
      });
      expect(await running(limited(x, { hour: { count: 2 }, day: { count: 2 } }).review(ladder()))).toHaveProperty('preview');
      expect(out.left()).toEqual([]);
    });

    it('asks that limit once more at the yes, before anything goes', async () => {
      const x = exchange();
      const [out, counted] = [watched(x), { hour: { count: 2 }, day: { count: 2 } }];
      const tab = limited(x, counted);
      const made = await reviewed(tab, ladder());
      counted.hour.count = 3;
      expect(await running(tab.send(made))).toMatchObject({ result: 'refused', code: 'trade.trade_limit_reached' });
      expect(out.left()).toEqual([]);
    });

    // Catches: a review that only asked about the first of them, or shows the figures of a single one as those of all.
    it('has our service and the exchange judge every one of them, and keeps the figures of all together', async () => {
      const x = exchange();
      const tab = x.tab();
      const preview = vi.spyOn(x.asked.venue as VenueApi, 'preview');
      x.state.ends = '40000';
      const made = await reviewed(tab, ladder({ stop: '48000' }));
      expect(preview.mock.calls.map(([, intent]) => 'price' in intent && intent.price)).toEqual(['49500', '49250', '49000']);
      expect(made.preview).toMatchObject({ size: '0.03', average: '49250', margin: '295.5' });
      expect(made.preview.rungs).toHaveLength(3);
      // The exchange would close the last of them before its stop.
      x.state.ends = (intent) => (intent.price === '49000' ? '48500' : '40000');
      expect(await running(tab.review(ladder({ stop: '48000' })))).toMatchObject({ refused: 'next.stop_past_liquidation' });
      preview.mockImplementation(async (_owner, intent) =>
        'price' in intent && intent.price === '49250'
          ? ({ ok: false, reason: 'refused', code: 'trade.venue_down', message: 'Orders are off right now.' } as never)
          : ({ ok: true, data: { venueId: 'sim', value: {}, asOf: new Date().toISOString() } } as never),
      );
      const refused = await running(tab.review(ladder()));
      expect(refused).toMatchObject({ words: expect.stringMatching(/^Order 2 of 3 \(buy 0\.01 BTC at 49,250\): /) });
      expect(bids(x)).toEqual([]);
    });

    it('refuses at the yes when the price has come down to the first of them', async () => {
      const x = exchange();
      const [out, tab] = [watched(x), x.tab()];
      const made = await reviewed(tab, ladder());
      x.priceTo(BTC, '49400');
      expect(await running(tab.send(made))).toMatchObject({ result: 'refused', code: 'next.price_moved' });
      expect(out.left()).toEqual([]);
    });
  });

  describe('beside a position', () => {
    /** 0.1 BTC bought at the market, with a stop for all of it. */
    async function holding() {
      const x = exchange();
      const tab = x.tab();
      await press(tab, { ...single, kind: 'market', price: undefined, size: { in: 'base', amount: '0.1' }, stop: '48000' } as Draft);
      return { x, tab };
    }

    // Catches: a ladder that adds to a guarded trade and leaves what it adds without a stop.
    it('takes the stop of the position along to each of them, and says what the stops cover then', async () => {
      const { x, tab } = await holding();
      const made = await reviewed(tab, ladder({ cover: 'as meant' }));
      expect(made.preview).toMatchObject({
        effect: 'adds',
        cover: { stop: '48000', adds: '0.03', was: 'all', taken: true },
        ownIfStop: '-38.661375',
        stops: { covers: '0.13', of: '0.13' },
      });
      // 0.1 × 2,001 and 37.5 go, 5.5 in 10,000 of 5,000.1 and 2.5 of 1,477.5 were paid on the way in, and 5.5 of 6,240 on the way out.
      expect(made.preview.ifStop).toBe('-244.15143');
      expect(made.words).toContain(
        'Each has its stop at 48,000. If all of them fill and it fires there, these orders lose about 38.67 USDC',
      );
      expect(made.words).toContain('Once they fill, the stops cover all 0.13 BTC.');
      expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
      expect(
        x
          .resting(BTC)
          .filter((o) => o.trigger && o.waitsForEntry)
          .map((o) => [o.trigger!.price, o.amount]),
      ).toEqual(NAMES.map(() => ['48000', '0.01']));
    });

    it('goes without that stop where the exchange says it comes too late, and says why', async () => {
      const { x, tab } = await holding();
      x.state.ends = '48500';
      const made = await reviewed(tab, ladder({ cover: 'as meant' }));
      expect(made.preview.cover).toMatchObject({ taken: false, why: expect.stringContaining('48,500') });
      expect(made.words).toContain('They bring no stop of their own.');
      await running(tab.send(made));
      expect(x.resting(BTC).filter((o) => o.waitsForEntry)).toEqual([]);
      expect(bids(x)).toEqual(ALL);
    });

    it('refuses to open against it', async () => {
      const { tab } = await holding();
      expect(await running(tab.review(ladder({ side: 'short', from: '50500', to: '51000' })))).toMatchObject({
        refused: 'next.opposite_position',
      });
    });
  });
});
