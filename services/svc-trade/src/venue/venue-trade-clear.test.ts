import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { venueOrderLabelsRouter } from './order-labels-router.js';
import { entryExitsRouter } from './entry-exits-router.js';
import { tradeJournalRouter } from './trade-journal-router.js';
import { coolDownRouter } from './cool-down-router.js';
import { dailyLossRouter } from './daily-loss-router.js';
import { profitLockRouter } from './profit-lock-router.js';
import { tradeLimitRouter } from './trade-limit-router.js';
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

const labels = { labels: [{ venueClientOrderId: '0xabc', label: 'TEST' }], types: [] };
const door = { orderLabelsOf: async () => labels };
const exits = { list: async () => ({ exits: [] }) };

describe('the venue records admit the trading checks’ clear, as the REST door does', () => {
  it('lists the labels and exits of a person cleared for trading alone', async () => {
    const cleared = as({ tier: 'none', trd: true });
    const outcome = (call: Promise<unknown>) =>
      call.then(
        (answer) => ({ answer }),
        (e: Error) => ({ refused: e.message }),
      );
    expect(await outcome(venueOrderLabelsRouter(door).createCaller(cleared).list({ owner: OWNER }))).toEqual({ answer: labels });
    expect(
      await outcome(
        entryExitsRouter(exits as never)
          .createCaller(cleared)
          .list({ owner: OWNER }),
      ),
    ).toEqual({ answer: { exits: [] } });
  });

  it('still refuses a person neither verified nor cleared, with the verification code', async () => {
    const plain = as({ tier: 'none' });
    await expect(venueOrderLabelsRouter(door).createCaller(plain).list({ owner: OWNER })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { code: 'denied.kyc_required' },
    });
    await expect(
      entryExitsRouter(exits as never)
        .createCaller(plain)
        .list({ owner: OWNER }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { code: 'denied.kyc_required' },
    });
  });

  it('still refuses a cleared person where the trade rule asks more than basic', async () => {
    await expect(
      venueOrderLabelsRouter(door)
        .createCaller(as({ tier: 'none', trd: true }, 'GB'))
        .list({ owner: OWNER }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('refuses a caller without trade:read before the check', async () => {
    await expect(
      venueOrderLabelsRouter(door)
        .createCaller(as({ tier: 'full', scopes: [] }))
        .list({ owner: OWNER }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('the trade journal admits the trading checks’ clear, as the REST door does', () => {
  const since = '2026-11-01T00:00:00.000Z';
  const reached = { code: 'SERVICE_UNAVAILABLE', cause: { code: 'trade.journal_unavailable' } };
  const refused = { code: 'FORBIDDEN', cause: { code: 'denied.kyc_required' } };

  it('reads the closed trades and a replay of a person cleared for trading alone', async () => {
    const journal = tradeJournalRouter(null).createCaller(as({ tier: 'none', trd: true }));
    await expect(journal.closedTrades({ owner: OWNER, since, limit: 50 })).rejects.toMatchObject(reached);
    await expect(journal.replay({ owner: OWNER, since, tradeId: 'fill-1' })).rejects.toMatchObject(reached);
  });

  it('still refuses a person neither verified nor cleared, with the verification code', async () => {
    const journal = tradeJournalRouter(null).createCaller(as({ tier: 'none' }));
    await expect(journal.closedTrades({ owner: OWNER, since, limit: 50 })).rejects.toMatchObject(refused);
    await expect(journal.replay({ owner: OWNER, since, tradeId: 'fill-1' })).rejects.toMatchObject(refused);
  });

  it('still refuses a cleared person where the trade rule asks more than basic', async () => {
    const journal = tradeJournalRouter(null).createCaller(as({ tier: 'none', trd: true }, 'GB'));
    await expect(journal.closedTrades({ owner: OWNER, since, limit: 50 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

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
