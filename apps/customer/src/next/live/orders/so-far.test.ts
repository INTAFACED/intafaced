import { describe, expect, it } from 'vitest';
import type { VenueFill, VenueFundingPayment, VenuePosition } from '../../../features/trade/plain';
import { dec, str } from './amounts';
import { aheadAt, atExit, atStop, atTarget, sinceAt, stopOf, wholeAhead } from '../../base/exits';
import { exitTold } from '../figures';
import { walked } from '../trades-of';
import type { Facts } from './facts';
import { previewInDollars } from './in-dollars';
import { judgeClose, judgeOpen, judgeProtect } from './rules';
import { evenAt, nearStep, soFar, stillOf, wayOutBps } from './so-far';

const at = (minute: number) => new Date(Date.parse('2026-12-23T10:00:00.000Z') + minute * 60_000).toISOString();
const fill = (
  minute: number,
  side: 'buy' | 'sell',
  amount: string,
  price: string,
  positionBefore: string,
  fee: string,
  realisedPnl = '0',
) =>
  ({
    symbol: 'X-PERP',
    side,
    amount,
    price,
    positionBefore,
    venueFee: fee,
    builderFee: '0',
    realisedPnl,
    filledAt: at(minute),
  }) as VenueFill;
const paid = (minute: number, amount: string) => ({ symbol: 'X-PERP', amount, periodAt: at(minute) }) as VenueFundingPayment;
const held = (side: 'long' | 'short', size: string, entryPrice = '100') =>
  ({ symbol: 'X-PERP', side, size, entryPrice, markPrice: '110', liquidationPrice: { known: false } }) as VenuePosition;
const BPS = 5_500_000_000_000_000_000n; // 5.5 in 10,000

/** 2 bought at 100, 0.50 of funding, 1 sold at 110, 0.10 of funding: 1 is still open. */
const FILLS = [fill(0, 'buy', '2', '100', '0', '0.11'), fill(70, 'sell', '1', '110', '2', '0.0605', '10')];
const PAID = [paid(60, '-0.5'), paid(120, '-0.1')];

// Catches: what was closed, or a fee, missing from "what does this trade cost me"; the types see only text.
describe('what a trade made so far', () => {
  it('counts what closed, every fee and the funding, and what the open part carries of them', () => {
    // 10 made, 0.11 + 0.0605 in fees, 0.60 in funding; of the first 0.61 half stays with what is open, and 0.10 comes after
    expect(soFar(held('long', '1'), FILLS, PAID)).toMatchObject({
      net: '9.2295',
      realised: '10',
      fees: '0.1705',
      funding: '0.6',
      carried: '0.405',
      parted: true,
    });
  });

  it('is the same whatever order the fills arrive in, also when two share a moment', () => {
    const same = [fill(0, 'buy', '1', '100', '0', '0.055'), fill(0, 'buy', '1', '100', '1', '0.055'), FILLS[1]!];
    expect(soFar(held('long', '1'), [...same].reverse(), [...PAID].reverse())?.net).toBe('9.2295');
  });

  it('begins again after a trade that ended, and shares the fee of a fill that turned it', () => {
    const before = [fill(-20, 'buy', '1', '90', '4', '9'), fill(-10, 'sell', '5', '95', '5', '9', '12')];
    expect(soFar(held('long', '1'), [...before, ...FILLS], PAID)?.net).toBe('9.2295');
    // 3 sold with 1 held: a third closed the long, two thirds of the 0.30 opened the short
    const turned = [fill(0, 'buy', '1', '100', '0', '7'), fill(5, 'sell', '3', '100', '1', '0.3')];
    expect(soFar(held('short', '2'), turned, [])).toMatchObject({ net: '-0.2', parted: false });
  });

  // Catches: a trade called their own though an order that came along with a copied account opened it. Such an order never carries our fee.
  it('says that a trade was sent from here only when the order that opened it carried our fee', () => {
    const [mine, theirs] = [{ ...fill(0, 'buy', '1', '100', '0', '0.05'), builderFee: '0.005' }, fill(0, 'buy', '1', '100', '0', '0.05')];
    const more = { ...fill(5, 'buy', '1', '100', '1', '0.05'), builderFee: '0.005' };
    expect(soFar(held('long', '1'), [mine], [])?.ours).toBe(true);
    expect(soFar(held('long', '1'), [theirs], [])?.ours).toBeUndefined();
    // adding to it later doesn't make it theirs
    expect(soFar(held('long', '2'), [theirs, more], [])?.ours).toBeUndefined();
  });

  // Catches a rounding remainder assigned to both the closed trade and the new position.
  it.each(['0.1', '-0.1', '0.000000000000000001'])('counts the reversal fee of %s exactly once', (fee) => {
    const fills = [fill(0, 'buy', '1', '100', '0', '0'), fill(5, 'sell', '3', '100', '1', fee)];
    const { ended, running } = walked(fills, []);
    const open = soFar(held('short', '2'), fills, []);
    expect(open?.fees).toBe(str(running[0]!.fees));
    expect(open?.carried).toBe(open?.fees);
    expect(ended[0]!.fees + dec(open!.fees)!).toBe(dec(fee));
  });

  it('is not known when its beginning, a fill in between or another size is all there is', () => {
    expect(soFar(held('long', '1'), FILLS.slice(1), PAID)).toBeNull();
    expect(soFar(held('long', '1'), [FILLS[0]!, fill(70, 'sell', '1', '110', '3', '0', '10')], PAID)).toBeNull();
    expect(soFar(held('long', '1.5'), FILLS, PAID)).toBeNull();
    expect(soFar(held('long', '1'), [FILLS[0]!, { ...FILLS[1]!, realisedPnl: null }], PAID)).toBeNull();
    expect(soFar(held('long', '1'), [], PAID)).toBeNull();
  });

  // Catches: non-dollar fees (such as HYPE) mixed into USDC open-position costs and net PnL.
  it('returns null when an open trade has a non-zero fee in a non-dollar asset', () => {
    const hypeOpen = [
      { ...FILLS[0]!, feeAsset: 'HYPE' },
      { ...FILLS[1]!, feeAsset: 'USDC' },
    ];
    const hypePart = [
      { ...FILLS[0]!, feeAsset: 'USDC' },
      { ...FILLS[1]!, feeAsset: 'HYPE' },
    ];
    const hypeRebate = [
      { ...FILLS[0]!, feeAsset: 'USDC' },
      { ...FILLS[1]!, venueFee: '-0.05', feeAsset: 'HYPE' },
    ];
    const hypeFlip = [
      { ...fill(0, 'buy', '1', '100', '0', '0.1'), feeAsset: 'USDC' },
      { ...fill(5, 'sell', '3', '100', '1', '0.3'), feeAsset: 'HYPE' },
    ];
    expect(soFar(held('long', '1'), hypeOpen, PAID)).toBeNull();
    expect(soFar(held('long', '1'), hypePart, PAID)).toBeNull();
    expect(soFar(held('long', '1'), hypeRebate, PAID)).toBeNull();
    expect(soFar(held('short', '2'), hypeFlip, [])).toBeNull();

    // USDC-PERP normalizes to USDC, a zero HYPE fee adds $0, and an earlier closed HYPE-fee trade does not taint a fresh USDC trade.
    const usdcPerp = FILLS.map((one) => ({ ...one, feeAsset: 'USDC-PERP' }));
    expect(soFar(held('long', '1'), usdcPerp, PAID)).toMatchObject({ net: '9.2295', fees: '0.1705' });
    const zeroHype = [
      { ...fill(0, 'buy', '2', '100', '0', '0'), feeAsset: 'HYPE' },
      { ...fill(70, 'sell', '1', '110', '2', '0.0605', '10'), feeAsset: 'USDC' },
    ];
    expect(soFar(held('long', '1'), zeroHype, PAID)).toMatchObject({ net: '9.3395', fees: '0.0605' });
    const afterPriorHype = [
      { ...fill(-10, 'buy', '1', '90', '0', '0.2'), feeAsset: 'HYPE' },
      { ...fill(0, 'sell', '1', '95', '1', '0.2', '5'), feeAsset: 'HYPE' },
      { ...FILLS[0]!, feeAsset: 'USDC' },
      { ...FILLS[1]!, feeAsset: 'USDC' },
    ];
    expect(soFar(held('long', '1'), afterPriorHype, PAID)).toMatchObject({ net: '9.2295', fees: '0.1705' });
  });

  it('indexes fills and funding once per array across multiple symbols and updates on fresh arrays', () => {
    const otherFills = [{ ...fill(0, 'buy', '3', '50', '0', '0.1'), symbol: 'Y-PERP' }, ...FILLS];
    const otherPaid = [{ ...paid(30, '-0.25'), symbol: 'Y-PERP' }, ...PAID];
    expect(soFar(held('long', '1'), otherFills, otherPaid)).toMatchObject({ net: '9.2295' });
    expect(soFar({ ...held('long', '3', '50'), symbol: 'Y-PERP' }, otherFills, otherPaid)).toMatchObject({
      net: '-0.35',
      fees: '0.1',
      funding: '0.25',
    });
    // Mark price change on the same fills/funding keeps exact result; fresh funding updates it.
    expect(soFar({ ...held('long', '1'), markPrice: '125' }, otherFills, otherPaid)).toMatchObject({ net: '9.2295' });
    const morePaid = [...otherPaid, paid(180, '-0.4')];
    expect(soFar(held('long', '1'), otherFills, morePaid)).toMatchObject({ net: '8.8295', funding: '1' });
  });

  // Catches: a price called break-even at which the trade still loses its fees, or one on the wrong side of the entry.
  it('breaks even past its entry, with both fees, its funding and what closed before', () => {
    const market = { symbol: 'X-PERP', tickSize: '0.1' } as Facts['market'];
    const [bought, sold] = [[fill(0, 'buy', '1', '100', '0', '0.045')], [fill(0, 'sell', '1', '100', '0', '0.045')]];
    const even = (side: 'long' | 'short', sum: ReturnType<typeof soFar>) => evenAt(held(side, '1'), sum!, market, BPS);
    // a long: (100 + 0.045) / 0.99945 = 100.10005, so 100.1 still loses and 100.2 is the first price that doesn't
    expect(even('long', soFar(held('long', '1'), bought, []))).toBe('100.2');
    // a short: (100 - 0.045) / 1.00055 = 99.90005, so it is 99.9
    expect(even('short', soFar(held('short', '1'), sold, []))).toBe('99.9');
    // 9.2295 ahead already: (100 - 9.2295) / 0.99945 = 90.82045
    expect(even('long', soFar(held('long', '1'), FILLS, PAID))).toBe('90.9');
    // so far ahead that no price above zero makes it lose
    expect(even('long', { ...soFar(held('long', '1'), FILLS, PAID)!, net: '150' })).toBeNull();
  });

  // Catches hourly funding counted on both sides of a reversal, or carried in full after a partial close.
  it('charges the hour to what was held before a simultaneous fill', () => {
    const opening = fill(0, 'buy', '2', '100', '0', '0');
    const hourly = [{ ...paid(60, '-2'), side: 'long' as const, size: '2' }];
    const flip = fill(60, 'sell', '3', '100', '2', '0');
    expect(soFar(held('short', '1'), [opening, flip], hourly)).toMatchObject({ funding: '0', carried: '0', net: '0' });
    const half = fill(60, 'sell', '1', '100', '2', '0');
    expect(soFar(held('long', '1'), [opening, half], hourly)).toMatchObject({ funding: '2', carried: '1', net: '-2' });
  });

  // Catches: Hyperliquid opening-day daily-aggregated funding (00:00 UTC) dropped for open positions, misattributed when a prior same-day
  // trade existed, or left out without a word: a cost that looks whole and isn't.
  it('attributes unambiguous opening-day daily funding for an open position and knows no figure for an ambiguous same-day row', () => {
    const isoFill = (
      iso: string,
      side: 'buy' | 'sell',
      amount: string,
      price: string,
      positionBefore: string,
      fee: string,
      realisedPnl = '0',
    ) =>
      ({
        symbol: 'X-PERP',
        side,
        amount,
        price,
        positionBefore,
        venueFee: fee,
        builderFee: '0',
        realisedPnl,
        filledAt: iso,
      }) as VenueFill;
    const daily = (iso: string, amount: string, samples?: number, side: 'long' | 'short' = 'long') =>
      ({
        symbol: 'X-PERP',
        side,
        amount,
        periodAt: iso,
        ...(samples === undefined ? {} : { samples }),
      }) as VenueFundingPayment;

    // 1) Opened Day 1 at 16:29 UTC (size 2), Day 1 daily row (samples: 7, -0.7), Day 2 daily row (samples: 24, -2.4), partial close Day 3 (sell 1, +10), Day 15 hourly (-0.1)
    const openFills = [
      isoFill('2026-11-10T16:29:00.000Z', 'buy', '2', '100', '0', '0.1'),
      isoFill('2026-11-12T10:00:00.000Z', 'sell', '1', '110', '2', '0.05', '10'),
    ];
    const openPaid = [
      daily('2026-11-09T00:00:00.000Z', '-99', 24), // Day 0 before open -> ignored
      daily('2026-11-10T00:00:00.000Z', '-0.7', 7), // Opening day -> attributed
      daily('2026-11-11T00:00:00.000Z', '-2.4', 24), // Middle day -> attributed
      daily('2026-11-25T10:00:00.000Z', '-0.1'), // Recent hourly -> attributed
    ];
    // Total fees = 0.15, total funding = 0.7 + 2.4 + 0.1 = 3.2, net = 10 - 0.15 - 3.2 = 6.65
    // Carried before Day 3 partial close: 0.1 + 0.7 + 2.4 = 3.2 -> halved to 1.6, plus Day 15 hourly 0.1 = 1.7
    expect(soFar(held('long', '1'), openFills, openPaid)).toMatchObject({
      net: '6.65',
      realised: '10',
      fees: '0.15',
      funding: '3.2',
      carried: '1.7',
      parted: true,
    });

    // 2) Ambiguous same-day: prior trade on Day 1 before 16:29 UTC -> nobody can share the Day 1 row out (even if samples matched or combined)
    const priorSameDay = [
      isoFill('2026-11-10T02:00:00.000Z', 'buy', '1', '100', '0', '0'),
      isoFill('2026-11-10T10:00:00.000Z', 'sell', '1', '101', '1', '0', '1'),
      isoFill('2026-11-10T16:29:00.000Z', 'buy', '1', '100', '0', '0'),
    ];
    expect(soFar(held('long', '1'), priorSameDay, [daily('2026-11-10T00:00:00.000Z', '-5', 15)])).toBeNull();
    expect(soFar(held('long', '1'), priorSameDay, [daily('2026-11-10T00:00:00.000Z', '-5', 7)])).toBeNull();
    // a day before it, and a day that came to nothing are none of its business
    const others = [daily('2026-11-09T00:00:00.000Z', '-5', 24), daily('2026-11-10T00:00:00.000Z', '0', 15)];
    expect(soFar(held('long', '1'), priorSameDay, others)?.funding).toBe('0');
    // External: a trade the other way round that ended the same day is in the day's one row too, with its hours and by its side where it was larger
    const shortBefore = [
      isoFill('2026-11-10T02:00:00.000Z', 'sell', '1', '100', '0', '0'),
      isoFill('2026-11-10T10:00:00.000Z', 'buy', '1', '101', '-1', '0', '-1'),
      isoFill('2026-11-10T16:29:00.000Z', 'buy', '1', '100', '0', '0'),
    ];
    expect(soFar(held('long', '1'), shortBefore, [daily('2026-11-10T00:00:00.000Z', '0.1', 15, 'short')])).toBeNull();
    expect(soFar(held('long', '1'), shortBefore, [daily('2026-11-10T00:00:00.000Z', '0.1', 15)])).toBeNull();

    // 3) Sample count mismatch without visible prior fills -> not known
    expect(
      soFar(
        held('long', '1'),
        [isoFill('2026-11-10T16:29:00.000Z', 'buy', '1', '100', '0', '0')],
        [daily('2026-11-10T00:00:00.000Z', '-5', 20)],
      ),
    ).toBeNull();

    // 4) An hourly row (no samples) before openedAt is none of its business
    expect(
      soFar(
        held('long', '1'),
        [isoFill('2026-11-10T16:29:00.000Z', 'buy', '1', '100', '0', '0')],
        [daily('2026-11-10T00:00:00.000Z', '-9'), daily('2026-11-10T17:00:00.000Z', '-0.4')],
      )?.funding,
    ).toBe('0.4');

    // 5) Opened in the last hour of a day: its one hour stands at 00:00 as a day's sum does, before the trade began ($100.75 left out, 1 January 2027)
    expect(
      soFar(
        held('long', '1'),
        [isoFill('2026-11-10T22:44:00.000Z', 'buy', '1', '100', '0', '0')],
        [daily('2026-11-10T00:00:00.000Z', '-0.8', 1), daily('2026-11-11T00:00:00.000Z', '-2.4', 24)],
      )?.funding,
    ).toBe('3.2');
  });
});

// Catches: a review that says another figure than the position shows afterwards.
describe('what a review says about a trade that was closed in part', () => {
  const position = held('long', '1');
  const known = (value: string) => ({ known: true, value });
  const stop = {
    symbol: 'X-PERP',
    side: 'sell',
    reduceOnly: true,
    remaining: '1',
    venueClientOrderId: '0x1',
    trigger: { price: '95', role: 'stop_loss', state: 'waiting' },
  };
  const facts = (over: Partial<Facts> = {}) =>
    ({
      status: { venue: { id: 'sim' }, builder: { feeBps: '1' }, closeSlippageBps: 1000 },
      market: {
        symbol: 'X-PERP',
        quoteAsset: 'USDC',
        status: 'open',
        tickSize: '0.1',
        lotSize: '0.1',
        minOrderNotional: '10',
        orderTypes: ['market', 'limit'],
        mark: known('110'),
        takerFeeBps: known('4.5'),
      },
      best: { symbol: 'X-PERP', bid: '110', ask: '110.1' },
      positions: [position],
      orders: [stop],
      summary: null,
      soFar: soFar(position, FILLS, PAID),
      ...over,
    }) as never as Facts;
  const close = (share: string) => ({ do: 'close', market: 'X-PERP', kind: 'market', share }) as const;
  const protect = (stopAt: string, target: string) => ({ do: 'protect', market: 'X-PERP', stop: stopAt, target }) as const;

  it('gives each exit alone, the rest and the whole trade', () => {
    // target 120: 20 less 0.066; less the 0.405 it carries; and with the 9.2295 so far
    expect(judgeProtect(protect('keep', '120'), facts()).preview).toMatchObject({
      fromEntry: '19.529',
      restIfTarget: '19.934',
      ifTarget: '29.1635',
      restIfStop: '-5.05225',
      ifStop: '4.17725',
      exits: { stop: '95', target: '120' },
    });
  });

  it('closes half: that half by itself, what stays, and all of it together', () => {
    // half of 1 at 110: 5 less 0.03025; less half of 0.405. The other half at 95: 2.5 and 0.026125 lost
    expect(judgeClose(close('0.5'), facts()).preview).toMatchObject({
      earns: { amount: '4.96975', whole: false },
      fromEntry: '4.76725',
      restIfStop: '-2.526125',
      restIfTarget: null,
      ifStop: '11.673125',
      fee: '0.03025',
    });
    // all of it at 110: 10 less 0.0605, and the 9.2295 so far
    expect(judgeClose(close('1'), facts()).preview).toMatchObject({ earns: { amount: '19.169', whole: true }, exits: null, ifStop: null });
  });

  // Catches: a false gain in the review (met on the beta): after "Half" the stop kept twice the size, and its rest "covered" a lower buy that
  // only fills after that stop has fired.
  it('a stop larger than the position guards nothing that fills after it fired', () => {
    const { market } = facts();
    const at = (side: 'long' | 'short', remaining: string, stopAt: string) => {
      const position = held(side, '1');
      return facts({
        market: {
          ...market,
          kind: 'perpetual',
          marginModes: ['cross'],
          maxLeverageBps: null,
          makerFeeBps: known('1.5'),
          mark: known('100'),
        } as never,
        best: { symbol: 'X-PERP', bid: '100', ask: '100.1' } as never,
        positions: [position] as never,
        orders: [{ ...stop, side: side === 'long' ? 'sell' : 'buy', remaining, trigger: { ...stop.trigger, price: stopAt } }] as never,
        soFar: side === 'long' ? soFar(position, FILLS, PAID) : null,
      });
    };
    const add = { do: 'open', market: 'X-PERP', kind: 'limit', size: { in: 'base', amount: '1' }, target: 'none' } as const;
    const lower = { ...add, side: 'long', price: '90', stop: '85' } as const;
    const [exact, twice] = ['1', '2'].map((size) => judgeOpen(lower, at('long', size, '95')).preview);
    expect(twice!.ifStop).not.toBeNull();
    expect([twice!.ifStop, twice!.restIfStop, twice!.stops]).toEqual([exact!.ifStop, exact!.restIfStop, { covers: '2', of: '2' }]);
    // 1 from 100 to 95 and 1 from 90 to 85: both lose, and never a gain of the one on the other.
    expect(Number(twice!.restIfStop)).toBeLessThan(-10);
    expect(judgeOpen({ ...lower, stop: 'none' }, at('long', '2', '95')).preview.stops).toEqual({ covers: '1', of: '2' });
    expect(judgeOpen({ ...add, side: 'short', price: '110', stop: 'none' }, at('short', '2', '105')).preview.stops).toEqual({
      covers: '1',
      of: '2',
    });
    // One that is in before the stop is met is closed by it.
    expect(judgeOpen({ ...lower, price: '97', stop: 'none' }, at('long', '2', '95')).preview.stops).toEqual({ covers: '2', of: '2' });
  });

  // Catches: a false gain in the review (met on the beta, #22856): of two stops that are each as large as the position, the second has nothing left to
  // close once the first fired, and "nothing" was read as the size 0 the exchange writes for a stop on the whole position.
  it.each([
    // 0.0004 from 48,950 to 47,000: 0.78, with 0.01 in and 0.01034 out. 0.00044 from 45,000 to 44,000: 0.44, with 0.00495 in and 0.010648 out.
    { side: 'long', stands: '47000', size: '0.00044', price: '45000', stop: '44000', whole: '-1.255938', held: '-0.80034', of: '0.00084' },
    { side: 'long', stands: '47000', size: '0.00043', price: '46000', stop: '45000', whole: '-1.2459275', held: '-0.80034', of: '0.00083' },
    // 0.0004 from 48,950 to 51,000: 0.82, with 0.01 in and 0.01122 out. 0.00044 from 53,000 to 54,000: 0.44, with 0.00583 in and 0.013068 out.
    { side: 'short', stands: '51000', size: '0.00044', price: '53000', stop: '54000', whole: '-1.300118', held: '-0.84122', of: '0.00084' },
  ] as const)('two stops larger than the $side guard nothing that fills at $price, after both are met', (one) => {
    const { side, stands, size, price, of } = one;
    const long = side === 'long';
    const position = { ...held(side, '0.0004', '48950'), markPrice: '49000' };
    const at = (...stops: readonly (readonly [remaining: string, price: string])[]) =>
      facts({
        market: {
          ...facts().market,
          kind: 'perpetual',
          marginModes: ['cross'],
          maxLeverageBps: null,
          makerFeeBps: known('1.5'),
          mark: known('49000'),
          tickSize: '1',
          lotSize: '0.00001',
        } as never,
        best: { symbol: 'X-PERP', bid: '49000', ask: '49001' } as never,
        positions: [position] as never,
        orders: stops.map(([remaining, trigger], i) => ({
          ...stop,
          side: long ? 'sell' : 'buy',
          remaining,
          venueClientOrderId: `0x${i + 1}`,
          trigger: { ...stop.trigger, price: trigger },
        })) as never,
        soFar: soFar(position, [fill(0, long ? 'buy' : 'sell', '0.0004', '48950', '0', '0.01')], []),
      });
    const add = { do: 'open', market: 'X-PERP', kind: 'limit', side, price, size: { in: 'base', amount: size }, target: 'none' } as const;
    const told = (f: Facts, own: string) => {
      const { ifStop, stops } = judgeOpen({ ...add, stop: own }, f).preview;
      return { ifStop, stops };
    };
    const right = { ifStop: one.whole, stops: { covers: of, of } };
    const two = at(['0.0004', stands], ['0.0004', stands]);
    expect(told(at(['0.0004', stands]), one.stop)).toEqual(right);
    expect(told(two, one.stop)).toEqual(right);
    // Without a stop of its own they close what is held, at its own entry: the order that still waits is no part of that average.
    const alone = { ifStop: one.held, stops: { covers: '0.0004', of } };
    expect(told(at(['0.0004', stands]), 'none')).toEqual(alone);
    expect(told(two, 'none')).toEqual(alone);
    // Size 0 is the exchange's stop on the whole position: it closes all there is when it is met, and is gone before the order fills.
    expect(told(at(['0', stands]), one.stop)).toEqual(right);
    expect(told(at(['0', stands]), 'none')).toEqual(alone);
    // One that is met after the order filled does guard it, in part or as a whole.
    expect(told(at(['0.0004', stands], ['0.0004', one.stop]), 'none').stops).toEqual({ covers: '0.0008', of });
    expect(told(at(['0.0004', stands], ['0', one.stop]), 'none')).toEqual(right);
    // Two that share the position still cover all of it.
    expect(told(at(['0.0002', stands], ['0.0002', stands]), one.stop)).toEqual(right);
  });

  // Catches: an order that adds shown with the figures of the order alone, or the whole position with a part that nothing guards.
  it('an order that adds: that order by itself, and the whole position with it', () => {
    const { market } = facts();
    const f = facts({
      market: { ...market, kind: 'perpetual', marginModes: ['cross'], maxLeverageBps: null, makerFeeBps: known('1.5') } as never,
    });
    const add = { do: 'open', market: 'X-PERP', side: 'long', kind: 'limit', price: '110', size: { in: 'base', amount: '1' } } as const;
    // 1 more at 110, out at 105: 5 and the fees 0.0275 in and 0.05775 out. The 1 at 100 leaves at its own 95: 5.05225, after the 9.2295 so far
    const both = judgeOpen({ ...add, stop: '105', target: '120' }, f).preview;
    expect(both).toMatchObject({ effect: 'adds', ownIfStop: '-5.08525', ifStop: '-0.908', restIfStop: '-10.11' });
    // Whole position in the review and ticket includes both the carried 0.405 and the new 0.0275.
    expect(atStop(both)).toBe('-10.5425');
    expect(stopOf(both)).toMatchObject({ makes: '-5.08525', whole: '-10.5425' });
    expect(atTarget({ ...both, restIfTarget: '10' })).toBe('9.5675');
    expect(atStop({ ...both, carriedByRest: null })).toBeNull();
    // out at 120: 10 less 0.0275 and 0.066. What was there has no target, so the whole of it has none
    expect(both).toMatchObject({ ownIfTarget: '9.9065', ifTarget: null });
    expect(both).not.toHaveProperty('restIfTarget');
    // no stop of its own: the one at 95 closes 1 of 2 at an entry of 105, so 10 and 0.05225 out, with half of the 0.405 and the 0.0275
    const bare = judgeOpen({ ...add, stop: 'none', target: 'none' }, f).preview;
    expect([bare.ifStop, bare.ownIfStop, bare.stops]).toEqual(['-10.2685', undefined, { covers: '1', of: '2' }]);
    // From the price of now, over the whole of it: 1 from 110 to 105 and 1 from 110 to its own 95, with 0.05775 and 0.05225 to leave.
    const now = exitTold(position, [stop as never], 'stop_loss', { sum: stillOf(f.soFar, position), bps: wayOutBps(f) });
    expect(wholeAhead(both, now)).toBe('-20.11');
    // the same in a list that counts in another coin, once its review is in dollars: 20.11 × 1.005 and × 0.995, and no figure at no rate
    expect(['1.005', '0.995', null].map((rate) => wholeAhead(previewInDollars(both, rate), now))).toEqual(['-20.21055', '-20.00945', null]);
    // What it slips stands beside its fee, so both are dollars.
    expect(['1.005', null].map((rate) => previewInDollars({ ...both, slippage: '20' }, rate).slippage)).toEqual(['20.1', null]);
    expect([wholeAhead(both, null), wholeAhead({ ...both, effect: 'opens' }, null)]).toEqual([null, atStop(both)]);
    const partly = judgeOpen({ ...add, stop: '105', target: 'none' }, { ...f, orders: [{ ...stop, remaining: '0.4' }] as never }).preview;
    expect([partly.ifStop, partly.ownIfStop, partly.stops]).toEqual([null, '-5.08525', { covers: '1.4', of: '2' }]);
    expect(judgeOpen({ ...add, stop: '105', target: 'none' }, { ...f, soFar: null }).preview).toMatchObject({
      ifStop: null,
      ownIfStop: '-5.08525',
    });
    const first = judgeOpen({ ...add, stop: '105', target: 'none' }, { ...f, positions: [], orders: [], soFar: null }).preview;
    expect([first.ifStop, first.ownIfStop]).toEqual(['-5.08525', undefined]);
  });

  // Catches: a review that says "no stop" about a position whose own stop still stands on a part of it.
  it('an order that adds says which exits stand on the position afterwards', () => {
    const { market } = facts();
    const f = facts({
      market: { ...market, kind: 'perpetual', marginModes: ['cross'], maxLeverageBps: null, makerFeeBps: known('1.5') } as never,
      capBps: '50',
    });
    const now = { do: 'open', market: 'X-PERP', side: 'long', kind: 'market', size: { in: 'base', amount: '1' } } as const;
    const waits = { ...now, kind: 'limit', price: '110' } as const;
    const flat = { ...f, positions: [], orders: [], soFar: null };
    const exits = (draft: object, given = f) => judgeOpen({ stop: 'none', target: 'none', ...draft } as never, given).preview.exits;
    expect(exits(now)).toEqual({ stop: '95', target: null });
    // 105 is met before 95 on the way down
    expect(exits({ ...now, stop: '105', target: '120' })).toEqual({ stop: '105', target: '120' });
    expect(exits({ ...waits, stop: '105', target: '120' })).toEqual({ stop: '95', target: null });
    expect(exits({ ...now, stop: '105' }, flat)).toEqual({ stop: '105', target: null });
    expect(exits({ ...waits, stop: '105' }, flat)).toBeNull();
  });

  // Catches: one stop with two prices. The form said -$309.47 from now, the review one press later -$152.84 from the entry, and half of it changed again after it closed.
  it('says one figure for a stop from the form to the receipt: what it still costs from the price of now', () => {
    const asked = judgeProtect(protect('95', 'keep'), facts({ orders: [] as never })).preview;
    // from 110 to 95 on 1, and 0.05225 to leave
    expect([atStop(asked), sinceAt(asked, 'stop')]).toEqual(['-15.05225', '-5.45725']);
    const stands = { ...stop, trigger: { ...stop.trigger, price: '95' } } as never;
    const told = (size: string, sum: Facts['soFar']) =>
      exitTold({ ...position, size }, [stands], 'stop_loss', { sum: stillOf(sum, position), bps: wayOutBps(facts()) });
    expect(atExit(told('1', facts().soFar))).toBe('-15.05225');
    const half = judgeClose(close('0.5'), facts()).preview;
    expect([atStop(half), sinceAt(half, 'stop')]).toEqual(['-7.526125', '-2.728625']);
    expect(atExit(told('0.5', null))).toBe('-7.526125');
  });

  it('says nothing for a stop that covers only a part, a fee or a history nobody can read', () => {
    const partly = judgeProtect(protect('keep', '120'), facts({ orders: [{ ...stop, remaining: '0.4' }] as never })).preview;
    expect([partly.ifStop, partly.restIfStop]).toEqual([null, null]);
    const unread = judgeProtect(protect('keep', '120'), facts({ soFar: null })).preview;
    expect([unread.ifTarget, unread.restIfTarget, unread.fromEntry]).toEqual([null, undefined, undefined]);
    // From 110 to 120 on 1, and 0.066 to leave: that much is known without the beginning.
    expect(unread.aheadIfTarget).toBe('9.934');
    // Every screen leads with that one. What it makes from its entry is another figure, and only said where somebody can read how it began.
    expect([atTarget(unread), aheadAt(unread, 'target'), sinceAt(unread, 'target')]).toEqual(['9.934', '9.934', null]);
    const read = judgeProtect(protect('keep', '120'), facts()).preview;
    expect([atTarget(read), aheadAt(read, 'target'), sinceAt(read, 'target')]).toEqual(['9.934', '9.934', '19.529']);
    const { market } = facts();
    const free = judgeClose(close('0.5'), facts({ market: { ...market, takerFeeBps: { known: false } } as never })).preview;
    expect([free.fee, free.earns, free.fromEntry, free.restIfStop]).toEqual([null, undefined, undefined, null]);
  });
});

// Catches: "if the order gets in at 61.783191551045765169" in a review (seen on the beta): an average is told on the market's step.
it('an average price is told on the nearest step of its market', () => {
  const said = (price: string, tickSize: string, priceSignificantFigures?: number) =>
    str(nearStep(dec(price)!, { tickSize, priceSignificantFigures }));
  expect([said('61.783191551045765169', '0.001', 5), said('61.7835', '0.001'), said('49706.5', '0.1', 5), said('50001', '1')]).toEqual([
    '61.783',
    '61.784',
    '49707',
    '50001',
  ]);
});
