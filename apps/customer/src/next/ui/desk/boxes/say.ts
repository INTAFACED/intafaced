/**
 * A desk in one line: "btc 1m 15m 4h with book", "four charts majors 5m", "just the chart". It is read word by word, and only when
 * every word is understood does it become a desk; so a trade or a search is never taken for one.
 */
import type { MarketId, Step } from '../../../plug.ts';
import { type Box, type Desk, type Kinds, knows, ready, suit, withCharts } from './desks.ts';
import { groupOf, type Id, type Node, plant, settle, tidy, without } from './layout.ts';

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
const KINDS: Record<string, string> = {
  book: 'book',
  orderbook: 'book',
  depth: 'book',
  ladder: 'book',
  trades: 'trades',
  tape: 'trades',
  prints: 'trades',
  ticket: 'ticket',
  order: 'ticket',
  positions: 'positions',
  position: 'positions',
  orders: 'orders',
  watchlist: 'watchlist',
  list: 'watchlist',
  markets: 'watchlist',
  account: 'account',
  equity: 'account',
  trading: 'account',
  balance: 'account',
  history: 'history',
  fills: 'history',
  funding: 'funding',
};
const NAMES: Record<string, string> = {
  book: 'order book',
  trades: 'trades',
  ticket: 'order',
  positions: 'positions',
  orders: 'open orders',
  watchlist: 'watchlist',
  account: 'trading',
  history: 'history',
  funding: 'funding',
};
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
  const words = text
    .toLowerCase()
    .replace(/order\s+book/g, 'book')
    .replace(/open\s+orders/g, 'orders')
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
    not = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!,
      step = STEPS[w],
      n = /^\d{1,2}$/.test(w) ? Number(w) : NUMBERS[w];
    if (w === 'without' || w === 'no') {
      not = true;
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
    const kind = KINDS[w];
    if (kind && !(by.has(w) && !sure && !runs.length)) {
      (not ? no : want).add(kind);
      if (!not) sure = true;
      continue;
    }
    if (by.has(w)) {
      runs.push({ market: by.get(w)!, steps: [] });
      continue;
    }
    if (!FILLER.has(w)) return null;
  }
  if (!sure || (not && !no.size)) return null;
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
  if (!out.length && !kinds.length) return null;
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
    note: [out.length === 1 ? '1 chart' : out.length ? `${out.length} charts` : '', ...kinds.map((k) => NAMES[k]!)]
      .filter(Boolean)
      .join(' · '),
    main: out[0]?.market ?? null,
    charts: out,
    kinds,
  };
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
      : k === 'strip'
        ? one && s.charts.length > 0 && s.kinds.length > 0
        : s.kinds.includes(k) ||
          (s.kinds.includes('positions') && (k === 'orders' || k === 'history' || k === 'funding') && !id.endsWith('2'));
  };
  let boxes: Record<Id, Box> = Object.fromEntries(Object.entries(base.boxes).filter(([id]) => keep(id)));
  const all = knows(base.boxes, kinds),
    left = without(
      base.tree,
      Object.keys(base.boxes).filter((id) => !keep(id)),
      all,
    );
  let tree: Node = left ?? base.tree;
  // A box that was asked for by name stands open: on a small screen it would hide behind a tab.
  for (const k of s.kinds) {
    const id = Object.keys(boxes).find((x) => boxes[x]!.kind === k),
      g = id && groupOf(tree, id);
    if (
      id &&
      g &&
      !['positions', 'orders'].includes(k) &&
      g.on !== id &&
      !['chart', 'ticket', 'book'].includes(boxes[g.on]!.kind) &&
      !s.kinds.includes(boxes[g.on]!.kind)
    )
      tree = plant(tree, g.g, { ...g, on: id }, all);
  }
  if (s.kinds.includes('book') && s.kinds.includes('trades') && !wide) {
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
  if (!s.charts.length) return { tree: settle(suit(tidy(tree, all), w, h, boxes, kinds), w, h, all), boxes };
  boxes['chart1'] = of(0);
  return withCharts({ tree: settle(tree, w, h, all), boxes }, s.charts.length, w, h, kinds, of);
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
