import type { Place } from '../../../base/command';
import type { Plug } from '../../../plug';
import type { Store } from '../boxes/store';
import { settingsHere } from './scan-charts';
import { scannerFeed } from './scanner-feed';
import { scanCharts } from './scan-matches';
import type { useScanWatch } from './scan-watch';
import { alike, BTC_LEADERS, called, type Scan, type useScans } from './scans';

type Watch = ReturnType<typeof useScanWatch>;
const rules = 'Beats BTC over 4 closed hours · Hourly volume rising · RSI 14 below 40';
const name = 'BTC leaders';
// Match the whole instruction. Never lose a restriction by recognizing just some of its words.
const request =
  /^(?:markets? )?(?:beating|outperforming) btc (?:over |in )?(?:four|4) ?h(?:ours?)? with rising volume and rsi (?:below |under |< ?)40 (?:put |show )?(?:three|3) (?:strongest|best) on independent charts and (?:notify|tell) me when another (?:qualifies|matches)$/i;

export function watchAction(scan: Scan, alerts: Watch) {
  const on = alerts.watching(scan);
  return {
    on,
    away: alerts.away(),
    title: on
      ? 'Stop watching for new matches'
      : alerts.away()
        ? 'Tell me of new matches, also with the app closed'
        : 'Notify me of new matches on this desk',
    run: () => alerts.toggle(scan),
  };
}

/** Named destinations so a short word always rebuilds the preview against current prices. */
export function researchPlaces(
  p: Plug,
  store: Store,
  saved: ReturnType<typeof useScans>,
  alerts: Watch,
  open: (scan: Scan) => void,
): Place[] {
  if (p.borrowed || p.mode === 'watching' || p.replayAt !== undefined) return [];
  const keep = (): Scan | null => {
    const found = called(saved.newest(), name);
    if (found) {
      if (alike(found.set, BTC_LEADERS)) return found;
      store.tell('You already have a different BTC leaders scan. Rename it first.');
      return null;
    }
    const charts = settingsHere(store);
    const one: Scan = { name, id: crypto.randomUUID(), set: BTC_LEADERS, ...(charts ? { charts } : {}) };
    const ok = saved.edit((all) => (called(all, name) ? all : [...all, one]));
    if (!ok || !saved.newest().some((x) => x.id === one.id)) {
      store.tell('Could not save BTC leaders. Check your scans before trying again.');
      return null;
    }
    return one;
  };
  const previous = called(saved.newest(), name);
  const off =
    previous?.set.unsupported ??
    (previous && !alike(previous.set, BTC_LEADERS) ? 'Another scan has this name. Rename it before saving the preset.' : undefined);
  const active = previous && alerts.watching(previous);
  const start = () => {
    const one = keep();
    if (one && !alerts.watching(one)) alerts.toggle(one);
  };
  const openRules = () => {
    const one = keep();
    if (one) open(one);
  };
  const plan = scanCharts(p, store, previous ?? { name, id: 'preset-btc', set: BTC_LEADERS }, rules, start);
  return [
    {
      id: 'btc-leaders-open',
      title: previous ? 'Open BTC leaders scan' : 'Save and open BTC leaders scan',
      kind: 'setting',
      whole: ['btc leaders', 'scan btc leaders'],
      also: 'scanner outperforming btc rising volume rsi',
      now: () => rules,
      off,
      go: openRules,
    },
    {
      id: active ? 'btc-leaders-stop' : 'btc-leaders-notify',
      title: active ? 'Stop BTC leaders notifications' : 'Watch BTC leaders for new matches',
      kind: 'setting',
      whole: active ? ['stop watching btc leaders'] : ['notify btc leaders', 'watch btc leaders'],
      off,
      now: () =>
        [previous ? '' : 'Save scan', rules, alerts.away() ? 'Also with the app closed' : 'While this desk stays open']
          .filter(Boolean)
          .join(' · '),
      go: () => (active && previous ? alerts.toggle(previous) : start()),
    },
    {
      id: 'btc-leaders-run',
      previewOnRepeat: 'btc leaders charts and notify',
      ...(!off ? { openScan: openRules } : {}),
      get updates() {
        return scannerFeed(p);
      },
      previewKey: () => JSON.stringify([active, previous?.id, off ?? plan.previewKey?.()]),
      title: 'BTC leaders · Top 3 charts and notify',
      kind: 'setting',
      whole: ['btc leaders charts and notify', 'btc leaders top 3 and notify'],
      matches: (text) => request.test(text),
      get off() {
        return off ?? plan.off;
      },
      // The trader can still watch for the first arrival when there is nothing to chart.
      ...(!off && !active ? { notify: { title: 'Watch BTC leaders without changing charts', run: start } } : {}),
      now: () =>
        [
          active ? (alerts.away() ? 'Watched, also with the app closed' : 'Watching on this desk') : previous ? '' : 'Save scan',
          off ? rules : (plan.now?.() ?? rules),
          active || off
            ? ''
            : plan.off
              ? 'Type “watch btc leaders” to watch without charts'
              : alerts.away()
                ? 'Tells you of new matches, also with the app closed'
                : 'Watch new matches on this desk',
        ]
          .filter(Boolean)
          .join(' · '),
      go: () => {
        if (!off) plan.go();
      },
    },
  ];
}
