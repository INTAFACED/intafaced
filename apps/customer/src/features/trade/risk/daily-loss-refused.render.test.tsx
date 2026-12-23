// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPoller, setDefaultPoller } from '../../../data/poll';
import { createApiClient } from '../../../shared/api';
import { SessionReactContext, type SessionContext } from '../../session/session';
import { orderReviewOpened, orderSettled } from '../venue/account-moves';
import { DailyLossRefused, dailyLossRefusal } from './DailyLossParts';
import {
  advisoryReached,
  coolDownWarns,
  counted,
  tradeLimitWarns,
  useCoolDown,
  useDailyLoss,
  useTradeLimit,
  type CoolDownView,
  type CountedDailyLoss,
  type DailyLossView,
  type TradeLimitView,
} from './daily-loss-source';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

const view = (loss: string | null): CountedDailyLoss =>
  ({
    venue: { id: 'test', name: 'TEST venue', test: true },
    owner: '0x0000000000000000000000000000000000000001',
    asset: 'USDC',
    active: { limit: '100', mode: 'blocking' },
    pending: null,
    today: { loss, since: '2026-12-05T00:00:00.000Z', asOf: null, resetsAt: '2026-12-06T00:00:00.000Z', reached: false },
  }) as CountedDailyLoss;

function sheet(code: 'trade.daily_loss_limit_reached' | 'trade.daily_loss_unreadable', loss: string | null): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<DailyLossRefused view={view(loss)} code={code} />));
  return host.querySelector<HTMLElement>('[data-testid="daily-loss-refused"]')!;
}

describe('the daily-loss sheet on a refused opening order (#13563)', () => {
  it('takes both daily-loss refusals and no other', () => {
    expect(dailyLossRefusal('trade.daily_loss_limit_reached')).toBe('trade.daily_loss_limit_reached');
    expect(dailyLossRefusal('trade.daily_loss_unreadable')).toBe('trade.daily_loss_unreadable');
    expect(dailyLossRefusal('trade.risk_size.too_small')).toBeNull();
  });

  it('says the limit could not be checked when today’s loss could not be counted', () => {
    const el = sheet('trade.daily_loss_unreadable', '12');
    expect(el.dataset.code).toBe('trade.daily_loss_unreadable');
    expect(el.textContent).toContain('Stopped by your daily loss limit');
    expect(el.textContent).toContain(
      'Today’s loss could not be counted, so your daily loss limit of 100 USDC could not be checked and this opening order was refused. Nothing was sent.',
    );
    expect(el.textContent).not.toContain('has reached');
  });

  it('keeps the reached wording for a reached limit', () => {
    const el = sheet('trade.daily_loss_limit_reached', '120');
    expect(el.dataset.code).toBe('trade.daily_loss_limit_reached');
    expect(el.textContent).toContain('Today’s loss of 120 USDC has reached your daily loss limit of 100 USDC');
  });
});

describe('risk limit polling and immediate refresh on order/fill/review', () => {
  const OWNER = '0x0000000000000000000000000000000000000001';
  const VENUE = { id: 'test', name: 'TEST venue', test: true };

  afterEach(() => {
    setDefaultPoller(null);
    vi.useRealTimers();
  });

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

    // Order settlement immediately refreshes all three without waiting for the timer.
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

    // Review open also refreshes immediately.
    const beforeReview = calls;
    await act(async () => {
      orderReviewOpened(OWNER);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(calls).toBeGreaterThanOrEqual(beforeReview + 3);

    // Active rule retains 5 s polling cadence for trades made elsewhere.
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
});
