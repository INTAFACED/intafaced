import type { PrivateKeyAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { add, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import {
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueFundingPayment,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenuePosition,
  type VenueCandle,
} from '@intafaced/venue-contracts';
import type { CountedDay } from './closed-desk-day.js';
import type { DailyLossRecord } from './daily-loss-limit-store.js';
import { OwnRuleWatch, type OwnRuleWatchDeps } from './own-rule-watch.js';
import type { ServerAgentKey } from './server-agent-keys.js';
import type { SubmitAnswer } from './user-venue-door.js';

/** What the venue's own server lets our jobs spend in a minute (`BOX_WEIGHT_BUDGET.background`). Orders and the margin watch have theirs apart. */
const OUR_SHARE = 300;
const BTC = 'BTC-PERP';
type Door = OwnRuleWatchDeps['door'];
const a = parseAmount;
const MINUTE = 60_000;
const NOON = Date.parse('2027-01-01T12:00:00Z');

interface Person {
  readonly owner: string;
  entry: Amount;
  held: Amount;
  cash: Amount;
  funding: UserVenueFundingPayment[];
  fills: UserVenueFill[];
  orders: UserVenueOrder[];
  reachedAt: Date | null;
  cancelledAt: number[];
}

/**
 * A hundred people with a limit of 1,000 and their desk closed, each long 0.1 BTC from 50,000 and bidding for 1 more at 49,950. The venue
 * answers as Hyperliquid does and adds up what each read weighs there, with the same answers kept for as long. Over its share it turns a read
 * down.
 */
function crowd(size: number, begins = NOON) {
  let now = begins;
  let mark = a('50000');
  const spent: { at: number; weight: number }[] = [];
  const keptUntil = new Map<string, number>();
  const weighs = (name: string, weight: number, keepMs: number): void => {
    if ((keptUntil.get(name) ?? 0) > now) return;
    const used = spent.filter((one) => one.at > now - MINUTE).reduce((sum, one) => sum + one.weight, 0);
    if (used + weight > OUR_SHARE)
      throw new VenueRefusalError({ venueId: 'TEST', code: 'venue_down', detail: 'TEST: the share is spent', retryAfterSeconds: 5 });
    spent.push({ at: now, weight });
    keptUntil.set(name, now + keepMs);
  };
  const people = Array.from({ length: size }, (_, i): Person => {
    const owner = `0x${String(i + 1).padStart(40, '0')}`;
    const bid = partial<UserVenueOrder>({
      symbol: BTC,
      side: 'buy',
      price: a('49950'),
      remaining: a('1'),
      reduceOnly: false,
      status: 'open',
      venueClientOrderId: `id-${i}`,
    });
    return {
      owner,
      entry: a('50000'),
      held: a('0.1'),
      cash: a('0'),
      funding: [],
      fills: [],
      orders: [bid],
      reachedAt: null,
      cancelledAt: [],
    };
  });
  const of = (account: Pick<UserVenueAccount, 'owner'>) => people.find((one) => one.owner === account.owner)!;
  const asOf = <T>(value: T) => ({ value, asOf: new Date(now), venueId: 'TEST' });
  const positionsOf = (p: Person): UserVenuePosition[] =>
    p.held === ZERO
      ? []
      : [
          partial<UserVenuePosition>({
            symbol: BTC,
            side: 'long',
            size: p.held,
            entryPrice: p.entry,
            markPrice: mark,
            unrealisedPnl: mul(p.held, sub(mark, p.entry)),
          }),
        ];
  const venue = partial<UserVenue>({
    venue: { id: 'TEST', displayName: 'TEST venue', kind: 'external-dex', sequencedDepth: false, proofLevel: 'partner-sandbox' },
    async positions(account) {
      weighs(`state ${account.owner}`, 2, 2_000);
      return asOf(positionsOf(of(account)));
    },
    async balanceGlance(account) {
      weighs(`state ${account.owner}`, 2, 2_000);
      weighs(`spot ${account.owner}`, 2, 2_000);
      const { cash } = of(account);
      return asOf({ spot: [], perps: { asset: 'USDC-PERP', total: cash, settled: cash } });
    },
    async openOrders(account) {
      weighs(`orders ${account.owner}`, 20, 15_000);
      return asOf([...of(account).orders]);
    },
    async fills(account, since, _past, opts) {
      weighs(`fills ${account.owner}`, 20, opts?.fresh ? 0 : 45_000);
      weighs(`slices ${account.owner}`, 20, opts?.fresh ? 0 : 45_000);
      return asOf(of(account).fills.filter((one) => one.filledAt >= since));
    },
    async fundingPayments(account, since) {
      weighs(`funding ${account.owner}`, 20, 45_000);
      return asOf(of(account).funding.filter((one) => one.periodAt >= since));
    },
    async markets(account) {
      if (account) weighs(`fees ${account.owner}`, 20, 30 * MINUTE);
      return asOf([partial<UserVenueMarket>({ symbol: BTC, kind: 'perpetual' })]);
    },
    async perpetualPrices() {
      weighs('prices', 20, 15_000);
      return asOf([{ symbol: BTC, markPrice: mark }]);
    },
    async candles(_symbol, _interval, range) {
      const before = typeof range === 'number' ? undefined : range.openBefore;
      if (!before) throw new Error('TEST: only the price a day began with is asked for');
      weighs('candle', 20, 15_000);
      return asOf([partial<VenueCandle>({ openAt: new Date(before.getTime() - 60 * MINUTE), closePrice: a('50000') })]);
    },
  });
  const door = partial<OwnRuleWatchDeps['door']>({
    venue: async () => venue,
    placedOrderKeys: async (_who, { owner }) =>
      of({ owner }).orders.map((o) => ({
        venueClientOrderId: o.venueClientOrderId!,
        clientOrderKey: `key ${owner} ${o.venueClientOrderId}`,
      })),
    storedByPrefix: async () => [],
    prepare: async (_who, { owner, actionKey }) =>
      partial<Awaited<ReturnType<Door['prepare']>>>({
        actionKey: actionKey ?? `to ${owner}`,
        prepared: partial<PreparedVenueAction>({ digest: '0x00' }),
      }),
    submit: async (_who, actionKey) => {
      const [, owner = '', id] = actionKey.split(/[ :]/).slice(-4);
      const person = of({ owner });
      person.cancelledAt.push(now);
      person.orders = person.orders.filter((o) => o.venueClientOrderId !== id);
      return partial<SubmitAnswer>({ outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: new Date(now) } });
    },
  });
  const row = (p: Person): DailyLossRecord => ({
    userId: p.owner,
    venueId: 'TEST',
    owner: p.owner,
    asset: 'USDC',
    active: { mode: 'blocking', limit: a('1000') },
    pending: null,
    reachedAt: p.reachedAt,
    createdAt: new Date(NOON),
    updatedAt: new Date(NOON),
  });
  const counted = new Map<string, CountedDay>();
  const signed: { readonly owner: string; readonly subAccount: null; readonly at: Date }[] = [];
  const open = () =>
    new OwnRuleWatch({
      door,
      limits: {
        blocking: async () => people.map(row),
        get: async ({ owner }) => row(of({ owner })),
        noteReached: async ({ owner }, at) => (of({ owner }).reachedAt ??= at),
        countedDay: async ({ owner }) => counted.get(owner) ?? null,
        keepCounted: async ({ owner }, day) => void (day ? counted.set(owner, day) : counted.delete(owner)),
      },
      coolDowns: { holding: async () => [], pausing: async () => [] },
      orderedSince: async (_venueId, since) => signed.filter((one) => one.at >= since),
      keys: {
        signingKeyFor: async () => ({
          signer: partial<PrivateKeyAccount>({ address: '0x01', signTypedData: async () => '0x00' as const }),
          key: partial<ServerAgentKey>({ agentAddress: '0x01' }),
        }),
      },
      tellStays: async () => {},
      now: () => new Date(now),
    });
  let watch = open();
  return {
    people,
    /** The service starts anew. The venue's server, which keeps answers, goes on. */
    restart: () => void (watch = open()),
    price: (to: string) => (mark = a(to)),
    /** They open and close a trade in another market, and nothing but the money shows it. */
    loses(p: Person, loss: string) {
      p.cash = sub(p.cash, a(loss));
      const fill = { symbol: 'ETH-PERP', amount: a('1'), venueFee: ZERO, builderFee: ZERO, feeAsset: 'USDC', filledAt: new Date(now) };
      p.fills.push(
        partial<UserVenueFill>({ ...fill, fillId: 'in', side: 'buy', price: a('3000'), realisedPnl: ZERO, positionBefore: ZERO }),
        partial<UserVenueFill>({
          ...fill,
          fillId: 'out',
          side: 'sell',
          price: sub(a('3000'), a(loss)),
          realisedPnl: sub(ZERO, a(loss)),
          positionBefore: a('1'),
        }),
      );
    },
    /** They sign one more order here that waits. */
    bids(p: Person) {
      p.orders.push({ ...p.orders[0]!, venueClientOrderId: `id-${p.owner}-more` });
      signed.push({ owner: p.owner, subAccount: null, at: new Date(now) });
    },
    /** Their bid fills. */
    fillsBid(p: Person) {
      const [bid] = p.orders;
      const before = p.held;
      if (!bid) throw new Error('TEST: nothing waits');
      p.orders = [];
      p.cash = sub(p.cash, mul(bid.price, bid.remaining));
      p.entry = bid.price;
      p.held = add(p.held, bid.remaining);
      p.fills.push(
        partial<UserVenueFill>({
          fillId: p.owner,
          symbol: BTC,
          side: 'buy',
          price: bid.price,
          amount: bid.remaining,
          venueFee: ZERO,
          builderFee: ZERO,
          feeAsset: 'USDC',
          realisedPnl: ZERO,
          filledAt: new Date(now),
          positionBefore: before,
        }),
      );
    },
    async run(ms: number, until: () => boolean = () => false) {
      const from = now;
      for (const end = now + ms; now < end && !until(); now += 5_000) {
        if (now % (60 * MINUTE) === 0)
          for (const p of people) {
            // Funding, as it is paid every hour.
            p.cash = sub(p.cash, a('0.5'));
            p.funding.push(partial<UserVenueFundingPayment>({ asset: 'USDC', amount: a('-0.5'), periodAt: new Date(now) }));
          }
        await watch.tick();
      }
      return now - from;
    },
  };
}

describe('a limit for the day with a hundred desks closed', () => {
  // Catches: a round that takes longer the more people have a limit, so that a waiting order still fills after it was reached (#17515).
  it('cancels for the one whose limit is reached within a minute, whoever it is, also on the next day', async () => {
    for (const [i, hours] of [
      [99, 1],
      [3, 13],
    ] as const) {
      const w = crowd(100);
      const p = w.people[i]!;
      // They lose 1,010 at 48,990 and everybody else 101.
      p.held = a('1');
      await w.run(hours * 60 * MINUTE + 10 * MINUTE);
      w.price('48990');
      expect(await w.run(30 * MINUTE, () => p.cancelledAt.length > 0)).toBeLessThanOrEqual(MINUTE);
      await w.run(10 * MINUTE);
      expect(p.cancelledAt).toHaveLength(1);
      expect(w.people.filter((one) => one.reachedAt !== null)).toEqual([p]);
    }
  });

  // Catches: an order that filled with the desk closed, and a loss on it that nobody adds up before the round comes by.
  it('sees within a minute what an order lost that filled since the last look', async () => {
    const w = crowd(100);
    const p = w.people[88]!;
    await w.run(70 * MINUTE);
    w.price('49940');
    w.fillsBid(p);
    await w.run(MINUTE);
    w.price('48900');
    expect(await w.run(30 * MINUTE, () => p.reachedAt !== null)).toBeLessThanOrEqual(MINUTE);
    expect(w.people.filter((one) => one.reachedAt !== null)).toEqual([p]);
  });

  // Catches: a crash in which those who were helped already are asked about again and again, and the others wait for it.
  it('has cancelled for everybody within ten minutes when all reach their limit at once', async () => {
    const w = crowd(100);
    for (const p of w.people) p.held = a('1');
    await w.run(55 * MINUTE);
    w.price('48900');
    await w.run(10 * MINUTE);
    expect(w.people.filter((p) => p.cancelledAt.length !== 1)).toEqual([]);
  });

  // Catches: a crash right after the hourly funding or a restart, when every day was counted anew from its fills first (#21947).
  it.each([
    { when: 'ten minutes after the hourly funding', begins: '12:00', after: 130, restart: false },
    { when: 'ten minutes after a restart', begins: '12:00', after: 90, restart: true },
    { when: 'ten minutes after midnight', begins: '22:00', after: 130, restart: false },
  ])('has cancelled for everybody within ten minutes in a crash $when', async ({ begins, after, restart }) => {
    const w = crowd(100, Date.parse(`2027-01-01T${begins}:00Z`));
    for (const p of w.people) p.held = a('1');
    await w.run(after * MINUTE);
    if (restart) {
      w.restart();
      await w.run(10 * MINUTE);
    }
    w.price('48900');
    expect(await w.run(60 * MINUTE, () => w.people.every((p) => p.cancelledAt.length > 0))).toBeLessThanOrEqual(10 * MINUTE);
    expect(w.people.every((p) => p.cancelledAt.length === 1)).toBe(true);
  });

  // NOT covered: a restart and the hourly funding within the same ten minutes. The last one then goes after 13 minutes.

  // Catches: a loss taken for funding, because both moved the money within the same hour, or while the service stood still.
  it.each([false, true])('counts a trade that was opened and closed in the hour of the funding, after a restart: %s', async (restart) => {
    const w = crowd(1);
    const [p] = w.people;
    await w.run(55 * MINUTE);
    w.loses(p!, '1200');
    if (restart) w.restart();
    await w.run(20 * MINUTE);
    expect(p!.reachedAt).not.toBeNull();
    expect(p!.cancelledAt).toHaveLength(1);
  });

  // Catches: what a trade lost days ago, taken for today's loss, because it grew while the service stood still and the kept day no longer fits.
  it('counts the day whole where the holding changed while the service stood still', async () => {
    const w = crowd(1);
    const [p] = w.people;
    await w.run(20 * MINUTE);
    w.price('49950');
    w.fillsBid(p!);
    p!.entry = a('51100');
    w.restart();
    await w.run(20 * MINUTE);
    expect(p).toMatchObject({ reachedAt: null, cancelledAt: [] });
  });

  // Catches: an order signed after the last look at the waiting ones, which stays and fills after the limit was reached.
  it('takes back the order that was signed a moment before the crash too', async () => {
    const w = crowd(1);
    const [p] = w.people;
    p!.held = a('1');
    await w.run(60 * MINUTE + 30_000);
    w.bids(p!);
    w.price('48900');
    await w.run(MINUTE);
    expect(p).toMatchObject({ orders: [], reachedAt: expect.any(Date) });
  });

  // Catches: money that left for the wallet, taken for a loss. A reached limit stands for the rest of the day, so this one can't be taken back.
  it('never takes a withdrawal for a loss', async () => {
    const w = crowd(1);
    await w.run(20 * MINUTE);
    w.people[0]!.cash = a('-5000');
    await w.run(20 * MINUTE);
    expect(w.people[0]).toMatchObject({ reachedAt: null, cancelledAt: [] });
  });
});
