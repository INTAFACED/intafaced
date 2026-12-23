// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPoller, setDefaultPoller } from '../../../data/poll';
import { createApiClient } from '../../../shared/api';
import { SessionReactContext, type SessionContext } from '../../session/session';
import { accountMoved, orderReviewOpened, orderSettled } from '../venue/account-moves';
import { VENUE_POLL_MS } from '../venue/poll';
import { useVenueRead } from '../venue/shared-read';
import {
  advisoryReached,
  coolDownWarns,
  counted,
  tradeLimitWarns,
  useCoolDown,
  useDailyLoss,
  useTradeLimit,
  type CoolDownView,
  type DailyLossView,
  type TradeLimitView,
} from './daily-loss-source';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  setDefaultPoller(null);
  vi.useRealTimers();
});

describe('risk limit polling and immediate refresh on order/fill/review', () => {
  const OWNER = '0x0000000000000000000000000000000000000001';
  const VENUE = { id: 'test', name: 'TEST venue', test: true };

  function sessionWith(fetchImpl: typeof fetch): SessionContext {
    return {
      session: null,
      api: createApiClient({ fetch: fetchImpl }),
      commit: () => undefined,
      clear: () => undefined,
      logout: async () => ({ ok: true, data: { ok: true } }),
      renew: async () => undefined,
      restoring: false,
      restoreFailed: false,
      retryRestore: () => undefined,
      notice: null,
      retryLogout: async () => ({ ok: true, data: { ok: true } }),
      subAccountWaiting: false,
      enterSubAccount: async () => ({ ok: false, reason: 'unreachable', message: 'TEST' }),
      leaveSubAccount: async () => ({ kind: 'unavailable' }),
      mode: 'Personal',
      profiles: {
        status: 'ready',
        businesses: [],
        active: 'personal',
        unproved: false,
        business: null,
        notice: null,
        reload: () => undefined,
      },
      userId: 'user-risk-test',
    };
  }

  // Catches: advisory risk limits failing to refresh on order settlement/review or losing 5 s polling while active.
  it('refreshes daily loss, cool-down and trade limit immediately on order settlement and review open, and keeps 5 s cadence while a rule is active', async () => {
    vi.useFakeTimers();
    setDefaultPoller(createPoller({ now: () => Date.now(), elapsed: () => Date.now() }));
    let dailyReached = false;
    let coolingActive = false;
    let limitReached = false;
    let calls = 0;

    const makeDaily = (): DailyLossView => ({
      venue: VENUE,
      owner: OWNER,
      asset: 'USDC',
      active: { limit: '100', mode: 'advisory' },
      pending: null,
      today: {
        loss: dailyReached ? '120' : '10',
        since: '2026-12-05T00:00:00.000Z',
        asOf: '2026-12-05T00:01:00.000Z',
        resetsAt: '2026-12-06T00:00:00.000Z',
        reached: dailyReached,
      },
    });
    const makeCool = (): CoolDownView => ({
      venue: VENUE,
      owner: OWNER,
      active: { minutes: 1, mode: 'advisory' },
      pending: null,
      cooling: coolingActive ? { lossFillId: 'fill-1', lossAt: '2026-12-05T00:01:00.000Z', endsAt: '2026-12-05T00:02:00.000Z' } : null,
    });
    const makeLimit = (): TradeLimitView => ({
      venue: VENUE,
      owner: OWNER,
      active: { perHour: 3, perDay: null, mode: 'advisory' },
      pending: null,
      countsFrom: '2026-12-05T00:00:00.000Z',
      counted: {
        asOf: '2026-12-05T00:01:00.000Z',
        hour: { count: limitReached ? 3 : 2, clearsAt: limitReached ? '2026-12-05T01:00:00.000Z' : null },
        day: { count: limitReached ? 3 : 2, since: '2026-12-05T00:00:00.000Z', resetsAt: '2026-12-06T00:00:00.000Z' },
        reached: limitReached ? 'hour' : null,
        clearsAt: limitReached ? '2026-12-05T01:00:00.000Z' : null,
      },
    });

    const fetchImpl: typeof fetch = async (input) => {
      calls += 1;
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const data = url.includes('dailyLoss.get') ? makeDaily() : url.includes('coolDown.get') ? makeCool() : makeLimit();
      return new Response(JSON.stringify({ result: { data } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const seen: { daily: DailyLossView | null; cool: CoolDownView | null; limit: TradeLimitView | null } = {
      daily: null,
      cool: null,
      limit: null,
    };
    function Probe() {
      const d = useDailyLoss(OWNER, { terms: true });
      const c = useCoolDown(OWNER);
      const l = useTradeLimit(OWNER);
      seen.daily = d.status === 'ready' ? d.data : null;
      seen.cool = c.status === 'ready' ? c.data : null;
      seen.limit = l.status === 'ready' ? l.data : null;
      return null;
    }

    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const session = sessionWith(fetchImpl);
    await act(async () =>
      root?.render(
        <SessionReactContext.Provider value={session}>
          <Probe />
        </SessionReactContext.Provider>,
      ),
    );
    await act(async () => void (await Promise.resolve()));
    expect(advisoryReached(counted(seen.daily))).toBeNull();
    expect(coolDownWarns(seen.cool)).toBeNull();
    expect(tradeLimitWarns(seen.limit)).toBeNull();

    dailyReached = true;
    coolingActive = true;
    limitReached = true;
    await act(async () => {
      orderSettled(OWNER.toUpperCase());
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(advisoryReached(counted(seen.daily))).not.toBeNull();
    expect(coolDownWarns(seen.cool)).not.toBeNull();
    expect(tradeLimitWarns(seen.limit)).not.toBeNull();

    const beforeReview = calls;
    await act(async () => {
      orderReviewOpened(OWNER);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(calls).toBeGreaterThanOrEqual(beforeReview + 3);

    const beforeTick = calls;
    await act(async () => void (await vi.advanceTimersByTimeAsync(6_500)));
    expect(calls).toBeGreaterThanOrEqual(beforeTick + 3);
  });

  it('keeps 60 s idle cadence when no rule is configured', async () => {
    vi.useFakeTimers();
    setDefaultPoller(createPoller({ now: () => Date.now(), elapsed: () => Date.now() }));
    let calls = 0;
    const fetchImpl: typeof fetch = async (input) => {
      calls += 1;
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const data = url.includes('dailyLoss.get')
        ? { venue: VENUE, owner: OWNER, asset: null, active: null, pending: null, today: null }
        : url.includes('coolDown.get')
          ? { venue: VENUE, owner: OWNER, active: null, pending: null, cooling: null }
          : { venue: VENUE, owner: OWNER, active: null, pending: null, countsFrom: null, counted: null };
      return new Response(JSON.stringify({ result: { data } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    function Probe() {
      useDailyLoss(OWNER, { terms: true });
      useCoolDown(OWNER);
      useTradeLimit(OWNER);
      return null;
    }

    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const session = sessionWith(fetchImpl);
    await act(async () =>
      root?.render(
        <SessionReactContext.Provider value={session}>
          <Probe />
        </SessionReactContext.Provider>,
      ),
    );
    await act(async () => void (await Promise.resolve()));
    expect(calls).toBe(3);

    await act(async () => void (await vi.advanceTimersByTimeAsync(15_000)));
    expect(calls).toBe(3);
  });

  // Catches: mark-to-market accountValue movement on an open position or duplicate hooks triggering risk-limit refresh storms or aborting in-flight reads.
  it('ignores changing accountValue while a position is open and coalesces concurrent refreshes without aborting in-flight reads', async () => {
    vi.useFakeTimers();
    setDefaultPoller(createPoller({ now: () => Date.now(), elapsed: () => Date.now() }));
    let riskCalls = 0;
    let aborted = 0;
    let accountValue = 1000;
    let holdNext = false;
    const held: Array<() => void> = [];

    const fetchImpl: typeof fetch = (input, init) => {
      riskCalls += 1;
      init?.signal?.addEventListener('abort', () => {
        aborted += 1;
      });
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const data = url.includes('dailyLoss.get')
        ? { venue: VENUE, owner: OWNER, asset: null, active: null, pending: null, today: null }
        : url.includes('coolDown.get')
          ? { venue: VENUE, owner: OWNER, active: null, pending: null, cooling: null }
          : { venue: VENUE, owner: OWNER, active: null, pending: null, countsFrom: null, counted: null };
      const reply = () =>
        new Response(JSON.stringify({ result: { data } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      if (!holdNext) return Promise.resolve(reply());
      return new Promise<Response>((resolve) => {
        held.push(() => resolve(reply()));
      });
    };

    const loadBalances = vi.fn(async () => {
      accountValue += 1;
      return {
        ok: true as const,
        data: { asOf: new Date(Date.now()).toISOString(), value: [{ asset: 'USDC', total: String(accountValue) }] },
      };
    });
    const loadPositions = vi.fn(async () => ({
      ok: true as const,
      data: { asOf: new Date(Date.now()).toISOString(), value: [{ symbol: 'BTC-PERP', size: '0.1' }] },
    }));
    const loadOrders = vi.fn(async () => ({
      ok: true as const,
      data: { asOf: new Date(Date.now()).toISOString(), value: [] },
    }));

    function DuplicateRiskConsumers() {
      useVenueRead(loadBalances, `b:${OWNER}`, VENUE_POLL_MS);
      useVenueRead(loadPositions, `p:${OWNER}:true`, VENUE_POLL_MS);
      useVenueRead(loadOrders, `o:${OWNER}`, VENUE_POLL_MS);
      // Two subscribers per key (mirroring DeskAccount + VenueTicket).
      useDailyLoss(OWNER, { terms: true });
      useDailyLoss(OWNER, { terms: true });
      useCoolDown(OWNER);
      useCoolDown(OWNER);
      useTradeLimit(OWNER);
      useTradeLimit(OWNER);
      return null;
    }

    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const session = sessionWith(fetchImpl);
    await act(async () =>
      root?.render(
        <SessionReactContext.Provider value={session}>
          <DuplicateRiskConsumers />
        </SessionReactContext.Provider>,
      ),
    );
    await act(async () => void (await Promise.resolve()));
    expect(riskCalls).toBe(3);

    // Balance accountValue changes on every 2 s read while the position is open, plus direct state moves: zero extra risk calls.
    await act(async () => void (await vi.advanceTimersByTimeAsync(VENUE_POLL_MS * 5)));
    await act(async () => {
      accountMoved(OWNER, 'state');
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(loadBalances.mock.calls.length).toBeGreaterThanOrEqual(5);
    expect(riskCalls).toBe(3);

    // Coalescing across duplicate hooks and preserving in-flight requests without aborting them.
    holdNext = true;
    await act(async () => {
      orderSettled(OWNER);
      orderSettled(OWNER);
      accountMoved(OWNER, 'fills');
      await Promise.resolve();
      await Promise.resolve();
    });
    // Exactly 1 request per key (3 total), not 2×3 or 3×3.
    expect(riskCalls).toBe(6);
    expect(aborted).toBe(0);

    // Another event while those 3 are in flight does NOT abort them; queues 1 follow-up each once they settle.
    holdNext = false;
    await act(async () => {
      orderReviewOpened(OWNER);
      await Promise.resolve();
    });
    expect(aborted).toBe(0);
    expect(riskCalls).toBe(6);

    await act(async () => {
      for (const resolve of held.splice(0)) resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(aborted).toBe(0);
    expect(riskCalls).toBe(9);
  });
});
