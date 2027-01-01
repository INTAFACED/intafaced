/** The limit for 24 hours, where it lets less go than somebody has. The figure is then what can go now, and this stands under it. */
import { cmp, isZero, sub } from './dec.ts';
import { fromWhen, untilWhen } from './from-when.ts';
import { STOPPED } from './stopped.ts';
import type { Dec, Time } from '../plug.ts';
import type { PayNow } from '../plug/pay.ts';
import type { SpendNow } from '../plug/spend.ts';

export interface Limited {
  /** What there is, and what of it can go now. */
  readonly all: Dec;
  readonly now: Dec;
  /** When more of it can go, and how much more. Null: nobody can say. */
  readonly more: { readonly from: Time; readonly amount: Dec } | null;
}
/** `shown`: an amount as the screen writes it. */
export function limitSays({ all, now, more }: Limited, shown: (amount: Dec) => string, at = Date.now()): string {
  const isUsed = isZero(now),
    from = more && fromWhen(more.from, at),
    begins = `${shown(all)} is there in all. Your limit for 24 hours ${isUsed ? 'is used up' : 'keeps the rest'}`;
  if (more === null) return `${begins}${isUsed ? '' : ' for now'}.`;
  if (cmp(more.amount, sub(all, now)) < 0) return `${begins}. ${shown(more.amount)}${isUsed ? '' : ' more'} can go ${from}.`;
  return isUsed ? `${begins}. All of it can go ${from}.` : `${begins} ${untilWhen(more.from, at)}.`;
}
/**
 * What keeps some of it here now, in the same words on Money and in Pay: that they stopped payments, or their limit. Null: nothing does.
 * `day`: the wallet's own limit, which knows when more fits. Where Spending has one of its own, nobody says when.
 */
export function keepsSays(
  { now, today, stopped }: SpendNow,
  day: PayNow['today'] | undefined,
  shown: (amount: Dec) => string,
): string | null {
  if (today === undefined) return null;
  if (stopped)
    return `${shown(now)} is there in all. ${isZero(today) ? STOPPED : 'You stopped payments from your wallet, so only Spending pays.'}`;
  return limitSays({ all: now, now: today, more: day && shown(day.left) === shown(today) ? day.more : null }, shown);
}
