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
const ok = (data: unknown) => Response.json({ result: { data } });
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
  // Catches: the view showing an empty cost table (read as "every route is free") when svc-edge cannot answer; the route
  // parses each part on its own, and nothing else reads its failure branch.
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
  // Catches: the console saying "Saved" for a tier svc-identity did not store (an answer read without checking it); the
  // reply type is the same either way, and the journey sees only a save that worked.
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
