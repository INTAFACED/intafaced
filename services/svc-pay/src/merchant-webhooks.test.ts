import { type Server } from 'node:http';
import { parseAmount } from '@intafaced/ledger-client';
import { afterEach, describe, expect, it } from 'vitest';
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

  /** A clock the test moves, and a receiver that answers each POST from a script (a status, or 'hang' for a timeout). */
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
    // Pre-network lease stays recoverable: never falsely dead, endpoint still active, original identity preserved.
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
