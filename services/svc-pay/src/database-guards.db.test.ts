import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';

const drizzle = new URL('../drizzle/', import.meta.url);
const migrations = readdirSync(drizzle)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => readFileSync(new URL(name, drizzle), 'utf8'));

const NOW = new Date('2026-02-15T00:00:00.000Z');
const BLANKS = ['', '   '];

describe('what the payments database refuses by itself', () => {
  let db: TestDatabase;
  let sql: TestDatabase['sql'];
  let merchant: string;
  let other: string;

  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL?.trim();
    if (!url) throw new Error('TEST_DATABASE_URL is unset; refusing to guess a database');
    db = await createTestDatabase({ service: 'pay', url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    merchant = await insert('merchants', { user_id: randomUUID() });
    other = await insert('merchants', { user_id: randomUUID() });
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  async function insert(table: string, row: Record<string, unknown>): Promise<string> {
    const [stored] = await sql<Array<{ id: string }>>`INSERT INTO ${sql(`pay.${table}`)} ${sql(row as never)} RETURNING id`;
    return stored!.id;
  }

  const refused = (run: Promise<unknown>, code: string, constraint: string) =>
    expect(run).rejects.toMatchObject({ code, constraint_name: constraint });

  async function mandate(over: Record<string, unknown> = {}): Promise<string> {
    return insert('subscription_mandates', {
      merchant_id: merchant,
      customer_id: 'customer-a',
      asset_id: 'USDT',
      amount: '10',
      cadence: 'monthly',
      starts_at: NOW,
      ...over,
    });
  }

  async function subscription(mandateId: string, over: Record<string, unknown> = {}): Promise<string> {
    return insert('subscriptions', { mandate_id: mandateId, merchant_id: merchant, customer_id: 'customer-a', next_run_at: NOW, ...over });
  }

  async function execution(subscriptionId: string, occurrence: number, over: Record<string, unknown> = {}): Promise<string> {
    return insert('subscription_executions', {
      subscription_id: subscriptionId,
      occurrence,
      amount: '10',
      idempotency_key: `pay.subscription:${subscriptionId}:${occurrence}`,
      last_attempt_at: NOW,
      ...over,
    });
  }

  const actor = { reason: 'reviewed', actor_id: 'operator-1', actor_scope: 'pay:onboard' };
  const histories = {
    merchant_status_events: () => ({ merchant_id: merchant, from_status: 'pending', to_status: 'active', ...actor }),
    merchant_kyb_events: () => ({ merchant_id: merchant, from_status: 'pending', to_status: 'approved', ...actor }),
    merchant_pricing_events: () => ({ merchant_id: merchant, from_fee_bps: 250, to_fee_bps: 200, ...actor }),
    merchant_permission_events: () => ({
      grantee_merchant_id: merchant,
      subject_merchant_id: other,
      actor_merchant_id: merchant,
      area: 'payment',
      action: 'grant',
      ...actor,
    }),
  };

  // Catches: a staff decision about a merchant is rewritten or deleted after the fact; the refusal is a trigger, which types and lint cannot see.
  it.each(Object.keys(histories) as Array<keyof typeof histories>)('%s names who did it and why, and is never rewritten', async (table) => {
    const id = await insert(table, histories[table]());
    for (const column of ['reason', 'actor_id', 'actor_scope']) {
      for (const blank of BLANKS)
        await refused(insert(table, { ...histories[table](), [column]: blank }), '23514', `${table}_${column}_not_blank`);
    }
    await expect(sql`UPDATE ${sql(`pay.${table}`)} SET reason = 'edited' WHERE id = ${id}`).rejects.toMatchObject({ code: '23001' });
    await expect(sql`DELETE FROM ${sql(`pay.${table}`)} WHERE id = ${id}`).rejects.toMatchObject({ code: '23001' });
    const [kept] = await sql`SELECT reason, actor_id FROM ${sql(`pay.${table}`)} WHERE id = ${id}`;
    expect(kept).toEqual({ reason: 'reviewed', actor_id: 'operator-1' });
  });

  // Catches: a merchant grants itself access, or an unknown action is stored as a permission; the refusal is a CHECK only the database holds.
  it('a permission needs a known action, an area, and somebody else', async () => {
    const row = histories.merchant_permission_events();
    const table = 'merchant_permission_events';
    for (const blank of BLANKS) await refused(insert(table, { ...row, area: blank }), '23514', `${table}_area_not_blank`);
    await refused(insert(table, { ...row, action: 'lend' }), '23514', `${table}_action_known`);
    await refused(insert(table, { ...row, subject_merchant_id: merchant }), '23514', `${table}_not_self`);
  });

  // Catches: a negative fee, or one over the whole payment, is stored; types allow any number.
  it('a fee stays between 0 and 10000 basis points', async () => {
    const row = histories.merchant_pricing_events();
    for (const bad of [{ from_fee_bps: -1 }, { from_fee_bps: 10_001 }, { to_fee_bps: -1 }, { to_fee_bps: 10_001 }]) {
      await refused(insert('merchant_pricing_events', { ...row, ...bad }), '23514', 'merchant_pricing_events_fee_bps_range');
    }
    await insert('merchant_pricing_events', { ...row, from_fee_bps: 0, to_fee_bps: 10_000 });
  });

  // Catches: payment history loses or changes a row, also through deleting its merchant; the refusal is a trigger, which types and lint cannot see.
  it('payment history cannot be edited, deleted or emptied, also not through its merchant', async () => {
    const payment = await insert('payments', {
      merchant_id: merchant,
      amount: '10',
      currency: 'USDT',
      method: 'card',
      rail_adapter: 'card-sandbox',
    });
    const event = await insert('payment_events', { payment_id: payment, event: 'created', payload: sql.json({ amount: '10' }) });
    await expect(sql`UPDATE pay.payment_events SET event = 'captured' WHERE id = ${event}`).rejects.toThrow(/UPDATE is not permitted/);
    await expect(sql`DELETE FROM pay.payment_events WHERE id = ${event}`).rejects.toThrow(/DELETE is not permitted/);
    await expect(sql`TRUNCATE pay.payment_events`).rejects.toThrow(/TRUNCATE is not permitted/);
    await expect(sql`TRUNCATE pay.merchants RESTART IDENTITY CASCADE`).rejects.toThrow(/TRUNCATE is not permitted/);
    expect(await sql`SELECT event FROM pay.payment_events WHERE id = ${event}`).toEqual([{ event: 'created' }]);
  });

  // Catches: a payout goes to a destination with no rail, kind or account; a blank string passes every type.
  it('a payout destination names its rail, its kind and its account', async () => {
    const row = { merchant_id: merchant, rail_id: 'bank', kind: 'iban', ref: 'account-1' };
    for (const column of ['rail_id', 'kind', 'ref']) {
      for (const blank of BLANKS) {
        await refused(
          insert('merchant_payout_destinations', { ...row, [column]: blank }),
          '23514',
          `merchant_payout_destinations_${column}_not_blank`,
        );
      }
    }
    await insert('merchant_payout_destinations', row);
  });

  // Catches: webhooks go out unsigned, or one merchant's delivery reaches another merchant's endpoint; only the database ties the two rows.
  it('a webhook endpoint always has a signing secret, and a delivery goes to its own merchant', async () => {
    const row = {
      id: randomUUID(),
      merchant_id: merchant,
      url: 'https://merchant.example/hook',
      secret_hash: 'hash-1',
      signing_secret: 'signing-1',
    };
    for (const column of ['secret_hash', 'signing_secret']) {
      for (const blank of BLANKS) {
        await refused(
          insert('merchant_webhook_endpoints', { ...row, [column]: blank }),
          '23514',
          `merchant_webhook_endpoints_${column}_not_blank`,
        );
      }
    }
    const endpoint = await insert('merchant_webhook_endpoints', row);
    const delivery = (merchantId: string) => ({
      id: randomUUID(),
      endpoint_id: endpoint,
      merchant_id: merchantId,
      event_id: randomUUID(),
      event_type: 'payment.captured',
      payload: sql.json({}),
    });
    const foreign = 'merchant_webhook_deliveries_endpoint_merchant_fk';
    await refused(insert('merchant_webhook_deliveries', delivery(other)), '23503', foreign);
    const kept = await insert('merchant_webhook_deliveries', delivery(merchant));
    await refused(sql`UPDATE pay.merchant_webhook_deliveries SET merchant_id = ${other} WHERE id = ${kept}`, '23503', foreign);
  });

  // Catches: a mandate with no customer, or whose limits contradict it, is stored and later charged; a blank string passes every type.
  it('a mandate names its customer and its asset, and stays inside its own limits', async () => {
    for (const blank of BLANKS) {
      await refused(mandate({ customer_id: blank }), '23514', 'subscription_mandates_customer_id_not_blank');
      await refused(mandate({ asset_id: blank }), '23514', 'subscription_mandates_asset_id_not_blank');
    }
    await refused(mandate({ amount: '0' }), '23514', 'subscription_mandates_amount_positive');
    await refused(mandate({ ceiling: '9' }), '23514', 'subscription_mandates_ceiling_ok');
    await refused(mandate({ ends_at: NOW }), '23514', 'subscription_mandates_ends_after_starts');
  });

  // Catches: a subscription charges a customer who agreed to another merchant's mandate; only the database ties the rows.
  it('a subscription belongs to the merchant and the customer who agreed to its mandate', async () => {
    const foreign = 'subscriptions_mandate_merchant_customer_fk';
    const agreed = await mandate();
    await refused(subscription(agreed, { merchant_id: other }), '23503', foreign);
    await refused(subscription(agreed, { customer_id: 'customer-b' }), '23503', foreign);
    const kept = await subscription(agreed);
    await refused(sql`UPDATE pay.subscriptions SET merchant_id = ${other} WHERE id = ${kept}`, '23503', foreign);
    await refused(sql`UPDATE pay.subscriptions SET customer_id = 'customer-b' WHERE id = ${kept}`, '23503', foreign);
  });

  // Catches: a customer is charged more than they agreed to; the limit is a trigger that reads two tables.
  it('a subscription never charges more than the customer agreed to', async () => {
    const tooMuch = { code: '23514', message: expect.stringContaining('subscription_executions_within_mandate') };
    const open = await subscription(await mandate());
    const capped = await subscription(await mandate({ ceiling: '10' }));
    const charged = await execution(open, 0);
    await execution(capped, 0);
    await expect(execution(open, 1, { amount: '10.000000000000000001' })).rejects.toMatchObject(tooMuch);
    await expect(execution(capped, 1, { amount: '10.000000000000000001' })).rejects.toMatchObject(tooMuch);
    await expect(sql`UPDATE pay.subscription_executions SET amount = 11 WHERE id = ${charged}`).rejects.toMatchObject(tooMuch);
    await refused(execution(open, 1, { amount: '0' }), '23514', 'subscription_executions_amount_positive');
    expect(await sql`SELECT amount::text FROM pay.subscription_executions WHERE id = ${charged}`).toEqual([
      { amount: '10.000000000000000000' },
    ]);
  });

  // Catches: one period of a subscription is charged twice; only a unique key stops two writers at once.
  it('one payment, one ledger entry and one period each settle a subscription once', async () => {
    const first = await subscription(await mandate());
    const second = await subscription(await mandate());
    const payment = await insert('payments', {
      merchant_id: merchant,
      amount: '10',
      currency: 'USDT',
      method: 'card',
      rail_adapter: 'card-sandbox',
    });
    const ledgerTx = `tx-${randomUUID()}`;
    await execution(first, 0, { payment_id: payment });
    await execution(second, 0, { ledger_tx_id: ledgerTx });
    await refused(execution(second, 1, { payment_id: payment }), '23505', 'subscription_executions_payment_id_uq');
    await refused(execution(first, 1, { ledger_tx_id: ledgerTx }), '23505', 'subscription_executions_ledger_tx_id_uq');
    await expect(execution(first, 0)).rejects.toMatchObject({ code: '23505' });
    await execution(first, 1);
    await execution(second, 1);
  });

  // Catches: two merchants become each other's parent and money rolls up in a loop; the refusal is a trigger that walks the table.
  it('a merchant is never above itself, directly or through another merchant', async () => {
    const cycle = { code: '23514', message: expect.stringContaining('merchants_parent_no_cycle') };
    const own = randomUUID();
    await expect(insert('merchants', { id: own, user_id: randomUUID(), parent_merchant_id: own })).rejects.toMatchObject(cycle);
    await expect(sql`UPDATE pay.merchants SET parent_merchant_id = ${merchant} WHERE id = ${merchant}`).rejects.toMatchObject(cycle);
    await sql`UPDATE pay.merchants SET parent_merchant_id = ${merchant} WHERE id = ${other}`;
    await expect(sql`UPDATE pay.merchants SET parent_merchant_id = ${other} WHERE id = ${merchant}`).rejects.toMatchObject(cycle);
    expect(await sql`SELECT parent_merchant_id AS parent FROM pay.merchants WHERE id = ${merchant}`).toEqual([{ parent: null }]);
  });

  it('serializes opposite parent changes before either can create a cycle', async () => {
    const one = postgres(db.url, { max: 1, onnotice: () => undefined });
    const two = postgres(db.url, { max: 1, onnotice: () => undefined });
    try {
      const [backend] = await two`SELECT pg_backend_pid() AS pid`;
      await one`BEGIN`;
      await one`UPDATE pay.merchants SET parent_merchant_id=${other} WHERE id=${merchant}`;
      const competing = two`UPDATE pay.merchants SET parent_merchant_id=${merchant} WHERE id=${other}`.then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      let blocked = false;
      for (let tries = 0; tries < 2_000; tries++) {
        const [state] = await db.sql`SELECT cardinality(pg_blocking_pids(${backend!.pid})) AS count`;
        if (Number(state?.count) > 0) {
          blocked = true;
          break;
        }
      }
      expect(blocked).toBe(true);
      await one`COMMIT`;
      const result = await competing;
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatchObject({ code: '23514' });
      const parents = await db.sql`SELECT id,parent_merchant_id FROM pay.merchants WHERE id IN (${merchant},${other})`;
      expect(parents.filter((row) => row.parent_merchant_id !== null)).toHaveLength(1);
    } finally {
      await one`ROLLBACK`;
      await one.end();
      await two.end();
    }
  }, 10_000);
});
