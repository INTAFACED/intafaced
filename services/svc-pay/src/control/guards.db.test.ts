import { payLedgerOver } from '../ledger-client.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { formatAmount, MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { PayService } from '../payment-service.js';
import { memoryPayoutDestinations } from '../merchant-payout-destination.js';
import { RailRegistry } from '../rails/registry.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';
import { BankPayoutAbsentAdapter } from '../rails/bank-payout.js';
import { MemoryChain } from '../rails/chain-port.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from '../routing/decide.js';
import { composeGuards, FRESH } from '../seams/guards.js';
import { ChangeService } from './changes.js';
import { createControlGuards } from './guards.js';
import {
  applyChange,
  DEST_A,
  DEST_B,
  DEST_C,
  migrations,
  openAdmin,
  resetControl,
  SECRET,
  TEST_GLOBAL_RULE,
  TEST_TIER,
} from './control.testkit.js';

/**
 * W1 guards against the real money paths and a real Postgres. All numbers are
 * TEST VALUES from control.testkit.ts.
 */
describe('W1 control guards', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let rails: RailRegistry;
  let changes!: ChangeService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
    changes = new ChangeService(sql);
  }, 120_000);

  beforeEach(async () => {
    await resetControl(sql);
    ledger = new MemoryLedger();
    chain = new MemoryChain();
    rails = new RailRegistry([
      new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 }),
      new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 }),
      new BankPayoutAbsentAdapter(),
    ]);
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  const required = () => composeGuards(createControlGuards({ sql, mode: 'required', ledger }));
  const service = (guards = required()) =>
    new PayService(sql, payLedgerOver(ledger), rails, {
      payoutDestinations: memoryPayoutDestinations(),
      guards,
      checkoutRiskBand: 'low',
      routingProfiles: REFERENCE_RAIL_ROUTING_PROFILES.map((p) =>
        p.railId === 'crypto-native' ? { ...p, successRate: '0.90' } : { ...p },
      ),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });

  async function merchant(userId: string, pay = service()) {
    return pay.createMerchant({ userId, pricing: { feeBps: 0 } });
  }

  async function configure(merchantId: string, opts: { pricing?: boolean; tier?: typeof TEST_TIER } = {}) {
    const tier = opts.tier ?? TEST_TIER;
    await applyChange(changes, sql, { scope: 'tier', change: { kind: 'upsert_tier', tier } });
    await applyChange(changes, sql, { scope: 'merchant', merchantId, change: { kind: 'set_tier', tierId: tier.id, archetypeId: null } });
    if (opts.pricing !== false) {
      await applyChange(changes, sql, {
        scope: 'pricing',
        change: { kind: 'set_pricing_layer', layer: 'global', scopeId: null, rules: [TEST_GLOBAL_RULE] },
      });
    }
  }

  const pay = (p: PayService, merchantId: string, amount: string) =>
    p.createPayment({
      requestId: randomUUID(),
      merchantId,
      amount: amt(amount),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });

  /** The payer has sent the money and the payment is authorized: ready to capture. Creates nothing the caps can see. */
  async function fund(p: PayService, paymentId: string, amount: string) {
    const address = await chain.acceptanceAddress(paymentId, 'USDT');
    chain.credit({ address, assetId: 'USDT', amount: amt(amount), from: '0xbuyer', confirmations: 12 });
    await p.authorize(paymentId);
  }

  /** Create, fund and capture one payment: the only way volume reaches the counters. */
  async function captured(p: PayService, merchantId: string, amount: string) {
    const created = await pay(p, merchantId, amount);
    await fund(p, created.id, amount);
    return p.capture(created.id);
  }

  const usage = async (merchantId: string, kind: string) => {
    const rows = await sql<
      Array<{ used: string }>
    >`SELECT used FROM pay.control_cap_usage WHERE merchant_id = ${merchantId} AND cap_kind = ${kind}`;
    return rows[0] ? formatAmount(amt(rows[0].used)) : '0';
  };

  describe('the capture counters are held only after the rail and ledger calls', () => {
    /** Backends that currently hold any lock on the cap counter table. */
    const counterLockHolders = async () =>
      (
        await sql<Array<{ pid: number }>>`
          SELECT DISTINCT l.pid FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
           WHERE c.relname = 'control_cap_usage' AND l.granted AND l.pid <> pg_backend_pid()`
      ).length;

    it('a counter lock that cannot be had in 2s refuses as unavailable (retry later), leaves the payment authorized, and the retry counts once', async () => {
      const p = service();
      const m = await merchant('99999999-9999-4999-8999-999999999999', p);
      await configure(m.id);
      await captured(p, m.id, '10');
      const created = await pay(p, m.id, '10');
      await fund(p, created.id, '10');
      let holding!: () => void;
      const held = new Promise<void>((resolve) => (holding = resolve));
      let letGo!: () => void;
      const hold = new Promise<void>((resolve) => (letGo = resolve));
      const blocker = sql.begin(async (tx) => {
        await tx`SELECT 1 FROM pay.control_cap_usage WHERE merchant_id = ${m.id} FOR UPDATE`;
        holding();
        await hold;
      });
      await held;
      const started = Date.now();
      await expect(p.capture(created.id)).rejects.toMatchObject({ code: 'pay.guard_unavailable' });
      expect(Date.now() - started).toBeLessThan(10_000);
      expect((await p.getPayment(created.id)).status).toBe('authorized');
      letGo();
      await blocker;
      expect((await p.capture(created.id)).status).toBe('captured');
      expect(await usage(m.id, 'daily_intake')).toBe('20');
    }, 30_000);
  });

  describe('replay and recovery are never refused', () => {
    it('a repeat of a captured payment succeeds after the cap is exhausted and does not count again', async () => {
      const p = service();
      const m = await merchant('99999999-9999-4999-8999-999999999999', p);
      await configure(m.id, {
        tier: { ...TEST_TIER, caps: TEST_TIER.caps.map((c) => (c.kind === 'daily_intake' ? { ...c, limit: '100' } : c)) },
      });
      const first = await captured(p, m.id, '60');
      await expect(pay(p, m.id, '60')).rejects.toMatchObject({ code: 'pay.cap_daily_intake_exceeded' });
      const again = await p.capture(first.id);
      expect(again.id).toBe(first.id);
      expect(again.status).toBe('captured');
      expect(await usage(m.id, 'daily_intake')).toBe('60');
      // A repeat of the same create (same request id) is a replay: neither refused nor counted.
      const requestId = randomUUID();
      const input = {
        requestId,
        merchantId: m.id,
        amount: amt('30'),
        assetId: 'USDT',
        method: 'crypto' as const,
        railAdapter: 'crypto-native',
      };
      const created = await p.createPayment(input);
      await captured(p, m.id, '10');
      expect((await p.createPayment(input)).id).toBe(created.id);
      expect(await usage(m.id, 'daily_intake')).toBe('70');
    });

    it('create and authorize never count; the capture hook counts once per payment even when two racing calls both run', async () => {
      const m = await merchant('99999999-9999-4999-8999-999999999999');
      await configure(m.id);
      const guards = required();
      const paymentId = randomUUID();
      const admit = (kind: 'payment.create' | 'payment.authorize', tx: typeof sql) =>
        guards.beforePaymentAdmit({ tx, kind, paymentId, merchantId: m.id, payload: { assetId: 'USDT', amount: '40' }, replay: FRESH });
      const booked = (tx: typeof sql) =>
        guards.afterPaymentCaptureBooked({ tx, paymentId, merchantId: m.id, assetId: 'USDT', amount: amt('40') });
      await sql.begin(async (tx) => {
        await admit('payment.create', tx as never);
        await admit('payment.authorize', tx as never);
        await guards.beforePaymentAdmit({
          tx: tx as never,
          kind: 'payment.capture',
          paymentId,
          merchantId: m.id,
          payload: { assetId: 'USDT', amount: '40' },
          replay: FRESH,
        });
      });
      expect(await usage(m.id, 'daily_intake')).toBe('0');
      await Promise.all([sql.begin((tx) => booked(tx as never)), sql.begin((tx) => booked(tx as never))]);
      expect(await usage(m.id, 'daily_intake')).toBe('40');
      expect(await usage(m.id, 'monthly_intake')).toBe('40');
      expect((await sql`SELECT 1 FROM pay.control_pricing_snapshots WHERE subject_id = ${paymentId}`).length).toBe(1);
      // A later recovery of the same capture finds it counted already.
      await sql.begin((tx) => booked(tx as never));
      expect(await usage(m.id, 'daily_intake')).toBe('40');
    });

    it('a capture over every cap, or with its config gone, is counted and flagged once and never refused', async () => {
      const m = await merchant('99999999-9999-4999-8999-999999999999');
      await configure(m.id, {
        tier: { ...TEST_TIER, caps: TEST_TIER.caps.map((c) => (c.kind === 'daily_intake' ? { ...c, limit: '30' } : c)) },
      });
      const guards = required();
      const paymentId = randomUUID();
      const booked = (id: string, amount: string) =>
        sql.begin((tx) =>
          guards.afterPaymentCaptureBooked({ tx: tx as never, paymentId: id, merchantId: m.id, assetId: 'USDT', amount: amt(amount) }),
        );
      // 150 is over the per-payment (100) and the day (30): counted all the same.
      await booked(paymentId, '150');
      await booked(paymentId, '150');
      expect(await usage(m.id, 'daily_intake')).toBe('150');
      const flags = await sql<
        Array<{ after: { exceeded: string[] } }>
      >`SELECT after FROM pay.control_audit WHERE kind = 'payment.captured_over_cap'`;
      expect(flags).toHaveLength(1);
      expect(flags[0]!.after.exceeded).toEqual(['per_payment', 'daily_intake']);
      // A merchant with no tier at all: still counted, flagged as config_missing, no pricing snapshot.
      const bare = await merchant('99999999-9999-4999-8999-999999999998');
      const bareId = randomUUID();
      await sql.begin((tx) =>
        guards.afterPaymentCaptureBooked({ tx: tx as never, paymentId: bareId, merchantId: bare.id, assetId: 'USDT', amount: amt('5') }),
      );
      expect(await usage(bare.id, 'daily_intake')).toBe('5');
      expect((await sql`SELECT 1 FROM pay.control_audit WHERE merchant_id = ${bare.id} AND reason LIKE '%config_missing%'`).length).toBe(1);
      expect((await sql`SELECT 1 FROM pay.control_pricing_snapshots WHERE subject_id = ${bareId}`).length).toBe(0);
    });

    it('a failing over-cap notice does not roll back a capture whose ledger post landed', async () => {
      const warnings: Array<Record<string, unknown>> = [];
      const p = service(
        composeGuards(
          createControlGuards({
            sql,
            mode: 'required',
            warn: (fields) => {
              warnings.push(fields);
            },
          }),
        ),
      );
      const m = await merchant('99999999-9999-4999-8999-999999999997', p);
      await configure(m.id);
      const ids: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const created = await pay(p, m.id, '100');
        await fund(p, created.id, '100');
        ids.push(created.id);
      }
      await sql.unsafe(`
        CREATE OR REPLACE FUNCTION pay.test_reject_over_cap_notice() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'notice insert refused';
        END $$;
        CREATE TRIGGER test_reject_over_cap_notice
        BEFORE INSERT ON pay.merchant_notifications
        FOR EACH ROW EXECUTE FUNCTION pay.test_reject_over_cap_notice();
      `);
      try {
        for (const id of ids) expect((await p.capture(id)).status).toBe('captured');
        expect(await usage(m.id, 'daily_intake')).toBe('400');
        expect(warnings).toEqual([
          expect.objectContaining({
            event: 'payment.captured_over_cap_notice_failed',
            paymentId: ids[3],
            merchantId: m.id,
          }),
        ]);
        expect(await sql`SELECT 1 FROM pay.merchant_notifications WHERE merchant_id = ${m.id}`).toHaveLength(0);
        expect(await sql`SELECT 1 FROM pay.control_audit WHERE merchant_id = ${m.id} AND kind = 'payment.captured_over_cap'`).toHaveLength(
          1,
        );
        expect(await ledger.getTxByKey(`payment.capture:${ids[3]!.toLowerCase()}`)).not.toBeNull();
      } finally {
        await sql`DROP TRIGGER IF EXISTS test_reject_over_cap_notice ON pay.merchant_notifications`;
        await sql`DROP FUNCTION IF EXISTS pay.test_reject_over_cap_notice()`;
      }
    });

    it('a pricing rule that cannot be computed skips the snapshot, never the capture', async () => {
      const m = await merchant('99999999-9999-4999-8999-999999999999');
      await configure(m.id);
      // A rule whose arithmetic fails (a fee that would exceed the amount's scale) is stored as config; make it unreadable.
      await sql`ALTER TABLE pay.control_pricing_rules DISABLE TRIGGER USER`;
      await sql`UPDATE pay.control_pricing_rules SET bands = '[{"fromAmount":"0","feeBps":-1,"flatFee":null}]'::jsonb WHERE layer = 'global'`;
      await sql`ALTER TABLE pay.control_pricing_rules ENABLE TRIGGER USER`;
      const paymentId = randomUUID();
      await sql.begin((tx) =>
        required().afterPaymentCaptureBooked({ tx: tx as never, paymentId, merchantId: m.id, assetId: 'USDT', amount: amt('5') }),
      );
      expect(await usage(m.id, 'daily_intake')).toBe('5');
      expect((await sql`SELECT 1 FROM pay.control_pricing_snapshots WHERE subject_id = ${paymentId}`).length).toBe(0);
    });
  });

  describe('payout caps and beneficiaries', () => {
    const payoutCtx = (tx: unknown, merchantId: string, over: Record<string, unknown> = {}) => ({
      tx: tx as never,
      settlementId: randomUUID(),
      merchantId,
      assetId: 'USDT',
      amount: amt('10'),
      railId: 'crypto-native',
      destination: DEST_A,
      attempt: 0,
      replay: FRESH,
      ...over,
    });

    it('daily payout cap is exact to the minor unit and counts a settlement attempt once', async () => {
      const m = await merchant('99999999-9999-4999-8999-999999999999');
      await configure(m.id, {
        tier: { ...TEST_TIER, caps: TEST_TIER.caps.map((c) => (c.kind === 'daily_payout' ? { ...c, limit: '30' } : c)) },
      });
      const g = required();
      const same = randomUUID();
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId: same, amount: amt('20') })));
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId: same, amount: amt('20') })));
      expect(await usage(m.id, 'daily_payout')).toBe('20');
      await expect(
        sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { amount: amt('10.000000000000000001') }))),
      ).rejects.toMatchObject({
        code: 'pay.cap_daily_payout_exceeded',
      });
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { amount: amt('10') })));
      expect(await usage(m.id, 'daily_payout')).toBe('30');
      // A recovery is never refused and never counted.
      await sql.begin((tx) =>
        g.beforePayoutAdmit(payoutCtx(tx, m.id, { amount: amt('10'), replay: { kind: 'recovery', reason: 'payout_hold_booked' } })),
      );
      expect(await usage(m.id, 'daily_payout')).toBe('30');
    });

    it('daily payout is counted once per settlement: retries after a failed attempt do not count again, and are not refused by their own earlier count', async () => {
      const m = await merchant('99999999-9999-4999-8999-999999999999');
      await configure(m.id, {
        tier: { ...TEST_TIER, caps: TEST_TIER.caps.map((c) => (c.kind === 'daily_payout' ? { ...c, limit: '30' } : c)) },
      });
      const g = required();
      const settlementId = randomUUID();
      for (const attempt of [0, 1, 2, 3]) {
        await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, amount: amt('20'), attempt })));
        expect(await usage(m.id, 'daily_payout')).toBe('20');
      }
      // Another settlement still sees only the 20 counted once: 10 fits, 10.000000000000000001 does not.
      await expect(
        sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { amount: amt('10.000000000000000001') }))),
      ).rejects.toMatchObject({ code: 'pay.cap_daily_payout_exceeded' });
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { amount: amt('10') })));
      expect(await usage(m.id, 'daily_payout')).toBe('30');
      // A racing repeat of the same attempt is a no-op too.
      await Promise.all([
        sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, amount: amt('20'), attempt: 4 }))),
        sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, amount: amt('20'), attempt: 4 }))),
      ]);
      expect(await usage(m.id, 'daily_payout')).toBe('30');
    });

    it('a retry to a NEW destination still counts as a new beneficiary (only the money is counted once)', async () => {
      const m = await merchant('99999999-9999-4999-8999-999999999999');
      await configure(m.id);
      const g = required();
      const settlementId = randomUUID();
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, attempt: 0, destination: DEST_A })));
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, attempt: 1, destination: DEST_B })));
      expect(await usage(m.id, 'beneficiaries_per_day')).toBe('2');
      expect(await usage(m.id, 'daily_payout')).toBe('10');
      await expect(
        sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, attempt: 2, destination: DEST_C }))),
      ).rejects.toMatchObject({ code: 'pay.cap_beneficiaries_exceeded' });
    });

    it('a retry on a LATER day is counted on its own day; a same-day retry stays free', async () => {
      const m = await merchant('99999999-9999-4999-8999-999999999999');
      await configure(m.id, {
        tier: { ...TEST_TIER, caps: TEST_TIER.caps.map((c) => (c.kind === 'daily_payout' ? { ...c, limit: '30' } : c)) },
      });
      let clock = new Date('2026-03-10T10:00:00Z');
      const g = composeGuards(createControlGuards({ sql, mode: 'required', now: () => clock, ledger }));
      const settlementId = randomUUID();
      const byDay = async () =>
        Object.fromEntries(
          (
            await sql<Array<{ period_key: string; used: string }>>`
              SELECT period_key, used FROM pay.control_cap_usage WHERE merchant_id = ${m.id} AND cap_kind = 'daily_payout'`
          ).map((r) => [r.period_key, formatAmount(amt(r.used))]),
        );
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, amount: amt('20'), attempt: 0 })));
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, amount: amt('20'), attempt: 1 })));
      expect(await byDay()).toEqual({ '2026-03-10': '20' });
      clock = new Date('2026-03-11T00:00:01Z');
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, amount: amt('20'), attempt: 2 })));
      await sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { settlementId, amount: amt('20'), attempt: 3 })));
      expect(await byDay()).toEqual({ '2026-03-10': '20', '2026-03-11': '20' });
      // The later day's count is real: it takes its share of that day's cap.
      await expect(
        sql.begin((tx) => g.beforePayoutAdmit(payoutCtx(tx, m.id, { amount: amt('10.000000000000000001') }))),
      ).rejects.toMatchObject({
        code: 'pay.cap_daily_payout_exceeded',
      });
    });
  });
});
