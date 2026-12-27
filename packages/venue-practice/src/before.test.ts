import { describe, expect, it } from 'vitest';
import type { RealCoins, RealFill, RealFunding } from '@intafaced/address-reader';
import { parseAmount as a, ZERO } from '@intafaced/ledger-client/money';
import { beforeOf, closedOf, heldFor, newestOf, wholeOf, withFunding, type WholeTrade } from './before.js';

const AT = Date.parse('2026-12-20T09:41:07.123Z');
const HOUR = 3_600_000;
let n = 0;
const fill = (side: 'buy' | 'sell', size: string, before: string, more: Partial<RealFill> = {}): RealFill => ({
  id: String(++n),
  orderId: String(n),
  coin: 'BTC',
  side,
  price: a('50000'),
  size: a(size),
  before: a(before),
  made: null,
  taker: true,
  fee: a('0.1'),
  feeCoin: 'USDC',
  liquidates: false,
  atMs: AT + n * HOUR,
  ...more,
});
const NO_COINS: RealCoins = { prices: new Map(), pairs: new Map(), named: new Map() };

describe('what a closed trade made', () => {
  it('is what its fills made less every fee of them, to the last digit', () => {
    const trade = [
      fill('buy', '1', '0', { fee: a('0.100001') }),
      fill('buy', '1', '1', { fee: a('0.200002') }),
      fill('sell', '0.5', '2', { made: a('-3.000004'), fee: a('0.000001') }),
      fill('sell', '1.5', '1.5', { made: a('10'), fee: a('-0.05') }),
    ];
    expect(closedOf(trade)).toEqual([{ symbol: 'BTC-PERP', side: 'long', result: a('6.749992'), filledAt: new Date(trade[3]!.atMs) }]);
  });

  // Catches: a long that turned into a short in one fill told as one trade, or its fee counted twice or lost.
  it('splits a fill that turns it around, and no part of its fee is lost', () => {
    const both = closedOf([
      fill('buy', '1', '0', { fee: ZERO }),
      fill('sell', '3', '1', { made: a('30'), fee: a('0.1') }),
      fill('buy', '2', '-2', { made: a('-6'), fee: ZERO }),
    ]);
    expect(both.map(({ side }) => side)).toEqual(['long', 'short']);
    expect(both[0]!.result + both[1]!.result).toBe(a('23.9'));
    expect(both[0]!.result).toBe(a('30') - a('0.1') / 3n);
  });

  // Catches: a result that leaves out what happened before the list begins, or in a fill that never came.
  it.each([
    ['it began before the list', [fill('sell', '1', '1', { made: a('5') })]],
    ['a fill in the middle is missing', [fill('buy', '1', '0'), fill('sell', '2', '2', { made: a('5') })]],
    ['its fee was no dollar', [fill('buy', '1', '0', { feeCoin: 'HYPE' }), fill('sell', '1', '1', { made: a('5') })]],
    ['the exchange doesn’t say what it made', [fill('buy', '1', '0'), fill('sell', '1', '1')]],
    ['it is still open', [fill('buy', '2', '0'), fill('sell', '1', '2', { made: a('5') })]],
  ])('is not told when %s', (_, fills) => {
    expect(closedOf(fills)).toEqual([]);
  });
});

describe('how a closed trade went', () => {
  it('is told with the average prices, every fee and the time it was opened', () => {
    const [one] = wholeOf([
      fill('sell', '1', '0', { price: a('100'), fee: a('0.1') }),
      fill('sell', '3', '-1', { price: a('104'), fee: a('0.3') }),
      fill('buy', '1', '-4', { price: a('99'), made: a('4'), fee: a('-0.02') }),
      fill('buy', '3', '-3', { price: a('95'), made: a('24'), fee: a('0.2') }),
    ]);
    expect(one).toMatchObject({ side: 'short', result: a('27.42') });
    expect(one!.trade).toEqual({
      openAt: new Date(one!.filledAt.getTime() - 3 * HOUR),
      size: a('4'),
      entryPrice: a('103'),
      closePrice: a('96'),
      pricePnl: a('28'),
      feesTotal: a('0.58'),
      fills: 4,
    });
  });

  // Catches: a cent that is in the result and in no line of it, also where one fill ends a trade and begins the next.
  it('adds up in every trade: before fees, less the fees, is the result, and as much was closed as was opened', () => {
    let seed = 7;
    const pick = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most;
    for (let run = 0; run < 200; run++) {
      let held = ZERO;
      const fills: RealFill[] = [];
      for (let i = 0; i < 30; i++) {
        const size = a(`${pick(4)}.${1 + pick(9)}`),
          side = i === 29 ? (held > ZERO ? 'sell' : 'buy') : pick(2) ? 'buy' : 'sell',
          own = i === 29 ? (held < ZERO ? -held : held) : size,
          less = held !== ZERO && held > ZERO === (side === 'sell');
        if (own === ZERO) break;
        const made = less ? a(`${pick(2) ? '-' : ''}${pick(90)}.${1 + pick(999_998)}`) : null;
        fills.push(fill(side, '1', '0', { size: own, before: held, made, fee: a(`0.${1 + pick(999_998)}`), price: a(`${90 + pick(20)}`) }));
        held += side === 'buy' ? own : -own;
      }
      const all = wholeOf(fills);
      for (const { result, trade } of all) expect(trade.pricePnl - trade.feesTotal).toBe(result);
      expect(all.reduce((sum, { trade }) => sum + trade.feesTotal, ZERO)).toBe(fills.reduce((sum, { fee }) => sum + fee, ZERO));
      expect(closedOf(fills)).toEqual(all.map(({ symbol, side, result, filledAt }) => ({ symbol, side, result, filledAt })));
    }
  });
});

describe('what holding a closed trade cost', () => {
  const H = Date.parse('2026-12-20T09:00:00.000Z');
  const trade = (from: number, to: number, side: 'long' | 'short' = 'long'): WholeTrade => ({
    symbol: 'BTC-PERP',
    side,
    result: a('5'),
    filledAt: new Date(to),
    trade: { openAt: new Date(from), size: a('1'), entryPrice: a('1'), closePrice: a('1'), pricePnl: a('5'), feesTotal: ZERO, fills: 2 },
  });
  const paid = (hour: number, amount: string, more: { coin?: string; size?: string; samples?: number } = {}) => ({
    coin: more.coin ?? 'BTC',
    size: a(more.size ?? '1'),
    amount: a(amount),
    atMs: H + hour * HOUR + (more.samples ? 0 : 26),
    ...(more.samples ? { samples: more.samples } : {}),
  });
  const MINUTE = 60_000;

  it('is the sum of its own hours, and no other market’s', () => {
    const held = trade(H - 20 * MINUTE, H + HOUR + 20 * MINUTE);
    expect(heldFor(held, [], [paid(-1, '-9'), paid(0, '-0.35'), paid(0, '-7', { coin: 'ETH' }), paid(1, '0.11'), paid(2, '-9')])).toBe(
      a('-0.24'),
    );
    // opened and closed within the hour: nothing was paid, and that is known
    expect(heldFor(trade(H + MINUTE, H + 40 * MINUTE), [], [paid(0, '-9')])).toBe(ZERO);
  });

  // Catches: a sum with a hole in it, or with an hour of another trade, told as what this one cost.
  it.each([
    ['an hour is missing', [paid(0, '-0.35')]],
    ['a day’s row holds more hours than the trade had', [paid(-9, '-0.9', { samples: 7 })]],
    ['a row is of the other side', [paid(0, '-0.35'), paid(1, '-0.35', { size: '-1' })]],
    ['the exchange has more rows than we ask for', null],
  ])('is not told when %s', (_, lines) => {
    expect(heldFor(trade(H - 20 * MINUTE, H + HOUR + 20 * MINUTE), [], lines)).toBeNull();
  });

  it('is a day’s row where that holds all its hours and no other trade’s', () => {
    const held = trade(H - 20 * MINUTE, H + HOUR + 20 * MINUTE),
      row = [paid(-9, '-0.9', { samples: 2 })];
    expect(heldFor(held, [], row)).toBe(a('-0.9'));
    expect(heldFor(held, [trade(H + 3 * HOUR - MINUTE, H + 3 * HOUR + MINUTE)], row)).toBeNull();
  });

  it('is known also when it was opened in the seconds in which an hour is paid', () => {
    const held = trade(H + 1_000, H + HOUR + MINUTE);
    expect(heldFor(held, [], [paid(1, '-0.2')])).toBe(a('-0.2'));
    expect(heldFor(trade(H - MINUTE, H + HOUR + MINUTE), [], [paid(1, '-0.2')])).toBeNull();
  });
});

describe('the newest trades of a long list, before the rest of it is here', () => {
  // Catches: an older trade told as somebody's last one because the last one began before these lines, a trade told with a part of what it made, and
  // a moment from which nothing is missing that lies too early.
  it('say of the last trades exactly what the whole list says, and never how one went that began before them', () => {
    let seed = 11;
    const pick = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most;
    const about = { coins: NO_COINS, untilMs: Number.MAX_SAFE_INTEGER };
    const seen = { last: 0, none: 0 };
    for (let run = 0; run < 300; run++) {
      const held = new Map<string, bigint>();
      const fills: RealFill[] = [];
      for (let i = 0; i < 60; i++) {
        const coin = ['BTC', 'ETH', 'SOL'][pick(3)]!,
          before = held.get(coin) ?? ZERO,
          ends = before !== ZERO && pick(3) === 0,
          size = ends ? (before < ZERO ? -before : before) : a(`${pick(4)}.${1 + pick(9)}`),
          side = ends ? (before > ZERO ? 'sell' : 'buy') : pick(2) ? 'buy' : 'sell',
          less = before !== ZERO && before > ZERO === (side === 'sell');
        const made = less ? a(`${pick(2) ? '-' : ''}${pick(90)}.${1 + pick(999_998)}`) : null;
        const more = { coin, before, made, fee: a(`0.${1 + pick(999_998)}`), feeCoin: pick(40) ? 'USDC' : 'HYPE' };
        // In some histories two, three or four fills share a millisecond.
        fills.push({ ...fill(side, '1', '0', more), size, atMs: AT + Math.floor(i / (1 + (run % 4))) * HOUR });
        held.set(coin, before + (side === 'buy' ? size : -size));
      }
      const whole = beforeOf({ lines: fills, fromMs: null }, { ...about, lent: false });
      for (const count of [2, 5, 12, 29]) {
        // A list that is cut ends among the fills of its first moment, so it counts from behind that one.
        const fromMs = fills.at(-count)!.atMs + 1;
        const lines = fills.filter(({ atMs }) => atMs >= fromMs);
        const newest = newestOf({ lines, fromMs }, about);
        if (!newest) continue;
        seen[newest.closed.length ? 'last' : 'none'] += 1;
        expect(newest.state).toBe('coming');
        expect(newest.closed).toEqual(whole.closed.slice(0, newest.closed.length));
        expect(newest.fills).toEqual(whole.fills.slice(0, lines.length));
        // From that moment on every trade that ended is among them.
        const since = whole.closed.filter(({ filledAt }) => filledAt >= newest.tradesFrom!);
        expect(newest.closed).toEqual(since);
      }
    }
    expect(Math.min(seen.last, seen.none)).toBeGreaterThan(200);
    expect(newestOf({ lines: [], fromMs: null }, about)).toBeNull();
  });

  // Catches: a trade that began before these lines taken for one that is told, because another one of its coin ended in the same millisecond.
  it('miss a trade also when another one of the same coin ended in the same millisecond', () => {
    const atMs = AT + HOUR;
    const rest = [
      fill('sell', '1', '1', { atMs, made: a('9.9') }),
      fill('buy', '2', '0', { atMs }),
      fill('sell', '2', '2', { atMs, made: a('-1') }),
    ];
    const about = { coins: NO_COINS, untilMs: atMs };
    const page = newestOf({ lines: rest, fromMs: AT + 1 }, about)!;
    expect(page.closed).toEqual([]);
    expect(page.tradesFrom).toEqual(new Date(atMs + 1));
    expect(page.fills).toHaveLength(3);
    const whole = beforeOf({ lines: [fill('buy', '1', '0', { atMs: AT }), ...rest], fromMs: null }, { ...about, lent: false });
    expect(whole.closed.map(({ result }) => result)).toEqual([a('-1.2'), a('9.7')]);
  });
});

describe('what holding the last trade cost, from the newest hours alone', () => {
  // Catches: a sum without its last hour told as the whole, because the account was read before the exchange had written that hour down.
  it('is not told in the minute after an hour that may still be missing', () => {
    const noon = Date.parse('2026-12-20T12:00:00.000Z');
    const paid = (atMs: number): RealFunding => ({ coin: 'BTC', size: a('1'), rate: ZERO, amount: a('-0.25'), atMs: atMs + 26 });
    const trade = (openMs: number, closeMs: number) => {
      const lines = [fill('buy', '1', '0', { atMs: openMs }), fill('sell', '1', '1', { atMs: closeMs, made: a('3') })];
      return beforeOf({ lines, fromMs: null }, { coins: NO_COINS, lent: false, untilMs: closeMs });
    };
    const told = (before: ReturnType<typeof trade>, hours: readonly number[], readMs: number) =>
      withFunding(before, { fromMs: null, lines: hours.map(paid) }, readMs).closed[0]!.trade!.fundingTotal;
    // Closed two seconds after the hour: with that hour and without it, both could be all of them.
    const late = trade(noon - 1.5 * HOUR, noon + 2_000);
    expect(told(late, [noon - HOUR], noon + 5_000)).toBeUndefined();
    expect(told(late, [noon - HOUR, noon], noon + 60_000)).toBe(a('-0.5'));
    // Opened two seconds after an hour: then the first hour could stand in for the last one.
    const early = trade(noon - 2 * HOUR + 2_000, noon + 20_000);
    expect(told(early, [noon - 2 * HOUR, noon - HOUR], noon + 25_000)).toBeUndefined();
    expect(told(early, [noon - HOUR, noon], noon + 60_000)).toBe(a('-0.5'));
    // Closed before that hour, it never pays for it.
    expect(told(trade(noon - 1.5 * HOUR, noon - 2_000), [noon - HOUR], noon + 5_000)).toBe(a('-0.25'));
  });

  // Catches: a last trade told with a part of what holding it cost, because the hours that came with the account don't reach back to its beginning.
  it('is exactly what the whole list says, or not told', () => {
    let seed = 3;
    const pick = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most;
    const about = { coins: NO_COINS, untilMs: Number.MAX_SAFE_INTEGER };
    const MINUTE = 60_000;
    const seen = { told: 0, not: 0 };
    for (let run = 0; run < 400; run++) {
      const fills: RealFill[] = [];
      const paid: RealFunding[] = [];
      let now = Date.parse('2026-12-10T00:00:00.000Z') + pick(24 * 60) * MINUTE;
      for (let i = 0; i < 6; i++) {
        const coin = ['BTC', 'ETH'][pick(2)]!;
        const short = pick(2) === 0;
        now += (1 + pick(600)) * MINUTE + pick(MINUTE);
        // One in three begins in the seconds in which an hour is paid, and one in three ends in them.
        const opened = pick(3) ? now : (now = Math.ceil(now / HOUR) * HOUR + pick(20));
        now += (1 + pick(40 * 60)) * MINUTE;
        const closed = pick(3) ? now : (now = Math.ceil(now / HOUR) * HOUR + pick(9_000));
        fills.push({ ...fill(short ? 'sell' : 'buy', '1', '0', { coin }), atMs: opened });
        fills.push({ ...fill(short ? 'buy' : 'sell', '1', short ? '-1' : '1', { coin, made: a('3') }), atMs: closed });
        for (let at = Math.ceil((opened - 26) / HOUR) * HOUR; at + 26 <= closed; at += HOUR)
          paid.push({ coin, size: a(short ? '-1' : '1'), rate: ZERO, amount: a(`-0.${1 + pick(999_998)}`), atMs: at + 26 });
      }
      const whole = beforeOf({ lines: fills, fromMs: null }, { ...about, lent: false });
      const truth = withFunding(whole, { fromMs: null, lines: paid }, now + HOUR).closed[0]!.trade!;
      // It is read up to a minute and a half behind its end, and the exchange takes up to 50 seconds to write an hour down.
      const readMs = now + pick(90_000);
      const written = paid.filter(({ atMs }) => atMs + pick(50_000) <= readMs);
      for (const count of [1, 5, 25, 60]) {
        const lines = written.slice(-count);
        const cut = { fromMs: count < written.length ? (lines[0]?.atMs ?? 0) + 1 : null, lines };
        const page = newestOf({ lines: fills.slice(-3), fromMs: fills.at(-3)!.atMs }, about)!;
        for (const one of [whole, page]) {
          const last = withFunding(one, cut, readMs).closed[0]!.trade!;
          seen[last.fundingTotal === undefined ? 'not' : 'told'] += 1;
          if (last.fundingTotal !== undefined) expect(last).toEqual(truth);
        }
      }
      expect(withFunding(whole, undefined, readMs)).toBe(whole);
    }
    expect(Math.min(seen.told, seen.not)).toBeGreaterThan(400);
  });
});

describe('what leaves about an account', () => {
  const fills = [
    fill('buy', '1.2345', '0', { price: a('48123.5') }),
    fill('sell', '1.2345', '1.2345', { made: a('17.5'), price: a('48140.1') }),
  ];
  const told = (lent: boolean) => beforeOf({ lines: fills, fromMs: AT }, { coins: NO_COINS, lent, untilMs: AT + 1_000 * HOUR });

  // Catches: one exact fill, or the second of it, of the account that we lend. The public list of trades names both sides of each.
  it('is of a lent one no fill, no size, no price and no time of day', () => {
    const one = told(true);
    expect(one.closed).toEqual([{ symbol: 'BTC-PERP', side: 'long', result: a('17.3'), filledAt: expect.any(Date) }]);
    expect(one.fills).toEqual([]);
    for (const at of [one.tradesFrom!, one.closed[0]!.filledAt]) expect(at.toISOString()).toMatch(/T00:00:00\.000Z$/);
    // the day behind the first one, so that nothing of a half day is called whole
    expect(one.tradesFrom!.getTime()).toBeGreaterThanOrEqual(AT);
    const wire = JSON.stringify(one, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value));
    expect(wire).not.toContain('"trade"');
    for (const { size, price, id, atMs } of fills)
      for (const secret of [String(size), String(price), `"${id}`, new Date(atMs).toISOString()]) expect(wire).not.toContain(secret);
  });

  it('is of a pasted one everything, the newest first, up to the moment it was read', () => {
    const one = told(false);
    expect(one).toMatchObject({ lent: false, tradesFrom: new Date(AT), closed: [{ filledAt: new Date(fills[1]!.atMs) }] });
    expect(one.fills.map(({ side, size, price, fee, realisedPnl }) => [side, size, price, fee, realisedPnl])).toEqual([
      ['sell', a('1.2345'), a('48140.1'), a('0.1'), a('17.5')],
      ['buy', a('1.2345'), a('48123.5'), a('0.1'), null],
    ]);
    const early = beforeOf({ lines: fills, fromMs: null }, { coins: NO_COINS, lent: false, untilMs: fills[0]!.atMs });
    expect([early.fills.length, early.closed.length, early.tradesFrom]).toEqual([1, 0, null]);
  });

  // Catches: "nothing is missing since" a day whose trades were cut off the end of a long list.
  it('says that nothing is missing only from behind the last one it left out', () => {
    const many = Array.from({ length: 103 }, (_, i) => [
      fill('buy', '1', '0', { atMs: AT + i * 24 * HOUR }),
      fill('sell', '1', '1', { made: a('5'), atMs: AT + i * 24 * HOUR + HOUR }),
    ]).flat();
    const of = (lent: boolean) => beforeOf({ lines: many, fromMs: AT }, { coins: NO_COINS, lent, untilMs: AT + 1_000 * 24 * HOUR });
    const last = AT + 2 * 24 * HOUR + HOUR;
    expect([of(false).closed.length, of(false).tradesFrom]).toEqual([100, new Date(last + 1)]);
    expect(of(true).tradesFrom!.getTime()).toBeGreaterThan(last);
    expect(of(true).tradesFrom!.toISOString()).toMatch(/T00:00:00\.000Z$/);
  });
});
