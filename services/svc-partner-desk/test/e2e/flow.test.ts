import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { InviteView } from '@intafaced/partner-desk-contract';
import { Person, addressOf, call, newWallet } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { World } from '../support/world.js';

let world: World;
/**
 * A difference counts when it is still there after twice the time that an answer of the exchange can be old. Its one server is always up to
 * date here, so that time can be short: what is learnt is the difference, and not the wait before it.
 */
const NO_OLD_ANSWERS = { VENUE_LAG_MS: '1000' };
afterEach(() => world?.close());
beforeAll(() => World.startAhead());
afterAll(() => World.endAhead());

/** The statement, once the venue's total has been read after the last trade. */
const checked = (leader: Person, deskId: string): Promise<FullStatement> =>
  until(
    'the check',
    () => leader.statement(deskId),
    (s) => s.result !== 'pending',
  );
const addRewards = (address: string, amount: string) => call(world.venueUrl, 'POST', '/_fake/user', { address, addRewards: amount });
const fillPart = (oid: string | null, size: string) => call(world.venueUrl, 'POST', '/_fake/fill', { oid: Number(oid), size });

describe('the whole flow through the HTTP API', () => {
  it('create desk, invite, join, approve, prepare, sign, submit, fills, and a statement that adds up to the last decimal', async () => {
    world = await World.open();
    const leader = await world.person('0');
    const friend = addressOf(newWallet());
    await world.give(friend, '0');
    const desk = await leader.createDesk('Night desk', [
      { address: leader.address, share: 50_000 },
      { address: friend, share: 12_345 },
    ]);

    const invite = await call<InviteView>(world.serviceUrl, 'GET', `/v1/invites/${desk.inviteCode}`);
    expect(invite.terms).toMatchObject({
      feePercent: '0.05%',
      feePerThousandDollars: '0.5',
      maximumFeePercent: '0.05%',
      intafacedPerThousandDollars: '0.188275',
    });

    await world.set({ pieces: 3 });
    const member = await world.member(desk);
    const orders = [];
    for (let i = 0; i < 10; i++) {
      const eth = i % 2 === 1;
      orders.push(
        await member.trade(`trade-${i}`, {
          coin: eth ? 'ETH' : 'BTC',
          limitPrice: eth ? '4000' : '50000',
          size: `${eth ? '0.' : '0.0'}${1237 + i * 13}`,
        }),
      );
    }
    expect(orders.every((o) => o.state === 'filled' && o.fills.length === 3)).toBe(true);
    for (const o of orders) {
      expect(formatAmount(o.paid.reduce((sum, p) => sum + parseAmount(p.amount), 0n))).toBe(o.appFee);
      expect(o.paid.map((p) => p.role)).toEqual(['recipient', 'recipient', 'intafaced']);
    }

    const statement = await checked(leader, desk.id);
    expect(statement.result).toBe('adds_up');
    expect(statement.totals.orders).toBe(10);
    expect(statement.fills).toHaveLength(30);
    const venue = await world.venueState();
    expect(venue.orders).toHaveLength(10);
    expect(venue.orders[0]!.builder).toEqual({
      b: world.builder,
      f: 50,
      s: [
        { b: leader.address, s: 50_000 },
        { b: friend, s: 12_345 },
      ],
    });
    expect(statement.totals.feeCharged).toBe(formatAmount(venue.fills.reduce((sum, f) => sum + parseAmount(f.builderFee!), 0n)));
    for (const r of statement.recipients) {
      expect(r.check.creditedByVenue).toBe(venue.rewards[r.address]);
      expect(r.check.earned).toBe(r.earned);
      expect(parseAmount(r.check.difference!)).toBe(parseAmount(venue.rewards[r.address]!) - parseAmount(r.earned));
    }

    // What it is proven by adds up in itself: the trades to the volume, and the parts to what was earned.
    const total = (amounts: string[]) => formatAmount(amounts.reduce((sum, a) => sum + parseAmount(a), 0n));
    const shares = statement.fills.flatMap((x) => x.shares);
    for (const r of statement.recipients) expect(total(shares.filter((s) => s.address === r.address).map((s) => s.amount))).toBe(r.earned);
    // The member sees each of their trades in full, with what the leader earned from it.
    for (const o of orders) expect(await member.order(o.id)).toMatchObject({ fills: o.fills, paid: o.paid });
  });

  it('a resting order, filled in parts over time, keeps the split it was signed with; the next one takes the new split', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk(50_000);
    const resting = await member.trade('old', { tif: 'Gtc', limitPrice: '49000' });
    expect(resting).toMatchObject({ state: 'open', splitVersion: 1 });
    const friend = addressOf(newWallet());
    await world.give(friend, '0');
    await leader.newSplit(desk.id, [{ address: friend, share: 20_000 }]);

    await fillPart(resting.venueOrderId, '0.005');
    await until(
      'the first part',
      () => member.order(resting.id),
      (o) => o.fills.length === 1 && o.state === 'open',
    );
    // Leaving does not lose what an order still open at the venue pays.
    await member.leave(desk.id);
    await fillPart(resting.venueOrderId, '0.015');
    const done = await until(
      'the rest',
      () => member.order(resting.id),
      (o) => o.state === 'filled' && o.fills.length === 2,
    );
    expect(done.paid).toEqual([
      { address: leader.address, role: 'recipient', amount: '0.25' },
      { address: world.builder, role: 'intafaced', amount: '0.25' },
    ]);

    await member.joinAndApprove(desk);
    const next = await member.trade('new');
    expect(next).toMatchObject({
      splitVersion: 2,
      paid: [
        { address: friend, amount: '0.1' },
        { address: world.builder, amount: '0.4' },
      ],
    });
    const statement = await checked(leader, desk.id);
    expect(statement.result).toBe('adds_up');
    expect(Object.fromEntries(statement.recipients.map((r) => [r.address, r.earned]))).toEqual({
      [friend]: '0.1',
      [leader.address]: '0.25',
    });
  });

  it('an open order whose size the venue reports late, and a reduce-only order the venue cut down: nothing is missed and nothing waits for ever', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await world.set({ staleOpenSize: true });
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    await fillPart(resting.venueOrderId, '0.005');
    // Nobody asks: the service finds the part on its own.
    await until(
      'the part',
      () => world.sql`SELECT 1 FROM partner_desk.fills`,
      (rows) => rows.length === 1,
    );
    const cut = await member.trade('cut', { side: 'sell', size: '0.02', reduceOnly: true });
    expect(cut).toMatchObject({ state: 'filled', filledSize: '0.005', appFee: '0.125' });
    const statement = await checked(leader, desk.id);
    expect(statement).toMatchObject({
      result: 'adds_up',
      ordersWithFillsToCome: 0,
      totals: { orders: 2, feeCharged: '0.25', earned: '0.125' },
    });
  });

  it('the same trade id on two coins is two fills', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await world.set({ repeatTradeIdsFrom: 777 });
    await member.trade('btc');
    await member.trade('eth', { coin: 'ETH', size: '0.25', limitPrice: '4000' });
    const statement = await checked(leader, desk.id);
    expect((await world.venueState()).fills.map((f) => `${f.coin} ${f.tid}`)).toEqual(['BTC 777', 'ETH 777']);
    expect(statement.fills.map((f) => f.coin)).toEqual(['BTC', 'ETH']);
    expect(statement.result).toBe('adds_up');
  });
});

describe('the statement tells the truth when the venue and we do not agree', () => {
  it.each(['floor8', 'floor6', 'exact', 'from_nominal_fee'])(
    'the venue rounds shares by "%s": ours stay exact, and the difference is shown in full',
    async (rounding) => {
      world = await World.open();
      const { leader, desk, member } = await world.desk(33_333);
      await world.set({ rounding, pieces: 4 });
      for (let i = 0; i < 3; i++) await member.trade(`r${i}`, { size: '0.01237' });
      const s = await checked(leader, desk.id);
      const credited = parseAmount((await world.venueState()).rewards[leader.address]!);
      expect(s.recipients[0]!.check.creditedByVenue).toBe(formatAmount(credited));
      expect(s.recipients[0]!.check.difference).toBe(formatAmount(credited - parseAmount(s.recipients[0]!.earned)));
      expect(s.result).toBe('adds_up');
    },
  );

  it('a venue that pays too little: the amount, the time and the trade', async () => {
    world = await World.open(NO_OLD_ANSWERS);
    const { leader, desk, member } = await world.desk();
    await world.set({ underpayPercent: 10 });
    await member.trade('short');
    const s = await checked(leader, desk.id);
    expect(s.result).toBe('mismatch');
    expect(s.recipients[0]!.check).toMatchObject({ earned: '0.25', creditedByVenue: '0.225', difference: '-0.025' });
    const [trade] = s.fills;
    expect(s.recipients[0]!.check.differences).toMatchObject([
      {
        kind: 'less',
        amount: '0.025',
        trades: [{ tradeId: trade!.tradeId, orderId: trade!.orderId, at: trade!.at, coin: 'BTC', amount: '0.25' }],
        tradesOfOtherDesks: 0,
      },
    ]);
    const { after, by } = s.recipients[0]!.check.differences[0]!;
    expect([after < trade!.at, trade!.at < by]).toEqual([true, true]);
    expect(s.recipients[0]!.check.reason).toMatch(
      /^0\.025 USDC less than your trades, between .* UTC\. The trade in that time was not paid in full\.$/,
    );
  });

  it('other income: more than the trades, by how much and when, also on an address that earned elsewhere before', async () => {
    world = await World.open(NO_OLD_ANSWERS);
    const { leader, desk, member } = await world.desk();
    await member.trade('one');
    await checked(leader, desk.id);
    await addRewards(leader.address, '5');
    const more = await until(
      'the difference',
      () => leader.statement(desk.id),
      (x) => x.result === 'mismatch',
    );
    expect(more.recipients[0]!.check).toMatchObject({
      difference: '5',
      othersPaid: true,
      differences: [{ kind: 'more', amount: '5', trades: [] }],
    });

    const used = await world.person('0');
    await addRewards(used.address, '12.5');
    const second = await used.createDesk('Used address', [{ address: used.address, share: 50_000 }]);
    const trader = await world.member(second);
    await trader.trade('two');
    await addRewards(used.address, '3');
    const mixed = await until(
      'the reading',
      () => used.statement(second.id),
      (x) => x.result === 'mismatch',
    );
    expect(mixed.recipients[0]!.check).toMatchObject({
      earned: '0.25',
      creditedByVenue: '3.25',
      difference: '3',
      differences: [{ kind: 'more', amount: '3' }],
    });
  });

  it('one address paid by two desks: each desk shows its own part, and the check counts both', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    const second = await leader.createDesk('Day desk', [{ address: leader.address, share: 20_000 }]);
    const other = await world.member(second);
    await member.trade('a');
    await other.trade('b');
    const s = await checked(leader, desk.id);
    expect(s.recipients[0]).toMatchObject({
      earned: '0.25',
      check: { result: 'adds_up', earnedFromOtherDesks: '0.1', creditedByVenue: '0.35', difference: '0' },
    });
  });

  it('a finished day is closed once and never changes; trades of the next day are not in it', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('today');
    // As on any day, the total is read before anything else happens. Here the clock jumps to the next day right after it.
    await checked(leader, desk.id);
    const midnight = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const [today, tomorrow] = [0, 1].map((n) => new Date(midnight + n * 86_400_000).toISOString().slice(0, 10));
    await world.set({ clockOffsetMs: 86_400_000 });
    const query = `?from=${today}&to=${tomorrow}`;
    const closed = await until(
      'closing',
      () => leader.statement(desk.id, query),
      (s) => s.state === 'closed',
    );
    expect(closed).toMatchObject({ result: 'matched', totals: { orders: 1, earned: '0.25' } });
    await member.trade('tomorrow');
    expect(await leader.statement(desk.id, query)).toEqual(closed);
    expect((await leader.statement(desk.id, `?from=${tomorrow}`)).totals.orders).toBe(1);
  });
});

it('sign-in: a challenge works once, and only for its own wallet', async () => {
  world = await World.open();
  const wallet = newWallet();
  const thief = newWallet();
  const ask = () =>
    call<{ nonce: string; message: string }>(world.serviceUrl, 'POST', '/v1/session/challenge', { address: wallet.address });
  const open = async (c: { nonce: string; message: string }, by = wallet) =>
    call(world.serviceUrl, 'POST', '/v1/session', { nonce: c.nonce, signature: await by.signMessage({ message: c.message }) });
  const first = await ask();
  await expect(open(first, thief)).rejects.toMatchObject({ code: 'session.signature_wrong' });
  await expect(open(first)).rejects.toMatchObject({ code: 'session.challenge_unknown' });
  const second = await ask();
  await open(second);
  await expect(open(second)).rejects.toMatchObject({ code: 'session.challenge_unknown' });
  await expect(new Person(world.serviceUrl).get('/v1/me')).rejects.toMatchObject({ code: 'session.required' });
});

// Catches: it goes, and the round that reads old approvals again goes through every order there is, which holds up all desks once they have grown
// (#19670); every other test passes without it, because its tables are small.
it('whether a member ordered since a moment has an index', async () => {
  world = await World.open();
  const rows = await world.sql`SELECT indexdef FROM pg_indexes WHERE schemaname = 'partner_desk' AND indexname = 'order_intents_by_member'`;
  expect(rows.map((row) => row.indexdef)).toEqual([
    'CREATE INDEX order_intents_by_member ON partner_desk.order_intents USING btree (member_id, submitted_ms)',
  ]);
});
