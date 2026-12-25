import { WAIT_FRAME_MS, type AlertWait } from '@intafaced/contracts/alert-wait';
import { ownTryOf, type PriceAlert, type WaitTry } from '../../../notifications/plain';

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

/**
 * The order as it stands. Our service can count it as taken by a try from here that sent nothing, because an answer got lost: then nobody
 * answered it, and our service hears so as soon as it can.
 */
export function asItStands(row: WaitRow, tries: readonly WaitTry[]): { row: WaitRow; unsure: WaitTry | null } {
  const own = ownTryOf(tries, row.wait);
  // One that is on its way was answered, like any other. Without its answer nobody knows.
  if (own?.is !== 'unsent') return { row, unsure: own?.is === 'lost' ? own : null };
  const { answer: _answer, by: _by, ...wait } = row.wait;
  return { row: { ...row, wait }, unsure: null };
}

const STATES: readonly WaitState[] = ['unsure', 'asks', 'waiting', 'stopped'];
export const shownWaits = (
  rows: readonly PriceAlert[],
  now: number,
  tries: readonly WaitTry[],
): { row: WaitRow; state: WaitState; unsure: WaitTry | null }[] =>
  rows
    .filter(isWait)
    .flatMap((kept) => {
      const { row, unsure } = asItStands(kept, tries);
      const state = unsure ? 'unsure' : waitState(row, now);
      return state ? [{ row, state, unsure }] : [];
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
