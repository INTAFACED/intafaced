import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { afterAll, expect, it, afterEach, describe, vi, beforeEach } from 'vitest';
import { encodePrincipal, signPrincipalHeader, createEdgeContext } from '@intafaced/contracts/edge';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { procedureCallers } from '@intafaced/contracts/trpc';
import type { Principal } from '@intafaced/auth';
import { createGuestIngressContext } from './guests/context.js';
import { NoticeBoard, MemoryNoticeStore } from './notices/board.js';
import { NotifyService } from './notify-service.js';
import { MemoryCommandLog } from './preferences/account.js';
import { registerPublicReadApi } from './public-api.js';
import { createNotifyRouter, type NotifyRouter } from './router.js';
import { MemoryNotifyStore } from './store.js';
import type { NotificationChannel, OutboundMessage } from './channels/channel.js';
import { InAppChannel, UnconfiguredChannel } from './channels/gateway.js';
import { ChannelRegistry } from './channels/registry.js';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { NotificationDispatcher } from './dispatch.js';
import { MemoryMuteStore } from './preferences/mute.js';
import { CategoryPrefs, type CategoryPrefStore, type StoredChannel, type SwitchableCategory } from './preferences/categories.js';
import { planOutOfApp } from './preferences/gate.js';

const edgeSecret = 'notify-test-edge-'.repeat(3);
const opsSecret = 'notify-test-ops-'.repeat(3);
const supportSecret = 'notify-test-support-'.repeat(3);
const context = createGuestIngressContext({ edgeSecret, opsSecret, supportSecret });
const router = createNotifyRouter(new NotifyService(new MemoryNotifyStore()));
const app = Fastify();
retainRawBody(app);
const notices = new NoticeBoard(new MemoryNoticeStore(), null, new MemoryCommandLog());
registerPublicReadApi(app, { notices, health: () => ({ service: 'svc-notify' }), ready: () => ({}) });
const trpcOptions: FastifyTRPCPluginOptions<NotifyRouter>['trpcOptions'] = { router, createContext: ({ req }) => context(req) };
await app.register(fastifyTRPCPlugin, { prefix: '/trpc', trpcOptions });
afterAll(() => app.close());

const id = '22222222-2222-4222-8222-222222222222';
function session(scopes: string[], region = 'DE', signed = true): Record<string, string> {
  const mfa = scopes.includes('admin:read');
  const userId = mfa ? '33333333-3333-4333-8333-333333333333' : '11111111-1111-4111-8111-111111111111';
  const raw = encodePrincipal({ sub: userId, userId, sid: id, scopes, tier: 'none', mfa, expiresAt: new Date('2099-01-01') });
  const headers: Record<string, string> = { 'x-intafaced-principal': raw, 'x-intafaced-region': region };
  if (signed) headers['x-intafaced-principal-sig'] = signPrincipalHeader(raw, edgeSecret, region);
  return headers;
}
const customer = ['notify:read', 'notify:write'];
const admin = ['admin:read', 'admin:write'];

function group(access: string, type: 'query' | 'mutation', paths: string, hasInput = true) {
  return paths.split(/\s+/).map((path) => ({ path, type, access, hasInput }));
}

const doors = [
  ...group('admin:read', 'query', 'notify.channelSettingProposal notify.operatorDeliveries notify.operatorRecipients'),
  ...group('admin:read', 'query', 'reconciliationAlertFeed.list'),
  ...group('admin:read', 'query', 'notify.channelSettings notify.opsAlertOwnerValues.get notify.templates', false),
  ...group('admin:write', 'mutation', 'notify.draftNotice notify.operatorReleaseRecipient notify.opsAlertOwnerValues.set'),
  ...group('admin:write', 'mutation', 'notify.publishNotice notify.setChannelSettings statusPage.configure statusPage.maintenance.move'),
  ...group('admin:write', 'mutation', 'statusPage.record statusPage.subscriptions.import statusPage.subscriptions.resend'),
  ...group('admin:write', 'query', 'notify.noticeProposal notify.operatorNotices statusPage.maintenance.windows'),
  ...group('admin:write', 'query', 'statusPage.subscriptions.deliveries statusPage.subscriptions.find statusPage.subscriptions.list'),
  ...group('admin:write', 'query', 'statusPage.definition statusPage.subscriptions.channels', false),
  ...group('notify:read', 'query', 'notify.alertTriggers notify.alerts notify.deliveries notify.list notify.memberNotices'),
  ...group('notify:read', 'query', 'notify.alertQuota notify.alertWebhookPolicy notify.categoryPrefs notify.channels', false),
  ...group('notify:read', 'query', 'notify.mutePrefs notify.targets notify.unreadCount notify.watchlistAlerts telegram.status', false),
  ...group('notify:read', 'query', 'scans.list'),
  ...group(
    'notify:write',
    'mutation',
    'notify.answerWait notify.cancelAlert notify.createAlert notify.createAlerts notify.createWait notify.createWatch',
  ),
  ...group('notify:write', 'mutation', 'notify.createWatchlistAlert notify.deleteAlert notify.markRead notify.registerTarget'),
  ...group('notify:write', 'mutation', 'notify.keepDevice notify.removeTarget notify.setAlertActive notify.setCategoryPref notify.setMute'),
  ...group('notify:write', 'mutation', 'notify.stopWatchlistAlert notify.updateAlert notify.verifyTarget telegram.setProfitTarget'),
  ...group('notify:write', 'mutation', 'scans.remove scans.setActive scans.watch'),
  ...group('notify:write', 'mutation', 'notify.markAllRead telegram.linkCode telegram.unlink', false),
  ...group('public', 'mutation', 'statusPage.subscriptions.confirm statusPage.subscriptions.subscribe'),
  ...group('public', 'mutation', 'statusPage.subscriptions.unsubscribe statusPage.subscriptions.update'),
  ...group('public', 'mutation', 'statusPage.subscriptions.challenge', false),
  ...group('public', 'query', 'notify.announcement notify.changelog notify.notice notify.notices notify.statusFeed'),
  ...group('public', 'query', 'notify.upcomingChanges statusPage.subscriptions.get'),
  ...group('public', 'query', 'health notify.inboxPolicy notify.marketMaintenance notify.noticeAudiences notify.noticeStatus', false),
  ...group('public', 'query', 'notify.pushKey statusPage.subscriptions.policy', false),
  ...group('svc-ops', 'mutation', 'guestNotifications.eraseSubmission guestNotifications.get guestNotifications.send'),
  ...group('svc-support', 'mutation', 'guestVerification.erase guestVerification.get guestVerification.send'),
];

// Catches: an unreviewed public route, a missing guard or a mutation exposed as a query can all typecheck.
it('pins the caller and method of every procedure', () => {
  const caller = (access: string) => (access.startsWith('svc-') ? 'service' : access === 'public' ? 'public' : 'scope');
  const expected = doors.map(({ path, type, access }) => ({ path, type, caller: caller(access) }));
  expect(procedureCallers(router)).toEqual(expected.sort((a, b) => a.path.localeCompare(b.path)));
});

// Catches: changing a scope or producer leaves router types intact and can expose another caller's data.
it.each(doors)('$path enforces $access before parsing input', async ({ path, type, access, hasInput }) => {
  const url = '/trpc/' + path;
  const send = (headers: Record<string, string>) =>
    type === 'query'
      ? app.inject({ url: url + '?input=7', headers })
      : app.inject({ method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, payload: '7' });
  if (access === 'public') {
    const unwired = path.startsWith('statusPage.') || path === 'notify.marketMaintenance' || path === 'notify.noticeAudiences';
    expect((await send({})).statusCode).toBe(hasInput ? 400 : unwired ? 412 : 200);
    return;
  }
  for (const headers of [{}, session(admin, 'DE', false)]) expect((await send(headers)).statusCode).toBe(401);
  for (const [service, secret] of Object.entries({ 'svc-ops': opsSecret, 'svc-support': supportSecret })) {
    const headers = serviceAuthHeadersForBody(service, secret, type === 'query' ? '' : '7');
    expect((await send(headers)).statusCode).toBe(access === service ? 400 : access.startsWith('svc-') ? 403 : 401);
  }
  if (access.startsWith('svc-')) {
    for (const scopes of [[], customer, admin]) expect((await send(session(scopes))).statusCode).toBe(401);
    return;
  }
  const staffOnly = access.startsWith('admin:');
  for (const scopes of [[], staffOnly ? customer : admin, [...customer, ...admin].filter((s) => s !== access)]) {
    const response = await send(session(scopes));
    expect(response.statusCode).toBe(403);
    expect(response.json().error.message).toBe(`Scope "${access}" is required`);
  }
  const allowed = staffOnly ? admin : customer;
  const closed = await send(session(allowed, 'US'));
  expect(closed.statusCode).toBe(403);
  expect(closed.json().error.data.intafacedCode).toBe('denied.region_blocked');
  if (hasInput) expect((await send(session(allowed))).statusCode).toBe(400);
  else if (path === 'notify.unreadCount' || path === 'notify.markAllRead') expect((await send(session(allowed))).statusCode).toBe(200);
});

// Catches: public HTTP registration and validation are independent of the tRPC caller table.
it('serves public probes and notices while refusing invalid parameters and retired status reads', async () => {
  for (const headers of [{}, session(customer)]) {
    const get = (url: string) => app.inject({ url, headers });
    const health = await get('/health');
    const ready = await get('/ready');
    expect([health.statusCode, ready.statusCode]).toEqual([200, 200]);
    expect(health.json()).toMatchObject({ ok: true, service: 'svc-notify' });
    expect(ready.json()).toMatchObject({ ready: true });
    expect((await get('/v1/status')).statusCode).toBe(404);
    for (const suffix of ['?limit=10', '?limit=10&kind=incident']) {
      const page = await get('/v1/notices' + suffix);
      expect(page.statusCode).toBe(200);
      expect(page.json()).toEqual({ notices: [], next: null });
    }
    for (const [suffix, status, code] of [
      ['', 400, 'notices_limit_invalid'],
      ['?limit=0', 400, 'notices_limit_invalid'],
      ['?limit=10&after=nope', 400, 'notices_cursor_unknown'],
      ['?limit=10&after=' + id, 400, 'notices_cursor_unknown'],
      ['?limit=10&kind=a&kind=b', 400, 'notice_kind_unknown'],
      ['?limit=10&kind=nope', 400, 'notice_kind_unknown'],
      ['/' + id, 404, 'notice_not_found'],
      ['/nope', 404, 'notice_not_found'],
    ] as const) {
      const response = await get('/v1/notices' + suffix);
      expect(response.statusCode).toBe(status);
      expect(response.json()).toEqual({ code: 'notify.' + code });
    }
  }
});

describe('svc-notify mount — authorisation', () => {
  const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
  beforeEach(() => {
    vi.stubEnv('INTAFACED_UNSIGNED_SANCTIONS_ROWS', 'off');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TEST_NOW_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => vi.unstubAllEnvs());

  const SECRET = 'a-notify-mount-test-edge-secret-long';
  const USER = '11111111-1111-4111-8111-111111111111';

  const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-notify' });

  function principal(overrides: Partial<Principal> = {}): Principal {
    return {
      sub: USER,
      userId: USER,
      sid: '22222222-2222-4222-8222-222222222222',
      scopes: ['notify:read', 'notify:write'],
      tier: 'none',
      mfa: false,
      expiresAt: new Date(TEST_NOW_MS + 60_000),
      ...overrides,
    } as Principal;
  }

  function signed(p: Principal = principal()) {
    const raw = encodePrincipal(p);
    return edgeContext({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: 'req-signed',
    });
  }

  function stubNotify(overrides: Partial<NotifyService> = {}): NotifyService {
    return {
      fanoutEnabled: true,
      create: vi.fn(),
      list: vi.fn(async () => ({ items: [], nextCursor: null })),
      unreadCount: vi.fn(async () => 0),
      markRead: vi.fn(async () => 0),
      markAllRead: vi.fn(async () => 0),
      ...overrides,
    } as NotifyService;
  }

  it('strict screening refuses a signed inbox read and target mutation before service effects', async () => {
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'true');
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', 'true');
    vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', '');
    vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', '');
    const notify = stubNotify({ registerTarget: vi.fn() });
    const caller = createNotifyRouter(notify).createCaller(signed());
    const refusal = {
      code: 'FORBIDDEN',
      cause: {
        code: 'denied.screening_unconfigured',
        decision: { screening: { listConfigured: false, moneyGrade: 'unconfigured', readsAsScreenedClean: false } },
      },
    };
    await expect(caller.notify.list({ limit: 10 })).rejects.toMatchObject(refusal);
    await expect(caller.notify.registerTarget({ channel: 'email', address: 'a@b.c' })).rejects.toMatchObject(refusal);
    expect(notify.list).not.toHaveBeenCalled();
    expect(notify.registerTarget).not.toHaveBeenCalled();
  });
});

describe('category choices', () => {
  const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TEST_NOW_MS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const SECRET = 'notify-prefs-acceptance-edge-secret-value';
  const USER = '11111111-1111-4111-8111-111111111111';
  const OTHER = '22222222-2222-4222-8222-222222222222';

  const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-notify' });

  function principal(userId: string, scopes: string[]): Principal {
    return {
      sub: userId,
      userId,
      sid: '33333333-3333-4333-8333-333333333333',
      scopes,
      tier: 'none',
      mfa: false,
      expiresAt: new Date(TEST_NOW_MS + 60_000),
    } as Principal;
  }

  function signed(userId: string, over: Partial<Principal> = {}) {
    const raw = encodePrincipal({ ...principal(userId, ['notify:read', 'notify:write']), ...over });
    return edgeContext({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: `req-${userId}`,
    });
  }

  class SpyChannel implements NotificationChannel {
    readonly unavailableReason = null;
    readonly sent: OutboundMessage[] = [];
    constructor(readonly channel: 'email' | 'push' | 'sms') {}
    async deliver(message: OutboundMessage) {
      this.sent.push(message);
      return { reference: `ref-${this.sent.length}` };
    }
  }

  function registry(email: SpyChannel): ChannelRegistry {
    return new ChannelRegistry([
      new InAppChannel(),
      email,
      new UnconfiguredChannel('push', ['NOTIFY_PUSH_GATEWAY_URL', 'NOTIFY_PUSH_GATEWAY_TOKEN']),
      new UnconfiguredChannel('sms', ['NOTIFY_SMS_GATEWAY_URL', 'NOTIFY_SMS_GATEWAY_TOKEN']),
    ]);
  }

  class CategoryRows implements CategoryPrefStore {
    private readonly rows = new Map<string, { category: SwitchableCategory; channel: StoredChannel; enabled: boolean }>();
    async get(userId: string, category: SwitchableCategory, channel: StoredChannel) {
      return this.rows.get(`${userId}:${category}:${channel}`)?.enabled !== false;
    }
    async list(userId: string) {
      return [...this.rows].filter(([key]) => key.startsWith(`${userId}:`)).map(([, row]) => row);
    }
    async set(userId: string, category: SwitchableCategory, channel: StoredChannel, enabled: boolean) {
      const changed = (await this.get(userId, category, channel)) !== enabled;
      this.rows.set(`${userId}:${category}:${channel}`, { category, channel, enabled });
      return { changed };
    }
  }

  function harness() {
    const spy = new SpyChannel('email');
    const channels = registry(spy);
    const store = new MemoryNotifyStore();
    const targets = new MemoryTargetStore();
    const deliveries = new MemoryDeliveryStore();
    const categories = new CategoryPrefs(new CategoryRows(), new MemoryCommandLog(), () => channels.status());
    const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
      maxAttempts: 3,
      outOfAppEnabled: true,
      liveSignIns: async () => 'unknown',
      takenBackAt: async () => null,
      mutePrefsOf: (userId) => new MemoryMuteStore().get(userId),
      planOutOfApp: planOutOfApp(categories),
    });
    const notify = new NotifyService(
      store,
      { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'notify-prefs-pepper' },
      { targets, deliveries, channels, dispatcher, categories, muteStore: new MemoryMuteStore() },
    );
    const router = createNotifyRouter(notify);
    return {
      notify,
      spy,
      targets,
      caller: router.createCaller(signed(USER)),
      key: router.createCaller(signed(USER, { kid: '66666666-6666-4666-8666-666666666666' })),
      other: router.createCaller(signed(OTHER)),
    };
  }

  async function confirmEmail(h: ReturnType<typeof harness>) {
    await h.targets.upsert({
      userId: USER,
      channel: 'email',
      address: 'owner@example.com',
      locale: 'en',
      verifyTokenHash: 'ab'.repeat(32),
      verifyExpiresAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    await h.targets.markVerified(USER, 'email', 'ab'.repeat(32), new Date('2026-01-01T00:00:00.000Z'));
  }

  it('mutes a normal notice on that channel, still delivers a critical one, and hides another account', async () => {
    const h = harness();
    await confirmEmail(h);

    const cell = (rows: readonly { category: string; channel: string }[], channel: string) =>
      rows.find((row) => row.category === 'orders' && row.channel === channel);
    const before = await h.caller.notify.categoryPrefs();
    expect(before).toHaveLength(24);
    expect(cell(before, 'email')).toMatchObject({ enabled: true, configured: true });
    expect(cell(before, 'push')).toMatchObject({ enabled: true, configured: false });
    expect(cell(before, 'in_app')).toMatchObject({ enabled: true, configured: true });

    const muted = await h.caller.notify.setCategoryPref({
      category: 'orders',
      channel: 'email',
      enabled: false,
      clientRequestId: 'category-mute-1',
    });
    expect(cell(muted.rows, 'email')).toMatchObject({ enabled: false });

    const replay = await h.caller.notify.setCategoryPref({
      category: 'orders',
      channel: 'email',
      enabled: true,
      clientRequestId: 'category-mute-1',
    });
    expect(cell(replay.rows, 'email')).toMatchObject({ enabled: false });
    expect(await h.caller.notify.categoryPrefs()).toEqual(replay.rows);

    expect(cell(await h.other.notify.categoryPrefs(), 'email')).toMatchObject({ enabled: true });

    const normal = await h.notify.create({
      userId: USER,
      kind: 'trade.fill',
      titleKey: 'notify.trade.fill.title',
      bodyKey: 'notify.trade.fill.body',
      severity: 'info',
      sourceSubject: 'intafaced.trade.fill.settled',
      sourceIdempotencyKey: 'fill-category-mute',
    });
    expect(normal.dispatch?.outcomes.find((row) => row.channel === 'email')).toMatchObject({
      status: 'refused',
      code: 'channel.muted',
    });
    expect(h.spy.sent).toHaveLength(0);

    const critical = await h.notify.create({
      userId: USER,
      kind: 'trade.position.liquidated',
      titleKey: 'notify.trade.position.liquidated.title',
      bodyKey: 'notify.trade.position.liquidated.body',
      severity: 'critical',
      sourceSubject: 'intafaced.trade.position.liquidated',
      sourceIdempotencyKey: 'liq-category-critical',
    });
    expect(critical.dispatch?.outcomes.find((row) => row.channel === 'email')).toMatchObject({ status: 'accepted' });
    expect(h.spy.sent).toHaveLength(1);
  });

  // Catches: a device bound to no sign-in, or to the one somebody names, so that it doesn't end with the browser it is in.
  it('ties a push device to the sign-in of whoever asks', async () => {
    const h = harness();
    const fam = '77777777-7777-4777-8777-777777777777';
    const device = 'https://push.example.com/device-1';
    const mine = createNotifyRouter(h.notify).createCaller(signed(USER, { fam }));
    await expect(h.caller.notify.registerTarget({ channel: 'push', address: device })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await mine.notify.registerTarget({ channel: 'push', address: device });
    expect(await h.targets.list(USER)).toMatchObject([{ channel: 'push', address: device, signIn: fam }]);
    expect(await h.caller.notify.keepDevice({ device })).toEqual({ kept: false });
    await expect(h.key.notify.keepDevice({ device })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  // Catches: a program's key that switches off the messages about the person's own limits, or sends them somewhere else.
  it('lets a key switch messages on and never off, and never say where they go', async () => {
    const h = harness();
    await confirmEmail(h);
    const quieter = { code: 'FORBIDDEN', message: 'An API key can make this stricter, not looser. Change this in the app.' };
    const never = { code: 'FORBIDDEN', message: 'An API key cannot do this. Change this in the app.' };
    const orders = (enabled: boolean, n: number) => ({ category: 'orders', channel: 'in_app', enabled, clientRequestId: `key-${n}` });
    await expect(h.key.notify.setMute({ channel: 'email', muted: true })).rejects.toMatchObject(quieter);
    await expect(h.key.notify.setCategoryPref(orders(false, 1))).rejects.toMatchObject(quieter);
    await expect(h.key.notify.registerTarget({ channel: 'email', address: 'other@example.com' })).rejects.toMatchObject(never);
    await expect(h.key.notify.removeTarget({ channel: 'email' })).rejects.toMatchObject(never);
    await expect(h.key.telegram.linkCode()).rejects.toMatchObject(never);
    await expect(h.key.telegram.unlink()).rejects.toMatchObject(never);
    expect(await h.caller.notify.mutePrefs()).toContainEqual({ channel: 'email', muted: false });
    expect(await h.targets.list(USER)).toMatchObject([{ channel: 'email', address: 'owner@example.com' }]);

    await h.caller.notify.setMute({ channel: 'email', muted: true });
    await h.caller.notify.setCategoryPref(orders(false, 2));
    expect(await h.key.notify.setMute({ channel: 'email', muted: false })).toContainEqual({ channel: 'email', muted: false });
    const heard = await h.key.notify.setCategoryPref(orders(true, 3));
    expect(heard.rows.find((row) => row.category === 'orders' && row.channel === 'in_app')).toMatchObject({ enabled: true });
  });
});
