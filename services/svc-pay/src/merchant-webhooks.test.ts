import { type Server } from 'node:http';
import { parseAmount } from '@intafaced/ledger-client';
import { afterEach, describe, expect, it } from 'vitest';
import { signPayload } from './rails/webhook-signature.js';
import { MemoryMerchantWebhookStore, MerchantWebhookService, WEBHOOK_CLAIM_LEASE_MS } from './merchant-webhooks.js';
import { type PaymentView } from './payment-service.js';
import type { PinnedPostRequest, WebhookTransport } from './webhook-pinned-post.js';
import type { WebhookResolver } from './webhook-url-guard.js';

const MERCHANT = '33333333-3333-4333-8333-333333333333';

function payment(over: Partial<PaymentView> = {}): PaymentView {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    merchantId: MERCHANT,
    profileId: null,
    amount: parseAmount('1.10'),
    assetId: 'USD',
    method: 'card',
    railAdapter: 'card-sandbox',
    railRef: 'ref-1',
    status: 'captured',
    capturedAmount: parseAmount('1.10'),
    refundedAmount: parseAmount('0'),
    createdAt: new Date('2026-08-07T10:00:00.000Z'),
    ...over,
  } as PaymentView;
}

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => {
    if (!server) return resolve();
    server.close(() => resolve());
  });
  server = undefined;
});

describe('MerchantWebhookService — J-developer-10 subscriptions, retry policy, overlap, outcomes', () => {
  const PUBLIC = '93.184.216.34';
  const resolver: WebhookResolver = async () => [{ address: PUBLIC, family: 4 }];
  const URL_A = 'https://receiver.merchant.example/hook';

  function harness(script: Array<number | 'hang'>, opts: { schedule?: readonly number[] | null } = {}) {
    let at = new Date('2026-11-14T10:00:00.000Z').getTime();
    const now = () => new Date(at);
    const posts: PinnedPostRequest[] = [];
    const transport: WebhookTransport = async (req) => {
      posts.push(req);
      const next = script.shift() ?? 200;
      if (next === 'hang') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      return { status: next };
    };
    const store = new MemoryMerchantWebhookStore();
    const schedule = opts.schedule === undefined ? [5, 10, 20] : opts.schedule;
    const svc = new MerchantWebhookService(store, { now, transport, resolver, retryScheduleSeconds: schedule });
    const advance = (ms: number) => {
      at += ms;
    };
    return { store, svc, posts, now, advance };
  }

  async function endpointFor(
    store: MemoryMerchantWebhookStore,
    eventTypes?: Array<'payment.authorized' | 'payment.captured' | 'payment.refunded' | 'payment.failed'>,
  ) {
    const id = '55555555-5555-4555-8555-' + String(store.endpoints.size).padStart(12, '0');
    await store.insertEndpoint({ id, merchantId: MERCHANT, url: URL_A, secretHash: 'h', secretEncrypted: 'a'.repeat(64), eventTypes });
    return id;
  }

  it('#3 an event of a type the endpoint did not subscribe to writes no delivery for it', async () => {
    const { store, svc } = harness([]);
    const subscribed = await endpointFor(store, ['payment.authorized', 'payment.refunded']);
    const all = await endpointFor(store);
    expect(await svc.enqueue({ type: 'payment.captured', payment: payment() })).toBe(1);
    expect(await svc.enqueue({ type: 'payment.authorized', payment: payment({ status: 'authorized' }) })).toBe(2);
    const byEndpoint = (id: string) => [...store.deliveries.values()].filter((d) => d.endpointId === id).map((d) => d.eventType);
    expect(byEndpoint(subscribed)).toEqual(['payment.authorized']);
    expect(byEndpoint(all).sort()).toEqual(['payment.authorized', 'payment.captured']);
  });

  it('#7 a 500 then a 200: the same event id and body bytes twice, new timestamps and signatures, the row ends delivered', async () => {
    const { store, svc, posts, advance } = harness([500, 200]);
    await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    expect((await svc.processDue(25)).failed).toBe(1);
    const row = [...store.deliveries.values()][0]!;
    expect(row.status).toBe('failed');
    advance(4_000);
    expect((await svc.processDue(25)).delivered).toBe(0);
    expect(posts).toHaveLength(1);
    advance(1_000);
    expect((await svc.processDue(25)).delivered).toBe(1);
    expect(posts).toHaveLength(2);
    const [first, second] = posts as [PinnedPostRequest, PinnedPostRequest];
    expect(second.body).toBe(first.body);
    expect(second.headers['x-intafaced-event-id']).toBe(first.headers['x-intafaced-event-id']);
    expect(second.headers['x-intafaced-timestamp']).not.toBe(first.headers['x-intafaced-timestamp']);
    expect(second.headers['x-intafaced-signature']).not.toBe(first.headers['x-intafaced-signature']);
    for (const p of posts) {
      expect(p.headers['x-intafaced-signature']).toBe(signPayload('a'.repeat(64), p.headers['x-intafaced-timestamp']!, p.body));
    }
    expect(row.status).toBe('delivered');
    const attempts = await store.listAttempts(MERCHANT, row.id);
    expect(attempts.map((a) => [a.attemptNo, a.outcome, a.statusCode])).toEqual([
      [1, 'failed', 500],
      [2, 'delivered', 200],
    ]);
  });

  it('#8 a timeout leaves the row unknown, and no worker sends it again while the lease holds', async () => {
    const { store, svc, posts, advance } = harness(['hang', 200]);
    await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const pass = await svc.processDue(25);
    expect(pass).toEqual({ delivered: 0, failed: 0, unknown: 1, disabled: 0 });
    const row = [...store.deliveries.values()][0]!;
    expect(row.status).toBe('unknown');
    advance(WEBHOOK_CLAIM_LEASE_MS - 1_000);
    expect(await store.claimDue(25, new Date(Date.parse('2026-11-14T10:00:00.000Z') + WEBHOOK_CLAIM_LEASE_MS - 1_000))).toEqual([]);
    await svc.processDue(25);
    expect(posts).toHaveLength(1);
    advance(1_000);
    expect((await svc.processDue(25)).delivered).toBe(1);
    expect(posts).toHaveLength(2);
    expect((await store.listAttempts(MERCHANT, row.id)).map((a) => a.outcome)).toEqual(['unknown', 'delivered']);
  });

  it('#9 a 410 disables the endpoint at once', async () => {
    const { store, svc } = harness([410]);
    const id = await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const pass = await svc.processDue(25);
    expect(pass.disabled).toBe(1);
    expect(store.endpoints.get(id)?.status).toBe('disabled');
    expect(store.endpoints.get(id)?.disabledReason).toBe('receiver_gone');
    expect([...store.deliveries.values()][0]?.status).toBe('dead');
  });

  it('#5 while a rolled secret overlaps, the header carries two signatures and either secret verifies; after, only the new one', async () => {
    const { store, svc, posts, advance, now } = harness([200, 200]);
    const id = await endpointFor(store);
    const oldSecret = 'a'.repeat(64);
    const newSecret = 'b'.repeat(64);
    store.rollSecret(id, newSecret, new Date(now().getTime() + 30_000));
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.processDue(25);
    const during = posts[0]!;
    const sigs = during.headers['x-intafaced-signature']!.split(',');
    expect(sigs).toHaveLength(2);
    const ts = during.headers['x-intafaced-timestamp']!;
    const check = (secret: string, signature: string) => signature === signPayload(secret, ts, during.body);
    expect(check(newSecret, sigs[0]!)).toBe(true);
    expect(check(oldSecret, sigs[1]!)).toBe(true);
    advance(31_000);
    await svc.enqueue({ type: 'payment.refunded', payment: payment({ refundedAmount: parseAmount('1.10') }) });
    await svc.processDue(25);
    const after = posts[1]!;
    expect(after.headers['x-intafaced-signature']!.split(',')).toHaveLength(1);
  });

  it('#10 a blank retry policy sends nothing: the drain says why and deliveries wait', async () => {
    const { store, svc, posts } = harness([], { schedule: null });
    await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    expect(await svc.processDue(25)).toEqual({
      delivered: 0,
      failed: 0,
      unknown: 0,
      disabled: 0,
      paused: 'pay.webhook_retry_policy_unset',
    });
    expect(posts).toHaveLength(0);
    expect([...store.deliveries.values()][0]?.status).toBe('pending');
    expect(svc.retryPolicy).toBeNull();
  });

  it('#10 a resend is one new attempt tagged with its request id', async () => {
    const { store, svc, now } = harness([200, 200]);
    await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.processDue(25);
    const row = [...store.deliveries.values()][0]!;
    store.requestResend(row.id, '66666666-6666-4666-8666-666666666666', now());
    await svc.processDue(25);
    await svc.processDue(25);
    const attempts = await store.listAttempts(MERCHANT, row.id);
    expect(attempts.map((a) => a.resendRequestId)).toEqual([null, '66666666-6666-4666-8666-666666666666']);
    expect(row.status).toBe('delivered');
  });

  it('claimDue filters active endpoints before slicing to limit, matching Postgres', async () => {
    const { store, svc, now } = harness([]);
    const disabledId = await endpointFor(store);
    const activeId = await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.disableEndpoint(MERCHANT, disabledId, 'disabled_by_merchant');
    for (const d of store.deliveries.values()) {
      d.nextAttemptAt = new Date(d.endpointId === disabledId ? now().getTime() - 2_000 : now().getTime() - 1_000);
    }

    const claimed = await store.claimDue(1, now());
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.endpointId).toBe(activeId);
  });

  it('stops delivering later items in the same batch once an endpoint is disabled mid-batch', async () => {
    const { store, svc, posts } = harness([410, 200]);
    const id = await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: payment({ id: '44444444-4444-4444-8444-444444444441' }) });
    await svc.enqueue({ type: 'payment.captured', payment: payment({ id: '44444444-4444-4444-8444-444444444442' }) });

    const pass = await svc.processDue(25);
    expect(pass).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 1 });
    expect(posts).toHaveLength(1);
    expect(store.endpoints.get(id)?.status).toBe('disabled');
    expect(store.endpoints.get(id)?.disabledReason).toBe('receiver_gone');
  });

  it('lost acknowledgement on finishAttempt never marks the delivery dead and retries with original identity after lease expiry', async () => {
    const { store, posts, now, advance } = harness([200, 200]);
    const id = await endpointFor(store);
    let failFinishOnce = true;
    const baseFinish = store.finishAttempt.bind(store);
    store.finishAttempt = async (deliveryId, result) => {
      if (failFinishOnce) {
        failFinishOnce = false;
        throw new Error('storage ack lost');
      }
      return baseFinish(deliveryId, result);
    };
    const svc = new MerchantWebhookService(store, {
      now,
      transport: async (req) => {
        posts.push(req);
        return { status: 200 };
      },
      resolver,
      retryScheduleSeconds: [5],
      maxAttempts: 1,
      disableAfterFailures: 1,
    });
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const [delivery] = [...store.deliveries.values()];

    await expect(svc.processDue(25)).rejects.toThrow('storage ack lost');
    expect(delivery!.status).toBe('pending');
    expect(delivery!.attempts).toBe(0);
    expect(store.endpoints.get(id)?.status).toBe('active');

    advance(WEBHOOK_CLAIM_LEASE_MS);
    const recovered = await svc.processDue(25);
    expect(recovered).toEqual({ delivered: 1, failed: 0, unknown: 0, disabled: 0 });
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body).toBe(posts[0]!.body);
    expect(posts[1]!.headers['x-intafaced-event-id']).toBe(delivery!.eventId);
    expect(delivery!.status).toBe('delivered');
    expect(delivery!.endpointId).toBe(id);
  });

  it('resetEndpointFailures error after finishAttempt never overwrites a delivered row back to failed', async () => {
    const { store, now } = harness([200]);
    await endpointFor(store);
    store.resetEndpointFailures = async () => {
      throw new Error('reset failed');
    };
    const svc = new MerchantWebhookService(store, {
      now,
      transport: async () => ({ status: 200 }),
      resolver,
      retryScheduleSeconds: [5],
    });
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const [delivery] = [...store.deliveries.values()];

    await expect(svc.processDue(25)).rejects.toThrow('reset failed');
    expect(delivery!.status).toBe('delivered');
    expect(delivery!.lastStatusCode).toBe(200);
  });
});
