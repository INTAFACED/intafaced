import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { parseAmount } from '@intafaced/ledger-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signPayload, verifySignature } from './rails/webhook-signature.js';
import {
  MemoryMerchantWebhookStore,
  MerchantWebhookService,
  WEBHOOK_CLAIM_LEASE_MS,
  buildSignedHeaders,
  eventIdFor,
  paymentStateBody,
} from './merchant-webhooks.js';
import { PayError, type PaymentView } from './payment-service.js';
import type { PinnedPostRequest, WebhookTransport } from './webhook-pinned-post.js';
import type { WebhookResolver } from './webhook-url-guard.js';

/** A TEST retry policy (the owner's value is PAY_WEBHOOK_RETRY_SCHEDULE_SECONDS): seven retries, eight attempts. */
const TEST_RETRY_SCHEDULE = [60, 300, 1_800, 7_200, 43_200, 86_400, 86_400] as const;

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

type Captured = { headers: Record<string, string>; body: string; count: number };

async function listen(
  handler: (req: IncomingMessage, res: ServerResponse, cap: Captured) => void,
): Promise<{ url: string; server: Server; cap: Captured }> {
  const cap: Captured = { headers: {}, body: '', count: 0 };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      cap.body = Buffer.concat(chunks).toString('utf8');
      cap.count += 1;
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') cap.headers[k.toLowerCase()] = v;
      }
      handler(req, res, cap);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('no port');
  return { url: `http://127.0.0.1:${addr.port}/hook`, server, cap };
}

let server: Server | undefined;
afterEach(async () => {
  await new Promise<void>((resolve) => {
    if (!server) return resolve();
    server.close(() => resolve());
  });
  server = undefined;
});

describe('merchant webhook signing (ADR §2.4)', () => {
  it('signs raw body + timestamp the same way inbound rails verify', () => {
    const body = JSON.stringify({ id: 'evt', type: 'payment.captured' });
    const ts = '1723000000';
    const headers = buildSignedHeaders('secret-at-least-32-chars-xxxxxxxxxxxx', ts, body);
    expect(
      verifySignature({
        body,
        signature: headers['x-intafaced-signature'],
        timestamp: headers['x-intafaced-timestamp'],
        secret: 'secret-at-least-32-chars-xxxxxxxxxxxx',
        toleranceSeconds: 300,
        now: new Date(Number(ts) * 1000),
      }),
    ).toBe(true);
  });

  it('event ids are stable per logical payment state (merchant dedupe key)', () => {
    const p = payment();
    expect(eventIdFor('payment.captured', p)).toBe(`payment.captured:${p.id}`);
    expect(eventIdFor('payment.refunded', { ...p, refundedAmount: parseAmount('0.5') })).toBe(`payment.refunded:${p.id}:0.5`);
  });

  it('payment state body uses decimal strings, never numbers', () => {
    const body = paymentStateBody(payment());
    expect(body.amount).toBe('1.1');
    expect(typeof body.amount).toBe('string');
    expect(typeof body.capturedAmount).toBe('string');
    expect(body.mode).toBe('sandbox');
  });

  it('REFUSES a missing rail on the webhook body rather than omitting mode (looks live)', () => {
    try {
      paymentStateBody(payment({ railAdapter: '' }));
      expect.unreachable('should have refused');
    } catch (err) {
      expect(err).toMatchObject({ code: 'pay.rail_mode_undisclosed' });
    }
  });
});

describe('MerchantWebhookService', () => {
  it('REFUSES non-https remote URLs', async () => {
    const svc = new MerchantWebhookService(new MemoryMerchantWebhookStore(), { retryScheduleSeconds: TEST_RETRY_SCHEDULE });
    await expect(svc.registerEndpoint(MERCHANT, 'http://example.com/hook')).rejects.toMatchObject({
      code: 'pay.webhook_url_invalid',
    });
  });

  it('REFUSES listEndpoints when limit is omitted — never invents 50', async () => {
    const svc = new MerchantWebhookService(new MemoryMerchantWebhookStore(), { retryScheduleSeconds: TEST_RETRY_SCHEDULE });
    await expect(svc.listEndpoints(MERCHANT)).rejects.toMatchObject({
      code: 'pay.webhook_endpoint_list_limit_unset',
    });
    await expect(svc.listEndpoints(MERCHANT, 50)).resolves.toEqual([]);
  });

  it('enqueues once per endpoint and dedupes on event id', async () => {
    const store = new MemoryMerchantWebhookStore();
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE, allowLocalHttp: true });
    const { url, server: s } = await listen((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    server = s;

    await svc.registerEndpoint(MERCHANT, url);
    await svc.registerEndpoint(MERCHANT, url.replace('/hook', '/hook2'));

    const n1 = await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const n2 = await svc.enqueue({ type: 'payment.captured', payment: payment() });
    expect(n1).toBe(2);
    expect(n2).toBe(0);
  });

  it('delivers with verifiable signature and marks delivered', async () => {
    const store = new MemoryMerchantWebhookStore();
    let seenSecret = '';
    const {
      url,
      server: s,
      cap,
    } = await listen((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    server = s;

    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      allowLocalHttp: true,
      disableAfterFailures: 3,
      maxAttempts: 3,
    });
    const created = await svc.registerEndpoint(MERCHANT, url);
    seenSecret = created.secret;
    expect(seenSecret.length).toBe(64);

    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const result = await svc.processDue(25);
    expect(result.delivered).toBe(1);
    expect(cap.count).toBe(1);

    expect(
      verifySignature({
        body: cap.body,
        signature: cap.headers['x-intafaced-signature'],
        timestamp: cap.headers['x-intafaced-timestamp'],
        secret: seenSecret,
        toleranceSeconds: 300,
        now: new Date(Number(cap.headers['x-intafaced-timestamp']) * 1000),
      }),
    ).toBe(true);

    const payload = JSON.parse(cap.body) as { type: string; data: { payment: { amount: string } } };
    expect(payload.type).toBe('payment.captured');
    expect(payload.data.payment.amount).toBe('1.1');
  });

  it('retries on 5xx, then disables the endpoint after consecutive failures', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { url, server: s } = await listen((_req, res) => {
      res.writeHead(500);
      res.end('nope');
    });
    server = s;

    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      allowLocalHttp: true,
      disableAfterFailures: 2,
      maxAttempts: 8,
    });
    await svc.registerEndpoint(MERCHANT, url);
    await svc.enqueue({ type: 'payment.authorized', payment: payment({ status: 'authorized' }) });

    const r1 = await svc.processDue(25);
    expect(r1.failed).toBe(1);
    expect(r1.disabled).toBe(0);

    // Make due again immediately.
    for (const d of store.deliveries.values()) {
      d.nextAttemptAt = new Date(0);
    }
    const r2 = await svc.processDue(25);
    expect(r2.failed).toBe(1);
    expect(r2.disabled).toBe(1);

    const eps = await svc.listEndpoints(MERCHANT, 50);
    expect(eps[0]?.status).toBe('disabled');
    expect(eps[0]?.disabledReason).toBe('consecutive_failures');

    const dashboard = await svc.listDeliveries(MERCHANT, { status: 'failed', limit: 50 });
    expect(dashboard.length).toBe(1);
    expect(dashboard[0]?.lastStatusCode).toBe(500);
  });

  it('surfaces dead deliveries on the failure dashboard', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { url, server: s } = await listen((_req, res) => {
      res.writeHead(503);
      res.end('down');
    });
    server = s;

    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      allowLocalHttp: true,
      disableAfterFailures: 99,
      maxAttempts: 2,
    });
    await svc.registerEndpoint(MERCHANT, url);
    await svc.enqueue({ type: 'payment.failed', payment: payment({ status: 'failed' }) });

    await svc.processDue(25);
    for (const d of store.deliveries.values()) d.nextAttemptAt = new Date(0);
    await svc.processDue(25);

    const dead = await svc.listDeliveries(MERCHANT, { status: 'dead', limit: 50 });
    expect(dead).toHaveLength(1);
    expect(dead[0]?.attempts).toBe(2);
  });

  it('claimDue leases due rows so a second claim cannot double-POST', async () => {
    const store = new MemoryMerchantWebhookStore();
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE });
    await svc.registerEndpoint(MERCHANT, 'https://merchant.example/hooks');
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    // enqueue stamps nextAttemptAt via wall clock; pin it so claimDue's
    // frozen `now` is never behind that stamp (same pattern as processDue tests).
    for (const d of store.deliveries.values()) d.nextAttemptAt = new Date(0);

    // Enqueue stamps nextAttemptAt = wall clock. A fixed "now" that falls before
    // that stamp (e.g. tip-day noon UTC while CI runs after noon) makes claimDue
    // return [] — pin due, then claim at an explicit instant.
    const now = new Date('2026-08-12T12:00:00.000Z');
    for (const d of store.deliveries.values()) d.nextAttemptAt = new Date(0);
    const first = await store.claimDue(25, now);
    expect(first).toHaveLength(1);
    expect(first[0]!.nextAttemptAt.getTime()).toBe(now.getTime() + WEBHOOK_CLAIM_LEASE_MS);

    const second = await store.claimDue(25, now);
    expect(second).toHaveLength(0);
  });

  it('enableEndpoint restores active status after consecutive-failure disable', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { url, server: s } = await listen((_req, res) => {
      res.writeHead(500);
      res.end('nope');
    });
    server = s;

    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      allowLocalHttp: true,
      disableAfterFailures: 1,
      maxAttempts: 8,
    });
    const created = await svc.registerEndpoint(MERCHANT, url);
    await svc.enqueue({ type: 'payment.authorized', payment: payment({ status: 'authorized' }) });
    await svc.processDue(25);

    const disabled = await svc.listEndpoints(MERCHANT, 50);
    expect(disabled[0]?.status).toBe('disabled');

    const enabled = await svc.enableEndpoint(MERCHANT, created.id);
    expect(enabled.status).toBe('active');
    expect(enabled.consecutiveFailures).toBe(0);
    expect(enabled.disabledReason).toBeNull();
  });

  it('processDue with a blank signing secret refuses by name and does not POST', async () => {
    const store = new MemoryMerchantWebhookStore();
    let posts = 0;
    const { url, server: s } = await listen((_req, res) => {
      posts += 1;
      res.writeHead(200);
      res.end('ok');
    });
    server = s;

    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      allowLocalHttp: true,
      disableAfterFailures: 8,
      maxAttempts: 8,
    });
    const created = await svc.registerEndpoint(MERCHANT, url);
    const ep = store.endpoints.get(created.id);
    expect(ep).toBeTruthy();
    ep!.secret = '';

    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    for (const d of store.deliveries.values()) d.nextAttemptAt = new Date(0);

    const result = await svc.processDue(25);
    expect(posts).toBe(0);
    expect(result.delivered).toBe(0);
    expect(result.failed).toBe(1);
    const [delivery] = [...store.deliveries.values()];
    expect(delivery?.lastError).toBe('pay.webhook_not_configured');
  });

  it('processDue refuses unset batch — never invent 25; owner may pass 25', async () => {
    const store = new MemoryMerchantWebhookStore();
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE, allowLocalHttp: true });
    await expect(svc.processDue()).rejects.toMatchObject({
      code: 'pay.due_webhook_deliveries_batch_limit_unset',
    });
    await expect(svc.processDue(Number.NaN)).rejects.toBeInstanceOf(PayError);
    await expect(svc.processDue(0)).rejects.toMatchObject({ code: 'pay.validation_failed' });
    await expect(svc.processDue(501)).rejects.toMatchObject({ code: 'pay.validation_failed' });
    await expect(svc.processDue(25)).resolves.toEqual({ delivered: 0, failed: 0, unknown: 0, disabled: 0 });
  });
});

describe('MerchantWebhookService — SSRF guard', () => {
  const PUBLIC_ADDR = '93.184.216.34';
  const publicResolver: WebhookResolver = async () => [{ address: PUBLIC_ADDR, family: 4 }];

  /** Transport stub: records every connect and answers with `status`. No sockets. */
  function stubTransport(status = 200) {
    const calls: PinnedPostRequest[] = [];
    const transport: WebhookTransport = async (req) => {
      calls.push(req);
      return { status };
    };
    return { calls, transport };
  }

  async function seed(svc: MerchantWebhookService, store: MemoryMerchantWebhookStore, url: string) {
    // Written straight to the store: this is an endpoint that predates the guard.
    const id = '55555555-5555-4555-8555-555555555555';
    await store.insertEndpoint({ id, merchantId: MERCHANT, url, secretHash: 'h', secretEncrypted: 'x'.repeat(64) });
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    for (const d of store.deliveries.values()) d.nextAttemptAt = new Date(0);
    return id;
  }

  it('registerEndpoint REFUSES private targets in production posture (default)', async () => {
    const svc = new MerchantWebhookService(new MemoryMerchantWebhookStore(), { retryScheduleSeconds: TEST_RETRY_SCHEDULE });
    for (const url of ['https://169.254.169.254/x', 'https://10.0.0.1/x', 'https://svc-ledger/x', 'http://localhost:3000/x']) {
      await expect(svc.registerEndpoint(MERCHANT, url)).rejects.toMatchObject({ code: 'pay.webhook_url_invalid' });
    }
    await expect(svc.registerEndpoint(MERCHANT, 'https://merchant.example/x')).resolves.toBeTruthy();
  });

  it('registerEndpoint allows http localhost only with allowLocalHttp', async () => {
    const svc = new MerchantWebhookService(new MemoryMerchantWebhookStore(), {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      allowLocalHttp: true,
    });
    await expect(svc.registerEndpoint(MERCHANT, 'http://localhost:3000/x')).resolves.toBeTruthy();
  });

  it('delivery to an endpoint stored with a private URL fails as webhook_target_not_public, is counted, and never connects', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { calls, transport } = stubTransport();
    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      transport,
      resolver: publicResolver,
      disableAfterFailures: 2,
      maxAttempts: 8,
    });
    const id = await seed(svc, store, 'http://169.254.169.254/latest/meta-data/');

    const r1 = await svc.processDue(25);
    expect(r1).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 0 });
    const [delivery] = [...store.deliveries.values()];
    expect(delivery?.lastError).toBe('webhook_target_not_public');
    expect(delivery?.status).toBe('failed');
    expect(store.endpoints.get(id)?.consecutiveFailures).toBe(1);

    for (const d of store.deliveries.values()) d.nextAttemptAt = new Date(0);
    const r2 = await svc.processDue(25);
    expect(r2).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 1 });
    expect(store.endpoints.get(id)?.status).toBe('disabled');
    expect(store.endpoints.get(id)?.disabledReason).toBe('consecutive_failures');
    expect(calls).toHaveLength(0);
  });

  it('a hostname that resolves to a private address fails as webhook_target_not_public', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { calls, transport } = stubTransport();
    const resolver: WebhookResolver = async () => [
      { address: PUBLIC_ADDR, family: 4 },
      { address: '10.1.2.3', family: 4 },
    ];
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE, transport, resolver });
    await seed(svc, store, 'https://rebind.merchant.example/hook');

    const r = await svc.processDue(25);
    expect(r.failed).toBe(1);
    expect([...store.deliveries.values()][0]?.lastError).toBe('webhook_target_not_public');
    expect(calls).toHaveLength(0);
  });

  it('a resolver error fails closed as webhook_target_not_public', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { calls, transport } = stubTransport();
    const resolver: WebhookResolver = async () => {
      throw new Error('ENOTFOUND');
    };
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE, transport, resolver });
    await seed(svc, store, 'https://merchant.example/hook');

    await svc.processDue(25);
    expect([...store.deliveries.values()][0]?.lastError).toBe('webhook_target_not_public');
    expect(calls).toHaveLength(0);
  });

  it('PINS the connect: the vetted address is used and the name is never resolved a second time', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { calls, transport } = stubTransport(200);
    let lookups = 0;
    // First answer is public; any later answer would be loopback (DNS rebinding).
    const resolver: WebhookResolver = async () => {
      lookups += 1;
      return [{ address: lookups === 1 ? PUBLIC_ADDR : '127.0.0.1', family: 4 }];
    };
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE, transport, resolver });
    await seed(svc, store, 'https://merchant.example/hook');

    const r = await svc.processDue(25);
    expect(r.delivered).toBe(1);
    expect(lookups).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.addresses).toEqual([{ address: PUBLIC_ADDR, family: 4 }]);
    // Name kept for SNI / Host; the transport receives the vetted IP separately.
    expect(calls[0]!.url.hostname).toBe('merchant.example');
    expect(calls[0]!.timeoutMs).toBeLessThanOrEqual(10_000);
    expect(calls[0]!.timeoutMs).toBeGreaterThan(9_000);
  });

  it('a 302 to the metadata service is NOT followed and is recorded as a failure', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { calls, transport } = stubTransport(302);
    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      transport,
      resolver: publicResolver,
      disableAfterFailures: 1,
    });
    const id = await seed(svc, store, 'https://merchant.example/hook');

    const r = await svc.processDue(25);
    expect(r).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 1 });
    const [delivery] = [...store.deliveries.values()];
    expect(delivery?.lastStatusCode).toBe(302);
    expect(delivery?.lastError).toBe('webhook_redirect_not_followed (HTTP 302)');
    expect(calls).toHaveLength(1);
    expect(store.endpoints.get(id)?.status).toBe('disabled');
  });

  it('end to end with the real transport: a receiver that redirects to 169.254.169.254 is hit once and fails', async () => {
    const store = new MemoryMerchantWebhookStore();
    const {
      url,
      server: s,
      cap,
    } = await listen((_req, res) => {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
    });
    server = s;
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE, allowLocalHttp: true });
    await svc.registerEndpoint(MERCHANT, url);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const r = await svc.processDue(25);
    expect(r.failed).toBe(1);
    expect(cap.count).toBe(1);
    expect([...store.deliveries.values()][0]?.lastError).toBe('webhook_redirect_not_followed (HTTP 302)');
  });

  it('production posture refuses even a loopback receiver at delivery time', async () => {
    const store = new MemoryMerchantWebhookStore();
    const {
      url,
      server: s,
      cap,
    } = await listen((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    server = s;
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE }); // allowLocalHttp defaults to false
    await seed(svc, store, url);

    const r = await svc.processDue(25);
    expect(r.failed).toBe(1);
    expect(cap.count).toBe(0);
    expect([...store.deliveries.values()][0]?.lastError).toBe('webhook_target_not_public');
  });
});

describe('MerchantWebhookService — one delivery deadline (DNS + connect + headers)', () => {
  const MERCHANT_ID = MERCHANT;

  async function seedOne(svc: MerchantWebhookService, store: MemoryMerchantWebhookStore) {
    await store.insertEndpoint({
      id: '66666666-6666-4666-8666-666666666666',
      merchantId: MERCHANT_ID,
      url: 'https://merchant.example/hook',
      secretHash: 'h',
      secretEncrypted: 'x'.repeat(64),
    });
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    for (const d of store.deliveries.values()) d.nextAttemptAt = new Date(0);
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('a resolver that never answers fails the attempt within the budget and records it', async () => {
    vi.useFakeTimers();
    const store = new MemoryMerchantWebhookStore();
    const calls: PinnedPostRequest[] = [];
    const transport: WebhookTransport = async (req) => {
      calls.push(req);
      return { status: 200 };
    };
    const hung: WebhookResolver = () => new Promise(() => {});
    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      transport,
      resolver: hung,
      disableAfterFailures: 1,
    });
    await seedOne(svc, store);

    const run = svc.processDue(25);
    await vi.advanceTimersByTimeAsync(10_000);
    const r = await run;
    expect(r).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 1 });
    expect([...store.deliveries.values()][0]?.lastError).toBe('webhook_dns_timeout');
    expect(calls).toHaveLength(0);
  });

  it('a slow resolver spends the shared budget: the transport only gets what is left', async () => {
    vi.useFakeTimers();
    const store = new MemoryMerchantWebhookStore();
    const calls: PinnedPostRequest[] = [];
    const transport: WebhookTransport = async (req) => {
      calls.push(req);
      return { status: 200 };
    };
    const slow: WebhookResolver = () =>
      new Promise((resolve) => setTimeout(() => resolve([{ address: '93.184.216.34', family: 4 }]), 4_000));
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE, transport, resolver: slow });
    await seedOne(svc, store);

    const run = svc.processDue(25);
    await vi.advanceTimersByTimeAsync(4_000);
    const r = await run;
    expect(r.delivered).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.timeoutMs).toBeLessThanOrEqual(6_000);
    expect(calls[0]!.timeoutMs).toBeGreaterThan(0);
  });

  it('hands every vetted address to the transport, families alternating', async () => {
    const store = new MemoryMerchantWebhookStore();
    const calls: PinnedPostRequest[] = [];
    const transport: WebhookTransport = async (req) => {
      calls.push(req);
      return { status: 200 };
    };
    const resolver: WebhookResolver = async () => [
      { address: '2606:4700:4700::1111', family: 6 },
      { address: '93.184.216.34', family: 4 },
    ];
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE, transport, resolver });
    await seedOne(svc, store);
    await svc.processDue(25);
    expect(calls[0]!.addresses.map((a) => a.address)).toEqual(['2606:4700:4700::1111', '93.184.216.34']);
  });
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
    // The policy's first wait is 5 seconds: nothing is sent before it.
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
    // The policy would retry after 5 seconds; the lease (60 s) holds it longer.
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
