import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { registerAccountCallLog, rememberCaller } from './account-call-log.js';
import { DEFAULT_EDGE_REQUEST_LOGGING, EDGE_LOG_SERIALIZERS, EdgeLogController, isQuietProbePath, loggedPath } from './request-logging.js';

function makeApp(options: { readonly requestLogging?: boolean; readonly dedupeGetMs?: number; readonly clock?: () => number } = {}) {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk, _enc, done) {
      for (const raw of String(chunk).split('\n').filter(Boolean)) {
        lines.push(JSON.parse(raw) as Record<string, unknown>);
      }
      done();
    },
  });
  const app = Fastify({
    logger: { level: 'info', stream, serializers: EDGE_LOG_SERIALIZERS },
    logController:
      options.requestLogging === undefined ? new EdgeLogController() : new EdgeLogController({ requestLogging: options.requestLogging }),
  });
  registerAccountCallLog(app, {
    ...(options.dedupeGetMs === undefined ? {} : { dedupeGetMs: options.dedupeGetMs }),
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  });
  app.get('/health', async () => ({ ok: true }));
  app.get('/ready', async () => ({ ready: true }));
  app.get('/metrics', async () => 'ok');
  app.get('/api/v1/venue/orders/open', async (req) => {
    rememberCaller(req, { userId: 'user-1', kid: null });
    return { ok: true };
  });
  app.get('/api/v1/venue/fail', async (req, reply) => {
    rememberCaller(req, { userId: 'user-1', kid: null });
    return reply.code(503).send({ code: 'ExchangeNotAvailable', message: 'down' });
  });
  app.post('/api/v1/venue/submit', async (req) => {
    rememberCaller(req, { userId: 'user-1', kid: null });
    return { ok: true };
  });
  app.get('/api/people-pay/v1/*', async (req, reply) => {
    rememberCaller(req, { userId: 'user-1', kid: null });
    req.log.warn({ path: req.url, rawUrl: req.url }, 'a line of our own');
    return reply.code(503).send({ code: 'personal_pay.names_unavailable' });
  });
  for (const room of ['firm-payouts', 'onchain'])
    app.get(`/api/${room}/v1/*`, async (req) => {
      rememberCaller(req, { userId: 'user-1', kid: null });
      return { ok: true };
    });
  app.get('/boom', async () => {
    throw new Error('boom');
  });
  return { app, lines };
}

describe('svc-edge request logging', () => {
  it('recognizes health, ready, and metrics probe paths with or without query strings', () => {
    expect(isQuietProbePath('/health')).toBe(true);
    expect(isQuietProbePath('/ready?verbose=1')).toBe(true);
    expect(isQuietProbePath('/metrics')).toBe(true);
    expect(isQuietProbePath('/api/v1/venue/orders/open')).toBe(false);
  });

  it('quiets probe routes when requestLogging is true and still logs normal routes', async () => {
    const { app, lines } = makeApp({ requestLogging: true });
    await app.inject({ method: 'GET', url: '/health' });
    await app.inject({ method: 'GET', url: '/ready' });
    await app.inject({ method: 'GET', url: '/metrics' });
    expect(lines).toEqual([]);

    await app.inject({ method: 'GET', url: '/api/v1/venue/orders/open' });
    expect(lines.map((l) => l.msg)).toEqual(['incoming request', 'edge.account_call', 'request completed']);
    await app.close();
  });

  it('quiets <500 request logs when requestLogging is false while keeping edge.account_call and 5xx errors', async () => {
    let now = 1_000;
    const { app, lines } = makeApp({ requestLogging: false, dedupeGetMs: 60_000, clock: () => now });

    // First GET emits edge.account_call with no incoming/completed request lines.
    await app.inject({ method: 'GET', url: '/api/v1/venue/orders/open' });
    expect(lines.map((l) => l.msg)).toEqual(['edge.account_call']);

    // Repeated identical 200 GET within 60s is deduplicated.
    now += 10_000;
    await app.inject({ method: 'GET', url: '/api/v1/venue/orders/open' });
    expect(lines.map((l) => l.msg)).toEqual(['edge.account_call']);

    // Same GET after 60s logs again so lastSeen stays fresh.
    now += 60_000;
    await app.inject({ method: 'GET', url: '/api/v1/venue/orders/open' });
    expect(lines.filter((l) => l.msg === 'edge.account_call')).toHaveLength(2);

    // Writes and >=400 GETs are never deduplicated; 5xx responses still log request completed.
    await app.inject({ method: 'POST', url: '/api/v1/venue/submit' });
    await app.inject({ method: 'POST', url: '/api/v1/venue/submit' });
    expect(lines.filter((l) => l.msg === 'edge.account_call' && l.method === 'POST')).toHaveLength(2);

    await app.inject({ method: 'GET', url: '/api/v1/venue/fail' });
    await app.inject({ method: 'GET', url: '/api/v1/venue/fail' });
    expect(lines.filter((l) => l.msg === 'edge.account_call' && l.status === 503)).toHaveLength(2);
    expect(lines.filter((l) => l.msg === 'request completed')).toHaveLength(2);

    // 404 stays quiet; uncaught 500 still logs error.
    const beforeMissing = lines.length;
    await app.inject({ method: 'GET', url: '/not-a-route' });
    expect(lines.length).toBe(beforeMissing);

    await app.inject({ method: 'GET', url: '/boom' });
    expect(lines.some((l) => l.msg === 'boom')).toBe(true);

    await app.close();
  });

  it('defaults to quiet <500 request logging while keeping edge.account_call and 5xx errors', async () => {
    expect(DEFAULT_EDGE_REQUEST_LOGGING).toBe(false);
    const { app, lines } = makeApp();

    await app.inject({ method: 'GET', url: '/api/v1/venue/orders/open' });
    expect(lines.map((l) => l.msg)).toEqual(['edge.account_call']);

    await app.inject({ method: 'GET', url: '/api/v1/venue/fail' });
    expect(lines.filter((l) => l.msg === 'request completed')).toHaveLength(1);

    await app.inject({ method: 'GET', url: '/boom' });
    expect(lines.some((l) => l.msg === 'boom')).toBe(true);

    await app.close();
  });

  // Catches: who somebody looked up, or the code of their payment link, readable by whoever can read our logs.
  it('never writes down whom somebody pays or which link they opened', async () => {
    const { app, lines } = makeApp({ requestLogging: true });
    for (const url of ['/api/people-pay/v1/people/secret_name', '/api/people-pay/v1/links/SecretCode_0123456789?note=secret_note'])
      await app.inject({ method: 'GET', url });
    await app.inject({ method: 'GET', url: '/api/v1/venue/orders/open?coin=BTC' });
    expect(lines.length).toBeGreaterThan(6);
    expect(JSON.stringify(lines)).not.toMatch(/secret/i);
    expect(lines.filter((l) => l['msg'] === 'edge.account_call').map((l) => l['path'])).toEqual([
      '/api/people-pay/v1/people/…',
      '/api/people-pay/v1/links/…',
      '/api/v1/venue/orders/open',
    ]);
    expect(JSON.stringify(lines)).toContain('/api/v1/venue/orders/open?coin=…');
    // Only words that this door knows are shown, whatever somebody puts there.
    expect(loggedPath('/api/people-pay/v1/links/abc/take-back')).toBe('/api/people-pay/v1/links/…/take-back');
    expect(loggedPath('/api/people-pay/v1/links/sign/abc/def')).toBe('/api/people-pay/v1/links/…/…/…');
    expect(loggedPath('/api/people-pay/nina')).toBe('/api/people-pay/…');
    expect(loggedPath('/api/%70eople-pay/v1/people/nina')).not.toContain('nina');
  });

  // Catches: the code of an invitation or somebody's wallet, beside their account, readable by whoever can read our logs.
  it('says which room was asked for what, without the codes, wallets and order numbers in the address', async () => {
    const wallet = `0x${'5e'.repeat(20)}`,
      order = `0x${'ab'.repeat(32)}${wallet.slice(2)}ffffffff`,
      id = '0b9f2f0e-3c1d-4f5a-8b6c-7d8e9f0a1b2c';
    const { app, lines } = makeApp();
    const asked = {
      '/api/firm-payouts/v1/room/join/SecretCode_0123456789?from=mail': '/api/firm-payouts/v1/room/join/…?from=…',
      '/api/firm-payouts/v1/approvals/SecretCode_0123456789': '/api/firm-payouts/v1/approvals/…',
      '/api/firm-payouts/v1/receipts/SecretCode_0123456789': '/api/firm-payouts/v1/receipts/…',
      [`/api/firm-payouts/v1/room/payouts/${id}/go-on`]: `/api/firm-payouts/v1/room/payouts/${id}/go-on`,
      [`/api/onchain/v1/wallets/${wallet}/proof`]: '/api/onchain/v1/wallets/…/proof',
      [`/api/onchain/v1/wallets/${wallet}/begun/${order}/away`]: '/api/onchain/v1/wallets/…/begun/…/away',
      [`/api/onchain/v1/orders/${order}/cancellation`]: '/api/onchain/v1/orders/…/cancellation',
      '/api/onchain/v1/orders/draft': '/api/onchain/v1/orders/draft',
    };
    for (const [url, shown] of Object.entries(asked)) {
      expect(loggedPath(url)).toBe(shown);
      await app.inject({ method: 'GET', url });
    }
    const said = lines.filter((l) => l['msg'] === 'edge.account_call').map((l) => l['path']);
    expect(said).toEqual(Object.values(asked).map((shown) => shown.split('?')[0]));
    expect(JSON.stringify(lines)).not.toMatch(/secret|5e5e5e/i);
    // An address that can't be read says no more than the room.
    expect(loggedPath('/api/firm-payouts/v1/room/join/SecretCode_0123456789%zz')).toBe('/api/firm-payouts/');
    expect(loggedPath(`/api/%6fnchain/v1/wallets/${wallet}`)).toBe('/api/onchain/');
    await app.close();
  });

  // Catches: an email address, a code or a whole tRPC input in the address of a call, readable by whoever can read our logs.
  it('says which fields an address carried and never what stood in them', () => {
    expect(loggedPath('/api/x/trpc/a.b,c.d?batch=1&input=%7B%22email%22%3A%22secret%40x.io%22%7D')).toBe(
      '/api/x/trpc/a.b,c.d?batch=…&input=…',
    );
    expect(loggedPath('/api/x?secret%40x.io')).toBe('/api/x?…');
    expect(loggedPath('/api/x?token=a?b=secret&c')).toBe('/api/x?token=…&c=…');
    expect(loggedPath('/%zz?code=secret')).not.toContain('secret');
    expect(loggedPath('/api/v1/venue/orders/open')).toBe('/api/v1/venue/orders/open');
  });
});
