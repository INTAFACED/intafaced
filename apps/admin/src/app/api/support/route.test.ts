import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';
import { configureFounderEnv, founderRequest, stubFounderFetch } from '@/testing/founder-request.test-util';

const T1 = '22222222-2222-4222-8222-222222222222';
const U = '33333333-3333-4333-8333-333333333333';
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
const get = (query = '') => GET(founderRequest(`/api/support${query}`));
const post = (body: unknown) =>
  POST(
    founderRequest('/api/support', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  configureFounderEnv('http://edge:4000');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('GET queue', () => {
  it('reads listQueue as the founder with an explicit page size and returns it with an as-of time', async () => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => ok({ status: 'ok', entries: [entry] }));
    stubFounderFetch(fn);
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
    stubFounderFetch(vi.fn(async () => trpcErr(403, 'Missing scope')));
    const json = await (await post({ action: 'claim', ticketId: T1 })).json();
    expect(json.refusal.title).toBe('Your console session does not have support operations permission');
  });
});

describe('GET extras and articles', () => {
  it('a forbidden session is shown as forbidden on both parts, never as "none"', async () => {
    stubFounderFetch(vi.fn(async () => trpcErr(403, 'scope.denied')));
    const json = await (await get(`?view=extras&id=${T1}`)).json();
    for (const part of [json.caseFile, json.rating]) {
      expect(part).toMatchObject({ kind: 'failed', forbidden: true });
      expect(part.message).toContain('Your console session does not have support operations permission');
      expect(part).not.toHaveProperty('data');
    }
  });
});

describe('POST desk writes', () => {
  it.each([
    ['reply', { action: 'reply', ticketId: T1, body: 'Hello' }],
    ['status', { action: 'status', ticketId: T1, status: 'closed' }],
    ['escalate', { action: 'escalate', ticketId: T1, reason: 'other', summary: 's' }],
    ['kb_publish', { action: 'kb_publish', id: 'a', titleKey: 't', bodyKey: 'b', baseRevision: 0 }],
    ['kb_unpublish', { action: 'kb_unpublish', id: 'a', baseRevision: 1 }],
    ['kb_audience', { action: 'kb_audience', id: 'a', baseRevision: 1, audience: 'staff' }],
  ])('%s: a founder without the permission is told so and nothing is shown as done', async (_name, body) => {
    stubFounderFetch(vi.fn(async () => trpcErr(403, 'scope.denied')));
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

describe('J-support-public-20 #1 and #7: link a record and ask an account freeze', () => {
  it('a link goes to svc-support linkRecord with the kind and the record id', async () => {
    const link = {
      ticketId: T1,
      kind: 'withdrawal',
      recordId: 'withdraw:0xabc:1',
      recoveryRequired: false,
      linkedBy: U,
      linkedAt: '2026-12-14T00:00:00.000Z',
    };
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => ok(link));
    stubFounderFetch(fn);
    const res = await post({ action: 'link_record', ticketId: T1, kind: 'withdrawal', recordId: ' withdraw:0xabc:1 ' });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ ok: true, action: 'link_record' });
    expect(json.summary).toContain('withdraw:0xabc:1');
    const [url, init] = fn.mock.calls.at(-1)!;
    expect(url).toBe('http://edge:4000/api/support/trpc/linkRecord');
    expect(JSON.parse(String(init!.body))).toEqual({ ticketId: T1, kind: 'withdrawal', recordId: 'withdraw:0xabc:1' });
  });

  it('a record that is not the customer’s is refused with its code and nothing shown as done', async () => {
    stubFounderFetch(vi.fn(async () => trpcErr(412, 'support.link_record_not_owned')));
    const res = await post({ action: 'link_record', ticketId: T1, kind: 'order', recordId: 'order:x' });
    const json = await res.json();
    expect(json).toMatchObject({ ok: false, refusal: { code: 'support.link_record_not_owned', changed: 'no' } });
    expect(json).not.toHaveProperty('summary');
  });

  it('a freeze goes to svc-support requestAccountFreeze and names identity’s audit row', async () => {
    const answer = {
      recordedBy: 'svc-identity',
      userId: U,
      tradingRestricted: true,
      changed: true,
      auditId: T1,
      recordedAt: '2026-12-14T00:00:00.000Z',
    };
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => ok(answer));
    stubFounderFetch(fn);
    const json = await (await post({ action: 'account_freeze', ticketId: T1, reason: 'TEST account taken over' })).json();
    expect(json).toMatchObject({ ok: true, action: 'account_freeze' });
    expect(json.summary).toContain(T1);
    const [url, init] = fn.mock.calls.at(-1)!;
    expect(url).toBe('http://edge:4000/api/support/trpc/requestAccountFreeze');
    expect(JSON.parse(String(init!.body))).toEqual({ ticketId: T1, reason: 'TEST account taken over' });
  });

  it.each([
    ['an unknown kind', { action: 'link_record', ticketId: T1, kind: 'card', recordId: 'x' }],
    ['a blank record id', { action: 'link_record', ticketId: T1, kind: 'order', recordId: ' ' }],
    ['a freeze without a reason', { action: 'account_freeze', ticketId: T1, reason: '' }],
    ['a freeze naming the customer', { action: 'account_freeze', ticketId: T1, reason: 'x', userId: U }],
  ])('refuses %s before the network', async (_name, body) => {
    const fn = vi.fn();
    stubFounderFetch(fn);
    expect((await post(body)).status).toBe(400);
    expect(fn).not.toHaveBeenCalled();
  });

  it('reads the freezes asked from the request', async () => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => ok({ recordedBy: 'svc-identity', records: [] }));
    stubFounderFetch(fn);
    const json = await (await get(`?view=freezes&id=${T1}`)).json();
    expect(json.freezes).toEqual({ kind: 'ok', data: [] });
    expect(String(fn.mock.calls[0]![0])).toContain('/api/support/trpc/accountFreezeRecords');
  });
});

describe('bulk change', () => {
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
    stubFounderFetch(fn);
    const res = await post({ action: 'bulk', batchKey: 'batch-0001', ...body });
    expect(res.status).toBe(400);
    expect(fn).not.toHaveBeenCalled();
  });
});
