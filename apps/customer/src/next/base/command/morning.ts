/**
 * "Set up my morning: ETH and SOL, risk 1% stop 2%, alert me if BTC breaks yesterday's high, no trades before 9". One sentence made into a page of what
 * would happen. Each part of it is a line that the rest of Search already reads, so an alert here is the alert that is typed alone. Nothing is set until the one
 * press, no part of it ever sends an order, and a part that can't be read holds everything back until it is changed or struck.
 */
import type { Dec, Draft, Live, Market, MarketId } from '../../plug.ts';
import { cmp, fromPixel, sign } from '../dec.ts';
import { percent, price } from '../format.ts';
import { clockAt, doneLine, limitLine } from './limits.ts';
import { label } from './markets.ts';
import { watchLine } from './newer-lines.ts';
import { list, marketsOf, val, type Do, type Row, type Seen, type Undo } from './rows.ts';
import { alertLine, marketBy } from './typed.ts';
import { cash } from './words.ts';

const ASKS =
  /^(?:(?:please|pls|can you|let['’]?s|help me)\s+)*(?:(?:set ?up|prepare|plan|start|get ready for)\s+(?:(?:my|the|a|this)\s+)?(?:trading\s+)?(?:morning|day|session)|(?:my\s+|the\s+)?(?:trading\s+)?morning(?:\s+(?:set-?up|routine|plan|page))?|good morning|(?:the\s+)?same\s+(?:morning|set-?up)\s+as\s+(?:yesterday|last time|before))(?![\w'’])[\s:,.!–-]*([\s\S]*)$/i;
const LAST = /^(?:the )?same (?:(?:morning|set-?up|thing) )?as (?:yesterday|last time|before)$|^same again$/i;
/** What was typed after "set up my morning". Null: it is about something else. */
export function morningAsked(text: string): string | null {
  const t = text.trim(),
    a = ASKS.exec(t);
  return a ? (LAST.test(t) ? t : a[1]!.trim()) : null;
}

const TELL = /^(?:please )?(?:set |add |make )?(?:an? )?(?:alert|alarm|notify|ping|wake|tell|let me know)\b/i,
  BEGINS = String.raw`(?:alert|alarm|notify|ping|wake me|tell me|let me know|no (?:new |more )?trad|don['’]?t|do not|block|lock|risk|stop|max|day limit|daily|watch|open |show |charts?\b|same as)`,
  LEVEL = /\b(?:yesterday['’]?s?|(?:the )?(?:previous|prior|last) day['’]?s?|pdh|pdl)(?:\s+(high|low))?\b/i;
/** The parts of a sentence, each as it was typed. "ETH, SOL and BTC" stays one of them. */
export function partsOf(tail: string): string[] {
  const raw = tail
    .replace(/\s+/g, ' ')
    // A comma or a point inside a number is part of it.
    .split(new RegExp(String.raw`\s*[;\n]\s*|\s*,(?!\d{3}\b)\s*|\.(?=\s|$)\s*|\s+(?:and|then|plus)\s+(?=${BEGINS})`, 'i'))
    .map((x) => x.replace(/^(?:and|then|also|plus|with)\s+/i, '').trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const one of raw) {
    const last = out.at(-1),
      names = (x: string): boolean =>
        /^[\w/&+ ]+$/.test(x) && !new RegExp(String.raw`^${BEGINS}`, 'i').test(x) && !/\d/.test(x) && x.split(' ').length < 6;
    // "Risk 1%, stop 2%" is one thing, and so is a row of coins.
    if (last && /^stops?\b.*\d/i.test(one) && /^(?:my )?risk/i.test(last) && !/\bstop/i.test(last)) out[out.length - 1] = `${last} ${one}`;
    else if (last && names(last) && names(one)) out[out.length - 1] = `${last}, ${one}`;
    else if (TELL.test(one)) out.push(...alerts(one));
    else out.push(one);
  }
  return out;
}
/** "Alert me if btc breaks yesterday's high or low", "… if btc hits 90000 and eth hits 3000": one alert each. */
function alerts(one: string): string[] {
  const both = /^(.*\byesterday['’]?s?\s+)(high|low)\s+(?:or|and)\s+(?:(?:the|its|yesterday['’]?s)\s+)?(high|low)$/i.exec(one);
  if (both) return [`${both[1]}${both[2]}`, `${both[1]}${both[3]}`];
  const halves = one.split(/\s+(?:and|or)\s+(?:if\s+|when\s+)?/i),
    whole = (x: string): boolean => /\d/.test(x) || LEVEL.test(x);
  return halves.length > 1 &&
    halves.every(whole) &&
    halves.slice(1).every((x) => /^[a-z]/i.test(x) && !/^(?:above|below|over|under|high|low|yesterday)\b/i.test(x))
    ? halves.map((x, i) => (i ? `alert me if ${x}` : x))
    : [one];
}

export interface Size {
  readonly market: MarketId;
  readonly name: string;
  readonly says: string;
  /** The sentence that opens this trade, and what it is read as. Its own review comes next, never the trade. */
  readonly line: string | null;
  readonly draft: Draft | null;
}
export interface MorningLine {
  /** The same line keeps its name while others change. */
  readonly id: string;
  /** Which part of the sentence it came from. Null: it is there by itself. */
  readonly part: number | null;
  readonly title: string;
  readonly note: string;
  /** What else there is to know of it, for whoever wants to read it. */
  readonly more?: string;
  /** Why it can't be set. It holds the whole press back, except on a line that sets nothing. */
  readonly off: string | null;
  /** `off` is about the moment and not about the words: such an alert is there already. The rest goes without it. */
  readonly skips?: true;
  /** The part in other words, to pick from. */
  readonly next: readonly string[];
  readonly sizes?: readonly Size[];
  /** Absent: it only tells. */
  readonly run?: () => Promise<Ran>;
  /** It leaves this page, so it goes last. */
  readonly leaves?: true;
}
export interface Ran {
  readonly words: string;
  readonly good: boolean;
  readonly undo?: Undo;
}
export interface Morning {
  readonly lines: readonly MorningLine[];
  /** What it was read from. It is read again when one of them changes. */
  readonly from: readonly Pick<Live<unknown>, 'watch'>[];
  /** Null: it can go. */
  readonly holds: string | null;
}

/** What a press on a line of Search does, up to its end. What it would ask first stands on the page already. */
export async function carry(d: Do): Promise<Ran> {
  let now: Do = d;
  for (let i = 0; i < 6; i++) {
    if (now.to === 'late') now = now.make();
    else if (now.to === 'work') now = await now.run();
    else if (now.to === 'told') return { words: now.words, good: now.good, ...(now.undo && { undo: now.undo }) };
    else if (now.to === 'stay') {
      const no = await now.run();
      return no ? { words: no.words, good: false } : { words: now.said ?? 'Done.', good: true, ...(now.undo && { undo: now.undo }) };
    } else if (now.to === 'ask' && !now.ask.fields.length) {
      const then = now.ask.done({});
      if ('words' in then && !('to' in then)) return { words: then.words, good: false };
      now = then as Do;
    } else break;
  }
  return { words: 'This one has more to ask. Type it into Search by itself.', good: false };
}
/** What it would say before it goes: "Cancels 2 orders", "It can't be made shorter". */
function warns(d: Do | undefined): { note: string; off: string | null } {
  let now = d;
  for (let i = 0; now?.to === 'late' && i < 4; i++) now = now.make();
  if (now?.to === 'told') return { note: '', off: now.words };
  return { note: now?.to === 'ask' ? (now.ask.note ?? '').replace(/\n+/g, ' ') : '', off: null };
}

const FRAME = /^(?:1m|5m|15m|1h|4h|1d|1w|daily|hourly|weekly)$/i,
  AROUND =
    /^(?:i|trade|trading|watch|watching|focus|on|look|at|markets?|coins?|watchlist|for|today|my|the|only|just|and|or|with|charts?|add|to|put|show|open|me|of)$/i;
/** "ETH and SOL", "watch eth/sol 15m". Null: one of the words is no market. */
function coinsIn(s: Seen, part: string): { markets: Market[]; frame: string | null } | null {
  const names = marketsOf(s.plug),
    markets: Market[] = [];
  let frame: string | null = null;
  for (const w of part.split(/[\s,/&+:]+/).filter(Boolean)) {
    if (AROUND.test(w)) continue;
    if (FRAME.test(w)) {
      if (frame) return null;
      frame = w.toLowerCase();
      continue;
    }
    const m = marketBy(s, names, w.toLowerCase());
    if (!m) return null;
    if (!markets.some((x) => x.id === m.id)) markets.push(m);
  }
  return markets.length ? { markets, frame } : null;
}

const N = String.raw`(\$?)(\d[\d.,]*)\s?(%|percent|\$|usdc?|dollars?|bucks)?`,
  RISK = new RegExp(
    String.raw`^(?:(?:my|i|with|max(?:imum)?)\s+)*risk(?:ing)?(?:\s+(?:is|of|at|only))*\s+${N}(?:\s+(?:(?:per|a|each|every|on)\s*)+(?:trade|one|position)?s?)?(?:[\s,]+(?:with\s+)?(?:an?\s+)?(?:(?:stops?(?:[- ]?loss)?|sl)\s+(?:(?:of|at|is)\s+)?(\d[\d.]*)\s?(?:%|percent)|(\d[\d.]*)\s?(?:%|percent)\s+stops?))?$`,
    'i',
  );
/** "Risk 1% stop 2%": the size that risks this much on each of the markets, as the same sentence typed alone works it out. */
function sizes(s: Seen, part: string, markets: readonly Market[], i: number): MorningLine | null {
  const a = RISK.exec(part.trim());
  if (!a) return null;
  const share = !a[1] && (!a[3] || /%|percent/i.test(a[3])),
    risk = share ? `${a[2]}%` : `$${a[2]}`,
    usual = s.plug.usualStop ? val(s.plug.usualStop.read()) : null,
    away = a[4] ?? a[5] ?? (usual ? percent(usual, { plus: false, places: 1 }).replace(/[^\d.]/g, '') : null),
    said = `${risk} a trade${away ? `, stop ${away}% away${a[4] || a[5] ? '' : ' as you usually have it'}` : ''}`,
    base = { id: `risk:${part}`, part: i, title: 'Size of a trade', note: said };
  if (!away) return { ...base, off: 'How far away is your stop?', next: ['1', '2', '3', '5'].map((x) => `risk ${risk} stop ${x}%`) };
  if (!markets.length) return { ...base, off: null, next: [], note: `${said}. Name a coin to see how large that is.` };
  return {
    ...base,
    off: null,
    next: [],
    sizes: markets.map((m): Size => {
      const line = `long ${m.base.toLowerCase()} risk ${risk} stop ${away}%`,
        draft = s.plug.say(line, m.id).draft,
        v = draft && s.plug.preview(draft),
        no = v?.problems.find((x) => x.weight === 'stops' && !x.reading)?.words;
      return {
        market: m.id,
        name: m.base,
        says: no ?? (v?.value ? `${cash(v.value)} USDC${v.size ? ` · ${v.size} ${m.base}` : ''}` : 'Reading the price…'),
        line: no ? null : line,
        draft: no ? null : draft,
      };
    }),
  };
}

/** What can't be taken back is said without a press. */
const HARD = /can’t be made shorter|cancel/i;
/** A line of Search as a line here. */
const asLine = (row: Row, i: number, id: string): MorningLine => {
  const go = row.acts?.find((a) => a.id === 'make' || a.id === 'review' || a.id === 'set') ?? row.acts?.[0],
    first = row.off ? { note: '', off: null } : warns(go?.do);
  return {
    id,
    part: i,
    title: row.title,
    note: [row.note, ...first.note.split(/(?<=\.)\s+/).filter((x) => HARD.test(x))].filter(Boolean).join(' · '),
    ...(first.note && { more: first.note }),
    off: row.off ?? first.off ?? (go ? null : 'This can’t be set here.'),
    // It is read to its end, and only what is there now stands against it.
    ...((first.off || (row.off && row.acts?.some((a) => a.id === 'make'))) && { skips: true as const }),
    next: row.next ?? [],
    ...(go && !row.off && !first.off && { run: () => carry(go.do) }),
  };
};
const PAUSE =
  /^(?:(?:no|don['’]?t|do not|block|lock|pause|stop)\b.*\b(?:trad(?:es?|ing)|me|out)\b.*?|nothing (?:new )?)\b(before|until|till|til)\s+(.+)$/i;

/** Yesterday's high or low, of the market's own finished day. */
function levelOf(s: Seen, m: Market, side: 'high' | 'low'): { at: Dec | null; from: Live<unknown> } {
  const from = s.plug.candles(m.id, '1d'),
    today = Math.floor(s.now() / 86_400_000) * 86_400_000,
    day = val(from.read())?.findLast((c) => c.t < today && c.t >= today - 86_400_000);
  if (!day) return { at: null, from };
  const pixel = side === 'high' ? day.h : day.l;
  return { at: fromPixel(pixel, m.priceStep(String(pixel))), from };
}
/** "Alert me if btc breaks yesterday's high": the same as an alert at that price. Null: it isn't about yesterday. */
export function yesterdayLine(
  s: Seen,
  text: string,
): { row: Row | null; off: string | null; skips?: true; next: string[]; title: string; from: Live<unknown> | null } | null {
  const a = LEVEL.exec(text);
  if (!a || !/\b(?:alert|alarm|notify|ping|wake|tell|let me know)\b/i.test(text)) return null;
  const names = marketsOf(s.plug),
    side = (a[1]?.toLowerCase() ?? (/pdh/i.test(a[0]) ? 'high' : /pdl/i.test(a[0]) ? 'low' : null)) as 'high' | 'low' | null,
    word = text
      .replace(LEVEL, ' ')
      .replace(
        /\b(?:please|set|add|make|an?|alert|alarm|notify|ping|wake|tell|let|know|me|if|when|once|as|soon|it|breaks?|breaking|crosses|hits?|reaches|touches|takes(?: out)?|goes|gets|is|above|below|over|under|through|to|past|the|at|on|of|for|price|out)\b/gi,
        ' ',
      )
      .replace(/[?!.,]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase(),
    m = word ? marketBy(s, names, word) : s.here ? (names.by.get(s.here) ?? null) : null,
    title = `Tell me at yesterday’s ${side ?? 'high or low'}`,
    no = (off: string, next: string[] = [], from: Live<unknown> | null = null) => ({ row: null, off, next, title, from });
  if (!m)
    return no(
      word ? `I don’t know “${word}”.` : 'Which market?',
      word ? [] : ['btc', 'eth'].map((x) => `alert me if ${x} breaks yesterday’s ${side ?? 'high'}`),
    );
  const coin = m.base.toLowerCase();
  if (!side)
    return no(
      'Its high or its low?',
      ['high', 'low'].map((x) => `alert me if ${coin} breaks yesterday’s ${x}`),
    );
  const { at, from } = levelOf(s, m, side),
    mark = val(s.plug.quote(m.id).read())?.mark ?? null;
  if (!at || !mark) return no(`Reading yesterday’s ${side} of ${label(m, names.by)}…`, [], from);
  // Broken already: an alert there would ring on the way back, which is another thing than was asked.
  if (side === 'high' ? cmp(mark, at) >= 0 : cmp(mark, at) <= 0)
    return {
      ...no(
        `${label(m, names.by)} is already ${side === 'high' ? 'above' : 'below'} yesterday’s ${side} of ${price(at, m.priceStep(at))}.`,
        [],
        from,
      ),
      skips: true,
    };
  const row = alertLine(s, names, `alert ${coin} ${at}`);
  return row
    ? { row: { ...row, note: [`yesterday’s ${side}`, row.note].filter(Boolean).join(' · ') }, off: null, next: [], title, from }
    : no('This can’t be watched here.');
}

function one(s: Seen, part: string, i: number, id: string, markets: readonly Market[], from: Pick<Live<unknown>, 'watch'>[]): MorningLine {
  const names = marketsOf(s.plug),
    day = yesterdayLine(s, part);
  if (day) {
    if (day.from) from.push(day.from);
    return day.row
      ? asLine(day.row, i, id)
      : { id, part: i, title: day.title, note: '', off: day.off, next: day.next, ...(day.skips && { skips: true as const }) };
  }
  const size = sizes(s, part, markets, i);
  if (size) return size;
  const pause = PAUSE.exec(part),
    until = pause && clockAt(`until ${pause[2]}`, s.now());
  // "No trades before 9", said again at ten: that is over for today, and the next nine o'clock would keep them out for a whole day.
  if (until && /before/i.test(pause[1]!) && until - s.now() > 12 * 3_600_000)
    return {
      id,
      part: i,
      title: `No trades before ${pause[2]}`,
      note: '',
      off: `It is past ${pause[2]} already.`,
      skips: true,
      next: [`no trades until ${pause[2]}`],
    };
  const row =
    (pause ? doneLine(s, names, `done until ${pause[2]}`) : null) ??
    (/^(?:done|i['’]?m done|no (?:more|new) trades)\b/i.test(part) ? doneLine(s, names, part) : null) ??
    limitLine(s, part) ??
    (TELL.test(part) ? (watchLine(s, names, part) ?? alertLine(s, names, part)) : null);
  if (row) return asLine(row, i, id);
  const place = s.host.says?.(part.replace(/^(?:open|show|use|start with)\s+(?:my |the )?/i, '')) ?? null;
  if (place)
    return {
      id,
      part: i,
      title: place.title,
      note: place.now?.() ?? 'On the desk',
      off: place.off ?? null,
      next: [],
      leaves: true,
      run: async () => (place.go(), { words: place.title, good: true }),
    };
  return { id, part: i, title: `“${part}”`, note: '', off: 'I can’t read this part. Say it in other words, or take it out.', next: [] };
}

/** What is still open from before. It sets nothing, so it is only told. */
function before(s: Seen): MorningLine | null {
  const open = val(s.plug.positions.read());
  if (!open)
    return { id: 'before', part: null, title: 'Still open from before', note: 'Your trades can’t be read right now.', off: null, next: [] };
  const names = marketsOf(s.plug),
    waits = list(s.plug.orders).filter((o) => !o.trigger).length,
    bare = open.filter((p) => !p.stop && !p.fired && p.guardsRead === 'known'),
    stops = list(s.plug.dangers).filter((d) => d.kind === 'stop' && d.cost && sign(d.cost) > 0),
    name = (id: MarketId): string => names.by.get(id)?.base ?? id;
  return {
    id: 'before',
    part: null,
    title: open.length
      ? `Still open from before: ${open.map((p) => `${name(p.market)} ${p.side}`).join(', ')}`
      : 'Nothing is open from before',
    note: [
      stops.length ? `At their stops they lose ${stops.map((d) => `${cash(d.cost!)} USDC`).join(' and ')}` : '',
      bare.length ? `No stop on ${bare.map((p) => name(p.market)).join(', ')}` : '',
      waits ? `${waits} ${waits === 1 ? 'order waits' : 'orders wait'}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    off: null,
    next: [],
  };
}

/** `struck`: lines that were taken off while the part they come from stays. */
export function morningOf(s: Seen, parts: readonly string[], struck: ReadonlySet<string> = new Set()): Morning {
  const from: Pick<Live<unknown>, 'watch'>[] = [
      s.plug.markets,
      s.plug.positions,
      s.plug.orders,
      s.plug.dangers,
      s.plug.account,
      s.plug.watchlist,
    ],
    coins = parts.map((p) => (TELL.test(p) || RISK.test(p) ? null : coinsIn(s, p))),
    markets = coins.flatMap((c) => c?.markets ?? []).filter((m, i, all) => all.findIndex((x) => x.id === m.id) === i),
    lines: MorningLine[] = [];
  for (const m of markets) from.push(s.plug.quote(m.id));
  parts.forEach((part, i) => {
    const c = coins[i];
    if (!c) return void lines.push(one(s, part, i, part, markets, from));
    const bases = c.markets.map((m) => m.base),
      have = val(s.plug.watchlist.read()),
      fresh = c.markets.filter((m) => !have?.includes(m.id)),
      place = s.host.says?.(`${bases.join(' ').toLowerCase()}${c.frame ? ` ${c.frame}` : ' charts'}`) ?? null;
    if (place && !struck.has(`charts:${part}`))
      lines.push({
        id: `charts:${part}`,
        part: i,
        title: `Charts: ${bases.join(', ')}${c.frame ? ` on ${c.frame}` : ''}`,
        note: place.now?.() ?? '',
        off: place.off ?? null,
        next: [],
        leaves: true,
        run: async () => (place.go(), { words: `Charts: ${bases.join(', ')}`, good: true }),
      });
    if (!struck.has(`watch:${part}`))
      lines.push({
        id: `watch:${part}`,
        part: i,
        title: `Watchlist: ${bases.join(', ')}`,
        note: !have
          ? 'Your list can’t be read right now.'
          : fresh.length
            ? `Adds ${fresh.map((m) => m.base).join(', ')}`
            : 'All of them are on it',
        off: null,
        next: [],
        ...(have &&
          fresh.length && {
            run: () =>
              addTo(
                s,
                fresh.map((m) => m.id),
              ),
          }),
      });
  });
  const old = before(s);
  if (old) lines.push(old);
  const stuck = lines.filter((l) => l.off !== null && !l.skips && !l.id.startsWith('risk:')).length;
  return {
    lines,
    from,
    holds: stuck
      ? stuck === 1
        ? 'One line isn’t clear yet. Change it or take it out.'
        : `${stuck} lines aren’t clear yet. Change them or take them out.`
      : lines.some((l) => l.run)
        ? null
        : 'Nothing here has to be set.',
  };
}
async function addTo(s: Seen, ids: readonly MarketId[]): Promise<Ran> {
  // As it stands at the press: another tab may have changed it since.
  const now = val(s.plug.watchlist.read());
  if (!now) return { words: 'Your list can’t be read right now.', good: false };
  const r = await s.plug.watchlist.set([...now, ...ids.filter((id) => !now.includes(id))]);
  return r && 'refused' in r ? { words: r.words, good: false } : { words: 'On your watchlist.', good: true };
}

/** One press. The pause goes behind everything that could still fail, and what leaves this page goes last, only when all the rest was set. */
export async function setMorning(
  m: Morning,
  tell: (id: string, ran: Ran) => void,
): Promise<{ readonly good: boolean; readonly left: boolean }> {
  const all = m.lines.filter((l) => l.run && l.off === null),
    stay = all.filter((l) => !l.leaves);
  let good = true;
  for (const l of stay) {
    let ran: Ran;
    try {
      ran = await l.run!();
    } catch {
      ran = { words: 'No answer. Look whether it is there before you set it again.', good: false };
    }
    good &&= ran.good;
    tell(l.id, ran);
  }
  const leave = good ? all.filter((x) => x.leaves) : [];
  for (const l of leave) tell(l.id, await l.run!());
  return { good, left: leave.length > 0 };
}

/** What was set last, in the words it was said with. */
export interface Kept {
  readonly parts: readonly string[];
  readonly struck: readonly string[];
}
const NEVER: Kept = { parts: [], struck: [] };
export function lastOf(s: Pick<Seen, 'plug'>): { read(): Kept; keep(next: Kept): void } {
  const kept = s.plug.kept?.<Kept>('morning', NEVER);
  return {
    read: () => {
      const now = kept && val(kept.read());
      return now && Array.isArray(now.parts) && Array.isArray(now.struck) ? now : NEVER;
    },
    keep: (next) => void kept?.set(next),
  };
}
/** The one row for such a sentence. It opens the page, and nothing is set by it. */
export function morningRow(s: Seen, text: string): Row | null {
  const tail = morningAsked(text),
    { morning } = s.host;
  if (tail === null || !morning || s.plug.mode === 'watching' || s.plug.replayAt !== undefined) return null;
  const again = LAST.test(tail),
    last = lastOf(s).read(),
    begin: Kept = again ? last : { parts: partsOf(tail), struck: [] },
    n = begin.parts.length;
  return {
    id: 'morning',
    title: 'Set up your morning',
    note: n
      ? `${n} ${n === 1 ? 'thing' : 'things'}, on one page. Nothing is set yet`
      : again
        ? 'There is none from before yet'
        : 'Coins, risk, alerts and a pause, on one page',
    word: null,
    thing: { is: 'step' },
    off: null,
    means: `morning|${JSON.stringify(begin)}`,
    typed: true,
    acts: [{ id: 'open', title: 'See the page', do: { to: 'go', run: () => morning(begin, s) } }],
  };
}
