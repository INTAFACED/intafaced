import { buildWorld } from './world.mjs';
import { DAY, MERCHANT_ID, TEAM, USER_ID, hex, iso, startOfDay } from './ids.mjs';

export { DAY, MERCHANT_ID, TEAM, USER_ID, hex, iso, startOfDay };
export const NOT_MINE = Symbol('not-mine');

export const refuse = (route, status, code, message = code) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { message, data: { cause: { code } } } }) });
export const ok = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ result: { data } }) });

export function page(items, input) {
  const start = input.cursor ? Number(Buffer.from(input.cursor, 'base64url').toString('utf8')) : 0;
  const limit = input.limit ?? 25;
  const slice = items.slice(start, start + limit);
  const next = start + limit < items.length ? Buffer.from(String(start + limit)).toString('base64url') : null;
  return { items: slice, nextCursor: next };
}

export function mockContext(scenario, now, options = {}) {
  const ctx = {
    scenario,
    now,
    myAccess: options.myAccess ?? 'owner',
    role: options.role ?? 'owner',
    emailInvites: options.emailInvites ?? 'on',
    state: {},
    activity: scenario === 'active' || scenario === 'halted',
    halted: scenario === 'halted',
  };
  ctx.world = buildWorld(ctx);
  ctx.state.world = ctx.world;
  return ctx;
}
