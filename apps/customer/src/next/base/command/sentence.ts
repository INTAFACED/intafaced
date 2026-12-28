/**
 * The rows of a sentence that was said the way people talk. Each order in it is a row of its own and is confirmed by itself; what is missing is the one
 * question of its row. A sentence that asks for nothing makes no order, whatever words are in it.
 */
import type { Said, Size } from '../../plug.ts';
import type { Asks, Heard, Want } from '../../plug/heard.ts';
import { borrowedNow } from '../borrowed.ts';
import { type Shelf, label } from './markets.ts';
import type { Group, Line, Row, Seen } from './rows.ts';
import { mayBePlain, mayBeTheirs } from './shared-words.ts';
import { typedRow } from './typed.ts';
import { describe, meaning } from './words.ts';

export const HEARD = {
  one: 'Trade',
  /** Over several of them. */ many: 'Each one is confirmed by itself',
  waits: 'Waits for the market',
  tells: 'Do',
  more: 'Go on with',
} as const;

/** "Risk 5%" comes to dollars, and what it is five percent of stands beside them. */
const basis = (line: string): string => {
  const share = / risk (\d+(?:\.\d+)?)%/.exec(line)?.[1];
  return share ? `${share}% of your trading account` : '';
};
const NOTHING_OF: Said = { draft: null, parts: [], problems: [], next: [] };
/** The first keeps the id that every screen knows a line by. */
const nth = (id: string, i: number): string => (i ? `${id}:${i + 1}` : id);

/** "Long ETH, 200 USDC · at 1,500 · 5×": all that was said, where its stop or its amount is still open. */
function saidOf(a: Asks, names: Shelf): string {
  const size: Size | null = a.usd
    ? { in: 'quote', amount: a.usd }
    : a.coins
      ? { in: 'base', amount: a.coins }
      : a.share
        ? { in: 'free', amount: a.share }
        : a.risk && 'usd' in a.risk
          ? { in: 'risk', amount: a.risk.usd }
          : null;
  const { title, note } = describe(
    {
      do: 'open',
      market: a.market,
      side: a.side,
      size: size ?? { in: 'quote', amount: '0' },
      kind: a.at ? 'limit' : 'market',
      ...(a.at ? { price: a.at } : {}),
      ...(a.lever ? { leverage: a.lever } : {}),
      stop: a.stop ?? 'none',
      target: typeof a.target === 'string' ? a.target : 'none',
    },
    names.by,
    (m) => label(m, names.by),
  );
  return [
    size ? title : title.slice(0, title.lastIndexOf(',')),
    ...note.split(' · ').filter((x) => x && x !== 'at market' && (x !== 'no stop' || a.stop === 'none')),
    ...(typeof a.target === 'object' ? [`target ${a.target.r}R`] : []),
  ].join(' · ');
}

/** A whole line as somebody would write it: "if BTC rises to 50000, long BTC $300". The line itself keeps the exact market. */
const readable = (line: string, names: Shelf): string =>
  line
    .trim()
    .replace(/(?:[a-z]+:)?[a-z0-9]+-(?:perp|usdc)\b/gi, (id) => {
      const m = names.by.get(id) ?? names.list.find((x) => x.market.id.toLowerCase() === id.toLowerCase())?.market;
      return m ? label(m, names.by) : id;
    })
    .replace(/\bexactly (?=\d)/g, '');

/** The answer to a plain question. Every screen draws a row of this name as one, and nothing in it can be sent. */
const factRow = (title: string): Row => ({
  id: 'question',
  title,
  note: '',
  word: null,
  thing: { is: 'step' },
  off: null,
  means: 'question|fact',
});
function rowOf(s: Seen, names: Shelf, want: Want, i: number, text: string, several: boolean): Row {
  if (want.is === 'wait' || want.is === 'tell') {
    const made = typedRow(s, names, want.line);
    if (made) return { ...made, title: made.off ? readable(made.title, names) : made.title, id: nth(made.id, i), heard: true };
    // It was read here, and the part that would keep it doesn't take it: that is said, and nothing else is made of the words.
    return askRow('This can’t be kept here right now.', [], i, text, several);
  }
  if (want.is === 'ask') return askRow(want.words, want.next, i, text, several);
  const { draft, problems } = want.said,
    open = problems.find((p) => p.weight === 'stops')?.words ?? null,
    words = draft ? describe(draft, names.by, (m) => label(m, names.by)) : null,
    // "Buy $99.75 btc" goes on as it was typed: " at 49750".
    short =
      !several &&
      /^\s*(?:buy|get|long|short|purchase) [^,.!?]*$/i.test(text.replace(/(?<=\d)[.,](?=\d)/g, '')) &&
      text.trim().split(/\s+/).length < 6,
    said: Said = short
      ? { ...want.said, next: want.said.next.map((n) => (n.startsWith(`${want.line} `) ? text.trimEnd() + n.slice(want.line.length) : n)) }
      : { ...want.said, next: [] },
    thing: Line = { is: 'line', line: want.line, said, from: 'typed', fixed: null, word: null, missing: null };
  return {
    id: nth('line', i),
    title: words?.title ?? (want.open && names.by.has(want.open.market) ? saidOf(want.open, names) : text.trim()),
    note: [basis(want.line), words?.note].filter(Boolean).join(' · '),
    word: null,
    thing,
    off: draft && !open ? null : (open ?? 'Go on typing.'),
    means: `line|${draft ? meaning(draft) : want.line}`,
    heard: true,
    ...(want.open ? { asks: want.open } : {}),
  };
}
function askRow(words: string, next: readonly string[], i: number, text: string, several: boolean): Row {
  const said: Said = { ...NOTHING_OF, problems: [{ field: 'size', words, weight: 'stops' }], next };
  return {
    id: nth('line', i),
    title: several ? words : text.trim(),
    note: '',
    word: null,
    thing: { is: 'line', line: text, said, from: 'typed', fixed: null, word: null, missing: null },
    off: words,
    means: `line|${words}`,
    heard: true,
  };
}

/** What the sentence says, or null: these are other words, such as a name to look for or a typed line. */
export function heardOf(s: Seen, text: string): Heard | null {
  if (!/\p{L}/u.test(text)) return null;
  return s.plug.say(text, s.here, { ...(s.host.owns ? { owns: true } : {}), talk: true }).heard ?? null;
}
/** The row that answers a plain question. Null: it is none, or it is asked beside an account that isn't theirs. */
export function factIn(s: Seen, text: string): Row | null {
  return mayBePlain(text) ? toldOf(s, text) : null;
}
/** The same for a question that the app's own answers don't know. They go first: what everything is worth, what is safe and what it cost is theirs to say. */
export const factBeyond = (s: Seen, text: string): Row | null => (mayBeTheirs(text) ? toldOf(s, text) : null);
function toldOf(s: Seen, text: string): Row | null {
  const fact = heardOf(s, text)?.fact;
  return fact && !(fact.own && borrowedNow(s.plug)) ? factRow(fact.words) : null;
}
/** Its rows. Null: it asks for nothing. */
export function sentenceRows(s: Seen, names: Shelf, heard: Heard, text: string): readonly Group[] | null {
  const { wants } = heard,
    several = wants.length > 1;
  if (!wants.length) return null;
  const rows = wants.map((w, i) => rowOf(s, names, w, i, text, several)),
    first = wants[0]!,
    title = several ? HEARD.many : first.is === 'wait' ? HEARD.waits : first.is === 'tell' ? HEARD.tells : HEARD.one,
    only = several ? undefined : rows[0]!,
    next = only?.off ? (only.thing.is === 'line' ? only.thing.said.next : (only.next ?? [])) : [];
  return [
    { title, rows },
    ...(next.length
      ? [
          {
            title: HEARD.more,
            rows: next.slice(0, 4).map((line): Row => ({
              id: `more:${line}`,
              title: readable(line, names),
              note: '',
              word: null,
              thing: { is: 'more', line },
              off: null,
              means: `more:${line}`,
            })),
          },
        ]
      : []),
  ];
}
/** What an order says, apart from the words it was said in. */
const keyOf = (h: Heard): string => h.wants.map((w) => (w.is === 'ask' ? `ask|${w.words}` : `${w.is}|${w.line}`)).join('\n');
/** One order with its amount in dollars, for "$50 or $15?". */
const sumOf = (h: Heard): string | null => {
  const w = h.wants.length === 1 ? h.wants[0]! : null,
    d = w?.is === 'order' ? w.said.draft : null,
    usd = d?.do === 'open' && d.size.in === 'quote' ? d.size.amount : w?.is === 'order' ? (w.open?.usd ?? null) : null;
  return usd === null ? null : `$${usd}`;
};
/** Transcripts of the same words that lead to different orders: it is asked which one was said, and none is taken. Null: they agree. */
export function clashOf(s: Seen, heard: Heard, text: string, alts: readonly string[]): { ask: string; lines: readonly string[] } | null {
  if (!heard.wants.length) return null;
  const lines = [text.trim()];
  let ask = 'Which one did you mean?';
  for (const alt of alts.map((a) => a.trim()).filter((a) => a && a.toLowerCase() !== text.trim().toLowerCase())) {
    const other = heardOf(s, alt);
    // A transcript in which nobody is left who trades says nothing against the other one.
    if (!other || keyOf(other) === keyOf(heard)) continue;
    if (other.wants.length > 0 && other.wants.every((w) => w.is === 'ask' && /^(?:Which market|How much)\b/.test(w.words))) continue;
    const [a, b] = [sumOf(heard), sumOf(other)];
    if (lines.length === 1 && a && b && a !== b) ask = `${a} or ${b}?`;
    lines.push(alt);
  }
  return lines.length > 1 ? { ask, lines } : null;
}
