import { useEffect, useRef } from 'react';
import { still } from '../../../base/known';
import type { Live } from '../../../plug';
import type { Alerts } from '../../../plug/markets.ts';
import { base, price, useFeed, usePlug, useShell } from '../core';
import { useTicketOptions, chime } from './Preferences';
import type { WatchedScan } from '../../../plug/scans';

const NOALERTS: Live<Pick<Alerts, 'list'>> = still({ is: 'known', value: { list: [] }, at: 0 });
const NOSCANS: Live<readonly WatchedScan[]> = still({ is: 'known', value: [], at: 0 });
/** The sound of a fill, an alert that rang, and what went wrong. What closed and what happened while nobody looked stands over the positions (`after/`). */
export function ActivityNotice() {
  const p = usePlug(),
    { tell } = useShell(),
    [options] = useTicketOptions();
  const events = useFeed(p.events),
    fills = useFeed(p.fills);
  const first = useRef(Date.now()),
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
  // Those that rang before this page looked are on the list already. One that rings now is said, and stays until somebody has read it.
  const alerts = useFeed<Pick<Alerts, 'list'>>(p.daily?.alerts ?? NOALERTS),
    rung = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (p.mode === 'watching' || alerts.is !== 'known') return;
    const now = alerts.value.list.filter((a) => a.state === 'rang' || (a.again && a.rang)),
      name = (a: (typeof now)[number]) => a.id + (a.again ? '@' + a.rang?.at : ''),
      before = rung.current;
    rung.current = new Set([...(before ?? []), ...now.map(name)]);
    const fresh = before ? now.filter((a) => !before.has(name(a))) : [];
    if (!fresh.length) return;
    tell(
      fresh
        .map(
          (a) =>
            'Alert · ' +
            (a.on
              ? base(a.market) + ' ' + a.on.says + (a.note ? ' · ' + a.note : '')
              : base(a.market) + (a.way === 'down' ? ' fell to ' : ' rose to ') + price(a.price) + (a.note ? ' · ' + a.note : '')),
        )
        .join(' · '),
    );
    if (options.sounds && !document.hidden) chime('fill');
  }, [alerts, tell, options.sounds, p.mode]);
  // What a watched scan found while this page stands open is said as an alert is.
  const scans = useFeed(p.scanAlerts ?? NOSCANS);
  useEffect(() => {
    if (p.mode === 'watching' || scans.is !== 'known') return;
    const fresh = scans.value.filter((s) => s.rang && s.rang.at >= first.current && !seen.current.has(`${s.id}@${s.rang.at}`));
    if (!fresh.length) return;
    for (const s of fresh) seen.current.add(`${s.id}@${s.rang!.at}`);
    tell(
      fresh
        .map(
          (s) =>
            `Scan · ${s.name}: ${s.rang!.markets.slice(0, 4).map(base).join(', ')}${s.rang!.markets.length > 4 ? ` +${s.rang!.markets.length - 4}` : ''}`,
        )
        .join(' · '),
    );
    if (options.sounds && !document.hidden) chime('fill');
  }, [scans, tell, options.sounds, p.mode]);
  return null;
}
