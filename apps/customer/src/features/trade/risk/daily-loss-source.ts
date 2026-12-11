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
