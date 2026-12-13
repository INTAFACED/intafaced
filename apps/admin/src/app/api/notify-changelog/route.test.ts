import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { GET, POST } from './route';
import { founderCookie, sealFounderSession, type FounderSession } from '../../../lib/founder-session';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const ORIGINAL_ENV = { ...process.env };
const ORIGIN = 'https://admin.example';
const EDGE = 'http://edge:4000';
const KEY = Buffer.alloc(32, 4);
const USER_ID = '11111111-1111-4111-8111-111111111111';
const NOTICE_ID = '33333333-3333-4333-8333-333333333333';
const NOW = new Date(TEST_NOW_MS);
const URL_ = `${ORIGIN}/api/notify-changelog`;

function configure() {
  vi.stubEnv('ADMIN_ORIGIN', ORIGIN);
  vi.stubEnv('EDGE_URL', EDGE);
  vi.stubEnv('ADMIN_SESSION_SECRET', KEY.toString('base64url'));
  vi.stubEnv('APP_ENV', 'test');
}
function session() {
  const s: FounderSession = {
    userId: USER_ID,
    accessToken: 'founder-access-token',
    refreshToken: 'refresh-token',
    issuedAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString(),
    csrf: Buffer.alloc(32, 5).toString('base64url'),
  };
  return {
    cookie: founderCookie(sealFounderSession(s, { origin: ORIGIN, edgeUrl: EDGE, key: KEY }, NOW), 3600).split(';')[0]!,
    csrf: s.csrf,
  };
}
const authed = () => {
  const { cookie, csrf } = session();
  return { cookie, origin: ORIGIN, 'x-intafaced-csrf': csrf };
};
const post = (body: unknown, headers: Record<string, string> = authed()) =>
  new Request(URL_, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const get = () => new Request(URL_, { headers: { cookie: session().cookie } });
const entitlement = () =>
  Response.json({ result: { data: { json: { status: 'enabled', userId: USER_ID, version: '1', changedAt: NOW.toISOString() } } } });
const ok = (data: unknown) => Response.json({ result: { data } });
const refusal = (code: string, status: number) =>
  Response.json({ error: { message: code, data: { httpStatus: status, cause: { code } } } }, { status });

function upstream(handlers: Record<string, (init: RequestInit, url: string) => Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.includes('accountControls.operatorStatus')) return entitlement();
      const key = Object.keys(handlers).find((k) => url.includes(k));
      if (!key) throw new Error(`unexpected upstream call ${url}`);
      return handlers[key]!(init, url);
    }),
  );
  return calls;
}
const calls = <T extends { url: string }>(c: T[]) =>
  c.filter((x) => !x.url.includes('operatorStatus') && !x.url.includes('consoleMode.get'));

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ENTRY = {
  id: NOTICE_ID,
  kind: 'changelog',
  title: 'TEST the legacy list is retired',
  body: 'TEST read the new list instead',
  status: 'draft',
  publishedAt: null,
  startsAt: null,
  endsAt: null,
  version: 1,
  asset: null,
  network: null,
  phase: null,
  changelog: {
    area: 'trading',
    breaking: true,
    endpoints: [],
    scopes: [],
    addedOn: '2026-12-06',
    releaseOn: '2027-01-05',
    before: null,
    after: null,
    migrationNote: 'TEST call the new list',
    retired: [],
  },
  category: null,
  audience: 'everyone',
  impact: null,
  components: [],
  parentId: null,
  resolves: false,
  authorId: USER_ID,
  createdAt: '2026-12-06T10:00:00.000Z',
};
const DRAFT = {
  op: 'draft',
  basis: null,
  title: ENTRY.title,
  body: ENTRY.body,
  area: 'trading',
  breaking: true,
  releaseOn: '2027-01-05',
  migrationNote: 'TEST call the new list',
};

describe('developer changelog desk BFF (J-developer-18 #4)', () => {
  it('reads changelog entries with their area, flag and release date; a row of another kind fails the part', async () => {
    configure();
    const c = upstream({
      'notify.operatorNotices': () => ok([ENTRY]),
      'actionApproval.list': () => ok({ approvals: [] }),
    });
    const body = await (await GET(get())).json();
    expect(body.entries.kind).toBe('ok');
    expect(body.entries.data[0]).toMatchObject({ id: NOTICE_ID, area: 'trading', breaking: true, releaseOn: '2027-01-05' });
    expect(decodeURIComponent(calls(c).find((x) => x.url.includes('notify.operatorNotices'))!.url)).toContain('changelog');
    upstream({
      'notify.operatorNotices': () => ok([ENTRY, { ...ENTRY, id: '44444444-4444-4444-8444-444444444444', changelog: null }]),
      'actionApproval.list': () => ok({ approvals: [] }),
    });
    const mixed = (await (await GET(get())).json()).entries;
    expect(mixed.kind).toBe('ok');
    expect(mixed.data[1]).toMatchObject({ area: null, breaking: false, releaseOn: null });
    upstream({
      'notify.operatorNotices': () => ok([{ ...ENTRY, kind: 'announcement' }]),
      'actionApproval.list': () => ok({ approvals: [] }),
    });
    expect((await (await GET(get())).json()).entries.kind).toBe('failed');
  });

  it('drafts a breaking entry under its area with its release date and today as added, keyed by its content', async () => {
    configure();
    const c = upstream({ 'notify.draftNotice': () => ok(ENTRY) });
    expect(await (await POST(post(DRAFT))).json()).toEqual({ ok: true, what: 'drafted' });
    await POST(post(DRAFT));
    await POST(post({ ...DRAFT, releaseOn: '' }));
    const [a, b, undated] = calls(c).map((x) => JSON.parse(String(x.init.body)));
    expect(a).toMatchObject({
      kind: 'changelog',
      title: DRAFT.title,
      body: DRAFT.body,
      changelog: { area: 'trading', breaking: true, releaseOn: '2027-01-05', migrationNote: 'TEST call the new list' },
    });
    expect(a.changelog.addedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(a.clientRequestId).toMatch(/^changelog-draft:[0-9a-f]{48}$/);
    expect(b.clientRequestId).toBe(a.clientRequestId);
    expect(undated.changelog.releaseOn).toBeNull();
    expect(undated.clientRequestId).not.toBe(a.clientRequestId);
  });

  it('refuses a draft it can tell is wrong before it leaves the console', async () => {
    configure();
    const c = upstream({ 'notify.draftNotice': () => ok(ENTRY) });
    for (const bad of [
      { area: '' },
      { area: 'billing' },
      { breaking: 'yes' },
      { breaking: true, migrationNote: '' },
      { releaseOn: '2027-02-30' },
      { title: '' },
      { basis: 'not-a-uuid' },
    ])
      expect((await POST(post({ ...DRAFT, ...bad }))).status).toBe(400);
    expect(calls(c)).toHaveLength(0);
  });

  it('publish without a founder session is refused and nothing reaches svc-notify', async () => {
    configure();
    const c = upstream({ 'notify.publishNotice': () => ok(ENTRY) });
    const publish = { op: 'publish', noticeId: NOTICE_ID, approvalId: 'approval-1', operationId: 'operation-1' };
    const res = await POST(post(publish, { origin: ORIGIN }));
    expect([401, 403]).toContain(res.status);
    expect(calls(c)).toHaveLength(0);
  });

  it('a publish svc-notify refuses for want of the role comes back refused with its code', async () => {
    configure();
    upstream({ 'notify.publishNotice': () => refusal('FORBIDDEN', 403) });
    const res = await POST(post({ op: 'publish', noticeId: NOTICE_ID, approvalId: 'approval-1', operationId: 'operation-1' }));
    expect(res.status).toBe(403);
    expect((await res.json()).ok).toBe(false);
  });
});
