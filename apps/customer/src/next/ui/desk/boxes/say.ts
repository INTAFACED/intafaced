/**
 * A desk in one line: "btc 1m 15m 4h with book", "four charts majors 5m", "just the chart". It is read word by word, and only when
 * every word is understood does it become a desk; so a trade or a search is never taken for one.
 */
import type { MarketId, Step } from '../../../plug.ts';
import { type Box, type Desk, type Kinds, knows, ready, suit, withCharts } from './desks.ts';
import { type Kind, KINDS } from './kinds.ts';
import { fits, type Group, groupOf, groups, type Id, type Know, least, type Node, plant, settle, stand, tidy, without } from './layout.ts';

export interface Known {
  base: string;
  id: MarketId;
}
export interface Said {
  title: string;
  note: string;
  main: MarketId | null;
  charts: readonly { market: MarketId; step: Step | null }[];
  kinds: readonly string[];
  /** What was said not to be there. Some panels come along with others, and these don't. */
  not: readonly string[];
}

const NUMBERS: Record<string, number> = {
  one: 1,
  a: 1,
  single: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  sixteen: 16,
};
const STEPS: Record<string, Step> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '60m': '1h',
  h1: '1h',
  '4h': '4h',
  '240m': '4h',
  h4: '4h',
  '1d': '1d',
  d: '1d',
  d1: '1d',
  '24h': '1d',
  '1w': '1w',
  w: '1w',
  w1: '1w',
  minute: '1m',
  hourly: '1h',
  hour: '1h',
  daily: '1d',
  day: '1d',
  weekly: '1w',
  week: '1w',
};
/** What people call a panel besides its own name. Null: two things go by it, and a guess would build the wrong one. */
const ALSO: Record<string, string | null> = {
  book: 'book',
  orderbook: 'book',
  ladder: 'book',
  tape: 'trades',
  prints: 'trades',
  ticket: 'ticket',
  position: 'positions',
  orders: 'orders',
  list: 'watchlist',
  markets: 'watchlist',
  account: 'account',
  equity: 'account',
  balance: 'account',
  fills: 'history',
  'depth chart': 'depth',
  'market depth': 'depth',
  'volume profile': 'profile',
  'big trades': 'blocks',
  'block trades': 'blocks',
  'large prints': 'blocks',
  'big prints': 'blocks',
  // A desk of ours, a kind of panel, and the ticket beside the coin FLOW.
  'order flow': null,
};
/** Every panel by the name that stands in the menu, so that a new one is understood from its first day. */
const PANELS: ReadonlyMap<string, string | null> = new Map([
  ...Object.entries(ALSO),
  ...Object.entries(KINDS).flatMap(([kind, { name }]) => (kind === 'chart' ? [] : [[name.toLowerCase(), kind] as const])),
]);
/** Names of several words become one word before the line is read: "volume by price" first, so that "hourly volume by price" is an hour and that. */
const joined = (name: string): string => name.replace(/ /g, '_');
const LONG = [...PANELS.keys()]
  .filter((name) => name.includes(' '))
  .sort((a, b) => b.split(' ').length - a.split(' ').length)
  .map((name) => [new RegExp(`(^|[\\s,;/])${name.replace(/ /g, '\\s+')}(?=$|[\\s,;/])`, 'g'), `$1${joined(name)}`] as const);
const SPOKEN: ReadonlyMap<string, string | null> = new Map([...PANELS].map(([name, kind]) => [joined(name), kind]));
/** What the approved desk doesn't hold. */
const NEWER = new Set(['exposure', 'scanner', 'depth', 'flow', 'blocks', 'profile', 'pulse', 'turnover', 'relative', 'alerts']);
const FILLER = new Set([
  'with',
  'and',
  'the',
  'plus',
  'desk',
  'show',
  'me',
  'my',
  'on',
  'in',
  'at',
  'of',
  'side',
  'by',
  'chart',
  'charts',
  'open',
  'build',
  'give',
  'a',
  'an',
  '+',
  '&',
  'for',
  'candles',
  'please',
]);
const LADDER: readonly Step[] = ['5m', '1h', '4h', '1d', '15m', '1m', '1w'];

export function say(text: string, markets: readonly Known[], top: readonly MarketId[], here: MarketId): Said | null {
  const words = LONG.reduce((line, [name, one]) => line.replace(name, one), text.toLowerCase())
    .replace(/[,;/]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length || words.length > 40) return null;
  const by = new Map<string, MarketId>();
  for (const m of markets) {
    const k = m.base.toLowerCase();
    if (!by.has(k)) by.set(k, m.id);
  }
  const runs: { market: MarketId; steps: Step[] }[] = [],
    early: Step[] = [],
    want = new Set<string>(),
    no = new Set<string>();
  let count = 0,
    only = false,
    majors = false,
    charts = false,
    sure = false,
    not = false,
    /** "Without" was said, and not yet what. */ owed = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!,
      step = STEPS[w],
      n = /^\d{1,2}$/.test(w) ? Number(w) : NUMBERS[w];
    if (w === 'without' || w === 'no') {
      not = owed = true;
      continue;
    }
    const kind = SPOKEN.get(w);
    if (kind === null) return null;
    if (owed && kind === undefined && (/^charts?$/.test(w) || !FILLER.has(w))) return null;
    if (w === 'with' || w === 'plus' || w === '+') {
      not = false;
      continue;
    }
    if (w === 'just' || w === 'only' || w === 'nothing') {
      only = sure = true;
      continue;
    }
    if (w === 'majors' || w === 'top' || w === 'big') {
      majors = sure = true;
      continue;
    }
    if (w === 'chart' || w === 'charts') {
      charts = sure = true;
      if (w === 'chart' && !count) count = 0;
      continue;
    }
    if (step) {
      sure = true;
      (runs.at(-1)?.steps ?? early).push(step);
      continue;
    }
    if (n !== undefined && n >= 1 && n <= 16 && words.slice(i + 1, i + 4).some((x) => /^charts?$|^majors$/.test(x))) {
      count = n;
      continue;
    }
    if (kind && !(by.has(w) && !sure && !runs.length)) {
      (not ? no : want).add(kind);
      owed = false;
      if (!not) sure = true;
      continue;
    }
    if (by.has(w)) {
      runs.push({ market: by.get(w)!, steps: [] });
      continue;
    }
    if (!FILLER.has(w)) return null;
  }
  if (!sure || owed) return null;
  // Boxes alone ("book and tape") are a search, unless somebody says what the desk is about.
  if (!runs.length && !early.length && !charts && !majors && !only) return null;
  const out: { market: MarketId; step: Step | null }[] = [];
  if (majors)
    for (const id of [...runs.map((r) => r.market), ...top].filter((m, i, all) => all.indexOf(m) === i).slice(0, count || 4))
      out.push({ market: id, step: early[0] ?? runs.at(-1)?.steps[0] ?? null });
  else if (runs.length) {
    // "btc eth 5m": what stands behind the last one is meant for those before it that got nothing.
    let last: readonly Step[] = early;
    for (const r of [...runs].reverse()) {
      if (r.steps.length) last = r.steps;
      else r.steps = [...last];
    }
    for (const r of runs) for (const s of r.steps.length ? r.steps : [null]) out.push({ market: r.market, step: s });
    if (count > out.length && runs.length === 1)
      for (const s of LADDER) {
        if (out.length >= count) break;
        if (!out.some((c) => c.step === s)) {
          if (out[0]!.step === null) out[0]!.step = '15m';
          if (out[0]!.step !== s) out.push({ market: runs[0]!.market, step: s });
        }
      }
  } else if (early.length > 1 || (early.length && !count)) for (const s of early) out.push({ market: here, step: s });
  else if (charts || only || early.length) out.push({ market: here, step: early[0] ?? null });
  if (only && !charts && !runs.length && !early.length && !majors && want.size) out.length = 0;
  for (const id of top) {
    if (out.length >= count) break;
    if (!out.some((c) => c.market === id)) out.push({ market: id, step: early[0] ?? out.at(-1)?.step ?? null });
  }
  if (count && out.length > count) out.length = count;
  if (out.length > 16) out.length = 16;
  const kinds = [...new Set([...want, ...(only ? [] : ['ticket', 'positions'])])].filter((k) => !no.has(k));
  // "Link scanner" asks to join panels, not for the coin LINK. The names that always gave a desk keep it.
  if (words[0] === 'link' && words.slice(1).every((w) => w === 'and' || SPOKEN.has(w)) && kinds.some((k) => NEWER.has(k))) return null;
  // The bar over a market needs something to stand over.
  if (!out.length && kinds.every((k) => k === 'strip')) return null;
  const name = (id: MarketId): string => markets.find((m) => m.id === id)?.base ?? id,
    all = [...new Set(out.map((c) => c.market))];
  const steps = [...new Set(out.map((c) => c.step).filter(Boolean))];
  const title = !out.length
    ? 'No chart'
    : all.length === 1
      ? [name(all[0]!), steps.join(' ')].filter(Boolean).join(' ')
      : out.length > 4
        ? `${out.length} charts ${steps.length === 1 ? steps[0] : ''}`.trim()
        : [all.map(name).join(' '), steps.length === 1 ? steps[0] : ''].filter(Boolean).join(' ');
  return {
    title,
    note: [
      out.length === 1 ? '1 chart' : out.length ? `${out.length} charts` : '',
      ...kinds.map((k) => KINDS[k as Kind].name.toLowerCase()),
    ]
      .filter(Boolean)
      .join(' · '),
    main: out[0]?.market ?? null,
    charts: out,
    kinds,
    not: [...no],
  };
}

/** Tabs of these stand together under the charts. */
const LISTS: readonly string[] = ['positions', 'orders', 'history', 'funding'];
/** Panels in `rows` lines, the shorter lines first. */
function lines(cells: readonly Group[], rows: number, know: Know): Node {
  const out: Node[] = [];
  for (let i = 0, r = 0; r < rows; r++) {
    const line = cells.slice(i, (i += Math.floor((cells.length + r) / rows)));
    out.push(line.length === 1 ? line[0]! : { dir: 'row', parts: line, sizes: line.map((g) => know(g.on).likes.w) });
  }
  return out.length === 1 ? out[0]! : { dir: 'col', parts: out, sizes: out.map(() => 1) };
}
/**
 * What was asked for and the approved desk doesn't have. It shares the place of the lists, or stands under the charts, or fills a desk without them.
 * Nothing is left out: with too little room for all, the last ones wait behind the others' tabs.
 */
function* joining(
  tree: Node | null,
  more: readonly Id[],
  boxes: Readonly<Record<Id, Box>>,
  w: number,
  h: number,
  know: Know,
): Generator<Node> {
  const open = tree ? groups(tree).filter((g) => know(g.tabs[0]!).tall === undefined) : [],
    of = (kinds: readonly string[]): Group | undefined => open.find((g) => g.tabs.some((t) => kinds.includes(boxes[t]!.kind))),
    list = of(LISTS),
    chart = of(['chart']),
    high = (tree && chart && stand(tree, { x: 0, y: 0, w, h }, know).groups.get(chart.g)?.h) || h;
  for (let n = more.length; n; n--) {
    const cells = more.slice(0, n).map((id, i): Group => ({ g: id, tabs: [id, ...more.slice(n).filter((_, k) => k % n === i)], on: id }));
    const all = list ? [list, ...cells] : cells;
    for (let rows = 1; rows <= all.length; rows++) {
      const band = lines(all, rows, know);
      if (!tree) yield band;
      else if (list) yield plant(tree, list.g, band, know);
      else if (chart)
        yield plant(tree, chart.g, { dir: 'col', parts: [chart, band], sizes: [Math.max(1, high - 240 * rows), 236 * rows] }, know);
      else yield tidy({ dir: 'row', parts: [tree, band], sizes: [least(tree, 'w', know) * 1.5, w] }, know);
    }
  }
}
/** The desk that was said, for this space. It begins from the approved one, so that everything has the place a hand knows. */
export function built(s: Said, w: number, h: number, kinds: Kinds): Desk {
  const base = ready('trading', w, h, kinds),
    wide = w >= 1850,
    one = new Set(s.charts.map((c) => c.market)).size <= 1;
  const keep = (id: Id): boolean => {
    const k = base.boxes[id]!.kind;
    return k === 'chart'
      ? s.charts.length > 0
      : s.not.includes(k)
        ? false
        : k === 'strip'
          ? s.kinds.includes(k) || (one && s.charts.length > 0 && s.kinds.length > 0)
          : s.kinds.includes(k) ||
            (s.kinds.includes('positions') && (k === 'orders' || k === 'history' || k === 'funding') && !id.endsWith('2'));
  };
  const boxes: Record<Id, Box> = Object.fromEntries(Object.entries(base.boxes).filter(([id]) => keep(id)));
  const all = knows(base.boxes, kinds),
    left = without(
      base.tree,
      Object.keys(base.boxes).filter((id) => !keep(id)),
      all,
    );
  let tree: Node | null = left;
  // A box that was asked for by name stands open: on a small screen it would hide behind a tab.
  for (const k of s.kinds) {
    if (['positions', 'orders'].includes(k)) continue;
    const mine = tree ? groups(tree).filter((g) => g.tabs.some((t) => boxes[t]!.kind === k)) : [];
    if (mine.some((g) => boxes[g.on]!.kind === k)) continue;
    const g = mine.find(({ on }) => !['chart', 'ticket', 'book', ...s.kinds].includes(boxes[on]!.kind));
    if (tree && g) tree = plant(tree, g.g, { ...g, on: g.tabs.find((t) => boxes[t]!.kind === k)! }, all);
  }
  if (tree && s.kinds.includes('book') && s.kinds.includes('trades') && !wide) {
    const g = groupOf(tree, 'book1');
    if (g?.tabs.includes('trades1') && w >= 1090)
      tree = plant(
        tree,
        g.g,
        {
          dir: 'col',
          parts: [
            { ...g, tabs: ['book1'], on: 'book1' },
            { g: 'tape', tabs: ['trades1'], on: 'trades1' },
          ],
          sizes: [64, 36],
        },
        all,
      );
  }
  const of = (i: number): Box => {
    const c = s.charts[i]!;
    return {
      kind: 'chart',
      link: c.market === s.main ? 1 : 0,
      market: c.market === s.main ? null : c.market,
      chosen: c.step ? { step: c.step } : undefined,
    };
  };
  if (s.charts.length) boxes['chart1'] = of(0);
  const more = s.kinds.filter((k) => !Object.values(base.boxes).some((b) => b.kind === k)).map((k) => `${k}1`);
  for (const id of more) boxes[id] = { kind: id.slice(0, -1), link: 1, market: null, chosen: undefined };
  // Beside them the positions keep room for rows: at their least only their head would stand there, and an open trade out of sight.
  const list = kinds.get('positions'),
    roomy: Kinds = list ? new Map([...kinds, ['positions', { ...list, least: { ...list.least, h: Math.max(150, list.least.h) } }]]) : kinds,
    know = knows(boxes, roomy);
  const done = (t: Node, kinds: Kinds): Desk => {
    const know = knows(boxes, kinds);
    return s.charts.length
      ? withCharts({ tree: settle(t, w, h, know), boxes }, s.charts.length, w, h, kinds, of)
      : { tree: settle(suit(tidy(t, know), w, h, boxes, kinds), w, h, know), boxes };
  };
  if (!more.length) return done(tree ?? base.tree, kinds);
  let last: Node | null = null,
    best: { desk: Desk; score: number; open: number } | null = null;
  for (const t of joining(tree && settle(tree, w, h, all), more, boxes, w, h, know)) {
    last = t;
    const seen = groups(t).filter((g) => more.includes(g.on));
    if (best && seen.length < best.open) break;
    if (!fits(t, w, h, know)) continue;
    const desk = done(t, roomy);
    // The charts may have sent them behind a tab again.
    if (!seen.every((g) => groupOf(desk.tree, g.on)?.on === g.on)) continue;
    // Of all ways the one whose smallest panel, list or chart has the most of the room it likes.
    const at = stand(desk.tree, { x: 0, y: 0, w, h }, knows(desk.boxes, roomy)).groups,
      score = Math.min(
        ...groups(desk.tree).flatMap((g) => {
          if (![...more, 'positions1'].includes(g.on) && desk.boxes[g.on]!.kind !== 'chart') return [];
          const r = at.get(g.g)!,
            { good, likes } = know(g.on),
            wide = g.on === 'positions1' ? (good ?? likes).w : likes.w;
          return Math.min(1, r.w / wide) * Math.min(1, r.h / likes.h);
        }),
      );
    if (!best || score > best.score) best = { desk, score, open: seen.length };
  }
  return best?.desk ?? done(last!, kinds);
}

const listed = (all: readonly string[]): string => all.join(', ').replace(/, ([^,]*)$/, ' and $1');
/** What Enter does with the markets somebody named, on a desk with `n` charts beside the main one. */
export function besideWords(names: readonly string[], n: number): { title: string; note: string; off?: string } {
  const left = names.slice(n),
    title = `${listed(n ? names.slice(0, n) : names)} beside the main chart`;
  if (!n) return { title, note: '', off: 'No chart stands beside the main one. Add one first.' };
  if (!left.length) return { title, note: '' };
  return {
    title,
    note: `Only ${n === 1 ? '1 chart stands' : `${n} charts stand`} there, so ${listed(left)} ${left.length === 1 ? 'is' : 'are'} left out`,
  };
}
