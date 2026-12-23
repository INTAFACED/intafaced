import { useMemo, useRef } from 'react';
import { useToast } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { pageShown, useEventListener, useInterval, usePageShown, useWhenSet } from '../../../shared/outside';
import { currentPreferences } from '../../../shared/preferences';
import { ALERT_SOUNDS, playTone } from '../../../shared/tone';
import { navigate } from '../../../app/location';
import { useDataEnv, useSource } from './data';
import { announceChange, answerWait, listNotifications, markRead, WAITS_CHANGED, type Notification } from './notify-api';
import { bodyInZone, linkFor } from './notify-view';
import { alertPopupsCopy } from './alert-popups-copy';
import {
  ALERT_FIRED_HERE,
  ALERT_POPUP_HIDDEN_MS,
  ALERT_POPUP_INTERVAL_MS,
  ALERT_POPUP_SHOW_MS,
  anotherTabShows,
  claimPopup,
  firedWhileAway,
  isFiredAlert,
  isWaitNotice,
  markLooked,
  popupCandidates,
  waitNotices,
  withThousands,
} from './alert-popups';

const NAMED_AWAY = 3;

export function AlertPopups() {
  const env = useDataEnv();
  return env.userId ? <FiredAlertWatch key={env.userId} userId={env.userId} /> : null;
}

interface Look {
  fired: Notification[];
  waits: Notification[];
  lookedAt: number | null;
}

function FiredAlertWatch({ userId }: { userId: string }) {
  const { t } = alertPopupsCopy.useCopy();
  const env = useDataEnv();
  const toast = useToast();
  const desktop = useAppProduct() === 'desktop';
  const shown = usePageShown();
  const newest = useRef<string | null>(null);
  const held = useRef<Notification[]>([]);
  const heldWaits = useRef<Notification[]>([]);
  const asking = useRef(new Map<unknown, { toastId: string; noticeId: string }>());
  const answeredWaits = useRef(new Set<unknown>());
  const look = useMemo(
    () => async (signal?: AbortSignal) => {
      const result = await listNotifications(env.api, { limit: 10, unreadOnly: true }, signal);
      if (!result.ok) return { ok: false as const, reason: result.reason, code: result.code, status: result.status };
      const lookedAt = markLooked(userId, pageShown(), Date.now());
      const { items } = result.data;
      return { ok: true as const, data: { fired: items.filter(isFiredAlert), waits: items.filter(isWaitNotice), lookedAt } satisfies Look };
    },
    [env, userId],
  );
  const source = useMemo(
    () => env.poller.source<Look>(`notify-alert-popups:${userId}`, look, { intervalMs: ALERT_POPUP_INTERVAL_MS }),
    [env, look, userId],
  );

  const words = (alert: Notification) => withThousands(bodyInZone(alert, currentPreferences().timeZone), alert.params);
  const sayAway = (alerts: readonly Notification[]) => {
    const named = alerts.slice(-NAMED_AWAY).map(words);
    const more = alerts.length - named.length;
    toast.add({
      title: t('While away', { count: alerts.length }),
      description: [...named, ...(more > 0 ? [t('More', { count: more })] : [])].join(' '),
      timeout: 0,
    });
  };
  const readNow = (ids: string[]) => void markRead(env.api, ids).then(announceChange);
  const ask = (notice: Notification) => {
    const { waitId, standing } = notice.params;
    const href = linkFor(notice);
    const answered = () => {
      asking.current.delete(waitId);
      readNow([notice.id]);
    };
    const asks = notice.kind === 'trade.wait.ready' && standing !== 'gone' && typeof waitId === 'string' && href !== null;
    const toastId = toast.add({
      title: notice.title,
      description: words(notice),
      timeout: 0,
      actions: asks
        ? [
            {
              label: t('Review order'),
              onPress: () => {
                answered();
                navigate(href);
              },
            },
            {
              label: t('Let it pass'),
              onPress: () => {
                answered();
                void answerWait(env.api, waitId, 'passed').then((said) => {
                  const sent = said.ok && said.data.alert.wait?.answer === 'opened';
                  toast.add({ title: t(!said.ok ? 'Not passed' : sent ? 'Answered before' : 'Passed') });
                });
              },
            },
          ]
        : undefined,
    });
    if (asks) asking.current.set(waitId, { toastId, noticeId: notice.id });
  };
  // The orders list and the message's own link answer the same question: then it stops asking here.
  useEventListener<CustomEvent<string | null>>(window, WAITS_CHANGED, ({ detail }) => {
    if (detail === null) return;
    answeredWaits.current.add(detail);
    const open = asking.current.get(detail);
    if (!open) return;
    asking.current.delete(detail);
    toast.close(open.toastId);
    readNow([open.noticeId]);
  });
  const mine = async (alerts: readonly Notification[]) => {
    const claimed = await Promise.all(alerts.map((alert) => claimPopup(alert.id)));
    return alerts.filter((_, index) => claimed[index]);
  };
  const ring = () => void playTone(ALERT_SOUNDS[currentPreferences().alertSound]);

  const take = async ({ fired, waits, lookedAt }: Look) => {
    const latest = [fired[0]?.id, waits[0]?.id].filter(Boolean).join() || null;
    if (latest !== null && latest !== newest.current) window.dispatchEvent(new Event(ALERT_FIRED_HERE));
    newest.current = latest;
    const now = Date.now();
    const fresh = await mine(popupCandidates(fired, now));
    const missed = desktop ? await mine(firedWhileAway(fired, lookedAt, now)) : [];
    const unread = await mine(waitNotices(waits, now));
    const questions = unread.filter(({ params }) => !answeredWaits.current.has(params.waitId));
    if (questions.length < unread.length) readNow(unread.filter((one) => !questions.includes(one)).map(({ id }) => id));
    if (fresh.length + missed.length + questions.length === 0) return;
    ring();
    if (!pageShown()) {
      held.current.push(...missed, ...fresh);
      heldWaits.current.push(...questions);
      return;
    }
    if (missed.length > 0) sayAway(missed);
    questions.forEach(ask);
    for (const alert of fresh) toast.add({ title: alert.title, description: words(alert), timeout: ALERT_POPUP_SHOW_MS });
  };

  const load = useSource(source);
  useWhenSet(load.status === 'ready' ? load.data : null, (next) => void take(next));
  useInterval(
    () => {
      if (anotherTabShows(userId, Date.now())) return;
      void look().then((next) => (next.ok ? take(next.data) : undefined));
    },
    desktop && !shown ? ALERT_POPUP_HIDDEN_MS : null,
  );
  useWhenSet(shown ? shown : null, () => {
    const waiting = held.current.splice(0);
    if (waiting.length > 0) sayAway(waiting);
    heldWaits.current.splice(0).forEach(ask);
  });
  return null;
}
