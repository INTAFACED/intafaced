/**
 * Scans under a name. A scan is what was asked for and never what came of it: the markets, the time, the least volume and the conditions. Whoever opens
 * one again gets the answer of now. A desk's panel holds its own copy, so a scan that is changed or removed moves no panel under somebody's hand.
 */
import { useMemo } from 'react';
import { isRecord } from '@intafaced/contracts/guards';
import { cmp } from '../../../base/dec';
import type { Place } from '../../../base/command';
import type { Dec, Live, Market, Plug } from '../../../plug';
import { groups, ids, type Id } from '../boxes/layout';
import type { Store } from '../boxes/store';
import { clock, compact, pct, usePlug, useStored, val } from '../core';
import { chartSettings, type ScanChart } from './scan-charts';
import { HOUR, marked, sorted, SORTS, SPANS, type Row, type Sort, type Span } from './scanner-rules';

export const GROUPS: Record<Market['group'], string> = {
  crypto: 'Crypto',
  stock: 'Shares',
  index: 'Indices',
  metal: 'Metals',
  commodity: 'Commodities',
  currency: 'Currencies',
};
/** What must have been traded in 24 hours, in dollars: under it a single order makes an extreme. */
export const FLOORS = [0, 1e6, 1e7, 1e8] as const;
export type Floor = (typeof FLOORS)[number];
export const FLOOR_WORDS = ['Any volume', '$1M+', '$10M+', '$100M+'] as const;
export type Which = 'all' | 'list' | 'held' | Market['group'];
const WHICH: readonly Which[] = ['all', 'list', 'held', ...(Object.keys(GROUPS) as Market['group'][])];

/** Only what the scanner reads for every market. */
export const METRICS = ['strength', 'turnover', 'range', 'day', 'funding', 'open', 'interest', 'btc4h', 'volumeChange', 'rsi'] as const;
export type Metric = (typeof METRICS)[number];
export interface Condition {
  of: Metric;
  way: 'least' | 'most' | 'above' | 'below';
  /** As it is typed: 2 is 2%, 2× or $2M. */
  than: number;
}
/** What a panel holds. Every part may be missing or, from another version, unknown. */
export interface ScannerChosen {
  span?: Span;
  sort?: Sort;
  up?: boolean;
  which?: Which;
  floor?: Floor;
  when?: readonly Condition[];
  /** The scan it was opened from. */
  scan?: string;
  chartLimit?: 3;
}
export type Settled = Required<Omit<ScannerChosen, 'scan' | 'chartLimit'>> & { chartLimit?: 3; unsupported?: string };
export interface Scan {
  id: string;
  name: string;
  set: Settled;
  charts?: readonly ScanChart[];
}

const oneOf = <T>(all: readonly T[], v: unknown, first: T): T => (all.includes(v as T) ? (v as T) : first);
export const MOST = 100_000;
const unavailable = (field: string) => `Unsupported scan rule (${field}). The original is unchanged.`;
/** Missing fields use the defaults from before named scans. Never substitute those for an explicit rule. */
export function settled(raw: unknown): Settled {
  const x = isRecord(raw) ? raw : {};
  const when: Condition[] = [];
  const invalid = new Set<string>();
  if (raw !== undefined && !isRecord(raw)) invalid.add('settings');
  for (const key of Object.keys(x)) {
    if (!['span', 'sort', 'up', 'which', 'floor', 'when', 'scan', 'chartLimit', 'unsupported'].includes(key)) invalid.add(key);
  }
  if ('chartLimit' in x && x['chartLimit'] !== 3) invalid.add('chart limit');
  if ('when' in x && !Array.isArray(x['when'])) invalid.add('conditions');
  if (Array.isArray(x['when'])) {
    for (const rule of x['when'] as unknown[]) {
      if (!isRecord(rule)) {
        invalid.add('condition');
        continue;
      }
      const { of, way, than } = rule;
      const metric = METRICS.find((m) => m === of);
      if (
        !metric ||
        when.some((w) => w.of === metric) ||
        Object.keys(rule).some((k) => !['of', 'way', 'than'].includes(k)) ||
        (way !== 'least' && way !== 'most' && way !== 'below' && way !== 'above') ||
        (metric === 'volumeChange' && (than !== 0 || way !== 'above')) ||
        typeof than !== 'number' ||
        !(Math.abs(than) <= MOST)
      ) {
        invalid.add(typeof of === 'string' && of ? of : 'condition');
        continue;
      }
      when.push({ of: metric, way, than });
    }
    when.sort((a, b) => METRICS.indexOf(a.of) - METRICS.indexOf(b.of));
  }
  const fields = {
    span: oneOf(SPANS, x['span'], 1),
    sort: oneOf(SORTS, x['sort'], 'turnover'),
    up: x['up'] === true,
    which: oneOf(WHICH, x['which'], 'all'),
    floor: oneOf(FLOORS, x['floor'], 1e6),
  };
  for (const [key, value] of Object.entries(fields)) if (key in x && x[key] !== value) invalid.add(key);
  const reason = invalid.size ? unavailable([...invalid].join(', ')) : x['unsupported'];
  return {
    ...fields,
    when,
    ...(x['chartLimit'] === 3 ? { chartLimit: 3 } : {}),
    ...(reason === undefined ? {} : { unsupported: typeof reason === 'string' && reason ? reason : unavailable('settings') }),
  };
}
const LOOKS: Record<Which, string> = { all: 'All markets', list: 'Watchlist', held: 'Your positions', ...GROUPS };
const SORTED: Record<Sort, string> = {
  btc4h: 'vs BTC, last 4 closed hours',
  rsi: 'RSI 14, hourly',
  market: 'name',
  mark: 'price',
  day: '24h change',
  strength: 'vs BTC',
  turnover: 'Vol 1h',
  volume: '24h volume',
  interest: 'open interest change',
  open: 'open interest',
  funding: 'funding',
  range: '24h range',
  out: 'most extreme',
};
/** What a scan asks for, the conditions first, and what of it is worth a line. The rest is only said where it tells two scans apart. */
function wordsOf({ when, which, floor, span, sort, up, chartLimit }: Settled): { all: string[]; main: string[] } {
  const main = [
    ...when.map((one) => `${HOW[one.of].name(span)} ${signOf(one)}`),
    ...(chartLimit ? [`Top ${chartLimit} charts`] : []),
    LOOKS[which],
    ...(which === 'list' || which === 'held' ? [] : [floor ? `Volume ${FLOOR_WORDS[FLOORS.indexOf(floor)]}` : FLOOR_WORDS[0]]),
  ];
  return { main, all: [...main, `vs BTC over ${span}h`, `${SORTED[sort]}, ${up ? 'lowest' : 'highest'} first`] };
}
export const alike = (a: Settled, b: Settled): boolean => JSON.stringify(settled(a)) === JSON.stringify(settled(b));
/** What a panel holds once this scan is opened in it. */
export const opened = (scan: Scan): ScannerChosen => ({ ...scan.set, scan: scan.id });

// ---------------------------------------------------------------- does a market match, and why

/** Said and compared alike: what reads "+2.00%" is at least 2%. */
const round = (v: number, digits: number): number => Number(v.toFixed(digits));
const num = (v: Dec | null): number | null => (v === null || !Number.isFinite(Number(v)) ? null : Number(v));
interface How {
  name(span: Span): string;
  unit: '%' | '×' | '$M' | '';
  /** What stands there when somebody first asks for it. */
  first: number;
  read(row: Row): number | null;
  show(row: Row): string;
  /** Why it can be missing. */
  missing: string;
}
const share = (v: number | null, digits: number): number | null => (v === null ? null : round(v * 100, digits));
export const HOW: Record<Metric, How> = {
  btc4h: {
    name: () => 'BTC · 4h close',
    unit: '%',
    first: 0,
    read: (row) => (row.btc4h === null ? null : row.btc4h * 100),
    show: (row) => pct(row.btc4h),
    missing: 'four consecutive hours of closes against BTC aren’t known',
  },
  volumeChange: {
    name: () => 'Vol vs prior 1h',
    unit: '',
    first: 0,
    read: (row) => row.volumeChange,
    show: (row) => (row.volumeChange! > 0 ? 'rising' : row.volumeChange! < 0 ? 'falling' : 'flat'),
    missing: 'volume for both of the last two closed hours isn’t known',
  },
  rsi: {
    name: () => 'RSI 14 · 1h',
    unit: '',
    first: 40,
    read: (row) => row.rsi,
    show: (row) => row.rsi!.toFixed(2),
    missing: 'RSI needs at least 15 consecutive hourly closes',
  },
  strength: {
    name: (span) => `vs BTC ${span}h`,
    unit: '%',
    first: 2,
    read: (row) => share(row.strength, 2),
    show: (row) => pct(row.strength),
    missing: 'its earlier price isn’t known',
  },
  turnover: {
    name: () => 'Vol 1h',
    unit: '×',
    first: 2,
    read: (row) => (row.turnover === null ? null : round(row.turnover, 1)),
    show: (row) => row.turnover!.toFixed(1) + '×',
    missing: 'its trading by the hour isn’t known',
  },
  range: {
    name: () => '24h range',
    unit: '%',
    first: 90,
    read: (row) => share(row.range, 0),
    show: (row) => Math.round(row.range! * 100) + '%',
    missing: 'its low and high of the day aren’t known',
  },
  day: {
    name: () => '24h',
    unit: '%',
    first: 5,
    read: (row) => share(num(row.day), 2),
    show: (row) => pct(row.day),
    missing: 'its change of 24 hours isn’t known',
  },
  funding: {
    name: () => 'Funding/yr',
    unit: '%',
    first: 10,
    read: (row) => share(row.funding, 1),
    show: (row) => pct(row.funding, 1),
    missing: 'its funding isn’t known',
  },
  open: {
    name: () => 'Open interest',
    unit: '$M',
    first: 10,
    read: (row) => {
      const v = num(row.open);
      return v === null ? null : round(v / 1e6, 2);
    },
    show: (row) => compact(row.open),
    missing: 'its open interest isn’t known',
  },
  interest: {
    name: (span) => `OI ${span}h`,
    unit: '%',
    first: 5,
    // A change over two hours answers nothing about 24, either way.
    read: (row) => (row.interestWhole ? share(row.interest, 2) : null),
    show: (row) => pct(row.interest),
    missing: 'its open interest wasn’t noted for that long yet',
  },
};
export const amountOf = ({ of, than }: Pick<Condition, 'of' | 'than'>): string => {
  const { unit } = HOW[of],
    v = String(than).replace('-', '−');
  return unit === '$M' ? `$${v}M` : v + unit;
};
const SIGNS = { least: '≥', most: '≤', above: '>', below: '<' };
export const signOf = (one: Condition): string => (one.of === 'volumeChange' ? 'rising' : SIGNS[one.way] + amountOf(one));
export const wantOf = (one: Condition): string =>
  one.of === 'volumeChange' ? 'rising' : `${one.way === 'least' || one.way === 'most' ? 'at ' : ''}${one.way} ${amountOf(one)}`;
function meets(value: number | null, { way, than }: Condition) {
  if (value === null) return null;
  switch (way) {
    case 'above':
      return value > than;
    case 'below':
      return value < than;
    case 'least':
      return value >= than;
    case 'most':
      return value <= than;
  }
}
export function sourceHours(row: Row, of: Metric): string {
  if (of === 'interest') return row.interestFrom === null ? '' : `since ${clock(row.interestFrom)}`;
  const end = row.closedAt;
  if (end === null) return '';
  const start = of === 'btc4h' ? end - 4 * HOUR : of === 'volumeChange' ? end - 2 * HOUR : of === 'rsi' ? row.rsiFrom : null;
  if (start === null) return of === 'rsi' && row.rsi !== null ? `a week of closes to ${clock(end)}` : '';
  return of === 'volumeChange'
    ? `${clock(end - HOUR)}–${clock(end)} vs ${clock(start)}–${clock(end - HOUR)}`
    : `closes ${clock(start)}–${clock(end)}`;
}
export const conditionWords = (one: Condition, span: Span): string => `${HOW[one.of].name(span)} ${wantOf(one)}`;

export interface Reason {
  of: Metric;
  /** Null: not known, which is neither yes nor no. */
  meets: boolean | null;
  name: string;
  /** What it is now. */
  is: string;
  want: string;
  sign: string;
  source: string;
}
export function reasonsOf(row: Row, when: readonly Condition[], span: Span): Reason[] {
  return when.map((one) => {
    const how = HOW[one.of],
      v = how.read(row);
    // Near a strict cut, don't explain a match as “40.00 < 40” or “0.00% > 0%”.
    const near = (one.of === 'rsi' || one.of === 'btc4h') && v !== null && v !== one.than && round(v, 2) === one.than;
    return {
      of: one.of,
      meets: meets(v, one),
      source: sourceHours(row, one.of),
      name: how.name(span),
      is: v === null ? 'unknown' : near ? `${v < one.than ? '<' : '>'}${amountOf(one)}` : how.show(row),
      want: wantOf(one),
      sign: signOf(one),
    };
  });
}
/** Yes only where every condition is known and met. One that isn't met settles it, whatever else is unknown. */
export function matchOf(row: Row, when: readonly Condition[]): 'yes' | 'no' | 'unknown' {
  let unknown = false;
  for (const one of when) {
    const result = meets(HOW[one.of].read(row), one);
    if (result === null) unknown = true;
    else if (!result) return 'no';
  }
  return unknown ? 'unknown' : 'yes';
}
/** Search must rank the same listings as the scanner, before the scanner holds rows under a pointer. */
export function scanPool(
  every: readonly Row[],
  { which, floor }: Pick<Settled, 'which' | 'floor'>,
  mine: { has(id: string): boolean } | null,
) {
  return marked(
    mine
      ? every.filter((row) => mine.has(row.id))
      : every.filter(
          (row) => (which === 'all' || row.m.group === which) && (!floor || (row.volume != null && cmp(row.volume, String(floor)) >= 0)),
        ),
  );
}
export function matching(pool: readonly Row[], { when, sort, up, unsupported }: Settled) {
  if (unsupported) return [];
  return sorted(when.length ? pool.filter((row) => matchOf(row, when) === 'yes') : pool, sort, up);
}
/** The whole reason in one line, for a title and for whoever listens. */
export function reasonWords(row: Row, when: readonly Condition[], span: Span): string {
  const is = matchOf(row, when),
    all = reasonsOf(row, when, span),
    told = is === 'no' ? all.filter((one) => one.meets === false) : is === 'unknown' ? all.filter((one) => one.meets === null) : all;
  return (
    (is === 'yes' ? 'Matches: ' : is === 'no' ? 'Doesn’t match: ' : 'Can’t be checked: ') +
    told
      .map((one) =>
        one.meets === null ? HOW[one.of].missing : `${one.name} ${one.is}${one.source ? ' (' + one.source + ')' : ''}, asked ${one.want}`,
      )
      .join('; ')
  );
}

// ---------------------------------------------------------------- where to begin

const from = (name: string, set: ScannerChosen): { name: string; set: Settled } => ({ name, set: settled(set) });
export const BTC_LEADERS = settled({
  span: 4,
  floor: 0,
  sort: 'btc4h',
  chartLimit: 3,
  when: [
    { of: 'btc4h', way: 'above', than: 0 },
    { of: 'volumeChange', way: 'above', than: 0 },
    { of: 'rsi', way: 'below', than: 40 },
  ],
} satisfies ScannerChosen);
/** Somewhere to begin. Every figure can be changed, and nothing is kept until it is saved. */
export const STARTS = [
  from('Breakouts', {
    span: 4,
    sort: 'strength',
    floor: 1e7,
    when: [
      { of: 'strength', way: 'least', than: 2 },
      { of: 'turnover', way: 'least', than: 1.5 },
      { of: 'range', way: 'least', than: 90 },
    ],
  }),
  from('Breakdowns', {
    span: 4,
    sort: 'strength',
    up: true,
    floor: 1e7,
    when: [
      { of: 'strength', way: 'most', than: -2 },
      { of: 'turnover', way: 'least', than: 1.5 },
      { of: 'range', way: 'most', than: 10 },
    ],
  }),
  from('Crowded longs', { span: 24, sort: 'funding', floor: 1e7, when: [{ of: 'funding', way: 'least', than: 30 }] }),
  { name: 'BTC leaders', set: BTC_LEADERS },
] as const;

// ---------------------------------------------------------------- what a person keeps

const KEY = 'scans',
  NONE: readonly Scan[] = [];
export const NAME_LENGTH = 40;
export const nameOf = (typed: string): string => typed.replace(/\s+/g, ' ').trim().slice(0, NAME_LENGTH);
export const called = (all: readonly Scan[], name: string): Scan | undefined =>
  all.find((one) => one.name.toLowerCase() === nameOf(name).toLowerCase());
// Keep the on-disk record separate from its display defaults, even through Remove → Bring back.
const originals = new WeakMap<Scan, unknown>();
/** Only records with an identity can be listed. Unreadable rules remain visible under their name. */
export function scansOf(raw: unknown): readonly Scan[] {
  if (!Array.isArray(raw)) return NONE;
  const seen = new Set<string>();
  return raw.flatMap((one: unknown) => {
    if (!isRecord(one) || typeof one['id'] !== 'string' || typeof one['name'] !== 'string') return [];
    const name = nameOf(one['name']);
    if (!name || seen.has(one['id'])) return [];
    seen.add(one['id']);
    const charts = chartSettings(one['charts']);
    const set = settled(one['set'] ?? null);
    if ('charts' in one && !charts) set.unsupported ??= unavailable('chart settings');
    const scan = { id: one['id'], name, set, ...(charts ? { charts } : {}) };
    originals.set(scan, one);
    return [scan];
  });
}
/** Where this browser refused to keep the last change. What the page holds then counts, and not what still stands in the browser. */
const loose = new WeakSet<Plug>();
// Each new reader registers for sign-out. Keep one for checking other tabs, separate from the panel's unsaved changes.
type ScanReader = Live<unknown> & { look?(): void };
const readers = new WeakMap<Plug, ScanReader>();
/** The scans of whoever is signed in, never those of the next one: they are kept beside the desks, under the person and not under one trading account. */
export function useScans() {
  const p = usePlug(),
    [raw, set] = useStored<unknown>(KEY, NONE),
    scans = useMemo(() => scansOf(raw), [raw]);
  /** What stands in this browser now. Another tab may have saved one since this page read them. */
  const latest = (): unknown => {
    if (!p.kept || loose.has(p)) return raw;
    const known = readers.get(p);
    const reader: ScanReader = known ?? p.kept<unknown>('desk:' + KEY, NONE);
    if (known) known.look?.();
    else if (reader.look) readers.set(p, reader);
    return val(reader.read());
  };
  const newest = () => scansOf(latest());
  return {
    scans,
    newest,
    /** Takes in what another tab saved. */
    refresh(): void {
      const now = latest();
      if (JSON.stringify(now) !== JSON.stringify(raw)) set(now);
    },
    /** False: this browser refused to keep it, and it holds only until the page is left. */
    edit(change: (all: readonly Scan[]) => readonly Scan[]): boolean {
      const before = latest();
      if (!Array.isArray(before)) return false;
      const listed = scansOf(before);
      const previous = new Set(listed.map((one) => originals.get(one)));
      const next = change(listed).map((one) => originals.get(one) ?? one);
      // Don't drop records from a different version that have no usable id or name.
      for (const other of before) if (!previous.has(other)) next.push(other);
      set(next);
      if (!p.kept) return true;
      loose.delete(p);
      if (JSON.stringify(latest()) === JSON.stringify(next)) return true;
      loose.add(p);
      return false;
    },
  };
}
export const withScan = (all: readonly Scan[], one: Scan): readonly Scan[] =>
  all.some((x) => x.id === one.id) ? all.map((x) => (x.id === one.id ? one : x)) : [...all, one];

/**
 * For the search: opens a scan on the desk that stands, and gives back its panel. It takes the panel that already shows this scan, else a scanner in sight,
 * else one behind a tab, else a new one. One step to undo. No market changes by it, so neither does the order that is being written.
 */
export function showScan(store: Pick<Store, 'read' | 'set1' | 'show' | 'fill' | 'add'>, scan: Scan): Id | null {
  if (scan.set.unsupported) return null;
  const { desk, full } = store.read(),
    all = ids(desk.tree).filter((id) => desk.boxes[id]?.kind === 'scanner'),
    front = new Set(groups(desk.tree).map((one) => one.on)),
    id =
      all.find((one) => (desk.boxes[one]!.chosen as ScannerChosen | undefined)?.scan === scan.id) ??
      all.find((one) => front.has(one)) ??
      all[0];
  if (full && full !== id) store.fill(null);
  if (!id) return store.add('scanner', { chosen: opened(scan) });
  store.set1(id, { chosen: opened(scan) }, scan.name);
  store.show(id);
  return id;
}

/**
 * The scans as Search lists them. Two of one name lead with what tells them apart; the same one saved twice stands there once. `newest` is read again at the
 * press: another tab may have changed or removed it, and somebody else may be signed in.
 */
export function scanPlaces(
  newest: () => readonly Scan[],
  open: (scan: Scan) => void,
  gone: () => void,
  charts?: (scan: Scan, note: string) => Place,
  notify?: (scan: Scan) => NonNullable<Place['notify']> & { on: boolean },
): Place[] {
  const all = newest(),
    named = (one: Scan): readonly Scan[] => all.filter((x) => x.name.toLowerCase() === one.name.toLowerCase());
  // Keep existing results first, including a real scan named “Morning charts”.
  const current: Place[] = [];
  const places = all.flatMap((one): Place[] => {
    const off = one.set.unsupported;
    if (off) return [{ id: 'scan-' + one.id, title: one.name, kind: 'scan', off, now: () => off, go: () => {} }];
    const twins = named(one).filter((x) => !x.set.unsupported);
    if (twins.find((x) => alike(x.set, one.set) && JSON.stringify(x.charts) === JSON.stringify(one.charts)) !== one) return [];
    const watch = one.set.when.length ? notify?.(one) : undefined,
      state = watch && (watch.on ? 'Watching on this desk' : 'Watch off'),
      { all: every, main } = wordsOf(one.set),
      others = twins.filter((x) => x !== one).map((x) => wordsOf(x.set).all),
      apart = every.filter((word) => !others.every((x) => x.includes(word))),
      words = others.length ? [...apart, ...main.filter((word) => !apart.includes(word))] : main,
      mixed = twins.some((x) => !!x.charts !== !!one.charts),
      note = [...words, ...(mixed ? [one.charts ? 'Saved chart settings' : 'Current chart settings'] : [])].join(' · ');
    const chart = charts?.(one, one.charts || mixed ? note : 'Current chart settings · ' + note);
    const rules = () => {
      const now = newest().find((x) => x.id === one.id);
      if (now && !now.set.unsupported && alike(now.set, one.set)) open(now);
      else gone();
    };
    if (chart) {
      Object.assign(chart, { openScan: rules, ...(watch ? { notify: watch } : {}) });
      if (!one.charts) {
        chart.exactScan = true;
        current.push(chart);
      }
    }
    return [
      {
        id: 'scan-' + one.id,
        title: one.name,
        ...(chart?.previewOnRepeat ? { chartPreview: { text: chart.previewOnRepeat, select: 'place:' + chart.id } } : {}),
        ...(watch ? { notify: watch } : {}),
        kind: 'scan',
        now: () => (!state ? note : others.length ? note + ' · ' + state : state + ' · ' + note),
        go: rules,
      },
      ...(chart && one.charts ? [chart] : []),
    ];
  });
  return [...places, ...current];
}
