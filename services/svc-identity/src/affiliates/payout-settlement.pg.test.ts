import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { MemoryLedger, formatAmount, houseFees, parseAmount, recipes, userAvailable } from '@intafaced/ledger-client';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { affiliatePayoutLedgerOver, type AffiliatePayoutLedger } from '../ledger-client.js';
import { SqlAccrualStore } from './accrual-store.js';
import type { CommissionRow } from './commission.js';
import type { AccrualTierLaw } from './commission-rate-law.js';
import { sweepAffiliatePayouts, type AffiliateSettlementDeps } from './payout-settlement.js';
import { AFFILIATE_PRODUCER_PAYOUT_PATH, registerAffiliateProducerPayout } from './producer-payout.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const SECRET = 'test-internal-service-secret-32ch!!';
const PAYER = '00000000-0000-4000-8000-00000000000a';
const HOP0 = '00000000-0000-4000-8000-00000000000b';
const HOP1 = '00000000-0000-4000-8000-00000000000c';
const FEE = 'fill-16086:taker';
const ASSET = 'USDT';
const LAW: AccrualTierLaw = {
  published: true,
  tiers: [
    { hop: 0, rate: '0.130' },
    { hop: 1, rate: '0.07' },
  ],
};

const rowAt = (hop: 0 | 1): CommissionRow => ({
  feeEventId: FEE,
  beneficiaryId: hop === 0 ? HOP0 : HOP1,
  payerId: PAYER,
  hop,
  rate: hop === 0 ? '0.130' : '0.07',
  feeAmount: '100',
  commissionAmount: hop === 0 ? '13' : '7',
  asset: ASSET,
  accruedAt: new Date('2026-12-18T00:00:00.000Z'),
  sourceModule: 'trade',
});

if (!(await postgresAvailable(URL))) {
  describe.skip('affiliate payout settlement (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  beforeEach(async () => {
    await db.truncateAll();
  });
  afterAll(async () => {
    await db.drop();
  });

  async function setUp() {
    const book = new MemoryLedger();
    const amount = parseAmount('1000');
    await book.post(recipes.deposit({ userId: PAYER, assetId: ASSET, amount, rail: 'crypto-native', railRef: 'seed-16086' }));
    await book.post(
      recipes.feeCharge({ mode: 'asset', chargeId: FEE, userId: PAYER, module: 'trade', assetId: ASSET, amount: parseAmount('100') }),
    );
    const real = affiliatePayoutLedgerOver(book);
    const frozen = new Set<string>();
    const fault: { mode: 'none' | 'unreachable' | 'answer lost' } = { mode: 'none' };
    const ledger: AffiliatePayoutLedger = {
      ...real,
      postRecipe: async (call) => {
        if (fault.mode === 'unreachable') throw new Error('fetch failed');
        const tx = await real.postRecipe(call);
        if (fault.mode === 'answer lost' && call.recipe === 'rewardPay') throw new Error('socket hang up');
        return tx;
      },
      getTxReceiptByKey: async (key) => {
        if (fault.mode !== 'none') throw new Error('fetch failed');
        return real.getTxReceiptByKey(key);
      },
    };
    const store = new SqlAccrualStore(db.sql);
    const deps: AffiliateSettlementDeps = {
      freeze: { frozenIds: async () => frozen },
      accounts: { accountState: async (userId) => ({ userId, status: 'active', kycTier: 'basic', archived: false }) },
      accruals: store,
      accrualTierLaw: LAW,
      programmeDepth: 5,
      ledger,
    };
    return {
      book,
      store,
      deps,
      frozen,
      fault,
      balance: async (userId: string) => formatAmount((await book.balance(userAvailable(userId, ASSET))).amount),
      fees: async () => formatAmount((await book.balance(houseFees('trade', ASSET))).amount),
      payouts: async () => (await store.listByFeeEvent(FEE)).map((r) => r.payout),
      retryIsDue: () =>
        db.sql`UPDATE affiliate_commission_accruals SET payout_next_attempt_at = now() WHERE payout_next_attempt_at IS NOT NULL`,
    };
  }

  async function callDoor(deps: AffiliateSettlementDeps): Promise<{ status: number; body: unknown }> {
    const app = Fastify({ logger: false });
    registerAffiliateProducerPayout(app, { ...deps, internalSecret: SECRET });
    const payload = JSON.stringify({ feeEventId: FEE });
    const res = await app.inject({
      method: 'POST',
      url: AFFILIATE_PRODUCER_PAYOUT_PATH,
      headers: { ...serviceAuthHeadersForBody('svc-trade', SECRET, payload), 'content-type': 'application/json' },
      payload,
    });
    await app.close();
    return { status: res.statusCode, body: res.json() };
  }

  describe('affiliate commissions are owed until paid or held (#16086)', () => {
    // Catches: a commission whose one payout call failed is never tried again, or is paid twice by the retry; it needs the real due-row claim and the ledger keys together, which no type or lint holds.
    it('a payout door that fails once, then recovers, pays the commission exactly once', async () => {
      const t = await setUp();
      await t.store.saveRows([rowAt(0)]);
      t.fault.mode = 'unreachable';
      expect((await callDoor(t.deps)).status).toBe(503);
      expect(await t.payouts()).toEqual([{ status: 'owed', reason: 'affiliate.payout.outcome_unknown' }]);
      expect(await t.balance(HOP0)).toBe('0');

      t.fault.mode = 'none';
      expect(await sweepAffiliatePayouts(t.deps)).toEqual({ events: 1, unpaid: 0, errors: [] });
      const paid = await t.payouts();
      expect(paid).toEqual([{ status: 'paid', txId: expect.any(String) }]);
      expect(t.book.journal().some((tx) => paid[0]?.status === 'paid' && tx.id === paid[0].txId)).toBe(true);

      await t.retryIsDue();
      expect(await sweepAffiliatePayouts(t.deps)).toEqual({ events: 0, unpaid: 0, errors: [] });
      expect(await callDoor(t.deps)).toMatchObject({ status: 200, body: { posted: true, totalCommission: '13', legCount: 1 } });
      expect(await t.balance(HOP0)).toBe('13');
      expect(await t.fees()).toBe('87');
    });

    // Catches: a commission already paid in the ledger shown as held and unpaid because its answer was lost; only the ledger receipt tells them apart, so types pass.
    it('a payout that landed with its answer lost is recorded paid, even when the account is frozen before the retry', async () => {
      const t = await setUp();
      await t.store.saveRows([rowAt(0)]);
      t.fault.mode = 'answer lost';
      await sweepAffiliatePayouts(t.deps);
      expect(await t.payouts()).toEqual([{ status: 'owed', reason: 'affiliate.payout.outcome_unknown' }]);
      expect(await t.balance(HOP0)).toBe('13');

      t.fault.mode = 'none';
      t.frozen.add(HOP0);
      await t.retryIsDue();
      expect(await sweepAffiliatePayouts(t.deps)).toEqual({ events: 1, unpaid: 0, errors: [] });
      expect(await t.payouts()).toEqual([{ status: 'paid', txId: expect.any(String) }]);
      expect(await t.balance(HOP0)).toBe('13');
    });

    // Catches: one frozen partner stopping the commission of everyone else on the fee, or staying unpaid after the freeze is lifted; every state involved is a valid type.
    it('a frozen partner is held by name while the others are paid, and is paid once the freeze is lifted', async () => {
      const t = await setUp();
      await t.store.saveRows([rowAt(0), rowAt(1)]);
      t.frozen.add(HOP0);
      expect(await sweepAffiliatePayouts(t.deps)).toEqual({ events: 1, unpaid: 1, errors: [] });
      expect(await t.payouts()).toEqual([
        { status: 'held', reason: 'affiliate.payout.beneficiary_frozen' },
        { status: 'paid', txId: expect.any(String) },
      ]);
      expect([await t.balance(HOP0), await t.balance(HOP1)]).toEqual(['0', '7']);
      expect(await t.store.listUnpaid(10)).toMatchObject({ total: 1, rows: [{ hop: 0, attempts: 1, payout: { status: 'held' } }] });

      t.frozen.clear();
      expect((await sweepAffiliatePayouts(t.deps)).events).toBe(0);
      await t.retryIsDue();
      await sweepAffiliatePayouts(t.deps);
      expect([await t.balance(HOP0), await t.balance(HOP1)]).toEqual(['13', '7']);
      expect((await t.store.listUnpaid(10)).total).toBe(0);
    });

    // Catches: an unset owner setting read as a paid or silently skipped commission, so nobody sees why it is unpaid; the refusal is swallowed by the caller.
    it('an unset programme holds the commission by its code and pays nothing', async () => {
      const t = await setUp();
      await t.store.saveRows([rowAt(0)]);
      await sweepAffiliatePayouts({ ...t.deps, programmeDepth: undefined });
      expect(await t.payouts()).toEqual([{ status: 'held', reason: 'affiliate.programme_depth_unset' }]);
      await t.retryIsDue();
      await sweepAffiliatePayouts({ ...t.deps, accrualTierLaw: undefined });
      expect(await t.payouts()).toEqual([{ status: 'held', reason: 'affiliate.payout.rates_unset' }]);
      expect(await t.balance(HOP0)).toBe('0');
    });

    // Catches: the retry paying a commission an operator typed in without the second person its payout needs; both kinds of row have one type.
    it('a commission an operator typed in waits for an approved payout: no retry pays it', async () => {
      const t = await setUp();
      await t.store.saveRows([rowAt(0)], 'operator');
      await t.store.saveRows([rowAt(0), rowAt(1)]);
      await t.retryIsDue();
      await sweepAffiliatePayouts(t.deps);
      expect(await t.payouts()).toEqual([
        { status: 'held', reason: 'affiliate.payout.approval_required' },
        { status: 'paid', txId: expect.any(String) },
      ]);
      expect(await t.balance(HOP0)).toBe('0');
    });
  });
}
