import { useMemo } from 'react';
import type { z } from 'zod';
import { useDataEnv, useSource, type Loadable } from '../../../data';
import { constantSource } from '../../../data/source';
import type { ApiResult } from '../../../shared/api';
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

const DAILY_LOSS_INTERVAL = 5_000;

const viewKey = (userId: string, owner: string) => `trade-daily-loss:${userId}:${owner.toLowerCase()}`;

export function useDailyLoss(owner: string | null, { terms = false }: { terms?: boolean } = {}): Loadable<DailyLossView> {
  const env = useDataEnv();
  return useSource(
    useMemo(() => {
      if (!owner) return constantSource<DailyLossView>({ status: 'empty' });
      if (!env.userId) return constantSource<DailyLossView>({ status: 'refused', code: 'auth.required' });
      return env.poller.source<DailyLossView>(
        `${viewKey(env.userId, owner)}${terms ? ':terms' : ''}`,
        (signal) => env.api.call(DAILY_LOSS_GET, terms ? { owner, terms } : { owner }, { signal }),
        { intervalMs: DAILY_LOSS_INTERVAL },
      );
    }, [env, owner, terms]),
  );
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

// "Cool down after a loss" (J-derivatives-35 #7), svc-trade's `trade.coolDown` record on the person's venue account.

export type CoolDownView = z.output<typeof coolDownViewSchema>;
export type CoolDownMode = (typeof COOL_DOWN_MODES)[number];
export type CoolDownTerms = NonNullable<CoolDownView['active']>;

const coolKey = (userId: string, owner: string) => `trade-cool-down:${userId}:${owner.toLowerCase()}`;

export function useCoolDown(owner: string | null): Loadable<CoolDownView> {
  const env = useDataEnv();
  return useSource(
    useMemo(() => {
      if (!owner) return constantSource<CoolDownView>({ status: 'empty' });
      if (!env.userId) return constantSource<CoolDownView>({ status: 'refused', code: 'auth.required' });
      return env.poller.source<CoolDownView>(coolKey(env.userId, owner), (signal) => env.api.call(COOL_DOWN_GET, { owner }, { signal }), {
        intervalMs: DAILY_LOSS_INTERVAL,
      });
    }, [env, owner]),
  );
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

/** A "Warn me" cool-down running now: an opening order asks a confirm naming it. */
export function coolDownWarns(view: CoolDownView | null): CoolDownView | null {
  return view?.active?.mode === 'advisory' && view.cooling !== null ? view : null;
}

export function coolDownRefusal(code: string | undefined): boolean {
  return code === 'trade.cool_down_active' || code === 'trade.cool_down_unreadable';
}

// "Trade limit" (J-derivatives-35 #8), svc-trade's `trade.tradeLimit` record on the person's venue account.

export type TradeLimitView = z.output<typeof tradeLimitViewSchema>;
export type TradeLimitMode = (typeof TRADE_LIMIT_MODES)[number];
export type TradeLimitTerms = NonNullable<TradeLimitView['active']>;

const tradeLimitKey = (userId: string, owner: string) => `trade-limit:${userId}:${owner.toLowerCase()}`;

export function useTradeLimit(owner: string | null): Loadable<TradeLimitView> {
  const env = useDataEnv();
  return useSource(
    useMemo(() => {
      if (!owner) return constantSource<TradeLimitView>({ status: 'empty' });
      if (!env.userId) return constantSource<TradeLimitView>({ status: 'refused', code: 'auth.required' });
      return env.poller.source<TradeLimitView>(
        tradeLimitKey(env.userId, owner),
        (signal) => env.api.call(TRADE_LIMIT_GET, { owner }, { signal }),
        { intervalMs: DAILY_LOSS_INTERVAL },
      );
    }, [env, owner]),
  );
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

/** A "Warn me" trade limit one more opening order would pass: the order asks a confirm naming it. */
export function tradeLimitWarns(view: TradeLimitView | null): TradeLimitView | null {
  return view?.active?.mode === 'advisory' && view.counted?.reached ? view : null;
}

export function tradeLimitRefusal(code: string | undefined): boolean {
  return code === 'trade.trade_limit_reached' || code === 'trade.trade_limit_unreadable';
}
