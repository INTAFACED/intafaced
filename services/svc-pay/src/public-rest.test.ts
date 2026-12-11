import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryMerchantWebhookStore, MerchantWebhookService } from './merchant-webhooks.js';
import { PayError, type PayService } from './payment-service.js';
import { registerPublicPayRest } from './public-rest.js';
import { MemoryRestIdempotencyStore } from './rest-idempotency.js';
import type { MerchantTeamRead } from './merchant-team-read.js';

/** A TEST retry policy (the owner's value is PAY_WEBHOOK_RETRY_SCHEDULE_SECONDS): seven retries, eight attempts. */
const TEST_RETRY_SCHEDULE = [60, 300, 1_800, 7_200, 43_200, 86_400, 86_400] as const;

/**
 * THE MERCHANT SURFACE — reads (step 1) and mutations (step 2).
 *
 * Law: docs/adr/2026-08-07-pay-public-api-law.md.
 *
 * Step 1 weighted the one catastrophic read question: can a merchant id in a
 * query string reach somebody else's payments.
 *
 * Step 2 adds the money-path questions: Idempotency-Key required, same-key
 * replay, different-body conflict, ownership before the rail runs, decimal
 * strings on write, and refund needing its own scope.
 */

const SECRET = 'a-pay-public-rest-edge-secret-long-enough-x';
const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const MERCHANT = '33333333-3333-4333-8333-333333333333';
const PAYMENT = '44444444-4444-4444-8444-444444444444';
const LINK = '66666666-6666-4666-8666-666666666666';

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: OWNER,
    userId: OWNER,
    sid: '55555555-5555-4555-8555-555555555555',
    scopes: ['pay:read', 'pay:write', 'pay:refund'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

function signed(p: Principal = principal()): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

const paymentRow = {
  id: PAYMENT,
  merchantId: MERCHANT,
  profileId: null,
  amount: parseAmount('1.10'),
  assetId: 'USD',
  method: 'card',
  railAdapter: 'card-sandbox',
  railRef: 'ref-1',
  status: 'captured' as const,
  capturedAmount: parseAmount('1.10'),
  refundedAmount: parseAmount('0'),
  createdAt: new Date('2026-08-07T10:00:00.000Z'),
};

type Call = { method: string; args: unknown[] };

/** Only the methods this surface touches. Everything else would be unused weight. */
function stubPay(over: Partial<Record<string, unknown>> = {}): PayService & { calls: Call[] } {
  const calls: Call[] = [];
  const record =
    <A extends unknown[], R>(name: string, fn: (...args: A) => R | Promise<R>) =>
    async (...args: A): Promise<R> => {
      calls.push({ method: name, args });
      return fn(...args);
    };

  return {
    calls,
    getMerchant: record('getMerchant', async (id: string) => {
      if (id !== MERCHANT) throw new PayError(`merchant ${id} not found`, 'pay.merchant_not_found');
      return { id: MERCHANT, userId: OWNER } as never;
    }),
    getPayment: record('getPayment', async (id: string) => {
      if (id !== PAYMENT) throw new PayError(`payment ${id} not found`, 'pay.payment_not_found');
      return paymentRow as never;
    }),
    listPayments: record('listPayments', async () => ({ items: [paymentRow], nextCursor: null }) as never),
    clearingBalance: record('clearingBalance', async () => parseAmount('2.5')),
    merchantBalance: record('merchantBalance', async () => parseAmount('7.25')),
    createPayment: record('createPayment', async (input: { railAdapter?: string }) => ({
      ...paymentRow,
      status: 'created' as const,
      capturedAmount: parseAmount('0'),
      railRef: null,
      // Echo the rail REST resolved — mode honesty is derived from this field.
      railAdapter: input.railAdapter ?? paymentRow.railAdapter,
    })),
    authorize: record('authorize', async () => ({
      ...paymentRow,
      status: 'authorized' as const,
      capturedAmount: parseAmount('0'),
    })),
    capture: record('capture', async () => paymentRow),
    refund: record('refund', async () => ({
      ...paymentRow,
      status: 'refunded' as const,
      refundedAmount: parseAmount('1.10'),
    })),
    createPaymentLink: record('createPaymentLink', async (input: { label: string; maxUses?: number }) => ({
      id: LINK,
      token: 'pl_testtokenvalue',
      prefix: 'pl_testtoke',
      label: input.label,
      expiresAt: new Date('2026-09-07T10:00:00.000Z'),
      maxUses: input.maxUses ?? null,
      checkoutUrl: '/checkout?token=pl_testtokenvalue',
    })),
    listPaymentLinks: record('listPaymentLinks', async () => ({
      items: [
        {
          id: LINK,
          prefix: 'pl_testtoke',
          label: 'Invoice',
          amount: '10',
          currency: 'USDT',
          active: true,
          expiresAt: '2026-09-07T10:00:00.000Z',
          maxUses: 1,
          uses: 0,
          createdAt: '2026-08-07T10:00:00.000Z',
          token: 'pl_testtokenvalue',
          checkoutUrl: '/checkout?token=pl_testtokenvalue',
        },
      ],
      nextCursor: null,
    })),
    getPaymentLink: record('getPaymentLink', async () => ({
      id: LINK,
      prefix: 'pl_testtoke',
      label: 'Invoice',
      amount: '10',
      currency: 'USDT',
      active: true,
      expiresAt: '2026-09-07T10:00:00.000Z',
      maxUses: 1,
      uses: 0,
      createdAt: '2026-08-07T10:00:00.000Z',
      token: 'pl_testtokenvalue',
      checkoutUrl: '/checkout?token=pl_testtokenvalue',
    })),
    deactivatePaymentLink: record('deactivatePaymentLink', async () => ({ deactivated: true })),
    ...over,
  } as unknown as PayService & { calls: Call[] };
}

async function build(
  pay: PayService = stubPay(),
  idempotency = new MemoryRestIdempotencyStore(),
  webhooks?: MerchantWebhookService,
  teamReads?: MerchantTeamRead,
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, genReqId: () => randomUUID() });
  await registerPublicPayRest(app, {
    edgeSecret: SECRET,
    serviceName: 'svc-pay',
    pay,
    idempotency,
    webhooks: webhooks ?? new MerchantWebhookService(new MemoryMerchantWebhookStore(), { retryScheduleSeconds: TEST_RETRY_SCHEDULE }),
    teamReads,
  });
  await app.ready();
  return app;
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('ownership — the only thing standing between a query string and another merchant', () => {
  it('REFUSES a payment belonging to a merchant the caller does not own', async () => {
    app = await build();

    const res = await app.inject({
      method: 'GET',
      url: `/v1/payments/${PAYMENT}`,
      headers: signed(principal({ sub: STRANGER, userId: STRANGER })),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('pay.payment_not_found');
    expect(res.body).not.toContain(MERCHANT);
    expect(res.body).not.toContain('1.10');
  });

  it('REFUSES a list for a merchant the caller does not own', async () => {
    app = await build();

    const res = await app.inject({
      method: 'GET',
      url: `/v1/payments?merchantId=${MERCHANT}`,
      headers: signed(principal({ sub: STRANGER, userId: STRANGER })),
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('pay.merchant_not_found');
  });

  it('REFUSES a balance for a merchant the caller does not own', async () => {
    app = await build();

    const res = await app.inject({
      method: 'GET',
      url: `/v1/balances?merchantId=${MERCHANT}&assetId=USD`,
      headers: signed(principal({ sub: STRANGER, userId: STRANGER })),
    });

    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain('7.25');
  });

});





describe('step 2 — mutating paths + Idempotency-Key (ADR §2.2)', () => {
  const createBody = {
    merchantId: MERCHANT,
    amount: '1.10',
    assetId: 'USD',
    method: 'card',
    railAdapter: 'card-sandbox',
  };

  /** Step-2 fixtures use a sandbox key so createPayment may name card-sandbox. */
  function sandboxSigned(p: Principal = principal({ key_env: 'sandbox', kid: 'key-sandbox' })): Record<string, string> {
    return signed(p);
  }





  it('REFUSES create/capture/authorize on another merchant BEFORE the service mutates', async () => {
    const pay = stubPay();
    app = await build(pay);
    const stranger = signed(principal({ sub: STRANGER, userId: STRANGER, key_env: 'sandbox' }));

    const create = await app.inject({
      method: 'POST',
      url: '/v1/payments',
      headers: { ...stranger, 'content-type': 'application/json', 'idempotency-key': 'stranger:create' },
      payload: createBody,
    });
    expect(create.statusCode).toBe(404);
    expect(pay.calls.filter((c) => c.method === 'createPayment')).toHaveLength(0);

    const capture = await app.inject({
      method: 'POST',
      url: `/v1/payments/${PAYMENT}/capture`,
      headers: { ...stranger, 'content-type': 'application/json', 'idempotency-key': 'stranger:capture' },
      payload: {},
    });
    expect(capture.statusCode).toBe(404);
    expect(pay.calls.filter((c) => c.method === 'capture')).toHaveLength(0);
  });





});

describe('webhooks step 3 — register + ownership + dashboard', () => {
  it('REFUSES webhook registration for a merchant the caller does not own', async () => {
    app = await build();

    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhook-endpoints',
      headers: {
        ...signed(principal({ sub: STRANGER, userId: STRANGER })),
        'content-type': 'application/json',
      },
      payload: { merchantId: MERCHANT, url: 'https://evil.example/x' },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('pay.merchant_not_found');
  });



});


describe('payment-links — REST translation of createLink / listLinks / deactivateLink', () => {
  it('returns 400 when the JSON body is empty, not a serializer 500', async () => {
    app = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/payment-links',
      headers: { 'content-type': 'application/json' },
      payload: '',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('pay.validation');
    expect(res.body).not.toContain('FST_ERR_FAILED_ERROR_SERIALIZATION');
  });

  const linkBody = {
    merchantId: MERCHANT,
    label: 'Invoice 42',
    amount: '10.50',
    currency: 'USDT',
    maxUses: 1,
  };









});


describe('the sandbox fence (#12767): a sandbox key never reaches a live merchant record', () => {
  const sandboxKey = () => signed(principal({ key_env: 'sandbox', kid: 'k-sandbox-fence' }));
  const json = { 'content-type': 'application/json' };
  const ENDPOINT_URL = 'https://merchant.example/hooks/live';

  /** Every merchant route that is not a payment route, as the issue lists them, with a request its schema accepts. */
  const routes = (endpointId: string) =>
    [
      { method: 'GET', url: `/v1/balances?merchantId=${MERCHANT}&assetId=USDT` },
      { method: 'POST', url: '/v1/webhook-endpoints', headers: json, payload: { merchantId: MERCHANT, url: 'https://holder.example/x' } },
      { method: 'GET', url: `/v1/webhook-endpoints?merchantId=${MERCHANT}&limit=50` },
      { method: 'DELETE', url: `/v1/webhook-endpoints/${endpointId}?merchantId=${MERCHANT}` },
      { method: 'POST', url: `/v1/webhook-endpoints/${endpointId}/enable?merchantId=${MERCHANT}` },
      { method: 'GET', url: `/v1/webhook-deliveries?merchantId=${MERCHANT}&limit=50` },
      {
        method: 'POST',
        url: '/v1/payment-links',
        headers: { ...json, 'idempotency-key': 'fence:link' },
        payload: { merchantId: MERCHANT, label: 'TEST link' },
      },
      { method: 'GET', url: `/v1/payment-links?merchantId=${MERCHANT}&limit=50` },
      { method: 'GET', url: `/v1/payment-links/${LINK}?merchantId=${MERCHANT}` },
      { method: 'DELETE', url: `/v1/payment-links/${LINK}?merchantId=${MERCHANT}` },
    ] as const;

  it('refuses a sandbox key on every one of them, reading and changing nothing', async () => {
    const store = new MemoryMerchantWebhookStore();
    const webhooks = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE });
    const live = await webhooks.registerEndpoint(MERCHANT, ENDPOINT_URL);
    const pay = stubPay();
    app = await build(pay, new MemoryRestIdempotencyStore(), webhooks);

    const answers: Record<string, [number, string]> = {};
    for (const route of routes(live.id)) {
      const res = await app.inject({
        method: route.method,
        url: route.url,
        headers: { ...sandboxKey(), ...('headers' in route ? route.headers : {}) },
        ...('payload' in route ? { payload: route.payload } : {}),
      });
      answers[`${route.method} ${route.url.split('?')[0]}`] = [res.statusCode, res.json().error?.code];
    }

    for (const [route, answer] of Object.entries(answers)) {
      expect(answer, route).toEqual([403, 'pay.sandbox_key_refused']);
    }
    // Refused before anything was read: no ownership lookup, no balance, no link.
    expect(pay.calls).toEqual([]);
    // The merchant's live receiver is still on, and no second endpoint was added.
    const endpoints = await store.listEndpoints(MERCHANT, { limit: 50 });
    expect(endpoints.map((e) => [e.id, e.status])).toEqual([[live.id, 'active']]);
  });

  it('still serves a live key on the same routes', async () => {
    const pay = stubPay();
    app = await build(pay);
    const res = await app.inject({
      method: 'GET',
      url: `/v1/balances?merchantId=${MERCHANT}&assetId=USDT`,
      headers: signed(principal({ key_env: 'live', kid: 'k-live-fence' })),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ clearing: '2.5', available: '7.25' });
  });

  it('still serves a sandbox key on a payment route, scoped by mode', async () => {
    app = await build();
    const res = await app.inject({ method: 'GET', url: `/v1/payments/${PAYMENT}`, headers: sandboxKey() });
    expect(res.statusCode).toBe(200);
    expect(res.json().mode).toBe('sandbox');
  });
});
