import type { Place } from '../../../base/command';
import { current } from '../../../base/command/suggestion';
import { label } from '../../../base/command/markets';
import type { Plug } from '../../../plug';
import { research } from '../boxes/asked';
import { charts as chartIds } from '../boxes/desks';
import type { Store } from '../boxes/store';
import { nameOf } from '../chart/studies';
import { settingsHere } from './scan-charts';
import { scannerFeed } from './scanner-feed';
import { BTC, rowsOf } from './scanner-rules';
import { HOW, matchOf, matching, scanPool, type Scan } from './scans';

/** A gap is not an exit. Alerts may forget a previous match only after a definite miss.
 * A chart preview needs only the visible leaders, never per-listing subscriptions. */
export function scanSample(p: Plug, { set }: Scan, limit = Infinity) {
  if (set.unsupported) return set.unsupported;
  if (p.borrowed || p.mode === 'watching') return 'Open your own desk to run a saved scan.';
  if (p.replayAt !== undefined) return 'A recorded hour holds only its own market.';
  const markets = current(p.markets),
    quotes = current(p.quotes);
  if (!markets || !quotes) return 'Waiting for current markets and prices.';
  const { which, span } = set;
  const mine = which === 'list' ? current(p.watchlist) : which === 'held' ? current(p.positions)?.map((one) => one.market) : null;
  if ((which === 'list' || which === 'held') && !mine)
    return which === 'list' ? 'Waiting for your watchlist.' : 'Waiting for your positions.';
  if ((set.sort === 'strength' || set.when.some((w) => w.of === 'strength')) && !current(p.quote(BTC)))
    return 'Waiting for a current BTC price.';
  const days = current(p.lately);
  if (set.when.some((w) => w.of === 'btc4h' || w.of === 'volumeChange' || w.of === 'rsi') && !days)
    return 'Waiting for current hourly candles.';
  const now = Date.now(),
    every = rowsOf({
      markets,
      quotes,
      days: days ?? {},
      now,
      span,
      exactListings: !!mine,
      since: scannerFeed(p).interest.since(now, span),
    }),
    pool = scanPool(every, set, mine ? new Set(mine) : null),
    ranked = matching(pool, set);

  // The feed can be current overall while one exchange has stopped sending prices.
  const rows = [];
  let stale = 0;
  for (const row of ranked) {
    if (rows.length >= limit) break;
    if (current(p.quote(row.id))) rows.push(row);
    else stale++;
  }
  const by = new Map(markets.map((m) => [m.id, m]));
  const matched = rows.map((r) => ({ id: r.id, name: label(r.m, by) }));
  const missed =
    limit === Infinity
      ? pool.filter((row) => matchOf(row, set.when) === 'no' && set.when.every((w) => HOW[w.of].read(row) !== null)).map((row) => row.id)
      : [];
  const unknown = set.when.length ? pool.filter((row) => matchOf(row, set.when) === 'unknown').length : 0;
  return { matched, missed, unknown: unknown + stale };
}

/** Only read and rank the feed for a chart result actually listed. Search resolves the same row again before acting. */
export function scanCharts(p: Plug, store: Store, scan: Scan, note: string, onOpened?: () => void): Place {
  const plan = () => {
    const { desk, setUp, width } = store.read(),
      ids = store.beside();
    if (scan.set.unsupported) return scan.set.unsupported;
    if (!ids.length) return 'Add an independent chart or set a visible chart’s group to Alone.';
    // A scan saved without charts follows the desk. Re-read the settings at the press, just like the ranking.
    const charts = scan.charts ?? settingsHere(store);
    if (!charts) return 'Check the intervals and studies on your independent charts.';
    const slots = Math.min(charts.length, ids.length, scan.set.chartLimit ?? Infinity);
    const sample = scanSample(p, scan, slots);
    if (typeof sample === 'string') return sample;
    const { matched: rows, unknown } = sample;
    if (!rows.length)
      return unknown
        ? `No confirmed matches. ${unknown} unknown. Open the scan to check its conditions.`
        : 'No confirmed matches right now. Open the scan to check its conditions.';
    // Keep the same chart numbers as indicator Search, including linked charts before these targets.
    const order = chartIds(desk);
    const targets = rows.map((row, i) => ({ ...row, panel: ids[i]!, chart: charts[i]!, number: order.indexOf(ids[i]!) + 1 }));
    const unfilled = ids.slice(rows.length, slots).map((panel) => order.indexOf(panel) + 1);
    return {
      targets,
      unfilled,
      unknown,
      key: JSON.stringify([
        setUp.id,
        width,
        !!scan.charts,
        targets,
        unfilled,
        targets.map(({ panel }) => desk.boxes[panel]?.market),
        scan.set,
      ]),
    };
  };
  let seen: ReturnType<typeof plan> | undefined;
  const read = () => (seen ??= plan());
  return {
    id: 'scanCharts-' + scan.id,
    title: scan.name + ' charts',
    previewOnRepeat: 'scan ' + scan.name + ' charts',
    get updates() {
      return scannerFeed(p);
    },
    previewKey: () => {
      const result = read();
      return typeof result === 'string' ? result : result.key;
    },
    kind: 'scan',
    get off() {
      const result = read();
      return typeof result === 'string' ? result : undefined;
    },
    now: () => {
      const result = read();
      if (typeof result === 'string') return note;
      const names = result.targets.map(({ name, chart, number }) =>
        ['Chart ' + number + ' →', name, chart.step, ...chart.studies.filter((s) => !s.hidden).map(nameOf)].join(' '),
      );
      if (result.unfilled.length) {
        const other = result.unfilled;
        names.push(`${other.length === 1 ? 'Chart' : 'Charts'} ${other.join(', ')} outside results`);
      }
      return `First ${result.targets.length === 1 ? 'independent chart' : result.targets.length + ' independent charts'} · ${names.join(' · ')} · ${result.unknown ? result.unknown + ' unknown · ' : ''}${note}`;
    },
    go: () => {
      const before = read(),
        result = plan();
      if (typeof result === 'string') return store.tell(result);
      if (typeof before === 'string' || result.key !== before.key) return store.tell('Matches or charts changed. Open Search again.');
      research(store, scan.name, result.targets);
      onOpened?.();
    },
  };
}
