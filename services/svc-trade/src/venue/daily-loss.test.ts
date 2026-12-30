import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount, ZERO } from '@intafaced/ledger-client/money';
import type {
  AccountCopyMade,
  UserVenue,
  UserVenueAccountCopy,
  UserVenueFill,
  UserVenueFundingPayment,
  UserVenuePosition,
  VenueCandle,
} from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { DayCounter, DayUnreadError } from './daily-loss.js';

const a = parseAmount;
const SINCE = new Date('2026-12-24T00:00:00Z');
const NOW = new Date('2026-12-24T09:00:00Z');
const ACCOUNT = { venueId: 'venue:test', owner: '0x1111111111111111111111111111111111111111', subAccount: null };

const position = (over: { side?: 'long' | 'short'; size?: string; mark?: string; open?: string }) =>
  partial<UserVenuePosition>({
    symbol: 'BTC-PERP',
    side: over.side ?? 'long',
    size: a(over.size ?? '1'),
    markPrice: a(over.mark ?? '50000'),
    unrealisedPnl: a(over.open ?? '0'),
  });

let n = 0;
const fill = (over: { side: 'buy' | 'sell'; amount: string; price: string; before: string; realised?: string; fee?: string }) =>
  partial<UserVenueFill>({
    fillId: `f${++n}`,
    symbol: 'BTC-PERP',
    side: over.side,
    amount: a(over.amount),
    price: a(over.price),
    venueFee: a(over.fee ?? '0'),
    builderFee: ZERO,
    feeAsset: 'USDC',
    realisedPnl: over.realised === undefined ? null : a(over.realised),
    filledAt: new Date('2026-12-24T03:00:00Z'),
    positionBefore: a(over.before),
  });

interface Told {
  readonly positions?: () => UserVenuePosition[];
  readonly fills?: UserVenueFill[];
  /** Paid in what the exchange calls USDC on its perpetuals side. */
  readonly funding?: string[];
  /** The last price before the day began. */
  readonly before?: string;
  /** When the candle opened that the venue answers with. The right one, unless a test says so. */
  candleAt?: () => Date;
  /** The copy that stands there, on an exchange where an account can be one. `stands`: which account that answer is about. */
  readonly copy?: Pick<AccountCopyMade, 'copiedAt' | 'openResult'>;
  readonly stands?: string;
}

function venueWith(told: Told) {
  const asked: unknown[] = [];
  const as = <T>(value: T) => ({ venueId: 'venue:test', ...(told.copy && { account: '7' }), value, asOf: NOW });
  const venue = partial<UserVenue>({
    venue: partial<UserVenue['venue']>({ id: 'venue:test', displayName: 'TEST venue', ...(told.copy && { practice: true as const }) }),
    accountCopy: async () =>
      as(partial<UserVenueAccountCopy>({ stands: told.stands ?? '7', copy: told.copy ? partial<AccountCopyMade>(told.copy) : null })),
    positions: async () => as(told.positions?.() ?? []),
    fills: async () => as(told.fills ?? []),
    fundingPayments: async () =>
      as((told.funding ?? []).map((amount) => partial<UserVenueFundingPayment>({ amount: a(amount), asset: 'USDC-PERP' }))),
    candles: async (symbol, interval, query) => {
      asked.push([symbol, interval, query]);
      const { openBefore } = query as { openBefore: Date };
      const openAt = told.candleAt?.() ?? new Date(openBefore.getTime() - (interval === '1m' ? 60_000 : 3_600_000));
      return as(told.before === undefined ? [] : [partial<VenueCandle>({ openAt, closePrice: a(told.before) })]);
    },
  });
  return { venue, asked };
}

async function count(told: Told) {
  const days = new DayCounter(async () => undefined);
  const { result, loss } = await days.count(venueWith(told).venue, ACCOUNT, { asset: 'USDC', since: SINCE });
  return { result: formatAmount(result), loss: formatAmount(loss) };
}

describe('what trading lost since the day began', () => {
  // Catches: repricing a carried position from entry or losing booked fees and funding on an unchanged account.
  it('reprices the open part of a practice day exactly as a fresh count does', async () => {
    const day = { asset: 'USDC', since: SINCE };
    for (const copy of [undefined, { copiedAt: new Date('2026-12-24T01:00:00Z'), openResult: a('-67.000001') }]) {
      let mark = '49900';
      const { venue } = venueWith({
        ...(copy && { copy }),
        before: '50000',
        funding: ['-1.000003'],
        positions: () => [position({ mark, open: mark === '49900' ? '-10100' : '-10199.000001' })],
        fills: [fill({ side: 'sell', amount: '0.1', price: '50000', before: '1.1', realised: '-1000', fee: '0.04' })],
      });
      const days = new DayCounter();
      const snapshot = await days.count(venue, ACCOUNT, { ...day, practicePositions: await venue.positions(ACCOUNT) });
      mark = '49800.999999';
      expect(snapshot.lossAt!((await venue.positions(ACCOUNT)).value)).toBe((await days.count(venue, ACCOUNT, day)).loss);
    }
  });

  it('counts what an open position lost, with its fee and its funding', async () => {
    expect(
      await count({
        positions: () => [position({ mark: '48000', open: '-2000' })],
        fills: [fill({ side: 'buy', amount: '1', price: '50000', before: '0', fee: '22.5' })],
        funding: ['-3.25', '1'],
      }),
    ).toEqual({ result: '-2024.75', loss: '2024.75' });
  });

  it('a position held over the turn of the day counts from its price then, not from its entry', async () => {
    const long = position({ mark: '49900', open: '-10100' });
    expect(await count({ positions: () => [long], before: '50000' })).toEqual({ result: '-100', loss: '100' });
    const short = position({ side: 'short', mark: '49900', open: '10100' });
    expect(await count({ positions: () => [short], before: '50000' })).toEqual({ result: '100', loss: '0' });
  });

  it('closing a position from yesterday counts only what it moved today', async () => {
    const sold = fill({ side: 'sell', amount: '1', price: '49700', before: '1', realised: '-10300', fee: '20' });
    expect(await count({ fills: [sold], before: '50000' })).toEqual({ result: '-320', loss: '320' });
  });

  it.each([
    ['94000', '-600', '104.5', '0', '500', '395.5'],
    ['95759', '-424.1', '-71.4', '0', '500', '395.5'],
    ['95883', '-411.7', '0', '4.314735', '420.514735', '316.014735'],
  ])(
    'counts the settlement at %s once, including when the position crossed midnight UTC',
    async (price, realised, adjustment, fee, today, carried) => {
      const entry = fill({ side: 'buy', amount: '0.1', price: '100000', before: '0', fee: '4.5' });
      const closed = { ...fill({ side: 'sell', amount: '0.1', price, before: '0.1', realised, fee }), settlementAdjustment: a(adjustment) };
      expect(await count({ fills: [entry, closed] })).toEqual({ result: '-' + today, loss: today });
      // Already down 100 at midnight. Yesterday's entry fee is also outside today's window.
      expect(await count({ fills: [{ ...closed, filledAt: SINCE }], before: '99000' })).toEqual({ result: '-' + carried, loss: carried });
    },
  );

  it('a position turned around today counts both halves', async () => {
    const turned = [
      fill({ side: 'sell', amount: '1', price: '50100', before: '1', realised: '0' }),
      fill({ side: 'sell', amount: '2', price: '50100', before: '0' }),
    ];
    // Long 1 from 50,000 to 50,100 earned 100; short 2 from 50,100 to 50,300 lost 400.
    const short = position({ side: 'short', size: '2', mark: '50300', open: '-400' });
    expect(await count({ positions: () => [short], fills: turned, before: '50000' })).toEqual({ result: '-300', loss: '300' });
  });

  it('a day in profit is no loss', async () => {
    const sold = fill({ side: 'sell', amount: '1', price: '51000', before: '1', realised: '9000' });
    expect(await count({ fills: [sold], before: '50000' })).toEqual({ result: '1000', loss: '0' });
  });

  it('reads again while an order is filling, and is unread when that goes on', async () => {
    const fills = [fill({ side: 'buy', amount: '1', price: '50000', before: '0' })];
    let reads = 0;
    const late = () => (++reads < 2 ? [] : [position({ open: '-5' })]);
    expect(await count({ positions: late, fills })).toEqual({ result: '-5', loss: '5' });
    await expect(count({ fills })).rejects.toMatchObject({ why: 'unread' });
  });

  it('is unread, never nothing lost, without the price from when the day began', async () => {
    await expect(count({ positions: () => [position({ mark: '40000' })] })).rejects.toBeInstanceOf(DayUnreadError);
  });

  // Catches: the price of another hour taken for the one at midnight, and kept for the whole day: a loss of 500 that counts as none.
  it.each([
    ['twelve hours old', '2026-12-23T12:00:00Z'],
    ['one hour old', '2026-12-23T22:00:00Z'],
    ['still going on', '2026-12-24T00:00:00Z'],
  ])('a price that is %s is not the one from when the day began, and the next look asks again', async (_is, openAt) => {
    let at = new Date(openAt);
    const { venue, asked } = venueWith({ positions: () => [position({ mark: '49500' })], before: '50000', candleAt: () => at });
    const days = new DayCounter();
    const day = { asset: 'USDC', since: SINCE };
    await expect(days.count(venue, ACCOUNT, day)).rejects.toMatchObject({ why: 'unread' });
    at = new Date('2026-12-23T23:00:00Z');
    expect(formatAmount((await days.count(venue, ACCOUNT, day)).loss)).toBe('500');
    expect(asked).toHaveLength(2);
  });

  // Catches: "You've lost $4,200 today" to somebody who copied an account at six in the morning and lost $160 on it since. The rest was lost by
  // whoever had it before, and a limit on it would have stopped their new trades.
  it('a copy made today counts from the moment it was made', async () => {
    const copiedAt = new Date('2026-12-24T06:00:20Z');
    const held = [position({ size: '0.5', mark: '50800', open: '-4600' })];
    const sold = fill({ side: 'sell', amount: '0.5', price: '50900', before: '1', realised: '-4550', fee: '10' });
    // It cost 60,000, stood at 55,000 when the day began and at 51,000 when it was copied: 0.5 x 100 + 0.5 x 200 lost since, and 10 in fees.
    const kept = { positions: () => held, fills: [sold], before: '55000', copy: { copiedAt, openResult: a('-9000') } };
    expect(await count(kept)).toEqual({ result: '-160', loss: '160' });
    const from = async (copy: Told['copy']) => {
      const { venue, asked } = venueWith({ ...kept, before: '51000', ...(copy && { copy }) });
      const { result, from } = await new DayCounter().count(venue, ACCOUNT, { asset: 'USDC', since: SINCE });
      return { result: formatAmount(result), from, asked };
    };
    expect(await from(kept.copy)).toEqual({ result: '-160', from: copiedAt, asked: [] });
    // One that was made before its open results were kept: the last price of the minute before it.
    const openBefore = new Date('2026-12-24T06:00:00Z');
    expect(await from({ copiedAt })).toEqual({ result: '-160', from: copiedAt, asked: [['BTC-PERP', '1m', { limit: 1, openBefore }]] });
    // Made yesterday, it is a day like any other: what was held then counts from 00:00.
    const yesterday = { copiedAt: new Date('2026-12-23T18:00:00Z'), openResult: a('-1') };
    expect(await from(yesterday)).toMatchObject({ result: '-160', from: SINCE, asked: [['BTC-PERP', '1h', { limit: 1 }]] });
  });

  it('never adds up two accounts, when a copy comes to stand there while it is read', async () => {
    const copy = { copiedAt: new Date('2026-12-24T06:00:00Z'), openResult: a('-9000') };
    await expect(count({ positions: () => [position({ open: '-5' })], copy, stands: '8' })).rejects.toMatchObject({ why: 'unread' });
  });

  it('asks for that price once a day', async () => {
    const { venue, asked } = venueWith({ positions: () => [position({})], before: '50000' });
    const days = new DayCounter();
    await days.count(venue, ACCOUNT, { asset: 'USDC', since: SINCE });
    await days.count(venue, ACCOUNT, { asset: 'USDC', since: SINCE });
    expect(asked).toEqual([['BTC-PERP', '1h', { limit: 1, openBefore: SINCE }]]);
  });
});
