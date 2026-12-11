import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const gate = vi.hoisted(() => ({ session: vi.fn<() => Promise<unknown>>() }));
vi.mock('@/lib/admin-bff-gate', () => ({ adminBffSession: gate.session }));

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const T1 = '22222222-2222-4222-8222-222222222222';
const U = '33333333-3333-4333-8333-333333333333';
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
const ok = (data: unknown) => Response.json({ result: { data } });
const trpcErr = (status: number, message: string) =>
  Response.json({ error: { message, code: -32603, data: { code: 'X', httpStatus: status } } }, { status });
const entry = {
  ticketId: T1,
  userId: U,
  category: 'account',
  status: 'open',
  subject: 'Cannot sign in',
  score: 10,
  ageMs: 60_000,
  createdAt: '2026-10-17T02:00:00.000Z',
  timingKind: 'score_not_promise',
  sla: false,
  responseDue: null,
};
const get = (query = '') => GET(new Request(`http://admin.example/api/support${query}`));
const post = (body: unknown) =>
  POST(
    new Request('http://admin.example/api/support', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  gate.session.mockResolvedValue(ctx);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  gate.session.mockReset();
});

describe('GET queue', () => {
  it('reads listQueue as the founder with an explicit page size and returns it with an as-of time', async () => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => ok({ status: 'ok', entries: [entry] }));
    vi.stubGlobal('fetch', fn);
    const json = await (await get()).json();
    expect(json.queue).toMatchObject({ kind: 'ok', data: { limit: 100, entries: [{ ticketId: T1 }] } });
    expect(Number.isFinite(Date.parse(json.asOf))).toBe(true);
    const [url, init] = fn.mock.calls[0]!;
    expect(url).toBe(`http://edge:4000/api/support/trpc/listQueue?input=${encodeURIComponent('{"limit":100}')}`);
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer founder-access-token');
  });
});


describe('POST claim', () => {
  it('a founder without the permission is told so', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => trpcErr(403, 'Missing scope')),
    );
    const json = await (await post({ action: 'claim', ticketId: T1 })).json();
    expect(json.refusal.title).toBe('Your console session does not have support operations permission');
  });
});

describe('GET extras and articles', () => {
  const caseFile = {
    ticketId: T1,
    escalatedBy: FOUNDER,
    reason: 'other',
    citations: [{ kind: 'ticket_comment', ref: U, digest: 'a'.repeat(64), readAt: '2026-10-17T03:00:00.000Z' }],
    grounding: { status: 'unread', reason: 'plane_dark' },
    summary: 'Needs identity review',
    createdAt: '2026-10-17T03:00:00.000Z',
  };
  const rating = { ticketId: T1, userId: U, score: 4, note: 'ok', createdAt: '2026-10-17T04:00:00.000Z' };

  it('a forbidden session is shown as forbidden on both parts, never as "none"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => trpcErr(403, 'scope.denied')),
    );
    const json = await (await get(`?view=extras&id=${T1}`)).json();
    for (const part of [json.caseFile, json.rating]) {
      expect(part).toMatchObject({ kind: 'failed', forbidden: true });
      expect(part.message).toContain('Your console session does not have support operations permission');
      expect(part).not.toHaveProperty('data');
    }
  });
});







