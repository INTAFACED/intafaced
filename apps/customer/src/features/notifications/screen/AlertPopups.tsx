import { useMemo, useRef } from 'react';
import { useToast } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { pageShown, useInterval, usePageShown, useWhenSet } from '../../../shared/outside';
import { currentPreferences } from '../../../shared/preferences';
import { ALERT_SOUNDS, playTone } from '../../../shared/tone';
import { useDataEnv, useSource } from './data';
import { listNotifications, type Notification } from './notify-api';
import { bodyInZone } from './notify-view';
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
  markLooked,
  popupCandidates,
  withThousands,
} from './alert-popups';

const NAMED_AWAY = 3;

export function AlertPopups() {
  const env = useDataEnv();
  return env.userId ? <FiredAlertWatch key={env.userId} userId={env.userId} /> : null;
}

interface Look {
  fired: Notification[];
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
  const look = useMemo(
    () => async (signal?: AbortSignal) => {
      const result = await listNotifications(env.api, { limit: 10, unreadOnly: true }, signal);
      if (!result.ok) return { ok: false as const, reason: result.reason, code: result.code, status: result.status };
      const lookedAt = markLooked(userId, pageShown(), Date.now());
      return { ok: true as const, data: { fired: result.data.items.filter(isFiredAlert), lookedAt } satisfies Look };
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
      kind: 'alert',
    });
  };
  const mine = async (alerts: readonly Notification[]) => {
    const claimed = await Promise.all(alerts.map((alert) => claimPopup(alert.id)));
    return alerts.filter((_, index) => claimed[index]);
  };
  const ring = () => void playTone(ALERT_SOUNDS[currentPreferences().alertSound]);

  const take = async ({ fired, lookedAt }: Look) => {
    const latest = fired[0]?.id ?? null;
    if (latest !== null && latest !== newest.current) window.dispatchEvent(new Event(ALERT_FIRED_HERE));
    newest.current = latest;
    const now = Date.now();
    const fresh = await mine(popupCandidates(fired, now));
    const missed = desktop ? await mine(firedWhileAway(fired, lookedAt, now)) : [];
    if (fresh.length + missed.length === 0) return;
    ring();
    if (!pageShown()) {
      held.current.push(...missed, ...fresh);
      return;
    }
    if (missed.length > 0) sayAway(missed);
    for (const alert of fresh) toast.add({ title: alert.title, description: words(alert), timeout: ALERT_POPUP_SHOW_MS, kind: 'alert' });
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
  });
  return null;
}
