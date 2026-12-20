import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { parseAmount } from '@intafaced/ledger-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signPayload, verifySignature } from './rails/webhook-signature.js';
import { MemoryMerchantWebhookStore, MerchantWebhookService, WEBHOOK_ATTEMPT_LOST, WEBHOOK_CLAIM_LEASE_MS } from './merchant-webhooks.js';
import { PayError, type PaymentView } from './payment-service.js';
import type { PinnedPostRequest, WebhookTransport } from './webhook-pinned-post.js';
import type { WebhookResolver } from './webhook-url-guard.js';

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

describe('MerchantWebhookService', () => {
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

  it('turns an endpoint off once an event ran out of tries and nothing was delivered for the set period', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { url, server: s } = await listen((_req, res) => {
      res.writeHead(500);
      res.end('nope');
    });
    server = s;

    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      allowLocalHttp: true,
      disableAfterSeconds: 3_600,
      maxAttempts: 2,
      now: () => new Date(at),
    });
    let at = Date.parse('2026-11-14T10:00:00.000Z');
    await svc.registerEndpoint(MERCHANT, url);
    await svc.enqueue({ type: 'payment.authorized', payment: payment({ status: 'authorized' }) });

    const r1 = await svc.processDue(25);
    expect(r1.failed).toBe(1);
    expect(r1.disabled).toBe(0);

    at += 3_600_000;
    const r2 = await svc.processDue(25);
    expect(r2.failed).toBe(1);
    expect(r2.disabled).toBe(1);

    const eps = await svc.listEndpoints(MERCHANT, 50);
    expect(eps[0]?.status).toBe('disabled');
    expect(eps[0]?.disabledReason).toBe('delivery_exhausted');
    expect(store.notices).toHaveLength(1);
    expect(store.notices[0]).toMatchObject({ merchantId: MERCHANT, kind: 'webhook_failing', subjectId: eps[0]!.id });

    const dashboard = await svc.listDeliveries(MERCHANT, { status: 'dead', limit: 50 });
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

  it('enableEndpoint restores active status after the endpoint was turned off', async () => {
    const store = new MemoryMerchantWebhookStore();
    const { url, server: s } = await listen((_req, res) => {
      res.writeHead(500);
      res.end('nope');
    });
    server = s;

    const svc = new MerchantWebhookService(store, {
      retryScheduleSeconds: TEST_RETRY_SCHEDULE,
      allowLocalHttp: true,
      disableAfterSeconds: 0,
      maxAttempts: 1,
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

  function stubTransport(status = 200) {
    const calls: PinnedPostRequest[] = [];
    const transport: WebhookTransport = async (req) => {
      calls.push(req);
      return { status };
    };
    return { calls, transport };
  }

  async function seed(svc: MerchantWebhookService, store: MemoryMerchantWebhookStore, url: string) {
    const id = '55555555-5555-4555-8555-555555555555';
    await store.insertEndpoint({ id, merchantId: MERCHANT, url, secretHash: 'h', secret: 'x'.repeat(64) });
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
      disableAfterSeconds: 0,
      maxAttempts: 2,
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
    expect(store.endpoints.get(id)?.disabledReason).toBe('delivery_exhausted');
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
      disableAfterSeconds: 0,
      maxAttempts: 1,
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
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE });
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
      secret: 'x'.repeat(64),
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
      disableAfterSeconds: 0,
      maxAttempts: 1,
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
    let answer: (addresses: Awaited<ReturnType<WebhookResolver>>) => void = () => {};
    const slow: WebhookResolver = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const svc = new MerchantWebhookService(store, { retryScheduleSeconds: TEST_RETRY_SCHEDULE, transport, resolver: slow });
    await seedOne(svc, store);

    const run = svc.processDue(25);
    await vi.advanceTimersByTimeAsync(4_000);
    answer([{ address: '93.184.216.34', family: 4 }]);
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

  function harness(script: Array<number | 'hang'>, opts: { schedule?: readonly number[] | null; disableAfterSeconds?: number } = {}) {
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
    const svc = new MerchantWebhookService(store, {
      now,
      transport,
      resolver,
      retryScheduleSeconds: schedule,
      disableAfterSeconds: opts.disableAfterSeconds,
    });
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
    await store.insertEndpoint({ id, merchantId: MERCHANT, url: URL_A, secretHash: 'h', secret: 'a'.repeat(64), eventTypes });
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

  const paymentNo = (n: number) => payment({ id: `44444444-4444-4444-8444-${String(n).padStart(12, '0')}` });
  const eventNo = (n: number) => `payment.captured:${paymentNo(n).id}`;

  // Catches: a one-minute outage turning a merchant's endpoint off for good; no type or constraint holds a rate.
  it('#16091 five failures in one minute leave the endpoint on, and every event is delivered once it recovers', async () => {
    const { store, svc, posts, advance } = harness([500, 500, 500, 500, 500], { schedule: [60], disableAfterSeconds: 3_600 });
    const id = await endpointFor(store);
    for (let n = 0; n < 5; n += 1) {
      await svc.enqueue({ type: 'payment.captured', payment: paymentNo(n) });
      expect(await svc.processDue(25)).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 0 });
      advance(12_000);
    }
    expect(store.endpoints.get(id)).toMatchObject({ status: 'active', consecutiveFailures: 5 });
    advance(60_000);
    expect((await svc.processDue(25)).delivered).toBe(5);
    expect(posts.slice(5).map((p) => p.headers['x-intafaced-event-id'])).toEqual([0, 1, 2, 3, 4].map(eventNo));
    expect(store.endpoints.get(id)).toMatchObject({ status: 'active', consecutiveFailures: 0, failingSince: null });
    expect(store.notices).toEqual([]);
  });

  // Catches: an event dropped because it happened while the endpoint was off: no row existed to send later.
  it('#16091 events that happen while an endpoint is off wait and are sent once it is turned on again', async () => {
    const { store, svc, posts } = harness([410]);
    const id = await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: paymentNo(0) });
    await svc.processDue(25);
    expect(store.notices.map((n) => n.body)).toEqual([expect.stringContaining('HTTP 410')]);
    expect(await svc.enqueue({ type: 'payment.captured', payment: paymentNo(1) })).toBe(1);
    expect(await svc.processDue(25)).toEqual({ delivered: 0, failed: 0, unknown: 0, disabled: 0 });
    expect(posts).toHaveLength(1);
    await svc.enableEndpoint(MERCHANT, id);
    expect((await svc.processDue(25)).delivered).toBe(1);
    expect(posts[1]!.headers['x-intafaced-event-id']).toBe(eventNo(1));
  });

  // Catches: an event out of tries turning the endpoint off too early, or at all while the owner's period is blank.
  it.each([
    ['the period is blank', undefined, 1_000_000_000],
    ['a delivery got through inside the period', 3_600, 3_599_000],
  ])('#16091 an event that ran out of tries leaves the endpoint on when %s', async (_why, disableAfterSeconds, wait) => {
    const { store, svc, advance } = harness([500, 200, 500, 500], { schedule: [1], disableAfterSeconds });
    const id = await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: paymentNo(0) });
    await svc.processDue(25);
    advance(3_600_000);
    expect((await svc.processDue(25)).delivered).toBe(1);
    await svc.enqueue({ type: 'payment.captured', payment: paymentNo(1) });
    await svc.processDue(25);
    advance(wait);
    expect(await svc.processDue(25)).toEqual({ delivered: 0, failed: 1, unknown: 0, disabled: 0 });
    expect([...store.deliveries.values()][1]?.status).toBe('dead');
    expect(store.endpoints.get(id)?.status).toBe('active');
  });

  // Catches: one hung receiver holding every merchant's events up for its whole backlog.
  it('#16091 a receiver that hangs is tried once a pass, and its other events keep their tries', async () => {
    const { store, svc, posts } = harness(['hang', 200]);
    await endpointFor(store);
    for (const n of [0, 1, 2]) await svc.enqueue({ type: 'payment.captured', payment: paymentNo(n) });
    expect(await svc.processDue(25)).toEqual({ delivered: 0, failed: 0, unknown: 1, disabled: 0 });
    expect(posts).toHaveLength(1);
    expect([...store.deliveries.values()].map((d) => d.attempts)).toEqual([1, 0, 0]);
    // The events it skipped are let go, so their next claim does not count a crashed sender (PH-merchant-11).
    expect([...store.deliveries.values()].map((d) => d.claimedAt)).toEqual([null, null, null]);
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
      disableAfterSeconds: 0,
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

  // PH-merchant-11: a sender that dies holding a claim leaves exactly what claimDue left, so these claim and walk away.
  async function abandonClaims(store: MemoryMerchantWebhookStore, now: () => Date, advance: (ms: number) => void, times: number) {
    for (let i = 0; i < times; i++) {
      await store.claimDue(25, now());
      advance(WEBHOOK_CLAIM_LEASE_MS);
    }
  }

  // Catches: a delivery whose sender dies on every claim (a payload that kills it, a database that drops mid-attempt)
  // claimed, and perhaps sent, every lease for ever (PH-merchant-11); a dead sender writes nothing, so no outcome test saw it.
  it('PH-merchant-11 a delivery whose sender dies on every claim is set aside as dead, unsent, and its endpoint is not blamed', async () => {
    // Schedule [5] allows two tries, so the third lost claim in a row sets it aside.
    const { store, svc, posts, now, advance } = harness([], { schedule: [5] });
    const id = await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const row = [...store.deliveries.values()][0]!;
    await abandonClaims(store, now, advance, 3);

    expect(await svc.processDue(25)).toEqual({ delivered: 0, failed: 0, unknown: 1, disabled: 0 });
    expect(posts).toHaveLength(0);
    expect([row.status, row.attempts, row.lastError, row.claimedAt]).toEqual(['dead', 1, WEBHOOK_ATTEMPT_LOST, null]);
    const attempts = await store.listAttempts(MERCHANT, row.id);
    expect(attempts.map((a) => [a.attemptNo, a.outcome, a.error])).toEqual([[1, 'unknown', WEBHOOK_ATTEMPT_LOST]]);
    expect(store.endpoints.get(id)).toMatchObject({ status: 'active', consecutiveFailures: 0 });
    advance(3_600_000);
    expect(await svc.processDue(25)).toEqual({ delivered: 0, failed: 0, unknown: 0, disabled: 0 });
  });

  // Catches: a sender whose answer came after its lease ended overwriting the delivered row, and its journal, of the
  // sender that took the delivery over (PH-merchant-11); every existing test has one sender, so none can see it.
  it('PH-merchant-11 a sender that outlived its lease records nothing over the attempt that came after it', async () => {
    const { store, now, advance } = harness([]);
    const id = await endpointFor(store);
    let answerLate!: (status: number) => void;
    const answers: Array<Promise<number>> = [new Promise<number>((resolve) => (answerLate = resolve)), Promise.resolve(200)];
    const posts: PinnedPostRequest[] = [];
    const transport: WebhookTransport = async (req) => {
      posts.push(req);
      return { status: await answers.shift()! };
    };
    const sender = () => new MerchantWebhookService(store, { now, transport, resolver, retryScheduleSeconds: [5, 10, 20] });
    const slow = sender();
    await slow.enqueue({ type: 'payment.captured', payment: payment() });
    const row = [...store.deliveries.values()][0]!;

    const slowPass = slow.processDue(25);
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    advance(WEBHOOK_CLAIM_LEASE_MS);
    expect(await sender().processDue(25)).toEqual({ delivered: 1, failed: 0, unknown: 0, disabled: 0 });
    answerLate(500);
    expect(await slowPass).toEqual({ delivered: 0, failed: 0, unknown: 0, disabled: 0 });
    expect([row.status, row.lastStatusCode]).toEqual(['delivered', 200]);
    expect((await store.listAttempts(MERCHANT, row.id)).map((a) => a.outcome)).toEqual(['delivered']);
    expect(store.endpoints.get(id)?.consecutiveFailures).toBe(0);
  });

  // Catches: a pass that throws part-way keeping the claims it never reached, so they count as crashed senders and
  // healthy deliveries are set aside after a few bad passes (PH-merchant-11); the existing lost-ack test has one delivery.
  it('PH-merchant-11 a pass that stops part-way lets go of the claims it never reached; only the one it stopped on is counted lost', async () => {
    const { store, svc, now, advance } = harness([]);
    await endpointFor(store);
    for (const n of [0, 1]) await svc.enqueue({ type: 'payment.captured', payment: paymentNo(n) });
    const [first, second] = [...store.deliveries.values()];
    const finish = store.finishAttempt.bind(store);
    let dropOnce = true;
    store.finishAttempt = async (deliveryId, result) => {
      if (dropOnce) {
        dropOnce = false;
        throw new Error('database gone');
      }
      return finish(deliveryId, result);
    };

    await expect(svc.processDue(25)).rejects.toThrow('database gone');
    advance(WEBHOOK_CLAIM_LEASE_MS);
    const claims = await store.claimDue(25, now());
    expect(claims.map((c) => [c.id, c.lostClaim])).toEqual([
      [first!.id, true],
      [second!.id, false],
    ]);
  });

  // Catches: a resend of a delivery set aside for lost claims never sending (set aside again on sight), or, when its
  // sender dies again, being claimed for ever instead of going back to dead after its one try (PH-merchant-11).
  it('PH-merchant-11 replayed from quarantine: each resend of a delivery set aside for lost claims is one try, tagged with the resend', async () => {
    const { store, svc, posts, now, advance } = harness([], { schedule: [5] });
    await endpointFor(store);
    await svc.enqueue({ type: 'payment.captured', payment: payment() });
    const row = [...store.deliveries.values()][0]!;
    await abandonClaims(store, now, advance, 3);
    await svc.processDue(25);
    expect(row.status).toBe('dead');

    // Its sender dies again: back to dead at the next claim, with no second send.
    const lostAgain = '66666666-6666-4666-8666-000000000001';
    store.requestResend(row.id, lostAgain, now());
    await abandonClaims(store, now, advance, 1);
    expect(await svc.processDue(25)).toEqual({ delivered: 0, failed: 0, unknown: 1, disabled: 0 });
    expect(posts).toHaveLength(0);
    expect(row.status).toBe('dead');

    // The next resend gets through: its own event id and stored body, and the count of lost claims starts again.
    const delivered = '66666666-6666-4666-8666-000000000002';
    store.requestResend(row.id, delivered, now());
    expect(await svc.processDue(25)).toEqual({ delivered: 1, failed: 0, unknown: 0, disabled: 0 });
    expect(posts).toHaveLength(1);
    expect(posts[0]!.headers['x-intafaced-event-id']).toBe(row.eventId);
    expect(JSON.parse(posts[0]!.body)).toEqual(row.payload);
    expect([row.status, row.lostClaims]).toEqual(['delivered', 0]);
    const attempts = await store.listAttempts(MERCHANT, row.id);
    expect(attempts.map((a) => [a.attemptNo, a.outcome, a.error, a.resendRequestId])).toEqual([
      [1, 'unknown', WEBHOOK_ATTEMPT_LOST, null],
      [2, 'unknown', WEBHOOK_ATTEMPT_LOST, lostAgain],
      [3, 'delivered', null, delivered],
    ]);
  });
});
