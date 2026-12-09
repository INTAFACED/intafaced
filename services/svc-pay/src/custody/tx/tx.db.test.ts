import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CustodyTxService, type TxChainReader } from './service.js';

/** Custody transaction history, lifecycle, reasons and confirmation policy against a real Postgres. TEST figures only. */
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_custody_tx_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const NET = 'evm-test';
const OUTSIDE = '0x0000000000000000000000000000000000000dEa';

describe('custody transactions (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let svc: CustodyTxService;
  let clock = new Date('2026-01-01T10:00:00.000Z');
  let chainAnswer: Awaited<ReturnType<TxChainReader['lookup']>> = null;
  const chain: TxChainReader = { lookup: async () => chainAnswer };

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function seedNetwork(confirmations: number | null = 12): Promise<void> {
    await db.sql`DELETE FROM pay.network_registry WHERE network_id = ${NET}`;
    await db.sql`INSERT INTO pay.network_registry (network_id, display_name, asset_codes, confirmations_required, enabled, updated_by)
      VALUES (${NET}, ${NET}, ${db.sql.json(['USDT'])}, ${confirmations}, true, 'seed')`;
  }

  async function withdrawal(
    o: {
      status?: 'pending' | 'held' | 'sent' | 'failed';
      dest?: string;
      failure?: string | null;
      railRef?: string | null;
      user?: string;
      ref?: string;
    } = {},
  ): Promise<string> {
    const status = o.status ?? 'pending';
    const railRef = o.railRef === undefined ? (status === 'sent' ? '0xhash1' : null) : o.railRef;
    const [row] = await db.sql<Array<{ id: string }>>`
      INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, rail_ref, failure_code, status, created_at, updated_at)
      VALUES (${o.user ?? 'user-1'}, 'USDT', 12.5, 'evm', ${db.sql.json({ kind: 'crypto', ref: o.dest ?? OUTSIDE })},
              ${o.ref ?? randomUUID()}, ${railRef}, ${o.failure ?? null}, ${status}::pay.withdrawal_status, ${clock.toISOString()}::timestamptz, ${clock.toISOString()}::timestamptz)
      RETURNING id`;
    return row!.id;
  }

  /** A travel-rule transfer with the given transitions, so the lifecycle can read its latest status. */
  async function travel(withdrawalId: string, statuses: string[], actor = 'system'): Promise<void> {
    const [rule] = await db.sql<Array<{ seq: string }>>`
      INSERT INTO pay.travel_rule_rule_events (region, entity, asset_id, applies, threshold, fields, reason, set_by)
      VALUES ('*', 'individual', 'USDT', true, 0, ${db.sql.json(['name'])}, 'TEST', 'seed') RETURNING seq::text`;
    const [t] = await db.sql<Array<{ id: string }>>`
      INSERT INTO pay.travel_rule_transfers (withdrawal_id, user_id, asset_id, network_id, amount, region, entity, assessment, rule_seq, required_fields, opened_by)
      VALUES (${withdrawalId}::uuid, 'user-1', 'USDT', ${NET}, 12.5, 'DE', 'individual', 'required', ${rule!.seq}::bigint, ${db.sql.json(['name'])}, 'seed')
      RETURNING id`;
    let from: string | null = null;
    for (const to of statuses) {
      await db.sql`INSERT INTO pay.travel_rule_transitions (transfer_id, from_status, to_status, source, actor, reason)
        VALUES (${t!.id}::uuid, ${from}, ${to}, 'system', ${actor}, 'TEST')`;
      from = to;
    }
  }

  beforeEach(async () => {
    clock = new Date('2026-01-01T10:00:00.000Z');
    chainAnswer = null;
    await db.sql`TRUNCATE pay.confirmation_override_approvals, pay.confirmation_override_requests, pay.custody_lifecycle_timeout_events, pay.custody_tx_notes, pay.travel_rule_transitions, pay.travel_rule_messages, pay.travel_rule_transfers, pay.travel_rule_rule_events, pay.withdrawal_return_events, pay.withdrawal_returns, pay.withdrawals RESTART IDENTITY CASCADE`;
    await db.sql`DELETE FROM pay.custody_wallets`;
    await seedNetwork(12);
    svc = new CustodyTxService({ sql: db.sql, chain, now: () => clock });
  });

  /** The current attempt's journal row of a held withdrawal: what the customer reads splits `held` by it. */
  async function journal(withdrawalId: string, outcome: 'requested' | 'accepted' | 'refused', confirmations: number | null = null) {
    await db.sql`INSERT INTO pay.withdrawal_rail_attempts (withdrawal_id, attempt, outcome, rail_ref, confirmations)
      VALUES (${withdrawalId}::uuid, 0, ${outcome}, ${outcome === 'accepted' ? '0xhash-' + withdrawalId : null}, ${confirmations})`;
  }

  it('reads an in-flight withdrawal from its dispatch journal, the same split the customer sees, in the row, the filter and the timeout', async () => {
    const queued = await withdrawal({ status: 'held' });
    const dispatching = await withdrawal({ status: 'held' });
    await journal(dispatching, 'requested');
    const broadcast = await withdrawal({ status: 'held' });
    await journal(broadcast, 'accepted', 0);
    const confirming = await withdrawal({ status: 'held' });
    await journal(confirming, 'accepted', 3);
    const refused = await withdrawal({ status: 'held' });
    await journal(refused, 'refused');

    const expected: Array<[string, string, string]> = [
      [queued, 'held', 'QUEUED'],
      [dispatching, 'dispatching', 'BROADCASTING'],
      [broadcast, 'broadcast', 'BROADCASTING'],
      [confirming, 'confirming', 'CONFIRMING'],
      [refused, 'held', 'QUEUED'],
    ];
    const all = await svc.list({ limit: 10 });
    for (const [id, status, state] of expected) {
      expect(all.items.find((x) => x.withdrawalId === id)).toMatchObject({ status, state });
      expect(await svc.get(id)).toMatchObject({ status, state });
      expect((await svc.timeline(id)).at(-1)).toMatchObject({ kind: 'current', detail: status });
    }
    const ids = async (status: 'held' | 'dispatching' | 'broadcast' | 'confirming') =>
      (await svc.list({ limit: 10, status })).items.map((x) => x.withdrawalId).sort();
    expect(await ids('held')).toEqual([queued, refused].sort());
    expect(await ids('dispatching')).toEqual([dispatching]);
    expect(await ids('broadcast')).toEqual([broadcast]);
    expect(await ids('confirming')).toEqual([confirming]);

    // The owner's timeout is the one for the state it is in now, not the QUEUED one.
    await svc.setTimeout('founder-a', { state: 'QUEUED', seconds: 3600, reason: 'TEST' });
    await svc.setTimeout('founder-a', { state: 'CONFIRMING', seconds: 60, reason: 'TEST' });
    clock = new Date(clock.getTime() + 61_000);
    expect((await svc.get(confirming)).timeout).toEqual({ seconds: 60, overdue: true });
    expect((await svc.get(queued)).timeout).toEqual({ seconds: 3600, overdue: false });
    expect((await svc.get(broadcast)).timeout).toBeNull();
  });
});
