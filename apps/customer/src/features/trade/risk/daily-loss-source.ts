import { createContext, createElement, useContext, useMemo, type ReactNode } from 'react';
import type { z } from 'zod';
import { useDataEnv, useSource, type Loadable } from '../../../data';
import type { Fetcher, Poller } from '../../../data/poll';
import { constantSource } from '../../../data/source';
import type { ApiResult } from '../../../shared/api';
import { useRunning } from '../../../shared/running';
import { watchAccountMoves, watchOrderReview, watchOrderSettled } from '../venue/account-moves';
import {
  DAILY_LOSS_GET,
  DAILY_LOSS_OFF,
  DAILY_LOSS_SET,
  type dailyLossViewSchema,
  type DAILY_LOSS_MODES,
} from '@intafaced/contracts/trade-daily-loss-procedures';
import {
  COOL_DOWN_GET,
  COOL_DOWN_OFF,
  COOL_DOWN_SET,
  type coolDownViewSchema,
  type COOL_DOWN_MODES,
} from '@intafaced/contracts/trade-cool-down-procedures';
import {
  TRADE_LIMIT_GET,
  TRADE_LIMIT_OFF,
  TRADE_LIMIT_SET,
  type tradeLimitViewSchema,
  type TRADE_LIMIT_MODES,
} from '@intafaced/contracts/trade-limit-procedures';

export type DailyLossView = z.output<typeof dailyLossViewSchema>;
export type DailyLossMode = (typeof DAILY_LOSS_MODES)[number];
export type DailyLossTerms = NonNullable<DailyLossView['active']>;
export type CountedDailyLoss = DailyLossView & { asset: string; today: NonNullable<DailyLossView['today']> };

export function counted(view: DailyLossView | null): CountedDailyLoss | null {
  if (!view || view.asset === null || view.today === null) return null;
  return { ...view, asset: view.asset, today: view.today };
}

export type RiskOverride = {
  dailyLoss?: Loadable<DailyLossView>;
  coolDown?: Loadable<CoolDownView>;
  tradeLimit?: Loadable<TradeLimitView>;
};

const RiskOverrideContext = createContext<RiskOverride | null>(null);

const EMPTY_RISK: RiskOverride = {
  dailyLoss: { status: 'empty' },
  coolDown: { status: 'empty' },
  tradeLimit: { status: 'empty' },
};

export function TestRiskProvider({ value = EMPTY_RISK, children }: { value?: RiskOverride; children: ReactNode }) {
  return createElement(RiskOverrideContext.Provider, { value }, children);
}

const IDLE_LIMIT_INTERVAL = 60_000;
const ACTIVE_LIMIT_INTERVAL = 5_000;
const NOOP_POLL = { start() {}, stop() {} };

interface RiskRefreshSlot {
  inflight: boolean;
  queued: boolean;
  scheduled: boolean;
}

const riskSlots = new WeakMap<Poller, Map<string, RiskRefreshSlot>>();

function slotFor(poller: Poller, key: string): RiskRefreshSlot {
  let byKey = riskSlots.get(poller);
  if (!byKey) {
    byKey = new Map();
    riskSlots.set(poller, byKey);
  }
  let slot = byKey.get(key);
  if (!slot) {
    slot = { inflight: false, queued: false, scheduled: false };
    byKey.set(key, slot);
  }
  return slot;
}

function trackRiskFetch<T>(poller: Poller, key: string, fetcher: Fetcher<T>): Fetcher<T> {
  return async (signal) => {
    const slot = slotFor(poller, key);
    slot.inflight = true;
    try {
      return await fetcher(signal);
    } finally {
      slot.inflight = false;
      if (slot.queued) {
        slot.queued = false;
        requestRiskRefresh(poller, key);
      }
    }
  };
}

function requestRiskRefresh(poller: Poller, key: string): void {
  const slot = slotFor(poller, key);
  if (slot.inflight) {
    slot.queued = true;
    return;
  }
  if (slot.scheduled) return;
  slot.scheduled = true;
  queueMicrotask(() => {
    slot.scheduled = false;
    if (slot.inflight) {
      slot.queued = true;
      return;
    }
    poller.refresh(key);
  });
}

interface RiskPollBinding {
  readonly poller: Poller;
  readonly key: string | null;
  readonly owner: string | null;
  readonly fetcher: Fetcher<unknown> | null;
  readonly active: boolean;
}

function useRiskPolling({ poller, key, owner, fetcher, active }: RiskPollBinding) {
  const lower = owner?.toLowerCase() ?? null;
  useRunning(
    useMemo(() => {
      if (!key || !lower || !fetcher) return NOOP_POLL;
      let stopMoves: (() => void) | null = null;
      let stopSettled: (() => void) | null = null;
      let stopReview: (() => void) | null = null;
      let stopFast: (() => void) | null = null;
      return {
        start() {
          const refresh = (movedOwner: string) => {
            if (movedOwner.toLowerCase() === lower) requestRiskRefresh(poller, key);
          };
          stopMoves = watchAccountMoves((movedOwner, part) => {
            if (part === 'fills' || part === 'orders') refresh(movedOwner);
          });
          stopSettled = watchOrderSettled(refresh);
          stopReview = watchOrderReview(refresh);
          if (active) stopFast = poller.source(key, fetcher, { intervalMs: ACTIVE_LIMIT_INTERVAL }).subscribe(() => undefined);
        },
        stop() {
          stopMoves?.();
          stopSettled?.();
          stopReview?.();
          stopFast?.();
          stopMoves = null;
          stopSettled = null;
          stopReview = null;
          stopFast = null;
        },
      };
    }, [poller, key, lower, fetcher, active]),
  );
}

const hasActiveRule = (view: Loadable<{ active: unknown; pending?: unknown }>): boolean =>
  view.status === 'ready' && (view.data.active !== null || (view.data.pending ?? null) !== null);

const viewKey = (userId: string, owner: string) => `trade-daily-loss:${userId}:${owner.toLowerCase()}`;

export function useDailyLoss(owner: string | null, { terms = false }: { terms?: boolean } = {}): Loadable<DailyLossView> {
  const override = useContext(RiskOverrideContext);
  const env = useDataEnv();
  const binding = useMemo(() => {
    if (override?.dailyLoss) return { key: null, fetcher: null, source: constantSource<DailyLossView>(override.dailyLoss) };
    if (!owner) return { key: null, fetcher: null, source: constantSource<DailyLossView>({ status: 'empty' }) };
    if (!env.userId)
      return { key: null, fetcher: null, source: constantSource<DailyLossView>({ status: 'refused', code: 'auth.required' }) };
    const key = `${viewKey(env.userId, owner)}${terms ? ':terms' : ''}`;
    const fetcher = trackRiskFetch<DailyLossView>(env.poller, key, (signal) =>
      env.api.call(DAILY_LOSS_GET, terms ? { owner, terms } : { owner }, { signal }),
    );
    return { key, fetcher, source: env.poller.source<DailyLossView>(key, fetcher, { intervalMs: IDLE_LIMIT_INTERVAL }) };
  }, [env, owner, terms, override?.dailyLoss]);
  const view = useSource(binding.source);
  useRiskPolling({ poller: env.poller, key: binding.key, owner, fetcher: binding.fetcher, active: hasActiveRule(view) });
  return view;
}

export type DailyLossChange = { kind: 'set'; mode: DailyLossMode; limit: string } | { kind: 'off' };

export function useSaveDailyLoss(owner: string | null) {
  const env = useDataEnv();
  return async (change: DailyLossChange): Promise<ApiResult<DailyLossView>> => {
    if (!owner) return { ok: false, reason: 'error', code: 'trade.daily_loss_request_invalid', message: 'Connect your wallet first.' };
    const answer =
      change.kind === 'off'
        ? await env.api.call(DAILY_LOSS_OFF, { owner })
        : await env.api.call(DAILY_LOSS_SET, { owner, limit: change.limit, mode: change.mode });
    if (env.userId) {
      env.poller.refresh(viewKey(env.userId, owner));
      env.poller.refresh(`${viewKey(env.userId, owner)}:terms`);
    }
    return answer;
  };
}

export function advisoryReached(view: CountedDailyLoss | null): DailyLossTerms | null {
  if (!view || !view.active || view.active.mode !== 'advisory') return null;
  return view.today.reached || view.today.loss === null ? view.active : null;
}

export type CoolDownView = z.output<typeof coolDownViewSchema>;
export type CoolDownMode = (typeof COOL_DOWN_MODES)[number];
export type CoolDownTerms = NonNullable<CoolDownView['active']>;

const coolKey = (userId: string, owner: string) => `trade-cool-down:${userId}:${owner.toLowerCase()}`;

export function useCoolDown(owner: string | null): Loadable<CoolDownView> {
  const override = useContext(RiskOverrideContext);
  const env = useDataEnv();
  const binding = useMemo(() => {
    if (override?.coolDown) return { key: null, fetcher: null, source: constantSource<CoolDownView>(override.coolDown) };
    if (!owner) return { key: null, fetcher: null, source: constantSource<CoolDownView>({ status: 'empty' }) };
    if (!env.userId)
      return { key: null, fetcher: null, source: constantSource<CoolDownView>({ status: 'refused', code: 'auth.required' }) };
    const key = coolKey(env.userId, owner);
    const fetcher = trackRiskFetch<CoolDownView>(env.poller, key, (signal) => env.api.call(COOL_DOWN_GET, { owner }, { signal }));
    return { key, fetcher, source: env.poller.source<CoolDownView>(key, fetcher, { intervalMs: IDLE_LIMIT_INTERVAL }) };
  }, [env, owner, override?.coolDown]);
  const view = useSource(binding.source);
  useRiskPolling({ poller: env.poller, key: binding.key, owner, fetcher: binding.fetcher, active: hasActiveRule(view) });
  return view;
}

export type CoolDownChange = { kind: 'set'; mode: CoolDownMode; minutes: number } | { kind: 'off' };

export function useSaveCoolDown(owner: string) {
  const env = useDataEnv();
  return async (change: CoolDownChange): Promise<ApiResult<CoolDownView>> => {
    const answer =
      change.kind === 'off'
        ? await env.api.call(COOL_DOWN_OFF, { owner })
        : await env.api.call(COOL_DOWN_SET, { owner, minutes: change.minutes, mode: change.mode });
    if (env.userId) env.poller.refresh(coolKey(env.userId, owner));
    return answer;
  };
}

export function coolDownWarns(view: CoolDownView | null): CoolDownView | null {
  return view?.active?.mode === 'advisory' && view.cooling !== null ? view : null;
}

export function coolDownRefusal(code: string | undefined): boolean {
  return code === 'trade.cool_down_active' || code === 'trade.cool_down_unreadable';
}

export type TradeLimitView = z.output<typeof tradeLimitViewSchema>;
export type TradeLimitMode = (typeof TRADE_LIMIT_MODES)[number];
export type TradeLimitTerms = NonNullable<TradeLimitView['active']>;

const tradeLimitKey = (userId: string, owner: string) => `trade-limit:${userId}:${owner.toLowerCase()}`;

export function useTradeLimit(owner: string | null): Loadable<TradeLimitView> {
  const override = useContext(RiskOverrideContext);
  const env = useDataEnv();
  const binding = useMemo(() => {
    if (override?.tradeLimit) return { key: null, fetcher: null, source: constantSource<TradeLimitView>(override.tradeLimit) };
    if (!owner) return { key: null, fetcher: null, source: constantSource<TradeLimitView>({ status: 'empty' }) };
    if (!env.userId)
      return { key: null, fetcher: null, source: constantSource<TradeLimitView>({ status: 'refused', code: 'auth.required' }) };
    const key = tradeLimitKey(env.userId, owner);
    const fetcher = trackRiskFetch<TradeLimitView>(env.poller, key, (signal) => env.api.call(TRADE_LIMIT_GET, { owner }, { signal }));
    return { key, fetcher, source: env.poller.source<TradeLimitView>(key, fetcher, { intervalMs: IDLE_LIMIT_INTERVAL }) };
  }, [env, owner, override?.tradeLimit]);
  const view = useSource(binding.source);
  useRiskPolling({ poller: env.poller, key: binding.key, owner, fetcher: binding.fetcher, active: hasActiveRule(view) });
  return view;
}

export type TradeLimitChange = { kind: 'set'; mode: TradeLimitMode; perHour: number | null; perDay: number | null } | { kind: 'off' };

export function useSaveTradeLimit(owner: string) {
  const env = useDataEnv();
  return async (change: TradeLimitChange): Promise<ApiResult<TradeLimitView>> => {
    const answer =
      change.kind === 'off'
        ? await env.api.call(TRADE_LIMIT_OFF, { owner })
        : await env.api.call(TRADE_LIMIT_SET, { owner, perHour: change.perHour, perDay: change.perDay, mode: change.mode });
    if (env.userId) env.poller.refresh(tradeLimitKey(env.userId, owner));
    return answer;
  };
}

export function tradeLimitWarns(view: TradeLimitView | null): TradeLimitView | null {
  return view?.active?.mode === 'advisory' && view.counted?.reached ? view : null;
}

export function tradeLimitRefusal(code: string | undefined): boolean {
  return code === 'trade.trade_limit_reached' || code === 'trade.trade_limit_unreadable';
}
