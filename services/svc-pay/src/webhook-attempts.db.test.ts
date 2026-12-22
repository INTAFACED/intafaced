import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import {
  MerchantWebhookService,
  PostgresMerchantWebhookStore,
  WEBHOOK_ATTEMPT_LOST,
  WEBHOOK_CLAIM_LEASE_MS,
  type ClaimedWebhookDelivery,
  type WebhookAttemptResult,
} from './merchant-webhooks.js';
import { MerchantOpsError } from './merchant-ops/errors.js';
import type { MerchantCaller } from './merchant-ops/roles.js';
import { WebhookOps } from './merchant-ops/webhooks.js';
import type { PaymentView } from './payment-service.js';
import { signPayload } from './rails/webhook-signature.js';
import type { PinnedPostRequest, WebhookTransport } from './webhook-pinned-post.js';
import type { WebhookResolver } from './webhook-url-guard.js';
import { ageWebhookDelivery } from './webhook-test-age.js';
import { sealWebhookSecret } from './webhook-secret-seal.js';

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

const KEY = Buffer.alloc(32, 7);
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
  }, 180_000);

  beforeEach(async () => {
    merchantId = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${randomUUID()}) RETURNING id`)[0]!.id;
    await sql`UPDATE pay.merchant_webhook_endpoints SET status = 'disabled'`;
  });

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

  const worker = (script: Array<number | 'hang'>, posts: PinnedPostRequest[], disableAfterSeconds?: number, key: Buffer | null = KEY) => {
    const transport: WebhookTransport = async (req) => {
      posts.push(req);
      const next = script.shift() ?? 200;
      if (next === 'hang') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      return { status: next };
    };
    return new MerchantWebhookService(new PostgresMerchantWebhookStore(sql, key), {
      now,
      transport,
      resolver,
      retryScheduleSeconds: [5, 10, 20],
      disableAfterSeconds,
    });
  };

  async function endpoint(eventTypes: string[]): Promise<string> {
    const id = randomUUID();
    await sql`
      INSERT INTO pay.merchant_webhook_endpoints (id, merchant_id, url, secret_hash, signing_secret, event_types)
      VALUES (${id}, ${merchantId}, 'https://receiver.merchant.example/hook', 'hash', ${sealWebhookSecret(KEY, id, 'a'.repeat(64))}, ${eventTypes}::text[])`;
    return id;
  }

  it('fans out only to subscribed endpoints, journals 500 then 200, and ends delivered with the same body', async () => {
    const subscribed = await endpoint(['payment.authorized', 'payment.captured']);
    const posts: PinnedPostRequest[] = [];
    const svc = worker([500, 200], posts);
    expect(await svc.enqueue({ type: 'payment.refunded', payment: payment({ refundedAmount: parseAmount('1') }) })).toBe(0);
    expect(await svc.enqueue({ type: 'payment.captured', payment: payment() })).toBe(1);
    expect((await svc.processDue(25)).failed).toBe(1);
    at += 5_000;
    expect((await svc.processDue(25)).delivered).toBe(1);
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body).toBe(posts[0]!.body);
    expect(posts[1]!.headers['x-intafaced-signature']).not.toBe(posts[0]!.headers['x-intafaced-signature']);
    const rows = await sql<Array<{ id: string; status: string; attempts: number; resend_request_id: string | null }>>`
      SELECT id, status, attempts, resend_request_id FROM pay.merchant_webhook_deliveries WHERE endpoint_id = ${subscribed}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'delivered', attempts: 2, resend_request_id: null });
    const journal = await sql<Array<{ attempt_no: number; outcome: string; status_code: number | null }>>`
      SELECT attempt_no, outcome, status_code FROM pay.merchant_webhook_attempts WHERE delivery_id = ${rows[0]!.id} ORDER BY attempt_no`;
    expect(journal).toEqual([
      { attempt_no: 1, outcome: 'failed', status_code: 500 },
      { attempt_no: 2, outcome: 'delivered', status_code: 200 },
    ]);
  });

  it('signs with both secrets while an overlap runs, then only the new one', async () => {
    const id = await endpoint(['payment.captured']);
    await sql`
      UPDATE pay.merchant_webhook_endpoints
         SET previous_signing_secret = signing_secret, previous_secret_until = ${new Date(at + 30_000)}, signing_secret = ${'b'.repeat(64)}
       WHERE id = ${id}`;
    const posts: PinnedPostRequest[] = [];
    const svc = worker([200, 200], posts);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.processDue(25);
    const first = posts[0]!;
    const ts = first.headers['x-intafaced-timestamp']!;
    expect(first.headers['x-intafaced-signature']).toBe(
      `${signPayload('b'.repeat(64), ts, first.body)},${signPayload('a'.repeat(64), ts, first.body)}`,
    );
    at += 31_000;
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.processDue(25);
    const second = posts[1]!;
    expect(second.headers['x-intafaced-signature']).toBe(
      signPayload('b'.repeat(64), second.headers['x-intafaced-timestamp']!, second.body),
    );
  });

  const storedSecrets = async (id: string) =>
    (
      await sql<Array<{ signing_secret: string; previous_signing_secret: string | null }>>`
        SELECT signing_secret, previous_signing_secret FROM pay.merchant_webhook_endpoints WHERE id = ${id}`
    )[0]!;

  // Catches: a webhook signing secret readable in the database or a backup; only a stored row shows it.
  it('a plain row from before encryption is sealed by the next pass, and its deliveries carry the same two signatures', async () => {
    await sql`UPDATE pay.merchant_webhook_endpoints SET status = 'disabled'`;
    const id = await endpoint(['payment.captured']);
    const current = 'c'.repeat(64);
    const previous = 'd'.repeat(64);
    await sql`
      UPDATE pay.merchant_webhook_endpoints
         SET signing_secret = ${current}, previous_signing_secret = ${previous}, previous_secret_until = ${new Date(at + 600_000)}
       WHERE id = ${id}`;
    const posts: PinnedPostRequest[] = [];
    const svc = worker([200, 200], posts);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    expect(await svc.processDue(25)).toMatchObject({ delivered: 1, sealed: 1 });

    const row = await storedSecrets(id);
    expect(row.signing_secret).toMatch(/^enc:v1:/);
    expect(row.previous_signing_secret).toMatch(/^enc:v1:/);
    expect(JSON.stringify(row)).not.toContain(current);
    expect(JSON.stringify(row)).not.toContain(previous);

    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    expect(await svc.processDue(25)).toEqual({ delivered: 1, failed: 0, unknown: 0, disabled: 0 });
    expect(posts).toHaveLength(2);
    for (const post of posts) {
      const ts = post.headers['x-intafaced-timestamp']!;
      expect(post.headers['x-intafaced-signature']).toBe(`${signPayload(current, ts, post.body)},${signPayload(previous, ts, post.body)}`);
    }
  });

  // Catches: an endpoint registered over REST storing its raw secret, or storing anything without a key.
  it('registering stores no raw secret, and refuses by name with no key', async () => {
    const made = await worker([], []).registerEndpoint(merchantId, 'https://receiver.merchant.example/registered');
    const row = await storedSecrets(made.id);
    expect(row.signing_secret).toMatch(/^enc:v1:/);
    expect(row.signing_secret).not.toContain(made.secret);
    await expect(
      worker([], [], undefined, null).registerEndpoint(merchantId, 'https://receiver.merchant.example/no-key'),
    ).rejects.toMatchObject({
      code: 'pay.webhook_secret_key_unset',
    });
  });

  // Catches: a missing or wrong key signing with ciphertext, or burning a delivery's attempts.
  it('with no key or the wrong key nothing is posted and the delivery keeps its attempts', async () => {
    await sql`UPDATE pay.merchant_webhook_endpoints SET status = 'disabled'`;
    const id = await endpoint(['payment.captured']);
    const posts: PinnedPostRequest[] = [];
    await worker([], posts).enqueue({ type: 'payment.captured', payment: payment() });
    expect((await worker([], posts, undefined, null).processDue(25)).paused).toBe('pay.webhook_secret_key_unset');
    expect(await worker([], posts, undefined, Buffer.alloc(32, 8)).processDue(25)).toEqual({
      delivered: 0,
      failed: 0,
      unknown: 0,
      disabled: 0,
      unreadable: 1,
    });
    expect(posts).toHaveLength(0);
    at += WEBHOOK_CLAIM_LEASE_MS;
    expect((await worker([200], posts).processDue(25)).delivered).toBe(1);
    const [row] = await sql<Array<{ attempts: number }>>`
      SELECT attempts FROM pay.merchant_webhook_deliveries WHERE endpoint_id = ${id}`;
    expect(row!.attempts).toBe(1);
  });

  it('a timeout is unknown, and a second worker does not claim it while the lease holds', async () => {
    const id = await endpoint(['payment.captured']);
    const posts: PinnedPostRequest[] = [];
    const first = worker(['hang'], posts);
    await first.enqueue({ type: 'payment.captured', payment: payment() });
    expect((await first.processDue(25)).unknown).toBe(1);
    const [row] = await sql<Array<{ id: string; status: string }>>`
      SELECT id, status FROM pay.merchant_webhook_deliveries WHERE endpoint_id = ${id}`;
    expect(row!.status).toBe('unknown');
    const second = worker([200], posts);
    at += WEBHOOK_CLAIM_LEASE_MS - 1_000;
    expect((await second.processDue(25)).delivered).toBe(0);
    expect(posts).toHaveLength(1);
    at += 1_000;
    expect((await second.processDue(25)).delivered).toBe(1);
    expect(posts).toHaveLength(2);
    const outcomes = await sql<Array<{ outcome: string }>>`
      SELECT outcome FROM pay.merchant_webhook_attempts WHERE delivery_id = ${row!.id} ORDER BY attempt_no`;
    expect(outcomes.map((o) => o.outcome)).toEqual(['unknown', 'delivered']);
  });

  it('the TEST age door moves a waiting delivery and its attempts back together, and leaves a delivered one alone', async () => {
    const id = await endpoint(['payment.captured']);
    const posts: PinnedPostRequest[] = [];
    const svc = worker(['hang', 200], posts);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.processDue(25);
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

    const [deliveredAttempt] = await attemptsOf(delivered!.id);
    expect(await age(delivered!.id, 30_000)).toBeNull();
    expect(await age(randomUUID(), 30_000)).toBeNull();
    expect(await age('not-a-delivery', 30_000)).toBeNull();
    const [stillDelivered] = await read();
    expect(stillDelivered!.next_attempt_at.getTime()).toBe(delivered!.next_attempt_at.getTime());
    expect((await attemptsOf(delivered!.id))[0]!.started_at.getTime()).toBe(deliveredAttempt!.started_at.getTime());
  });

  // Catches: the Postgres store losing what the in-memory one keeps: the failing-since stamp, the kept event and
  // the merchant's notice are each written by SQL no type checks.
  it('#16091 turns off after the period with one notice, keeps the events that follow, and sends them once on again', async () => {
    const id = await endpoint(['payment.captured']);
    const posts: PinnedPostRequest[] = [];
    const svc = worker([500, 200, 500, 500, 500, 500, 500], posts, 3_600);
    const row = async () =>
      (
        await sql<Array<{ status: string; disabled_reason: string | null; failing_since: Date | null }>>`
          SELECT status, disabled_reason, failing_since FROM pay.merchant_webhook_endpoints WHERE id = ${id}`
      )[0];
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.processDue(25);
    expect((await row())?.failing_since?.getTime()).toBe(at);
    at += 5_000;
    expect((await svc.processDue(25)).delivered).toBe(1);
    expect((await row())?.failing_since).toBeNull();

    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const failingSince = at;
    for (const wait of [5_000, 10_000, 20_000, 0]) {
      expect(await svc.processDue(25)).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 0 });
      at += wait;
    }
    expect(await row()).toEqual({ status: 'active', disabled_reason: null, failing_since: new Date(failingSince) });

    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await sql`UPDATE pay.merchant_webhook_deliveries SET attempts = 3 WHERE endpoint_id = ${id} AND status = 'pending'`;
    at += 3_600_000;
    expect((await svc.processDue(25)).disabled).toBe(1);
    expect(await row()).toMatchObject({ status: 'disabled', disabled_reason: 'delivery_exhausted' });
    const notices = await sql<Array<{ kind: string; subject_id: string; body: string }>>`
      SELECT kind, subject_id, body FROM pay.merchant_notifications WHERE merchant_id = ${merchantId}`;
    expect(notices).toEqual([{ kind: 'webhook_failing', subject_id: id, body: expect.stringContaining('receiver.merchant.example') }]);

    const missed = payment();
    expect(await svc.enqueue({ type: 'payment.captured', payment: missed })).toBe(1);
    const before = posts.length;
    await svc.processDue(25);
    expect(posts).toHaveLength(before);
    await svc.enableEndpoint(merchantId, id);
    expect((await row())?.failing_since).toBeNull();
    expect((await svc.processDue(25)).delivered).toBe(1);
    expect(posts.at(-1)!.headers['x-intafaced-event-id']).toBe(`payment.captured:${missed.id}`);
  });

  it('a 410 disables the endpoint as receiver_gone', async () => {
    const id = await endpoint(['payment.captured']);
    const svc = worker([410], []);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    expect((await svc.processDue(25)).disabled).toBe(1);
    const [ep] = await sql<Array<{ status: string; disabled_reason: string }>>`
      SELECT status, disabled_reason FROM pay.merchant_webhook_endpoints WHERE id = ${id}`;
    expect(ep).toEqual({ status: 'disabled', disabled_reason: 'receiver_gone' });
  });

  it('a resend request id names at most one attempt per delivery', async () => {
    const id = await endpoint(['payment.captured']);
    const svc = worker([200, 200], []);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    await svc.processDue(25);
    const [row] = await sql<Array<{ id: string }>>`SELECT id FROM pay.merchant_webhook_deliveries WHERE endpoint_id = ${id}`;
    const requestId = randomUUID();
    await sql`
      UPDATE pay.merchant_webhook_deliveries SET status = 'pending', next_attempt_at = ${now()}, resend_request_id = ${requestId}
       WHERE id = ${row!.id}`;
    await svc.processDue(25);
    const tagged = await sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM pay.merchant_webhook_attempts WHERE delivery_id = ${row!.id} AND resend_request_id = ${requestId}`;
    expect(tagged[0]!.n).toBe(1);
    await expect(
      sql`
        INSERT INTO pay.merchant_webhook_attempts (delivery_id, merchant_id, attempt_no, started_at, finished_at, outcome, resend_request_id)
        VALUES (${row!.id}, ${merchantId}, 9, now(), now(), 'delivered', ${requestId})`,
    ).rejects.toThrow(/merchant_webhook_attempts_resend_uq/);
  });

  it('stops delivering later items in a batch after a 410 disables the endpoint, and recovers after a lost finishAttempt ack', async () => {
    const goneId = await endpoint(['payment.captured']);
    const posts: PinnedPostRequest[] = [];
    const goneSvc = worker([410, 200], posts);
    await goneSvc.enqueue({ type: 'payment.captured', payment: payment() });
    await goneSvc.enqueue({ type: 'payment.captured', payment: payment() });
    const gonePass = await goneSvc.processDue(25);
    expect(gonePass).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 1 });
    expect(posts).toHaveLength(1);

    const activeId = await endpoint(['payment.captured']);
    const store = new PostgresMerchantWebhookStore(sql, KEY);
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
      disableAfterSeconds: 0,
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

  describe('PH-merchant-11: redelivered, crashed, or replayed from quarantine', () => {
    const databaseClock = async () => (await sql<Array<{ now: Date }>>`SELECT now() AS now`)[0]!.now.getTime();
    let saved = at;
    beforeEach(async () => {
      saved = at;
      at = await databaseClock();
    });
    afterEach(() => {
      at = saved;
    });

    const store = () => new PostgresMerchantWebhookStore(sql, KEY);
    const TWO_TRIES_THEN_LOST_CLAIM_THREE_SETS_ASIDE = [5];
    const sender = (script: number[], posts: PinnedPostRequest[]) =>
      new MerchantWebhookService(store(), {
        now,
        transport: async (req) => {
          posts.push(req);
          return { status: script.shift() ?? 200 };
        },
        resolver,
        retryScheduleSeconds: TWO_TRIES_THEN_LOST_CLAIM_THREE_SETS_ASIDE,
      });
    const ops = () =>
      new WebhookOps(sql, { retry: { maxPerWindow: 50, windowMs: 60_000 }, settings: { resendWindowSeconds: 86_400 }, secretKey: KEY });
    const caller = (): MerchantCaller => ({ merchantId, userId: 'developer-1', role: 'owner', viaApiKey: false, interactive: true });
    const sinceAnHour = () => new Date(at - 3_600_000).toISOString();

    const deliveriesOn = async (endpointId: string) =>
      (
        await sql<Array<{ id: string }>>`
          SELECT id FROM pay.merchant_webhook_deliveries WHERE endpoint_id = ${endpointId} ORDER BY created_at, id`
      ).map((r) => r.id);
    const row = async (id: string) =>
      (
        await sql<
          Array<{ status: string; attempts: number; claimed_at: Date | null; lost_claims: number; resend_request_id: string | null }>
        >`
          SELECT status, attempts, claimed_at, lost_claims, resend_request_id FROM pay.merchant_webhook_deliveries WHERE id = ${id}`
      )[0]!;
    const journal = async (id: string) =>
      (
        await sql<Array<{ attempt_no: number; outcome: string; error: string | null; resend_request_id: string | null }>>`
          SELECT attempt_no, outcome, error, resend_request_id FROM pay.merchant_webhook_attempts WHERE delivery_id = ${id} ORDER BY attempt_no`
      ).map((r) => [r.attempt_no, r.outcome, r.error, r.resend_request_id]);
    const claim = async (id: string): Promise<ClaimedWebhookDelivery> => {
      const claimed = (await store().claimDue(25, now())).find((c) => c.id === id);
      expect(claimed, 'claimed').toBeDefined();
      return claimed!;
    };
    const failedOutcome = (id: string, held: ClaimedWebhookDelivery, attemptNo: number): WebhookAttemptResult => ({
      status: 'failed',
      attempts: attemptNo,
      nextAttemptAt: new Date(at + 3_600_000),
      statusCode: 500,
      error: 'HTTP 500',
      deliveredAt: null,
      attempt: {
        deliveryId: id,
        merchantId,
        attemptNo,
        startedAt: held.claimedAt,
        finishedAt: now(),
        outcome: 'failed',
        statusCode: 500,
        error: 'HTTP 500',
        resendRequestId: null,
      },
      claimedAt: held.claimedAt,
      lostClaims: 0,
    });

    // Catches: the claim SQL not counting a lost claim, or not fencing the outcome, so a delivery whose sender dies on
    // every claim is claimed for ever and a stale sender overwrites the next one (PH-merchant-11); only Postgres runs it.
    it('the claim fences its outcome, lost claims set a delivery aside unsent, and a recovery replays it once', async () => {
      const endpointId = await endpoint(['payment.captured']);
      const posts: PinnedPostRequest[] = [];
      const svc = sender([], posts);
      await svc.enqueue({ type: 'payment.captured', payment: payment() });
      const [id] = await deliveriesOn(endpointId);

      const first = await claim(id!);
      expect([first.lostClaim, first.lostClaims]).toEqual([false, 0]);
      at += WEBHOOK_CLAIM_LEASE_MS;
      const second = await claim(id!);
      expect([second.lostClaim, second.lostClaims]).toEqual([true, 1]);
      expect(await store().finishAttempt(id!, failedOutcome(id!, first, 1))).toBe(false);
      expect(await row(id!)).toMatchObject({ status: 'pending', attempts: 0, lost_claims: 1 });
      expect(await journal(id!)).toEqual([]);
      await store().releaseClaim(id!, first.claimedAt);
      expect((await row(id!)).claimed_at).not.toBeNull();

      at += WEBHOOK_CLAIM_LEASE_MS;
      await claim(id!);
      at += WEBHOOK_CLAIM_LEASE_MS;
      expect(await svc.processDue(25)).toEqual({ delivered: 0, failed: 0, unknown: 1, disabled: 0 });
      expect(posts).toHaveLength(0);
      expect(await row(id!)).toMatchObject({ status: 'dead', attempts: 1, claimed_at: null, lost_claims: 3 });
      expect(await journal(id!)).toEqual([[1, 'unknown', WEBHOOK_ATTEMPT_LOST, null]]);
      const [ep] = await sql<Array<{ status: string; consecutive_failures: number }>>`
        SELECT status, consecutive_failures FROM pay.merchant_webhook_endpoints WHERE id = ${endpointId}`;
      expect(ep).toEqual({ status: 'active', consecutive_failures: 0 });

      const requestId = randomUUID();
      expect(await ops().recover(caller(), { requestId, endpointId, since: sinceAnHour() })).toEqual({ recovered: true, queued: 1 });
      at = (await databaseClock()) + 1_000;
      expect(await svc.processDue(25)).toEqual({ delivered: 1, failed: 0, unknown: 0, disabled: 0 });
      const [stored] = await sql<Array<{ event_id: string }>>`SELECT event_id FROM pay.merchant_webhook_deliveries WHERE id = ${id!}`;
      expect(posts.map((p) => p.headers['x-intafaced-event-id'])).toEqual([stored!.event_id]);
      expect(await row(id!)).toMatchObject({ status: 'delivered', attempts: 2, lost_claims: 0, claimed_at: null });
      expect((await journal(id!)).at(-1)).toEqual([2, 'delivered', null, requestId]);
    });

    // Catches: a resend or a recovery re-queueing a delivery while a sender holds it, so a second sender posts it beside
    // the first and the first's outcome swallows the resend (PH-merchant-11); the J-developer-10 resends run on idle rows.
    it('a resend refuses, and a recovery skips, a delivery whose attempt is under way; once it ends the resend gets its one attempt', async () => {
      const endpointId = await endpoint(['payment.captured']);
      const posts: PinnedPostRequest[] = [];
      const svc = sender([500, 500], posts);
      for (let n = 0; n < 2; n++) await svc.enqueue({ type: 'payment.captured', payment: payment() });
      expect((await svc.processDue(25)).failed).toBe(2);
      const [busy, idle] = await deliveriesOn(endpointId);

      at += 5_000;
      const held = (await store().claimDue(25, now())).filter((c) => c.endpointId === endpointId);
      expect(held.map((c) => c.id).sort()).toEqual([busy, idle].sort());
      await store().releaseClaim(idle!, held.find((c) => c.id === idle)!.claimedAt);
      const busyClaim = held.find((c) => c.id === busy)!;

      const refused = await ops()
        .retry(caller(), { requestId: randomUUID(), deliveryId: busy! })
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(refused).toBeInstanceOf(MerchantOpsError);
      expect((refused as MerchantOpsError).code).toBe('pay.webhook_resend_already_queued');
      expect(await ops().recover(caller(), { requestId: randomUUID(), endpointId, since: sinceAnHour() })).toEqual({
        recovered: true,
        queued: 1,
      });
      expect(await row(busy!)).toMatchObject({ status: 'failed', resend_request_id: null });
      expect((await row(idle!)).status).toBe('pending');

      expect(await store().finishAttempt(busy!, failedOutcome(busy!, busyClaim, 2))).toBe(true);
      const requestId = randomUUID();
      expect((await ops().retry(caller(), { requestId, deliveryId: busy! })).retried).toBe(true);
      at = (await databaseClock()) + 1_000;
      expect(await sender([200, 200], posts).processDue(25)).toEqual({ delivered: 2, failed: 0, unknown: 0, disabled: 0 });
      expect(posts).toHaveLength(4);
      expect(await row(busy!)).toMatchObject({ status: 'delivered', claimed_at: null, resend_request_id: null });
      expect((await journal(busy!)).at(-1)).toEqual([3, 'delivered', null, requestId]);
    });
  });
});
