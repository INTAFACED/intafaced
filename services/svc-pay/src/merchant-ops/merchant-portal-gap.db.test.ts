import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { Principal } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { MemoryLedger, formatAmount, merchantClearing, parseAmount, railBoundary } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { createFounderAuthority } from '../founder-authority.js';
import { defaultDisputeCaseStore } from '../fraud/dispute-case.js';
import { PayService } from '../payment-service.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { RailRegistry } from '../rails/registry.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from '../routing/decide.js';
import type { DisputeEvidenceGate, DisputeEvidenceScanner } from './dispute-evidence-policy.js';
import type { InvoiceLinkPort } from './invoices.js';
import { createMerchantOpsRouter } from './router.js';
import { payLedgerOver } from '../ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_portal_gap_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const nid = () => randomUUID();
const identity = { identityUrl: 'https://identity.invalid', serviceSecret: 's'.repeat(32) };
const principalOf = (userId: string, over: Partial<Principal> = {}): Principal => ({
  userId,
  sub: userId,
  sid: nid(),
  scopes: ['pay:read', 'pay:write'],
  mfa: true,
  tier: 'full',
  expiresAt: new Date(Date.now() + 600_000),
  ...over,
});
const ctxOf = (principal: Principal): Context => ({ principal, service: null, region: 'DE', requestId: nid() });

async function refusal(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    const err = e as { code: string; message: string; cause?: { code?: string } };
    return { code: err.code, message: err.message, cause: err.cause?.code };
  }
  throw new Error('expected a refusal');
}

function linkPort(sql: Sql): InvoiceLinkPort {
  return {
    async createPaymentLink(input) {
      const token = `pl_${nid()}`;
      const rows = await sql<Array<{ id: string; token_prefix: string; expires_at: Date; max_uses: number | null }>>`
        INSERT INTO pay.payment_links (merchant_id, token_hash, token_prefix, label, amount, currency, max_uses, expires_at)
        VALUES (
          ${input.merchantId},
          ${createHash('sha256').update(token).digest('hex')},
          ${token.slice(0, 10)},
          ${input.label},
          ${formatAmount(input.amount ?? 1n)},
          ${input.currency ?? null},
          ${input.maxUses ?? null},
          ${new Date(Date.now() + 86_400_000)}
        )
        RETURNING id, token_prefix, expires_at, max_uses`;
      const row = rows[0]!;
      return {
        id: row.id,
        token,
        prefix: row.token_prefix,
        label: input.label,
        expiresAt: row.expires_at,
        maxUses: row.max_uses,
      };
    },
    async deactivatePaymentLink(merchantId, linkId) {
      const rows = await sql<Array<{ id: string }>>`
        UPDATE pay.payment_links SET active = false WHERE id = ${linkId} AND merchant_id = ${merchantId} RETURNING id`;
      return { deactivated: rows.length > 0 };
    },
  };
}

describe('merchant portal gaps: dispute deadlines, evidence, invoices', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: Sql;
  const owner = nid();
  const other = nid();
  const viewer = nid();
  const developer = nid();
  const finance = nid();
  let merchant = '';
  let foreign = '';

  const founderAuthority = createFounderAuthority({ ...identity, fetcher: async () => new Response('{}', { status: 404 }) });
  const cleanScanner: DisputeEvidenceScanner = { scan: async () => 'clean' };
  const clean: DisputeEvidenceGate = { uploadEnabled: true, scanEnabled: true, scanner: cleanScanner };
  const routerFor = (gate: DisputeEvidenceGate = clean) =>
    createMerchantOpsRouter({
      sql,
      founderAuthority,
      disputes: defaultDisputeCaseStore,
      exportKick: () => undefined,
      evidence: gate,
      invoiceLinks: linkPort(sql),
    });
  const as = (userId: string, gate: DisputeEvidenceGate = clean) => routerFor(gate).createCaller(ctxOf(principalOf(userId)));

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
    merchant = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${owner}) RETURNING id`)[0]!.id;
    foreign = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${other}) RETURNING id`)[0]!.id;
    await sql`UPDATE pay.merchants SET status = 'active'::pay.merchant_status WHERE id = ${merchant}`;
    for (const [userId, role] of [
      [viewer, 'viewer'],
      [developer, 'developer'],
      [finance, 'finance'],
    ] as const) {
      await sql`
        INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at)
        VALUES (${merchant}, ${userId}, ${role}, 'active', ${owner}, now())`;
    }
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });

  function payAttempt() {
    const rail = new CardSandboxAdapter({ secret: 'svc-pay-test-secret-at-least-32-characters', toleranceSeconds: 300 });
    return new PayService(sql, payLedgerOver(new MemoryLedger()), new RailRegistry([rail]), {
      checkoutRails: [{ railId: 'card-sandbox', method: 'card' }],
      checkoutRiskBand: 'low',
      publicCheckoutMovement: 'allow-sandbox',
      routingProfiles: REFERENCE_RAIL_ROUTING_PROFILES.map((profile) =>
        profile.railId === 'card-sandbox' ? { ...profile, successRate: '0.88' } : profile,
      ),
    });
  }

  async function payment(status: string, amount = '10', merchantId = merchant) {
    const rows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status)
      VALUES (${merchantId}, ${amount}, 'USDT', 'card', 'card-sandbox', ${'ref-' + nid()}, ${status}::pay.payment_status)
      RETURNING id`;
    return rows[0]!.id;
  }




  it('refuses a payment that no longer covers the invoice', async () => {
    const caller = as(owner);
    const invoice = (await caller.merchantOps.invoices.create({
      requestId: nid(),
      assetId: 'USDT',
      amount: '10',
    })) as { id: string };
    const paymentId = await payment('captured', '10');
    await sql`
      INSERT INTO pay.payment_events (payment_id, event, payload)
      VALUES (${paymentId}, 'captured', ${sql.json({ amount: '10' })}),
             (${paymentId}, 'refunded', ${sql.json({ amount: '4', refundId: 'partial' })})`;

    expect(
      (
        await refusal(() =>
          caller.merchantOps.invoices.markPaidByPayment({
            requestId: nid(),
            invoiceId: invoice.id,
            paymentId,
          }),
        )
      ).cause,
    ).toBe('pay.invoice_payment_mismatch');
  });

  it('refuses a payment with a refund in flight, and takes one whose refund was reversed', async () => {
    const caller = as(owner);
    const invoice = (await caller.merchantOps.invoices.create({
      requestId: nid(),
      assetId: 'USDT',
      amount: '10',
    })) as { id: string };
    const paymentId = await payment('captured', '10');
    await sql`
      INSERT INTO pay.payment_events (payment_id, event, payload)
      VALUES (${paymentId}, 'captured', ${sql.json({ amount: '10' })}),
             (${paymentId}, 'refund.posted', ${sql.json({ amount: '4', refundId: 'pending' })})`;
    expect(
      (
        await refusal(() =>
          caller.merchantOps.invoices.markPaidByPayment({
            requestId: nid(),
            invoiceId: invoice.id,
            paymentId,
          }),
        )
      ).cause,
    ).toBe('pay.invoice_payment_mismatch');

    await sql`
      INSERT INTO pay.payment_events (payment_id, event, payload)
      VALUES (${paymentId}, 'refund.reversed', ${sql.json({ amount: '4', refundId: 'pending' })})`;
    const paid = (await caller.merchantOps.invoices.markPaidByPayment({
      requestId: nid(),
      invoiceId: invoice.id,
      paymentId,
    })) as { status: string; paymentId: string | null };
    expect(paid).toMatchObject({ status: 'paid', paymentId });
  });




  it('records the webhook due date on the dispute the rail named', async () => {
    const railRef = `ch_${nid()}`;
    const rows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status)
      VALUES (${merchant}, '10', 'USDT', 'card', 'card-sandbox', ${railRef}, 'captured'::pay.payment_status)
      RETURNING id`;
    const paymentId = rows[0]!.id;
    const rail = new CardSandboxAdapter({ secret: 'svc-pay-test-secret-at-least-32-characters', toleranceSeconds: 300 });
    const ledger = new MemoryLedger();
    await ledger.post({
      idempotencyKey: `test.clearing:${nid()}`,
      module: 'pay',
      reason: 'test.capture.seed',
      entries: [
        { account: railBoundary('card-sandbox', 'USDT'), direction: 'credit', amount: parseAmount('10') },
        { account: merchantClearing(merchant, 'USDT'), direction: 'debit', amount: parseAmount('10') },
      ],
    });
    const pay = new PayService(sql, payLedgerOver(ledger), new RailRegistry([rail]));
    const due = '2026-11-01T15:04:05.000Z';
    const disputeId = `dp-hook-${nid()}`;
    await pay.handleWebhook(
      'card-sandbox',
      rail.signWebhook({
        id: `evt-${nid()}`,
        type: 'dispute.opened',
        ref: railRef,
        amount: '10',
        assetId: 'USDT',
        disputeId,
        evidenceDueBy: due,
      }),
    );
    const detail = (await as(owner).merchantOps.disputes.get({ disputeId })) as {
      responseDueAt: string | null;
      openingLedger: { wire: string; refuseCode: string | null };
      paymentId: string;
    };
    expect(detail.paymentId).toBe(paymentId);
    expect(detail.responseDueAt).toBe(due);
    expect(detail.openingLedger.wire).toBe('posted');
    expect(detail.openingLedger.refuseCode).toBeNull();
    await pay.handleWebhook(
      'card-sandbox',
      rail.signWebhook({
        id: `evt-${nid()}`,
        type: 'dispute.opened',
        ref: railRef,
        amount: '10',
        assetId: 'USDT',
        disputeId,
        evidenceDueBy: '2027-01-01T00:00:00.000Z',
      }),
    );
    const still = (await as(owner).merchantOps.disputes.get({ disputeId })) as { responseDueAt: string | null };
    expect(still.responseDueAt).toBe(due);
  });
});
