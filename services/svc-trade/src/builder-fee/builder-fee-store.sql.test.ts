import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type PreparedVenueAction, type UserVenueAccount } from '@intafaced/venue-contracts';
import { SqlPreparedActionStore } from '../venue/prepared-action-store.js';
import { BUILDER_FEE_READ_OVERLAP_MS, SqlBuilderFeeStore } from './builder-fee-store.js';
import { createTradeDatabase } from '../trade-database.testkit.js';

const USER = '11111111-1111-4111-8111-1111111111b1';
const OWNER = '0x00000000000000000000000000000000000000a1';

const prepared = (nonce: string, price: string): PreparedVenueAction => ({
  venueId: 'test-venue-sim',
  account: { venueId: 'test-venue-sim', owner: OWNER, subAccount: null },
  signer: { role: 'owner', address: OWNER },
  intent: {
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: parseAmount('0.123456789012345678'),
    price: parseAmount(price),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${USER}:sql:1`,
    builderFee: { builder: OWNER, feeBps: parseAmount('0.5') },
  },
  nonce,
  venueClientOrderId: '0x0123',
  typedData: { domain: { chainId: 84532 }, message: { payload: '{"amount":"0.123456789012345678"}' } },
  digest: `0xdigest${nonce}`,
  builderFee: { builder: OWNER, feeBps: parseAmount('0.5') },
  preparedAt: new Date('2026-11-08T19:00:00.000Z'),
});

describe('SqlBuilderFeeStore on Postgres (trade.venue_builder_fees)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  const account: UserVenueAccount = { venueId: 'test-venue-sim', owner: OWNER, subAccount: null };
  const fee = (fillId: string, at: string, status: 'posted' | 'refused' | 'not_our_order', acct = account) => ({
    venueId: 'test-venue-sim',
    fillId,
    userId: USER,
    account: acct,
    assetId: 'USDC',
    amount: parseAmount('0.000123456789012345'),
    filledAt: new Date(at),
    status,
    refusalCode: status === 'refused' ? 'ledger.asset_unknown' : null,
    ledgerTxId: status === 'posted' ? `tx-${fillId}` : null,
  });

  it('lists the accounts that sent an order with our builder fee, reading on from a minute before their latest recorded fill', async () => {
    const sql = db!.sql;
    const store = new SqlBuilderFeeStore(sql);
    const actions = new SqlPreparedActionStore(sql);
    const created = new Date('2026-11-09T10:00:00.000Z');
    await actions.insertOnce(USER, `order:${USER}:sql:1`, prepared('100', '60000'), created);
    expect(await store.accounts('test-venue-sim')).toEqual([]);
    await actions.signOnce(USER, `order:${USER}:sql:1`, { digest: '0xdigest100', signature: '0xsig', signedBy: OWNER }, created);
    expect(await store.accounts('test-venue-sim')).toEqual([{ userId: USER, account, since: created }]);
    expect(await store.accounts('another-venue')).toEqual([]);
    const later = new Date('2026-11-09T10:01:00.000Z');
    const OTHER = '22222222-2222-4222-8222-2222222222b2';
    await actions.insertOnce(OTHER, `order:${OTHER}:sql:1`, prepared('102', '60000'), later);
    await actions.signOnce(OTHER, `order:${OTHER}:sql:1`, { digest: '0xdigest102', signature: '0xsig', signedBy: OWNER }, later);
    expect(await store.accounts('test-venue-sim')).toEqual([{ userId: USER, account, since: created }]);
    await store.record(fee('f1', '2026-11-09T10:05:00.000Z', 'posted'), new Date('2026-06-01T00:00:00.000Z'));
    expect((await store.accounts('test-venue-sim'))[0]?.since).toEqual(
      new Date(Date.parse('2026-11-09T10:05:00.000Z') - BUILDER_FEE_READ_OVERLAP_MS),
    );
  });

  it('lists an account whose only order left together with its stop, so our fee on it is read and posted', async () => {
    const sql = db!.sql;
    const actions = new SqlPreparedActionStore(sql);
    const created = new Date('2026-11-09T11:00:00.000Z');
    const owner = '0x00000000000000000000000000000000000000c3';
    const key = `order:${USER}:sql:together`;
    const alone = prepared('300', '60000');
    if (alone.intent.kind !== 'place_order') throw new Error('the fixture is one order');
    const entry = { ...alone.intent, clientOrderKey: key };
    const stop = {
      ...entry,
      side: 'sell' as const,
      reduceOnly: true,
      clientOrderKey: `${key}:stop`,
      trigger: { role: 'stop_loss' as const, price: parseAmount('59000'), source: 'mark' as const },
    };
    const together = {
      ...alone,
      venueId: 'test-venue-together',
      account: { venueId: 'test-venue-together', owner, subAccount: null },
      intent: { kind: 'place_orders' as const, orders: [entry, stop], actionKey: key },
    };
    await actions.insertOnce(USER, key, together, created);
    await actions.signOnce(USER, key, { digest: '0xdigest300', signature: '0xsig', signedBy: owner }, created);
    const store = new SqlBuilderFeeStore(sql);
    expect(await store.accounts('test-venue-together')).toEqual([{ userId: USER, account: together.account, since: created }]);

    // An order placed elsewhere and changed here is signed as a replacement, with our fee on it, and may be all that this account ever sent.
    const changed = {
      ...together,
      venueId: 'test-venue-changed',
      account: { ...together.account, venueId: 'test-venue-changed' },
      intent: { kind: 'replace_order' as const, symbol: entry.symbol, venueClientOrderId: '0x0456', order: entry },
    };
    await actions.insertOnce(USER, `${key}:changed`, changed, created);
    await actions.signOnce(USER, `${key}:changed`, { digest: '0xdigest300', signature: '0xsig', signedBy: owner }, created);
    expect(await store.accounts('test-venue-changed')).toEqual([{ userId: USER, account: changed.account, since: created }]);
  });

  it('keeps a posted fill posted, replaces a refused one, and lists a period exactly, amounts to the last digit', async () => {
    const store = new SqlBuilderFeeStore(db!.sql);
    await store.record(fee('f2', '2026-11-09T11:00:00.000Z', 'refused'), new Date('2026-06-01T00:00:00.000Z'));
    await store.record(fee('f2', '2026-11-09T11:00:00.000Z', 'posted'), new Date('2026-06-01T00:00:00.000Z'));
    await store.record(fee('f2', '2026-11-09T11:00:00.000Z', 'refused'), new Date('2026-06-01T00:00:00.000Z'));
    const rows = await store.inPeriod('test-venue-sim', new Date('2026-11-09T11:00:00.000Z'), new Date('2026-11-09T12:00:00.000Z'));
    expect(rows).toEqual([fee('f2', '2026-11-09T11:00:00.000Z', 'posted')]);
    expect(await store.inPeriod('test-venue-sim', new Date('2026-11-09T10:00:00.000Z'), new Date('2026-11-09T11:00:00.000Z'))).toEqual([
      fee('f1', '2026-11-09T10:05:00.000Z', 'posted'),
    ]);
    await expect(db!.sql`UPDATE trade.venue_builder_fees SET ledger_tx_id = NULL WHERE fill_id = 'f2'`).rejects.toThrow(
      /venue_builder_fees_outcome_ck/,
    );
  });

  it('keeps one row per venue, account and fill: the two sides of one trade are two rows', async () => {
    const store = new SqlBuilderFeeStore(db!.sql);
    const other = { venueId: 'test-venue-sim', owner: '0x00000000000000000000000000000000000000b2', subAccount: null };
    const sub = { venueId: 'test-venue-sim', owner: OWNER, subAccount: '0x00000000000000000000000000000000000000c3' };
    const at = '2026-11-09T13:00:00.000Z';
    await store.record(fee('t1', at, 'posted'), new Date('2026-06-01T00:00:00.000Z'));
    await store.record(fee('t1', at, 'posted', other), new Date('2026-06-01T00:00:00.000Z'));
    await store.record(fee('t1', at, 'posted', sub), new Date('2026-06-01T00:00:00.000Z'));
    const rows = await store.inPeriod('test-venue-sim', new Date(at), new Date('2026-11-09T14:00:00.000Z'));
    expect(rows.map((r) => [r.account.owner, r.account.subAccount])).toEqual([
      [OWNER, null],
      [OWNER, sub.subAccount],
      [other.owner, null],
    ]);
    const keys = await db!.sql<{ venue_account: string }[]>`
      SELECT venue_account FROM trade.venue_builder_fees WHERE fill_id = 't1' ORDER BY venue_account`;
    expect(keys.map((k) => k.venue_account)).toEqual([OWNER, `${OWNER}/${sub.subAccount}`, other.owner]);
  });

  it('records "not our order" with no ledger transaction, replaced by a later outcome, never over a posted one (1b)', async () => {
    const store = new SqlBuilderFeeStore(db!.sql);
    const at = '2026-11-09T15:00:00.000Z';
    const period = [new Date(at), new Date('2026-11-09T16:00:00.000Z')] as const;
    await store.record(fee('n1', at, 'not_our_order'), new Date('2026-06-01T00:00:00.000Z'));
    expect(await store.inPeriod('test-venue-sim', ...period)).toEqual([fee('n1', at, 'not_our_order')]);
    // What is booked can be less than the fee on the order, when a leader got a part of it.
    const booked = { ...fee('n1', at, 'posted'), amount: parseAmount('0.000098765431209876') };
    await store.record(booked, new Date('2026-06-01T00:00:00.000Z'));
    await store.record(fee('n1', at, 'not_our_order'), new Date('2026-06-01T00:00:00.000Z'));
    expect(await store.inPeriod('test-venue-sim', ...period)).toEqual([booked]);
    await expect(
      db!.sql`UPDATE trade.venue_builder_fees SET status = 'not_our_order', refusal_code = NULL WHERE fill_id = 'n1'`,
    ).rejects.toThrow(/venue_builder_fees_outcome_ck/);
  });

  it('keeps the poster runs per venue: the last complete run and the last stop (1c)', async () => {
    const store = new SqlBuilderFeeStore(db!.sql);
    expect(await store.runState('test-venue-sim')).toEqual({ lastCompleteAt: null, lastStopAt: null, lastStop: null });
    const done = new Date('2026-11-10T01:00:00.000Z');
    await store.markComplete('test-venue-sim', done);
    const stop = {
      venueId: 'test-venue-sim',
      venueAccount: OWNER,
      fillId: 't6',
      code: 'ledger.idempotency_conflict',
      message: 'key booked with another body',
    };
    const stoppedAt = new Date('2026-11-10T01:00:10.000Z');
    await store.markStopped(stop, stoppedAt);
    expect(await store.runState('test-venue-sim')).toEqual({ lastCompleteAt: done, lastStopAt: stoppedAt, lastStop: stop });
    expect((await store.runState('another-venue')).lastCompleteAt).toBeNull();
  });

  it("reads one person's fees on one account since a time, oldest first, with each ledger transaction (J-derivatives-12 #4)", async () => {
    const store = new SqlBuilderFeeStore(db!.sql);
    const OTHER = '33333333-3333-4333-8333-3333333333c3';
    const mine = { ...account, owner: '0x00000000000000000000000000000000000000c1' };
    await store.record(fee('j12-a', '2026-11-12T10:00:00.000Z', 'posted', mine), new Date('2026-06-01T00:00:00.000Z'));
    await store.record(fee('j12-b', '2026-11-12T10:05:00.000Z', 'refused', mine), new Date('2026-06-01T00:00:00.000Z'));
    await store.record(
      { ...fee('j12-c', '2026-11-12T10:06:00.000Z', 'posted', mine), userId: OTHER },
      new Date('2026-06-01T00:00:00.000Z'),
    );
    await store.record(
      fee('j12-d', '2026-11-12T10:07:00.000Z', 'posted', { ...mine, subAccount: '0xsub' }),
      new Date('2026-06-01T00:00:00.000Z'),
    );
    const rows = await store.ofUser(USER, mine, new Date('2026-11-12T09:59:00.000Z'));
    expect(rows.map((r) => [r.fillId, r.status, r.ledgerTxId, r.amount])).toEqual([
      ['j12-a', 'posted', 'tx-j12-a', parseAmount('0.000123456789012345')],
      ['j12-b', 'refused', null, parseAmount('0.000123456789012345')],
    ]);
    expect((await store.ofUser(USER, mine, new Date('2026-11-12T10:01:00.000Z'))).map((r) => r.fillId)).toEqual(['j12-b']);
  });

  it('reads on from the oldest refused fill when it is older than a minute before the latest, so it is tried again (#10046)', async () => {
    const sql = db!.sql;
    const store = new SqlBuilderFeeStore(sql);
    await store.record(fee('r10046', '2026-11-20T10:06:00.000Z', 'refused'), new Date('2026-06-01T00:00:00.000Z'));
    await store.record(fee('n10046', '2026-11-20T10:05:30.000Z', 'not_our_order'), new Date('2026-06-01T00:00:00.000Z'));
    await store.record(fee('f10046', '2026-11-20T10:10:00.000Z', 'posted'), new Date('2026-06-01T00:00:00.000Z'));
    expect((await store.accounts('test-venue-sim'))[0]?.since).toEqual(new Date('2026-11-20T10:06:00.000Z'));
    await store.record({ ...fee('r10046', '2026-11-20T10:06:00.000Z', 'posted') }, new Date('2026-06-01T00:00:00.000Z'));
    expect((await store.accounts('test-venue-sim'))[0]?.since).toEqual(
      new Date(Date.parse('2026-11-20T10:10:00.000Z') - BUILDER_FEE_READ_OVERLAP_MS),
    );
  });
});

describe('SqlPreparedActionStore.sentBuilderFeeOrders on Postgres', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('names only orders this door stored for that account with our builder fee and signed', async () => {
    const actions = new SqlPreparedActionStore(db!.sql);
    const account = { owner: OWNER, subAccount: null };
    const at = new Date('2026-11-10T00:00:00.000Z');
    await actions.insertOnce(USER, `order:${USER}:sent:1`, prepared('200', '60000'), at);
    expect([...(await actions.sentBuilderFeeOrders('test-venue-sim', account, ['0x0123']))]).toEqual([]);
    await actions.signOnce(USER, `order:${USER}:sent:1`, { digest: '0xdigest200', signature: '0xsig', signedBy: OWNER }, at);
    expect([...(await actions.sentBuilderFeeOrders('test-venue-sim', account, ['0x0123', 'elsewhere']))]).toEqual(['0x0123']);
    expect([...(await actions.sentBuilderFeeOrders('test-venue-sim', { owner: '0xb2', subAccount: null }, ['0x0123']))]).toEqual([]);
    expect([...(await actions.sentBuilderFeeOrders('another-venue', account, ['0x0123']))]).toEqual([]);
    expect([...(await actions.sentBuilderFeeOrders('test-venue-sim', { owner: OWNER, subAccount: '0xc3' }, ['0x0123']))]).toEqual([]);
    expect([...(await actions.sentBuilderFeeOrders('test-venue-sim', account, []))]).toEqual([]);
    expect([
      ...(await actions.sentBuilderFeeOrders('test-venue-sim', { owner: OWNER.toUpperCase().replace('0X', '0x'), subAccount: null }, [
        '0x0123',
      ])),
    ]).toEqual(['0x0123']);
  });
});

describe('SqlPreparedActionStore: orders signed together are ours order by order (J-derivatives-03 #9)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTradeDatabase();
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  const leg = (part: string, reduceOnly: boolean) => ({
    kind: 'place_order' as const,
    symbol: 'ETH-PERP',
    side: 'sell' as const,
    type: 'market' as const,
    amount: parseAmount('1'),
    price: parseAmount('2900'),
    timeInForce: 'IOC' as const,
    reduceOnly,
    clientOrderKey: `reverse:${OWNER}:sql:${part}`,
    builderFee: { builder: OWNER, feeBps: parseAmount('0.5') },
  });
  const together: PreparedVenueAction = {
    ...prepared('300', '60000'),
    intent: { kind: 'place_orders', actionKey: `reverse:${OWNER}:sql`, orders: [leg('close', true), leg('open', false)] },
    venueClientOrderId: null,
    builderFee: null,
    digest: '0xdigest300',
  };
  const ids = ['close', 'open'].map((part) => venueClientOrderId('test-venue-sim', `reverse:${OWNER}:sql:${part}`));

  it('the fee poster, the recon and the routing view each read every order of the action by its own client id', async () => {
    const actions = new SqlPreparedActionStore(db!.sql);
    const account = { owner: OWNER, subAccount: null };
    const at = new Date('2026-11-15T00:00:00.000Z');
    await actions.insertOnce(USER, `order:${USER}:sent:1`, prepared('200', '60000'), at);
    await actions.signOnce(USER, `order:${USER}:sent:1`, { digest: '0xdigest200', signature: '0xsig', signedBy: OWNER }, at);
    await actions.recordOutcome(
      USER,
      `order:${USER}:sent:1`,
      { definite: true, accepted: true, venueRef: 'v1', order: null, asOf: at },
      at,
    );
    await actions.insertOnce(USER, `reverse:${OWNER}:sql`, together, at);
    expect([...(await actions.sentBuilderFeeOrders('test-venue-sim', account, ids))]).toEqual([]);
    await actions.signOnce(USER, `reverse:${OWNER}:sql`, { digest: '0xdigest300', signature: '0xsig', signedBy: OWNER }, at);
    expect([...(await actions.sentBuilderFeeOrders('test-venue-sim', account, [...ids, '0x0123', 'elsewhere']))].sort()).toEqual(
      [...ids, '0x0123'].sort(),
    );
    await actions.recordOutcome(
      USER,
      `reverse:${OWNER}:sql`,
      {
        definite: true,
        accepted: true,
        venueRef: null,
        order: null,
        legs: [
          { definite: true, accepted: true, venueRef: 'v2', order: null, asOf: at },
          { definite: true, accepted: false, refusal: { venueId: 'test-venue-sim', code: 'venue_rejected', detail: 'TEST' }, asOf: at },
        ],
        asOf: at,
      },
      at,
    );
    const other = { owner: '0x00000000000000000000000000000000000000ee', subAccount: null };
    expect([...(await actions.builderFeeOrders('test-venue-sim', [...ids, '0x0123'], other))]).toEqual([]);
    expect([...(await actions.builderFeeOrders('test-venue-sim', [...ids, '0x0123'], { ...account, subAccount: other.owner }))]).toEqual(
      [],
    );
    expect((await actions.builderFeeOrders('test-venue-sim', [...ids, '0x0123'], account)).size).toBeGreaterThan(0);
    expect([...(await actions.builderFeeOrders('test-venue-sim', [...ids, '0x0123'])).entries()].sort()).toEqual(
      [
        [ids[0], parseAmount('0.5')],
        ['0x0123', parseAmount('0.5')],
      ].sort(),
    );
    expect((await actions.routedOrders(new Date('2026-11-16T00:00:00.000Z'), 10)).map((o) => o.venueClientOrderId).sort()).toEqual(
      [...ids, '0x0123'].sort(),
    );
    expect([...(await actions.sentBuilderFeeOrders('another-venue', account, ids))]).toEqual([]);
  });

  // Catches: the leader's part lost on the way through the database, so that the poster books the whole fee as ours.
  it('keeps the parts of the fee that go to others, for one order and for each of several signed together', async () => {
    const actions = new SqlPreparedActionStore(db!.sql);
    const account = { owner: OWNER, subAccount: null };
    const at = new Date('2026-12-26T00:00:00.000Z');
    const shares = [{ address: `0x${'d1'.repeat(20)}`, perHundredThousand: 60_000 }];
    const builderFee = { builder: OWNER, feeBps: parseAmount('2.5'), shares };
    const one = { ...prepared('400', '60000'), venueClientOrderId: '0x0400', builderFee, digest: '0xdigest400' };
    const key = (part: string) => `reverse:${OWNER}:shares:${part}`;
    const orders = ['close', 'open'].map((part) => ({ ...leg(part, part === 'close'), clientOrderKey: key(part), builderFee }));
    const both = { ...together, intent: { kind: 'place_orders' as const, actionKey: key('both'), orders }, digest: '0xdigest401' };
    for (const [name, action] of [
      ['order:shares:1', one],
      [key('both'), both],
    ] as const) {
      await actions.insertOnce(USER, name, action, at);
      await actions.signOnce(USER, name, { digest: action.digest, signature: '0xsig', signedBy: OWNER }, at);
    }
    const sent = ['0x0400', ...orders.map((o) => venueClientOrderId('test-venue-sim', o.clientOrderKey))];
    expect(await actions.builderFeeSharesOf('test-venue-sim', account, [...sent, 'elsewhere'])).toEqual(
      new Map(sent.map((id) => [id, shares])),
    );
    expect((await actions.find(USER, 'order:shares:1'))!.prepared.builderFee).toEqual(builderFee);
  });
});
