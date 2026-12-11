import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import {
  MemoryLedger,
  formatAmount,
  merchantClearing,
  merchantProceeds,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import { PayService } from './payment-service.js';
import { registerPublicPayRest } from './public-rest.js';
import { MemoryRestIdempotencyStore, type RestIdempotencyStore } from './rest-idempotency.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter, type CardSandboxOptions } from './rails/card-sandbox.js';
import type { RailAdapter } from './rails/rail-adapter.js';
import { payLedgerOver } from './ledger-client.js';

function httpMoneyAcquirer(options: CardSandboxOptions): RailAdapter {
  const inner = new CardSandboxAdapter(options);
  return {
    id: 'card-acquirer',
    capabilities: inner.capabilities,
    refundIsIdempotentByRefundId: inner.refundIsIdempotentByRefundId,
    mode: 'live',
    health: () => inner.health(),
    authorize: (payment) => inner.authorize(payment),
    capture: (ref) => inner.capture(ref),
    refund: (ref, amount, opts) => inner.refund(ref, amount, opts),
    refundIdempotencyKey: (railRef, refundId) => inner.refundIdempotencyKey(railRef, refundId),
    queryRefund: (idempotencyKey) => inner.queryRefund(idempotencyKey),
    payout: (instruction) => inner.payout(instruction),
    payoutIdempotencyKey: (instruction) => inner.payoutIdempotencyKey(instruction),
    queryPayout: (idempotencyKey) => inner.queryPayout(idempotencyKey),
    verifyWebhook: (req) => inner.verifyWebhook(req),
  };
}

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = [
  '0000_pay_init.sql',
  '0002_pay_payment_links.sql',
  '0003_pay_checkout_sessions.sql',
  '0005_pay_merchant_kyb.sql',
  '0009_pay_submerchant_tree.sql',
  '0050_pay_control_tiers.sql',
  '0051_pay_control_pricing.sql',
  '0071_pay_merchant_names.sql',
  '0073_pay_settlement_read.sql',
  '20261024084448_pay_business_categories.sql',
  '20261029051500_pay_business_category_standard.sql',
  '20261114093115_pay_merchant_own_wallet_acceptance.sql',
].map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const EDGE_SECRET = 'a-pay-public-rest-money-edge-secret-long-enough';
const RAIL_SECRET = 'svc-pay-money-rest-test-secret-32-characters-x';
const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const ASSET = 'USDT';

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: OWNER,
    userId: OWNER,
    sid: '55555555-5555-4555-8555-555555555555',
    scopes: ['pay:read', 'pay:write', 'pay:refund'],
    tier: 'basic',
    mfa: false,
    key_env: 'live',
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

function signed(p: Principal = principal()): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
    'content-type': 'application/json',
  };
}

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-pay public-rest is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('svc-pay public REST money paths PG-hard', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let ledger: MemoryLedger;
  let postedKeys: string[];
  let recording: MemoryLedgerBook;
  let pay: PayService;
  let app: FastifyInstance | undefined;

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations: MIGRATIONS });
  }, 120_000);

  beforeEach(async () => {
    if (!db) throw new Error('H8a: svc-pay public-rest PG was not opened');
    await db.truncateAll();
    ledger = new MemoryLedger();
    postedKeys = [];
    recording = {
      post: async (request: PostRequest) => {
        postedKeys.push(request.idempotencyKey);
        return ledger.post(request);
      },
      balance: (ref) => ledger.balance(ref),
      balances: (ownerType, ownerId) => ledger.balances(ownerType, ownerId),
      getTx: (txId) => ledger.getTx(txId),
      getTxByKey: (key) => ledger.getTxByKey(key),
    };
    pay = new PayService(
      db.sql,
      payLedgerOver(recording),
      new RailRegistry([
        httpMoneyAcquirer({ secret: RAIL_SECRET, toleranceSeconds: 300 }),
        new CardSandboxAdapter({ secret: RAIL_SECRET, toleranceSeconds: 300 }),
      ]),
    );
  });

  afterAll(async () => {
    await app?.close();
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function build(idempotency: RestIdempotencyStore): Promise<FastifyInstance> {
    await app?.close();
    const built = Fastify({ logger: false });
    await registerPublicPayRest(built, {
      edgeSecret: EDGE_SECRET,
      serviceName: 'svc-pay',
      pay,
      idempotency,
    });
    await built.ready();
    app = built;
    return built;
  }

  const clearingOf = async (merchantId: string) => formatAmount((await ledger.balance(merchantClearing(merchantId, ASSET))).amount);
  const proceedsOf = async (merchantId: string) => formatAmount((await ledger.balance(merchantProceeds(merchantId, ASSET))).amount);
  const keysMatching = (prefix: string) => postedKeys.filter((k) => k.startsWith(prefix));

  async function merchant() {
    return pay.createMerchant({ userId: OWNER, pricing: { feeBps: 0 } });
  }

  async function authorizedPayment(http: FastifyInstance, merchantId: string, amount = '100'): Promise<string> {
    const created = await http.inject({
      method: 'POST',
      url: '/v1/payments',
      headers: { ...signed(), 'idempotency-key': `create:${merchantId}:${amount}` },
      payload: {
        merchantId,
        amount,
        assetId: ASSET,
        method: 'card',
        railAdapter: 'card-acquirer',
        instrument: { kind: 'card', token: 'tok_ok' },
      },
    });
    expect(created.statusCode, created.payload).toBe(200);
    const id = created.json().id as string;

    const authorized = await http.inject({
      method: 'POST',
      url: `/v1/payments/${id}/authorize`,
      headers: { ...signed(), 'idempotency-key': `authorize:${id}` },
      payload: {},
    });
    expect(authorized.statusCode, authorized.payload).toBe(200);
    return id;
  }

  describe('the mounted write surface moves value through the ledger', () => {
    it('captures over HTTP and the merchant clearing balance is what moved', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await authorizedPayment(http, m.id, '100');

      expect(await clearingOf(m.id)).toBe('0');

      await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/capture`,
        headers: { ...signed(), 'idempotency-key': `capture:${id}` },
        payload: {},
      });

      expect(await clearingOf(m.id)).toBe('100');
      expect(keysMatching(`payment.capture:${id}`)).toEqual([`payment.capture:${id}`]);
    });
  });

  describe('a replayed capture acts once', () => {
    it('same Idempotency-Key twice: one distinct ledger key, one movement', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await authorizedPayment(http, m.id, '100');
      const headers = { ...signed(), 'idempotency-key': `capture:${id}` };

      await http.inject({ method: 'POST', url: `/v1/payments/${id}/capture`, headers, payload: {} });
      await http.inject({ method: 'POST', url: `/v1/payments/${id}/capture`, headers, payload: {} });

      expect(await clearingOf(m.id)).toBe('100');
      expect(new Set(keysMatching('payment.capture:')).size).toBe(1);
    });

    it('capture retried with the journal LOST still moves exactly once', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await authorizedPayment(http, m.id, '100');
      const headers = { ...signed(), 'idempotency-key': `capture:${id}` };

      await http.inject({ method: 'POST', url: `/v1/payments/${id}/capture`, headers, payload: {} });
      const retried = await build(new MemoryRestIdempotencyStore());
      await retried.inject({ method: 'POST', url: `/v1/payments/${id}/capture`, headers, payload: {} });

      expect(await clearingOf(m.id)).toBe('100');
      expect(new Set(keysMatching('payment.capture:')).size).toBe(1);
    });
  });

  describe('authority is asserted before value moves, not after', () => {
    it('a stranger capturing another merchant’s payment is told it does not exist, BY CODE and moves nothing', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await authorizedPayment(http, m.id, '100');

      const res = await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/capture`,
        headers: { ...signed(principal({ sub: STRANGER, userId: STRANGER })), 'idempotency-key': `capture:${id}` },
        payload: {},
      });

      expect(res.json().error.code).toBe('pay.payment_not_found');
      expect(await clearingOf(m.id)).toBe('0');
      expect(keysMatching('payment.capture:')).toEqual([]);
    });

    it('a writer without pay:refund cannot move a refund out — by code, and nothing moves', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await authorizedPayment(http, m.id, '100');
      await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/capture`,
        headers: { ...signed(), 'idempotency-key': `capture:${id}` },
        payload: {},
      });
      const before = await clearingOf(m.id);

      const res = await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/refund`,
        headers: {
          ...signed(principal({ scopes: ['pay:read', 'pay:write'] })),
          'idempotency-key': `refund:${id}`,
        },
        payload: { amount: '10' },
      });

      expect(res.json().error.code).toBe('pay.unauthorized');
      expect(await clearingOf(m.id)).toBe(before);
      expect(keysMatching('payment.refund:')).toEqual([]);
    });
  });

  describe('a replayed refund acts once', () => {
    async function captured(http: FastifyInstance, merchantId: string) {
      const id = await authorizedPayment(http, merchantId, '100');
      await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/capture`,
        headers: { ...signed(), 'idempotency-key': `capture:${id}` },
        payload: {},
      });
      return id;
    }

    it('same key twice through the journal refunds once', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await captured(http, m.id);
      const headers = { ...signed(), 'idempotency-key': `refund:${id}:partial` };

      await http.inject({ method: 'POST', url: `/v1/payments/${id}/refund`, headers, payload: { amount: '10' } });
      await http.inject({ method: 'POST', url: `/v1/payments/${id}/refund`, headers, payload: { amount: '10' } });

      expect(await clearingOf(m.id)).toBe('90');
      expect(new Set(keysMatching('payment.refund:')).size).toBe(1);
    });

    it('partial refund retried with the journal LOST refunds exactly once', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await captured(http, m.id);
      const headers = { ...signed(), 'idempotency-key': `refund:${id}:partial` };

      const first = await http.inject({ method: 'POST', url: `/v1/payments/${id}/refund`, headers, payload: { amount: '10' } });
      expect(first.statusCode, first.payload).toBe(200);
      const retried = await build(new MemoryRestIdempotencyStore());
      const second = await retried.inject({ method: 'POST', url: `/v1/payments/${id}/refund`, headers, payload: { amount: '10' } });
      expect(second.statusCode, second.payload).toBe(200);

      expect(await clearingOf(m.id)).toBe('90');
      expect(new Set(keysMatching('payment.refund:')).size).toBe(1);

      expect(second.json().refundedAmount).toBe('10');
      const read = await retried.inject({ method: 'GET', url: `/v1/payments/${id}`, headers: signed() });
      expect(read.json().refundedAmount).toBe('10');
    });

    it('a DIFFERENT Idempotency-Key is a second, real partial refund', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await captured(http, m.id);

      await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/refund`,
        headers: { ...signed(), 'idempotency-key': `refund:${id}:first` },
        payload: { amount: '10' },
      });
      await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/refund`,
        headers: { ...signed(), 'idempotency-key': `refund:${id}:second` },
        payload: { amount: '10' },
      });

      expect(await clearingOf(m.id)).toBe('80');
      expect(new Set(keysMatching('payment.refund:')).size).toBe(2);
    });

    it('an explicit body refundId still owns the ledger key', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await captured(http, m.id);

      await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/refund`,
        headers: { ...signed(), 'idempotency-key': `refund:${id}:hdr` },
        payload: { amount: '10', refundId: 'merchant-refund-77' },
      });

      expect(await clearingOf(m.id)).toBe('90');
      expect(keysMatching('payment.refund:')).toEqual([`payment.refund:${id}:merchant-refund-77`]);
    });

    it('same body refundId with a different amount conflicts — no silent success', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await captured(http, m.id);

      await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/refund`,
        headers: { ...signed(), 'idempotency-key': `refund:${id}:a1` },
        payload: { amount: '10', refundId: 'merchant-refund-bind' },
      });
      const conflict = await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/refund`,
        headers: { ...signed(), 'idempotency-key': `refund:${id}:a2` },
        payload: { amount: '50', refundId: 'merchant-refund-bind' },
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json().error.code).toBe('pay.refund_id_conflict');
      expect(await clearingOf(m.id)).toBe('90');
      expect(new Set(keysMatching('payment.refund:')).size).toBe(1);
    });

    it('empty body refundId uses restRefundId — one stable ledger key', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await captured(http, m.id);
      const headers = { ...signed(), 'idempotency-key': `refund:${id}:blank` };

      await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/refund`,
        headers,
        payload: { amount: '10', refundId: '' },
      });
      const retried = await build(new MemoryRestIdempotencyStore());
      await retried.inject({
        method: 'POST',
        url: `/v1/payments/${id}/refund`,
        headers,
        payload: { amount: '10', refundId: '' },
      });
      expect(await clearingOf(m.id)).toBe('90');
      expect(new Set(keysMatching('payment.refund:')).size).toBe(1);
      const keys = keysMatching('payment.refund:');
      expect(keys[0]).toMatch(new RegExp(`^payment\\.refund:${id}:rest:${id}:`));
    });
  });

  describe('doctrine §0.6 through the public surface', () => {
    it('the balances route answers from the ledger, matching what the ledger says', async () => {
      const http = await build(new MemoryRestIdempotencyStore());
      const m = await merchant();
      const id = await authorizedPayment(http, m.id, '100');
      await http.inject({
        method: 'POST',
        url: `/v1/payments/${id}/capture`,
        headers: { ...signed(), 'idempotency-key': `capture:${id}` },
        payload: {},
      });

      const res = await http.inject({
        method: 'GET',
        url: `/v1/balances?merchantId=${m.id}&assetId=${ASSET}`,
        headers: signed(),
      });

      expect(res.json().clearing).toBe(await clearingOf(m.id));
      expect(res.json().available).toBe(await proceedsOf(m.id));
    });
  });

  describe('HTTP payment create recovery and live/sandbox identity isolation', () => {
    async function paymentCount(merchantId: string): Promise<number> {
      const [row] = await db!.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pay.payments WHERE merchant_id = ${merchantId}`;
      return row?.n ?? 0;
    }

    it('interrupted journal put after a committed create does not fake 200 or no-effect, and retry recovers the same payment', async () => {
      const inner = new MemoryRestIdempotencyStore();
      let failNextPut = true;
      const interrupting: RestIdempotencyStore = {
        claim: (ownerId, key, fp) => inner.claim(ownerId, key, fp),
        put: async (ownerId, key, record, token) => {
          if (failNextPut) {
            failNextPut = false;
            throw new Error('journal persistence interrupted');
          }
          return inner.put(ownerId, key, record, token);
        },
        abandon: (ownerId, key, token) => inner.abandon(ownerId, key, token),
      };
      const http = await build(interrupting);
      const m = await merchant();
      const payload = {
        merchantId: m.id,
        amount: '42.5',
        assetId: ASSET,
        method: 'card',
        railAdapter: 'card-acquirer',
        instrument: { kind: 'card', token: 'tok_ok' },
      };
      const headers = { ...signed(), 'idempotency-key': `create:interrupt:${m.id}` };

      const first = await http.inject({ method: 'POST', url: '/v1/payments', headers, payload });
      expect(first.statusCode, first.payload).toBe(500);
      expect(first.payload).not.toContain('NOTHING WAS ATTEMPTED');
      expect(await paymentCount(m.id)).toBe(1);

      const [committed] = await db!.sql<{ id: string }[]>`SELECT id FROM pay.payments WHERE merchant_id = ${m.id}`;
      expect(committed?.id).toBeTruthy();

      const changed = await http.inject({
        method: 'POST',
        url: '/v1/payments',
        headers,
        payload: { ...payload, amount: '99' },
      });
      expect(changed.statusCode, changed.payload).toBe(409);
      expect(changed.json().error.code).toBe('pay.identity_admission_conflict');
      expect(await paymentCount(m.id)).toBe(1);

      const recoveredApp = await build(new MemoryRestIdempotencyStore());
      const second = await recoveredApp.inject({ method: 'POST', url: '/v1/payments', headers, payload });
      expect(second.statusCode, second.payload).toBe(200);
      expect(second.json().id).toBe(committed!.id);
      expect(second.json().mode).toBe('live');
      expect(await paymentCount(m.id)).toBe(1);
    });

    it('keeps live and sandbox identities distinct when the same user reuses an Idempotency-Key', async () => {
      const sharedJournal = new MemoryRestIdempotencyStore();
      const http = await build(sharedJournal);
      const m = await merchant();
      const payload = {
        merchantId: m.id,
        amount: '25',
        assetId: ASSET,
        method: 'card',
        railAdapter: 'card-acquirer',
        instrument: { kind: 'card', token: 'tok_ok' },
      };
      const liveHeaders = (key: string) => ({
        ...signed(principal({ key_env: 'live', kid: 'k-live' })),
        'idempotency-key': key,
      });
      const sandboxHeaders = (key: string) => ({
        ...signed(principal({ key_env: 'sandbox', kid: 'k-sandbox' })),
        'idempotency-key': key,
      });

      const sb1 = await http.inject({ method: 'POST', url: '/v1/payments', headers: sandboxHeaders('shared:1'), payload });
      expect(sb1.statusCode, sb1.payload).toBe(200);
      expect(sb1.json().mode).toBe('sandbox');
      expect(sb1.json().railAdapter).toBe('card-sandbox');

      const live1 = await http.inject({ method: 'POST', url: '/v1/payments', headers: liveHeaders('shared:1'), payload });
      expect(live1.statusCode, live1.payload).toBe(200);
      expect(live1.json().mode).toBe('live');
      expect(live1.json().railAdapter).toBe('card-acquirer');
      expect(live1.json().id).not.toBe(sb1.json().id);

      const live2 = await http.inject({ method: 'POST', url: '/v1/payments', headers: liveHeaders('shared:2'), payload });
      expect(live2.statusCode, live2.payload).toBe(200);
      expect(live2.json().mode).toBe('live');

      const sb2 = await http.inject({ method: 'POST', url: '/v1/payments', headers: sandboxHeaders('shared:2'), payload });
      expect(sb2.statusCode, sb2.payload).toBe(200);
      expect(sb2.json().mode).toBe('sandbox');
      expect(sb2.json().railAdapter).toBe('card-sandbox');
      expect(sb2.json().id).not.toBe(live2.json().id);

      const fresh = await build(new MemoryRestIdempotencyStore());
      const live2Retry = await fresh.inject({ method: 'POST', url: '/v1/payments', headers: liveHeaders('shared:2'), payload });
      const sb2Retry = await fresh.inject({ method: 'POST', url: '/v1/payments', headers: sandboxHeaders('shared:2'), payload });
      expect(live2Retry.statusCode, live2Retry.payload).toBe(200);
      expect(sb2Retry.statusCode, sb2Retry.payload).toBe(200);
      expect(live2Retry.json().id).toBe(live2.json().id);
      expect(sb2Retry.json().id).toBe(sb2.json().id);
      expect(await paymentCount(m.id)).toBe(4);
    });
  });
});
