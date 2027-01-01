import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { partial } from '@intafaced/service-kit/testing';
import { VenueRefusalError, type VenueRefusalCode } from '@intafaced/venue-contracts';
import type { VenueCoolDowns } from './cool-down.js';
import { coolDownRouter } from './cool-down-router.js';
import { VenueDailyLossLimits } from './daily-loss-limit.js';
import { InMemoryDailyLossLimitStore } from './daily-loss-limit-store.js';
import { dailyLossRouter } from './daily-loss-router.js';
import type { VenueProfitLocks } from './profit-lock.js';
import { profitLockRouter } from './profit-lock-router.js';
import { spreadRouter } from './spread-router.js';
import { strategyRunsRouter } from '../quant/live-run/strategy-runs-router.js';
import type { VenueTradeLimits } from './trade-limit.js';
import { tradeLimitRouter } from './trade-limit-router.js';
import type { UserVenueDoor } from './user-venue-door.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-venue-trade-clear-test-edge-secret';
const USER = '11111111-1111-4111-8111-111111111111';
const OWNER = '0x1111111111111111111111111111111111111111';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });

function as(p: Partial<Principal>, region = 'SG') {
  const principal = {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...p,
  } as Principal;
  const raw = encodePrincipal(principal);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
      'x-intafaced-region': region,
    },
    id: 'req-venue-trade-clear',
  });
}

describe('a person’s own venue limits admit the trading checks’ clear, as the order door does (project-state#4973)', () => {
  const scopes: Principal['scopes'] = ['trade:read', 'trade:write'];
  const refused = { code: 'FORBIDDEN', cause: { code: 'denied.kyc_required' } };
  type Caller = ReturnType<typeof as>;
  const doors: ReadonlyArray<[string, string, (ctx: Caller) => ReadonlyArray<() => Promise<unknown>>]> = [
    [
      'the daily loss limit',
      'trade.daily_loss_unavailable',
      (ctx) => {
        const c = dailyLossRouter(null).createCaller(ctx);
        return [() => c.get({ owner: OWNER }), () => c.set({ owner: OWNER, mode: 'blocking', limit: '10' }), () => c.off({ owner: OWNER })];
      },
    ],
    [
      'the cool-down after a loss',
      'trade.cool_down_unavailable',
      (ctx) => {
        const c = coolDownRouter(null).createCaller(ctx);
        return [() => c.get({ owner: OWNER }), () => c.set({ owner: OWNER, mode: 'blocking', minutes: 5 }), () => c.off({ owner: OWNER })];
      },
    ],
    [
      'the trade limit',
      'trade.trade_limit_unavailable',
      (ctx) => {
        const c = tradeLimitRouter(null).createCaller(ctx);
        return [
          () => c.get({ owner: OWNER }),
          () => c.set({ owner: OWNER, mode: 'blocking', perHour: 5, perDay: null }),
          () => c.off({ owner: OWNER }),
        ];
      },
    ],
    [
      'the profit lock',
      'trade.profit_lock_unavailable',
      (ctx) => {
        const c = profitLockRouter(null).createCaller(ctx);
        return [() => c.get({ owner: OWNER })];
      },
    ],
  ];
  const orders: typeof doors = [
    [
      'an order spread over time',
      '',
      (ctx) => [
        () =>
          spreadRouter(null).createCaller(ctx).start({
            owner: OWNER,
            symbol: 'BTC-PERP',
            side: 'buy',
            totalQty: '3',
            minutes: 30,
            vary: false,
            slipBps: 50,
            clientAlgoId: 'spread-1',
          }),
      ],
    ],
    ['a strategy or a copied trader that goes on', '', (ctx) => [() => strategyRunsRouter(null).createCaller(ctx).renew({ runId: USER })]],
  ];

  // Catches: an order spread over time, a copied trader or a strategy asking for the raw identity tier, so a newcomer who may trade is refused there.
  it.each(orders)('%s: nobody who may place an order is refused here for who they are', async (_name, _, calls) => {
    for (const call of calls(as({ tier: 'none', trd: true, scopes })))
      await expect(call()).rejects.not.toMatchObject({ code: 'FORBIDDEN' });
    for (const call of calls(as({ tier: 'none', scopes }))) await expect(call()).rejects.toMatchObject(refused);
    for (const call of calls(as({ tier: 'none', trd: true, scopes }, 'GB')))
      await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    for (const call of calls(as({ tier: 'full', scopes: [] }))) await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  // Catches: a risk limit asking for the raw identity tier again, so a person who may trade cannot read or set it; the types and the registry accept either guard.
  it.each(doors)('%s: reaches a person cleared for trading alone, and no one else', async (_name, unavailable, calls) => {
    for (const call of calls(as({ tier: 'none', trd: true, scopes })))
      await expect(call()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', cause: { code: unavailable } });
    for (const call of calls(as({ tier: 'none', scopes }))) await expect(call()).rejects.toMatchObject(refused);
    for (const call of calls(as({ tier: 'none', trd: true, scopes }, 'GB')))
      await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    for (const call of calls(as({ tier: 'full', scopes: [] }))) await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('a venue that is away is no fault of the request', () => {
  const ctx = () => as({ tier: 'full', scopes: ['trade:read', 'trade:write'] });
  const says = (code: VenueRefusalCode) => async (): Promise<never> => {
    throw new VenueRefusalError({ venueId: 'venue:test', code, detail: `TEST: ${code}` });
  };
  const AWAY = ['venue_down', 'feed_stale'] as const;
  const ASKED_WRONG = ['unknown_sub_account', 'not_offered'] as const;

  // Catches: "your request is invalid" while the exchange is away, and a limit that was changed although the answer says it can't be.
  it('the daily loss limit: every call says 503 and changes nothing; what the venue refuses stays 400', async () => {
    const store = new InMemoryDailyLossLimitStore();
    const update = vi.spyOn(store, 'update');
    const calls = (code: VenueRefusalCode) => {
      const door = partial<UserVenueDoor>({ account: says(code) });
      const c = dailyLossRouter(new VenueDailyLossLimits({ door, store, now: () => new Date(TEST_NOW_MS) })).createCaller(ctx());
      return [
        () => c.get({ owner: OWNER }),
        () => c.get({ owner: OWNER, terms: true }),
        () => c.set({ owner: OWNER, limit: '10', mode: 'blocking' }),
        () => c.setForTomorrow({ owner: OWNER, limit: '10', mode: 'blocking' }),
        () => c.off({ owner: OWNER }),
      ];
    };
    for (const code of AWAY)
      for (const call of calls(code))
        await expect(call()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', cause: { code: 'trade.daily_loss_unavailable' } });
    for (const code of ASKED_WRONG)
      for (const call of calls(code))
        await expect(call()).rejects.toMatchObject({ code: 'BAD_REQUEST', cause: { code: 'trade.daily_loss_request_invalid' } });
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    [
      'cool_down',
      (code: VenueRefusalCode) =>
        coolDownRouter(partial<VenueCoolDowns>({ get: says(code) }))
          .createCaller(ctx())
          .get({ owner: OWNER }),
    ],
    [
      'trade_limit',
      (code: VenueRefusalCode) =>
        tradeLimitRouter(partial<VenueTradeLimits>({ get: says(code) }))
          .createCaller(ctx())
          .get({ owner: OWNER }),
    ],
    [
      'profit_lock',
      (code: VenueRefusalCode) =>
        profitLockRouter(partial<VenueProfitLocks>({ get: says(code) }))
          .createCaller(ctx())
          .get({ owner: OWNER }),
    ],
  ])('%s says the same', async (name, get) => {
    for (const code of AWAY)
      await expect(get(code)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', cause: { code: `trade.${name}_unavailable` } });
    for (const code of ASKED_WRONG)
      await expect(get(code)).rejects.toMatchObject({ code: 'BAD_REQUEST', cause: { code: `trade.${name}_request_invalid` } });
  });
});
