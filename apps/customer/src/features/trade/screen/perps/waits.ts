import { useRef } from 'react';
import type { WaitPlan } from '@intafaced/contracts/alert-wait';
import { useToastIfAny } from '@intafaced/ui/lit';
import { useLocation, navigate } from '../../../../app/location';
import { num } from '../../../../data/figures';
import { askedNow } from '../../../../shared/asked-now';
import { askDesk, type DeskAsk } from '../../../../shared/desk-ask';
import { useWhenSet } from '../../../../shared/outside';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { useSession } from '../../../session';
import { listAlerts, type PriceAlert, waitReviewOpens } from '../../../notifications';
import { useVenueRead } from '../../venue/shared-read';
import { waitedOrder, type WaitInReview } from '../../venue/waited-order';
import { useDeskAlertsOf } from './desk-alerts-read';
import { isWait } from './wait-rows';
import { waitsCopy } from './waits-copy';

const OLD_NEWS_MS = 5 * 60_000;

/** Null: this desk's ticket can't take over its stop or its target, and without them it is another order. */
export function askOf(plan: WaitPlan): DeskAsk | null {
  if (plan.do === 'close') return { kind: 'close', symbol: plan.symbol, side: plan.side, percent: plan.percent };
  if (plan.do === 'stop') return { kind: 'stop', symbol: plan.symbol, side: plan.side, price: plan.price };
  if (plan.stop || plan.target || 'risk' in plan) return null;
  const { do: _do, stop: _stop, target: _target, ...order } = plan;
  return { kind: 'order', ...order };
}

export function useWaits() {
  const { api, userId } = useSession();
  return useDeskAlertsOf(api, userId).data?.items ?? [];
}

/** Opens the one review for an order whose moment came, as our service has it now. It never sends anything: the person confirms there, or not. */
function useOpenRead(owner: string | null): (row: PriceAlert | undefined) => void {
  const { t } = waitsCopy.useCopy();
  const { timeZone } = usePreferences();
  const toast = useToastIfAny();
  const say = (title: string) => void toast?.add({ title });
  return (row) => {
    if (!row || !isWait(row)) return say(t('Not found'));
    const { fired, answer, plan, owner: writtenFor } = row.wait;
    if (!fired) return say(t(row.status === 'active' ? 'Still waiting' : 'Not found'));
    if (answer) {
      waitReviewOpens(row.id);
      return say(t('Answered before'));
    }
    if (writtenFor && owner?.toLowerCase() !== writtenFor)
      return say(t('Other account', { address: `${writtenFor.slice(0, 6)}…${writtenFor.slice(-4)}` }));
    const ask = askOf(plan);
    if (!ask) return say(t('With its stop'));
    if (Date.now() - Date.parse(fired.at) > OLD_NEWS_MS)
      say(t('A while ago', { when: stamp(fired.at, timeZone), price: num.price(fired.price) }));
    waitReviewOpens(row.id);
    askDesk({ ...ask, wait: row.id });
  };
}

/** The list on the screen can be half a minute old, and another tab or device may have sent this order since. So it is read again first. */
export function useOpenWait(owner: string | null): (id: string) => Promise<void> {
  const { api } = useSession();
  const { t } = waitsCopy.useCopy();
  const toast = useToastIfAny();
  const open = useOpenRead(owner);
  return async (id) => {
    const wanted = askedNow();
    const read = await listAlerts(api);
    if (!wanted()) return;
    if (read.ok) open(read.data.items.find((row) => row.id === id));
    else toast?.add({ title: t('Not read now') });
  };
}

/** What the one review needs for an order that waited. Undefined for any other. */
export function useWaitInReview(): (id: string | undefined) => WaitInReview | undefined {
  const { api } = useSession();
  const { t } = waitsCopy.useCopy();
  const toast = useToastIfAny();
  return (id) => {
    if (id === undefined) return undefined;
    const waited = waitedOrder(api, id, t);
    return {
      ...waited,
      left: () => {
        if (waited.asks()) toast?.add({ title: t('Still asks') });
      },
    };
  };
}

const READ_AGAIN_MS = 2_000;

/** A message opens the desk with the waiting order in its address. It stays there until it was read: the session can still be on its way back. */
export function useWaitInAddress(owner: string | null): void {
  const { api, userId, restoring, restoreFailed } = useSession();
  const { t } = waitsCopy.useCopy();
  const toast = useToastIfAny();
  const open = useOpenRead(owner);
  const here = useLocation();
  const asked = new URLSearchParams(here.split('?')[1] ?? '').get('wait');
  const key = owner && userId && asked ? `wait-asked:${userId}:${asked}` : null;
  const read = useVenueRead((signal) => listAlerts(api, signal), key, READ_AGAIN_MS);
  const wanted = useRef<() => boolean>(() => true);
  useWhenSet(asked, () => {
    wanted.current = askedNow();
  });
  useWhenSet(read.data, ({ items }) => {
    const { pathname, search, hash } = window.location;
    const kept = new URLSearchParams(search);
    kept.delete('wait');
    navigate(`${pathname}${kept.size ? `?${kept}` : ''}${hash}`, true);
    if (wanted.current()) open(items.find((row) => row.id === asked));
  });
  useWhenSet(read.failure ? asked : null, () => void toast?.add({ title: t('Not read') }));
  useWhenSet(userId === null && !restoring && !restoreFailed ? asked : null, () => void toast?.add({ title: t('Signed out') }));
}
