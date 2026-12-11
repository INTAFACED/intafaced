import { DAY, NOT_MINE, USER_ID, iso, mockContext, ok, refuse } from './mock/shared.mjs';
import { createCoreMock } from './mock/core.mjs';
import { createWritesMock } from './mock/writes.mjs';
import { createMoneyMock } from './money/mock.mjs';
import { createPaymentsMock } from './payments/mock.mjs';
import { createSettingsMock } from './settings/mock.mjs';
import { createSettingsBMock } from './settings/b-mock.mjs';
import { createCatalogMock } from './catalog/mock.mjs';
import { createStepUpMock, TEST_TOTP_CODE } from './mock/stepup.mjs';

export { USER_ID, TEST_TOTP_CODE };

export const OWNER_SCOPES = ['pay:read', 'pay:write', 'pay:onboard'];
export function accessTokenFor(scopes = OWNER_SCOPES) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: USER_ID, scopes, tier: 'full', mfa: true })}.stand-in-signature`;
}

export function createPortalMock(
  scenario = 'active',
  { now = Date.now(), myAccess = 'owner', role = 'owner', stepUp = 'ok', emailInvites = 'on' } = {},
) {
  const calls = [];
  const unmounted = [];
  const ctx = mockContext(scenario, now, { myAccess, role, emailInvites });
  const stepUpMock = createStepUpMock(ctx, { mode: stepUp });
  ctx.stepUp = stepUpMock;
  const parts = [
    stepUpMock,
    createCoreMock(ctx),
    createMoneyMock(ctx),
    createPaymentsMock(ctx),
    createWritesMock(ctx),
    createSettingsBMock(ctx),
    createSettingsMock(ctx),
    createCatalogMock(ctx),
  ];

  let signedIn = false;
  let token = 'TEST-only';
  const heldToken = (route) => {
    const headers = route.request().headers?.();
    if (!headers) return undefined;
    const bearer = /^Bearer\s+(.+)$/i.exec(headers.authorization ?? '');
    return bearer ? bearer[1] : null;
  };
  const noteSignIn = (route) => {
    const held = heldToken(route);
    if (held && !stepUpMock.isStepUpToken(held)) {
      signedIn = true;
      token = held;
    }
    return held;
  };
  async function handle(route) {
    noteSignIn(route);
    const url = new URL(route.request().url());
    const procedure = decodeURIComponent(url.pathname.split('/trpc/')[1] ?? '');
    const method = route.request().method();
    const input = method === 'GET' ? (JSON.parse(url.searchParams.get('input') ?? 'null') ?? {}) : (route.request().postDataJSON() ?? {});
    const bearer = heldToken(route);
    calls.push({ procedure, method, input, bearer: bearer ?? null });
    if (bearer !== undefined) {
      const refusal = stepUpMock.refusalFor(procedure, bearer);
      if (refusal) return refuse(route, refusal.status, refusal.code, refusal.message);
    }
    if (scenario === 'down') return refuse(route, 503, '', 'Service unavailable');
    if (
      scenario === 'soon' &&
      (procedure.startsWith('merchantOps.') ||
        procedure.startsWith('merchantMetrics.') ||
        procedure.startsWith('merchantControl.') ||
        procedure.startsWith('payHalts.'))
    )
      return refuse(route, 501, 'pay.not_built', 'pay.not_built: not built yet');
    for (const part of parts) {
      const answered = await part.handle(procedure, input, route);
      if (answered !== NOT_MINE) return answered;
    }
    unmounted.push(procedure);
    return refuse(route, 404, '', `No procedure ${procedure}`);
  }
  async function handleIdentity(route) {
    const url = new URL(route.request().url());
    const procedure = decodeURIComponent(url.pathname.split('/trpc/')[1] ?? '');
    const method = route.request().method();
    const held = noteSignIn(route);
    if (procedure === 'auth.refresh' && (signedIn || held === undefined)) {
      return ok(route, { userId: USER_ID, accessToken: token, expiresAt: iso(Date.now() + 30 * DAY) });
    }
    if (procedure === 'auth.logout') {
      signedIn = false;
      return ok(route, { ok: true });
    }
    const input = method === 'GET' ? (JSON.parse(url.searchParams.get('input') ?? 'null') ?? {}) : (route.request().postDataJSON() ?? {});
    for (const part of parts) {
      const answered = await part.handle(procedure, input, route);
      if (answered !== NOT_MINE) {
        calls.push({ procedure, method, input, bearer: held ?? null });
        return answered;
      }
    }
    return route.fallback();
  }
  return {
    calls,
    unmounted,
    state: ctx.state,
    stepUp: { minted: stepUpMock.minted, expireAll: stepUpMock.expireAll },
    world: ctx.world,
    handle,
    async install(page) {
      await page.route('**/api/pay/trpc/**', handle);
      await page.route('**/api/identity/trpc/**', handleIdentity);
    },
  };
}
