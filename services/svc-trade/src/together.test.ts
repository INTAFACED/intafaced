import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { describe, expect, it } from 'vitest';
import { installRouteInventory, privateRead } from './route-inventory.js';
import { TOGETHER_MOST, TOGETHER_PATH, attachTogether } from './together.js';

const SECRET = 'together-test-edge-secret-0123456789abcdef';
const ANA = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';

const as = (userId: string, more: Partial<Principal> = {}) => {
  const principal: Principal = {
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: ['trade:read'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...more,
  };
  const raw = encodePrincipal(principal);
  return { 'x-intafaced-principal': raw, 'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'), 'x-intafaced-region': 'DE' };
};

const ETAG = expect.stringMatching(/^W\/"[0-9a-f]{16}"$/);

/** Somebody's own rows, a door only for services, a stream and a slow read, each deciding by itself who may see it. */
function service() {
  const app = Fastify();
  installRouteInventory(app, { edgeSecret: SECRET, serviceName: 'svc-trade' });
  const context = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });
  const requirePrincipal = (req: FastifyRequest, reply: FastifyReply) => {
    const { principal } = context({ headers: req.headers });
    if (!principal) void reply.code(401).send({ intafacedCode: 'auth.required' });
    return principal;
  };
  const wallets: Record<string, string> = { '0xa': ANA, '0xb': BEN };
  const state = {
    candles: Array.from({ length: 32 }, (_, i) => ({ openAt: i, closePrice: '1.000000000000000001' })),
    asOf: '2026-12-25T04:00:00.000Z',
    reportedAt: '2026-12-25T04:00:00.000Z' as string | null,
    free: '1000.00',
    nestedAsOf: '2026-12-25T03:00:00.000Z',
    trpcAsOf: '2026-12-25T04:00:00.000Z',
    trpcValue: '50',
    escapedRaw: '{"asOf":"A","as\\u004ff":"B"}',
  };
  app.get<{ Querystring: { owner: string } }>('/api/v1/venue/positions', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return reply;
    if (wallets[req.query.owner] !== principal.userId) return reply.code(403).send({ intafacedCode: 'trade.venue_account_not_own' });
    return { of: principal.userId };
  });
  app.get<{ Querystring: { owner: string } }>('/api/v1/venue/balances', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return reply;
    if (wallets[req.query.owner] !== principal.userId) return reply.code(403).send({ intafacedCode: 'trade.venue_account_not_own' });
    return {
      venueId: 'hyperliquid',
      value: [{ asset: 'USDC', free: state.free, locked: '0', total: state.free, asOf: state.nestedAsOf }],
      asOf: state.asOf,
      reportedAt: state.reportedAt,
    };
  });
  app.get('/api/v1/venue/slow', privateRead, () => new Promise(() => undefined));
  app.get('/trpc/protections.list', async () => ({ result: { data: [] } }));
  app.get('/trpc/dailyLoss.get', async () => ({ result: { data: { limit: state.trpcValue, asOf: state.trpcAsOf } } }));
  app.get('/api/v1/venue/candles', privateRead, async () => ({ value: state.candles, asOf: state.asOf, reportedAt: state.reportedAt }));
  app.get('/api/v1/venue/escaped', privateRead, async (_req, reply) =>
    reply.type('application/json; charset=utf-8').send(state.escapedRaw),
  );
  app.get('/internal/everybody', async () => ({ everybody: [ANA, BEN] }));
  attachTogether(app, { requirePrincipal, lateMs: 50 });
  const ask = async (
    parts: string[],
    headers: Record<string, string> = as(ANA),
    inms: readonly string[] = [],
    bars: readonly string[] = [],
  ) => {
    const query = [
      ...parts.map((part) => `ask=${encodeURIComponent(part)}`),
      ...inms.map((entry) => `inm=${encodeURIComponent(entry)}`),
      ...bars.map((entry) => `bars=${encodeURIComponent(entry)}`),
    ].join('&');
    const res = await app.inject({ url: `${TOGETHER_PATH}?${query}`, headers });
    return { status: res.statusCode, body: res.json(), rawBytes: Buffer.byteLength(res.payload) };
  };
  return { ask, state };
}

describe('many reads in one question', () => {
  // Catches: reusing a corrected price because the oldest and newest candles still match.
  it('only leaves out exact earlier candles, even when a middle price changes by one last digit', async () => {
    const { ask, state } = service();
    const part = ['/api/v1/venue/candles?symbol=BTC-PERP'];
    const chart = async (prefix: string) => (await ask(part, as(ANA), [], [`0:${prefix}`])).body.answers[0];
    const first = await chart('-');
    expect(first.body.value).toEqual(state.candles);
    state.candles[31]!.closePrice = '2.000000000000000001';
    state.asOf = '2026-12-25T04:01:00.000Z';
    state.reportedAt = '2026-12-25T04:02:00.000Z';
    const next = await chart(first.barPrefix);
    expect(next.candleEnd).toEqual({ asOf: state.asOf, reportedAt: state.reportedAt, value: state.candles.slice(-1) });
    expect(next.rowCount).toBe(32);
    expect(next.body).toBeUndefined();
    expect((await ask(part)).body.answers[0].body.value).toEqual(state.candles);
    state.candles[16]!.closePrice = '1.000000000000000002';
    const corrected = await chart(first.barPrefix);
    expect(corrected.body.value).toEqual(state.candles);
    expect(corrected.barPrefix).not.toBe(first.barPrefix);
  });

  // Catches: a gathered part that is answered without the checks of its own route, which would show somebody else's trades.
  it('answers each part as its own route does, for the person who asks', async () => {
    const { ask } = service();
    const { body } = await ask([
      '/api/v1/venue/positions?owner=0xa',
      '/api/v1/venue/positions?owner=0xb',
      '/api/trade/trpc/protections.list',
    ]);
    expect(body.answers).toEqual([
      { status: 200, body: { of: ANA }, etag: ETAG },
      { status: 403, body: { intafacedCode: 'trade.venue_account_not_own' } },
      { status: 200, body: { result: { data: [] } }, etag: ETAG },
    ]);
  });

  it('is for somebody who signed in, not for a stranger, a key or a made-up name', async () => {
    const { ask } = service();
    const own = ['/api/v1/venue/positions?owner=0xa'];
    expect((await ask(own, {})).status).toBe(401);
    expect((await ask(own, as(ANA, { kid: 'k1', key_env: 'live' }))).status).toBe(403);
    expect((await ask(own, { ...as(BEN), 'x-intafaced-principal': as(ANA)['x-intafaced-principal'] })).status).toBe(401);
  });

  // Catches: the doors between services, which the edge never passes on, reached through a part's address.
  it('reaches only what a page may read', async () => {
    const { ask } = service();
    for (const address of [
      '/internal/everybody',
      '/api/v1/venue/../../../internal/everybody',
      '/api/v1/venue/%2e%2e/%2e%2e/%2e%2e/internal/everybody',
      '/api/trade/internal/everybody',
      '/api/trade/trpc/../internal/everybody',
      'http://127.0.0.1/api/v1/venue/positions',
      '/api/v1/orders',
      '/api/v1/venue/public-book/stream?symbol=BTC',
      `${TOGETHER_PATH}?ask=/api/v1/venue/positions`,
    ])
      expect((await ask([address])).status, address).toBe(400);
    expect((await ask([])).status).toBe(400);
    expect((await ask(Array(TOGETHER_MOST + 1).fill('/api/v1/venue/positions?owner=0xa'))).status).toBe(400);
  });

  it("doesn't wait for one slow part", async () => {
    const { ask } = service();
    const { body } = await ask(['/api/v1/venue/slow', '/api/v1/venue/positions?owner=0xa']);
    expect(body.answers).toEqual([null, { status: 200, body: { of: ANA }, etag: ETAG }]);
  });

  // Catches: unchanged reads re-sending full JSON on every tick, a 1-digit balance/price change colliding with an ETag, or an unauthorized part ever returning 304.
  it('returns per-part 304 with fresh asOf when only the envelope clock moves, and 200 on any data or auth change', async () => {
    const { ask, state } = service();
    const parts = [
      '/api/v1/venue/balances?owner=0xa',
      '/api/trade/trpc/dailyLoss.get',
      '/api/trade/trpc/protections.list',
      '/api/v1/venue/balances?owner=0xb',
    ];
    const first = await ask(parts);
    const [bal1, loss1, prot1, forbidden1] = first.body.answers;
    expect(bal1.status).toBe(200);
    expect(loss1.status).toBe(200);
    expect(prot1.status).toBe(200);
    expect(forbidden1).toEqual({ status: 403, body: { intafacedCode: 'trade.venue_account_not_own' } });
    expect(forbidden1).not.toHaveProperty('etag');

    // Only envelope clocks move: every 200 part matches its ETag and returns compact 304 with fresh stamps; 403 stays 403.
    state.asOf = '2026-12-25T04:00:02.000Z';
    state.reportedAt = '2026-12-25T04:00:02.000Z';
    state.trpcAsOf = '2026-12-25T04:00:02.000Z';
    const inms = [`0:${bal1.etag}`, `1:${loss1.etag}`, `2:${prot1.etag}`, `3:${bal1.etag}`];
    const hit = await ask(parts, as(ANA), inms);
    expect(hit.body.answers).toEqual([
      { status: 304, etag: bal1.etag, asOf: '2026-12-25T04:00:02.000Z', reportedAt: '2026-12-25T04:00:02.000Z' },
      { status: 304, etag: loss1.etag, asOf: '2026-12-25T04:00:02.000Z' },
      { status: 304, etag: prot1.etag },
      { status: 403, body: { intafacedCode: 'trade.venue_account_not_own' } },
    ]);

    // A single-digit balance change invalidates the ETag immediately and sends the exact new 200 body.
    state.free = '1000.01';
    const balChanged = await ask(parts.slice(0, 2), as(ANA), [`0:${bal1.etag}`, `1:${loss1.etag}`]);
    expect(balChanged.body.answers[0].status).toBe(200);
    expect(balChanged.body.answers[0].etag).not.toBe(bal1.etag);
    expect(balChanged.body.answers[0].body.value[0].free).toBe('1000.01');
    expect(balChanged.body.answers[1]).toEqual({ status: 304, etag: loss1.etag, asOf: '2026-12-25T04:00:02.000Z' });

    // A nested `asOf` inside `value` is real data, never stripped: changing it invalidates the ETag.
    const bal2Tag = balChanged.body.answers[0].etag as string;
    state.nestedAsOf = '2026-12-25T03:05:00.000Z';
    const nestedChanged = await ask([parts[0]!], as(ANA), [`0:${bal2Tag}`]);
    expect(nestedChanged.body.answers[0].status).toBe(200);
    expect(nestedChanged.body.answers[0].etag).not.toBe(bal2Tag);

    // Switching reportedAt from string to null changes the ETag (never aliases null with a timestamp).
    const bal3Tag = nestedChanged.body.answers[0].etag as string;
    state.reportedAt = null;
    const nullReported = await ask([parts[0]!], as(ANA), [`0:${bal3Tag}`]);
    expect(nullReported.body.answers[0].status).toBe(200);
    expect(nullReported.body.answers[0].etag).not.toBe(bal3Tag);
    expect(nullReported.body.answers[0].body.reportedAt).toBeNull();

    // Malformed or out-of-range inm entries degrade gracefully to 200 (never 400 or 500).
    const badInm = await ask([parts[0]!], as(ANA), ['not-an-inm', '99:W/"0123456789abcdef"']);
    expect(badInm.status).toBe(200);
    expect(badInm.body.answers[0].status).toBe(200);

    // An escaped envelope key (e.g. "as\\u004ff") abandons stamp stripping so the raw payload is hashed verbatim.
    const esc1 = await ask(['/api/v1/venue/escaped']);
    state.escapedRaw = '{"asOf":"A2","as\\u004ff":"B"}';
    const esc2 = await ask(['/api/v1/venue/escaped'], as(ANA), [`0:${esc1.body.answers[0].etag}`]);
    expect(esc2.body.answers[0].status).toBe(200);
    expect(esc2.body.answers[0].etag).not.toBe(esc1.body.answers[0].etag);

    // Letters of several bytes, and signs of JSON inside a text, move neither time: a new time alone is 304, a new price is not.
    const odd = (price: string, at: string) => `{"names":["é漢😀 \\"}],{ \\\\"],"price":"${price}","asOf":"é漢😀${at}"}`;
    state.escapedRaw = odd('1', 'A');
    const odd1 = (await ask(['/api/v1/venue/escaped'])).body.answers[0];
    state.escapedRaw = odd('1', 'B');
    const odd2 = await ask(['/api/v1/venue/escaped'], as(ANA), [`0:${odd1.etag}`]);
    expect(odd2.body.answers[0]).toEqual({ status: 304, etag: odd1.etag, asOf: 'é漢😀B' });
    state.escapedRaw = odd('2', 'B');
    expect((await ask(['/api/v1/venue/escaped'], as(ANA), [`0:${odd1.etag}`])).body.answers[0].status).toBe(200);
  });
});
