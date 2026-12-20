import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import {
  MemoryLedger,
  formatAmount,
  houseFees,
  merchantClearing,
  merchantProceeds,
  type Amount,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { PayService, type PaymentView } from './payment-service.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { RailRegistry } from './rails/registry.js';
import { payLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const SECRET = 'svc-pay-test-secret-at-least-32-characters';
const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-06-01T00:00:00.000Z');
const ASSET = 'USDT';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    const parsed = new URL(envUrl);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!name.endsWith('_test')) parsed.pathname = '/intafaced_test';
    return { url: parsed.toString(), stop: async () => undefined };
  }
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_settlement_amounts_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

function feeRoundedUpToTheNextAtom(gross: Amount, feeBps: bigint): Amount {
  return (gross * feeBps + 9_999n) / 10_000n;
}

function seededXorshift64Star(seed: bigint) {
  let state = seed & 0xffff_ffff_ffff_ffffn || 1n;
  const next = (): bigint => {
    state ^= state >> 12n;
    state ^= (state << 25n) & 0xffff_ffff_ffff_ffffn;
    state ^= state >> 27n;
    return (state * 0x2545_f491_4f6c_dd1dn) & 0xffff_ffff_ffff_ffffn;
  };
  return {
    below(limit: bigint): bigint {
      return next() % limit;
    },
    pick<T>(items: readonly T[]): T {
      return items[Number(next() % BigInt(items.length))]!;
    },
  };
}

describe('settlement amount cases', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let base: MemoryLedger;
  let gate: { blockSettle: boolean };
  let pay: PayService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  });

  beforeEach(async () => {
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles, pay.merchants RESTART IDENTITY CASCADE`,
    );
    base = new MemoryLedger();
    gate = { blockSettle: false };
    const ledger: MemoryLedgerBook = {
      post: async (request: PostRequest) => {
        if (gate.blockSettle && request.reason === 'pay.settled') throw new Error('simulated ledger outage during settlement post');
        return base.post(request);
      },
      balance: (ref) => base.balance(ref),
      balances: (ownerType, ownerId) => base.balances(ownerType, ownerId),
      getTx: (txId) => base.getTx(txId),
      getTxByKey: (key) => base.getTxByKey(key),
    };
    const card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300, now: () => NOW });
    pay = new PayService(sql, payLedgerOver(ledger), new RailRegistry([card]), {
      now: () => NOW,
      payoutDestinations: memoryPayoutDestinations(),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });

  async function merchant(feeBps: number, userId = MERCHANT_USER) {
    return pay.createMerchant({ userId, pricing: { feeBps } });
  }

  async function captured(merchantId: string, amount: Amount): Promise<PaymentView> {
    const created = await pay.createPayment({
      merchantId,
      amount,
      assetId: ASSET,
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    await pay.authorize(created.id);
    await pay.capture(created.id);
    return pay.getPayment(created.id);
  }

  function settle(merchantId: string, window: string) {
    return pay.settleWindow({ merchantId, window, assetId: ASSET, from: new Date(0), to: new Date('2099-01-01T00:00:00Z') });
  }

  const clearingOf = async (merchantId: string) => (await base.balance(merchantClearing(merchantId, ASSET))).amount;
  const proceedsOf = async (merchantId: string) => (await base.balance(merchantProceeds(merchantId, ASSET))).amount;
  const feesBooked = async () => (await base.balance(houseFees('pay', ASSET))).amount;
  const settledPosts = (merchantId: string) =>
    base.journal().filter((tx) => tx.reason === 'pay.settled' && tx.idempotencyKey.startsWith(`settlement:${merchantId}:`));
  const settlementRows = (merchantId: string) =>
    sql<Array<{ window: string; status: string; failure_code: string | null; conserved: boolean }>>`
      SELECT "window", status::text AS status, failure_code, (gross = fees + net) AS conserved
        FROM pay.settlements WHERE merchant_id = ${merchantId} ORDER BY created_at, "window"
    `;

  // Catches: the fee rounded down or per payment instead of once up on the window total, a fee leg booked unequal to the
  // frozen fee, or gross ≠ fee + net in the ledger; types and the recipe only see one call, and the existing settlement tests
  // use round amounts where floor, ceil and per-payment rounding all agree.
  it('invariant: over seeded windows, fee = ceil(gross × rate), fee + net = gross, and the ledger moves exactly those', async () => {
    const rand = seededXorshift64Star(0x5e771e_15n);
    const rates = [0n, 1n, 25n, 250n, 299n, 1_000n, 9_998n, 9_999n];
    const amountOf = (): Amount =>
      rand.pick([() => 1n + rand.below(20_000n), () => (1n + rand.below(100_000n)) * 10n ** 16n, () => 1n + rand.below(10n ** 24n)])();

    let feesExpected = 0n;
    let refused = 0;
    let posted = 0;
    for (let i = 0; i < 64; i += 1) {
      const feeBps = rand.pick(rates);
      const userId = `00000000-0000-4000-8000-${(0x15_0000 + i).toString(16).padStart(12, '0')}`;
      const m = await merchant(Number(feeBps), userId);
      let gross = 0n;
      const count = 1n + rand.below(3n);
      for (let p = 0n; p < count; p += 1n) {
        const amount = amountOf();
        const payment = await captured(m.id, amount);
        let kept = amount;
        if (amount > 1n && rand.below(3n) === 0n) {
          const refund = 1n + rand.below(amount - 1n);
          await pay.refund(payment.id, refund, { refundId: `r-${i}-${p}` });
          kept -= refund;
        }
        gross += kept;
      }

      const fee = feeRoundedUpToTheNextAtom(gross, feeBps);
      const window = `w-seeded-${i}`;
      if (fee >= gross) {
        refused += 1;
        await expect(settle(m.id, window)).rejects.toMatchObject({
          code: 'pay.fee_exceeds_gross',
          detail: { gross: formatAmount(gross), fees: formatAmount(fee), feeBps: Number(feeBps) },
        });
        expect(await settlementRows(m.id)).toEqual([]);
        expect(settledPosts(m.id)).toHaveLength(0);
        expect(await clearingOf(m.id)).toBe(gross);
        continue;
      }

      posted += 1;
      const settlement = await settle(m.id, window);
      expect({ gross: settlement.gross, fees: settlement.fees, net: settlement.net }).toEqual({ gross, fees: fee, net: gross - fee });
      expect(settlement.fees + settlement.net).toBe(settlement.gross);
      const houseNeverUnderpaid = settlement.fees * 10_000n >= gross * feeBps;
      const roundedByLessThanOneAtom = settlement.fees === 0n || (settlement.fees - 1n) * 10_000n < gross * feeBps;
      expect({ houseNeverUnderpaid, roundedByLessThanOneAtom }).toEqual({ houseNeverUnderpaid: true, roundedByLessThanOneAtom: true });
      const posts = settledPosts(m.id);
      expect(posts).toHaveLength(1);
      expect(posts[0]!.entries).toHaveLength(fee > 0n ? 3 : 2);
      expect(await proceedsOf(m.id)).toBe(gross - fee);
      expect(await clearingOf(m.id)).toBe(0n);
      expect(await settlementRows(m.id)).toEqual([{ window, status: 'posted', failure_code: null, conserved: true }]);
      feesExpected += fee;
    }

    expect(refused).toBeGreaterThan(0);
    expect(posted).toBeGreaterThan(0);
    expect(await feesBooked()).toBe(feesExpected);
    expect(base.reconcile()).toEqual({ ok: true });
  });

  // Catches: the post re-reading the merchant rate instead of the frozen fee, so a price change between freeze and post
  // re-prices a window the merchant was already shown; no other test changes pricing while a window is pending.
  it('a price change after the freeze does not re-price the frozen window; the next window uses the new rate', async () => {
    const m = await merchant(250);
    await captured(m.id, 100n * 10n ** 18n);

    gate.blockSettle = true;
    await expect(settle(m.id, 'w-frozen-rate')).rejects.toThrow(/simulated ledger outage/);
    await sql`UPDATE pay.merchants SET pricing = ${sql.json({ feeBps: 900 } as never)} WHERE id = ${m.id}`;
    gate.blockSettle = false;

    const frozen = await settle(m.id, 'w-frozen-rate');
    expect(frozen.status).toBe('posted');
    expect(formatAmount(frozen.fees)).toBe('2.5');
    expect(formatAmount(await proceedsOf(m.id))).toBe('97.5');

    await captured(m.id, 100n * 10n ** 18n);
    const next = await settle(m.id, 'w-new-rate');
    expect(formatAmount(next.gross)).toBe('100');
    expect(formatAmount(next.fees)).toBe('9');
    expect(formatAmount(await proceedsOf(m.id))).toBe('188.5');
    expect(formatAmount(await feesBooked())).toBe('11.5');
    expect(await clearingOf(m.id)).toBe(0n);
    expect(base.reconcile()).toEqual({ ok: true });
  });
});
