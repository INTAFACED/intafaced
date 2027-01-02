// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { Exchange, NOW, edge, random, type Held, type Stop } from '../../night/storm.testkit';
import type { Answer } from '../../night/answer';
import { offeredStop, worstDayStopPrice } from '../../base/worst-day';
import type { Spread } from '../../plug';
import type { Store } from '../store';
import { asksYes, ownOf } from './own.testkit';
import type { Own } from './walk';

// our reading of the account waits for the browser's own sign-in and wallet
vi.stubGlobal('window', new EventTarget());
const { goesWithout, testedStopsOf, untold, walkOf } = await import('./walk');
const { marked, ownKeys, sharedDollars, workedOff } = await import('./own');

type Program = { readonly address: string; readonly name: string; readonly validUntil: string | null };
const asked = ({ is }: Answer) => (is === 'empty' ? 'go' : is);

/** 1 BTC bought at 100, on 20 dollars it shares with nothing: the exchange steps in where 20 + p − 100 = p ÷ 80, at 81.01. */
const held = (more: Partial<Held> = {}): Held => ({
  id: 'BTC',
  size: 1,
  mark: 100,
  entry: 100,
  leverage: 10,
  shared: true,
  own: 0,
  funding: 0,
  book: Array.from({ length: 20 }, (_, i) => [99.99 - i * 0.01, 1] as const),
  ...more,
});
const stop = (at: number, more: Partial<Stop> = {}): Stop => ({
  id: 'BTC',
  at,
  size: 0,
  whole: true,
  worst: at * 0.9,
  type: 'market',
  time: 1,
  target: null,
  ...more,
});
function long(stops: Stop[] = []): Exchange {
  const x = new Exchange('person');
  x.hours = 24;
  x.cash[''] = 20;
  x.held = [held()];
  x.stops = stops;
  return x;
}
/** The account once the one press went through, as the engine carries it out: one stop for all of it, or the orders gone. */
function pressed(x: Exchange, fix: NonNullable<ReturnType<typeof walkOf>['fix']>): Exchange {
  const y = x.copy();
  if (fix.do === 'protect') {
    const id = fix.market.replace(/-PERP$/, '');
    const down = y.held.find((one) => one.id === id)!.size > 0;
    const at = Number(fix.stop);
    y.stops = [...y.stops.filter((one) => one.id !== id), stop(at, { id, worst: at * (down ? 0.9 : 1.1) })];
  }
  if (fix.do === 'close') {
    const id = fix.market.replace(/-PERP$/, '');
    const p = y.held.find((one) => one.id === id)!;
    const share = Number(fix.share);
    const sold = share >= 1 ? Math.abs(p.size) : Math.abs(p.size) * share;
    y.close(p, sold, p.mark);
    if (share >= 1) y.stops = y.stops.filter((one) => one.id !== id);
  }
  if (fix.do === 'cancel') y.closes = y.closes.filter((_, i) => !fix.orders.includes(String(5000 + i)));
  return y;
}

// Catches: somebody who leaves on "You can go" and wakes up liquidated, and a press that says it repairs what it doesn't.
describe('can I walk away', () => {
  it('names how many more things are missing, and after the repair the next one', () => {
    const x = long();
    x.closes = [{ id: 'BTC', kind: 'limit', at: 110, size: 1, worst: 110, opens: true }];
    const first = walkOf(ownOf(x));
    expect(first).toMatchObject({
      line: 'Your BTC trade has no stop loss; a 10% drop would cost $10. One more thing is missing.',
      fix: { do: 'protect' },
    });
    const next = walkOf(ownOf(pressed(x, first.fix!)));
    const waits = {
      is: 'not yet',
      words: 'Not yet',
      line: 'An order for BTC waits and can open something while you’re away.',
      fix: { do: 'cancel', market: 'BTC-PERP', orders: ['5000'] },
    };
    expect(next).toEqual(waits);
    // Whoever has spoken of the trade already finds the rest beside it.
    expect([first.bare, first.other]).toEqual([['BTC-PERP'], waits]);
    expect(walkOf(ownOf(pressed(pressed(x, first.fix!), next.fix!)))).toMatchObject({ is: 'go' });
  });

  // Catches: "may go with it" beside a stop that this exchange keeps on the rest when a target for a part is hit.
  it('counts a stop beside a target for a part only where the exchange keeps it', () => {
    const x = long();
    x.stops = [stop(95, { size: 1, whole: false, target: { at: 110, size: 0.4 } })];
    expect(walkOf(ownOf(x)).line).toContain('hangs on a smaller profit target');
    expect(walkOf(ownOf(x, { partTargets: true }))).toMatchObject({ is: 'go' });
  });

  // Catches: somebody who takes the stop "Am I safe?" offers, asks again and still reads "No".
  it('says yes to the stop we offer for a bare trade, where the wide one alone would come too late in a crash', () => {
    const x = long();
    const { fix } = walkOf(ownOf(x));
    const bare = { side: 'long', mark: '100', liquidation: '81.01', worstDay: { down: '0.21', up: '0.2' }, tick: '0.01' } as const;
    const wide = worstDayStopPrice(bare)!;
    expect(walkOf(ownOf(pressed(x, { do: 'protect', market: 'BTC-PERP', stop: wide, target: 'keep' })))).toMatchObject({
      is: 'not yet',
      line: expect.stringMatching(/^In a crash the exchange can close the BTC trade before its stop loss does\. The stop loss holds until/),
    });
    const stopOffered = offeredStop({ ...bare, alone: true, tested: fix?.do === 'protect' ? fix.stop : null })!;
    expect(walkOf(ownOf(pressed(x, { do: 'protect', market: 'BTC-PERP', stop: stopOffered, target: 'keep' }))).is).toBe('go');
  });

  // Catches: "BTC has no stop." with no word on why nothing is offered, for a trade that is more than one order closes.
  it('says in how many orders a very large trade needs its stop, where one can’t close it', () => {
    const x = long();
    x.cash[''] = 50_000_000;
    x.held = [held({ size: 700_000, book: Array.from({ length: 20 }, (_, i) => [99.99 - i * 0.01, 100_000] as const) })];
    const walk = walkOf(ownOf(x));
    expect(walk).toMatchObject({
      is: 'not yet',
      line: expect.stringMatching(/^Your BTC trade has no stop loss; /),
      fix: null,
      split: { market: 'BTC-PERP' },
    });
    const { parts, each } = walk.split!;
    expect(parts).toBe(3);
    expect(Number(each) * 100).toBeLessThanOrEqual(30_000_000);
    expect(Number(each) * parts).toBeGreaterThanOrEqual(700_000);
    expect(walkOf(ownOf(long())).split).toBeUndefined();
  });

  // Catches: two bare trades on shared money falling back to tight 0.15–3% stops instead of the widest joint stops the judge accepts,
  // or the second trade's offer failing after the first stop is set.
  it('offers the widest joint stops for BTC and ETH longs on shared money that the judge accepts in either order', () => {
    const pair = (cash: number): Exchange => {
      const x = new Exchange('person');
      x.hours = 24;
      x.cash[''] = cash;
      x.held = [held({ id: 'BTC', size: 1, mark: 100, entry: 100 }), held({ id: 'ETH', size: 1, mark: 100, entry: 100 })];
      x.stops = [];
      return x;
    };
    const worstDay = {
      'BTC-PERP': { down: '0.21', up: '0.20' },
      'ETH-PERP': { down: '0.22', up: '0.20' },
    } as const;

    // 1. Moderate shared cash ($38 on $200 notional): unshrunk wide stops (89.5 and 89) fail together in the judge.
    const tight = pair(38);
    const wideBtc = worstDayStopPrice({ side: 'long', mark: '100', liquidation: '63', worstDay: worstDay['BTC-PERP'], tick: '0.01' })!;
    const wideEth = worstDayStopPrice({ side: 'long', mark: '100', liquidation: '63', worstDay: worstDay['ETH-PERP'], tick: '0.01' })!;
    expect([wideBtc, wideEth]).toEqual(['89.5', '89']);
    const withUnshrunk = pressed(pressed(tight, { do: 'protect', market: 'BTC-PERP', stop: wideBtc, target: 'keep' }), {
      do: 'protect',
      market: 'ETH-PERP',
      stop: wideEth,
      target: 'keep',
    });
    expect(walkOf(ownOf(withUnshrunk), worstDay)).toMatchObject({
      is: 'not yet',
      line: expect.stringMatching(/^If BTC and ETH leap against you together/),
    });

    // Common-factor shrunk wide stops hold together and are wider than the old 5% walk / 3% shield stops.
    const before = walkOf(ownOf(tight), worstDay);
    const lightStops = testedStopsOf(ownOf(tight), worstDay);
    expect(before.stops).toEqual(lightStops);
    const btc1 = before.stops?.['BTC-PERP'];
    const eth1 = before.stops?.['ETH-PERP'];
    expect(btc1).toBeDefined();
    expect(eth1).toBeDefined();
    expect(Number(btc1)).toBeGreaterThanOrEqual(Number(wideBtc));
    expect(Number(btc1)).toBeLessThan(95);
    expect(Number(eth1)).toBeGreaterThanOrEqual(Number(wideEth));
    expect(Number(eth1)).toBeLessThan(95);

    // Order A: set BTC first -> ETH's updated offer is still right -> set ETH -> judge says 'go'.
    const afterBtc = pressed(tight, { do: 'protect', market: 'BTC-PERP', stop: btc1!, target: 'keep' });
    const midA = walkOf(ownOf(afterBtc), worstDay);
    expect(midA.is).toBe('not yet');
    expect(midA.stops).toEqual(testedStopsOf(ownOf(afterBtc), worstDay));
    const eth2 = midA.stops?.['ETH-PERP'];
    expect(eth2).toBeDefined();
    expect(Number(eth2)).toBeGreaterThanOrEqual(Number(wideEth));
    expect(Number(eth2)).toBeLessThan(95);
    expect(walkOf(ownOf(pressed(afterBtc, { do: 'protect', market: 'ETH-PERP', stop: eth2!, target: 'keep' })), worstDay).is).toBe('go');

    // Order B: set ETH first -> BTC's updated offer is still right -> set BTC -> judge says 'go'.
    const afterEth = pressed(tight, { do: 'protect', market: 'ETH-PERP', stop: eth1!, target: 'keep' });
    const midB = walkOf(ownOf(afterEth), worstDay);
    expect(midB.is).toBe('not yet');
    expect(midB.stops).toEqual(testedStopsOf(ownOf(afterEth), worstDay));
    const btc2 = midB.stops?.['BTC-PERP'];
    expect(btc2).toBeDefined();
    expect(Number(btc2)).toBeGreaterThanOrEqual(Number(wideBtc));
    expect(Number(btc2)).toBeLessThan(95);
    const both = pressed(afterEth, { do: 'protect', market: 'BTC-PERP', stop: btc2!, target: 'keep' });
    expect(walkOf(ownOf(both), worstDay).is).toBe('go');

    // Catches: stops that take all of the money, so that the next small trade, with a stop of its own, makes a "no" of it with nothing to press.
    both.held = [...both.held, held({ id: 'DOGE', size: 0.1, mark: 100, entry: 100 })];
    expect(walkOf(ownOf(pressed(both, { do: 'protect', market: 'DOGE-PERP', stop: '98', target: 'keep' })), worstDay).is).toBe('go');

    // 2. Plenty of shared cash ($60 on $200): both get their full unshrunk wide stops and the judge says 'go'.
    const roomy = pair(60);
    const full = walkOf(ownOf(roomy), worstDay);
    expect(full.stops).toEqual({ 'BTC-PERP': '89.5', 'ETH-PERP': '89' });
    const bothFull = pressed(pressed(roomy, { do: 'protect', market: 'BTC-PERP', stop: '89.5', target: 'keep' }), {
      do: 'protect',
      market: 'ETH-PERP',
      stop: '89',
      target: 'keep',
    });
    expect(walkOf(ownOf(bothFull), worstDay).is).toBe('go');

    // 3. No stop set holds in a 10% crash ($18 on $200): no wide override is claimed so today's proposal stays.
    const maxed = pair(18);
    expect(walkOf(ownOf(maxed), worstDay).stops).toBeUndefined();
    expect(testedStopsOf(ownOf(maxed), worstDay)).toEqual({});
  });

  // Catches: "Am I safe?" saying "No" when every trade has a stop and offering nothing to press.
  it('pulls shared-money stops closer with the new loss until the judge says yes, leaving tighter stops alone', () => {
    // BTC (stop 10% away), ETH (stop 11% away), and a small DOGE trade (tight 2% stop) on shared money ($38):
    // each stop holds alone, yet together BTC + ETH + DOGE exceed the pot.
    const x = new Exchange('person');
    x.hours = 24;
    x.cash[''] = 38;
    x.held = [
      held({ id: 'BTC', size: 1, mark: 100, entry: 100 }),
      held({ id: 'ETH', size: 1, mark: 100, entry: 100 }),
      held({ id: 'DOGE', size: 0.2, mark: 100, entry: 100 }),
    ];
    x.stops = [stop(90, { id: 'BTC' }), stop(89, { id: 'ETH' }), stop(98, { id: 'DOGE' })];

    const first = walkOf(ownOf(x));
    expect(first.is).toBe('not yet');
    expect(first.line).toMatch(/^If BTC, ETH and DOGE leap against you together/);
    expect(first.fix).toMatchObject({ do: 'protect', target: 'keep' });
    expect(first.fixLoss).toBeDefined();
    expect(Number(first.fixLoss)).toBeGreaterThan(0);
    expect(first.fixLossCount).toBe(3);
    // Water-filling pulls BTC & ETH closer and leaves DOGE's already-tight 2% stop untouched.
    expect(first.tighten?.map((s) => s.market).sort()).toEqual(['BTC-PERP', 'ETH-PERP']);

    // Applying the offered stops one by one never moves the first trade twice, keeps the second stop at or within 1 tick of its promised price, and ends in 'go'.
    const firstFix = first.fix as Extract<typeof first.fix, { do: 'protect' }>;
    const afterOne = pressed(x, firstFix);
    const second = walkOf(ownOf(afterOne));
    expect(second.is).toBe('not yet');
    expect(second.fix?.do).toBe('protect');
    const promisedSecond = first.tighten!.find((s) => s.market !== firstFix.market)!;
    expect(second.tighten?.map((s) => s.market)).toEqual([promisedSecond.market]);
    expect(second.fixLossCount).toBe(3);
    expect(second.fix).toMatchObject({ do: 'protect', market: promisedSecond.market, target: 'keep' });
    const secondStop = Number((second.fix as Extract<typeof second.fix, { do: 'protect' }>).stop);
    expect(Math.abs(secondStop - Number(promisedSecond.stop))).toBeLessThanOrEqual(0.002);

    const afterBoth = pressed(afterOne, second.fix!);
    expect(walkOf(ownOf(afterBoth)).is).toBe('go');
  });

  // Catches: a button whose stop and loss jump by a whole step ("new loss $2,691", then "$2,533") while the price moved by next to nothing.
  it('keeps the stop it offered while that one still does its job, and only then', () => {
    const at = (cash: number): Exchange => {
      const x = long([stop(82)]);
      x.cash[''] = cash;
      return x;
    };
    const closer = (x: Exchange, was?: Parameters<typeof walkOf>[2]) => {
      const walk = walkOf(ownOf(x), null, was);
      if (walk.fix?.do !== 'protect') throw new Error('no closer stop');
      return { fix: walk.fix, stop: Number(walk.fix.stop), loss: Number(walk.fixLoss) };
    };
    // Two amounts a cent apart, with a whole step between their stops.
    const steps = Array.from({ length: 400 }, (_, i) => Math.round((16 - i * 0.01) * 100) / 100);
    let before = Infinity;
    const edge = steps.findIndex((cash) => {
      const { stop } = closer(at(cash));
      const leaps = stop - before > 0.5;
      before = stop;
      return leaps;
    });
    expect(edge).toBeGreaterThan(0);
    const [more, less] = [at(steps[edge - 1]!), at(steps[edge]!)];
    const [wide, near] = [closer(more), closer(less)];
    expect(wide.loss - near.loss).toBeGreaterThan(0.5);

    // The nearer one holds on both sides, so it stays. Its loss is counted for the stop that is offered.
    expect(closer(more, near.fix)).toEqual(near);
    // The wider one doesn't hold any more: what repairs nothing isn't offered.
    expect(closer(less, wide.fix)).toEqual(near);
    // One from another market, from far away or from the other side of the price is no offer for this trade.
    for (const was of [
      { ...near.fix, market: 'ETH-PERP' },
      { ...near.fix, stop: '99.4' },
      { ...near.fix, stop: '104' },
    ])
      expect(closer(more, was)).toEqual(wide);
  });

  // Catches: all stops set, no set of stops (even 0.5%) can hold in a crash, leaving the person with nothing to press.
  it('says moving stops closer is not enough and offers shrinking the heaviest trade when no stop set can hold', () => {
    // 1. Together-unfixable: $19 cash backing BTC (size 1, $100) and ETH (size 1.2, $120 — heaviest), both with 1% stops.
    // Each holds alone (~$11 and ~$13 < $19), yet even at 0.5% stops together (~$23 > $19) they cannot hold.
    const togetherX = new Exchange('person');
    togetherX.hours = 24;
    togetherX.cash[''] = 19;
    togetherX.held = [held({ id: 'BTC', size: 1, mark: 100, entry: 100 }), held({ id: 'ETH', size: 1.2, mark: 100, entry: 100 })];
    togetherX.stops = [stop(99, { id: 'BTC' }), stop(99, { id: 'ETH' })];

    const togetherFirst = walkOf(ownOf(togetherX));
    expect(togetherFirst.is).toBe('not yet');
    expect(togetherFirst.line).toMatch(/^If BTC and ETH leap against you together/);
    expect(togetherFirst.line).toContain('Moving the stop losses closer isn’t enough.');
    expect(togetherFirst.fix).toMatchObject({ do: 'close', market: 'ETH-PERP', kind: 'market' });
    const togetherShare = Number((togetherFirst.fix as Extract<typeof togetherFirst.fix, { do: 'close' }>).share);
    expect(togetherShare).toBeGreaterThan(0);
    expect(togetherShare).toBeLessThanOrEqual(1);
    expect(walkOf(ownOf(pressed(togetherX, togetherFirst.fix!))).is).toBe('go');

    // 2. Late-stop unfixable: $16 cash backing ETH (size 1.5, $150 — heaviest) and BTC (size 0.5, $50), both with 1% stops.
    // ETH alone fails in a 10% crash and no stop price can hold -> says so and offers shrinking ETH to 'go'.
    const lateX = new Exchange('person');
    lateX.hours = 24;
    lateX.cash[''] = 16;
    lateX.held = [held({ id: 'BTC', size: 0.5, mark: 100, entry: 100 }), held({ id: 'ETH', size: 1.5, mark: 100, entry: 100 })];
    lateX.stops = [stop(99, { id: 'BTC' }), stop(99, { id: 'ETH' })];

    const lateFirst = walkOf(ownOf(lateX));
    expect(lateFirst.is).toBe('not yet');
    expect(lateFirst.line).toContain('Moving the stop losses closer isn’t enough.');
    expect(lateFirst.fix).toMatchObject({ do: 'close', market: 'ETH-PERP', kind: 'market' });
    expect(walkOf(ownOf(pressed(lateX, lateFirst.fix!))).is).toBe('go');
  });

  // Catches: "comes too late" about the stop we have just offered, which stands before the forced close of now (intafaced#19068).
  it('says what is true of a stop just before the forced close, and what an isolated trade can cost at worst', () => {
    const x = new Exchange('person');
    x.hours = 24;
    x.cash[''] = 5000;
    x.held = [
      held({
        id: 'ETH',
        size: 0.1268,
        mark: 1568,
        entry: 1568,
        leverage: 20,
        shared: false,
        own: 9.94,
        book: Array.from({ length: 20 }, (_, i) => [1567.9 - i * 0.1, 50] as const),
      }),
    ];
    x.stops = [stop(1528.9, { id: 'ETH' })];
    expect(walkOf(ownOf(x))).toMatchObject({
      is: 'not yet',
      line: 'The ETH stop loss is only just ahead of the forced close, and a day of fees can put the forced close first. At worst you lose the $9.94 set aside for it.',
      fix: { do: 'close', market: 'ETH-PERP' },
    });
    // The exchange closes this one at about 1,520: a stop below that really is too late.
    x.stops = [stop(1510, { id: 'ETH' })];
    expect(walkOf(ownOf(x)).line).toContain('The ETH stop loss comes too late. The exchange closes you first.');
  });

  // Catches: "The ETH stop loss holds until 0.1% past its price." as all somebody hears after they set the stop we offered.
  it('says of a stop that may fill too late in a crash what happens then, and what it costs at worst', () => {
    const x = new Exchange('person');
    x.hours = 24;
    x.cash[''] = 9200;
    x.held = [
      held({
        id: 'ETH',
        size: 0.1264,
        mark: 1572.1,
        entry: 1573.7,
        leverage: 20,
        shared: false,
        own: 9.86,
        book: Array.from({ length: 20 }, (_, i) => [1572 - i * 0.1, 50] as const),
      }),
    ];
    x.stops = [stop(1541.6, { id: 'ETH' })];
    expect(walkOf(ownOf(x))).toMatchObject({
      is: 'not yet',
      line: expect.stringMatching(
        /^In a crash the exchange can close the ETH trade before its stop loss does\. The stop loss holds until \d\.\d% past its price\. At worst you lose the \$\d+\.\d\d set aside for it\.$/,
      ),
    });
  });

  // Catches: "Not yet" over a stop for a part, without how much is open or with a repair that repairs nothing.
  it('says how much of a trade its stop covers, and after the same stop for all of it you can go', () => {
    const x = long([stop(95, { size: 0.06, whole: false })]);
    const first = walkOf(ownOf(x));
    expect(first).toMatchObject({
      is: 'not yet',
      line: 'The BTC stop loss covers only 0.06 of 1.',
      fix: { do: 'protect', market: 'BTC-PERP', stop: '95' },
    });
    expect(walkOf(ownOf(pressed(x, first.fix!))).is).toBe('go');
  });

  it('is a yes on the practice exchange, which lends nothing, unless a market there is full; elsewhere those stay unknown', () => {
    const safe = long([stop(95)]);
    const market = (size: string, capSize: string | null) =>
      [{ symbol: 'BTC-PERP', openInterest: { known: true, value: { size, capSize } } }] as const;
    const on = (practice: boolean, markets: Parameters<typeof untold>[1], owed: string | null = '0') =>
      walkOf(ownOf(safe, untold(practice, markets, owed)));
    expect(on(true, market('9.9', '10')).is).toBe('go');
    expect(on(true, market('9.9', null)).is).toBe('go');
    expect(on(true, [{ symbol: 'BTC-PERP', openInterest: { known: false } }]).is).toBe('go');
    expect(on(true, market('10', '10'))).toMatchObject({ is: 'cant tell', line: expect.stringContaining('BTC is full') });
    for (const unread of [null, [{ symbol: 'BTC-PERP' }]]) expect(on(true, unread).is).toBe('cant tell');
    expect(on(false, market('1', '10')).is).toBe('cant tell');
    // Catches: "You can go" beside a loan whose coins can be sold overnight.
    expect(on(true, market('9.9', '10'), '6000')).toMatchObject({
      is: 'cant tell',
      line: expect.stringContaining('a loan on this account'),
    });
    expect(on(true, market('9.9', '10'), null)).toMatchObject({
      is: 'cant tell',
      line: expect.stringContaining('whether there is a loan'),
    });
  });

  // Catches: a person on practice money who holds a stock with a stop and is never told that they can go.
  it('is a yes on the practice exchange with a stock too, whose market doesn’t say there which money backs it', () => {
    const id = 'xyz:NVDA';
    const x = new Exchange('one for all');
    x.hours = 24;
    x.cash.USDC = 20;
    x.held = [held({ id, shared: false, own: 20 })];
    x.stops = [stop(95, { id })];
    const all = ownOf(x);
    const own = { ...all, markets: all.markets.map((one) => ({ ...one, marginAccount: { known: false } as const })) };
    const open = [{ symbol: `${id}-PERP`, openInterest: { known: true, value: { size: '1', capSize: null } } }] as const;
    expect(walkOf({ ...own, ...untold(true, open, '0') }).is).toBe('go');
    expect(walkOf(own)).toMatchObject({ is: 'cant tell', line: 'I couldn’t read the margin rules of NVDA.' });
  });

  // Catches: a losing account on play money judged by its balance, which leaves the loss out there, so it reads as safer than it is. Both are
  // plain decimals, so types miss it.
  it('takes what the account is worth for the money behind it, whether or not the balance holds the open result', () => {
    const at = NOW;
    const rows = (total: string) => ({ value: [{ asset: 'USDC', total }], at });
    const now = (more: object) => ({ value: { asset: 'USDC', ...more } as never, at });
    expect(sharedDollars(now({ equity: '9900' }), rows('10000'))).toEqual({ total: '9900', at });
    expect(sharedDollars(now({ equity: '500', whole: { known: true, value: '9900' } }), rows('9900'))).toEqual({ total: '9900', at });
    expect(sharedDollars(now({ equity: '500', whole: { known: false } }), rows('9900'))).toEqual({ total: '9900', at });
    expect(sharedDollars({ missing: 'unread', why: '' }, rows('10000'))).toBeNull();
  });

  // Catches: "You can go" while the exchange goes on buying, and an unread list taken for an empty one.
  it('is no yes while an order is worked off in pieces, and tells an unread list from an empty one', () => {
    const buys = {
      id: '7',
      market: 'BTC-PERP',
      side: 'buy',
      size: '0.5',
      filled: '0.1',
      closesOnly: false,
      ends: NOW,
      startsAt: null,
    } as const;
    const on = (pieces: Parameters<typeof workedOff>[0]) =>
      walkOf(ownOf(long([stop(95)]), { sliced: workedOff(pieces, { is: 'known', value: [], at: NOW }) }));
    expect(on([])).toMatchObject({ is: 'go' });
    expect(on([buys])).toMatchObject({ is: 'not yet', line: expect.stringContaining('still being worked in BTC') });
    expect(on([{ ...buys, closesOnly: true }])).toMatchObject({ is: 'go' });
    expect(on(null)).toMatchObject({ is: 'cant tell' });
  });

  // Catches: "You can go" on the practice exchange while our own service still buys most of a large order, beside a stop that covers only what filled.
  it('is no yes while a spread of theirs still buys, and is one again once they paused it', () => {
    const row = { id: 's', symbol: 'BTC-PERP', side: 'buy', totalQty: '20', filled: '4', status: 'active', paused: false } as Spread;
    const on = (ours: Parameters<typeof workedOff>[1]) => walkOf(ownOf(long([stop(95)]), { sliced: workedOff([], ours) }));
    const at = (more: Partial<Spread>) => on({ is: 'known', value: [{ ...row, ...more }], at: NOW });
    const buys = { is: 'not yet', line: expect.stringContaining('still being worked in BTC') };
    expect(at({})).toMatchObject(buys);
    expect(on({ is: 'old', value: [row], at: NOW })).toMatchObject(buys);
    expect(at({ paused: true })).toMatchObject({ is: 'go' });
    // A piece that left before the pause can still fill.
    expect(at({ paused: true, status: 'sending' })).toMatchObject(buys);
    expect(at({ status: 'completed', filled: '20' })).toMatchObject({ is: 'go' });
    expect(on({ is: 'unknown', why: '' })).toMatchObject({ is: 'cant tell', line: expect.stringContaining('piece by piece') });
  });

  it.each<[string, Partial<Own>, RegExp]>([
    ['the newest read of the positions, orders or money failed', { at: null }, /can’t see the account/],
    ['it is older than a minute', { at: NOW - 61_000 }, /can’t see the account/],
    ['the prices are old', { pricedAt: null }, /BTC price is old/],
    ['the book wasn’t read', { book: () => null }, /order book of BTC/],
    [
      'the lines we see don’t hold the position',
      { book: () => ({ bids: [{ price: '99.9', size: '0.5' }], asks: [], at: NOW }) },
      /order book of BTC/,
    ],
    ['the kind of margin wasn’t read', { how: null }, /counts its margin/],
    ['the money behind it wasn’t read', { crossEquity: null }, /money behind your BTC position/],
    ['the programs weren’t read', { programs: null }, /which programs/],
    ['a program somebody else holds may trade', { programs: [{ address: '0xA', name: 'x', validUntil: null }] }, /1 program may trade/],
    ['the sub-accounts weren’t read', { subAccountsInUse: null }, /sub-accounts/],
    ['the loans weren’t read', { loans: null }, /loan/],
    ['the full markets weren’t read', { full: null }, /markets are full/],
    ['the orders worked off in pieces weren’t read', { sliced: null }, /piece by piece/],
    ['the last order has no answer', { silent: () => true }, /last BTC order isn’t confirmed/],
    ['it isn’t listed', { markets: [] }, /isn’t a market I know/],
  ])('can’t tell when %s', (_name, more, words) => {
    const safe = long([stop(95)]);
    expect(walkOf(ownOf(safe)).is).toBe('go');
    expect(walkOf(ownOf(safe, more))).toEqual({
      is: 'cant tell',
      words: 'I can’t tell',
      line: expect.stringMatching(words),
      fix: null,
    });
  });

  // Catches: "BTC isn’t a market I know" on Home beside an open BTC trade, because the person's own fee hadn't come (issue #22515).
  it.each([
    ['takerFeeBps', 'I couldn’t read your fee on BTC.'],
    ['marginTiers', 'I couldn’t read the margin rules of BTC.'],
  ] as const)('never calls a market unknown that is listed: %s is unread', (part, line) => {
    const own = ownOf(long([stop(95)]));
    const markets = own.markets.map((one) => ({ ...one, [part]: { known: false } as const }));
    expect(walkOf({ ...own, markets })).toMatchObject({ is: 'cant tell', line, soon: true });
  });

  it('knows the programs INTAFACED holds for this person', () => {
    const programs = [{ address: '0xAB', name: 'ours', validUntil: null }];
    expect(walkOf(ownOf(long([stop(95)]), { programs, ours: new Set(['0xab']) })).is).toBe('go');
  });

  // Catches: "I can't tell. 3 programs may trade this account." beside "You can leave it alone", for somebody who trades from three browsers of
  // their own (seen on the beta).
  it('takes the person’s other browsers for their own, and counts only what is left', () => {
    const none = { ok: false } as const;
    const session = { ok: true, data: { current: { agentAddress: '0xAA' }, elsewhere: [{ agentAddress: '0xBB' }, {}] } } as const;
    const ours = new Set(ownKeys(none, none, session));
    const programs = ['0xaa', '0xBb'].map((address) => ({ address, name: 'x', validUntil: null }));
    const safe = long([stop(95)]);
    expect(walkOf(ownOf(safe, { programs, ours })).is).toBe('go');
    const bot = { address: '0xCC', name: 'bot', validUntil: null };
    expect(walkOf(ownOf(safe, { programs: [...programs, bot], ours }))).toMatchObject({
      is: 'cant tell',
      line: expect.stringMatching(/^1 program may trade this account/),
    });
  });

  // Catches: "1 program may trade this account. I can't know what it does" on the phone of two new people, seconds after they had allowed INTAFACED.
  it('knows a key it was allowed while it looked, and still names one that is somebody else’s', async () => {
    const [mine, bot] = ['0xAA', '0xCC'].map((address) => ({ address, name: 'x', validUntil: null })) as [Program, Program];
    let allowed: readonly string[] = [];
    const exchange = (there: readonly Program[]) =>
      Promise.resolve().then(() => {
        allowed = ['0xaa'];
        return there;
      });
    const judged = async (there: readonly Program[], keys: () => Promise<readonly string[]>) => {
      const programs = await marked(await exchange(there), keys),
        ours = new Set(programs.flatMap((one) => (one.ours ? [one.address.toLowerCase()] : [])));
      return walkOf(ownOf(long([stop(95)]), { programs, ours }));
    };
    const keys = async () => allowed;
    expect((await judged([mine], keys)).is).toBe('go');
    const named = { is: 'cant tell', line: expect.stringMatching(/^1 program may trade this account/) };
    expect(await judged([mine, bot], keys)).toMatchObject(named);
    // Our own list can't be read: then nobody knows whose it is.
    expect(await judged([mine], async () => [])).toMatchObject(named);
  });

  it('offers no press while the market takes none, or its last order has no answer', () => {
    expect(walkOf(ownOf(long(), { closed: () => 'Trading is paused.' })).fix).toBeNull();
    expect(walkOf(ownOf(long(), { silent: () => true }))).toMatchObject({ is: 'not yet', fix: null });
  });

  it('says nothing about a stop where the money behind it is on a list we don’t read', () => {
    const x = long();
    x.cash['xyz'] = 20;
    x.held = [held({ id: 'xyz:NVDA' })];
    x.stops = [stop(95, { id: 'xyz:NVDA' })];
    expect(x.ask().is).toBe('go');
    expect(walkOf(ownOf(x))).toMatchObject({ is: 'cant tell', line: 'I couldn’t read the money behind your NVDA position.' });
    // Without its stop that is a no, whatever stands behind it, and what it would cost is not known.
    x.stops = [];
    expect(walkOf(ownOf(x))).toEqual({
      is: 'not yet',
      words: 'Not yet',
      line: 'Your NVDA trade has no stop loss on drops. What a bad move would cost can’t be read right now.',
      fix: null,
      bare: ['xyz:NVDA-PERP'],
    });
  });

  it('a stop that belongs to an entry which hasn’t filled protects nothing', () => {
    const own = ownOf(long([stop(95)]));
    const waits = { ...own, orders: own.orders.map((one) => ({ ...one, waitsForEntry: true })) };
    expect(walkOf(waits)).toMatchObject({ is: 'not yet', line: 'Your BTC trade has no stop loss; a 10% drop would cost $10.' });
  });

  // Catches: "BTC has no stop" with an offer to set another one, while the exchange still sells the rest of the one that fired.
  it('is no yes while a stop that fired still sells its rest, and says today’s words once that is gone', () => {
    const own = ownOf(long([stop(95)]));
    const half = own.orders.map((one) => {
      const [all, part] = [BigInt(one.amount) * 2n, one.amount];
      return {
        ...one,
        status: 'partially_filled',
        amount: String(all),
        filled: part,
        trigger: { ...one.trigger!, state: 'triggered' },
      } as const;
    });
    expect(walkOf({ ...own, orders: half })).toMatchObject({
      is: 'not yet',
      line: expect.stringMatching(/^The stop loss on BTC fired, and \S+ is still being sold\. Nothing guarantees its price\.$/),
      fix: null,
    });
    const gone = half.map((one) => ({ ...one, status: 'cancelled' }) as const);
    expect(walkOf({ ...own, orders: gone })).toMatchObject({
      is: 'not yet',
      line: 'Your BTC trade has no stop loss; a 10% drop would cost $10.',
    });
  });

  it('a stop without a time counts as hanging on the smaller target beside it', () => {
    const own = ownOf(long([stop(95, { whole: false, size: 1, target: { at: 110, size: 0.4 } })]));
    expect(walkOf({ ...own, placedAt: new Map() }).is).toBe('not yet');
  });
});

/** The answer alone. A market that takes no order now gets the same one, and no repair is worked out that nobody reads here. */
const isOf = (own: Own) => walkOf({ ...own, closed: () => 'TEST' }).is;
/**
 * Whether it is a yes, for the search of accounts that get one. A book only ever adds a doubt, or a size its market takes, and that size
 * counts for nobody who gets a yes: so what is missing without the books is missing with them, and nobody has to read them for that.
 */
const goes = (own: Own) => isOf({ ...own, book: () => null }) !== 'not yet' && isOf(own) === 'go';

/** Shared positions on a list somebody else runs stand on money our reading doesn't show, unless the account shares all of it. */
const readable = (x: Exchange) => x.shares || x.held.every(({ id, shared }) => !shared || !id.includes(':'));

// Catches: money offered to leave trading after which "Can I walk away?" says no.
describe.each(['person', 'one for all'] as const)('what leaves trading, %s', (kind) => {
  it('is never called fine where the check of the account without it says no', { timeout: 60_000 }, () => {
    const seen = { yes: 0, no: 0 };
    for (let done = 0, tried = 0; done < 40 && tried < 4_000; tried += 1) {
      const x = random(kind);
      if (!readable(x) || x.held.length === 0) continue;
      const own = ownOf(x);
      if (!goes(own)) continue;
      done += 1;
      const pot = x.pot(x.held[0]!.id);
      for (const share of [0.02, 0.2, 0.6, 1]) {
        const out = Math.max(0, (x.cash[pot] ?? 0) * share);
        const [y, fine] = [x.copy(), goesWithout(own, out.toFixed(6))];
        y.cash[pot] = (y.cash[pot] ?? 0) - Number(out.toFixed(6));
        if (fine) expect(isOf(ownOf(y))).not.toBe('not yet');
        seen[fine ? 'yes' : 'no'] += 1;
      }
    }
    expect(seen.yes).toBeGreaterThan(5);
    expect(seen.no).toBeGreaterThan(5);
  });
});

// Catches: a second set of rules growing here, so that the night says "Not yet" and the desk says "You can go" about the same account.
describe.each(['person', 'one for all'] as const)('the same made-up accounts, %s', (kind) => {
  it('get the same answer here as in the night, and a repair takes its reason away', { timeout: 60_000 }, () => {
    const seen = { go: 0, 'not yet': 0, 'cant tell': 0 };
    let repaired = 0;
    for (let done = 0; done < 60;) {
      const any = random(kind);
      // its money, all that `edge` changes, has no part in this
      if (!readable(any)) continue;
      any.hours = 24;
      const x = done % 2 === 0 ? (edge(any, asksYes) ?? any) : any;
      if (x.forced().length > 0) continue;
      done += 1;
      const night = x.ask();
      const walk = walkOf(ownOf(x));
      expect(walk.is, JSON.stringify(x)).toBe(asked(night));
      seen[walk.is] += 1;
      if (walk.fix === null) continue;
      repaired += 1;
      const then = pressed(x, walk.fix).ask();
      expect(
        then.why.map(({ id }) => id),
        JSON.stringify({ x, fix: walk.fix }),
      ).not.toContain(night.why[0]!.id);
    }
    expect(Math.min(seen.go, seen['not yet'], repaired), JSON.stringify({ seen, repaired })).toBeGreaterThan(5);
  });
});

// Catches: a list of orders that never came read as "no orders", which would make a yes out of a failure.
describe('our own reading of it', () => {
  const ME = '0xme';
  const NO_END = { known: false, none: true };
  it('is none while the orders are missing, and old once their newest read failed', async () => {
    const { read, owner } = await import('../services');
    const { ownListing } = await import('../account');
    const { quotes } = await import('../market');
    const { reading } = await import('./own');
    const { overTime } = await import('../orders/over-time');
    const none = async () => ({ ok: false, reason: 'error', message: 'TEST' }) as const;
    const at = NOW - 1_000;
    const good = (value: unknown) => ({ data: { value }, failure: null, at });
    const bad = { data: null, failure: { ok: false, reason: 'error', message: 'TEST' }, at: 0 };
    const says = new Map<Store<unknown>, unknown>([
      [owner, { address: ME, unknown: false }],
      [ownListing, { value: [], at }],
      [quotes, { is: 'known', value: {}, at }],
      [overTime, { is: 'known', value: [], at }],
    ]);
    const put = (key: string, answer: unknown) => says.set(read(`${key}:${ME}`, none, 1e9), answer);
    says.set(read(`p:${ME}:true`, none, 1e9), good([]));
    put('b', good([]));
    put('risk-mode', good({ mode: 'standard' }));
    put('next-placed', good([]));
    put('next-programs', good([]));
    put('next-sub-accounts-used', good([]));
    put('perps-account-summary', good({ crossAvailable: { known: true, value: '19' }, maintenanceMargin: '1' }));
    const get = (<T>(one: Store<T>) => (says.has(one) ? says.get(one) : one.read())) as Parameters<typeof reading>[0];
    const about = { closed: () => null, silent: () => false, now: NOW };

    put('o', good([]));
    expect(reading(get, about)).toMatchObject({ at, orders: [], crossEquity: '20', subAccountsInUse: 0, programs: [] });
    put('o', { ...good([]), failure: bad.failure });
    expect(reading(get, about)).toMatchObject({ at: null });
    put('o', bad);
    expect(reading(get, about)).toBeNull();
    // "ETH isn’t a market I know", to somebody who holds ETH while the list of markets doesn’t come (seen on the beta).
    put('o', good([]));
    for (const missing of ['loading', 'unread'] as const) {
      says.set(ownListing, { missing, why: 'TEST' });
      expect(reading(get, about), missing).toBeNull();
    }
  });

  // Catches: the trade judged before the person's own fee came, which named BTC as unknown after each reload of Home (issue #22515).
  it('waits for the person’s own fee where a market they hold hangs on it, and goes on once it can’t be read', async () => {
    const { read, owner } = await import('../services');
    const { ownListing } = await import('../account');
    const { reading } = await import('./own');
    const { overTime } = await import('../orders/over-time');
    const none = async () => ({ ok: false, reason: 'error', message: 'TEST' }) as const;
    const good = (value: unknown) => ({ data: { value }, failure: null, at: NOW });
    const listed = (known: boolean) => ({ value: [{ symbol: 'BTC-PERP', takerFeeBps: { known, value: '4.5' } }], at: NOW });
    const says = new Map<Store<unknown>, unknown>([
      [owner, { address: ME, unknown: false }],
      [ownListing, listed(false)],
      [overTime, { is: 'known', value: [], at: NOW }],
    ]);
    const put = (key: string, answer: unknown) => says.set(read(key, none, 1e9), answer);
    for (const one of ['b', 'o', 'next-placed', 'next-programs', 'next-protections', 'next-sub-accounts-used'])
      put(`${one}:${ME}`, good([]));
    put(`risk-mode:${ME}`, good({ mode: 'standard' }));
    put(`perps-account-summary:${ME}`, good({ crossAvailable: { known: true, value: '19' }, maintenanceMargin: '1' }));
    put(`p:${ME}:true`, good([{ symbol: 'BTC-PERP', side: 'long', size: '1', liquidationPrice: NO_END }]));
    put('next-held-book:BTC-PERP', good({ bids: [{ price: '100', amount: '5' }], asks: [] }));
    const get = (<T>(one: Store<T>) => (says.has(one) ? says.get(one) : one.read())) as Parameters<typeof reading>[0];
    const now = () => reading(get, { closed: () => null, silent: () => false, now: NOW });
    const fee = (answer: unknown) => put(`next-fee-tier:${ME}`, answer);

    fee({ data: null, failure: null, at: 0 });
    expect(now()).toBeNull();
    // a market that says its fee itself waits for nothing
    says.set(ownListing, listed(true));
    expect(now()).not.toBeNull();
    says.set(ownListing, listed(false));
    fee({ data: null, failure: { ok: false, reason: 'error', message: 'TEST' }, at: 0 });
    expect(now()).not.toBeNull();
  });

  // Catches: "I haven’t seen the order book of BTC yet." of a long of 50 BTC with its stop, while the nearest lines held 30 and the market behind them
  // more than a thousand (seen on the beta).
  it('looks behind the nearest lines for a position they don’t hold, and never counts a line twice', async () => {
    const { read, owner } = await import('../services');
    const { ownListing } = await import('../account');
    const { reading } = await import('./own');
    const { overTime } = await import('../orders/over-time');
    const none = async () => ({ ok: false, reason: 'error', message: 'TEST' }) as const;
    const good = (value: unknown) => ({ data: { value }, failure: null, at: NOW });
    const line = ([price, amount]: readonly [string, string]) => ({ price, amount });
    const says = new Map<Store<unknown>, unknown>([
      [owner, { address: ME, unknown: false }],
      [ownListing, { value: [], at: NOW }],
      [overTime, { is: 'known', value: [], at: NOW }],
    ]);
    const put = (key: string, answer: unknown) => says.set(read(key, none, 1e9), answer);
    for (const one of ['b', 'o', 'next-placed', 'next-programs', 'next-protections']) put(`${one}:${ME}`, good([]));
    put(`risk-mode:${ME}`, good({ mode: 'standard' }));
    put(`next-sub-accounts-used:${ME}`, good([]));
    put(`perps-account-summary:${ME}`, good({ crossAvailable: { known: true, value: '19' }, maintenanceMargin: '1' }));
    const near = { bids: [line(['48877', '20']), line(['48858', '10'])], asks: [line(['48878', '5'])] };
    put('next-held-book:BTC-PERP', good(near));
    const asked = new Set<Store<unknown>>();
    const get = (<T>(one: Store<T>) => (asked.add(one), says.has(one) ? says.get(one) : one.read())) as Parameters<typeof reading>[0];
    const bids = (size: string) => {
      put(`p:${ME}:true`, good([{ symbol: 'BTC-PERP', side: 'long', size, liquidationPrice: NO_END }]));
      return reading(get, { closed: () => null, silent: () => false, now: NOW })
        ?.book('BTC-PERP')
        ?.bids.map((one) => [one.price, one.size]);
    };
    const wide = read('next-held-book-wide:BTC-PERP', none, 1e9) as Store<unknown>;
    const nearest = [
      ['48877', '20'],
      ['48858', '10'],
    ];
    expect(bids('30')).toEqual(nearest);
    expect(asked.has(wide)).toBe(false);
    // On its way, the answer waits for it. When it can't be read, what is near is all that is known.
    expect(bids('50')).toBeUndefined();
    says.set(wide, { data: null, failure: { ok: false, reason: 'error', message: 'TEST' }, at: 0 });
    expect(bids('50')).toEqual(nearest);
    // The step of 48,850 may hold a part of what stands at 48,858 already.
    says.set(wide, good({ bids: (['48870', '48860', '48850', '48840', '48830'] as const).map((price) => line([price, '60'])), asks: [] }));
    expect(bids('50')).toEqual([...nearest, ['48840', '60'], ['48830', '60']]);
    // Catches: "Am I safe?" of 421 BTC and 44,718 HYPE that named no stop for either, because even those lines didn't hold all the HYPE.
    const widest = read('next-held-book-widest:BTC-PERP', none, 1e9) as Store<unknown>;
    expect(asked.has(widest)).toBe(false);
    says.set(widest, good({ bids: (['48800', '48700', '48600'] as const).map((price) => line([price, '900'])), asks: [] }));
    expect(bids('500')).toEqual([...nearest, ['48840', '60'], ['48830', '60'], ['48700', '900'], ['48600', '900']]);
  });

  // Catches: "Not answered yet" for ten seconds with seven open trades: their books were asked only once everything else had come.
  it('asks for the book of each open trade while the rest is still on its way', async () => {
    const { read, owner } = await import('../services');
    const { reading } = await import('./own');
    const none = async () => ({ ok: false, reason: 'error', message: 'TEST' }) as const;
    const held = read(`p:${ME}:true`, none, 1e9);
    const book = read('next-held-book:BTC-PERP', none, 1e9);
    const asked = new Set<Store<unknown>>();
    const get = (<T>(one: Store<T>): unknown => {
      asked.add(one);
      if (one === (owner as Store<unknown>)) return { address: ME, unknown: false };
      return one === (held as Store<unknown>)
        ? { data: { value: [{ symbol: 'BTC-PERP', size: '1' }] }, failure: null, at: NOW }
        : one.read();
    }) as Parameters<typeof reading>[0];
    expect(reading(get, { closed: () => null, silent: () => false, now: NOW })).toBeNull();
    expect(asked.has(book)).toBe(true);
  });
});
