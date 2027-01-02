/** Trades in words: a person's own word with its blanks, and an idea pasted out of a chat. Text in, text out; the plug reads the result. */
import type { Word } from './mine.ts';
import { plain } from './plain.ts';
import { plainly as plainNumber } from './number-read.ts';

/** Words that start or shape a trade. A line without one of them is a search. */
export const DOING = new Set(
  'long short buy sell bid close exit out reduce trim take flip reverse cancel stop sl target tp protect risk risking half third quarter withdraw send everything all move set leverage get raise lower change put bring'.split(
    ' ',
  ),
);
const SPOKEN_TRADE_CUE =
  /\b(?:same\s+(?:trade\s+|thing\s+)?as\s+yesterday|yesterday(?:'?s)?\s+\S*\s*(?:trade|long|short)|repeat\s+(?:(?:my|the)\s+)?(?:last\s+(?:trade|long|short|position|order)|yesterday(?:'?s)?(?:\s+\S+)?\s*(?:trade|long|short|position)?)|run\s+(?:it\s+|yesterday\S*\s+)?back|wie\s+gestern|gestern\s+nochmal|trades?\s+von\s+gestern|flatten|halve|liquidate|unwind|kauf\w*|verkauf\w*|schließ\w*|schliess\w*|stornier\w*|glattstell\w*|hebel|risikier\w*|dreh\w*)\b|\bschließ(?!\p{L})/iu;
const SPOKEN_PORTFOLIO_CUE =
  /\b(?:leave|keep|spare|lass\w*|red|green|losers?|winners?|underwater|biggest|smallest|worst|best|verlierer\w*|gewinner\w*)\b.*\b(?:close|exit|flatten|cut|sell|halve|dump|kill|out|schließ\w*|schliess\w*|verkauf\w*|zu|dicht)\b/i;
const SPOKEN_VERB_ANYWHERE = new Set(
  'long short buy sell bid close exit flatten halve flip reverse cancel stop sl target tp risk risking leverage'.split(' '),
);
export const soundsLikeATrade = (text: string): boolean => {
  const w = text
    .toLowerCase()
    .split(/[\s,;!?]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  // "Add 20 margin to sol", "increase sol margin by 20": the word may stand anywhere, and an amount belongs to it.
  if (/\d/.test(text) && w.includes('margin')) return true;
  if (/^(?:please )?(?:ladder|scale|layer|dca|average|spread)\b/.test(w.join(' ')) && (w.length > 2 || w[0] === 'ladder')) return true;
  // "ETH isolated" is a whole sentence without a deed. One of the two words by itself is a search.
  if (w.length > 1 && w.slice(0, 3).some((x) => x === 'isolated' || x === 'cross')) return true;
  if (w.slice(0, 3).some((x) => DOING.has(x) || /^\d+x$/.test(x))) return true;
  if (w.length >= 2 && (SPOKEN_TRADE_CUE.test(text) || SPOKEN_PORTFOLIO_CUE.test(text))) return true;
  // Rambling spoken sentences ("okay so um buy five hundred dollars of bitcoin...") carry a trade verb past word 3.
  if (w.length >= 4 && w.some((x) => SPOKEN_VERB_ANYWHERE.has(x))) return true;
  return false;
};

const LONG_SPAN = '(?:\\d+(?:\\.\\d+)? ?)?(?:secs?|seconds?|mins?|minutes?|hrs?|hours?|days?|weeks?|months?)',
  SPAN = `(?:(?:the|next|an?|few|couple|of|several|half) )*(?:\\d+(?:\\.\\d+)?[smhd]|${LONG_SPAN})`;
const LATER = new RegExp(
  // "For 1m" is a million: after "for" only a unit that is written out is a time.
  `\\b(?:(?:over|in|within|during|across|every|each) ${SPAN}|for (?:(?:the|next|an?|few) )*${LONG_SPAN}|(?:${SPAN} )?[tv]wap(?: ${SPAN})?|over time|tomorrow|tonight|later|at (?:\\d{1,2}(?::\\d\\d)? ?[ap]m|\\d{1,2}:\\d\\d))(?![\\w%])`,
  'gi',
);
/** "Over 30 minutes", "twap", "tomorrow": where a sentence asks for an order in parts or for a later one. A number in there is a time, never a price or a size. */
export const laterIn = (text: string): readonly { at: number; text: string }[] =>
  [...text.matchAll(LATER)].map((one) => ({ at: one.index, text: one[0] }));
/** Said wherever such a sentence is typed, so that no order is ever made up out of its numbers. */
export const AT_ONCE = {
  title: 'An order goes in at once here',
  note: (said: readonly { text: string }[]): string =>
    `It can’t be spread over time or wait for one. Leave out “${said.map((one) => one.text).join(' ')}”.`,
};

const EXIT = '(?:stop(?: ?loss)?|sl|target|tp|take ?profit)',
  AIM = '(\\$?\\d\\S*(?: ?%)?|(?:my )?entry|break ?-?even|be)',
  VERB = '(?:move|set|put|change|raise|lower|bring|trail)\\s+(?:my\\s+|the\\s+)?';
const TURNED = new RegExp(
  `^(?:${VERB})?(${EXIT})\\s+(?:on\\s+|for\\s+|of\\s+)?(?:my\\s+|the\\s+)?([a-z][\\w:-]*)\\s+(?:to\\s+|at\\s+)?${AIM}$`,
  'i',
);
const VERBED = new RegExp(`^(?:${VERB})?(?:my\\s+)?([a-z][\\w:-]*)(?:['’]s)?\\s+(${EXIT})\\s+(?:to\\s+|at\\s+)?${AIM}$`, 'i');
/** "move stop btc 43000", "raise my btc stop to break even", "get me out of eth": the same trade in the order the plug reads. Anything else stays as it is. */
export function plainly(line: string, isMarket: (token: string) => boolean): string {
  const t = line.trim(),
    out = t.replace(/^(?:get|take|bring)\s+(?:me\s+)?out\s+of\s+/i, 'close ');
  if (out !== t) return out;
  const a = TURNED.exec(t),
    b = a ? null : VERBED.exec(t);
  const [market, what, to] = a ? [a[2]!, a[1]!, a[3]!] : b ? [b[1]!, b[2]!, b[3]!] : ['', '', ''];
  return market && isMarket(market)
    ? `${market} ${/^(t|take)/i.test(what) ? 'target' : 'stop'} ${/^(my|entry|b)/i.test(to) ? 'entry' : to}`
    : line;
}

const NUMBER = /^\$?\d[\d.,]*[km]?(?:usdc?|\$)?$/i;
const FILLS = new Set(['a', 'at', 'to', '@', 'the', 'my', 'loss', 'profit', 'of']);
type Blank = 'market' | 'amount' | 'price' | 'stop' | 'target';
const ASKS: Readonly<Record<Blank, string>> = {
  market: 'Which market?',
  amount: 'How much?',
  price: 'At which price?',
  stop: 'Stop where?',
  target: 'Take profit where?',
};

/** Takes out what changes from trade to trade. "long btc risk 200 stop 1%" becomes "long {market} risk {amount} stop 1%". */
export function blanksOf(line: string, isMarket: (token: string) => boolean): { line: string; first: Record<string, string> } {
  const first: Record<string, string> = {};
  let after: Blank = 'amount';
  const put = (b: Blank, t: string): string => {
    if (first[b] !== undefined) return t;
    first[b] = t;
    return `{${b}}`;
  };
  const out = line
    .trim()
    .split(/\s+/)
    .map((t) => {
      const low = t.toLowerCase();
      if (['stop', 'sl'].includes(low)) after = 'stop';
      else if (['target', 'tp'].includes(low)) after = 'target';
      else if (['limit', 'at', '@'].includes(low) && after === 'amount') after = 'price';
      else if (low === 'risk') after = 'amount';
      // "if btc crosses 44k, …": the price it waits for.
      else if (/^(below|above|under|over|crosses|reaches|hits|touches)$/.test(low)) after = 'price';
      else if (NUMBER.test(t.replace(/,$/, ''))) {
        // "$500" stays dollars on every market: the sign belongs to the word, and only the number changes.
        const b = after,
          bare = t.replace(/,$/, ''),
          sign = bare.startsWith('$') ? '$' : '';
        after = 'amount';
        return sign + put(b, bare.slice(sign.length)) + t.slice(bare.length);
      } else if (!DOING.has(low) && !FILLS.has(low) && isMarket(t)) return put('market', t);
      else if (!FILLS.has(low)) after = 'amount';
      return t;
    });
  return { line: out.join(' '), first };
}
/** "scalp btc 500": the word's line with its blanks filled, or what is still missing. `ghost` is what was typed the time it was saved. */
export function fill(w: Extract<Word, { line: string }>, rest: string): { line: string; missing: string | null; ghost: string } {
  const args = rest.trim().split(/\s+/).filter(Boolean),
    blanks = [...w.line.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as Blank);
  const names = args.filter((a) => !/^[$.\d]/.test(a)),
    numbers = args.filter((a) => /^[$.\d]/.test(a));
  const has = new Map<Blank, string>();
  // A line that waits is filled as it reads: first the price it waits for, then how much.
  const usual = ['market', 'amount', 'price', 'stop', 'target'] as const,
    ways: readonly Blank[] = /^(if|when|once)\b/i.test(w.line) ? blanks : usual.filter((b) => blanks.includes(b));
  if (blanks.includes('market') && names.length) has.set('market', names.shift()!);
  for (const b of ways) if (b !== 'market' && numbers.length) has.set(b, numbers.shift()!);
  const open = ways.filter((b) => !has.has(b));
  const put = (_: string, sign: string, b: Blank): string => {
    const v = has.get(b) ?? '';
    return v && !v.startsWith('$') ? sign + v : v;
  };
  const line = [w.line.replace(/(\$?)\{(\w+)\}/g, put), ...names, ...numbers].join(' ').replace(/\s+/g, ' ').trim();
  return {
    line,
    missing: open.length ? ASKS[open[0]!] : null,
    ghost: open
      .map((b) => w.first[b] ?? '')
      .join(' ')
      .trim(),
  };
}
export function wordProblem(word: string, taken: (w: string) => boolean): string | null {
  if (!/^[a-z][a-z0-9]{0,11}$/.test(word)) return 'Use 1 to 12 letters or digits, a letter first.';
  if (DOING.has(word) || ['market', 'limit', 'no', 'at', 'to', 'if', 'when', 'once', 'then', 'alert', 'what'].includes(word))
    return `“${word}” already means something in a trade.`;
  return taken(word) ? `“${word}” is already a market.` : null;
}

export const ADDRESS = /^0x[0-9a-f]{40}$/i;
/** The line that waits for an address, on a page without a window that could ask for it. */
export const USING = 'use the trades of ';
/** "Use the trades of 0x…", "copy my account 0x…": the address in it. */
export const usedIn = (text: string): string | null =>
  /^(?:use|copy|import|bring)\b(?:.*\s)?\s*(0x[0-9a-f]{40})$/i.exec(text.trim())?.[1] ?? null;
/**
 * An idea as people post it, "🚀 LONG $BTC/USDT entry: 88,000 SL 86,500 TP1 92,000 TP2 95,000 (10x)", as one line that can be read and
 * corrected. It comes from outside, so it only ever fills the line. What it leaves out it says.
 */
export function idea(raw: string): { line: string; left: readonly string[] } | null {
  const t = raw
    .replace(/[\u200b-\u200f]|\ufe0f/g, '')
    .replace(/[^\p{L}\p{N}\s$#.,:%/@+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > 1200) return null;
  const side = /\b(long|buy|short|sell)\b/i.exec(t)?.[1]?.toLowerCase();
  const n = String.raw`\$?((?:\d(?:[\d.,]*\d)?|[.,]\d+)k?)`;
  const idx = String.raw`(?:[1-9](?=\s|[:@-])|\s+[1-9](?=(?:\s*[:@-]\s*|\s+)(?:(?:zone|price|loss|profit|at|is)\s*(?:[:@-]\s*)?)?\$?(?:\d|[.,]\d)))?`;
  const one = (words: string): { v: string; range: boolean; more: boolean } | null => {
    const all = [
      ...t.matchAll(
        new RegExp(
          String.raw`\b(?:${words})${idx}\s*(?:zone|price|loss|profit|at|is)?\s*[:@-]?\s*${n}(?!\d|[.,]\d|\s?%)(?:\s*(?:-|to|/)\s*${n})?`,
          'gi',
        ),
      ),
    ];
    return all[0] ? { v: plainNumber(all[0][1]!), range: all[0][2] !== undefined, more: all.length > 1 || all[0][2] !== undefined } : null;
  };
  const stop = one('stop|sl|stoploss|invalidation'),
    target = one('target|targets|tp|take profit|takeprofit'),
    entry = one('entry|entries|enter|limit');
  if (!side || !(stop || target || entry)) return null;
  const name =
    /[$#]([a-z][a-z0-9]{1,11}?)(?:(?:[/-]?usd[tc]?)|perp|\.p)?\b/i.exec(t)?.[1] ??
    /\b([a-z][a-z0-9]{1,11}?)[/-]?usd[tc]?\b/i.exec(t)?.[1] ??
    new RegExp(String.raw`\b${side}\s+(?:on\s+)?([a-z][a-z0-9]{1,11})\b`, 'i').exec(t)?.[1] ??
    /\b([a-z][a-z0-9]{1,11})\s+(?:long|short|buy|sell)\b/i.exec(t)?.[1];
  if (!name || DOING.has(plain(name)) || /^(entry|limit|now|the|at)$/i.test(name)) return null;
  const lev = /\b(\d{1,3})\s?x\b/i.exec(t)?.[1];
  const left = [
    entry?.range && 'the entry is a range, so choose yours',
    target?.more && 'only the first take profit is used',
    lev && `${lev}× leverage`,
  ].filter((x): x is string => !!x);
  return {
    line: [
      side === 'buy' ? 'long' : side === 'sell' ? 'short' : side,
      name.toLowerCase(),
      entry && !entry.range && `at ${entry.v}`,
      stop && `stop ${stop.v}`,
      target && `target ${target.v}`,
    ]
      .filter(Boolean)
      .join(' '),
    left,
  };
}
