/**
 * A leader's day with five members and 125 trades, held against what the exchange itself wrote down. The other files look at one or two trades
 * at a time; a last digit that is lost on each one only shows in the sum of many.
 */
import { until } from '@intafaced/feature-test-kit';
import { abs, formatAmount, parseAmount } from '@intafaced/money-math';
import type { OrderView } from '@intafaced/partner-desk-contract';
import { afterEach, describe, expect, it } from 'vitest';
import { checked, DAY, offsetTo } from '../support/break.js';
import { addressOf, newWallet, type Person } from '../support/client.js';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
/** Tomorrow on the exchange's clock, so that the whole of it is still to come. */
const midnight = Date.parse(`${dayOf(Date.now() + DAY)}T00:00:00Z`);
const sum = (amounts: readonly string[]): bigint => amounts.reduce((all, amount) => all + parseAmount(amount), 0n);
const sorted = (amounts: readonly string[]): string[] => amounts.map((amount) => formatAmount(parseAmount(amount))).toSorted();

/** Sizes whose fee has more decimals than the exchange writes, so that every trade leaves something to round. */
const TRADES = [
  { coin: 'DOGE', limitPrice: '0.25', size: (n: number) => String(43 + 2 * n) },
  { coin: 'BTC', limitPrice: '50000', size: (n: number) => (0.00021 + n / 100_000).toFixed(5) },
  { coin: 'HYPE', limitPrice: '35', size: (n: number) => (0.31 + n / 100).toFixed(2) },
] as const;

/** How the exchange rounds is not written down anywhere. The usual run takes one way, `pnpm test:long` all four. */
const ROUNDINGS = (['floor8', 'floor6', 'exact', 'from_nominal_fee'] as const).slice(0, process.env.PARTNER_DESK_SHORT ? 1 : 4);

describe('a whole day of a leader against the books of the exchange', () => {
  // Catches: a cent that the statement adds or drops over many trades, a changed share that reaches back or comes too early, a member who left and
  // is still counted, and a difference that is called something other than the exchange's own rounding.
  it.each(ROUNDINGS)('125 trades of five members, a changed share and one who left, when the exchange rounds by %s', async (rounding) => {
    // A quarter of a hundredth of a percent, as the app really takes it: with it the fee of a trade has seven decimals.
    world = await World.open({ PARTNER_DESK_APP_FEE_TENTHS_BP: '25' });
    await world.set({ rounding, clockOffsetMs: offsetTo(midnight, 9 * 3_600_000) });
    const { leader, desk, member } = await world.desk(33_333);
    const members = [member];
    while (members.length < 5) members.push(await world.member(desk));
    const [first, second, third, late, leaves] = members as [Person, Person, Person, Person, Person];
    const partner = addressOf(newWallet());
    await world.give(partner, '0');

    let no = 0;
    /** Each of them buys or sells this often, all at once and each in their own order. */
    const trade = async (people: readonly Person[], times: number): Promise<void> => {
      await Promise.all(
        people.map(async (person) => {
          for (let i = 0; i < times; i += 1) {
            const n = (no += 1);
            const { coin, limitPrice, size } = TRADES[n % TRADES.length]!;
            const order = await person.trade(`trade-${n}`, { coin, limitPrice, size: size(n), side: n % 2 ? 'buy' : 'sell' });
            expect(order.state).toBe('filled');
          }
        }),
      );
    };

    await trade(members, 12);
    // Everybody also leaves an order in the book. It carries the share of today's terms, whatever is agreed before it fills.
    const waiting: OrderView[] = [];
    for (const [i, person] of members.entries()) {
      const order = await person.trade(`waiting-${i}`, { coin: 'SOL', limitPrice: '190', size: `0.${13 + 2 * i}`, tif: 'Gtc' });
      expect(order.state).toBe('open');
      waiting.push(order);
    }
    await leader.newSplit(desk.id, [
      { address: leader.address, share: 41_667 },
      { address: partner, share: 12_345 },
    ]);
    // One reads the new share late. Until then nothing of theirs is sent, and nobody else waits for them.
    for (const person of [first, second, third, leaves]) await person.acceptSplit(desk.id, 2);
    await expect(late.trade('before-the-yes')).rejects.toMatchObject({ code: 'split.not_accepted' });
    await leaves.leave(desk.id);
    await expect(leaves.trade('after-leaving')).rejects.toMatchObject({ code: 'member.not_in_a_desk' });
    await leaves.byHand(world.venueUrl, await world.venueTime(), 'buy', '0.00021');
    await trade([first, second, third], 15);
    await late.acceptSplit(desk.id, 2);
    await trade([late], 15);
    for (const order of waiting) await world.fill(order.venueOrderId, order.size);

    const { books, fills, orders } = await world.venueState();
    const withFee = fills.filter((fill) => fill.builderFee !== undefined);
    expect(withFee).toHaveLength(125);
    const statement = await checked(leader, desk.id);
    expect(statement).toMatchObject({ result: 'adds_up', totals: { orders: 125 }, warnings: [] });
    expect(sum([statement.totals.feeCharged])).toBe(sum(withFee.map((fill) => fill.builderFee!)));

    // The share of every trade is the one this member had agreed to when it was made.
    const byTrade = new Map(statement.fills.map((fill) => [fill.tradeId, fill]));
    for (const fill of withFee) {
      const order = orders.find((one) => one.oid === fill.oid)!;
      const mine = byTrade.get(String(fill.tid))!;
      expect(mine.appFee).toBe(formatAmount(parseAmount(fill.builderFee!)));
      const agreed = order.builder.s.map((part) => [part.b, formatAmount((parseAmount(fill.builderFee!) * BigInt(part.s)) / 100_000n)]);
      const shown = mine.shares.filter((share) => share.role === 'recipient').map((share) => [share.address, share.amount]);
      expect(Object.fromEntries(shown), `trade ${fill.tid}`).toEqual(Object.fromEntries(agreed));
    }
    const splitsOf = (person: Person) => statement.fills.filter((fill) => fill.account === person.address).map((fill) => fill.splitVersion);
    expect(splitsOf(late).toSorted()).toEqual([...Array<number>(13).fill(1), ...Array<number>(15).fill(2)]);
    expect(splitsOf(leaves)).toEqual(Array<number>(13).fill(1));

    const against = (view: typeof statement): void => {
      for (const address of [leader.address, partner]) {
        const credited = books.filter((row) => row.address === address);
        const { earned, check } = view.recipients.find((one) => one.address === address)!;
        expect(sum([check.creditedByVenue!]), address).toBe(sum(credited.map((row) => row.paid)));
        expect(sum([earned]) + sum([check.difference!]), address).toBe(sum([check.creditedByVenue!]));
        expect(check.differences, address).toEqual([]);
        // What is left between the two is rounding, less than one last digit for each trade.
        const most = { floor8: 8, floor6: 6, exact: 18, from_nominal_fee: 6 }[rounding];
        expect(abs(sum([check.difference!])) < BigInt(credited.length) * 10n ** BigInt(18 - most), address).toBe(true);
        if (rounding === 'exact') expect(check.difference).toBe('0');
        else expect(check.reason).toContain('that is all of the difference');
      }
    };
    against(statement);

    // The same day once it is closed.
    await world.set({ clockOffsetMs: offsetTo(midnight, DAY + 120_000) });
    const closed = await until(
      'closing',
      () => leader.statement(desk.id, `?from=${dayOf(midnight)}&to=${dayOf(midnight + DAY)}`),
      (view) => view.state === 'closed',
    );
    expect(closed).toMatchObject({ result: 'matched', version: 1, totals: statement.totals });
    against(closed);
    // And what the leader reads of it.
    const read = await leader.statementAsLeader(desk.id, `?from=${dayOf(midnight)}&to=${dayOf(midnight + DAY)}`);
    expect(read).toMatchObject({ result: 'matched', earned: closed.totals.earned });
    expect(read.recipients.map((one) => [one.address, one.credited, one.difference])).toEqual(
      closed.recipients.map((one) => [one.address, one.check.creditedByVenue, one.check.difference]),
    );
    expect(sorted(closed.fills.map((fill) => fill.appFee))).toEqual(sorted(withFee.map((fill) => fill.builderFee!)));
  });
});
