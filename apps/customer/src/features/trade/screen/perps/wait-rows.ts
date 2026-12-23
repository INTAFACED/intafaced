import { WAIT_FRAME_MS, type AlertWait } from '@intafaced/contracts/alert-wait';
import type { PriceAlert } from '../../../notifications';

/** What state a waiting order is in, for whichever screen lists it. Nothing here draws. */
export type WaitRow = PriceAlert & { wait: AlertWait };
export const isWait = (row: PriceAlert): row is WaitRow => Boolean(row.wait);

/** A question nobody answered stays in the orders list for a day. */
const ASKS_FOR_MS = 86_400_000;
const LATE_MS = 2 * 60_000;

export type WaitState = 'waiting' | 'stopped' | 'asks';
export function waitState({ status, wait }: WaitRow, now: number): WaitState | null {
  if (wait.fired) return !wait.answer && now - Date.parse(wait.fired.at) < ASKS_FOR_MS ? 'asks' : null;
  return status === 'active' ? 'waiting' : status === 'stopped' ? 'stopped' : null;
}

const STATES: readonly WaitState[] = ['asks', 'waiting', 'stopped'];
export const shownWaits = (rows: readonly PriceAlert[], now: number): { row: WaitRow; state: WaitState }[] =>
  rows
    .filter(isWait)
    .flatMap((row) => {
      const state = waitState(row, now);
      return state ? [{ row, state }] : [];
    })
    .sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || Date.parse(b.row.createdAt) - Date.parse(a.row.createdAt));

/** When the candle that decides next closes; null when none closes before the order stops waiting. */
export function decidesAt({ wait, expiresAt }: WaitRow, now: number): number | null {
  if (wait.frame === null) return null;
  const next = (Math.floor(now / WAIT_FRAME_MS[wait.frame]) + 1) * WAIT_FRAME_MS[wait.frame];
  return expiresAt && next > Date.parse(expiresAt) ? null : next;
}

/** Since when nobody looked, once that is longer than a look ever takes. A candle needs its look only after it has closed. */
export function behindSince(
  { wait, checkedAt, updatedAt, createdAt }: Pick<PriceAlert, 'wait' | 'checkedAt' | 'updatedAt' | 'createdAt'>,
  now: number,
): string | null {
  const looked = checkedAt ?? updatedAt ?? createdAt;
  const candle = wait?.frame ? WAIT_FRAME_MS[wait.frame] : null;
  const due = candle === null ? now : Math.floor(now / candle) * candle;
  return Date.parse(looked) < due && now - Math.max(Date.parse(looked), candle === null ? 0 : due) > LATE_MS ? looked : null;
}
