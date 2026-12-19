import { useState } from 'react';
import { formatAmount } from '../../../../shared/money';
import type { createToolApi } from '../../tool-api';
import { dec, divDown, mulDown } from '../buy/trade-math';

export type Tools = ReturnType<typeof createToolApi>;
export type LimitRow = Extract<Awaited<ReturnType<Tools['convertLimits']>>, { ok: true }>['data'][number];
export type LimitRequest = Parameters<Tools['convertLimitPlace']>[0];
export type LimitAsk = { request: LimitRequest; from: string; to: string };
export type LimitReview = { ask: LimitAsk; priceNow: string; readAt: string };
export type Unanswered = { ask: LimitAsk; at: number };

const LEDGER_POST_IN_FLIGHT_MS = 7 * 60_000;
const unansweredOf = new Map<string, Unanswered>();

export function useUnanswered(userId: string): [Unanswered | null, (next: Unanswered | null) => void] {
  const [held, setHeld] = useState(() => unansweredOf.get(userId) ?? null);
  return [
    held,
    (next) => {
      if (next) unansweredOf.set(userId, next);
      else unansweredOf.delete(userId);
      setHeld(next);
    },
  ];
}

export const canStillArrive = (held: Unanswered, readAt: number): boolean => readAt - held.at <= LEDGER_POST_IN_FLIGHT_MS;

export const namedIn = (rows: readonly LimitRow[] | null, { ask }: Unanswered): LimitRow | null =>
  rows?.find((row) => row.clientLimitId === ask.request.clientLimitId && row.status !== 'placing') ?? null;

export function rateMet({ ask, priceNow }: LimitReview): boolean {
  const price = dec(priceNow);
  const target = dec(ask.request.targetRate);
  if (price === null || target === null) return false;
  return ask.request.side === 'buy' ? price <= target : price >= target;
}

export function getsAtLeast({ request }: LimitAsk): string | null {
  const amount = dec(request.amount);
  const target = dec(request.targetRate);
  if (amount === null || target === null || target <= 0n) return null;
  const least = request.side === 'buy' ? divDown(amount, target) : mulDown(amount, target);
  return least === null ? null : formatAmount(least);
}
