import { WAIT_FRAME_MS, type AlertWait } from '@intafaced/contracts/alert-wait';
import { WATCH_FRAME_MS } from '@intafaced/contracts/alert-watch';
import { type PriceAlert } from '../../../notifications/plain';

/** What state a waiting order is in, for whichever screen lists it. Nothing here draws. */
export type WaitRow = PriceAlert & { wait: AlertWait };
export const isWait = (row: PriceAlert): row is WaitRow => Boolean(row.wait);

/** A question nobody answered stays in the orders list for a day. */
const ASKS_FOR_MS = 86_400_000;
const LATE_MS = 2 * 60_000;

/** `unsure`: the person said yes here and no answer came, so nobody knows yet whether it went out. */
export type WaitState = 'waiting' | 'stopped' | 'asks' | 'unsure';
export function waitState({ status, wait }: WaitRow, now: number): WaitState | null {
  // It ended when we changed exchange, and the person got a message that says so.
  if (wait.moved) return null;
  if (wait.fired) return !wait.answer && now - Date.parse(wait.fired.at) < ASKS_FOR_MS ? 'asks' : null;
  return status === 'active' ? 'waiting' : status === 'stopped' ? 'stopped' : null;
}

/** When the candle that decides next closes; null when none closes before the order stops waiting. */
export function decidesAt({ wait, watch, expiresAt }: WaitRow, now: number): number | null {
  const candle = wait.frame ? WAIT_FRAME_MS[wait.frame] : watch?.on === 'close' && watch.frame ? WATCH_FRAME_MS[watch.frame] : null;
  if (candle === null) return null;
  const next = (Math.floor(now / candle) + 1) * candle;
  return expiresAt && next > Date.parse(expiresAt) ? null : next;
}

/** Since when nobody looked, once that is longer than a look ever takes. A candle needs its look only after it has closed. */
export function behindSince(
  { wait, watch, checkedAt, updatedAt, createdAt }: Pick<PriceAlert, 'wait' | 'watch' | 'checkedAt' | 'updatedAt' | 'createdAt'>,
  now: number,
): string | null {
  const looked = checkedAt ?? updatedAt ?? createdAt;
  const candle = wait?.frame ? WAIT_FRAME_MS[wait.frame] : watch?.on === 'close' && watch.frame ? WATCH_FRAME_MS[watch.frame] : null;
  const due = candle === null ? now : Math.floor(now / candle) * candle;
  return Date.parse(looked) < due && now - Math.max(Date.parse(looked), candle === null ? 0 : due) > LATE_MS ? looked : null;
}
