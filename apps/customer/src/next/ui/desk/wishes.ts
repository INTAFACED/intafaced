/**
 * What the desk itself does when it is said in ordinary words: "ema 200", "highest funding", "hide order book", "split screen eth sol", "log scale". Each is
 * the same change its button makes, with the desk's own Undo. Null: the words are about something else, and nothing half understood is made of them.
 */
import type { Place } from '../../base/command';
import type { MarketId } from '../../plug';
import type { ChartChoice } from './chart';
import { drawAsked, type ForAll } from './chart/draw-asked';
import { type Shape, toolOf } from './chart/drawings';
import { fit, nameOf, STUDIES, type Study, type Used } from './chart/own-studies';
import { charts } from './boxes/desks';
import { KINDS, type Kind } from './boxes/kinds';
import { groups, ids, type Id } from './boxes/layout';
import type { Store } from './boxes/store';
import { SORTS, type Sort } from './parts/scanner-rules';
import { movedBy } from '../../base/command/moved-by';
import { ownOff, ownWish } from './own-wishes';
import { setWish } from './set-wishes';
import { conditionWords, settled, type Condition, type Metric, type ScannerChosen } from './parts/scans';

export interface Wishes {
  store: Store;
  /** The chart Search was opened over, else the first one. Read again at the press. */
  chart(): { id: Id; set: ChartChoice; name: string } | null;
  /** The cursor goes into this panel. */
  to(id: Id | null): void;
  /** Closes Search. */
  done(): void;
  /** The desk that was said: "btc eth charts". */
  says(text: string): Place | null;
  /** The sets of indicators somebody saved, as they are kept. */
  sets: { read(): readonly unknown[]; keep(next: readonly unknown[]): void };
}
export const place = (id: string, title: string, note: string, go: () => void, off?: string): Place => ({
  id,
  title,
  kind: 'setting',
  now: () => note,
  go,
  ...(off ? { off } : {}),
});

// ---------------------------------------------------------------- indicators

const CALLED: Readonly<Record<string, string>> = {
  ma: 'sma',
  'simple moving average': 'sma',
  'exponential moving average': 'ema',
  'moving average': 'sma',
  bollinger: 'bb',
  bollingers: 'bb',
  'bollinger band': 'bb',
  boll: 'bb',
  bbands: 'bb',
  ichimoku: 'ichi',
  stochastics: 'stoch',
  keltner: 'kc',
  donchian: 'dc',
  psar: 'sar',
  'stochastic rsi': 'srsi',
  'stoch rsi': 'srsi',
  'super trend': 'st',
};
const NAMES: ReadonlyMap<string, Study> = new Map([
  ...STUDIES.flatMap((s) => [s.id, s.name, s.short].map((n) => [n.toLowerCase(), s] as const)),
  ...Object.entries(CALLED).flatMap(([name, id]) => {
    const s = STUDIES.find((x) => x.id === id);
    return s ? [[name, s] as const] : [];
  }),
]);
const LONG = [...NAMES.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[^\w ]/g, '\\$&')),
  STUDY = new RegExp(
    `^(?:(\\d+(?:[ ,/]+(?:and )?\\d+)*)[ -]*(?:day |period |bar )?)?(${LONG.join('|')})s?((?:[ ,/(]+(?:and )?\\d+(?:\\.\\d+)?\\)?)*)$`,
  ),
  ADDS = /^(?:(?:please|can you) )?(?:add|show|put|plot|draw|turn on|enable|insert|use|give me)(?: me)?(?: an?| the| my)? /,
  DROPS =
    /^(?:(?:please|can you) )?(?:remove|delete|hide|take off|take away|turn off|disable|drop|get rid of|clear)(?: all)?(?: an?| the| my)? /,
  TAIL = / (?:indicators?|study|studies|line|overlay|(?:on|to|from|off)(?: (?:the|my|this))? charts?|on|off)$/;
function study(w: Wishes, text: string): Place | null {
  const drops = DROPS.test(text) || text.endsWith(' off'),
    said = text.replace(DROPS, '').replace(ADDS, '').replace(TAIL, '').replace(TAIL, '').trim(),
    all =
      drops &&
      /^(?:(?:all|my|the|every) )*(?:indicators?|studies|overlays|everything (?:on|from) (?:the )?chart|(?:the )?chart)$/.test(said),
    hit = all ? null : STUDY.exec(said),
    one = hit && NAMES.get(hit[2]!);
  if (!all && !one) return null;
  const at = w.chart();
  const change = (title: string, next: (now: readonly Used[]) => readonly Used[], off?: string): Place =>
    place(
      'wish-study',
      title,
      at?.name ?? '',
      () => {
        const now = w.chart();
        w.done();
        if (now) w.store.set1(now.id, { chosen: { ...now.set, studies: next(now.set.studies) } }, title);
      },
      at ? off : 'No chart stands on this desk.',
    );
  if (all)
    return change('Take all indicators off', () => [], at && !at.set.studies.length ? 'No indicator stands on this chart.' : undefined);
  if (!hit || !one) return null;
  const numbers = `${hit[1] ?? ''} ${hit[3] ?? ''}`.match(/\d+(?:\.\d+)?/g) ?? [],
    /** "ema 20 50 200" are three lines, "macd 12 26 9" is one. */
    sets = one.inputs.length === 1 && numbers.length > 1 ? numbers.map((n) => [n]) : [numbers],
    made = sets.map((ns) => one.inputs.map((input, i) => (ns[i] === undefined ? input.first : (fit(input, ns[i]!) ?? input.first)))),
    same = (u: Used, p: readonly number[]): boolean => u.id === one.id && u.p.join() === p.join(),
    names = made.map((p) => nameOf({ key: '', id: one.id, p })),
    on = at?.set.studies ?? [];
  if (numbers.length > Math.max(one.inputs.length, one.inputs.length === 1 ? 6 : 0)) return null;
  if (drops) {
    const gone = (u: Used): boolean => (numbers.length ? made.some((p) => same(u, p)) : u.id === one.id),
      title = numbers.length ? names.join(', ') : one.short;
    return change(
      `Take off ${title}`,
      (now) => now.filter((u) => !gone(u)),
      at && !on.some(gone) ? `${title} isn’t on this chart.` : undefined,
    );
  }
  // Without a number of its own the place "Add RSI" already does it, and takes it off again.
  if (!numbers.length && !(hit[2]! in CALLED)) return null;
  const fresh = made.filter((p) => !on.some((u) => same(u, p)));
  return change(
    `Add ${names.join(', ')}`,
    (now) => [
      ...now,
      ...made.filter((p) => !now.some((u) => same(u, p))).map((p, i) => ({ key: one.id + Date.now().toString(36) + i, id: one.id, p })),
    ],
    fresh.length ? undefined : `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} already on this chart.`,
  );
}

const PROFILE =
  /^(?:(vpvr|visible range|screen)|(vpsv|daily|day|each day)|(sessions?|asian?|tokyo|london|new york|asia london new york)(?: sessions?)?)?(?: ?(?:volume profiles?|(?:visible range|daily|session) volume|poc|point of control|value area))?$/;
/** How much was traded at each price, on the chart itself. "Volume by price" is the panel. */
function traded(w: Wishes, text: string): Place | null {
  const drops = DROPS.test(text) || text.endsWith(' off'),
    said = text.replace(DROPS, '').replace(ADDS, '').replace(TAIL, '').trim(),
    hit = /vol|vp|poc|control|value|session/.test(said) ? PROFILE.exec(said) : null;
  if (!hit) return null;
  const at = w.chart(),
    now = at?.set.profile,
    how = drops ? undefined : hit[3] ? 'sessions' : hit[2] ? 'days' : 'screen',
    title = drops
      ? 'Take the volume profile off'
      : hit[3]
        ? 'Volume profile of Asia, London and New York'
        : hit[2]
          ? 'Daily volume profile'
          : 'Visible range volume profile';
  return place(
    'wish-profile',
    title,
    at?.name ?? '',
    () => {
      const now = w.chart();
      w.done();
      if (now) w.store.set1(now.id, { chosen: { ...now.set, profile: how } }, title);
    },
    !at
      ? 'No chart stands on this desk.'
      : now !== how
        ? undefined
        : drops
          ? 'No volume profile stands on this chart.'
          : 'It stands on this chart.',
  );
}

// ---------------------------------------------------------------- how a chart is drawn

const SCALE: Readonly<Record<string, readonly [ChartChoice['scale'], string]>> = {
  log: ['log', 'Logarithmic scale'],
  logarithmic: ['log', 'Logarithmic scale'],
  linear: ['linear', 'Linear scale'],
  percent: ['percent', 'Percent scale'],
  percentage: ['percent', 'Percent scale'],
};
const STYLE: Readonly<Record<string, readonly [ChartChoice['style'], string]>> = {
  candles: ['candles', 'Candles'],
  candlesticks: ['candles', 'Candles'],
  candlestick: ['candles', 'Candles'],
  'hollow candles': ['hollow', 'Hollow candles'],
  bars: ['bars', 'Bars'],
  bar: ['bars', 'Bars'],
  line: ['line', 'Line'],
  area: ['area', 'Area'],
  'heikin ashi': ['heikin', 'Heikin-Ashi'],
  'heikin-ashi': ['heikin', 'Heikin-Ashi'],
  heikin: ['heikin', 'Heikin-Ashi'],
  heikinashi: ['heikin', 'Heikin-Ashi'],
};
const RESULTS =
  /^(?:(?:show|open)(?: me)? )?(?:my )?(?:results|(?:trade |trading )?journal|(?:trade |trading )?(?:stats|statistics|performance)|how (?:am i doing|do i trade))$/;
const NOTES =
  /^(?:(?:show|open|find|see|read)(?: me)? )?(?:(?:my|a|the) )?(?:(?:trade |trading )?notes?|(?:trade |trading )?setups|closed trades)$|^(?:add|write|make|take) (?:a |my )?(?:trade )?note$/;
/** History, opened at one of its lists. */
function results(w: Wishes, text: string): Place | null {
  if (RESULTS.test(text))
    return place('wish-results', 'Results of your closed trades', 'Win rate, averages, profit factor · History', () =>
      history(w, 'Results'),
    );
  if (NOTES.test(text))
    return place('wish-notes', 'Your notes and setups', 'Beside each closed trade · History', () => history(w, 'Closed trades'));
  return null;
}
function history(w: Wishes, list: string): void {
  w.done();
  const now = w.store.read().desk,
    there = ids(now.tree).find((x) => now.boxes[x]?.kind === 'history');
  if (there) w.store.show(there);
  const id = there ?? w.store.add('history');
  w.to(id);
  // The panel's file may still be on its way.
  let tries = 40;
  const look = (): void => {
    const tab = [...document.querySelectorAll<HTMLElement>(`[data-box="${id}"] .historyNav button`)].find(
      (b) => (b.dataset.en ?? b.textContent) === list,
    );
    if (tab) tab.click();
    else if (tries-- > 0) setTimeout(look, 50);
  };
  look();
}
function drawn(w: Wishes, text: string): Place | null {
  const said = text.replace(/^(?:(?:switch|change|set) (?:the )?(?:chart )?to|show|use|turn on|make (?:the |my )?chart) /, '').trim(),
    scale = /^(?:(?:the )?(?:chart|scale) )?(\w+)(?: (?:scale|chart|axis|mode))+$|^(?:scale|axis) (?:to )?(\w+)$/.exec(said),
    one = SCALE[scale?.[1] ?? scale?.[2] ?? ''] ?? (said === 'log' ? SCALE['log'] : undefined),
    style = STYLE[said.replace(/ (?:charts?|style)$/, '')];
  if (!one && !(style && (/chart|candle|heikin|style/.test(text) || text !== said))) return null;
  const at = w.chart();
  const title = one ? one[1] : `Chart as ${style![1].toLowerCase()}`,
    now = at && (one ? at.set.scale === one[0] : at.set.style === style![0]);
  return place(
    'wish-drawn',
    title,
    at?.name ?? '',
    () => {
      const now = w.chart();
      w.done();
      if (now) w.store.set1(now.id, { chosen: { ...now.set, ...(one ? { scale: one[0] } : { style: style![0] }) } }, title);
    },
    !at ? 'No chart stands on this desk.' : now ? 'This chart is drawn that way already.' : undefined,
  );
}
/** What traders call each tool. Said alone only where it can be nothing else: the long and the short are trades then, and a volume profile an indicator. */
const TOOLS: readonly (readonly [RegExp, Shape, alone?: true])[] = [
  [/^trend ?lines?$/, 'line', true],
  [/^lines?$/, 'line'],
  [/^rays?$/, 'ray'],
  [/^(?:extended|infinite|endless) (?:trend ?)?lines?$/, 'extended', true],
  [/^horizontal rays?$/, 'hray', true],
  [/^(?:horizontal|support|resistance)(?: and resistance)? (?:lines?|levels?)$/, 'level', true],
  [/^(?:support|resistance|support and resistance|levels?)$/, 'level'],
  [/^vertical lines?$/, 'vertical', true],
  [/^(?:parallel|price|trend) channels?$/, 'channel', true],
  [/^channels?$/, 'channel'],
  [/^(?:andrew'?s'? )?pitch ?forks?$/, 'pitchfork', true],
  [/^(?:regression|regression (?:trend|channel|line)|linear regression(?: channel)?)$/, 'regression', true],
  [/^(?:info lines?|trend ?lines? with (?:figures|info))$/, 'info', true],
  [/^arrows?$/, 'arrow', true],
  [/^(?:paths?|polylines?|zig ?zag lines?)$/, 'path'],
  [/^(?:ellipses?|ovals?|circles?)$/, 'ellipse', true],
  [/^triangles?$/, 'triangle', true],
  [/^(?:call ?outs?|speech bubbles?)$/, 'callout', true],
  [/^(?:elliott?(?: impulse| motive)?(?: waves?)?|impulse waves?|12345 waves?)$/, 'impulse', true],
  [/^(?:elliott? corrections?|abc corrections?|abc waves?|corrective waves?)$/, 'correction', true],
  [/^(?:xabcd|harmonics?|gartley|butterfly|crab|bat)(?: patterns?)?$/, 'xabcd'],
  [/^(?:brush(?:es)?|paint ?brush|free ?hand(?: lines?| drawing)?)$/, 'brush', true],
  [/^(?:box(?:es)?|rectangles?|(?:supply |demand |price )?zones?|order blocks?)$/, 'box'],
  [/^(?:trend[- ]based )?fib(?:onacci)?s? (?:extensions?|targets?|projections?)$/, 'extension', true],
  [/^fib(?:onacci)?s?(?: retracements?| levels?)?$/, 'fib', true],
  [/^(?:texts?|notes?|labels?)$/, 'text'],
  [/^(?:ruler|measuring tool|measure tool)$/, 'measure', true],
  [/^measure$/, 'measure'],
  [/^price range$/, 'prices'],
  [/^(?:date|time) range$/, 'dates'],
  [/^(?:fixed range )?volume profiles?$/, 'profile'],
  [/^(?:anchored vwaps?|avwap|vwap from (?:an? |this |one )?candle)$/, 'vwap', true],
  [/^long positions?$/, 'long'],
  [/^short positions?$/, 'short'],
];
const ALL = /^(hide|show|lock|unlock|remove|delete|clear)(?: all)?(?: (?:the|my))? (?:drawings?|(?:trend ?)?lines(?: on (?:the )?chart)?)$/;
const DOES: Record<ForAll, string> = {
  hide: 'Hide all drawings',
  show: 'Show all drawings',
  lock: 'Lock all drawings',
  unlock: 'Unlock all drawings',
  remove: 'Remove all drawings',
};
/** The same as the presses over the list in the chart's Draw menu. Undo takes back each of them. */
function allDrawn(w: Wishes, text: string): Place | null {
  const said = ALL.exec(text)?.[1];
  if (!said) return null;
  const all = said === 'delete' || said === 'clear' ? 'remove' : (said as ForAll),
    at = w.chart();
  return place(
    'wish-drawings',
    DOES[all],
    at?.name ?? '',
    () => {
      w.done();
      setTimeout(() => drawAsked.set({ box: at!.id, ask: { all } }));
    },
    at ? undefined : 'No chart stands on this desk.',
  );
}
/** One of the chart's tools, in hand at once. Without a name of one: the menu in which they are picked. */
function draws(w: Wishes, text: string): Place | null {
  const said = /^(?:(draw|add|put)(?: (?:an?|the|some))? ?)?(.*?)(?: tool)?(?: on (?:the |my )?chart)?$/.exec(text),
    name = said?.[2] ?? '',
    tool = toolOf(TOOLS.find(([re, , alone]) => re.test(name) && (alone || said?.[1]))?.[1]),
    menu = (said?.[1] === 'draw' && !name) || /^(?:drawing tools?|drawings?)$/.test(text);
  if (!tool && !menu) return null;
  const at = w.chart();
  return place(
    'wish-draw',
    tool ? `Draw on the chart: ${tool.name}` : 'Draw on the chart',
    `${tool ? 'Takes it in hand' : 'Opens the lines and shapes'} · ${at?.name ?? ''}`,
    () => {
      w.done();
      setTimeout(() =>
        tool
          ? drawAsked.set({ box: at!.id, ask: { tool: tool.shape } })
          : document.querySelector<HTMLElement>(`[data-box="${at!.id}"] button:is([aria-label="Draw"], [data-en="Draw"])`)?.click(),
      );
    },
    at ? undefined : 'No chart stands on this desk.',
  );
}

// ---------------------------------------------------------------- panels

/** Names the box itself doesn't know, so they lead to their panel also when they are said alone. */
const SLANG: Readonly<Record<string, Kind>> = {
  dom: 'book',
  'time and sales': 'trades',
  'order form': 'ticket',
  'order ticket': 'ticket',
  screener: 'scanner',
  'depth chart': 'depth',
  'market depth': 'depth',
  'order book depth': 'depth',
  liquidity: 'depth',
  slippage: 'depth',
  'market profile': 'profile',
  cvd: 'flow',
  delta: 'flow',
  'order flow': 'flow',
  'large prints': 'blocks',
  'big trades': 'blocks',
  'whale trades': 'blocks',
};
const PANEL: Readonly<Record<string, Kind>> = {
  ...Object.fromEntries(
    Object.entries(KINDS).flatMap(([kind, { name }]) => (kind === 'chart' ? [] : [[name.toLowerCase(), kind as Kind]])),
  ),
  ...SLANG,
  book: 'book',
  orderbook: 'book',
  tape: 'trades',
  list: 'watchlist',
  fills: 'history',
};
const LET_GO =
    /^(?:(?:please|can you) )?(?:hide|remove|take away|get rid of|turn off|minimi[sz]e)(?: the| my)? (.+?)(?: (?:panel|widget|box|window))?$/,
  /** "Close positions" is about trades, so a panel is only closed where it can be nothing else. */
  SHUT = /^close(?: the| my)? (.+?)(?: (panel|widget|box|window))?$/,
  BRING = /^(?:show|open|bring back|where is|where's|find)(?: me)?(?: the| my| an?)? (.+?)(?: (?:panel|widget|box|window))?$/;
const TRADED = new Set<Kind>(['positions', 'orders', 'account', 'funding', 'history', 'watchlist']);
function panel(w: Wishes, said: string): Place | null {
  const text = said.replace(/ (?:today|(?:this|last|past) (?:week|month|year))$/, '');
  const hide = LET_GO.exec(text),
    shut = hide ? null : SHUT.exec(text),
    bring = hide || shut ? null : BRING.exec(text),
    kind = PANEL[(hide ?? shut ?? bring)?.[1] ?? text];
  if (!kind || (!hide && TRADED.has(kind) && !shut?.[2] && !(text in SLANG))) return null;
  if (!hide && !shut && !bring && !(text in SLANG)) return null;
  const { name } = KINDS[kind],
    { desk } = w.store.read(),
    here = ids(desk.tree).filter((id) => desk.boxes[id]?.kind === kind);
  if (hide || shut)
    return place(
      'wish-hide',
      `Hide ${name}`,
      here.length ? 'Undo brings it back' : '',
      () => {
        w.done();
        const now = w.store.read().desk;
        w.store.close(
          ids(now.tree).filter((id) => now.boxes[id]?.kind === kind),
          name,
        );
      },
      here.length ? undefined : `${name} isn’t on this desk.`,
    );
  const front = new Set(groups(desk.tree).map((g) => g.on));
  return place(
    'wish-panel',
    here.length ? `Show ${name}` : `Add ${name}`,
    here.some((id) => front.has(id)) ? 'It stands on this desk' : here.length ? 'It waits behind a tab' : 'A new panel on this desk',
    () => {
      w.done();
      const now = w.store.read().desk,
        id = ids(now.tree).find((x) => now.boxes[x]?.kind === kind);
      if (id) w.store.show(id);
      w.to(id ?? w.store.add(kind));
    },
  );
}

// ---------------------------------------------------------------- the scanner

const BUSY = 1e6 as const;
const TIME = String.raw`(?: (?:right )?now| today| (?:in |over )?(?:the )?(?:last |past )?(?:24 ?h(?:ours)?|day))?`,
  THINGS = String.raw`(?: (?:coins?|markets?|tokens?|pairs?|perps?|movers?))?`;
const line = (words: string): RegExp =>
  new RegExp(
    `^(?:(?:show|find|list|see|give)(?: me)? )?(?:the |coins? (?:with|by) (?:the )?|which coins? (?:have|has) (?:the )?)?(?:${words})${THINGS}${TIME}$`,
  );
/** What is asked for, in the scanner's own columns: the title, and what the panel holds then. */
const SCANS: readonly (readonly [RegExp, string, ScannerChosen])[] = [
  [
    line(
      String.raw`(?:what(?:'s| is| has)? )?(?:moved|moving|moves)(?: the)?(?: most)?|(?:biggest |top |big )?movers|what is moving|most volatile|volatil\w*`,
    ),
    'What moved most',
    { sort: 'out' },
  ],
  [
    line('(?:top |biggest |best )*(?:gainers?|winners|up most|pumping|pumps|performers)|strongest|what is pumping'),
    'Biggest gains in 24 hours',
    { sort: 'day' },
  ],
  [
    line('(?:top |biggest |worst )*(?:losers?|down most|dumping|dumps)|weakest|what is dumping'),
    'Biggest losses in 24 hours',
    { sort: 'day', up: true },
  ],
  [
    line(
      '(?:highest|high|most|top|biggest|best|positive|crowded) funding(?: rates?)?|funding (?:rates|scanner|screener|high|highest)|crowded longs',
    ),
    'Highest funding',
    { sort: 'funding' },
  ],
  [
    line('(?:lowest|low|negative|most negative) funding(?: rates?)?|crowded shorts|shorts pay'),
    'Lowest funding',
    { sort: 'funding', up: true },
  ],
  [
    line('(?:most|highest|top|biggest)(?: traded| volume| by volume)|volume leaders|(?:highest |top )?24h volume|most active|busiest'),
    'Most traded in 24 hours',
    { sort: 'volume' },
  ],
  [
    line('(?:unusual|rising|relative|spiking|sudden) volume|volume (?:spikes?|spiking|rising|up|increase)|rvol'),
    'Busier than usual this hour',
    { sort: 'turnover' },
  ],
  [
    line(
      '(?:oi|open interest)(?: (?:increase|increasing|rising|up|change|changes|growing|gainers|jump|spikes?))|(?:rising|increasing|growing) (?:oi|open interest)',
    ),
    'Open interest that grew most',
    { sort: 'interest' },
  ],
  [
    line(
      '(?:oi|open interest) (?:decrease|decreasing|falling|down|shrinking|dropping|drop|losers)|(?:falling|decreasing|shrinking|dropping) (?:oi|open interest)',
    ),
    'Open interest that fell most',
    { sort: 'interest', up: true },
  ],
  [line('(?:highest|most|top|biggest|largest) (?:oi|open interest)'), 'Most open interest', { sort: 'open' }],
  [
    line(
      '(?:out ?performing|beating|stronger than|leading|leaders? (?:vs|against)|strong against) (?:btc|bitcoin)|relative strength|(?:btc )?leaders',
    ),
    'Stronger than Bitcoin',
    { span: 4, sort: 'strength' },
  ],
  [
    line('(?:under ?performing|weaker than|losing to|lagging) (?:btc|bitcoin)|laggards'),
    'Weaker than Bitcoin',
    { span: 4, sort: 'strength', up: true },
  ],
  [
    line('break ?outs?|breaking out|(?:near|at|close to) (?:the )?(?:daily |24h |day )?highs?|new highs?'),
    'Breakouts',
    {
      span: 4,
      sort: 'strength',
      floor: 1e7,
      when: [
        { of: 'strength', way: 'least', than: 2 },
        { of: 'turnover', way: 'least', than: 1.5 },
        { of: 'range', way: 'least', than: 90 },
      ],
    },
  ],
  [
    line('break ?downs?|breaking down|(?:near|at|close to) (?:the )?(?:daily |24h |day )?lows?|new lows?'),
    'Breakdowns',
    {
      span: 4,
      sort: 'strength',
      up: true,
      floor: 1e7,
      when: [
        { of: 'strength', way: 'most', than: -2 },
        { of: 'turnover', way: 'least', than: 1.5 },
        { of: 'range', way: 'most', than: 10 },
      ],
    },
  ],
  [line('over ?sold|dips?|dip buys?'), 'Oversold', { sort: 'rsi', up: true, when: [{ of: 'rsi', way: 'below', than: 30 }] }],
  [line('over ?bought'), 'Overbought', { sort: 'rsi', when: [{ of: 'rsi', way: 'above', than: 70 }] }],
];
const COLUMN: Readonly<Record<string, Metric>> = {
  rsi: 'rsi',
  'rsi 14': 'rsi',
  funding: 'funding',
  'funding rate': 'funding',
  oi: 'open',
  'open interest': 'open',
  change: 'day',
  '24h': 'day',
  '24h change': 'day',
  gain: 'day',
  volume: 'turnover',
};
const RULE =
  /^(?:(?:coins?|markets?|everything|all|show(?: me)?|find|scan(?: for)?|with|where|that have|which have|have) )*([a-z0-9]+(?: [a-z0-9]+)?) ?(below|under|less than|above|over|more than|greater than|at least|at most|<=?|>=?) ?(-?\d+(?:\.\d+)?) ?(%|x|×|m)?$/;
function rules(text: string): readonly Condition[] | null {
  const out: Condition[] = [];
  for (const part of text.split(/ (?:and|with|&) |, /)) {
    const moved = movedBy(part, true);
    if (moved && !out.some((x) => x.of === 'day')) {
      const [down, than] = [moved.way < 0, Number(moved.than)];
      out.push({ of: 'day', way: moved.more ? (down ? 'below' : 'above') : down ? 'most' : 'least', than: down ? -than : than });
      continue;
    }
    const hit = RULE.exec(part.trim()),
      of = hit && COLUMN[hit[1]!];
    if (!hit || !of || out.some((x) => x.of === of)) return null;
    // Volume is compared with the hours before, in times. "Volume over 10m" is another figure, and the scanner filters by it elsewhere.
    if (of === 'turnover' && !/x|×/.test(hit[4] ?? '')) return null;
    out.push({
      of,
      way: /^(?:below|under|less than|<)$/.test(hit[2]!)
        ? 'below'
        : /^(?:at most|<=)$/.test(hit[2]!)
          ? 'most'
          : /^(?:at least|>=)$/.test(hit[2]!)
            ? 'least'
            : 'above',
      than: Number(hit[3]),
    });
  }
  return out.length ? out : null;
}
const sortable = (of: string): Sort => SORTS.find((x) => x === of) ?? 'turnover';
function scans(w: Wishes, text: string): Place | null {
  const hit = SCANS.find(([re]) => re.test(text)),
    when = hit ? null : rules(text);
  if (!hit && !when) return null;
  const set: ScannerChosen = hit
      ? { floor: BUSY, ...hit[2] }
      : { floor: BUSY, sort: sortable(when![0]!.of), up: /below|most/.test(when![0]!.way), when: when! },
    all = settled(set),
    title = hit ? hit[1] : when!.map((x) => conditionWords(x, all.span)).join(', ');
  return place(
    'wish-scan',
    title,
    ['Scanner', ...(hit ? all.when.map((x) => conditionWords(x, all.span)) : []), 'Volume $1M+']
      .slice(0, all.floor === BUSY ? undefined : -1)
      .join(' · '),
    () => {
      w.done();
      const { desk } = w.store.read(),
        there = ids(desk.tree).filter((id) => desk.boxes[id]?.kind === 'scanner'),
        front = new Set(groups(desk.tree).map((g) => g.on)),
        id = there.find((x) => front.has(x)) ?? there[0];
      if (id) {
        w.store.set1(id, { chosen: set }, title);
        w.store.show(id);
      }
      w.to(id ?? w.store.add('scanner', { chosen: set }));
    },
  );
}

// ---------------------------------------------------------------- several charts, and the desk as a whole

const SIDE = /\b(?:split ?-?screen|split(?: view| the screen)?|side by side|next to each other|multi ?-?charts?|dual charts?)\b/;
function split(w: Wishes, text: string): Place | null {
  if (!SIDE.test(text)) return null;
  const left = text
    .replace(SIDE, ' ')
    .replace(/\b(?:vs|versus|and|with|for|in|of|the|&|\+)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return w.says(left ? `${left} charts` : '2 charts');
}
const KEEP =
    /^save (?:my |the |this |these )?(?:chart|setup|set-up|layout|desk|workspace)(?: (?:template|setup|set-up|layout))?(?: (?:as|called|named) (.+))?$/,
  RESET =
    /^(?:reset|restore|default)(?: (?:my|the|this))? ?(?:layout|desk|workspace|panels?|widgets?)$|^(?:layout|desk) reset$|^default layout$/;
export interface DeskWays {
  /** Opens the field for a new desk's name. */
  saveAs(name?: string): void;
  /** The list of desks, where each can be brought back as it came. */
  desks(): void;
}
function whole(w: Wishes, ways: DeskWays, text: string): Place | null {
  const keep = KEEP.exec(text);
  if (keep) {
    const at = /chart|template/.test(text);
    return place(
      'wish-save',
      keep[1] ? `Save this desk as “${keep[1]}”` : 'Save this desk',
      at ? 'With its charts and their indicators' : 'Every panel where it stands',
      () => {
        w.done();
        ways.saveAs(keep[1]);
      },
    );
  }
  return RESET.test(text) ? place('wish-reset', 'Desks', 'Bring this one back as it came', () => (w.done(), ways.desks())) : null;
}

export function deskWish(typed: string, w: Wishes, ways: DeskWays): Place | null {
  const text = typed
    .trim()
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[?!.]+$/, '')
    .replace(/\s+/g, ' ');
  // A formula can be longer than any request, and keeps the name as it was typed.
  const own = ownWish(w, typed);
  if (own) return own;
  if (text.length < 3 || text.length > 90) return null;
  return (
    ownOff(w, text) ??
    setWish(w, text) ??
    study(w, text) ??
    traded(w, text) ??
    scans(w, text) ??
    split(w, text) ??
    results(w, text) ??
    panel(w, text) ??
    drawn(w, text) ??
    allDrawn(w, text) ??
    draws(w, text) ??
    ownWish(w, typed, true) ??
    whole(w, ways, text)
  );
}
/** The chart Search was opened over, as it stands now. Null: it shows another market since, or there is none. */
export function chartOf(
  store: Store,
  first: ChartChoice,
  over: { id: string; market: MarketId } | null | undefined,
  marketOf: (id: Id) => MarketId,
  market: MarketId,
): ReturnType<Wishes['chart']> {
  const { desk } = store.read(),
    all = charts(desk),
    id = over ? over.id : all[0],
    box = id && all.includes(id) ? desk.boxes[id] : undefined;
  if (!id || !box) return null;
  const listing = marketOf(id);
  if (over && listing !== over.market) return null;
  return {
    id,
    set: { ...first, ...(box.chosen as Partial<ChartChoice> | undefined) },
    name: `${listing || market} · Chart ${all.indexOf(id) + 1}`,
  };
}
