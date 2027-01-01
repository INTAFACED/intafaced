import { beforeEach, describe, expect, it, vi } from 'vitest';
import { add, compare, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import { holdBook } from '../../../features/trade/plain';
import type { VenueApi } from '../../../features/trade/venue-api';
import { accountHeard } from '../../../shared/account-stands';
import { undoAfter } from '../../base/command/did';
import { answered } from '../../base/command/words';
import type { Draft, Market, Order, Outcome, Plug, Reviewed } from '../../plug';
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
      ['trade.protection_wrong_side', 'For a long, the stop loss has to be below 49,000.'],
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

  // Catches: "use 1% of it" that is made bigger until the exchange takes it, and then holds nearly all there is.
  it('never makes a share bigger than it is, and refuses one that is too little for the smallest orders', () => {
    const small = { lotSize: '0.000001', minOrderNotional: '10' };
    const seven = facts({
      market: small,
      summary: { asset: 'USDC', equity: '7', free: '7', usedMargin: '0', crossAvailable: known('7') } as never,
    });
    const share = (amount: string) => ladder({ size: { in: 'free', amount } });
    for (const amount of ['0.01', '0.1', '0.5'])
      expect(stopsIt(share(amount), seven)).toEqual([
        [
          'trade.below_min_notional',
          expect.stringMatching(/^Each of these 3 orders has to be worth at least 10 USDC\. Together that takes about 30\.\d+ USDC, or /),
        ],
      ]);
    // All of it does pay for three of them, and then holds no more than that.
    const { order, preview } = judgeLadder(share('1'), seven);
    expect(order).not.toBeNull();
    expect(add(exact(preview.margin!), exact(preview.fee!)) <= exact('7')).toBe(true);
    // Whatever the share is, what it holds is never more than that part of what is free.
    for (const amount of ['0.001', '0.01', '0.03', '0.25', '1']) {
      const got = judgeLadder(share(amount), facts({ market: small })).preview;
      expect(add(exact(got.margin!), exact(got.fee!)) <= times(amount, '80000')).toBe(true);
    }
  });

  // Catches: an order that is worth enough at its own price, turned down for what a lower price would take.
  it('asks of each order what the exchange takes at its own price', () => {
    const cheap = facts({
      market: { lotSize: '0.01', mark: known('101') },
      best: { symbol: BTC, bid: '100', ask: '101' } as never,
    });
    const draft = ladder({ from: '90', to: '100', size: { in: 'quote', amount: '33' } });
    expect(rungs(draft, cheap)).toEqual(['0.11 at 100', '0.11 at 95', '0.12 at 90']);
    for (const { value } of judgeLadder(draft, cheap).preview.rungs!) expect(exact(value) >= exact('10')).toBe(true);
    // 10 at 95 takes 0.11 (10.45), and at 90 it takes 0.12 (10.8): three times the dearest is enough for all, and so are three times the most coins.
    expect(stopsIt({ ...draft, size: { in: 'quote', amount: '30' } }, cheap)).toEqual([
      [
        'trade.below_min_notional',
        'Each of these 3 orders has to be worth at least 10 USDC. Together that takes about 32.4 USDC, or 0.36 BTC in equal parts.',
      ],
    ]);
    expect(judgeLadder({ ...draft, size: { in: 'quote', amount: '32.4' } }, cheap).order).not.toBeNull();
    expect(judgeLadder({ ...draft, size: { in: 'base', amount: '0.36' } }, cheap).order).not.toBeNull();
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
      stopReach: { price: '43200', makes: '-182.582175' },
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
    expect(stopsIt(ladder({ stop: '49000' }))).toEqual([
      ['trade.protection_wrong_side', 'For a long, the stop loss has to be below 49,000.'],
    ]);
    expect(stopsIt(ladder({ stop: '49300' }))).toEqual([
      ['trade.protection_wrong_side', 'For a long, the stop loss has to be below 49,000.'],
    ]);
    expect(stopsIt(ladder({ target: '49400' }))).toEqual([
      ['trade.protection_wrong_side', 'For a long, the take profit has to be above 49,500.'],
    ]);
    const short = { side: 'short', from: '50500', to: '51000' } as const;
    expect(stopsIt(ladder({ ...short, stop: '50900' }))).toEqual([
      ['trade.protection_wrong_side', 'For a short, the stop loss has to be above 51,000.'],
    ]);
    expect(stopsIt(ladder({ ...short, target: '50600' }))).toEqual([
      ['trade.protection_wrong_side', 'For a short, the take profit has to be below 50,500.'],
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
          /^Once only the first of these orders has filled, the trade would be liquidated near 46,9\d\d(\.\d+)?, before your stop loss can fill\.$/,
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
    const end = 'Orders are sent in sequence. If one is rejected or unconfirmed, the rest aren’t sent.';
    const stays = ' BTC leverage stays at 5×, cross margin.';
    const { words } = planned(ladder({ stop: '48000', target: '52000' }));
    expect(words).toBe(
      `Buy 0.03 BTC with 3 orders between 49,000 and 49,500. Each has its own stop loss at 48,000 and take profit at 52,000. ${end}${stays}`,
    );
    expect(words.replace(stays, '').replace('stop loss at 48,000', 'SL at 48,000')).not.toMatch(/average|margin|lose|loss|fees|leaps|USDC/);
    expect(planned(ladder({ size: { in: 'base', amount: '0.004' }, leverage: '3' })).words).toBe(
      `Set BTC leverage to 3×, cross margin. Buy 0.004 BTC with 3 orders between 49,000 and 49,500. They have no stop loss. ${end}`,
    );
    const sell = ladder({ side: 'short', from: '51000', to: '50500', target: '48000', lasts: 'maker only' });
    expect(planned(sell).words).toBe(
      `Sell 0.03 BTC with 3 orders between 50,500 and 51,000. Each is post only. Each has its own take profit at 48,000, with no stop loss. ${end}${stays}`,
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

  // Catches: a ladder that was reviewed with five times and goes out with forty, so that it is closed by force before its stop.
  it('goes only with the leverage and the margin it was reviewed with', () => {
    const at = (leverageBps: number, marginMode = 'isolated') => facts({ leverage: { symbol: BTC, leverageBps, marginMode } as never });
    const changed = { refused: 'next.leverage_changed', words: expect.stringMatching(/ Nothing was sent\. Review it again\.$/) };
    const { again } = planned(ladder({ stop: '48000' }), at(50_000));
    expect(again(at(50_000))).toBeNull();
    for (const now of [at(400_000), at(30_000), at(50_000, 'cross')]) expect(again(now)).toMatchObject(changed);
    expect(again(facts({ leverage: null }))).toMatchObject({ refused: 'next.leverage_unread' });
    // Five times was asked for, and it was that already: nothing that is sent would set it.
    expect(planned(ladder({ leverage: '5' }), at(50_000)).again(at(400_000))).toMatchObject(changed);
    // Even when a step will set leverage first, a change in the starting setting since review stops the send.
    const sets = planned(ladder({ leverage: '10' }), at(50_000));
    expect(sets.steps[0]).toMatchObject({ do: 'act', intent: { kind: 'update_leverage', leverageBps: 100_000 } });
    expect(sets.again(at(50_000))).toBeNull();
    expect(sets.again(at(400_000))).toMatchObject({ refused: 'next.account_changed' });
    expect(sets.again(at(100_000))).toMatchObject({ refused: 'next.account_changed' });
    expect(sets.again(at(50_000, 'cross'))).toMatchObject(changed);
    const unread = facts({ leverage: null });
    expect(planLadder(ladder(), unread)).toMatchObject({ ok: false, refusal: { refused: 'next.leverage_unread' } });
    expect(planned(ladder({ leverage: '10' })).again(unread)).toMatchObject({ refused: 'next.leverage_unread' });
    // And the stop is held against the liquidation of now, whatever was asked for: here the exchange came to keep more.
    const tiers = (maintenanceRate: string) => ({
      marginTiers: known([{ fromNotional: '0', maxLeverageBps: 500_000, maintenanceRate, maintenanceDeduction: '0' }]),
    });
    const own = { leverage: { symbol: BTC, leverageBps: 50_000, marginMode: 'isolated' } as never };
    const keeps = planned(ladder({ stop: '46000', leverage: '10' }), facts({ ...own, market: tiers('0.01') }));
    expect(keeps.again(facts({ ...own, market: tiers('0.01') }))).toBeNull();
    expect(keeps.again(facts({ ...own, market: tiers('0.05') }))).toMatchObject({ refused: 'next.stop_past_liquidation' });
  });

  // Catches: "risk 40" that loses 58, because the fees went up between the review and the yes.
  it('keeps the promise about what it may lose with the fees of now, and not only with those of the review', () => {
    const fees = (value: string) => facts({ market: { takerFeeBps: known(value) } });
    const { again } = planned(ladder({ stop: '48000', size: { in: 'risk', amount: '40' } }));
    expect(again(fees('4.5'))).toBeNull();
    expect(again(fees('4'))).toBeNull();
    expect(again(fees('15'))).toEqual({
      refused: 'next.risk_passed',
      words: expect.stringMatching(
        /^With the fees of now these orders would lose 4\d\.\d\d USDC at their stop, more than the 40 USDC you risk\. Nothing was sent\. Review it again\.$/,
      ),
    });
    expect(again(facts({ market: { takerFeeBps: { known: false } } }))).toMatchObject({ refused: 'trade.risk_size.fee_unpublished' });
    // Whoever chose the coins themselves promised nothing about that.
    expect(planned(ladder({ stop: '48000' })).again(fees('15'))).toBeNull();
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

    /** The exchange takes the second without what was signed with it, and its answer never comes. */
    async function bare(draft: Draft, at = 2) {
      const x = exchange();
      const venue = x.asked.venue as VenueApi;
      const { submit } = venue;
      const own = browser();
      let sent = 0;
      const seen: unknown[] = [];
      vi.spyOn(venue, 'submit').mockImplementation(async (...asked) => {
        sent += 1;
        if (sent !== at) return submit(...asked);
        seen.push(own.held()[0]?.asked.map(({ kind, trigger, covers }) => [kind, trigger, covers]));
        x.faults.set(BTC, 'stops');
        await submit(...asked);
        x.faults.clear();
        return { ok: false, reason: 'uncertain', message: 'the connection was cut' } as never;
      });
      const tab = x.tab({ box: own.box });
      const made = await reviewed(tab, draft);
      expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
      return { x, own, seen };
    }

    // Catches: "Order 2 did reach the exchange" about one that waits there with nothing under it, because the exchange took it and turned its stop down.
    it.each([
      [{ stop: '48000' }, ['stop'], 'Its stop loss at 48,000 did not stand there. Check the protection of your BTC.'],
      [{ target: '52000' }, ['target'], 'Its take profit at 52,000 did not stand there.'],
      [
        { stop: '48000', target: '52000' },
        ['stop', 'target'],
        'Its stop loss at 48,000 did not stand there. Check the protection of your BTC. Its take profit at 52,000 did not stand there.',
      ],
    ])('says after a reload that the one it lost stands there without what came with it (%o)', async (over, kinds, says) => {
      const { x, own, seen } = await bare(ladder(over));
      // Both were written down before it left, each with what it covers.
      expect(seen).toEqual([kinds.map((kind) => [kind, kind === 'stop' ? '48000' : '52000', '0.01'])]);
      const next = x.tab({ box: own.box });
      // A list can be behind: nobody says so in the first seconds, and until then nothing else goes out there.
      expect(await later(next, 20_000)).toEqual([]);
      expect(await running(next.review(ladder()))).toMatchObject({ refused: 'next.held' });
      expect(await later(next, 60_000)).toEqual([
        {
          words: `${NAMES[1]} did reach the exchange. ${says} ${NAMES[2]} wasn't sent. This did go through before it: ${NAMES[0]} was placed.`,
          reached: true,
          whole: undefined,
        },
      ]);
      expect(own.held()).toEqual([]);
      expect(bids(x)).toEqual(ALL.slice(0, 2));
    });

    it('says the same of a single order, for as long as anybody tells of it', async () => {
      const { x, own } = await bare({ ...single, stop: '47000' } as Draft, 1);
      const next = x.tab({ box: own.box });
      const words =
        'Your order did reach the exchange and rests there: 0.01 BTC at 48,000. Its stop loss at 47,000 did not stand there. Check the protection of your BTC.';
      expect(await later(next, 90_000)).toEqual([{ words, reached: true, whole: undefined }]);
      expect(holdBook(OWNER, own.box).told()[0]!.order?.unsent).toBe(
        'Its stop loss at 47,000 did not stand there. Check the protection of your BTC.',
      );
    });

    // Catches: "it did reach the exchange" about an order that was taken back for want of its stop, when only the answer to the taking back got lost.
    it('says of one that was taken back that nothing of it is there', async () => {
      const x = exchange();
      const own = browser();
      const tab = x.tab({ box: own.box });
      const made = await reviewed(tab, ladder({ stop: '48000' }));
      faulty(x, null, 'stops', 'cut after');
      expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
      expect(bids(x)).toEqual(ALL.slice(0, 1));
      expect((await later(x.tab({ box: own.box }), 90_000))[0]!.words).toBe(
        `${NAMES[1]} did reach the exchange and is over since: nothing of it was bought or sold. ${NAMES[2]} wasn't sent. This did go through before it: ${NAMES[0]} was placed.`,
      );
      const other = exchange();
      const alone = browser();
      const page = other.tab({ box: alone.box });
      const one = await reviewed(page, { ...single, stop: '47000' } as Draft);
      faulty(other, 'stops', 'cut after');
      expect(await running(page.send(one))).toMatchObject({ result: 'unanswered' });
      expect((await later(other.tab({ box: alone.box }), 90_000))[0]).toEqual({
        words: 'Your order did reach the exchange and was cancelled: 0.01 BTC at 48,000. Nothing was bought.',
        reached: false,
        whole: undefined,
      });
    });

    // Catches: an alarm about a stop that did its work, or that went because the trade did.
    it('says nothing of a stop that went with its trade, and does say when nobody can read it', async () => {
      const { x, own, out } = await lost(true);
      const legs = () => [...x.orders].filter(([, one]) => one.trigger);
      x.priceTo(BTC, '49250');
      x.priceTo(BTC, '48000');
      expect(x.held(BTC)).toBe('0');
      x.orders.set(legs()[1]![0], { ...legs()[1]![1], status: 'canceled' });
      const told = await later(x.tab({ box: own.box }), 180_000);
      expect(told[0]!.words).toBe(
        `${NAMES[1]} did reach the exchange. ${NAMES[2]} wasn't sent. This did go through before it: ${NAMES[0]} was placed.`,
      );
      const other = await lost(true);
      other.x.state.named = false;
      const unread = await later(other.x.tab({ box: other.own.box }), 180_000);
      expect(unread[0]!.words).toContain(
        "did reach the exchange. Its stop loss at 48,000 can't be read right now. Check the protection of your BTC yourself.",
      );
      expect(out.left()).toHaveLength(2);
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
        words: `${NAMES[0]} wasn't placed. Not today. ${NAMES[1]} wasn't sent. ${NAMES[2]} wasn't sent. This did go through before it: Set BTC leverage to 10×, cross margin.`,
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
        `refused: ${NAMES[1]} wasn't placed. The exchange turned down the stop loss, so the order was taken back. Nothing was bought or sold.`,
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
        `refused: ${NAMES[0]} was placed. The exchange turned down the take profit at 52,000.`,
        `refused: ${NAMES[1]} wasn't sent.`,
        `refused: ${NAMES[2]} wasn't sent.`,
      ]);
      expect(bids(x)).toEqual(ALL.slice(0, 1));
    });
  });

  /** Somebody else can come to stand here: another wallet is connected, or a copy takes the place of the account behind the same address. */
  const OTHER = '0x00000000000000000000000000000000000000c3';
  let copies = 0;
  const another = () => {
    copies += 1;
    accountHeard(OWNER, { venueId: 'sim', account: `${copies}`, asOf: new Date(T0 + copies * 86_400_000).toISOString() });
  };
  const WHO = [
    ['wallet', 'next.other_wallet', 'Another wallet is connected now.'],
    ['account', 'next.other_account', 'Another account stands here now.'],
  ] as const;
  function changing() {
    const x = exchange();
    const venue = x.asked.venue as VenueApi;
    const { positions, prepare } = venue;
    const out = watched(x);
    another();
    const now = { owner: OWNER, limit: () => {} };
    const does = { wallet: () => void (now.owner = OTHER), account: another };
    /** Who was asked to make something ready, and who signed. */
    const by: { ready: [string, string][]; signed: string[] } = { ready: [], signed: [] };
    const tab = x.tab({
      acting: (() => ({
        owner: now.owner,
        venue,
        sign: async () => (by.signed.push(now.owner), { status: 'signed', signature: '0x1' }),
        connect: async () => ({ ok: true }),
        session: () => null,
        say: (words: string) => words,
      })) as never,
      api: () =>
        ({
          call: async (record: { name: string }, input: never) => {
            if (record.name !== 'trade.tradeLimit.get') return x.asked.api.call(record, input);
            now.limit();
            const none = { hour: { count: 0 }, day: { count: 0 } };
            return { ok: true, data: { active: { mode: 'blocking', perHour: 90, perDay: null }, counted: none } };
          },
        }) as never,
    });
    /** `run` once, while this is on its way. `nth`: which of the orders that are made ready. `lost`: that one has no answer. */
    function during(when: 'the account is read' | 'the own limit is read' | 'it is made ready', run: () => void, nth = 1, lost = false) {
      if (when === 'the own limit is read') now.limit = run;
      if (when === 'the account is read') vi.spyOn(venue, 'positions').mockImplementation((...asked) => (run(), positions(...asked)));
      vi.spyOn(venue, 'prepare').mockImplementation(async (asked) => {
        const { intent, owner } = asked;
        by.ready.push([owner, rungOf('actionKey' in intent ? intent.actionKey : 'clientOrderKey' in intent ? intent.clientOrderKey : '')]);
        if (when !== 'it is made ready' || by.ready.length !== nth) return prepare(asked);
        run();
        return lost ? ({ ok: false, reason: 'uncertain', message: 'the connection was cut' } as never) : prepare(asked);
      });
    }
    return { x, out, venue, by, does, during, tab };
  }

  describe('when somebody else stands here before all of them have gone', () => {
    const stopped = (says: string) => [
      `done: ${NAMES[0]} was placed.`,
      `refused: ${NAMES[1]} wasn't sent. ${says}`,
      `refused: ${NAMES[2]} wasn't sent.`,
    ];

    // Catches: the rest of a ladder that is signed by the wallet that was connected meanwhile, or that goes to the copy that took the account's place.
    it.each(WHO)('sends nothing more once it is another %s', async (who, _code, says) => {
      const { x, out, venue, does, tab } = changing();
      const made = await reviewed(tab, ladder());
      x.state.onTheWay = does[who];
      const positions = vi.spyOn(venue, 'positions');
      expect(lines(await running(tab.send(made)))).toEqual(stopped(says));
      expect(out.left().map(rungOf)).toEqual(['r1']);
      // The answer is about the wallet that pressed: the other one's account isn't asked for it.
      expect(positions.mock.calls.map(([owner]) => owner).filter((owner) => owner !== OWNER)).toEqual([]);
    });

    // Catches: the very first of them, signed by whoever came while the account was read once more, while the own limit was, or while it was made ready.
    it.each(
      WHO.flatMap((one) =>
        (['the account is read', 'the own limit is read', 'it is made ready'] as const).map(
          (when) => [one[0], when, one[1], one[2]] as const,
        ),
      ),
    )('sends none of them when it becomes another %s while %s before the first', async (who, when, code, says) => {
      const { x, out, by, does, during, tab } = changing();
      const made = await reviewed(tab, ladder({ stop: '48000' }));
      during(when, does[who]);
      expect(await running(tab.send(made))).toEqual({
        result: 'refused',
        code,
        // The account that was read has a name, so that read finds it out by itself.
        words:
          who === 'account' && when === 'the account is read'
            ? `${says} Review it again. Nothing was sent.`
            : `${NAMES[0]} wasn't sent. ${says} ${NAMES[1]} wasn't sent. ${NAMES[2]} wasn't sent.`,
      });
      expect(out.left()).toEqual([]);
      expect(x.resting(BTC)).toEqual([]);
      expect(by.ready).toEqual(when === 'it is made ready' ? [[OWNER, 'r1']] : []);
      expect(tab.holds.read()).toMatchObject({ value: [] });
    });

    // Catches: an order that is made ready once more for whoever is connected by then, and signed by them, because the first try had no answer.
    it.each(WHO)('makes nothing ready again for another %s', async (who, code, says) => {
      const { out, by, does, during, tab } = changing();
      const made = await reviewed(tab, ladder());
      during('it is made ready', does[who], 2, true);
      expect(lines(await running(tab.send(made)))).toEqual(stopped(says));
      expect(by.ready).toEqual([
        [OWNER, 'r1'],
        [OWNER, 'r2'],
      ]);
      expect(by.signed).toEqual([OWNER]);
      expect(out.left().map(rungOf)).toEqual(['r1']);
      // One order alone is no different.
      const other = changing();
      const one = await reviewed(other.tab, single);
      other.during('it is made ready', other.does[who], 1, true);
      expect(await running(other.tab.send(one))).toEqual({
        result: 'refused',
        code,
        words: `${says} Your order has not been sent. Review it again.`,
      });
      expect([other.by.ready.length, other.by.signed, other.out.left()]).toEqual([1, [], []]);
    });

    it('does make one ready again while the same person stands here', async () => {
      const { x, by, during, tab } = changing();
      const made = await reviewed(tab, ladder());
      during('it is made ready', () => {}, 2, true);
      expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
      expect(by.ready.map(([, rung]) => rung)).toEqual(['r1', 'r2', 'r2', 'r3']);
      expect(bids(x)).toEqual(ALL);
    });

    // Catches: a cancel, or a stop, that is made for the other wallet because the order of the first one came to stand without its own.
    it('repairs nothing in the name of another wallet', async () => {
      const { x, by, does, during, tab } = changing();
      const made = await reviewed(tab, ladder({ stop: '48000' }));
      during('it is made ready', () => {}, 99);
      x.state.onTheWay = () => (x.state.submits === 2 ? (x.faults.set(BTC, 'stops'), does.wallet()) : undefined);
      expect(lines(await running(tab.send(made)))).toEqual([
        `done: ${NAMES[0]} was placed.`,
        `refused: ${NAMES[1]} was placed. The exchange turned down the stop loss at 48,000. Another wallet is connected now. It stays without a stop loss.`,
        `refused: ${NAMES[2]} wasn't sent.`,
      ]);
      expect(by.ready.map(([owner]) => owner)).toEqual([OWNER, OWNER]);
    });
  });

  // Catches: a trade that is closed with everything that waits for it, and that the rest of a ladder opens again a moment later.
  describe('when the trade is closed while a ladder is still going out', () => {
    const five = ladder({ count: 5, from: '49000', to: '49400', size: { in: 'base', amount: '0.05' } });
    const FIVE = [49_400, 49_300, 49_200, 49_100, 49_000].map(
      (at, i) => `Order ${i + 1} of 5 (buy 0.01 BTC at ${at.toLocaleString('en-US')})`,
    );
    it.each(['the second is on its way', 'the third is made ready'] as const)(
      'sends nothing more of it (closed while %s)',
      async (when) => {
        const x = exchange();
        const venue = x.asked.venue as VenueApi;
        const { submit, prepare } = venue;
        const [out, tab] = [watched(x), x.tab()];
        await press(tab, { ...single, kind: 'market', price: undefined, size: { in: 'base', amount: '0.1' } } as Draft);
        const made = await reviewed(tab, five);
        let closing: Promise<Outcome> | null = null;
        const close = async () => {
          const all = await tab.review({ do: 'close', market: BTC, share: '1', kind: 'market', orders: 'cancel' });
          if ('refused' in all) throw new Error(all.words);
          return tab.send(all);
        };
        /** The exchange takes so long that the person has closed everything before it answers. */
        const meanwhile = async () => void (await (closing = close()));
        vi.spyOn(venue, 'submit').mockImplementation(async (...asked) => {
          const answer = await submit(...asked);
          if (when === 'the second is on its way' && rungOf(asked[0]) === 'r2') await meanwhile();
          return answer;
        });
        vi.spyOn(venue, 'prepare').mockImplementation(async (asked) => {
          const key = 'clientOrderKey' in asked.intent ? asked.intent.clientOrderKey : '';
          if (when === 'the third is made ready' && rungOf(key) === 'r3') await meanwhile();
          return prepare(asked);
        });
        const answer = await running(tab.send(made));
        expect(await running(closing!)).toMatchObject({ result: 'accepted' });
        await vi.advanceTimersByTimeAsync(20_000);
        expect(
          out
            .left()
            .map(rungOf)
            .filter((one) => /^r\d$/.test(one)),
        ).toEqual(['r1', 'r2']);
        expect(lines(answer)).toEqual([
          `done: ${FIVE[0]} was placed.`,
          `done: ${FIVE[1]} was placed.`,
          `refused: ${FIVE[2]} wasn't sent. Something else was sent in BTC while these orders were going out.`,
          `refused: ${FIVE[3]} wasn't sent.`,
          `refused: ${FIVE[4]} wasn't sent.`,
        ]);
        expect(x.held(BTC)).toBe('0');
        expect(x.resting(BTC)).toEqual([]);
      },
    );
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

  describe('when what it was reviewed with has changed by the yes', () => {
    // Catches: orders judged with five times that go out with forty, where the exchange closes the trade long before its stop.
    it('sends none of them with another leverage', async () => {
      const x = exchange();
      const [out, tab, venue] = [watched(x), x.tab(), x.asked.venue as VenueApi];
      const { markets } = venue;
      const tiers = [{ fromNotional: '0', maxLeverageBps: 500_000, maintenanceRate: '0.01', maintenanceDeduction: '0' }];
      vi.spyOn(venue, 'markets').mockImplementation(async () => {
        const all = await markets();
        if (!all.ok) return all;
        return { ...all, data: { ...all.data, value: all.data.value.map((one) => ({ ...one, marginTiers: known(tiers) })) } } as never;
      });
      const now = { leverageBps: 50_000 };
      vi.spyOn(venue, 'leverage').mockImplementation(
        async () =>
          ({
            ok: true,
            data: { venueId: 'sim', value: { symbol: BTC, marginMode: 'isolated', ...now }, asOf: new Date().toISOString() },
          }) as never,
      );
      const made = await reviewed(tab, ladder({ stop: '48000' }));
      expect(made.preview.margin).toBe('295.5');
      now.leverageBps = 400_000;
      expect(await running(tab.send(made))).toMatchObject({ result: 'refused', code: 'next.leverage_changed' });
      expect(vi.mocked(venue.leverage).mock.calls.at(-1)?.[4]).toBe(true);
      expect(out.left()).toEqual([]);
      // And with that one it isn't even offered.
      expect(await running(tab.review(ladder({ stop: '48000' })))).toMatchObject({ refused: 'next.stop_past_liquidation' });
    });

    // Catches: a change that was accepted but never took effect, or a later change that the check at confirmation couldn't see.
    it.each([
      ['before the first order', ladder({ leverage: '10' }), 1, { leverageBps: 50_000 }, 0],
      ['after setting leverage and placing one order', ladder({ leverage: '10' }), 2, { marginMode: 'isolated' }, 1],
      ['after placing two orders without changing leverage', ladder(), 2, { leverageBps: 400_000 }, 2],
    ] as const)('stops if the exchange reports a different setting %s', async (_, draft, after, change, placed) => {
      const x = exchange();
      const venue = x.asked.venue as VenueApi;
      const { leverage } = venue;
      vi.spyOn(venue, 'leverage').mockImplementation(async (...args) => {
        const back = await leverage(...args);
        // A cached answer still says the setting is right. Only a fresh read can see the other device's change.
        if (!back.ok || !back.data.value || x.state.submits < after || !args[4]) return back;
        return { ...back, data: { ...back.data, value: { ...back.data.value, ...change } } };
      });
      const answer = await press(x.tab(), draft);
      expect(x.state.submits).toBe(after);
      expect(bids(x)).toEqual(ALL.slice(0, placed));
      if (placed === 0) expect(answer).toMatchObject({ result: 'refused', code: 'next.leverage_unsure' });
      else expect(lines(answer).at(-1)).toContain(`${NAMES[2]} wasn't sent.`);
    });

    // Catches: a retry using the old setting after a failed preparation, even though nothing has been signed for that order yet.
    it('checks the setting again before retrying an order', async () => {
      const { x, tab, venue, during, out } = changing();
      const made = await reviewed(tab, ladder());
      const before = await venue.leverage(OWNER, BTC);
      if (!before.ok) throw new Error(before.message);
      during(
        'it is made ready',
        () => vi.spyOn(venue, 'leverage').mockResolvedValue({ ...before, data: { ...before.data, value: null } }),
        2,
        true,
      );
      expect(lines(await running(tab.send(made)))[1]).toContain(`${NAMES[1]} wasn't sent.`);
      expect(out.left().map(rungOf)).toEqual(['r1']);
      expect(bids(x)).toEqual(ALL.slice(0, 1));
    });

    it('sends none of them when the fees of now would take more than was risked', async () => {
      const x = exchange();
      const [out, tab] = [watched(x), x.tab()];
      const made = await reviewed(tab, ladder({ stop: '48000', size: { in: 'risk', amount: '40' } }));
      x.state.taker = '15';
      expect(await running(tab.send(made))).toMatchObject({ result: 'refused', code: 'next.risk_passed' });
      expect(out.left()).toEqual([]);
    });
  });

  // Catches: the same ladder on the phone and on the desk, both sent before either has seen the other's: six orders for one wish.
  it('places three and not six when two devices send the same one at once', async () => {
    const x = exchange();
    const [out, prepare] = [watched(x), vi.spyOn(x.asked.venue as VenueApi, 'prepare')];
    const [phone, desk] = [x.device(), x.device()];
    const [one, other] = [await reviewed(phone, ladder({ stop: '48000' })), await reviewed(desk, ladder({ stop: '48000' }))];
    const [a, b] = await running(Promise.all([phone.send(one), desk.send(other)]));
    expect(bids(x)).toEqual(ALL);
    const [placed, not] = a.result === 'accepted' ? [a, b] : [b, a];
    expect(lines(placed)).toEqual(NAMES.map((name) => `done: ${name} was placed.`));
    // Neither page could know of the other: it is our service that says so, by when each of them was judged.
    expect(not).toMatchObject({ result: 'refused', code: 'trade.venue_same_order_sent' });
    expect(prepare.mock.calls.every(([asked]) => Date.parse(asked.reviewedAt ?? '') >= T0)).toBe(true);
    expect(out.left()).toHaveLength(4);
  });

  describe('what a person can do and read after it', () => {
    /** The orders as every screen lists them. */
    const listed = (x: Exchange): Order[] =>
      x.resting(BTC).map((o) => {
        const role = o.trigger ? (/stop/.test(o.trigger.role) ? 'stop' : 'target') : null;
        return {
          id: o.venueClientOrderId!,
          market: BTC,
          side: o.side,
          kind: role ?? 'limit',
          size: o.amount,
          filled: o.filled,
          price: o.price,
          trigger: o.trigger?.price ?? null,
          closesOnly: o.reduceOnly,
          at: T0,
          role: role ?? 'entry',
          ...(o.waitsForEntry ? { waitsFor: o.parentClientOrderId ?? '' } : {}),
        };
      });

    // Catches: "Undo the orders that wait" that also takes away the stop under the one that has filled.
    it('takes back only the orders that still wait, and leaves the stop of one that filled', async () => {
      const x = exchange();
      const tab = x.tab();
      const draft = ladder({ stop: '48000', target: '52000' });
      const plug = { orders: { read: () => ({ is: 'known', value: listed(x), at: T0 }), watch: () => () => {} } } as never as Plug;
      const { undo } = undoAfter(plug, draft, await press(tab, draft), null);
      expect(undo!.still!()).toBe(true);
      x.priceTo(BTC, '49400');
      expect(x.held(BTC)).toBe('0.01');
      const back = undo!.do.to === 'review' ? undo!.do.draft : null;
      expect(back).toEqual({ do: 'cancel', market: BTC, orders: x.resting(BTC).flatMap((o) => (o.trigger ? [] : [o.venueClientOrderId])) });
      expect(await press(tab, back!)).toMatchObject({ result: 'accepted' });
      expect(x.resting(BTC).map((o) => [o.trigger?.price, o.amount, o.waitsForEntry])).toEqual([
        ['48000', '0.01', false],
        ['52000', '0.01', false],
      ]);
      expect(undo!.still!()).toBe(false);
      x.priceTo(BTC, '48000');
      expect(x.held(BTC)).toBe('0');
    });

    const btc = { base: 'BTC', sizeStep: '0.001', priceStep: () => '1' } as never as Market;
    // Catches: "All 3 orders wait" over one that waits, and "0 of 3 went through" over one that is live.
    it.each([
      ['all of them wait', ladder(), [], 'All 3 orders wait.'],
      ['the leverage went first', ladder({ leverage: '10' }), [], 'All 3 orders wait.'],
      ['the second was turned down', ladder({ stop: '48000' }), [null, 'orders'], '1 of 3 orders is in. The rest were not placed.'],
      [
        'the leverage went first and the third was turned down',
        ladder({ leverage: '10' }),
        [null, null, null, 'orders'],
        '2 of 3 orders are in. The rest was not placed.',
      ],
      [
        'the first is there without its target',
        ladder({ target: '52000' }),
        ['stops'],
        '1 of 3 orders is in. The rest were not placed. It didn’t get the stop loss or take profit you asked for. Check it.',
      ],
      [
        'the last is there without its target',
        ladder({ target: '52000' }),
        [null, null, 'stops'],
        'All 3 orders are in. One of them didn’t get the stop loss or take profit you asked for. Check it.',
      ],
      [
        'the second was taken back for want of its stop',
        ladder({ stop: '48000' }),
        [null, 'stops', null],
        '1 of 3 orders is in. The rest were not placed.',
      ],
    ] as const)('counts the orders that are there: %s', async (_, draft, plan, says) => {
      const x = exchange();
      const tab = x.tab();
      const made = await reviewed(tab, draft);
      faulty(x, ...plan);
      const answer = await running(tab.send(made));
      if (answer.result !== 'accepted') throw new Error(answer.words);
      expect(answered(draft, answer, btc)).toBe(says);
      expect(bids(x)).toHaveLength(says.startsWith('All 3') ? 3 : Number(says[0]));
    });

    it('says what of them filled at once', () => {
      const part = { market: BTC, words: '', state: 'done', placed: true } as const;
      const answer = { result: 'accepted', filled: '0.01', price: '49201', orders: [], protected: false } as const;
      expect(answered(ladder(), { ...answer, parts: [part, part, part] }, btc)).toBe('All 3 orders are in, and 0.010 BTC filled at once.');
      expect(answered(ladder(), { ...answer, parts: [part, part, { ...part, state: 'refused', placed: false }] }, btc)).toBe(
        '2 of 3 orders are in, and 0.010 BTC filled at once. The rest was not placed.',
      );
      expect(answered(ladder(), answer, btc)).toBe('Not every order is known to be there. Look at your orders.');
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
      const targetOnly = await reviewed(tab, ladder({ target: '52000' }));
      expect(targetOnly.words).toContain(
        'No stop loss on these orders. Once they fill, the stop losses cover 0.1 of 0.13 BTC. The rest has no stop loss. Each has its own take profit at 52,000.',
      );
      const made = await reviewed(tab, ladder({ cover: 'as meant' }));
      expect(made.preview).toMatchObject({
        effect: 'adds',
        cover: { stop: '48000', adds: '0.03', was: 'all', taken: true },
        ownIfStop: '-38.661375',
        stops: { covers: '0.13', of: '0.13' },
      });
      // 0.1 × 2,001 and 37.5 go, 5.5 in 10,000 of 5,000.1 and 2.5 of 1,477.5 were paid on the way in, and 5.5 of 6,240 on the way out.
      expect(made.preview.ifStop).toBe('-244.15143');
      expect(made.words).toContain('Each has its own stop loss at 48,000.');
      expect(made.words.replace('Each has its own stop loss at 48,000.', '')).not.toMatch(/lose|loss|USDC/);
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
      expect(made.words).toContain(
        'No stop loss on these orders. Once they fill, the stop losses cover 0.1 of 0.13 BTC. The rest has no stop loss.',
      );
      expect(made.words).toContain(made.preview.cover!.why!);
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
