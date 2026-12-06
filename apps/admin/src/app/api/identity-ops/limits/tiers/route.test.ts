import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

// J-developer-18 #1 #2: the founders' rate-limit view reads the tiers, their audit and the cost per route, and sets a tier
// as the signed-in founder, passing svc-identity's refusals on in plain words.

const gate = vi.hoisted(() => ({ session: vi.fn<() => Promise<unknown>>() }));
vi.mock('@/lib/admin-bff-gate', () => ({ adminBffSession: gate.session }));

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const ctx = {
  session: {
    userId: FOUNDER,
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    expiresAt: '2030-01-01T00:00:00.000Z',
    issuedAt: '2026-01-01T00:00:00.000Z',
    csrf: 'c'.repeat(43),
  },
  config: { origin: 'https://admin.example', edgeUrl: 'http://edge:4000', key: Buffer.alloc(32, 1) },
};
const AT = '2026-12-06T12:00:00.000Z';
const desk = (base = { burst: 60, refillPerMinute: 1200 }) => ({
  asOf: AT,
  tiers: [
    { id: 'base', ...base },
    { id: 'user', burst: 75, refillPerMinute: 1200 },
  ],
  grantCeilingPerMinute: 6000,
  audit: [
    {
      id: AUDIT,
      tierId: 'base',
      actorId: FOUNDER,
      burstBefore: 60,
      refillPerMinuteBefore: 1200,
      ...base,
      reason: 'TEST the launch load',
      at: AT,
    },
  ],
});
const costs = { asOf: AT, costs: [{ route: 'GET /api/v1/account/balance', cost: 1 }] };
const ok = (data: unknown) => Response.json({ result: { data } });
const trpcErr = (status: number, message: string) =>
  Response.json({ error: { message, code: -32603, data: { code: 'X', httpStatus: status } } }, { status });
const post = (body: unknown) =>
  POST(
    new Request('http://admin.example/api/identity-ops/limits/tiers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
const tier = (over: Record<string, unknown> = {}) => ({
  tierId: 'base',
  burst: 50,
  refillPerMinute: 900,
  reason: 'TEST the launch load',
  ...over,
});

beforeEach(() => {
  gate.session.mockResolvedValue(ctx);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  gate.session.mockReset();
});

describe('GET the tiers', () => {
  it('reads the tiers as the founder and the cost table from the edge, each its own part', async () => {
    const fn = vi.fn(async (url: string) => (url.endsWith('/rate-limits/costs') ? Response.json(costs) : ok(desk())));
    vi.stubGlobal('fetch', fn);
    const json = await (await GET(new Request('http://admin.example/api/identity-ops/limits/tiers'))).json();
    expect(json.tiers).toEqual({ kind: 'ok', data: desk() });
    expect(json.costs).toEqual({ kind: 'ok', data: costs });
    const identity = fn.mock.calls.find(([url]) => url.includes('/trpc/'))!;
    expect(identity[0]).toBe('http://edge:4000/api/identity/trpc/apiRateTierDesk.read');
    expect(fn.mock.calls.map(([url]) => url)).toContain('http://edge:4000/api/edge/rate-limits/costs');
  });

  it('a cost table the edge cannot give fails only that part, never an empty table', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => (url.endsWith('/rate-limits/costs') ? new Response('down', { status: 503 }) : ok(desk()))),
    );
    const json = await (await GET(new Request('http://admin.example/api/identity-ops/limits/tiers'))).json();
    expect(json.tiers.kind).toBe('ok');
    expect(json.costs).toMatchObject({ kind: 'failed', message: 'svc-edge answered 503 for its cost table.' });
  });
});

describe('POST a tier', () => {
  it('sets the tier as the founder, and answers with the saved tiers and their audit', async () => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => ok(desk({ burst: 50, refillPerMinute: 900 })));
    vi.stubGlobal('fetch', fn);
    const res = await post(tier());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, desk: { audit: [{ id: AUDIT, burst: 50, refillPerMinute: 900 }] } });
    const [url, init] = fn.mock.calls[0]!;
    expect(url).toBe('http://edge:4000/api/identity/trpc/apiRateTierDesk.set');
    expect(JSON.parse(String(init!.body))).toEqual(tier());
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer founder-access-token');
  });

  it('refuses a blank or broken tier before any call', async () => {
    const fn = vi.fn();
    vi.stubGlobal('fetch', fn);
    for (const bad of [tier({ burst: null }), tier({ burst: 0 }), tier({ tierId: 'gold' }), tier({ reason: 'no' }), tier({ extra: 1 })]) {
      const res = await post(bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect((await res.json()).refusal.changed).toBe('no');
    }
    expect(fn).not.toHaveBeenCalled();
  });

  it('passes svc-identity’s refusal on in plain words, with nothing changed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => trpcErr(400, 'Those tiers do not hold together. [identity.rate_tier_invalid]')),
    );
    const res = await post(tier());
    expect(res.status).toBe(409);
    expect((await res.json()).refusal).toMatchObject({
      title: 'Those tiers do not hold together',
      code: 'identity.rate_tier_invalid',
      changed: 'no',
    });
  });

  it('an answer that does not hold the saved tier is not called saved', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ok(desk())),
    );
    const res = await post(tier());
    expect(res.status).toBe(502);
    expect((await res.json()).ok).toBe(false);
  });
});
