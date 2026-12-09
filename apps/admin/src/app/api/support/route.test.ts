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
  // svc-support's answer always carries it (its queue entry schema, now the record's answer); null is no due time.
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

describe('POST desk writes', () => {
  const calls = (fn: ReturnType<typeof vi.fn>) =>
    fn.mock.calls.map((c) => ({ url: c[0] as string, body: JSON.parse((c[1] as RequestInit).body as string) }));
  const comment = {
    id: '44444444-4444-4444-8444-444444444444',
    ticketId: T1,
    authorId: FOUNDER,
    authorRole: 'operator',
    visibility: 'public',
    body: 'Hello',
    createdAt: '2026-10-17T03:00:00.000Z',
  };
  const kbArticle = (over: Record<string, unknown> = {}) => ({
    id: 'kb-a',
    titleKey: 'support.kb.a.title',
    bodyKey: 'support.kb.a.body',
    version: 2,
    revision: 2,
    published: true,
    ...over,
  });

  it.each([
    ['reply', { action: 'reply', ticketId: T1, body: 'Hello' }],
    ['status', { action: 'status', ticketId: T1, status: 'closed' }],
    ['escalate', { action: 'escalate', ticketId: T1, reason: 'other', summary: 's' }],
    ['kb_publish', { action: 'kb_publish', id: 'a', titleKey: 't', bodyKey: 'b', baseRevision: 0 }],
    ['kb_unpublish', { action: 'kb_unpublish', id: 'a', baseRevision: 1 }],
    ['kb_audience', { action: 'kb_audience', id: 'a', baseRevision: 1, audience: 'staff' }],
  ])('%s: a founder without the permission is told so and nothing is shown as done', async (_name, body) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => trpcErr(403, 'scope.denied')),
    );
    const res = await post(body);
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json).toMatchObject({
      ok: false,
      refusal: { title: 'Your console session does not have support operations permission', changed: 'no' },
    });
    expect(json).not.toHaveProperty('summary');
  });
});

describe('bulk change', () => {
  const T2 = '44444444-4444-4444-8444-444444444444';
  const sent = (fn: ReturnType<typeof vi.fn>) =>
    fn.mock.calls.map((c) => ({ url: c[0] as string, body: JSON.parse(((c[1] as RequestInit).body as string) ?? 'null') }));
  const rows = [
    { ticketId: T1, outcome: 'changed', code: null },
    { ticketId: T2, outcome: 'refused', code: 'support.transition_illegal' },
  ];

  it.each([
    ['no requests', { ticketIds: [], change: { kind: 'status', status: 'resolved' } }],
    ['a repeated request', { ticketIds: [T1, T1], change: { kind: 'status', status: 'resolved' } }],
    ['a request that is not an id', { ticketIds: ['x'], change: { kind: 'status', status: 'resolved' } }],
    ['an unknown status', { ticketIds: [T1], change: { kind: 'status', status: 'gone' } }],
    ['an unknown priority', { ticketIds: [T1], change: { kind: 'priority', priority: 'asap' } }],
    ['an assignee that is not an id', { ticketIds: [T1], change: { kind: 'assign', assigneeId: 'me' } }],
    ['two changes at once', { ticketIds: [T1], change: { kind: 'status', status: 'open', priority: 'low' } }],
  ])('refuses %s before the network', async (_name, body) => {
    const fn = vi.fn();
    vi.stubGlobal('fetch', fn);
    const res = await post({ action: 'bulk', batchKey: 'batch-0001', ...body });
    expect(res.status).toBe(400);
    expect(fn).not.toHaveBeenCalled();
  });
});
