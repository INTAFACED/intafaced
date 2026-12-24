import { useMemo, useRef, useSyncExternalStore } from 'react';
import type { AlertWait } from '@intafaced/contracts/alert-wait';
import { useToastIfAny } from '@intafaced/ui/lit';
import { useLocation, navigate } from '../../../../app/location';
import { num } from '../../../../data/figures';
import { askedNow } from '../../../../shared/asked-now';
import { askDesk, type DeskAsk } from '../../../../shared/desk-ask';
import { useEventListener, useInterval, useWhenSet } from '../../../../shared/outside';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { useSession } from '../../../session';
import {
  heardOfWaits,
  inWaitTurn,
  listAlerts,
  type PriceAlert,
  waitReviewOpens,
  waitTries,
  type WaitTry,
  watchWaitTries,
} from '../../../notifications';
import { useVenueRead } from '../../venue/shared-read';
import { useVenueApi } from '../../venue/venue-words';
import { waitedOrder, type WaitInReview } from '../../venue/waited-order';
import { waitProofOf } from '../../venue/wait-proof';
import { findOutWaits } from '../../venue/waits-out';
import { closeNeverArrived } from '../futures/closes-asked';
import { isAttended, movesUnderWay } from '../futures/moves-under-way';
import { exitNeverArrived } from '../futures/unanswered-exits';
import { useDeskAlertsOf } from './desk-alerts-read';
import { asItStands, isWait } from './wait-rows';
import { waitsCopy } from './waits-copy';

const OLD_NEWS_MS = 5 * 60_000;

/** Null: this desk's ticket can't take over its stop or its target, and without them it is another order. */
export function askOf({ plan, held }: Pick<AlertWait, 'plan' | 'held'>): DeskAsk | null {
  if (plan.do === 'close')
    return { kind: 'close', symbol: plan.symbol, side: plan.side, percent: plan.percent, ...(held === null ? {} : { held }) };
  if (plan.do === 'stop') return { kind: 'stop', symbol: plan.symbol, side: plan.side, price: plan.price };
  if (plan.stop || plan.target || 'risk' in plan) return null;
  const { do: _do, stop: _stop, target: _target, ...order } = plan;
  return { kind: 'order', ...order };
}

export function useWaits() {
  const { api, userId } = useSession();
  return useDeskAlertsOf(api, userId).data?.items ?? [];
}

/** Tries from this browser that our service hasn't heard the end of. */
export function useWaitTries(): readonly WaitTry[] {
  const { userId } = useSession();
  const tries = useMemo(() => waitTries(userId ?? ''), [userId]);
  const text = useSyncExternalStore(watchWaitTries, tries.asText);
  return useMemo(() => (text ? tries.list() : []), [tries, text]);
}

const FIND_OUT_MS = 5_000;
/**
 * An order that left here without an answer isn't lost: once the connection is back, the desk finds out what became of it and says so.
 * `asksAgain` hears which one never arrived.
 */
export function useWaitsFoundOut(asksAgain: (id: string) => void): void {
  const { api, userId } = useSession();
  const venue = useVenueApi();
  const { t } = waitsCopy.useCopy();
  const toast = useToastIfAny();
  const { data: alerts, failure } = useDeskAlertsOf(api, userId);
  const asks = useWaitTries().some((one) => one.is !== 'unsent' && waitProofOf(one) !== null);
  const asking = useRef(false);
  const findOut = () => {
    // What it says names the order by its own sentence.
    if (!asks || userId === null || asking.current || (alerts === null && failure === null)) return;
    asking.current = true;
    const found: Parameters<typeof findOutWaits>[1] = ({ wait, name, arrived }) => {
      const moves = movesUnderWay.named(name);
      if (!arrived) {
        closeNeverArrived(name);
        exitNeverArrived(name);
        for (const { id } of moves) movesUnderWay.drop(id);
        asksAgain(wait.id);
      }
      // A stop that takes the place of another is only half of it: the desk says what became of both.
      if (arrived && moves.length > 0) return;
      const sentence = alerts?.items.find((row) => row.id === wait.id)?.wait?.sentence;
      toast?.add({
        title: t(arrived ? 'Went after all' : 'Never went'),
        ...(sentence ? { description: sentence } : {}),
        ...(arrived ? {} : { timeout: 0 }),
      });
    };
    void findOutWaits({ api, venue, userId, isOnItsWay: (name) => isAttended('sends', [name]) }, found).finally(() => {
      asking.current = false;
    });
  };
  useInterval(findOut, asks ? FIND_OUT_MS : null);
  useWhenSet(asks && (alerts ?? failure) !== null ? asks : null, findOut);
  useEventListener(typeof window === 'undefined' ? null : window, 'online', findOut);
  useWhenSet(alerts, ({ items }) => {
    if (userId !== null) heardOfWaits(api, userId, items);
  });
}

/** Opens the one review for an order whose moment came, as our service has it now. It never sends anything: the person confirms there, or not. */
function useOpenRead(owner: string | null): (row: PriceAlert | undefined) => void {
  const { userId } = useSession();
  const { t } = waitsCopy.useCopy();
  const { timeZone } = usePreferences();
  const toast = useToastIfAny();
  const say = (title: string) => void toast?.add({ title });
  return (kept) => {
    if (!kept || !isWait(kept)) return say(t('Not found'));
    const { row, unsure } = asItStands(kept, waitTries(userId ?? '').list());
    if (unsure) return say(t('Went unsure'));
    const { fired, answer, moved, owner: writtenFor } = row.wait;
    if (moved) return say(t('Other exchange'));
    if (!fired) return say(t(row.status === 'active' ? 'Still waiting' : 'Not found'));
    if (answer) {
      waitReviewOpens(row.id);
      return say(t('Answered before'));
    }
    if (writtenFor && owner?.toLowerCase() !== writtenFor)
      return say(t('Other account', { address: `${writtenFor.slice(0, 6)}…${writtenFor.slice(-4)}` }));
    const ask = askOf(row.wait);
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

const TURN_MS = 20_000;

/** What the one review needs for an order that waited. Undefined for any other. */
export function useWaitInReview(owner: string | null): (id: string | undefined) => WaitInReview | undefined {
  const { api, userId } = useSession();
  const { t } = waitsCopy.useCopy();
  const toast = useToastIfAny();
  return (id) => {
    if (id === undefined) return undefined;
    const waited = waitedOrder({ api, userId: userId ?? '', owner: owner ?? '', say: t }, id);
    /** Another window can be sending it right now, or another device can have sent it. So our service says it, and not this page. */
    const standsAs = async () => {
      const read = await inWaitTurn(id, () => listAlerts(api), AbortSignal.timeout(TURN_MS)).catch(() => null);
      if (!read?.ok) return 'Asks unread';
      const kept = read.data.items.find((row) => row.id === id);
      if (!kept || !isWait(kept)) return 'Not found';
      const { row, unsure } = asItStands(kept, waitTries(userId ?? '').list());
      if (unsure) return 'Went unsure';
      return row.wait.moved ? 'Other exchange' : row.wait.answer ? 'Answered before' : 'Still asks';
    };
    return {
      ...waited,
      left: () => {
        if (waited.asks()) void standsAs().then((words) => toast?.add({ title: t(words) }));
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
