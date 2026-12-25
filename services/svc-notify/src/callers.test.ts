import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { afterAll, expect, it } from 'vitest';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { procedureCallers } from '@intafaced/contracts/trpc';
import { createGuestIngressContext } from './guests/context.js';
import { NoticeBoard, MemoryNoticeStore } from './notices/board.js';
import { NotifyService } from './notify-service.js';
import { MemoryCommandLog } from './preferences/account.js';
import { registerPublicReadApi } from './public-api.js';
import { createNotifyRouter, type NotifyRouter } from './router.js';
import { MemoryNotifyStore } from './store.js';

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
  ...group('notify:write', 'mutation', 'notify.answerWait notify.cancelAlert notify.createAlert notify.createAlerts notify.createWait'),
  ...group('notify:write', 'mutation', 'notify.createWatchlistAlert notify.deleteAlert notify.markRead notify.registerTarget'),
  ...group('notify:write', 'mutation', 'notify.removeTarget notify.setAlertActive notify.setCategoryPref notify.setMute'),
  ...group('notify:write', 'mutation', 'notify.stopWatchlistAlert notify.updateAlert notify.verifyTarget telegram.setProfitTarget'),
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
