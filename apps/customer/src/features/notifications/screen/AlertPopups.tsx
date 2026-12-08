/**
 * The pop-up for a fired alert, on every signed-in screen: the alert's own title and text, with the alert tone,
 * within seconds of the cross. It reads the unread fired alerts through the tab's scheduler (paused while the tab is
 * hidden) and shows each one once across tabs (`claimPopup`). The bell and Notifications still list it.
 */
import { useMemo } from 'react';
import { useToast } from '@intafaced/ui/lit';
import { useWhenSet } from '../../../shared/outside';
import { currentPreferences } from '../../../shared/preferences';
import { ALERT_TONE, playTone } from '../../../shared/tone';
import { useDataEnv, useSource } from './data';
import { listNotifications, type Notification } from './notify-api';
import { bodyInZone } from './notify-view';
import { ALERT_POPUP_INTERVAL_MS, ALERT_POPUP_SHOW_MS, claimPopup, isFiredAlert, popupCandidates } from './alert-popups';

/** Mounted once in the signed-in frame; draws nothing itself (the shell's toast host shows the pop-up). */
export function AlertPopups() {
  const env = useDataEnv();
  return env.userId ? <FiredAlertWatch /> : null;
}

function FiredAlertWatch() {
  const env = useDataEnv();
  const toast = useToast();
  const source = useMemo(
    () =>
      env.poller.source<Notification[]>(
        `notify-alert-popups:${env.userId ?? 'none'}`,
        async (signal) => {
          const result = await listNotifications(env.api, { limit: 10, unreadOnly: true }, signal);
          return result.ok
            ? { ok: true, data: result.data.items.filter(isFiredAlert) }
            : { ok: false, reason: result.reason, code: result.code, status: result.status };
        },
        { intervalMs: ALERT_POPUP_INTERVAL_MS },
      ),
    [env],
  );
  const load = useSource(source);
  useWhenSet(load.status === 'ready' ? load.data : null, (items) => {
    for (const alert of popupCandidates(items, Date.now())) {
      void claimPopup(alert.id).then((mine) => {
        if (!mine) return;
        toast.add({ title: alert.title, description: bodyInZone(alert, currentPreferences().timeZone), timeout: ALERT_POPUP_SHOW_MS });
        void playTone(ALERT_TONE);
      });
    }
  });
  return null;
}
