import { WAIT_FRAME_MS, type AlertWait, type WaitPlan } from '@intafaced/contracts/alert-wait';
import { useToastIfAny } from '@intafaced/ui/lit';
import { useLocation, navigate } from '../../../../app/location';
import { num } from '../../../../data/figures';
import { askDesk, type DeskAsk } from '../../../../shared/desk-ask';
import { useWhenSet } from '../../../../shared/outside';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { useSession } from '../../../session';
import { answerWait, listAlerts, type PriceAlert } from '../../../notifications';
import { useVenueRead } from '../../venue/shared-read';
import { useDeskAlertsOf } from './desk-alerts-read';
import { waitsCopy } from './waits-copy';

export type WaitRow = PriceAlert & { wait: AlertWait };
const isWait = (row: PriceAlert): row is WaitRow => Boolean(row.wait);

/** A question nobody answered stays in the orders list for a day. */
const ASKS_FOR_MS = 86_400_000;
const LATE_MS = 2 * 60_000;
const OLD_NEWS_MS = 5 * 60_000;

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
export function behindSince({ wait, checkedAt, updatedAt, createdAt }: WaitRow, now: number): string | null {
  const looked = checkedAt ?? updatedAt ?? createdAt;
  const due = wait.frame === null ? now : Math.floor(now / WAIT_FRAME_MS[wait.frame]) * WAIT_FRAME_MS[wait.frame];
  return Date.parse(looked) < due && now - Math.max(Date.parse(looked), wait.frame === null ? 0 : due) > LATE_MS ? looked : null;
}

/** Null: this desk's ticket can't take over its stop or its target, and without them it is another order. */
export function askOf(plan: WaitPlan): DeskAsk | null {
  if (plan.do === 'close') return { kind: 'close', symbol: plan.symbol, side: plan.side, percent: plan.percent };
  if (plan.do === 'stop') return { kind: 'stop', symbol: plan.symbol, side: plan.side, price: plan.price };
  if (plan.stop || plan.target || 'risk' in plan) return null;
  const { do: _, ...order } = plan;
  return { kind: 'order', ...order };
}

export function useWaits() {
  const { api, userId } = useSession();
  return useDeskAlertsOf(api, userId).data?.items ?? [];
}

/** Opens the one review for an order whose moment came. It never sends anything: the person confirms there, or not. */
export function useOpenWait(owner: string | null): (row: PriceAlert | undefined) => void {
  const { t } = waitsCopy.useCopy();
  const { timeZone } = usePreferences();
  const toast = useToastIfAny();
  const say = (title: string) => void toast?.add({ title });
  return (row) => {
    if (!row || !isWait(row)) return say(t('Not found'));
    const { fired, plan, owner: writtenFor } = row.wait;
    if (!fired) return say(t(row.status === 'active' ? 'Still waiting' : 'Not found'));
    if (writtenFor && owner?.toLowerCase() !== writtenFor)
      return say(t('Other account', { address: `${writtenFor.slice(0, 6)}…${writtenFor.slice(-4)}` }));
    const ask = askOf(plan);
    if (!ask) return say(t('With its stop'));
    if (Date.now() - Date.parse(fired.at) > OLD_NEWS_MS)
      say(t('A while ago', { when: stamp(fired.at, timeZone), price: num.price(fired.price) }));
    askDesk({ ...ask, wait: row.id });
  };
}

/** Says that the review of a waiting order was read, so it stops asking. Before that a failed read would lose the order. */
export function useWaitReviewed(): (wait: string | undefined) => void {
  const { api } = useSession();
  return (wait) => {
    if (wait) void answerWait(api, wait, 'opened');
  };
}

const READ_AGAIN_MS = 2_000;

/** A message opens the desk with the waiting order in its address. It stays there until it was read: the session can still be on its way back. */
export function useWaitInAddress(owner: string | null): void {
  const { api, userId, restoring, restoreFailed } = useSession();
  const { t } = waitsCopy.useCopy();
  const toast = useToastIfAny();
  const open = useOpenWait(owner);
  const here = useLocation();
  const asked = new URLSearchParams(here.split('?')[1] ?? '').get('wait');
  const key = owner && userId && asked ? `wait-asked:${userId}:${asked}` : null;
  const read = useVenueRead((signal) => listAlerts(api, signal), key, READ_AGAIN_MS);
  useWhenSet(read.data, ({ items }) => {
    const { pathname, search, hash } = window.location;
    const kept = new URLSearchParams(search);
    kept.delete('wait');
    navigate(`${pathname}${kept.size ? `?${kept}` : ''}${hash}`, true);
    open(items.find((row) => row.id === asked));
  });
  useWhenSet(read.failure ? asked : null, () => void toast?.add({ title: t('Not read') }));
  useWhenSet(userId === null && !restoring && !restoreFailed ? asked : null, () => void toast?.add({ title: t('Signed out') }));
}
