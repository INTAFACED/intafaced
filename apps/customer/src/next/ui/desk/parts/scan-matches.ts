import type { Place } from '../../../base/command';
import { current } from '../../../base/command/suggestion';
import { label } from '../../../base/command/markets';
import type { Plug } from '../../../plug';
import type { Store } from '../boxes/store';
import { nameOf } from '../chart/studies';
import { scannerFeed } from './scanner-feed';
import { BTC, rowsOf } from './scanner-rules';
import { matching, scanPool, type Scan } from './scans';

function matches(p: Plug, { set }: Scan, limit: number) {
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
  const now = Date.now(),
    every = rowsOf({
      markets,
      quotes,
      days: current(p.lately) ?? {},
      now,
      span,
      exactListings: !!mine,
      since: scannerFeed(p).interest.since(now, span),
    }),
    pool = scanPool(every, set, mine ? new Set(mine) : null),
    rows = matching(pool, set).slice(0, limit);
  if (!rows.length) return 'No confirmed matches right now. Open the scan to check its conditions.';
  // The feed can be current overall while one exchange has stopped sending prices.
  const stale = rows.find((row) => !current(p.quote(row.id)));
  if (stale) return `Waiting for a current ${stale.m.base} price.`;
  const by = new Map(markets.map((m) => [m.id, m]));
  return rows.map((r) => ({ id: r.id, name: label(r.m, by) }));
}

/** Only read and rank the feed for a chart result actually listed. Search resolves the same row again before acting. */
export function scanCharts(p: Plug, store: Store, scan: Scan, note: string): Place {
  const charts = scan.charts!;
  const plan = () => {
    const { desk, setUp, width } = store.read(),
      ids = store.beside();
    if (!ids.length) return 'Add an independent chart first. Linked charts stay with their group.';
    const rows = matches(p, scan, Math.min(charts.length, ids.length));
    if (typeof rows === 'string') return rows;
    const targets = rows.map((row, i) => ({ ...row, panel: ids[i]!, chart: charts[i]! }));
    return { targets, key: JSON.stringify([setUp.id, width, targets, targets.map(({ panel }) => desk.boxes[panel]?.market), scan.set]) };
  };
  let seen: ReturnType<typeof plan> | undefined;
  const read = () => (seen ??= plan());
  return {
    id: 'scanCharts-' + scan.id,
    title: scan.name + ' charts',
    kind: 'scan',
    get off() {
      const result = read();
      return typeof result === 'string' ? result : undefined;
    },
    now: () => {
      const result = read();
      if (typeof result === 'string') return note;
      const names = result.targets.map(({ name, chart }) =>
        [name, chart.step, ...chart.studies.filter((s) => !s.hidden).map(nameOf)].join(' '),
      );
      return `First ${names.length === 1 ? 'independent chart' : names.length + ' independent charts'} · ${names.join(' · ')} · ${note}`;
    },
    go: () => {
      const before = read(),
        result = plan();
      if (typeof result === 'string') return store.tell(result);
      if (typeof before === 'string' || result.key !== before.key) return store.tell('Matches or charts changed. Open Search again.');
      store.research(scan.name, result.targets);
    },
  };
}
