import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { MerchantWebhookService, PostgresMerchantWebhookStore, WEBHOOK_CLAIM_LEASE_MS } from './merchant-webhooks.js';
import type { PaymentView } from './payment-service.js';
import type { PinnedPostRequest, WebhookTransport } from './webhook-pinned-post.js';
import type { WebhookResolver } from './webhook-url-guard.js';
import { ageWebhookDelivery } from './webhook-test-age.js';

/**
 * J-developer-10 on the durable store: subscriptions filter the fan-out, every attempt is journalled with the row's
 * new state, an overlapping roll signs twice, and an `unknown` outcome keeps its lease against a second worker.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('pay_webhook_attempts_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const resolver: WebhookResolver = async () => [{ address: '93.184.216.34', family: 4 }];

describe('merchant webhook attempts on Postgres (J-developer-10)', () => {
  let stop = async () => undefined as void;
  let db: TestDatabase | undefined;
  let sql!: Sql;
  let merchantId = '';
  let at = Date.parse('2026-11-14T10:00:00.000Z');
  const now = () => new Date(at);

  beforeAll(async () => {
    const admin = await openAdmin();
    stop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
    merchantId = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${randomUUID()}) RETURNING id`)[0]!.id;
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
    await stop();
  }, 60_000);

  const payment = (over: Partial<PaymentView> = {}): PaymentView =>
    ({
      id: randomUUID(),
      merchantId,
      profileId: null,
      amount: parseAmount('10'),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      railRef: 'ref',
      status: 'captured',
      capturedAmount: parseAmount('10'),
      refundedAmount: parseAmount('0'),
      createdAt: new Date('2026-11-14T09:00:00.000Z'),
      ...over,
    }) as PaymentView;

  const worker = (script: Array<number | 'hang'>, posts: PinnedPostRequest[]) => {
    const transport: WebhookTransport = async (req) => {
      posts.push(req);
      const next = script.shift() ?? 200;
      if (next === 'hang') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      return { status: next };
    };
    return new MerchantWebhookService(new PostgresMerchantWebhookStore(sql), {
      now,
      transport,
      resolver,
      retryScheduleSeconds: [5, 10, 20],
    });
  };

  async function endpoint(eventTypes: string[]): Promise<string> {
    const id = randomUUID();
    await sql`
      INSERT INTO pay.merchant_webhook_endpoints (id, merchant_id, url, secret_hash, signing_secret, event_types)
      VALUES (${id}, ${merchantId}, 'https://receiver.merchant.example/hook', 'hash', ${'a'.repeat(64)}, ${eventTypes}::text[])`;
    return id;
  }




  it('the TEST age door moves a waiting delivery and its attempts back together, and leaves a delivered one alone', async () => {
    await sql`UPDATE pay.merchant_webhook_endpoints SET status = 'disabled'`;
    const id = await endpoint(['payment.captured']);
    const posts: PinnedPostRequest[] = [];
    const svc = worker(['hang', 200], posts);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.processDue(25);
    type Row = { id: string; status: string; next_attempt_at: Date; created_at: Date };
    const read = () =>
      sql<
        Row[]
      >`SELECT id, status, next_attempt_at, created_at FROM pay.merchant_webhook_deliveries WHERE endpoint_id = ${id} ORDER BY status`;
    const attemptsOf = (deliveryId: string) =>
      sql<Array<{ started_at: Date; finished_at: Date }>>`
        SELECT started_at, finished_at FROM pay.merchant_webhook_attempts WHERE delivery_id = ${deliveryId}`;
    const [delivered, unknown] = await read();
    expect([delivered!.status, unknown!.status]).toEqual(['delivered', 'unknown']);
    const [attempt] = await attemptsOf(unknown!.id);
    const age = ageWebhookDelivery(sql);

    const aged = await age(unknown!.id, 30_000);
    expect(aged).toEqual({
      status: 'unknown',
      nextAttemptAt: new Date(unknown!.next_attempt_at.getTime() - 30_000).toISOString(),
      createdAt: new Date(unknown!.created_at.getTime() - 30_000).toISOString(),
    });
    const [movedAttempt] = await attemptsOf(unknown!.id);
    expect(movedAttempt!.started_at.getTime()).toBe(attempt!.started_at.getTime() - 30_000);
    expect(movedAttempt!.finished_at.getTime()).toBe(attempt!.finished_at.getTime() - 30_000);

    // Delivered, unknown, or not a delivery id: nothing to age. The delivered row and its attempt keep their times.
    const [deliveredAttempt] = await attemptsOf(delivered!.id);
    expect(await age(delivered!.id, 30_000)).toBeNull();
    expect(await age(randomUUID(), 30_000)).toBeNull();
    expect(await age('not-a-delivery', 30_000)).toBeNull();
    const [stillDelivered] = await read();
    expect(stillDelivered!.next_attempt_at.getTime()).toBe(delivered!.next_attempt_at.getTime());
    expect((await attemptsOf(delivered!.id))[0]!.started_at.getTime()).toBe(deliveredAttempt!.started_at.getTime());
  });



  it('stops delivering later items in a batch after a 410 disables the endpoint, and recovers after a lost finishAttempt ack', async () => {
    await sql`UPDATE pay.merchant_webhook_endpoints SET status = 'disabled'`;
    const goneId = await endpoint(['payment.captured']);
    const posts: PinnedPostRequest[] = [];
    const goneSvc = worker([410, 200], posts);
    await goneSvc.enqueue({ type: 'payment.captured', payment: payment() });
    await goneSvc.enqueue({ type: 'payment.captured', payment: payment() });
    const gonePass = await goneSvc.processDue(25);
    expect(gonePass).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 1 });
    expect(posts).toHaveLength(1);

    await sql`UPDATE pay.merchant_webhook_endpoints SET status = 'disabled'`;
    const activeId = await endpoint(['payment.captured']);
    const store = new PostgresMerchantWebhookStore(sql);
    let failFinishOnce = true;
    const baseFinish = store.finishAttempt.bind(store);
    store.finishAttempt = async (deliveryId, result) => {
      if (failFinishOnce) {
        failFinishOnce = false;
        throw new Error('pg ack lost');
      }
      return baseFinish(deliveryId, result);
    };
    const ackPosts: PinnedPostRequest[] = [];
    const ackSvc = new MerchantWebhookService(store, {
      now,
      transport: async (req) => {
        ackPosts.push(req);
        return { status: 200 };
      },
      resolver,
      retryScheduleSeconds: [5],
      maxAttempts: 1,
      disableAfterFailures: 1,
    });
    await ackSvc.enqueue({ type: 'payment.captured', payment: payment() });
    const [before] = await sql<Array<{ id: string; event_id: string }>>`
      SELECT id, event_id FROM pay.merchant_webhook_deliveries WHERE endpoint_id = ${activeId}`;

    await expect(ackSvc.processDue(25)).rejects.toThrow('pg ack lost');
    const [mid] = await sql<Array<{ status: string; attempts: number }>>`
      SELECT status, attempts FROM pay.merchant_webhook_deliveries WHERE id = ${before!.id}`;
    expect(mid).toEqual({ status: 'pending', attempts: 0 });
    const [epMid] = await sql<Array<{ status: string }>>`
      SELECT status FROM pay.merchant_webhook_endpoints WHERE id = ${activeId}`;
    expect(epMid?.status).toBe('active');

    at += WEBHOOK_CLAIM_LEASE_MS;
    expect(await ackSvc.processDue(25)).toEqual({ delivered: 1, failed: 0, unknown: 0, disabled: 0 });
    expect(ackPosts).toHaveLength(2);
    expect(ackPosts[1]!.body).toBe(ackPosts[0]!.body);
    expect(ackPosts[1]!.headers['x-intafaced-event-id']).toBe(before!.event_id);
    const [after] = await sql<Array<{ status: string; attempts: number }>>`
      SELECT status, attempts FROM pay.merchant_webhook_deliveries WHERE id = ${before!.id}`;
    expect(after).toEqual({ status: 'delivered', attempts: 1 });
    expect(goneId).not.toBe(activeId);
  });
});
