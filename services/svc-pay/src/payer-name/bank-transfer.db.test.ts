import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, formatAmount, merchantClearing, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { PayService } from '../payment-service.js';
import { RailRegistry } from '../rails/registry.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';
import { MemoryChain } from '../rails/chain-port.js';
import { BankPayoutAbsentAdapter } from '../rails/bank-payout.js';
import { BankTransferSandboxAdapter } from '../rails/bank-transfer-sandbox.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from '../routing/decide.js';
import type { PayerNameMatchRule } from './match.js';
import { payLedgerOver } from '../ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzleDir, file), 'utf8'));

const SECRET = 'svc-pay-test-secret-at-least-32-characters';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_bank_transfer_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

async function refusal(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (error) {
    const err = error as { code?: string; detail?: unknown };
    return { code: err.code, detail: err.detail };
  }
  throw new Error('expected a refusal');
}

describe(
  'a bank transfer at hosted checkout is captured only when the name it came from passes (J-merchant-04 step 6)',
  { timeout: 30_000 },
  () => {
    let adminStop: () => Promise<void> = async () => undefined;
    let db: TestDatabase | undefined;
    let sql!: Sql;
    const ledger = new MemoryLedger();
    const chain = new MemoryChain();
    const crypto = new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 });
    const bank = new BankTransferSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    const rails = new RailRegistry([crypto, new BankPayoutAbsentAdapter(), bank]);

    const service = (rule: PayerNameMatchRule | null) =>
      new PayService(sql, payLedgerOver(ledger), rails, {
        checkoutRails: [
          { railId: 'crypto-native', method: 'crypto' },
          { railId: 'bank-transfer-sandbox', method: 'bank_transfer' },
        ],
        checkoutRiskBand: 'low',
        routingProfiles: REFERENCE_RAIL_ROUTING_PROFILES.map((p) => ({ ...p, successRate: '0.9' })),
        linkDefaultTtlDays: 30,
        linkMaxTtlDays: 365,
        checkoutSessionTtlSeconds: 900,
        maxOpenSessionsPerLink: 25,
        payerNameMatchRule: rule,
      });

    async function eurLink(pay: PayService, amount = '30') {
      const m = await pay.createMerchant({ userId: randomUUID(), pricing: { feeBps: 0 } });
      return {
        merchantId: m.id,
        link: await pay.createPaymentLink({ merchantId: m.id, label: 'TEST invoice', amount: amt(amount), currency: 'EUR' }),
      };
    }

    async function transfer(pay: PayService, body: { id: string; ref: string; amount: string; payerName?: string }) {
      const delivery = bank.signWebhook({ type: 'captured', assetId: 'EUR', ...body });
      bank.receive(bank.verifyWebhook(delivery));
      return pay.handleWebhook(bank.id, delivery);
    }

    const paymentOf = async (paymentId: string) =>
      (
        await sql<Array<{ status: string; method: string; rail_ref: string | null }>>`
      SELECT status, method, rail_ref FROM pay.payments WHERE id = ${paymentId}`
      )[0]!;
    const sessionPayment = async (sessionToken: string) => {
      const [row] = await sql<Array<{ payment_id: string }>>`
      SELECT payment_id FROM pay.checkout_sessions WHERE token_prefix = ${sessionToken.slice(0, 10)} ORDER BY created_at DESC LIMIT 1`;
      return row!.payment_id;
    };
    const clearing = async (merchantId: string) => formatAmount((await ledger.balance(merchantClearing(merchantId, 'EUR'))).amount);

    beforeAll(async () => {
      const opened = await openAdmin();
      adminStop = opened.stop;
      db = await createTestDatabase({ service: 'pay', url: opened.url, migrations });
      sql = db.sql;
    }, 180_000);

    afterAll(async () => {
      await db?.drop();
      await adminStop();
    });










    const chooseTestCategory = async (merchantId: string, cls: 'standard' | 'permissionless' | 'restricted') => {
      const key = `test-${cls}-${randomUUID().slice(0, 8)}`;
      const reserve = cls === 'restricted' ? { percent: '5', holdDays: 90 } : null;
      const after = { key, label: 'TEST category', class: cls, reserve };
      await sql.begin(async (tx) => {
        await tx`
          INSERT INTO pay.business_categories (key, label, class, reserve_percent, reserve_hold_days, version, updated_by, approved_by)
          VALUES (${key}, 'TEST category', ${cls}, ${reserve?.percent ?? null}, ${reserve?.holdDays ?? null}, 1, 'founder-a', 'founder-b')`;
        await tx`
          INSERT INTO pay.business_category_events (key, actor_id, approver_id, before, after, reason)
          VALUES (${key}, 'founder-a', 'founder-b', NULL, ${tx.json(after)}, 'TEST category')`;
        const [counted] = await tx<Array<{ version: string }>>`SELECT count(*)::text AS version FROM pay.business_category_events`;
        const version = counted!.version;
        await tx`
          INSERT INTO pay.merchant_categories (merchant_id, category_key, table_version, chosen_by)
          VALUES (${merchantId}, ${key}, ${version}, ${merchantId})`;
        await tx`
          INSERT INTO pay.merchant_category_events (merchant_id, category_key, table_version, actor_id)
          VALUES (${merchantId}, ${key}, ${version}, ${merchantId})`;
      });
    };

    it('a business whose category takes crypto only and that never saved its methods opens a USDT link on crypto and refuses a EUR one', async () => {
      const pay = service('exact_normalised');
      const m = await pay.createMerchant({ userId: randomUUID(), pricing: { feeBps: 0 } });
      await chooseTestCategory(m.id, 'permissionless');
      const usdt = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST USDT', amount: amt('7'), currency: 'USDT' });
      const opened = await pay.openCheckoutSession({ linkToken: usdt.token, geoCountry: 'DE' });
      expect(opened.session.method).toBe('crypto');
      expect((await paymentOf(await sessionPayment(opened.sessionToken))).method).toBe('crypto');

      const eur = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST EUR', amount: amt('7'), currency: 'EUR' });
      const before = (await sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM pay.payments`)[0]!.n;
      expect(
        await refusal(() =>
          pay.openCheckoutSession({ linkToken: eur.token, geoCountry: 'DE', method: 'bank_transfer', payerName: 'Ada Lovelace' }),
        ),
      ).toMatchObject({ code: 'pay.category_rail_refused', detail: { allowed: ['crypto-native'] } });
      expect(await refusal(() => pay.openCheckoutSession({ linkToken: eur.token, geoCountry: 'DE' }))).toMatchObject({
        code: 'pay.checkout_no_method',
      });
      expect((await sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM pay.payments`)[0]!.n).toBe(before);
    });

    it('a standard category limits nothing: a fiat link opens on a bank transfer, a crypto one on crypto', async () => {
      const pay = service('exact_normalised');
      const m = await pay.createMerchant({ userId: randomUUID(), pricing: { feeBps: 0 } });
      await chooseTestCategory(m.id, 'standard');
      const usdt = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST USDT', amount: amt('7'), currency: 'USDT' });
      expect((await pay.openCheckoutSession({ linkToken: usdt.token, geoCountry: 'DE' })).session.method).toBe('crypto');
      const eur = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST EUR', amount: amt('7'), currency: 'EUR' });
      const opened = await pay.openCheckoutSession({ linkToken: eur.token, geoCountry: 'DE', payerName: 'Ada Lovelace' });
      expect(opened.session.method).toBe('bank_transfer');
    });

    it('a restricted category drops only card rails: a fiat link still opens on a bank transfer, a crypto one on crypto', async () => {
      const pay = service('exact_normalised');
      const m = await pay.createMerchant({ userId: randomUUID(), pricing: { feeBps: 0 } });
      await chooseTestCategory(m.id, 'restricted');
      const usdt = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST USDT', amount: amt('7'), currency: 'USDT' });
      expect((await pay.openCheckoutSession({ linkToken: usdt.token, geoCountry: 'DE' })).session.method).toBe('crypto');
      const eur = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST EUR', amount: amt('7'), currency: 'EUR' });
      expect(await refusal(() => pay.openCheckoutSession({ linkToken: eur.token, geoCountry: 'DE' }))).toMatchObject({
        code: 'pay.payer_name_required',
      });
      const opened = await pay.openCheckoutSession({ linkToken: eur.token, geoCountry: 'DE', payerName: 'Ada Lovelace' });
      expect(opened.session.method).toBe('bank_transfer');
      expect((await paymentOf(await sessionPayment(opened.sessionToken))).method).toBe('bank_transfer');
    });

  },
);
