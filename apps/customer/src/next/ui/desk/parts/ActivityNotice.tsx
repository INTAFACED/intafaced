import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { newRings, rangSays, ringOf } from '../../../base/alerts';
import { still } from '../../../base/known';
import { staysFor } from '../../../base/renews';
import { useUnseen } from '../../../base/use-live';
import type { Live } from '../../../plug';
import type { Alerts } from '../../../plug/markets.ts';
import { base, price, useFeed, usePlug, useShell } from '../core';
import { mayBeHeard, NEEDS_A_PRESS, ringAlerts, useAlertSound, useAlertSoundOpens } from './AlertSound';
import { useTicketOptions, chime } from './Preferences';
import type { WatchedScan } from '../../../plug/scans';

const NOALERTS: Live<Pick<Alerts, 'list'>> = still({ is: 'known', value: { list: [] }, at: 0 });
const NOSCANS: Live<readonly WatchedScan[]> = still({ is: 'known', value: [], at: 0 });
/** What rang longer ago is told without a sound: a laptop that wakes up doesn't ring for the night. */
const STILL_NOW_MS = 120_000;
/** The sound of a fill, an alert that rang, and what went wrong. What closed and what happened while nobody looked stands over the positions (`after/`). */
export function ActivityNotice({ since }: { /** When the desk opened: these files come a little later. */ since: number }) {
  const p = usePlug(),
    { tell } = useShell(),
    [options] = useTicketOptions(),
    [sound] = useAlertSound();
  const events = useFeed(p.events),
    fills = useFeed(p.fills);
  const first = useRef(since),
    seen = useRef(new Set<string>()),
    heard = useRef(new Set<string>());
  useEffect(() => {
    if (p.mode === 'watching' || fills.is !== 'known') return;
    for (const f of fills.value) {
      if (f.at < first.current || heard.current.has(f.id)) continue;
      heard.current.add(f.id);
      if (options.sounds && !document.hidden) chime('fill');
    }
  }, [fills, options.sounds, p.mode]);
  useEffect(() => {
    if (p.mode === 'watching' || events.is !== 'known') return;
    const failed = events.value.find((e) => e.state === 'failed' && e.at >= first.current && !seen.current.has(e.id));
    if (failed) {
      seen.current.add(failed.id);
      tell(failed.words);
    }
  }, [events, tell, p.mode]);
  const volume = sound.on ? sound.volume : 0;
  useAlertSoundOpens(volume > 0);
  // A hidden page rests. As long as an alert could ring here, it goes on reading those.
  const alerts = useUnseen<Pick<Alerts, 'list'>>(p.daily?.alerts ?? NOALERTS),
    scans = useUnseen(p.scanAlerts ?? NOSCANS),
    waits =
      p.mode !== 'watching' &&
      volume > 0 &&
      ((alerts.is === 'known' && alerts.value.list.some((a) => a.state === 'watching')) ||
        (scans.is === 'known' && scans.value.some((s) => !s.paused)));
  useEffect(() => (waits ? p.daily?.alerts.listens?.() : undefined), [waits, p]);
  // A page that renewed itself is silent until the next press, and somebody waits to hear this one. A fill is heard only in sight.
  useEffect(() => staysFor(() => (waits && mayBeHeard()) || (options.sounds && !document.hidden)), [waits, options.sounds]);
  /** Says it, and makes it heard once: in one tab, and never twice for the same ring. */
  const ring = useEffectEvent((words: string, names: readonly string[]) => {
    tell(words);
    if (!volume || !names.length) return;
    void ringAlerts(names, volume).then((heard) => {
      if (heard === 'blocked') tell(`${words} · ${NEEDS_A_PRESS}`);
    });
  });
  // Those that rang before this page looked are on the list already. One that rings now is said, and stays until somebody has read it.
  const [rings] = useState(() => newRings(since));
  useEffect(() => {
    if (p.mode === 'watching' || alerts.is !== 'known') return;
    const fresh = rings(alerts.value.list);
    if (!fresh.length) return;
    ring(
      fresh.map((a) => rangSays(a, base(a.market), price(a.price))).join(' · '),
      fresh.filter((a) => !a.rang || Date.now() - a.rang.at < STILL_NOW_MS).map(ringOf),
    );
  }, [alerts, p.mode, rings]);
  // What a watched scan found while this page stands open is said as an alert is.
  useEffect(() => {
    if (p.mode === 'watching' || scans.is !== 'known') return;
    const fresh = scans.value.filter((s) => s.rang && s.rang.at >= first.current && !seen.current.has(`${s.id}@${s.rang.at}`));
    if (!fresh.length) return;
    for (const s of fresh) seen.current.add(`${s.id}@${s.rang!.at}`);
    ring(
      fresh
        .map(
          (s) =>
            `Scan · ${s.name}: ${s.rang!.markets.slice(0, 4).map(base).join(', ')}${s.rang!.markets.length > 4 ? ` +${s.rang!.markets.length - 4}` : ''}`,
        )
        .join(' · '),
      fresh.filter((s) => Date.now() - s.rang!.at < STILL_NOW_MS).map((s) => `${s.id}@${s.rang!.at}`),
    );
  }, [scans, p.mode]);
  return null;
}
