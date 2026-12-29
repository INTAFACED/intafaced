/**
 * The whole trade in one line. Every word and every number in it gets exactly one job. When one is left over, or two want the
 * same job, nothing is filled in: it says what it doesn't understand, and asks when something can be read in two ways.
 *
 *   long btc risk 200 stop 44200 target 2r · btc half off, stop to entry · flip eth · close everything except sol
 */
import { patterned } from './patterns';
import { literal } from './cover-idioms';
import { turned } from './cover-turns';
import { CHANGED, covered } from './cover';
import { brought } from './cover-bring';
import { chosen, theOnly } from './cover-chosen';
import { CORRECTED } from './cover-daily';
import { ways } from './cover-telegram';
import { aside, byName } from './cover-by-name';
import { advice, asWanted } from './cover-polite';
import { many } from './cover-many';
import { withoutReason } from './cover-reason';
import { namesOnly, sameQuestion } from './cover-same';
import { spelled } from './cover-spelled';
import { leaves, settled, whichOfBoth } from './cover-last';
import { goesAlong, GOES_ALONG, takenForMoney } from './cover-limits';
import { deedless, asSaid, sure } from './cover-sure';
import { lost, missing } from './cover-missing';
import { CAREFUL, COUNTS } from './cover-careful';
import { LATELY } from './cover-lately';
import { PLAINER } from './cover-plainer';
import {
  beside,
  boughtBack,
  eitherEnd,
  farOff,
  grown,
  leftOver,
  looser,
  partLeft,
  rather,
  runsAt,
  sized,
  spare,
  theRest,
} from './cover-sized';
import { whole } from './cover-answers';
import { grounds, heldHow, HELD_HOW } from './cover-grounds';
import { takenBack, theOneMeant, unmeant } from './cover-meant';
import { clash, itself, proven, trusted, unplaced, vouched } from './cover-proof';
import { compileSpokenNumbers } from './numbers-spoken';
import type { Hows } from './talk';
import type { Heard } from '../../plug/heard';
import type { Dec, Draft, Market, MarketId, Problem, Said, Size } from '../../plug';
import { AT_ONCE, laterIn } from '../../base/command/lines';
import { shelf } from '../../base/command/markets';
import { plain } from '../../base/command/match';
import { plainly } from '../../base/command/numbers';
import { coinOf as shortName, passedWords } from '../orders/words';
import {
  abs,
  div,
  max,
  min,
  mul,
  num,
  ONE,
  parse,
  posOf,
  round,
  targetOf,
  text,
  toStep,
  usd,
  type Amount,
  type Dir,
  type Look,
  type Mine,
} from './seen';
import { onEvery } from './on-every';
import { resolveHistoryTrade, resolvePortfolioClose } from './portfolio';
import { ordinaryIn } from '../../base/command/everyday';
import { wished } from '../../base/command/wished';
import { asPlain } from '../../base/command/shared-words';
import { count, ENGLISH, factOf, GERMAN } from './facts';
import { toldUnread, unread } from './cover-unread';
import { wideFact } from './facts-more';
import { theirFact } from './facts-theirs';
import { corrects, eitherIn } from './restate';
import { normalizeSpoken, type SpokenOutcome } from './spoken';
import { hear, surest } from './talk-both';
import { take } from './talk-words';

export interface SayOptions {
  readonly pasted?: boolean;
  /** Outside the desk (Home / Phone): bare "buy" on a dual spot+perp coin prefers the spot coin when no stop/leverage is named. */
  readonly owns?: boolean;
  /** Competing ASR transcripts (N-best). Any disagreement on the prepared trade refuses with one short question and clickable choices. */
  readonly alternatives?: readonly string[];
  /** "All", "the whole lot", "my coins" were said: with a trade and a coin of the same name open, both may be meant. */
  readonly whole?: boolean;
  /** Words that are no typed line are read as a sentence, and answered in `heard`. */
  readonly talk?: boolean;
}
/** Also German: alles, ganz, komplett. */
const WHOLE =
  /\b(?:all|whole|everything|entire|entirely|complete(?:ly)?|both|coins?|spot|100 ?%|alles?|ganze?[snm]?|komplett|beide[sn]?)(?![\wäöüß])/i;

type Unit = '' | '%' | 'x' | 'r' | '$';
interface Token {
  text: string;
  at: number;
  end: number;
  low: string;
  n: Amount | null;
  unit: Unit;
  means: string | null;
  below?: true;
}
/** A number that has its job, and the words that gave it: they go when another number is chosen for the job. */
interface Num {
  n: Amount;
  unit: Unit;
  uses: Token[];
  coins?: true;
}

const LONG = ['long', 'buy', 'bid', 'longing', 'buying'],
  SHORT = ['short', 'sell', 'shorting', 'selling'];
/** They ask for a part, so without an amount they never mean all of it. */
const SMALLER = ['reduce', 'trim'];
const CLOSE = ['close', 'exit', 'out', ...SMALLER],
  FLIP = ['flip', 'reverse'],
  CANCEL = ['cancel', 'remove', 'delete'],
  ADD = ['add'];
/** How many times their money a trade there can be at most. Null: the exchange doesn't say it, so that isn't known either. */
const mostOf = (m: Market): bigint | null => (m.kind === 'spot' ? 1n : m.maxLeverage === null ? null : BigInt(Math.floor(m.maxLeverage)));
/** Beside the word "margin" they are about the money behind a trade, never about its size. */
const MARGIN_IN = ['add', 'put', 'more', 'top', 'increase', 'raise'],
  MARGIN_OUT = ['take', 'remove', 'reduce', 'out', 'pull', 'withdraw', 'less', 'lower'],
  MARGIN_FILL = ['to', 'into', 'in', 'from', 'up', 'extra', 'by'];
const STOP = ['stop', 'stops', 'sl', 'stoploss', 'stop-loss', 'protect'],
  TARGET = ['target', 'targets', 'tp', 'tps', 'takeprofit', 'take-profit'],
  ENTRY = ['entry', 'entries', 'enter', 'limit'];
const WHOSE = ['of', 'my', 'the'];
const PROFIT = ['profit', 'profits'];
/** Before "a stop" or "my target" they say that it is set or moved, and nothing about the size of the trade. */
const SETS = ['add', 'put', 'set', 'move', 'place', 'attach', 'raise', 'lower', 'change', 'bring'];
const ALL = ['everything', 'all'],
  BUT = ['except', 'but', 'besides'],
  NONE = ['none', 'no', 'without'];
const NOT = ['not', "don't", 'dont', 'don’t', 'never'];
const FILL = [
  'a',
  'an',
  'the',
  'my',
  'of',
  'off',
  'with',
  'and',
  'then',
  'please',
  'position',
  'positions',
  'order',
  'orders',
  'worth',
  'size',
  'usd',
  'for',
  'now',
  'here',
  'it',
  'on',
];
const TO = ['to', 'at', '@', 'price', '=', ':'],
  OR = ['or', 'vs', 'versus'],
  JOINS = [...OR, 'and', '/', '-', '&', '|', 'to'];
const PARTS: Record<string, Amount> = { half: ONE / 2n, third: ONE / 3n, quarter: ONE / 4n };
const KNOWN = [
  ...LONG,
  ...SHORT,
  ...CLOSE,
  ...FLIP,
  ...CANCEL,
  ...ADD,
  ...STOP,
  ...TARGET,
  ...ENTRY,
  ...ALL,
  ...BUT,
  ...NONE,
  ...NOT,
  ...FILL,
  ...TO,
  ...OR,
  ...Object.keys(PARTS),
  'risk',
  'risking',
  'rr',
  'market',
  'breakeven',
  'be',
  'leverage',
  'lev',
  'withdraw',
  'send',
  'move',
  'set',
  'take',
  'cross',
  'isolated',
  'longs',
  'shorts',
  'margin',
  'exactly',
];

/** Names of markets, looked up once for each list. */
interface Names {
  exact: Map<string, Market[]>;
  said: ReadonlyMap<string, readonly Market[]>;
  dex: Set<string>;
}
const cache = new WeakMap<readonly Market[], Names>();
export function names(all: readonly Market[]): Names {
  let x = cache.get(all);
  if (!x) {
    const exact = new Map<string, Market[]>(),
      said = shelf(all).said;
    const put = (k: string | null, m: Market): void => {
      if (!k) return;
      const low = k.toLowerCase(),
        have = exact.get(low);
      if (!have) exact.set(low, [m]);
      else if (!have.includes(m)) have.push(m);
    };
    for (const m of all) {
      put(m.id, m);
      put(m.base, m);
      put(m.id.replace(/-(PERP|USDC)$/, ''), m);
      put(m.name, m);
      put(m.name?.replace(/\s+/g, '') ?? null, m);
      put(`${m.base}/${m.quote}`, m);
    }
    cache.set(
      all,
      (x = { exact, said, dex: new Set(all.flatMap((m) => (m.id.includes(':') ? [m.id.split(':')[0]!.toLowerCase()] : []))) }),
    );
  }
  return x;
}

export const called = (w: string, book: Names): readonly Market[] | undefined =>
  book.exact.get(w) ?? (KNOWN.includes(w) ? undefined : book.said.get(plain(w).replaceAll(' ', '')));

/** What decorates a line and says nothing. The letters keep their place, so that a screen can still colour them. */
/** Short enough to stand in one line beside what was typed: its end is where it asks. */
const dollarsOrCoins = (many: Amount, coin: string, worth: Amount): string =>
  `Dollars or coins? $${num(many)}, or ${num(many)} ${coin} ($${usd(worth).replace(/(?:\.00)? USDC$/, '')}).`;
const blank = (x: string): string => ' '.repeat(x.length);
const clean = (line: string): string =>
  line
    .replace(/\bnot (?:a )?financial advice\b|\b(?:nfa|dyor)\b/gi, blank)
    .replace(
      /\p{Extended_Pictographic}|[\u200b-\u200f]|\u20e3|\ufe0f|[\u{1f1e6}-\u{1f1ff}]|[\u{1f3fb}-\u{1f3ff}]|[()[\]{}!"“”*•→]/gu,
      blank,
    )
    .replace(/[–—]/g, '-');

function read(raw0: string, book: Names): Token[] {
  // "eth perp" is eth-perp, written as people say it. It stays as long as it was, so every word keeps its place in the line.
  const line = clean(raw0).replace(/([a-z0-9]+) (?=perp\b)/gi, (two, coin: string) =>
      book.exact.has(coin.toLowerCase()) ? `${coin}-` : two,
    ),
    out: Token[] = [];
  let i = 0,
    below = false;
  while (i < line.length) {
    if (/[\s,;.·]/.test(line[i]!) && !/^\.\d/.test(line.slice(i))) {
      i++;
      continue;
    }
    const rest = line.slice(i),
      raw = /^[^\s,;]+/.exec(rest)![0].replace(/[:.]+$/, '') || rest[0]!,
      last = out.at(-1);
    const add = (t: string, n: Amount | null = null, unit: Unit = '', low = t.toLowerCase()): void => {
      out.push({ text: raw0.slice(i, i + t.length), at: i, end: i + t.length, low, n, unit, means: null, ...(below ? { below } : {}) });
      i += t.length;
      below = false;
    };
    if (/^0x[0-9a-f]*$/i.test(raw)) {
      add(raw);
      continue;
    }
    if (/^[$#][a-z]/i.test(rest)) {
      i++;
      continue;
    }
    if (rest[0] === '-') {
      // "45200 - 45400" is a range, "-500" is below zero, and between words it is only a line.
      if (last?.n != null && /^-\s*\$?\d/.test(rest)) {
        add('-');
        continue;
      }
      below = /^-\$?\d/.test(rest);
      i++;
      continue;
    }
    const sp = /^s\s?&\s?p(?:\s*500)?(?![\w])/i.exec(rest)?.[0];
    if (sp) {
      add(sp, null, '', 'sp500');
      continue;
    }
    const many = [3, 2]
      .map((k) => patterned(`^[a-z][\\w'-]*(?:\\s+[\\w'-]+){${k - 1}}(?![\\w'-])`, 'i').exec(rest)?.[0])
      .find((x) => x && book.exact.has(x.toLowerCase().replace(/\s+/g, ' ')));
    if (many) {
      add(many, null, '', many.toLowerCase().replace(/\s+/g, ' '));
      continue;
    }
    if (/^\d*[a-z]/i.test(raw) && !/^\d+(\.\d+)?(k|m|x|rr?)$/i.test(raw) && book.exact.has(raw.toLowerCase())) {
      add(raw);
      continue;
    }
    const ratio = /^(\d+(?:\.\d+)?)\s?:\s?(\d+(?:\.\d+)?)(?![\d:.])/.exec(rest);
    if (ratio && (ratio[1] === '1' || ratio[2] === '1')) {
      add(ratio[0], parse(ratio[1] === '1' ? ratio[2]! : ratio[1]!), 'r');
      continue;
    }
    // 44,200 · 0,5 · 44.2k · $500 · 2% · 10x · 2r (never steal leading "$" from the next number like "limit 56 $400"!)
    const m =
      /^(\$)?(0,\d+|[1-9]\d{0,2}(?:,\d{3})+(?!\d)(?:\.\d+)?|[1-9]\d{0,2}(?:\.\d{3})+,\d+(?!\d)|\d+,\d{1,2}(?!\d)|\d+(?:\.\d+)?|\.\d+)(k(?![a-z])|m(?![a-z]))?\s?(%|percent\b|x\b|×|(?<=\d)rr?\b(?!\s*:)|rr?\b(?!\s*:?\s*\d)|\$(?!\d)|usd[ct]?\b|dollars?\b|bucks\b)?/i.exec(
        rest,
      );
    if (m) {
      const digits = plainly(m[2]!);
      const [w, f = ''] = digits.split('.');
      const k = m[3]?.toLowerCase(),
        u = m[4]?.toLowerCase();
      const value =
        (w ?? '').length > 15
          ? 0n
          : parse(`${w || '0'}${f ? `.${f.slice(0, 18)}` : ''}`) * (k === 'k' ? 1000n : k === 'm' ? 1_000_000n : 1n);
      add(
        m[0].trimEnd(),
        value,
        u === '%' || u === 'percent' ? '%' : u === 'x' || u === '×' ? 'x' : u === 'r' || u === 'rr' ? 'r' : u || m[1] === '$' ? '$' : '',
      );
      continue;
    }
    // "sl44100" is two words, and "tp1 46000" is one word with its number.
    const glued = /^(sl|tp|stop|target|entry|risk|limit)(\$?\.?\d)/i.exec(rest);
    if (glued) {
      const one = /^[a-z]+[1-9](?=\s*[:@=-]?\s*\$?\d|:)(?!\d)/i.exec(rest)?.[0];
      add(one ?? glued[1]!, null, '', glued[1]!.toLowerCase());
      continue;
    }
    const w = (/^[a-z][\w:/'’-]*/i.exec(rest)?.[0] ?? rest[0]!).replace(/(?<=.)[:/'’-]+$/, ''),
      low = w.toLowerCase();
    const alone = low.replace(/[/-]?(?:usd[tc]?)(?:[.-]p(?:erp)?)?$|[/-]?perp$/, '');
    add(w, null, '', alone && alone !== low && book.exact.has(alone) && (/usdt/.test(low) || !book.exact.has(low)) ? alone : low);
  }
  return out;
}

/** Stable structural key for comparing two drafts across ASR alternatives (ignores key order and trailing decimal zeros). */
function draftSignature(v: unknown): unknown {
  if (typeof v === 'string' && /^-?\d+(?:\.\d+)?$/.test(v)) {
    const c = v.includes('.') ? v.replace(/\.?0+$/, '') : v;
    return c === '-0' ? '0' : c;
  }
  if (Array.isArray(v)) return [...v].map(draftSignature).sort();
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (val === undefined) continue;
      if (k === 'share' && draftSignature(val) === '1' && (v as Record<string, unknown>)['do'] === 'close all') continue;
      out[k] = draftSignature(val);
    }
    return out;
  }
  return v;
}

/** Crisp short question when two ASR alternatives parse into different trades. */
function altConflictQuestion(a: Draft, b: Draft): { field: Problem['field']; words: string } {
  if (a.do === 'open' && b.do === 'open') {
    if (a.market !== b.market) return { field: 'market', words: `${shortName(a.market)} or ${shortName(b.market)}?` };
    if (a.side !== b.side)
      return { field: 'account', words: `${a.side === 'long' ? 'Long' : 'Short'} or ${b.side === 'long' ? 'long' : 'short'}?` };
    if (a.size.amount !== b.size.amount || a.size.in !== b.size.in) {
      const fmt = (s: Size, m: MarketId) => (s.in === 'base' ? `${s.amount} ${shortName(m)}` : `$${s.amount}`);
      return { field: 'size', words: `${fmt(a.size, a.market)} or ${fmt(b.size, b.market)}?` };
    }
    if (a.price !== b.price) return { field: 'price', words: `Limit ${a.price ?? 'market'} or ${b.price ?? 'market'}?` };
    if (a.stop !== b.stop) return { field: 'stop', words: `Stop ${a.stop} or ${b.stop}?` };
    if (a.target !== b.target) return { field: 'target', words: `Target ${a.target} or ${b.target}?` };
  }
  if (a.do === 'close' && b.do === 'close') {
    if (a.market !== b.market) return { field: 'market', words: `${shortName(a.market)} or ${shortName(b.market)}?` };
    if (a.share !== b.share) {
      const pct = (x: Dec) => `${num(mul(parse(x), 100n * ONE), 2)}%`;
      return { field: 'size', words: `Close ${pct(a.share)} or ${pct(b.share)}?` };
    }
    if (a.price !== b.price) return { field: 'price', words: `Limit ${a.price ?? 'market'} or ${b.price ?? 'market'}?` };
  }
  if (a.do === 'protect' && b.do === 'protect') {
    if (a.stop !== b.stop) return { field: 'stop', words: `Stop ${a.stop} or ${b.stop}?` };
    if (a.target !== b.target) return { field: 'target', words: `Target ${a.target} or ${b.target}?` };
  }
  return { field: 'account', words: 'Two different readings were heard. Pick the one you meant.' };
}

/** Fast heuristic: returns true when the raw line contains spoken-language features that must pass through the spoken pipeline. */
const SPOKEN_TRIGGER =
  /(?<![a-zäöüß])(?:wait|actually|sorry|meant|scratch|never\s*mind|forget|vergiss|warte|nee|nein|lieber|stattdessen|correction|korrektur|halt\s+stopp?|gar\s+nichts|lass\s+alles\s+offen|leave\s+.*\s+(?:alone|untouched|open)|yesterday|yesterdays|gestern|same\s+as|repeat|run\s+(?:it\s+)?back|red|green|losers?|winners?|underwater|under\s+water|biggest|largest|smallest|worst|best|bleeding|(?<!take[- ])profit|(?<!stop[- ])loss|book|minus|plus|buchgewinn|buchverlust|rot|rote|roten|grün|gruen|grüne|verlierer|gewinner|größte|kleinste|schlechteste|beste|sole|soul|etherium|suey|dodge|peppy|silber|rohöl|öl|euro?s?|eur|gbp|pounds?|chf|francs?|franken|yen|jpy|maybe|perhaps|might|dunno|should\s+(?:i|we)|reckon|what\s+if|soll\w*\s+ich|vielleicht|eventuell|überlege|ueberlege|dca|weekly|daily|monthly|morgen|später|monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|weekend|wochenende|after|before|during|following|upon|until|till|nach|vor|während|waehrend|eod|moc|moo|at\s+(?:the\s+)?(?:open|close|bell)|on\s+(?:the\s+)?(?:open|close)|market\s+(?:open|close)|daily\s+close|weekly\s+close|candle\s+close|hundred|thousand|grand|point|komma|percent|prozent|bucks|dollars?|cents?|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|zero|one|two|three|four|five|six|seven|eight|nine|ten|zwanzig|dreißig|dreissig|vierzig|fünfzig|fuenfzig|sechzig|siebzig|achtzig|neunzig|hundert|tausend|zwei|drei|vier|fünf|fuenf|sechs|sieben|acht|neun|zehn|elf|zwölf|zwoelf|hälfte|haelfte|halb|viertel|drittel|fünftel|fuenftel|achtel|zehntel|quarters?|fifths?|eighths?|tenths?|kauf\w*|verkauf\w*|schließ\w*|schliess\w*|stornier\w*|risikier\w*|riskier\w*|shorten|shorte|longen|longe|dreh\w*|hebel|isoliert|ohne|einstand|einstieg|raus|weg|drunter|drüber|drueber|flatten|halve|dump|cut|chop|wipe|scrap|bail|coins|pull|switch|pare|clear|(?:buy|get|put|give|sell|pull|take|close|pick|bail)\s+me|bit\s+coin|chain\s+link|polka\s+dot|uni\s+swap|card\s+an|a\s+vax|hyper\s+liquid|doge\s+coin|s\s+and\s+p|b\s+t\s+c|e\s+t\s+h|s\s+o\s+l)(?![a-zäöüß])|[€£¥]|^\s*by\s+|\ball\s+of\s+it\b|\btake\s+(?:the\s+|my\s+)?(?:stop|target)\s+off\b|,\s*limit\b|\b(?:reduce|trim|scale|bring|size|knock|shave|drop|lower|shrink)\b[^,.!?]{0,40}\bto\b|\b(?:half|quarter|third)\s+(?:of\s+)?(?:a\s+)?(?:half|quarter|third)\b|\b(?:buy|long)\s+(?:an?\s+)?half\b|…/i;

/** Estimate the referenced market's mark price for 100x-separated spoken price pairs ("fifty five fifty" -> 55.50 vs 5550).
 *  Uses the LAST mentioned market when multiple coins appear in rambling ("silver lags gold... long silver stop thirty nine fifty" -> Silver!). */
function markHint(line: string, all: readonly Market[], look: Look, here: MarketId | null): ((val: string) => boolean) | undefined {
  const low = line.toLowerCase();
  let bestPos = -1;
  let bestMark: Amount | null = null;
  for (const m of all) {
    if (m.kind !== 'perp') continue;
    const b = m.base.toLowerCase();
    const n = m.name?.toLowerCase();
    const checks = [...(b.length >= 3 && !['me', 'not', 'move'].includes(b) ? [b] : []), ...(n && n.length >= 4 ? [n] : [])];
    for (const key of checks) {
      const re = patterned(`\\b${key}\\b`, 'g');
      for (const hit of low.matchAll(re)) {
        if (hit.index! > bestPos) {
          const p = look.mark(m.id);
          if (p !== null) {
            bestPos = hit.index!;
            bestMark = p;
          }
        }
      }
    }
  }
  const mk = bestMark ?? (here ? look.mark(here) : null);
  if (mk === null) return undefined;
  return (val: string) => {
    const n = parse(val);
    return n * 3n >= mk && n <= mk * 3n;
  };
}

const without = new WeakMap<readonly Market[], Map<string, readonly Market[]>>();
/** The markets this sentence can name: "buy me 500 of eth" names no ME. One list for the same words, so that its names are looked up once. */
function meantIn(all: readonly Market[], line: string): readonly Market[] {
  const book = names(all),
    gone = ordinaryIn(line, (w) => book.exact.has(w));
  if (!gone.size) return all;
  let by = without.get(all);
  if (!by) without.set(all, (by = new Map()));
  const key = [...gone].sort().join();
  let left = by.get(key);
  if (!left) by.set(key, (left = all.filter((m) => !gone.has(m.base.toLowerCase()) && !gone.has(m.name?.toLowerCase() ?? ''))));
  return left;
}

function saySingle(s: Mine, look: Look, every: readonly Market[], typedLine: string, here0: MarketId | null, how1: SayOptions = {}): Said {
  const how0 = WHOLE.test(typedLine) ? { ...how1, whole: true } : how1;
  const coin = (w: string): boolean => names(every).exact.has(w);
  const line = onEvery(wished(typedLine, coin), coin, s.pos.length);
  // "Give me 500 dollars of eth" goes on as "buy 500 dollars of eth", and whoever reads the words again is told so.
  if (line !== typedLine) {
    const said = saySingle(s, look, every, line, here0, how0);
    return said.meant === undefined ? { ...said, meant: line } : said;
  }
  const all = meantIn(every, line);
  const trimmed = line.trim();
  if (!trimmed) return sayCore(s, look, all, line, here0, how0);

  // Fast path for clean typed commands with zero spoken triggers: preserves every existing typed offset, message & autocomplete verbatim.
  let directTyped: Said | null = null;
  if (!SPOKEN_TRIGGER.test(trimmed)) {
    const direct = sayCore(s, look, all, line, here0, how0);
    const hasUnknown = direct.parts.some((p) => p.means === null);
    // "Buy 500, no wait, 300 of eth" is never read as it was typed, also where it seems to make sense.
    if ((direct.draft !== null || !hasUnknown) && !corrects(trimmed) && !/\bnot\b/i.test(trimmed) && !eitherIn(trimmed)) return direct;
    directTyped = direct;
  }

  // Spoken pipeline: numbers -> pronoun shielding -> self-corrections -> commentary strip -> homophones -> EN/DE clause rewrite -> safety vetoes -> filler strip
  const near = markHint(trimmed, all, look, how0.pasted ? null : here0);
  const norm = normalizeSpoken(line, all, Boolean(how0.owns), near);
  if (norm.kind === 'veto') {
    // Preserve exact typed refusal messages for non-spoken typed commands (e.g. "trailing stop on half of sol at 55").
    if (norm.meant !== null && directTyped && directTyped.draft === null && directTyped.problems.some((p) => p.weight === 'stops')) {
      return directTyped;
    }
    // Preserve `laterIn` exact refusal & cut suggestion for typed over-time lines (e.g. "close half sol twap 30m").
    if (laterIn(line).length) {
      const direct = sayCore(s, look, all, line, here0, how0);
      if (direct.draft === null && direct.problems.length > 0) return direct;
    }
    let choices = [...norm.next];
    // Offer concrete clickable position buttons when "close my sole position" is ambiguous across held positions
    if (choices.length === 0 && norm.words === 'Which position do you want to close?' && s.pos.length > 0) {
      choices = s.pos.slice(0, 4).map((p) => `close ${shortName(p.market).toLowerCase()}`);
    }
    // Offer concrete clickable close-share buttons when close size is vague ("close most of btc", "close some eth")
    if (
      choices.length === 0 &&
      norm.words.startsWith('How much exactly?') &&
      /\b(?:close|sell|exit|cut|trim|reduce|schließ|schliess|verkauf)\b/i.test(line)
    ) {
      const hitPos = s.pos.find((p) => {
        const mk = look.market(p.market);
        const low = line.toLowerCase();
        return (
          (mk && patterned(`\\b${mk.base.toLowerCase()}\\b`).test(low)) ||
          (mk?.name && patterned(`\\b${mk.name.toLowerCase()}\\b`).test(low))
        );
      });
      if (hitPos) {
        const c = shortName(hitPos.market).toLowerCase();
        choices = [`close half ${c}`, `close 25% ${c}`, `close ${c}`];
      }
    }
    // Offer an exact-amount one-tap confirmation when someone hedged a concrete number ("around $500", "roughly 1000")
    if (choices.length === 0 && norm.words === 'Say an exact amount — nothing is guessed.') {
      const stripped = line
        .replace(
          /\b(?:around|roughly|approx(?:imately)?|about|somewhere\s+around|somewhere\s+near|etwa|rund|knapp|um\s+die|ungefähr|ungefaehr|circa|ca\.?)\s+/gi,
          '',
        )
        .replace(/\b(\d+(?:\.\d+)?)\s*(?:-?ish\b|(?:bucks|dollars)?\s*or\s+so\b|give\s+or\s+take\b)/gi, '$1')
        .trim();
      if (stripped && stripped.toLowerCase() !== line.toLowerCase()) {
        const probe = normalizeSpoken(stripped, all, Boolean(how0.owns), near);
        if (probe.kind === 'ok' && probe.canonical) {
          const check = sayCore(s, look, all, probe.canonical, here0, probe.ownsSpot ? { ...how0, owns: true } : how0);
          if (check.draft !== null && !check.problems.some((p) => p.weight === 'stops')) {
            choices = [probe.canonical];
          }
        }
      }
    }
    return {
      draft: null,
      parts: [],
      problems: [{ field: norm.field, words: norm.words, weight: 'stops' }],
      next: choices,
      ...(norm.meant === trimmed ? {} : { meant: norm.meant }),
    };
  }
  const said = sayMeant(s, look, all, line, here0, how0, norm, directTyped);
  return norm.meant === trimmed || said === directTyped ? said : { ...said, meant: norm.meant };
}

function sayMeant(
  s: Mine,
  look: Look,
  all: readonly Market[],
  line: string,
  here0: MarketId | null,
  how0: SayOptions,
  norm: Extract<SpokenOutcome, { kind: 'ok' }>,
  typed: Said | null,
): Said {
  const trimmed = line.trim();
  // A plain "not" that corrects nothing keeps the answer it had.
  if (typed && !norm.turned && !typed.parts.some((p) => p.means === null) && !corrects(trimmed)) return typed;
  const nextHow: SayOptions = norm.ownsSpot ? { ...how0, owns: true } : how0;

  // 1. History-relative ("same as yesterday", "same as yesterday but half", "same as yesterday but smaller")
  const hist = resolveHistoryTrade(s, look, all, norm.preFillers, (canon) => sayCore(s, look, all, canon, here0, nextHow));
  if (hist) return hist;

  // 2. Portfolio-relative ("close half of everything that's red", "close my biggest position", "cut half of my worst position")
  const port = resolvePortfolioClose(s, look, all, norm.preFillers);
  if (port) return port;

  // 3. Parse canonicalized spoken line through the core safety-checked engine
  if (!norm.canonical) return sayCore(s, look, all, line, here0, nextHow);
  const res = sayCore(s, look, all, norm.canonical, here0, nextHow);

  // If canonical failed with no draft and original wasn't modified meaningfully, prefer direct's exact cursor offsets / messages
  if (res.draft === null && norm.canonical.toLowerCase() === trimmed.toLowerCase()) {
    return sayCore(s, look, all, line, here0, nextHow);
  }
  return res;
}

/** A close that no word asked for: "half my eth" names it, and says nothing about what to do with it. */
const NAMED_ONLY = /^\s*(?:the |my |die |meine[nr]? )?(?:half|a third|a quarter|hälfte|\d+ ?%)\s+(?:of\s+)?(?:my\s+|the\s+)?[\w:&.-]+\s*$/i;
/** "Cancel my bitcoin", "take 5 off my hype": the order or the trade, five of them or five dollars? The strict reader takes one of the two. */
const TWO_WAYS =
  /^\s*(?:(?:cancel|storniere?)\s+(?:my|mein\w*)\s+[\w:&.-]+|(?:take|knock|nimm)\s+\d+\s+(?:off|von|vom)\s+(?:my\s+|the\s+|mein\w*\s+)?[\w:&.-]+)\s*$/i;
/** Typed as a line, and nothing in it is open: each word is one the strict reader knows. */
export const isLine = (said: Said, line: string): boolean =>
  said.draft !== null &&
  said.parts.every((p) => p.means !== null) &&
  !said.problems.some((p) => p.weight === 'stops') &&
  !(said.draft.do === 'close' && NAMED_ONLY.test(line)) &&
  !TWO_WAYS.test(line);

/** The trade that is open, changed: closed, turned, or with another stop. */
const changes = (d: Draft | null, id: MarketId): boolean =>
  !!d && (d.do === 'close' || d.do === 'protect' || d.do === 'flip' || d.do === 'leverage' || d.do === 'margin') && d.market === id;
/**
 * "Close half", typed over a chart by somebody with more than one trade open: only the chart says which, and that isn't what they said. It is asked, with
 * the one on the screen first. "Close my short" says it itself where there is one short.
 */
/** A close in its short form, whichever words it was typed in. */
const shutLine = (d: Draft): string | null =>
  d.do === 'close' && !d.price && !d.stopTo && !d.targetTo
    ? `close ${(d.share ?? '1') === '1' ? '' : `${text(parse(d.share) * 100n)}% `}${d.market}`
    : null;
/** "Close all of it" is everything that is open, however it was put. */
const lineOf = (d: Draft | null, line: string): string =>
  d?.do === 'close all' && !d.only && !d.except?.length
    ? `close ${(d.share ?? '1') === '1' ? '' : `${text(parse(d.share!) * 100n)}% of `}everything`
    : line;
/** "Feed forty five dollars into the short": where it is at a loss, once more with the figures as figures. Only an order that stands takes the question's place. */
function inFigures(s: Mine, look: Look, all: readonly Market[], asTyped: string, here: MarketId | null, owns: boolean, now: Said): Said {
  const wants = now.heard?.wants ?? [];
  if (now.draft || now.heard?.fact || !wants.length || !wants.every((w) => w.is === 'ask' && atALoss(w.words))) return now;
  const put = compileSpokenNumbers(asTyped);
  if (put === asTyped || /\d/.test(asTyped)) return now;
  const then = talkedOnce(s, look, all, put, here, owns);
  return then.heard?.wants.length && then.heard.wants.every((w) => w.is !== 'ask') ? then : now;
}
/** What was understood, held once more against the words that were really typed. */
function talked(s: Mine, look: Look, all: readonly Market[], asTyped: string, here: MarketId | null, owns: boolean): Said {
  const now = inFigures(s, look, all, asTyped, here, owns, talkedOnce(s, look, all, asTyped, here, owns));
  if (now.heard?.fact) {
    const { fact } = now.heard,
      words = fact.own
        ? toldUnread(s, asTyped, fact.words, count(GERMAN, asPlain(asTyped)) > count(ENGLISH, asPlain(asTyped)))
        : fact.words;
    return words === fact.words ? now : { ...now, heard: { ...now.heard, fact: { ...fact, words } } };
  }
  if (takenBack(asTyped)) return standing({ wants: [], sure: 2 });
  if (unmeant(asTyped)) return standing({ wants: [], sure: 0 });
  if (now.heard?.wants.some((x) => x.is === 'ask')) {
    if (
      now.heard.wants.every((x) => x.is === 'ask') &&
      goesAlong(asTyped) &&
      !now.heard.wants.some((x) => /follows the price/.test(x.is === 'ask' ? x.words : ''))
    )
      return standing({ wants: [{ is: 'ask', words: GOES_ALONG, next: [] }], sure: 2 });
    // What stands beside a question is held to the same words.
    const beside = now.heard.wants.flatMap((x) => (x.is === 'ask' ? [] : [x.is === 'order' ? lineOf(x.said.draft, x.line) : x.line])),
      wrong = beside.length ? (unread(s, all, asTyped, beside, []) ?? grounds(s, all, asTyped, spelled(asTyped), beside)) : null;
    if (wrong) return standing({ wants: [{ is: 'ask', words: wrong.words, next: [] }], sure: 2 });
    return { ...now, heard: whole(s, look, all, asTyped, now.heard, (one) => sayCore(s, look, all, one, null, owns ? { owns } : {})) };
  }
  const lines = now.heard
    ? now.heard.wants.flatMap((x) => (x.is === 'ask' ? [] : [x.is === 'order' ? lineOf(x.said.draft, x.line) : x.line]))
    : now.draft
      ? [lineOf(now.draft, asTyped.trim())]
      : [];
  if (!lines.length)
    return heldHow(asTyped) && !now.draft ? standing({ wants: [{ is: 'ask', words: HELD_HOW.words, next: [] }], sure: 2 }) : now;
  const drafts = now.heard
      ? now.heard.wants.flatMap((x) => (x.is === 'order' && x.said.draft ? [x.said.draft] : []))
      : now.draft
        ? [now.draft]
        : [],
    speaks = unread(s, all, asTyped, lines, drafts) ?? grounds(s, all, asTyped, spelled(asTyped), lines);
  return speaks ? standing({ wants: [{ is: 'ask', words: speaks.words, next: speaks.next ?? [] }], sure: 2 }) : now;
}
const HEARD_SO = [...CORRECTED, ...PLAINER, ...LATELY];
function talkedOnce(s: Mine, look: Look, all: readonly Market[], asTyped: string, here: MarketId | null, owns: boolean): Said {
  const line = namesOnly(asTyped);
  // "Would you mind closing …?": the order in it, where one comes of it. Otherwise it is the question it was.
  const typed = withoutReason(ways(HEARD_SO, spelled(theOneMeant(line)))),
    // "Whichever of my two losers is older": which one that is, and then every word of it has had its place.
    picks = aside((one: string): string =>
      [
        (x: string) => theOnly(s, ways(HEARD_SO, x)),
        (x: string) => boughtBack(s, all, x),
        (x: string) => leftOver(s, all, x),
        (x: string) => spare(s, x),
        (x: string) => brought(s, look, all, x),
        (x: string) => sized(s, look, all, x),
        (x: string) => looser(s, all, x),
        (x: string) => farOff(look, all, x),
        (x: string) => beside(s, look, all, x),
        (x: string) => grown(s, all, x),
        (x: string) => rather(s, all, x),
        (x: string) => runsAt(s, all, x),
        (x: string) => partLeft(s, all, x),
        (x: string) => theRest(s, all, x),
        (x: string) => eitherEnd(s, look, all, x),
        (x: string) => byName(s, all, x),
        (x: string) => many(s, all, x),
        (x: string) => chosen(s, look, all, x),
      ].reduce((x, step) => step(x), one),
    ),
    // "Could you close my stock trade and my index trade together?": which ones they are is worked out in what the question asks for.
    first = picks(typed),
    order = first === typed ? asWanted(typed) : typed,
    second = order === typed ? order : picks(order),
    picked = second === order ? first : second,
    said = picked,
    wanted = asWanted(picked);
  if (wanted !== line.trim()) {
    const now = talkedAs(s, look, all, wanted, here, owns);
    const heard =
        now.heard ??
        (now.draft ? { wants: [{ is: 'order' as const, line: shutLine(now.draft) ?? wanted, said: now }], sure: 2 as const } : null),
      stands = !!heard?.wants.length && heard.wants.every((w) => w.is !== 'ask'),
      strict = (one: string): Said => sayCore(s, look, all, one, null, owns ? { owns } : {});
    // A figure in what was taken off has to be one of theirs ("Bitcoin at 10×", "up 41 dollars"), or it belongs in the order.
    if (
      stands
        ? !unplaced(s, look, all, said, heard, strict)
        : heard?.wants.length && !heard.wants.every((w) => w.is === 'ask' && atALoss(w.words))
    )
      // Put another way it is a question, and as it was said every word of it has its place: then that is the order.
      return stands ? (now.heard ? now : standing(heard!)) : (asItWas(s, look, all, line, here, owns) ?? now);
    // "Gib mir meine Trades aus" has its answer, and is no order.
    if (now.heard?.fact && wanted.startsWith('Zeig mir ')) return now;
    const then = talkedAs(s, look, all, line, here, owns);
    return now.heard?.wants.length && (then.heard?.fact || !then.heard?.wants.length) && !/\?\s*$/.test(wanted) ? now : then;
  }
  return talkedAs(s, look, all, line, here, owns);
}
/** The orders of a sentence as it was said, where each word of it is accounted for and nothing is open. */
function asItWas(s: Mine, look: Look, all: readonly Market[], line: string, here: MarketId | null, owns: boolean): Said | null {
  const strict = (one: string): Said => sayCore(s, look, all, one, null, owns ? { owns } : {}),
    read = covered(s, look, all, line, { owns, here, strict });
  if (!read?.every || !read.wants.length || read.wants.some((w) => w.is === 'ask')) return null;
  const then = talkedAs(s, look, all, line, here, owns);
  return then.heard?.wants.length && then.heard.wants.every((w) => w.is !== 'ask') ? then : null;
}
function talkedAs(s: Mine, look: Look, all: readonly Market[], line: string, here: MarketId | null, owns: boolean): Said {
  // A plain question has its answer, and is never looked through for an order.
  // "How much is the coin worth": what they own, and no share of Coinbase.
  const asked = sameQuestion(line)
      .replace(/(?<!\p{L})(?:the|my|der|den|mein|meinen?) coin(?!s?\p{L}| (?:stock|share|aktie|trade|long|short|position))/u, (x) =>
        /^(?:the|my)/.test(x) ? 'my coins' : 'meine coins',
      )
      .replace(/(?<=^\W*(?:where|what|wo|was)(?!\p{L}).*)(?<!\p{L})(?:take ?profits?|tp)(?!\p{L})/iu, 'target')
      .replace(/(?<!\p{L})s and p(?!\p{L})/iu, 's&p')
      // "Wo stehen Gold und Silber heute?", "is there a target set on my index trade", "hab ich noch ne open Order für Link".
      .replace(/^\W*wo stehen (?!mein)(.+?)(?: (?:heute|gerade|aktuell|jetzt|im moment))?\W*$/iu, 'was kosten $1')
      .replace(
        /^\W*(?:is there|do i have|have i got) an? (take ?profit|target|stop(?: loss)?|tp)(?: order)? (?:set |in |placed )?(?=(?:on|for|at) my )/iu,
        (_, x: string) => `where is my ${/^st/iu.test(x) ? 'stop' : 'target'} `,
      )
      .replace(
        /^\W*(?:(?:hab|habe) ich (?:noch |da |schon )?(?:'?ne|eine|irgendeine) |wartet (?:noch )?eine |steht (?:noch )?eine |läuft (?:noch )?eine )(?:open |offene |wartende )?order (?:für|auf|bei|in) (.+?)\W*$/iu,
        'any order waiting for $1',
      )
      .replace(/^\W*(?:all in all|overall|alles in allem|unterm strich)[, ]+/iu, '')
      // "What's the damage if …", "up or down on what's open", "where did I put my stop on …".
      .replace(/(?<!\p{L})what(?:['’]?s| is| would be) the damage(?= (?:if|when|at))/iu, 'how much do i lose')
      .replace(/(?<= (?:on|with) )what(?:['’]?s| is) (?:currently |still )?open(?: right now| now| at the moment)?/iu, 'my open trades')
      .replace(
        /(?<=(?<!\p{L})where )(?:did i put|have i put|did i set|have i set) (?=(?:my|the) (?:stop|target|take profit|tp|sl)(?!\p{L}))/iu,
        'is ',
      ),
    plainly = theirFact(s, look, all, asked) ?? factOf(s, look, all, asked),
    told = plainly ?? wideFact(s, look, all, asked),
    // "Can I have a little Coinbase, ninety dollars' worth, going long?" is put as a question and is an order all the same: every word of it says so.
    fact =
      told &&
      (asked.startsWith('any order waiting for ') || ![asked, line].some((one) => ordered(s, look, all, one, owns, plainly !== null)))
        ? told
        : null;
  if (fact) return { draft: null, parts: [], problems: [], next: [], heard: { wants: [], sure: 0, fact } };
  if (advice(line)) return standing({ wants: [], sure: 0 });
  const now = secondly(s, look, all, line, here, owns),
    drafts = now.heard ? now.heard.wants.flatMap((w) => (w.is === 'order' && w.said.draft ? [w.said.draft] : [])) : [now.draft];
  if (!here || s.pos.length < 2 || !drafts.some((d) => changes(d, here)) || take(line, all).coins.length) return now;
  const free = secondly(s, look, all, line, null, owns),
    [one, other] = [now, free].map((x) => JSON.stringify(x.heard?.wants.map((w) => (w.is === 'ask' ? w.words : w.line)) ?? x.draft));
  if (one === other || (free.draft && JSON.stringify(free.draft) === JSON.stringify(now.draft))) return now;
  const d = drafts.length === 1 ? drafts[0]! : null,
    name = (id: MarketId): string => (all.find((m) => m.id === id)?.base ?? id).toLowerCase(),
    part =
      d?.do === 'close' && !d.price && !d.stopTo && !d.targetTo
        ? (d.share ?? '1') === '1'
          ? ''
          : `${text(parse(d.share) * 100n)}% `
        : null,
    ids = [here, ...s.pos.map((p) => p.market).filter((id) => id !== here)].slice(0, 4);
  return {
    draft: null,
    parts: [],
    problems: [],
    next: [],
    heard: { wants: [{ is: 'ask', words: 'Which one?', next: part === null ? [] : ids.map((id) => `close ${part}${name(id)}`) }], sure: 2 },
  };
}
/** A question that says the reader is at a loss, and not that something is open: "Your SOL coins or the trade?" stays the question. */
const atALoss = (words: string): boolean =>
  /^(?:Up or down|Is this what you mean|I don’t know “|I’m not sure|I can’t place|Which market\?)/.test(words);
const standing = (heard: Heard): Said => {
  const first = heard.wants[0];
  return { draft: first?.is === 'order' ? first.said.draft : null, parts: [], problems: [], next: [], heard };
};
/** An order somebody doesn't want any more. */
const UNWANTED =
  /(?<!\p{L})(?:(?:no longer|don[’']?t) want to (?:buy|sell)|not (?:buying|selling) .*any ?more|doch nicht (?:mehr )?(?:kaufen|verkaufen)|nicht (?:mehr|länger) (?:kaufen|verkaufen)|nimmer (?:kaufen|verkaufen))(?!\p{L})/iu;
/** How sure the learned reader has to be before it is heard against the other, or alone. */
const AS_GOOD_AS_SURE = 0.95,
  CERTAIN = 0.99,
  /** Beside the same order from the reader that goes word by word. */
  SAME_ORDER = 0.6,
  /** Words that put it off, or take it back. */
  NOT_TODAY =
    /(?<!\p{L})(?:tomorrow|yesterday|gestern|vorgestern|not|don[’']?t|nicht|kein\p{L}*|never|nie|if only|joking|kidding|scherz|witz|almost|beinahe|says|said|sagt|sagte|would have|hätte|wish)(?!\p{L})/iu;
/**
 * Two readers that know nothing of each other. Where the learned one is as good as sure of something else, neither order stands ready: it is asked which of
 * the two was meant. And where the first is at a loss, the learned one is heard if its order can be proven.
 */
function secondly(s: Mine, look: Look, all: readonly Market[], line: string, here: MarketId | null, owns: boolean): Said {
  if (leaves(line)) return standing({ wants: [], sure: 0 });
  const got = secondReading(s, look, all, line, here, owns);
  if (!got.heard) {
    const d = got.draft,
      both =
        d?.do === 'close' && !d.price && !d.stopTo && !d.targetTo
          ? whichOfBoth(s, all, line, `close ${(d.share ?? '1') === '1' ? '' : `${text(parse(d.share) * 100n)}% `}${d.market}`)
          : null;
    if (both) return standing({ wants: [both], sure: 2 });
    // "Tesla stop: gone" in the short form of a line: it gets the last look as well, and only a question comes of it.
    if (d?.do === 'close' && !d.price && !d.stopTo && !d.targetTo && d.share === '1') {
      const once = settled(s, look, all, line, { wants: [{ is: 'order', line: `close ${d.market}`, said: got }], sure: 2 }, (one) =>
        sayCore(s, look, all, one, null, owns ? { owns } : {}),
      );
      if (once.wants[0]?.is === 'ask') return standing(once);
    }
    // "Nvidia can run all the way to 162, then grab it": a price is no amount.
    const price = d?.do === 'open' && d.size.in === 'quote' ? takenForMoney(look, line, d.market, d.size.amount) : null;
    if (price) return standing({ wants: [{ is: 'ask', words: price, next: [] }], sure: 2 });
    return got;
  }
  const strict = (one: string): Said => sayCore(s, look, all, one, null, owns ? { owns } : {}),
    last = asSaid(s, all, line, settled(s, look, all, line, got.heard, strict), strict);
  // "I no longer want to buy link at 6.80": what isn't wanted is never what is offered.
  if (
    UNWANTED.test(line) &&
    last.wants.some((w) =>
      w.is === 'ask'
        ? /^I don’t know “|Is this what you mean/.test(w.words) || w.next.some((l) => /^(?:buy|long|short|sell|close) /.test(l))
        : /^(?:buy|long|short|sell|close) .* at [\d.]+$/.test(w.line),
    )
  )
    return standing({
      wants: [{ is: 'ask', words: 'Should an order that waits be cancelled, or something else?', next: [] }],
      sure: 2,
    });
  // Every figure that was said has its place in the order, whoever read it.
  if (last.wants.length && last.wants.every((w) => w.is !== 'ask')) {
    const [one, other] = [line, turned(literal(line))].map((said) => unplaced(s, look, all, said, last, strict));
    if (
      one &&
      other &&
      last.wants.length === 1 &&
      last.wants[0]!.is === 'order' &&
      last.wants[0]!.line.startsWith('flip ') &&
      /stopp?/iu.test(line)
    )
      return standing({
        wants: [
          {
            is: 'ask',
            words: 'A flip goes on its own. Turn it round first, then set the stop for the new side.',
            next: [last.wants[0]!.line],
          },
        ],
        sure: 2,
      });
    if (one && other)
      return standing({
        wants: [
          {
            is: 'ask',
            words: `I can’t place “${text(one.v)}${one.is === 'C' ? '%' : one.is === 'X' ? 'x' : ''}”. Is it the amount, the price or the stop?`,
            next: [],
          },
        ],
        sure: 2,
      });
  }
  return last === got.heard ? got : standing(last);
}
/** What only a trade that is open can have, or be. */
const OF_A_TRADE =
  /(?<!\p{L})(?:margin|sicherheit|collateral|einsatz\p{L}*|stopp?s?|target|ziel|kursziel|hebel|leverage|verluste?|loss(?:es)?|erhöh\p{L}*|aufstock\p{L}*|vergrößer\p{L}*|nachleg\p{L}*|(?:den|meinen|the|my) (?:long|short|trade)|(?:die|meine|the|my) position)(?!\p{L})/iu;
/** "Raise the long by 50 dollars", by somebody with one trade: that one, and the order names it. */
function theirOne(s: Mine, look: Look, all: readonly Market[], line: string, here: MarketId | null, owns: boolean, now: Said): Said {
  const asked = now.heard?.wants.length === 1 && now.heard.wants[0]!.is === 'ask' ? now.heard.wants[0]!.words : '',
    p = s.pos.length === 1 ? s.pos[0]! : null;
  if (!p || !/^(?:To which trade|On which trade|Which trade|Which market\?$|Which one\?$)/.test(asked) || !OF_A_TRADE.test(line))
    return now;
  // "Sell the coins, then add all of it to the long": both are said, and which is which.
  const into = /(?<!\p{L})(?:to|into|onto|in|zum|auf) (?:the|my|den|meinen|die|meine) (?:long|short|trade|position)(?!\p{L})/iu.test(line);
  if (
    (!into && /(?<!\p{L})(?:coins?|münzen|spot)(?!\p{L})/iu.test(line)) ||
    take(line, all).coins.length ||
    take(line, all).unlisted.length
  )
    return now;
  const base = p.market.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
    way = p.dir === 1 ? 'long' : 'short',
    word = /(?<=(?<!\p{L})(?:(?:den|meinen|the|my|die|meine) )?)(?:long|short|trade|position)(?!\p{L})/iu.exec(line)?.[0].toLowerCase();
  if ((word === 'long' || word === 'short') && word !== way) return now;
  const said = word
      ? line.replace(patterned(`(?<!\\p{L})(?:(?:den|meinen|the|my|die|meine) )?${word}(?!\\p{L}|[’'])`, 'iu'), `my ${base} ${way}`)
      : `my ${base} ${way}: ${line}`,
    then = turnedOver(s, look, all, said, here, owns),
    strict = (one: string): Said => sayCore(s, look, all, one, null, owns ? { owns } : {}),
    // Every word of it, with none that nobody knows: "the trade's safety pot" stays a question.
    whole = [said, turned(literal(said))].some((one) => covered(s, look, all, one, { owns, here, strict })?.every),
    lines = whole && then.heard?.every ? then.heard.wants.map((w) => (w.is === 'ask' ? '' : w.line)) : [];
  if (
    into &&
    lines.length === 2 &&
    lines[0]!.startsWith('close ') &&
    lines[0]!.endsWith('-USDC') &&
    lines[1]!.startsWith(`${way} ${p.market} $`)
  )
    return then;
  return lines.length === 1 && lines[0]!.includes(p.market) && !lines[0]!.startsWith(way === 'long' ? 'short' : 'long ') ? then : now;
}
/** A question that stays, whoever is sure of what: it is about their money, or about what only they can say. */
const STAYS_OPEN =
  /(?: the coin\?|coins too\?$|in dollars\?|is free|wrong side|at most|can come out|already|Taken back|isn’t possible|^\d[\d.,]* [A-Z0-9]+, or \d)/;
/** The learned reader alone, where it is as good as sure and the few words that decide an order say the same. */
function learntAlone(
  s: Mine,
  look: Look,
  all: readonly Market[],
  line: string,
  here: MarketId | null,
  owns: boolean,
  asked: Heard | null,
): Heard | null {
  if (asked?.fact || asked?.wants.some((w) => w.is === 'ask' && STAYS_OPEN.test(w.words))) return null;
  const strict = (one: string): Said => sayCore(s, look, all, one, null, owns ? { owns } : {}),
    other = surest(s, look, all, line, { owns, here, strict });
  return other?.is === 'order' && other.heard && other.p >= AS_GOOD_AS_SURE ? sure(s, look, all, line, other.heard, strict, owns) : null;
}
function secondReading(s: Mine, look: Look, all: readonly Market[], line: string, here: MarketId | null, owns: boolean): Said {
  const now = theirOne(s, look, all, line, here, owns, turnedOver(s, look, all, line, here, owns)),
    wants = now.heard?.wants ?? [],
    stands = wants.length > 0 && wants.every((w) => w.is !== 'ask'),
    lost = !!now.heard && !now.heard.fact && wants.every((w) => w.is === 'ask' && atALoss(w.words));
  // A line in the short form is read word by word, and there is nothing to guess about it.
  if (!now.heard && now.draft) return now;
  if (!stands) {
    const learnt = learntAlone(s, look, all, line, here, owns, now.heard ?? null);
    if (learnt) return standing(learnt);
  }
  if (!stands && !lost && now.heard) return now;
  const strict = (one: string): Said => sayCore(s, look, all, one, null, owns ? { owns } : {}),
    other = surest(s, look, all, line, { owns, here, strict });
  if (other?.is !== 'order' || !other.heard) return now;
  // One word was strange to the first reader, and it asked about its own order. Where the learned one makes the very same order of all of it, that is it.
  if (lost && other.p >= SAME_ORDER) {
    const lines = other.heard.wants.flatMap((w) => (w.is === 'ask' ? [] : [w.line])),
      only = wants.length === 1 && wants[0]!.is === 'ask' ? wants[0]!.words : '';
    if (
      lines.length === other.heard.wants.length &&
      only.startsWith('I don’t know “') &&
      only.endsWith(` Is this what you mean: ${lines.join(', and ')}?`) &&
      !NOT_TODAY.test(line)
    )
      return standing(other.heard);
  }
  if (other.p < AS_GOOD_AS_SURE) return now;
  const heard = itself(s, all, line, other.heard, strict),
    sound = [line, turned(literal(line))].some((one) => trusted(s, look, all, one, heard, strict, (w) => ELSEWHEN.test(w)));
  // Against an order that stands it needs no proof, only to be all but certain: what comes of it is a question.
  if (!sound && !(stands && other.p >= CERTAIN)) return now;
  if (!stands) return standing(heard);
  // What it has a question about itself is no other order to choose.
  if (heard.wants.some((w) => w.is === 'ask') || !clash(s, all, now.heard!, heard, strict, line)) return now;
  if (beyond(look, heard) && !beyond(look, now.heard!)) return now;
  // Asked again in the plain words the first reader read it in, it says the same: then it only didn't know the turn of phrase.
  const inPlain = turned(literal(line));
  if (inPlain !== line.trim()) {
    const again = surest(s, look, all, inPlain, { owns, here, strict });
    if (again?.is === 'order' && again.heard && again.p >= AS_GOOD_AS_SURE && !clash(s, all, now.heard!, again.heard, strict, line))
      return now;
  }
  const [a, b] = [now.heard!, heard].map((h) => h.wants.flatMap((w) => (w.is === 'ask' ? [] : [w.line])));
  return standing({
    wants: [
      {
        is: 'ask',
        words: `Is this what you mean: ${b!.map(readable).join(', and ')}? Or this: ${a!.map(readable).join(', and ')}?`,
        next: a!.length === 1 && b!.length === 1 ? [b![0]!, a![0]!] : [],
      },
    ],
    sure: 2,
  });
}
/** A stop or a target at a fifth of the price or at five times it: a gain in dollars that was read as a price. */
const beyond = (look: Look, heard: Heard): boolean =>
  heard.wants.some((one) => {
    const g = one.is === 'ask' ? null : /(\S+-(?:PERP|USDC)).* (?:stop|target) ([\d.]+)(?= |$)/.exec(one.line),
      mark = g && look.mark(g[1]!);
    return !!mark && (parse(g[2]!) * 5n < mark || parse(g[2]!) > mark * 5n);
  });
/** An order's own short line, in the words a person would read it in. */
const readable = (line: string): string =>
  line
    .replace(/(?<!\S)[a-z0-9]+:(?=[A-Z0-9])/g, '')
    .replace(/-PERP(?![A-Z])/g, '')
    .replace(/-USDC(?![A-Z])/g, ' coins')
    .replace(/(?<!\S)exactly /g, '')
    .replace(/(?<=\s)([\d.]+)x(?=\s|$)/g, 'at $1×');
/** It begins with what is to be done. */
const BIDS =
  /^\W*(?:(?:please|bitte|ok|okay|now|jetzt|hey|just)[, ]+)*(?:cut|close|sell|buy|kill|dump|exit|cancel|move|set|put|take|halve|trim|shut|ditch|drop|double|add|open|long|short|schließ\p{L}*|verkauf\p{L}*|kauf\p{L}*|mach|setz\p{L}*|nimm|zieh|halbier\p{L}*|lösch\p{L}*|storniere?|verschieb\p{L}*)(?!\p{L})/iu;
/** All of the sentence is accounted for as something to do, or, unless `whole`, as something to ask back about it. */
function ordered(s: Mine, look: Look, all: readonly Market[], line: string, owns: boolean, whole: boolean): boolean {
  const strict = (one: string): Said => sayCore(s, look, all, one, null, owns ? { owns } : {}),
    read = covered(s, look, all, turned(literal(line)), { owns, here: null, strict });
  if (read?.wants.length && !read.wants.some((w) => w.is === 'ask' && (whole || atALoss(w.words)))) return true;
  // "Cut all my losing trades and move my stop up": told to do, with every word of it, and no question of how they stand.
  if (/\?\s*$/.test(line) || !BIDS.test(line)) return false;
  const plain = covered(s, look, all, line, { owns, here: null, strict });
  return !!plain?.every && plain.wants.length > 0 && !plain.wants.some((w) => w.is === 'ask');
}
/**
 * The sentence with its turns of phrase in plain words ("the Tesla short can come off": close it). Where that comes to nothing, the sentence as it was said.
 */
function turnedOver(s: Mine, look: Look, all: readonly Market[], line: string, here: MarketId | null, owns: boolean): Said {
  const other = turned(literal(line));
  if (other === line.trim()) return talkedOver(s, look, all, line, here, owns);
  const now = talkedOver(s, look, all, other, here, owns);
  // A line of its own marks its words where they stand, and these stand elsewhere.
  if (!now.heard && now.draft) return standing({ wants: [{ is: 'order', line: other, said: now }], sure: 2 });
  if (now.heard?.wants.length && !now.heard.wants.every((w) => w.is === 'ask' && atALoss(w.words))) return now;
  const then = talkedOver(s, look, all, line, here, owns);
  return then.draft || then.heard?.wants.length ? then : now;
}
/** What somebody typed: a line as it stands, and anything else as the sentence it is. */
function talkedOver(s: Mine, look: Look, all: readonly Market[], line: string, here: MarketId | null, owns: boolean): Said {
  const how: SayOptions = owns ? { owns } : {},
    strict = (one: string): Said => sayCore(s, look, all, one, null, how),
    // First the reader that accounts for every word. Where one is left over it says nothing, and the others may try.
    every = covered(s, look, all, line, { owns, here, strict });
  // A question that only says it is at a loss: then the reader that has learned how people talk is heard, where all of its order can be proven.
  const learnt = (): Heard | null =>
    vouched(
      s,
      look,
      all,
      line,
      ((h) => (h && deedless(line, h) ? null : h))(hear(s, look, all, line, { owns, here, strict })),
      strict,
      (w) => ELSEWHEN.test(w) || CAREFUL.has(w) || COUNTS.test(w),
    );
  if (every?.wants.length && every.wants.every((w) => w.is === 'ask' && atALoss(w.words))) {
    const other = learnt();
    if (other) return standing(other);
  }
  if (every) {
    // On the desk "buy $100 btc", in the short form of its own line, goes on asking: the future or the coin?
    if (!owns && every.wants.length === 1) {
      const short = sayCore(s, look, all, line, here, how);
      if (
        short.parts.length &&
        short.parts.every((p) => p.means !== null) &&
        short.problems.some((p) => p.weight === 'stops' && p.words.endsWith(' the coin?'))
      )
        return short;
    }
    const order = every.wants[0],
      plain = every.wants.length === 1 && order?.is === 'order' && order.said.draft ? sayCore(s, look, all, line, here, how) : null;
    // A typed line that comes to the same is shown as one, with its own words marked. A percentage said in a sentence needs its "of what" beside it.
    if (
      plain &&
      !(
        /\d ?(?:%|percent|prozent)/i.test(line) &&
        / risk [\d.]+%/.test(order?.is === 'order' ? order.line : '') &&
        /(?<!\p{L})(?:on|an?|my|the|auf|eine[nr]?)(?!\p{L})/iu.test(line)
      ) &&
      isLine(plain, line) &&
      JSON.stringify(draftSignature(plain.draft!)) ===
        JSON.stringify(draftSignature(order?.is === 'order' ? order.said.draft! : plain.draft!))
    )
      return plain;
    return { draft: order?.is === 'order' ? order.said.draft : null, parts: [], problems: [], next: [], heard: every };
  }
  const typed = sayCore(s, look, all, line, here, how);
  // The strict reader alone would take "trim btc to a quarter" for a quarter less: what is asked of every line holds for this one too.
  if (isLine(typed, line)) {
    const whole = saySingle(s, look, all, line, here, how);
    if (whole.draft && JSON.stringify(draftSignature(whole.draft)) === JSON.stringify(draftSignature(typed.draft!))) {
      const net = proven(s, look, all, line, { wants: [{ is: 'order', line, said: typed }], sure: 2 }, strict);
      return net.wants[0]?.is === 'order' ? typed : { draft: null, parts: [], problems: [], next: [], heard: net };
    }
  }
  // A word that nobody knows and that can't matter: "for the tractor". `covered` says so itself.
  const loose = covered(s, look, all, line, { owns, here, strict }, undefined, []);
  if (loose?.every)
    return { draft: loose.wants[0]?.is === 'order' ? loose.wants[0].said.draft : null, parts: [], problems: [], next: [], heard: loose };
  const heardIt = hear(s, look, all, line, { owns, here, strict }),
    said = heardIt && deedless(line, heardIt) ? null : heardIt,
    guess = said && itself(s, all, line, said, strict),
    read = guess && agreed(s, look, all, line, guess, { owns, here, strict }),
    // Nothing made of it, or only that it wasn't understood: then the one thing that is missing is asked.
    heard =
      read && !read.wants.every((w) => w.is === 'ask' && atALoss(w.words))
        ? read
        : (learnt() ?? (lost(read, line) ? (missing(s, all, line) ?? read) : read)),
    first = heard?.wants[0];
  return { draft: first?.is === 'order' ? first.said.draft : null, parts: [], problems: [], next: [], ...(heard ? { heard } : {}) };
}
/** Words that say it isn't for now, or isn't meant. No order stands ready beside one of them. */
const ELSEWHEN =
  /^(?:tomorrow|morgen|later|spaeter|yesterday|gestern|vorgestern|soon|bald|next|naechste\w*|monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag\w*|dienstag\w*|mittwoch\w*|donnerstag\w*|freitag\w*|samstag\w*|sonntag\w*|week\w*|woche\w*|monat\w*|month\w*|year\w*|jahr\w*|joking|kidding|joke|spass|scherz|witz|maybe|vielleicht|perhaps|might|if|ob|why|warum|says|said|sagt|sagte|told|he|she|friend|freund\w*|should|shouldnt|wish|had|hatte|haette|was|were|war|waere|almost|fast|beinahe|think|thinking|ueberleg\w*|wallet|send|deposit|withdraw|trail\w*|between|zwischen|half|every|taeglich|daily|or|oder)$/;
/**
 * A word nobody knows is in it. Two readers that know nothing of each other and make the same order of all the rest: then it stands. Otherwise the order is
 * asked about, one press away, and never stands ready by itself.
 */
/** An order only the older readers made: a word in the sentence isn't accounted for, so it is shown as a question and never stands ready by itself. */
function confirm(net: Heard): Heard {
  const lines = net.wants.flatMap((w) => (w.is === 'order' || w.is === 'wait' ? [w.line] : []));
  if (!lines.length || net.wants.some((w) => w.is === 'ask'))
    return net.wants.some((w) => w.is === 'ask') ? { ...net, wants: net.wants.filter((w) => w.is === 'ask') } : net;
  return {
    wants: [{ is: 'ask', words: `Is this what you mean: ${lines.join(', and ')}?`, next: lines.length === 1 ? lines : [] }],
    sure: 2,
  };
}
function agreed(s: Mine, look: Look, all: readonly Market[], line: string, guess: Heard, how: Hows): Heard {
  const odd: string[] = [],
    loose = covered(s, look, all, line, how, undefined, odd),
    net = proven(s, look, all, line, guess, how.strict);
  if (!loose || !guess.wants.length || !odd.length) return confirm(net);
  const key = (h: Heard): string | null =>
    h.wants.some((w) => w.is === 'ask')
      ? null
      : JSON.stringify(
          h.wants.map((w) => (w.is === 'order' ? (w.said.draft ? draftSignature(w.said.draft) : w.open) : w.is === 'ask' ? '' : w.line)),
        );
  const [mine, theirs] = [key(loose), key(guess)];
  if (mine === null) return odd.length < 4 ? loose : confirm(net);
  if (mine === theirs && !CHANGED.test(line) && !odd.some((w) => ELSEWHEN.test(w) || CAREFUL.has(w))) return loose;
  // "Sold to the man at the back: 0.1 of my ether": what goes against its own words isn't offered either.
  const once = settled(s, look, all, line, loose, how.strict);
  if (once.wants[0]?.is === 'ask') return once;
  const lines = loose.wants.flatMap((w) => (w.is === 'ask' ? [] : [w.line]));
  return {
    wants: [
      {
        is: 'ask',
        words: `I don’t know “${odd[0]!}” here. Is this what you mean: ${lines.join(', and ')}?`,
        next: lines.length === 1 ? lines : [],
      },
    ],
    sure: 2,
  };
}

export function say(s: Mine, look: Look, all: readonly Market[], line: string, here0: MarketId | null, how0: SayOptions = {}): Said {
  if (how0.talk) return talked(s, look, all, line, here0, how0.owns === true);
  const primary = saySingle(s, look, all, line, here0, how0);
  const alts = how0.alternatives?.filter((a) => a.trim() && a.trim().toLowerCase() !== line.trim().toLowerCase()) ?? [];
  if (alts.length === 0) return primary;

  const baseHow: SayOptions = { pasted: how0.pasted, owns: how0.owns };
  const altResults = alts.map((text) => ({ text, res: saySingle(s, look, all, text, here0, baseHow) }));

  // If primary didn't prepare a trade, stay unclear — and offer any valid alternative as a clickable choice!
  if (!primary.draft || primary.problems.some((p) => p.weight === 'stops')) {
    const extraChoices = altResults.filter((x) => x.res.draft !== null).map((x) => x.text);
    if (!extraChoices.length) return primary;
    return { ...primary, next: [...new Set([...primary.next, ...extraChoices])].slice(0, 6) };
  }

  const pSig = JSON.stringify(draftSignature(primary.draft));
  // Full semantic fingerprint for catching acoustic disagreements even when a competing ASR transcript failed a safety/parse check
  // (e.g. different share "half" vs "all", different/unlisted coin "btc" vs "xlm", missing stop, or vetoed modifier like "not"/"most").
  const ALT_FILLERS = new Set([
    'uh',
    'um',
    'umm',
    'er',
    'ah',
    'like',
    'just',
    'please',
    'bitte',
    'mal',
    'now',
    'right',
    'here',
    'okay',
    'ok',
    'yeah',
    'hey',
    'so',
    'well',
    'actually',
    'basically',
    'honestly',
    'the',
    'a',
    'an',
    'my',
    'me',
    'i',
    'of',
    'on',
    'in',
    'at',
    'for',
    'to',
    'with',
    'mit',
    'und',
    'and',
    'der',
    'die',
    'das',
    'den',
    'dem',
    'mein',
    'meine',
    'meinen',
    'meiner',
    'position',
    'positions',
    'positionen',
    'trade',
    'trades',
    'bucks',
    'dollars',
    'dollar',
    'usdc',
    'usd',
    'worth',
    'order',
    'orders',
    'market',
    'it',
    'this',
    'that',
  ]);
  const coreFact = (raw: string): string => {
    const n = normalizeSpoken(raw, all, Boolean(how0.owns), markHint(raw, all, look, how0.pasted ? null : here0));
    if (n.kind === 'veto') return `VETO:${n.words}`;
    const canonTokens = n.canonical
      .toLowerCase()
      .split(/[^a-z0-9$%.:-]+/)
      .filter((w) => w && !ALT_FILLERS.has(w));
    const preTokens =
      n.preFillers
        .toLowerCase()
        .match(
          /\$?\d+(?:\.\d+)?[%xr]?|\b(?:half|quarter|third|all|everything|full|entire|whole|most|some|rest|haelfte|hälfte|halb|viertel|drittel|alles|komplett|ganz|long|short|buy|sell|close|flip|reverse|cancel|protect|limit|stop|target|no|none|entry|spot|perp|isolated|cross|margin|add|take|red|green|losers?|winners?|biggest|largest|smallest|worst|best|except|yesterday|gestern|last|not|don'?t|never|if|when)\b/g,
        ) ?? [];
    return `${canonTokens.join('|')}::${preTokens.join('|')}`;
  };
  const pFact = coreFact(line);

  for (const alt of altResults) {
    if (alt.res.draft && !alt.res.problems.some((p) => p.weight === 'stops')) {
      const aSig = JSON.stringify(draftSignature(alt.res.draft));
      if (aSig !== pSig) {
        const q = altConflictQuestion(primary.draft, alt.res.draft);
        const choices = [...new Set([line.trim(), alt.text.trim()])];
        return {
          draft: null,
          parts: primary.parts,
          problems: [{ field: q.field, words: q.words, weight: 'stops' }],
          next: choices,
        };
      }
    } else if (coreFact(alt.text) !== pFact) {
      // Even when the competing ASR transcript failed a safety check (e.g. "long ... stop 46000" vs "44000", or "short" vs "long"),
      // the two transcripts heard different numbers/sides -> NEVER guess the valid one silently!
      const choices = [...new Set([line.trim(), alt.text.trim()])];
      return {
        draft: null,
        parts: primary.parts,
        problems: [{ field: 'account', words: 'Two different readings were heard. Confirm which one you meant.', weight: 'stops' }],
        next: choices,
      };
    }
  }
  return primary;
}

export function sayCore(s: Mine, look: Look, all: readonly Market[], line: string, here0: MarketId | null, how0: SayOptions = {}): Said {
  // What somebody else wrote never means the market that happens to be on screen.
  const here = how0.pasted ? null : here0;
  const book = names(all),
    tk = read(line, book),
    problems: Problem[] = [];
  const stop = (field: Problem['field'], words: string): void => {
    problems.push({ field, words, weight: 'stops' });
  };
  let next: string[] = [];
  /** Something in the line can't stay as it is, so nothing may go on with these words. */
  let stuck = false;
  const base = line.replace(/\s+$/, '');
  /** The whole line, going on with this. */
  const on = (...x: (string | null | false)[]): void => {
    for (const y of x) if (y) next.push(`${base} ${y}`);
  };
  const swap = (t: Token, w: string): string => line.slice(0, t.at) + w + line.slice(t.end);
  /** The whole line without these words. */
  const cut = (gone: ReadonlySet<Token>, put?: { t: Token; w: string }): string => {
    let out = '',
      at = 0;
    for (const t of tk)
      if (gone.has(t) || put?.t === t) {
        out += line.slice(at, t.at) + (put?.t === t ? put.w : '');
        at = t.end;
      }
    return (out + line.slice(at))
      .replace(/\s+/g, ' ')
      .replace(/(?:\s*[,;])+(?=\s*[,;])/g, '')
      .replace(/\s+([,;])/g, '$1')
      .replace(/[\s,;]+$/, '')
      .trim();
  };
  const done = (draft: Draft | null): Said => {
    const strange = tk.filter((t) => t.means === null);
    if (strange.length)
      problems.push({ field: 'account', words: `I don’t know “${strange.map((t) => t.text).join(' ')}”.`, weight: 'stops' });
    if (strange.length || stuck) next = next.filter((x) => !x.startsWith(base));
    complete();
    return {
      draft: strange.length ? null : draft,
      parts: tk.map((t) => ({ text: t.text, means: t.means })),
      problems,
      next: [...new Set(next)].filter((x) => x !== line).slice(0, 6),
    };
  };
  const no = (field: Problem['field'], words: string, ...ways: string[]): Said => {
    stop(field, words);
    next.push(...ways);
    return done(null);
  };
  /** Finishes the word that is being typed. */
  function complete(): void {
    const last = tk.at(-1);
    if (!last || /\s$/.test(line) || last.n !== null || last.means !== null) return;
    const mine = new Set([...s.pos.map((p) => p.market), ...s.watch]);
    const words = [
      'long',
      'short',
      'close',
      'flip',
      'cancel',
      'risk',
      'stop',
      'target',
      'half',
      'everything',
      'except',
      'entry',
      'market',
      'limit',
      'no stop',
    ].filter((w) => w.startsWith(last.low));
    const coins = all
      .filter((m) => m.open && m.base.toLowerCase().startsWith(last.low))
      .sort((a, b) => Number(mine.has(b.id)) - Number(mine.has(a.id)))
      .slice(0, 4)
      .map((m) => m.base.toLowerCase());
    next = [...words, ...coins].map((w) => swap(last, w)).concat(next);
  }

  if (!tk.length) {
    const p = s.pos[0],
      b = (here && look.market(here)?.base.toLowerCase()) || 'btc';
    next = [
      `long ${b} `,
      `short ${b} `,
      ...(p ? [`${shortName(p.market).toLowerCase()} half off, stop to entry`, 'close everything'] : []),
    ];
    return { draft: null, parts: [], problems, next };
  }

  // ---- what each word is
  type Verb = 'open' | 'add' | 'close' | 'flip' | 'cancel' | 'withdraw' | 'margin in' | 'margin out';
  const verbs: { v: Verb; side?: 'long' | 'short'; t: Token }[] = [];
  /** Every number, by the job it has. Two for one job is a question. */
  const has = {
    size: [] as Num[],
    risk: [] as Num[],
    lev: [] as Num[],
    share: [] as Num[],
    entry: [] as Num[],
    stop: [] as Num[],
    target: [] as Num[],
  };
  type Aim = Num | 'entry' | 'none' | null; // null: the word is there, its price isn't yet
  let stopAim: Aim | undefined, targetAim: Aim | undefined;
  let everything = false,
    atMarket = false,
    address: string | null = null,
    waiting: Token | null = null,
    exactly = false,
    riskSaid = false,
    notWord: Token | null = null,
    dex: string | null = null;
  let mode: 'cross' | 'isolated' | null = null,
    only: 'long' | 'short' | null = null;
  const found: { t: Token; ms: readonly Market[]; except: boolean }[] = [];
  let i = 0,
    except = false,
    shareAfterExcept = false;
  const peek = (k = 0): Token | undefined => tk[i + k];
  const skip = (list: readonly string[]): void => {
    while (peek() && list.includes(peek()!.low)) tk[i++]!.means = '';
  };
  const firstMark = ((): Amount | null => {
    for (const t of tk) {
      const m = t.n === null && !KNOWN.includes(t.low) ? called(t.low, book)?.[0] : undefined;
      if (m) return look.mark(m.id);
    }
    return here ? look.mark(here) : null;
  })();
  const near = (n: Amount, k = 3n): boolean => firstMark === null || (n * k >= firstMark && n <= firstMark * k);

  /** The numbers after a word that names a price: one, or several that are joined. */
  const prices = (what: 'stop' | 'target' | 'entry', kw: Token[], several: boolean): boolean => {
    const ok = (t: Token | undefined): t is Token =>
      !!t && t.n !== null && !t.below && t.unit !== 'x' && (t.unit !== 'r' || what === 'target') && (t.unit !== '%' || what !== 'entry');
    let t = peek(),
      found1 = false;
    // "tp 1 46000": the 1 is its number.
    if (ok(t) && t.unit === '' && t.n! < 10n * ONE && t.n! % ONE === 0n && ok(peek(1)) && !near(t.n!)) {
      t.means = '';
      kw = [...kw, t];
      i++;
      t = peek();
    }
    while (ok(t)) {
      i++;
      found1 = true;
      const unit = t.unit === '$' ? '' : t.unit;
      t.means =
        what === 'entry'
          ? `limit ${num(t.n!)}`
          : `${what} ${unit === 'r' ? `${num(t.n!)} times the risk` : num(t.n!) + (unit === '%' ? ' % away' : '')}`;
      has[what].push({ n: t.n!, unit, uses: [...kw, t] });
      const j = peek(),
        after = peek(1);
      if (j && JOINS.includes(j.low) && ok(after)) {
        j.means = 'or';
        kw = [...kw, j];
        i++;
        t = after;
      } else if (several && ok(j) && j.unit !== '$') t = j;
      else break;
    }
    return found1;
  };
  const isName = (t: Token | undefined): boolean => !!t && t.n === null && !KNOWN.includes(t.low) && !!called(t.low, book);
  /** "A stop", "my take profit": from here on. */
  const exitNext = (): boolean => {
    let k = 0;
    while (['a', 'an', 'the', 'my'].includes(peek(k)?.low ?? '')) k++;
    const w = peek(k)?.low ?? '';
    return STOP.includes(w) || TARGET.includes(w) || (w === 'take' && PROFIT.includes(peek(k + 1)?.low ?? ''));
  };
  /** "Stop 20 link at 8.6": a number before the name says how much of it, when the price comes behind. In a new trade each has its own word. */
  const amountNext = (): boolean => {
    if (peek()?.n == null || tk.some((t) => LONG.includes(t.low) || SHORT.includes(t.low) || ADD.includes(t.low))) return false;
    let k = 1;
    while (WHOSE.includes(peek(k)?.low ?? '')) k++;
    if (!isName(peek(k++))) return false;
    while (TO.includes(peek(k)?.low ?? '')) k++;
    const price = peek(k),
      after = peek(k + 1)?.low ?? '';
    return price?.n != null && price.unit !== 'x' && price.unit !== 'r' && !STOP.includes(after) && !TARGET.includes(after);
  };
  /** "Stop out", "stop selling", "stop to close": what a stop does anyway. It is no deed of its own. */
  const skipItsDeed = (kw: Token): void => {
    let k = 0;
    while (['loss', 'profit', 'order', 'to'].includes(peek(k)?.low ?? '')) k++;
    const deed = peek(k),
      w = deed?.low ?? '';
    if (!deed || ['long', 'short', ...SMALLER].includes(w) || ![...LONG, ...SHORT, ...CLOSE].includes(w)) return;
    if (/[,;]/.test(line.slice(kw.end, deed.at))) return;
    for (const t of tk.slice(i, i + k + 1)) t.means = '';
    i += k + 1;
  };
  const aim = (what: 'stop' | 'target', kw: Token): Aim | undefined => {
    skipItsDeed(kw);
    const from = i;
    skip([...TO, 'loss', ...PROFIT, 'the', 'my', 'is']);
    if (!tk.slice(from, i).some((t) => TO.includes(t.low)) && amountNext()) return null;
    if (prices(what, [kw, ...tk.slice(from, i)], kw.low.endsWith('s'))) return undefined;
    const t = peek();
    if (t && ['entry', 'breakeven', 'be'].includes(t.low) && peek(1)?.n == null) {
      i++;
      t.means = `${what} at the entry`;
      return 'entry';
    }
    if (
      t &&
      (['none', 'off'].includes(t.low) || (t.low === 'no' && peek(1)?.n == null && ![...STOP, ...TARGET, 'a'].includes(peek(1)?.low ?? '')))
    ) {
      i++;
      t.means = `no ${what}`;
      return 'none';
    }
    return null;
  };
  const setAim = (what: 'stop' | 'target', kw: Token): void => {
    const a = aim(what, kw);
    if (a === undefined) return;
    if (what === 'stop') stopAim = stopAim ?? a;
    else targetAim = targetAim ?? a;
  };

  // "isolated margin" and "cross margin" are how a trade is set up, not what is in it.
  const aboutMargin = tk.some((t) => t.low === 'margin') && !tk.some((t) => t.low === 'cross' || t.low === 'isolated');
  while (i < tk.length) {
    const t = tk[i]!,
      w = t.low;
    // Read already, together with a word before it.
    if (t.means !== null) {
      i++;
      continue;
    }
    if (t.n !== null) {
      const one = (): Num => ({ n: t.n!, unit: t.unit, uses: [t] });
      if (t.below) {
        t.means = 'below zero';
        i++;
        stop('size', 'Enter a size above zero.');
        continue;
      }
      if (t.unit === 'x') {
        i++;
        has.lev.push(one());
        t.means = `${num(t.n)}× leverage`;
        continue;
      }
      if (t.unit === 'r') {
        i++;
        has.target.push(one());
        t.means = `target ${num(t.n)} times the risk`;
        continue;
      }
      if (waiting && t.unit !== '%') {
        const kw: Token = waiting;
        waiting = null;
        prices('entry', [kw], false);
        continue;
      }
      const j = peek(1),
        other = peek(2);
      if (j && OR.includes(j.low) && other?.n != null && other.unit !== 'x' && other.unit !== 'r' && t.unit !== '%' && other.unit !== '%') {
        // "142 or 131": where it should go, or where it should end.
        i += 3;
        j.means = 'or';
        t.means = `target ${num(t.n)}`;
        other.means = `stop ${num(other.n)}`;
        has.target.push({ n: t.n, unit: '', uses: [t] });
        has.stop.push({ n: other.n, unit: '', uses: [other] });
        continue;
      }
      i++;
      if (j && (j.low === 'risk' || j.low === 'risking') && peek(1)?.n == null) {
        i++;
        j.means = 'risk';
        riskSaid = true;
        has.risk.push({ ...one(), uses: [t, j] });
        t.means = 'Estimated risk';
        continue;
      }
      if (t.unit === '%' && (j?.low === 'off' || j?.low === 'out' || verbs.some((v) => v.v === 'close'))) {
        if (except) shareAfterExcept = true;
        has.share.push({ n: t.n / 100n, unit: '', uses: [t] });
        t.means = 'part of it';
        continue;
      }
      if (except) shareAfterExcept = true;
      const coins = t.unit === '' && !!j && j.n === null && !KNOWN.includes(j.low) && !!called(j.low, book);
      has.size.push({ ...one(), ...(coins ? { coins } : {}) });
      t.means = t.unit === '%' ? 'part of it' : t.unit === '$' ? 'size in dollars' : 'size';
      continue;
    }
    i++;
    const verb = (v: Verb, means: string, side?: 'long' | 'short'): void => {
      verbs.push({ v, t, ...(side ? { side } : {}) });
      t.means = means;
    };
    if (
      NOT.includes(w) &&
      !(
        w === 'not' &&
        book.exact.has('not') &&
        verbs.at(-1)?.t === tk[i - 2] &&
        !tk.slice(i).some((x) => x.n === null && !KNOWN.includes(x.low) && called(x.low, book))
      )
    ) {
      t.means = 'not';
      notWord ??= t;
      continue;
    }
    if (aboutMargin) {
      const way = MARGIN_IN.includes(w) ? 'margin in' : MARGIN_OUT.includes(w) ? 'margin out' : null;
      if (way) {
        verb(way, way === 'margin in' ? 'put into the trade' : 'take out of the trade');
        continue;
      }
      if (w === 'margin' || MARGIN_FILL.includes(w)) {
        t.means = w === 'margin' ? 'margin' : '';
        continue;
      }
    }
    // "Put a stop on it", "sell stop": the stop is what is meant.
    if ((SETS.includes(w) && exitNext()) || (['buy', 'sell'].includes(w) && STOP.includes(peek()?.low ?? ''))) {
      t.means = '';
      continue;
    }
    if (LONG.includes(w)) {
      verb('open', 'long', 'long');
      continue;
    }
    if (SHORT.includes(w)) {
      verb('open', 'short', 'short');
      continue;
    }
    if (ADD.includes(w)) {
      verb('add', 'add');
      continue;
    }
    if (w === 'take' && PROFIT.includes(peek()?.low ?? '')) {
      t.means = 'target';
      peek()!.means = '';
      i++;
      setAim('target', t);
      continue;
    }
    // "Take half profit", "take 25% of the profit": a target for a part.
    const profit = w === 'take' ? tk.slice(i, i + 4).find((x) => PROFIT.includes(x.low)) : undefined;
    if (profit && tk.slice(i, tk.indexOf(profit)).every((x) => x.unit === '%' || x.low in PARTS || ['a', ...WHOSE].includes(x.low))) {
      t.means = 'target';
      profit.means = '';
      targetAim ??= null;
      continue;
    }
    if (CLOSE.includes(w) || w === 'take') {
      verb('close', 'close');
      continue;
    }
    if (FLIP.includes(w)) {
      verb('flip', 'turn around');
      continue;
    }
    if (CANCEL.includes(w)) {
      verb('cancel', 'cancel');
      continue;
    }
    if (w === 'withdraw' || w === 'send') {
      verb('withdraw', 'send out');
      continue;
    }
    if (verbs.some((v) => v.v === 'withdraw')) {
      if (/^0x/i.test(w)) {
        if (address === null) {
          address = t.text;
          t.means = 'address';
        }
        continue;
      }
      if (w === 'usdc') {
        t.means = 'USDC';
        continue;
      }
      if (w === 'to') {
        t.means = '';
        continue;
      }
    }
    if (STOP.includes(w)) {
      t.means = 'stop';
      setAim('stop', t);
      continue;
    }
    if (TARGET.includes(w)) {
      t.means = 'target';
      setAim('target', t);
      continue;
    }
    if (NONE.includes(w)) {
      const k = peek()?.low === 'a' ? 1 : 0,
        x = peek(k),
        what = x && STOP.includes(x.low) ? 'stop' : x && TARGET.includes(x.low) ? 'target' : null;
      if (!what) continue; // stays without a meaning
      t.means = 'no';
      if (k) peek()!.means = '';
      x!.means = `no ${what}`;
      i += k + 1;
      if (what === 'stop') stopAim ??= 'none';
      else targetAim ??= 'none';
      continue;
    }
    if (w === 'risk' || w === 'risking') {
      t.means = 'risk';
      riskSaid = true;
      const x = peek();
      if (x?.n != null && !x.below && (x.unit === '' || x.unit === '%' || x.unit === '$')) {
        has.risk.push({ n: x.n, unit: x.unit, uses: [t, x] });
        x.means = 'Estimated risk';
        i++;
      }
      continue;
    }
    if (w === 'rr') {
      const x = peek();
      if (x?.n != null && (x.unit === '' || x.unit === 'r')) {
        t.means = 'target';
        x.means = `target ${num(x.n)} times the risk`;
        has.target.push({ n: x.n, unit: 'r', uses: [t, x] });
        i++;
      }
      continue;
    }
    if (w === 'leverage' || w === 'lev') {
      t.means = 'leverage';
      const k = peek() && TO.includes(peek()!.low) ? 1 : 0,
        x = peek(k);
      if (x?.n != null && x.unit === '') {
        if (k) peek()!.means = '';
        x.means = `${num(x.n)}× leverage`;
        has.lev.push({ n: x.n, unit: 'x', uses: [t, x] });
        i += k + 1;
      }
      continue;
    }
    if (w === 'all') {
      // "close all eth", "sell all my eth": the whole of that one, where nothing else follows. With any other word it stays open which was meant.
      const last = tk.at(-1)!;
      if (
        verbs.length === 1 &&
        (verbs[0]!.v === 'close' || verbs[0]!.t.low === 'sell') &&
        last.n === null &&
        !KNOWN.includes(last.low) &&
        called(last.low, book) &&
        tk.slice(i, -1).every((x) => WHOSE.includes(x.low))
      ) {
        for (const x of tk.slice(i, -1)) x.means = '';
        i = tk.length - 1;
        has.share.push({ n: ONE, unit: '', uses: [t] });
        t.means = 'all of it';
        continue;
      }
    }
    if (ALL.includes(w)) {
      everything = true;
      t.means = 'everything';
      continue;
    }
    if (w === 'longs' || w === 'shorts') {
      if (!only) {
        only = w === 'longs' ? 'long' : 'short';
        t.means = `every ${only}`;
      }
      continue;
    }
    if (BUT.includes(w)) {
      except = true;
      t.means = 'except';
      continue;
    }
    if (w in PARTS) {
      if (except) shareAfterExcept = true;
      has.share.push({ n: PARTS[w]!, unit: '', uses: [t] });
      t.means = w === 'half' ? 'half' : `a ${w}`;
      continue;
    }
    if (w === 'cross' || w === 'isolated') {
      mode = w;
      t.means = w;
      continue;
    }
    // "Isolated margin", "cross margin": it only says of what, and the other word says which.
    if (w === 'margin' && tk.some((x) => x.low === 'cross' || x.low === 'isolated')) {
      t.means = '';
      continue;
    }
    // The answer "coins" to "Dollars or coins?", so that it isn't asked again.
    if (w === 'exactly' && peek()?.n != null) {
      exactly = true;
      t.means = '';
      continue;
    }
    if (w === 'market') {
      atMarket = true;
      t.means = 'at market';
      continue;
    }
    if (ENTRY.includes(w) || w === '@' || w === 'at') {
      t.means = w === 'at' || w === '@' ? '' : 'limit';
      if (peek()?.low === 'market') continue;
      const from = i;
      skip([...TO, 'zone']);
      if (!prices('entry', [t, ...tk.slice(from, i)], w === 'entries') && !['at', '@'].includes(w)) waiting = t;
      continue;
    }
    if (w === 'move' || w === 'set') {
      const x = peek();
      if (!book.exact.has(w) || (x && [...STOP, ...TARGET, 'my', 'the'].includes(x.low))) {
        t.means = '';
        continue;
      }
    }
    if (book.dex.has(w) && !called(w, book)) {
      dex = w;
      t.means = `on ${w}`;
      continue;
    }
    const m = KNOWN.includes(w) && w !== 'move' && w !== 'not' ? undefined : called(w, book);
    if (m) {
      found.push({ t, ms: m, except });
      t.means = m.length === 1 ? (m[0]!.name ?? m[0]!.base) : m[0]!.base;
      continue;
    }
    // "Move the stop on btc to 44000": the price of the stop that was named before.
    if (w === 'to' && peek()?.n != null && !verbs.length && (stopAim === null || targetAim === null)) {
      t.means = '';
      prices('entry', [t], false);
      continue;
    }
    if (FILL.includes(w) || (TO.includes(w) && !(peek()?.n != null && w === 'to'))) {
      t.means = '';
      continue;
    }
    const like = KNOWN.includes(w) ? null : close(w, book);
    if (like) {
      found.push({ t, ms: like, except });
      t.means = like[0]!.name ?? like[0]!.base;
      continue;
    }
    // stays without a meaning: nothing is guessed
  }

  // ---- one line, one thing
  if (notWord) {
    problems.length = 0;
    return no('account', `A line with “${(notWord as Token).text.toLowerCase()}” does nothing here.`);
  }
  const later = laterIn(line);
  if (
    later.length &&
    (verbs.length || stopAim !== undefined || targetAim !== undefined) &&
    !verbs.some(({ v }) => v === 'withdraw' || v === 'cancel')
  ) {
    problems.length = 0;
    const gone = new Set(tk.filter((t) => later.some((x) => t.at >= x.at && t.end <= x.at + x.text.length)));
    for (const t of gone) t.means = 'not possible here';
    return no('account', `${AT_ONCE.title}. ${AT_ONCE.note(later)}`, cut(gone));
  }
  if (problems.length) return done(null);
  const first = tk.find((t) => t.means !== '') ?? tk[0]!,
    exits = stopAim !== undefined || targetAim !== undefined || has.stop.length > 0 || has.target.length > 0;
  // "Stop on my link short at 8.6", "link short stop 8.6": the trade that is open, not one more of it.
  const whose = ((): 'long' | 'short' | null => {
    const [v, more] = verbs,
      at = v ? tk.indexOf(v.t) : -1,
      before = tk[at - 1],
      after = tk[at + 1];
    if (!v?.side || more || !exits || !['long', 'short'].includes(v.t.low) || !before || isName(after)) return null;
    if (!isName(before) && !WHOSE.includes(before.low)) return null;
    if (riskSaid || has.risk.length || has.lev.length) return null;
    if ((has.size.length > 0 || has.entry.length > 0) && !STOP.includes(first.low) && !first.means?.startsWith('target')) return null;
    const mine = found.some((f) => f.ms.some((m) => posOf(s, m.id)?.dir === (v.side === 'long' ? 1 : -1)));
    return mine || STOP.includes(first.low) || first.means?.startsWith('target') ? v.side : null;
  })();
  if (whose) verbs.length = 0;
  const joined = verbs.map((v) => v.v).filter((v, k, l) => l.indexOf(v) === k);
  const sides = [...new Set(verbs.flatMap((v) => (v.side ? [v.side] : [])))];
  if (sides.length > 1) return no('account', 'Two sides: long and short. Keep one.');
  const selling = joined.length === 1 && joined[0] === 'open' && sides[0] === 'short' && verbs.some((v) => v.t.low.startsWith('sell'));
  const partly = has.share.length > 0 || everything || only !== null || has.size.some((x) => x.unit === '%');
  // "Sell half of it" closes, also with "stop to entry" behind it; it doesn't go short. Without a deed "half of it" and "half off" close too, but
  // "stop on half of it" closes nothing: beside a stop or a target only the word "off" does.
  const off = tk.some((t) => t.low === 'off' && t.means === ''),
    closes = selling || (joined.length === 0 && (off || !exits));
  if (closes && has.share.length) joined.splice(0, 1, 'close');
  // "close btc long", "close my long btc", "close long btc", "close the short eth" name what is held; they open nothing.
  // Also allow "close half of my avax long and move the stop to breakeven" when the side label precedes `,`/`and`!
  const holding =
    joined.length === 2 &&
    joined.includes('close') &&
    !except &&
    (!only || only === sides[0]) &&
    verbs.every((v) => v.v === 'close' || ['long', 'short'].includes(v.t.low)) &&
    verbs
      .filter((v) => v.v === 'open')
      .every((v) => {
        const prev = tk[tk.indexOf(v.t) - 1];
        return (
          prev &&
          (isName(prev) ||
            ALL.includes(prev.low) ||
            CLOSE.includes(prev.low) ||
            WHOSE.includes(prev.low) ||
            prev.low in PARTS ||
            prev.unit === '%') &&
          !/[,;&]|\b(and|then)\b/i.test(line.slice(0, v.t.at))
        );
      })
      ? sides[0]!
      : null;
  if (holding) joined.splice(0, 2, 'close');
  // "close all long" is "close all longs": the other side stays.
  if (holding && everything) only = holding;
  if (joined.length > 1) return no('account', 'Enter one action per line.');
  let verb: Verb | null = joined[0] ?? null;
  const bought = verbs.some((v) => ['buy', 'sell', 'buying', 'selling'].includes(v.t.low));

  // "Stop on my btc at 45000": the price comes after the name, and with nothing to open or close it can only be the stop's.
  if (verbs.length === 0 && !has.risk.length && (stopAim === null) !== (targetAim === null)) {
    const what = stopAim === null ? 'stop' : 'target';
    // "Stop on 20 link at 8.6": the price is the one behind "at". What stands before a name is how much of it.
    const away = (one: Num): boolean => one.unit === '%' && ['at', 'to', '@'].includes(tk[tk.indexOf(one.uses[0]!) - 1]?.low ?? '');
    const bare = has.size.filter((one) => (one.unit === '' && !one.coins) || away(one)),
      [far, ...more] = has.entry.length ? has.entry : bare;
    if (far && !more.length && !has[what].length) {
      has.entry = [];
      has.size = has.size.filter((one) => one !== far);
      has[what].push(far);
      far.uses.at(-1)!.means = `${what} ${num(far.n)}${far.unit === '%' ? ' % away' : ''}`;
    }
  }
  // Two numbers that want the same job.
  const same = (a: Num, b: Num): boolean => a.n === b.n && a.unit === b.unit;
  const show = (x: Num): string =>
    `${x.unit === '$' ? '$' : ''}${num(x.n)}${x.unit === '%' ? '%' : x.unit === 'x' ? '×' : x.unit === 'r' ? ' R' : ''}`;
  for (const [what, field, label] of [
    ['entry', 'price', ''],
    ['target', 'target', ''],
    ['stop', 'stop', 'stops'],
    ['risk', 'size', 'risks'],
    ['size', 'size', 'sizes'],
    ['share', 'size', 'sizes'],
    ['lev', 'leverage', 'leverages'],
  ] as const) {
    const xs = has[what].filter((x, k, l) => l.findIndex((y) => same(x, y)) === k);
    if (xs.length < 2) {
      has[what] = xs;
      continue;
    }
    const ways = xs.map((x) => {
      const keep = new Set(x.uses);
      return cut(
        new Set(
          has[what]
            .filter((y) => y !== x)
            .flatMap((y) => y.uses)
            .filter((t) => !keep.has(t))
            .concat(x.uses.filter((t) => JOINS.includes(t.low) && t.means === 'or')),
        ),
      );
    });
    return no(
      field,
      what === 'entry'
        ? 'Which entry?'
        : what === 'target'
          ? 'Which target? One order takes one.'
          : `${xs.length === 2 ? 'Two' : xs.length} ${label}: ${what === 'share' ? 'one part and another' : xs.map(show).join(' and ')}. Keep one.`,
      ...ways,
    );
  }
  if (has.stop[0]) {
    if (stopAim !== undefined && stopAim !== null) return no('stop', 'Two different things about the stop. Keep one.');
    stopAim = has.stop[0];
  }
  if (has.target[0]) {
    if (targetAim !== undefined && targetAim !== null) return no('target', 'Two different things about the target. Keep one.');
    targetAim = has.target[0];
  }
  // "Cancel my sol stop" is "sol no stop" in other words.
  if (verb === 'cancel' && !everything && (stopAim === null) !== (targetAim === null) && (stopAim ?? targetAim ?? null) === null) {
    if (stopAim === null) stopAim = 'none';
    else targetAim = 'none';
    verb = null;
  }
  const size = has.size[0] ?? null,
    risk = has.risk[0] ?? null,
    lev = has.lev[0]?.n ?? null,
    share = has.share[0]?.n ?? null,
    limit = has.entry[0]?.n ?? null;
  if (limit !== null && atMarket) return no('price', `At ${num(limit)} or at market? Keep one.`);

  // ---- which market
  /** Positions that weren't read are never "none", and neither are those that may have changed since. */
  const lacks = (words: string): string =>
    s.unread ? 'Your positions can’t be read right now. Try again in a moment.' : s.old ? 'Checking what you have open.' : words;
  const owned = (m: Market): boolean => !!posOf(s, m.id) || s.coins.some((c) => c.where === 'trading' && c.market === m.id);
  const margin = verb === 'margin in' ? 'add' : verb === 'margin out' ? 'take' : null;
  const holds = verb === 'close' || verb === 'flip' || verb === 'add' || verb === null || margin !== null || (selling && partly);
  const exit = stopAim !== undefined ? 'stop' : 'target',
    dirOf = (side: 'long' | 'short'): Dir => (side === 'long' ? 1 : -1);
  /**
   * "Sell half eth stop 1500", "buy link at 8.6 stop", "close half link target 7": now, or at that price? Its price, where it fits the trade that is
   * open. Then it asks, and offers no order.
   */
  const exitMeant = (m: Market): Num | null => {
    const p = posOf(s, m.id),
      mark = look.mark(m.id);
    if (!p || mark === null || !verbs.length || !exits || risk || lev !== null) return null;
    if (/[,;&]|\b(?:and|then|with)\b|\b(?:stop|target) to\b/i.test(line)) return null;
    const goes = verbs.every((v) => /^(?:buy|sell)/.test(v.t.low) && v.side && (share !== null || dirOf(v.side) !== p.dir)),
      // "Close half btc stop 44000" says two things, and both of them are done.
      ends = verb === 'close' && verbs.every((v) => v.v === 'close') && ((share === null && !size) || !stopAim),
      at = stopAim === null || targetAim === null ? has.entry[0] : limit === null ? (has.stop[0] ?? has.target[0]) : undefined;
    if (at?.unit !== '' || !(goes || ends)) return null;
    return (exit === 'stop' ? at.n < mark : at.n > mark) === (p.dir === 1) ? at : null;
  };
  const pick = (f: { t: Token; ms: readonly Market[] }): Market | null => {
    // A coin that is paid in something this account doesn't hold is no answer.
    let ms = f.ms.some((m) => m.quote === 'USDC') ? f.ms.filter((m) => m.kind === 'perp' || m.quote === 'USDC') : f.ms;
    // Only a trade has leverage, margin, risk-sizing, flip, or a short/long position label. A coin somebody owns has none of those.
    if (
      (margin !== null || lev !== null || risk || whose !== null || verb === 'flip' || (verb === null && mode !== null)) &&
      ms.some((m) => m.kind === 'perp')
    )
      ms = ms.filter((m) => m.kind === 'perp');
    if (dex) ms = ms.filter((m) => m.id.toLowerCase().startsWith(`${dex}:`));
    if (!ms.length) {
      stop('market', `There is no ${f.t.text.toUpperCase()} on ${dex}.`);
      return null;
    }
    if (ms.length > 1) {
      const mine = ms.filter(owned),
        waits = ms.filter((m) => s.orders.some((o) => o.market === m.id)),
        asked = ms.filter(exitMeant);
      if (asked.length === 1) ms = asked;
      else if (holds && mine.length) {
        // Selling a coin when you hold a spot coin AND a short perp: selling closes the spot coin, never the short!
        const sellSpot = selling && how0.owns ? mine.filter((m) => m.kind === 'spot') : [],
          // A trade is closed, a coin is sold: with both open, "close btc" is the trade. Before the trades are read it can't be the coin either.
          // "The whole lot" may mean both, so that still asks.
          closes = verb === 'close' && !how0.whole && verbs.every((v) => /^(?:close|exit|out)$/.test(v.t.low)),
          trades = closes ? mine.filter((m) => m.kind === 'perp') : [];
        if (closes && !trades.length && s.unread && ms.some((m) => m.kind === 'perp')) {
          stop('market', lacks(''));
          return null;
        }
        ms = sellSpot.length === 1 ? sellSpot : trades.length === 1 ? trades : mine;
      } else if (
        selling &&
        how0.owns &&
        stopAim === undefined &&
        targetAim === undefined &&
        lev === null &&
        !risk &&
        !mode &&
        mine.some((m) => m.kind === 'spot') &&
        !mine.some((m) => m.kind === 'perp' && posOf(s, m.id)?.dir === 1)
      ) {
        ms = mine.filter((m) => m.kind === 'spot');
      } else if (holds && verb !== null) {
        stop('market', lacks(`You have no ${ms[0]!.base} position.`));
        return null;
      } else if (verb === null && (stopAim !== undefined || targetAim !== undefined) && !risk && !size && !(has.stop[0] && has.target[0])) {
        stop('market', lacks(`You have no ${ms[0]!.base} position.`));
        return null;
      } else if (verb === 'cancel' && waits.length) ms = waits;
      // Long and short are words of futures. "Buy" may mean either; outside the desk (`owns`) with no stop/leverage/risk, bare "buy" means the coin itself.
      else if (!bought && ms.some((m) => m.kind === 'perp')) ms = ms.filter((m) => m.kind === 'perp');
      else if (
        how0.owns &&
        bought &&
        !selling &&
        stopAim === undefined &&
        targetAim === undefined &&
        lev === null &&
        !risk &&
        !mode &&
        ms.some((m) => m.kind === 'spot')
      )
        ms = ms.filter((m) => m.kind === 'spot');
      if (ms.length > 1 && here && ms.some((m) => m.id === here)) ms = ms.filter((m) => m.id === here);
    }
    if (ms.length === 1) return ms[0]!;
    const bases = new Set(ms.map((m) => m.base));
    const said = (m: Market): string =>
      m.kind === 'spot'
        ? `${m.base} the coin`
        : m.id.includes(':')
          ? `${m.base} on ${m.id.split(':')[0]}`
          : bases.size > 1
            ? m.base
            : `${m.base} futures`;
    stop('market', `${f.t.text.toUpperCase()} is ${ms.length === 2 ? 'two' : ms.length} markets: ${ms.map(said).join(' or ')}?`);
    next = ms.map((m) => swap(f.t, m.id));
    return null;
  };
  const key = (f: { ms: readonly Market[] }): string =>
    f.ms
      .map((m) => m.id)
      .sort()
      .join();
  const once = <T extends { ms: readonly Market[] }>(l: T[]): T[] =>
    l.filter(
      (f, k) =>
        l.findIndex(
          (g) =>
            key(g) === key(f) ||
            g.ms.some((m) => m.base === f.ms[0]!.base && f.ms.length === 1) ||
            f.ms.some((m) => m.base === g.ms[0]!.base && g.ms.length === 1),
        ) === k,
    );
  const spared = found.filter((f) => f.except);
  let named = once(found.filter((f) => !f.except));
  // The exact one of two ways to write the same market.
  named = named.map((f) => found.filter((g) => !g.except && key(g) !== key(f) && g.ms.every((m) => f.ms.includes(m)))[0] ?? f);
  // "close all orders" means the orders, and those are cancelled. Closing the position for it would be the opposite of what was meant.
  const orders = (t: Token, k: number): boolean =>
    t.low === 'orders' || (t.low === 'order' && !['market', 'limit'].includes(tk[k - 1]?.low ?? ''));
  if (verb === 'close' && tk.some(orders)) {
    const what = everything || !named.length ? 'all' : named[0]!.t.text.toLowerCase();
    return no('account', 'Orders are cancelled, positions are closed. Which one?', `cancel ${what}`, `close ${what}`);
  }
  /** Nothing that was said may be left out in silence. */
  const spare = (allowed: string): boolean => {
    const there: [string, unknown, Problem['field'], string][] = [
      ['size', size, 'size', 'a size'],
      ['risk', risk || riskSaid, 'size', 'a risk'],
      ['lev', lev, 'leverage', 'leverage'],
      ['share', share, 'size', 'a part'],
      ['entry', limit !== null || waiting, 'price', 'a price'],
      ['stop', stopAim !== undefined, 'stop', 'a stop'],
      ['target', targetAim !== undefined, 'target', 'a target'],
      ['all', everything || only, 'market', '“everything”'],
      ['except', except, 'market', '“except”'],
      ['mode', mode, 'leverage', `“${mode}”`],
      ['market', atMarket, 'price', '“market”'],
      ['to', address, 'to', 'an address'],
    ];
    const x = there.find(([k, v]) => v && !allowed.split(' ').includes(k));
    if (x) stop(x[2], `I don’t know what ${x[3]} should do here. Leave it out.`);
    return !x;
  };

  if (verb === 'withdraw') {
    const asset = named.length ? named[0]!.ms[0]!.base : 'USDC';
    if (named.length > 1) return no('market', 'Choose one coin.');
    if (!spare('size to')) return done(null);
    if (!size || size.unit === '%') return no('size', 'How much?');
    if (!address) {
      on('to 0x');
      return no('to', 'Paste the recipient’s wallet address.');
    }
    return done({ do: 'withdraw', asset, amount: text(size.n), to: address });
  }
  const smaller = verbs.some((one) => SMALLER.includes(one.t.low));
  if (verb === 'cancel') {
    const allOneMarketOrders =
      everything &&
      named.length === 1 &&
      tk.some((t) => /^orders?$/i.test(t.low)) &&
      tk.some((t) => t.low === 'all') &&
      !tk.some((t) => t.low === 'everything');
    if (except || only || named.length > 1 || (everything && named.length && !allOneMarketOrders)) {
      return no('market', 'Cancel takes one market, or all of them.');
    }
    if (stopAim !== undefined || targetAim !== undefined) {
      const what = stopAim !== undefined ? 'stop' : 'target';
      return no(
        what,
        `Take the ${what} away on its own: “${(named[0]?.t.text ?? 'btc').toLowerCase()} no ${what}”.`,
        ...(named[0] ? [`${named[0].t.text.toLowerCase()} no ${what}`] : []),
      );
    }
    if (!spare('all')) return done(null);
    if (!named.length) return done({ do: 'cancel', orders: 'all' });
    const m = pick(named[0]!);
    return done(m ? { do: 'cancel', orders: 'all', market: m.id } : null);
  }
  if ((everything || only) && !named.length && (verb === 'close' || (verb === null && stopAim === undefined && targetAim === undefined))) {
    if (shareAfterExcept) return no('size', 'Close a share of one market on its own, or keep the whole market out with “except”.');
    if (size)
      return no(
        'size',
        'A dollar or coin size works on one market at a time.',
        ...s.pos.slice(0, 5).map((p) => `close half ${shortName(p.market).toLowerCase()}`),
      );
    if (share !== null && (share <= 0n || share > ONE)) return no('size', 'Choose up to 100% to close.');
    if (verb === null)
      return no('account', `What about ${only ? `every ${only}` : 'everything'}?`, only ? `close all ${only}s` : 'close everything');
    if (smaller && share === null) return no('size', 'By how much? One market at a time.', 'close everything');
    if (stopAim !== undefined || targetAim !== undefined) return no('stop', 'Nothing is left to protect when everything closes.');
    if (!spare('all except market share')) return done(null);
    const ids: MarketId[] = [];
    for (const f of spared) {
      const mine = f.ms.filter((m) => posOf(s, m.id));
      if (!mine.length)
        return no(
          'market',
          lacks(
            `You hold no ${f.t.text.length > 4 && f.ms.length > 1 ? f.t.text.toLowerCase() : KNOWN.includes(f.t.low) || f.t.low === 'oil' ? f.t.low : f.ms[0]!.base}, so nothing is closed.`,
          ),
        );
      ids.push(...mine.map((m) => m.id));
    }
    if (except && !ids.length) return no('market', 'Except what?', ...s.pos.map((p) => `${base} ${shortName(p.market).toLowerCase()}`));
    const shareField = share !== null && share < ONE ? { share: text(share) } : {};
    if (only) {
      const those = s.pos.filter((p) => (p.dir === 1) === (only === 'long') && !ids.includes(p.market)).map((p) => p.market);
      return those.length ? done({ do: 'close all', only: those, ...shareField }) : no('market', lacks(`You have no ${only} open.`));
    }
    if (!except && s.pos.length > 1 && share === null) on(`except ${shortName(s.pos[0]!.market).toLowerCase()}`);
    return done({ do: 'close all', ...(ids.length ? { except: [...new Set(ids)] } : {}), ...shareField });
  }
  // "stop on everything 5%": as far from its own price for each of them. One price fits one trade, a distance fits all.
  if ((everything || only) && !named.length && verb === null && stopAim !== undefined && targetAim === undefined) {
    // "stop on everything 5%": the word between them left the distance without its job.
    const apart = stopAim === null && size?.unit === '%' ? size : null,
      aim = apart ?? stopAim;
    if (!spare(apart ? 'stop all except size' : 'stop all except')) return done(null);
    for (const t of apart?.uses ?? []) t.means = 'stop, that far away';
    const kept: MarketId[] = [];
    for (const f of spared) {
      const mine = f.ms.filter((m) => posOf(s, m.id));
      if (!mine.length) return no('market', lacks(`You hold no ${f.ms[0]!.base}, so nothing is set.`));
      kept.push(...mine.map((m) => m.id));
    }
    if (except && !kept.length) return no('market', 'Except what?', ...s.pos.map((p) => `${base} ${shortName(p.market).toLowerCase()}`));
    const those = s.pos.filter((p) => (!only || (p.dir === 1) === (only === 'long')) && !kept.includes(p.market));
    if (!those.length)
      return no('market', lacks(only ? `You have no ${only} open.` : `You have no${kept.length ? ' other' : ''} open position.`));
    const far = `stop on ${only ? `all ${only}s` : 'everything'} 5%`;
    if (aim === null) return no('stop', 'Which market? Or say how far for all of them, such as 5%.', far);
    if (aim === 'none' || aim === 'entry')
      return no(
        'stop',
        aim === 'none' ? 'A stop is taken away one trade at a time.' : 'A stop goes to its entry one trade at a time.',
        ...those.slice(0, 5).map((p) => `${shortName(p.market).toLowerCase()} ${aim === 'none' ? 'no stop' : 'stop to entry'}`),
      );
    if (aim.unit !== '%') return no('stop', 'One price can’t fit every trade. Say how far away, such as 5%.', far);
    const away = aim.n / 100n;
    if (away <= 0n) return no('stop', 'Enter a distance above zero.', far);
    if (away >= ONE && those.some((p) => p.dir === 1)) return no('stop', 'That far the price can’t fall.', far);
    const stops: { market: MarketId; stop: Dec }[] = [];
    for (const p of those) {
      const m = look.market(p.market),
        from = look.mark(p.market);
      if (!m || from === null) return no('market', `No price for ${shortName(p.market)} yet.`);
      stops.push({ market: p.market, stop: text(toStep(m, from - BigInt(p.dir) * mul(from, away))) });
    }
    const [one] = stops;
    // One trade has its own review, which also asks before it moves a stop further away.
    return done(stops.length === 1 ? { do: 'protect', ...one!, target: 'keep' } : { do: 'protect all', stops });
  }
  if (named.length > 1)
    return no(
      'market',
      `${named.length === 2 ? 'Two' : named.length} markets: ${named.map((f) => f.t.text.toUpperCase()).join(' and ')}. One at a time.`,
    );
  let m: Market | null;
  if (named.length) {
    m = pick(named[0]!);
    if (!m) return done(null);
  } else {
    m = here ? look.market(here) : null;
    if (!m || everything) {
      stop('market', 'Which market?');
      if (/\s$/.test(line) || tk.at(-1)!.means !== null)
        next = (verb === 'open' ? s.watch : s.pos.map((p) => p.market)).slice(0, 5).map((x) => `${base} ${shortName(x).toLowerCase()}`);
      return done(null);
    }
  }
  if (except) return no('market', 'One market at a time.');
  if (only || (everything && (verb !== null || !exits))) return no('market', `${m.base} or everything? Keep one.`);
  const mark = look.mark(m.id),
    p = posOf(s, m.id),
    coin = m.base.toLowerCase();
  if (mark === null) return no('market', `No price for ${m.base} yet.`);
  if (waiting) {
    on(num(toStep(m, mark)).replace(/,/g, ''));
    return no('price', 'Enter a price above zero.');
  }
  const heldSide = p?.dir === 1 ? 'long' : 'short';
  /** The same stop and target for all of the trade: the one way there is to set them from here. */
  const whole = (dir: Dir): string => {
    const one = (what: 'stop' | 'target', a: Aim | undefined): string[] => {
      if (a === undefined) return [];
      const away = what === 'stop' ? dir : (-dir as Dir);
      return [what, a === null ? suggest(m!, away, mark) : typeof a === 'string' ? a : `${num(a.n).replace(/,/g, '')}${a.unit}`];
    };
    return [coin, ...one('stop', stopAim), ...one('target', targetAim)].join(' ');
  };
  const meant = exitMeant(m);
  if (p && meant) {
    if (tk.some((t) => t.means === null)) return done(null);
    if (stopAim === null) stopAim = meant;
    if (targetAim === null) targetAim = meant;
    return no(exit, `Close now, or set the ${exit} of your ${m.base} ${heldSide}? Say one of them.`, whole(p.dir));
  }
  // "Short 5 ant stop 40": it would go off at once. That comes before how far away it is.
  const dirSaid: Dir | null =
    verb === 'open' && sides[0] ? dirOf(sides[0]) : ((verb === null || verb === 'close' || verb === 'add') && p?.dir) || null;
  for (const what of ['stop', 'target'] as const) {
    const x = has[what][0];
    if (!x || x.unit !== '' || x.n === 0n || dirSaid === null) continue;
    const from = verb === 'open' ? (limit ?? mark) : mark,
      above = (what === 'stop') === (dirSaid === -1);
    if (above ? x.n > from : x.n < from) continue;
    stuck = true;
    stop(
      what,
      `A ${m.kind === 'spot' ? 'coin' : dirSaid === 1 ? 'long' : 'short'}’s ${what} goes ${above ? 'above' : 'below'} ${from === mark ? 'the price' : 'its entry'}, ${num(from)}.`,
    );
  }
  // One digit too few, a point for a comma, another coin's price: nobody means that.
  for (const [what, x, k] of [
    ['price', has.entry[0], 3n],
    ['stop', has.stop[0], 3n],
    ['target', has.target[0], 10n],
  ] as const)
    if (x && x.unit === '') {
      if (x.n === 0n) return no(what, 'Enter a price and size above zero.');
      if (x.n * 3n < mark || x.n > mark * k)
        return stuck ? done(null) : no(what, `${num(x.n)} is far from the price of ${num(mark)}. Check it.`);
    }

  /** A price out of what was said: as it is, or as a distance from where the trade starts. */
  const price = (
    a: Exclude<Aim, null>,
    what: 'stop' | 'target',
    dir: Dir,
    from: Amount,
    stopAt: Amount | null,
  ): Dec | 'none' | 'entry' | null => {
    if (a === 'none') return 'none';
    const away = BigInt(what === 'stop' ? -dir : dir);
    if (a === 'entry' && what === 'target') {
      stop(what, 'Enter a target price.');
      return null;
    }
    if (a === 'entry') return p ? 'entry' : null; // where that is, fees and funding paid, the engine works out when it is reviewed
    if (a.unit === '%') {
      if (a.n >= 100n * ONE && away < 0n) {
        stop(what, 'That far the price can’t fall.');
        return null;
      }
      return text(toStep(m!, from + away * mul(from, a.n / 100n)));
    }
    if (a.unit === 'r') {
      if (stopAt === null) {
        stop('target', 'Set a stop before using R for the target.');
        return null;
      }
      return text(toStep(m!, from + away * mul(abs(from - stopAt), a.n)));
    }
    return text(a.n);
  };
  /** The same trade with its target in R where that much is really made, fees paid. */
  const paid = <D extends Draft, U>(draft: D, at: Dec | 'none' | 'keep', dir: Dir, aim: (target: Dec | U) => D, unknown: U): D => {
    if (typeof targetAim !== 'object' || targetAim?.unit !== 'r' || at === 'none' || at === 'keep') return draft;
    const found = targetOf(look, m!, at, dir === 1, targetAim.n, aim);
    // Twice the way to the stop is too near, so until the fees are read there is no target, and nothing that could be sent. A target that stands stays.
    if (found === null)
      problems.push({ field: 'target', words: 'Reading the market. Your target comes with it.', weight: 'stops', reading: true });
    return aim(found ?? unknown);
  };
  const nothing = (): Said =>
    no(
      'market',
      m!.kind === 'spot' && s.coinsUnread && !s.old
        ? `How much ${m!.base} you have in trading can’t be read right now. Try again in a moment.`
        : lacks(m!.kind === 'spot' ? `You have no ${m!.base} here.` : `You have no ${shortName(m!.id)} position.`),
    );
  if (verb === 'flip') {
    if (!p) return nothing();
    if (stopAim !== undefined || targetAim !== undefined || size || risk || share !== null || limit !== null || lev !== null || mode)
      return no('stop', 'A flip goes on its own. Type the flip first, then the stop for the new side.', `flip ${coin}`);
    return spare('market') ? done({ do: 'flip', market: m.id }) : done(null);
  }
  if (margin) {
    if (!p) return nothing();
    if (!spare('size')) return done(null);
    const like = (amount: string): string =>
      margin === 'add' ? `add ${amount} margin to ${coin}` : `take ${amount} margin out of ${coin}`;
    if (!size || size.unit === '%') return no('size', 'How much margin, in dollars?', like('100'));
    if (size.n === 0n) return no('size', 'Enter an amount above zero.');
    return done({ do: 'margin', market: m.id, change: margin, amount: text(size.n) });
  }
  if (aboutMargin) {
    if (!p) return nothing();
    return no('size', `Put margin into ${m.base}, or take some out?`, `add 100 margin to ${coin}`, `take 100 margin out of ${coin}`);
  }
  if (verb === 'open' && selling && (size?.unit === '%' || m.kind === 'spot') && (p?.dir === 1 || (!p && owned(m)))) verb = 'close';
  const said = verbs.find((v) => ['long', 'short'].includes(v.t.low))?.side;
  if (verb === 'close' && said) {
    // A coin that is owned is neither: "close hype short" never sells it.
    if (!p) return no('market', lacks(`You have no ${shortName(m.id)} ${said}.`));
    const held = p.dir === 1 ? 'long' : 'short';
    if (held !== said) return no('market', lacks(`You have no ${shortName(m.id)} ${said}. Your position is a ${held}.`), `close ${coin}`);
  }
  if (verb === 'close') {
    const have = p?.size ?? s.coins.find((c) => c.where === 'trading' && c.market === m!.id)?.amount;
    if (!have) return nothing();
    if (!spare('size share entry stop target market')) return done(null);
    if (size && share !== null) return no('size', 'A part and a size. Keep one.');
    if (smaller && share === null && !size) return no('size', 'By how much?', `close half ${coin}`, `close ${coin}`);
    let part = share ?? ONE;
    if (part > ONE || (size?.unit === '%' && size.n > 100n * ONE)) return no('size', 'Choose up to 100% to close.');
    if (size) {
      if (size.n === 0n) return no('size', 'Enter a price and size above zero.');
      const worth = mul(have, mark);
      if (size.unit === '$' ? size.n > worth : size.unit === '' && size.n > have) {
        return no(
          'size',
          size.unit === '$'
            ? `Your ${m.base} is worth ${usd(worth)}, not ${usd(size.n)}.`
            : `You hold ${num(have)} ${m.base}, not ${num(size.n)}.`,
          ...(size.unit === '' && !size.coins && size.n <= 100n * ONE ? [`close ${num(size.n)}% ${coin}`] : []),
          `close ${coin}`,
        );
      }
      // Rounded up in the last digit, so that the size that was said comes out and not one step less.
      part = size.unit === '%' ? size.n / 100n : size.unit === '$' ? div(size.n, worth) : min(ONE, div(size.n, have, 'ceil'));
    }
    if (stopAim === null) {
      on('entry');
      return no('stop', 'Enter a stop price.');
    }
    if (targetAim === null) return no('target', 'Enter a target price.');
    const moves = stopAim !== undefined || targetAim !== undefined;
    if (stopAim === 'none' || targetAim === 'none') {
      const what = stopAim === 'none' ? 'stop' : 'target';
      return no(what, `Take the ${what} away on its own: “${coin} no ${what}”.`, `${coin} no ${what}`);
    }
    if (moves && !p) return no('stop', 'Remove attached exits from this spot order.');
    if (moves && part === ONE) return no('stop', 'Nothing is left to protect when all of it closes.');
    if (moves && limit !== null)
      return no('stop', 'The stop can only move once that part has closed. Close at the market, or move the stop on its own.');
    const to = stopAim === undefined ? undefined : price(stopAim, 'stop', p!.dir, mark, null);
    const tg = targetAim === undefined ? undefined : price(targetAim, 'target', p!.dir, mark, p!.stop?.price ?? null);
    if (to === null || tg === null) return done(null);
    // Behind "half link" alone a stop would be one for that half.
    if (part < ONE && p && !stopAim) on(verbs.length || tk.some((t) => t.low === 'off') ? 'stop to entry' : 'off, stop to entry');
    if (part === ONE && !size && share === null && limit === null) next.push(`${base} half`);
    return done({
      do: 'close',
      market: m.id,
      share: text(part),
      kind: limit !== null ? 'limit' : 'market',
      ...(limit !== null ? { price: text(limit) } : {}),
      ...(to !== undefined ? { stopTo: to } : {}),
      ...(tg !== undefined ? { targetTo: tg } : {}),
    });
  }
  let side = sides[0] ?? null;
  if (verb === 'add') {
    if (!p && s.unread) return nothing();
    if (!p)
      return owned(m)
        ? no('account', `Say buy ${coin} to get more of it.`, line.replace(/add/i, 'buy'))
        : no(
            'market',
            lacks(`You have no ${m.base} position to add to. Long or short?`),
            ...['long', 'short'].map((w) => swap(verbs[0]!.t, w)),
          );
    side = p.dir === 1 ? 'long' : 'short';
    // "Add link stop 8.6" names no amount, so it isn't clear that there should be more of it.
    if (exits && !size && !risk)
      return no(exit, `More of your ${m.base} ${heldSide}, or its ${exit}? For more, say how much.`, whole(p.dir));
    verb = 'open';
  }
  const coinOnly = !p && m.kind === 'spot' && owned(m);
  const eitherOr = OR.includes(tk[tk.indexOf(has.target[0]?.uses.at(-1) as Token) + 1]?.low ?? ''),
    // "Stop 8.6 target 7 on 20 link" is about the 20 that are open, or about none.
    about = !risk && limit === null && !eitherOr && (!size || STOP.includes(first.low) || TARGET.includes(first.low) || !!p);
  // Two prices and how much: which one is the stop says which way it goes.
  if (
    verb === null &&
    !about &&
    !(coinOnly && !risk && !size && limit === null) &&
    has.stop[0]?.unit === '' &&
    has.target[0]?.unit === ''
  ) {
    if (has.stop[0].n === has.target[0].n) return no('target', 'Set different prices for the stop and target.');
    side = has.target[0].n > has.stop[0].n ? 'long' : 'short';
    verb = 'open';
  }
  if (verb === null && exits && (p || coinOnly)) {
    if (tk.some((t) => t.means === null)) return done(null);
    if (whose && p && dirOf(whose) !== p.dir)
      return no('market', `You have no ${shortName(m.id)} ${whose}. Your position is a ${heldSide}.`);
    // A stop and a target set from here are for all of the trade. Whoever names a part is told so, and nothing is closed instead.
    const all = p?.size ?? s.coins.find((c) => c.where === 'trading' && c.market === m!.id)?.amount;
    if ((share !== null && share !== ONE) || (size && !(size.unit === '%' ? size.n === 100n * ONE : size.unit === '' && size.n === all)))
      return no(exit, `A ${exit} here covers all of your ${m.base}${p ? ` ${heldSide}` : ''}, not a part of it.`, whole(p?.dir ?? 1));
  }
  if (verb === null) {
    // A coin of their own: a stop is watched for them, and a target is an order to sell that waits.
    if (coinOnly && (stopAim !== undefined || targetAim !== undefined)) {
      if (!spare('stop target size share all')) return done(null);
      if (stopAim !== undefined && targetAim !== undefined)
        return no(
          'target',
          'For a coin you own, set the two one after the other: first the stop, then the target.',
          `${coin} stop `,
          `${coin} target `,
        );
      if (stopAim === null) {
        next = [`${coin} stop ${suggest(m, 1, mark)}`];
        return no('stop', 'Enter a stop price.');
      }
      if (targetAim === null) return no('target', 'Enter a target price.');
      const at = stopAim === 'entry' ? 'entry' : price((stopAim ?? targetAim)!, stopAim === undefined ? 'target' : 'stop', 1, mark, null);
      if (!at) return done(null);
      if (stopAim !== undefined) return done({ do: 'protect', market: m.id, stop: at, target: 'keep' });
      if (at === 'none') return no('target', 'A target on a coin is an order to sell. Cancel that order.', `cancel ${m.id}`);
      return done({ do: 'close', market: m.id, share: '1', kind: 'limit', price: at });
    }
    if (stopAim !== undefined || targetAim !== undefined) {
      if (!p) return nothing();
      if (!spare('stop target size share all')) return done(null);
      if (stopAim === null) {
        on('entry', suggest(m, p.dir, mark));
        return no('stop', 'Enter a stop price.');
      }
      if (targetAim === null) {
        on('2r');
        return no('target', 'Enter a target price.');
      }
      const st = stopAim === undefined ? 'keep' : price(stopAim, 'stop', p.dir, mark, null);
      const at = st === 'entry' ? div(p.cost, p.size) : st !== 'keep' && st !== 'none' && st ? parse(st) : (p.stop?.price ?? null);
      const tg =
        targetAim === undefined
          ? 'keep'
          : price(targetAim, 'target', p.dir, typeof targetAim === 'object' && targetAim.unit === 'r' ? div(p.cost, p.size) : mark, at);
      if (!st || !tg) return done(null);
      const guard = (target: Dec | 'none' | 'keep') => ({ do: 'protect', market: m!.id, stop: st, target }) as const;
      return done(paid(guard(tg), tg, p.dir, guard, 'keep' as const));
    }
    if ((lev !== null || mode) && spare('lev mode')) {
      // Half of it was said. The other half is what stands there now, and while that isn't read nothing is made up.
      const set = p ? { lev: p.lev, mode: p.iso !== null ? ('isolated' as const) : ('cross' as const) } : s.setting(m.id);
      const x = lev ?? set?.lev,
        how = mode ?? set?.mode;
      if (x === undefined || !how) {
        problems.push({ field: 'leverage', words: `Your leverage in ${m.base} is still being read.`, weight: 'stops', reading: true });
        return done(null);
      }
      return done({ do: 'leverage', market: m.id, leverage: text(x), marginMode: how });
    }
    if (lev !== null || mode) return done(null);
    // Only a name so far.
    stop('account', `What about ${m.base}?`);
    next = p
      ? [`${base} half off, stop to entry`, `close ${coin}`, `flip ${coin}`, `${base} stop ${suggest(m, p.dir, mark)}`]
      : [`long ${coin} `, `short ${coin} `];
    return done(null);
  }

  // ---- a new trade
  if (mode) return no('leverage', `Isolated or cross is set on its own: “${coin} ${mode}”.`, `${coin} ${mode}`);
  if (!spare('size risk lev entry stop target market')) return done(null);
  if (risk && size)
    return no('size', `Two sizes: ${show(size)} and a risk of ${show(risk)}. Keep one.`, cut(new Set(risk.uses)), cut(new Set(size.uses)));
  const dir: Dir = side === 'long' ? 1 : -1,
    t0 = has.size[0]?.uses[0];
  const b = look.best(m.id),
    start = limit !== null ? toStep(m, limit) : ((dir === 1 ? b.ask : b.bid) ?? mark);
  const spot = m.kind === 'spot';
  const free = s.money;
  if ((risk ?? size)?.n === 0n) return no('size', 'Enter an amount above zero.');
  let how: Size | null = null;
  if (!free && (risk ?? size)?.unit === '%')
    return no('size', 'Your account can’t be read right now, so a part of it can’t be worked out.');
  const may = size?.unit === '%' && !risk ? (free?.free(m, lev, side === 'long' ? 'long' : 'short') ?? null) : null;
  if (size?.unit === '%' && !risk && may === null)
    return no('size', 'What you can use isn’t known right now, so a part of it can’t be worked out.');
  if (risk) how = { in: 'risk', amount: text(risk.unit === '%' ? round(mul(free!.equity, risk.n / 100n), 2) : risk.n) };
  else if (size && may !== null) how = { in: 'quote', amount: text(round(mul(may, size.n / 100n), 2)) };
  else if (size && size.unit === '$') how = { in: 'quote', amount: text(size.n) };
  // Nobody means cents.
  else if (size && (size.coins || size.n < ONE)) {
    // "buy 100 btc" is far more often $100 than $4.9M. Where all they have couldn't pay for that many coins it is asked, and never changed.
    const worth = mul(size.n, start),
      most = mostOf(m),
      all = free && s.coins.reduce((sum, one) => sum + mul(one.amount, look.mark(one.market) ?? 0n), free.equity + (s.beside ?? 0n));
    if (size.n >= ONE && !exactly && all && all > 0n && most !== null && worth > all * most)
      return no('size', dollarsOrCoins(size.n, m.base, worth), swap(t0!, `$${num(size.n)}`), swap(t0!, `exactly ${t0!.text}`));
    how = { in: 'base', amount: text(size.n) };
  } else if (size) {
    // "long btc 500" can't mean 500 bitcoin for somebody with 10,000 dollars. "long sol 20" can mean both, and so can "short doge 13":
    // that 13 of them are less than the smallest order doesn't say what somebody meant.
    const worth = mul(size.n, start);
    const most = mostOf(m);
    if (!free || most === null || worth <= free.equity * most) {
      const f = named[0]?.t,
        // "short btc with 100" goes on as "short 100 btc": the small word that led to the number goes with it.
        led = tk[tk.indexOf(t0!) - 1],
        gone = new Set(led && ['with', 'for', 'of', 'worth'].includes(led.text.toLowerCase()) ? [led, t0!] : [t0!]),
        ways = [
          swap(t0!, `$${num(size.n)}`),
          f ? cut(gone, { t: f, w: `${num(size.n)} ${f.text.toLowerCase()}` }) : swap(t0!, `${num(size.n)} ${coin}`),
        ];
      return no('size', dollarsOrCoins(size.n, m.base, worth), ...ways);
    }
    how = { in: 'quote', amount: text(size.n) };
    t0!.means = 'size in dollars';
  }
  if (!how && !riskSaid && !spot && stopAim && stopAim !== 'none' && s.lastRisk) {
    how = { in: 'risk', amount: text(s.lastRisk) };
    problems.push({ field: 'size', words: `You named no size, so this uses your last risk of $${num(s.lastRisk, 2)}.`, weight: 'warns' });
  }
  if (!how) {
    if (stopAim === undefined && !spot) stop('size', 'How much? For example “risk 100”.');
    else stop('size', 'How much?');
    const one =
      free &&
      usd(round(free.equity / 100n, 0))
        .split('.')[0]!
        .replace(/,/g, '');
    if (one && one !== '0') on(!spot && `risk ${one}`, `$${one}0`);
    return done(null);
  }
  if (spot) {
    if (lev !== null) return no('leverage', 'Spot coins don’t use leverage. Buy the coin without leverage, or use futures.');
    if (risk) return no('size', 'Spot coins don’t size by stop risk. Say how much in dollars or coins.');
    if ((stopAim !== undefined && stopAim !== 'none') || (targetAim !== undefined && targetAim !== 'none')) {
      const exit = (word: string, a: Aim | undefined): string =>
          !a || a === 'none' ? '' : ` ${word} ${typeof a === 'string' ? a : `${num(a.n).replace(/,/g, '')}${a.unit}`}`,
        amount =
          how.in === 'quote' ? `$${num(parse(how.amount)).replace(/,/g, '')}` : `exactly ${num(parse(how.amount)).replace(/,/g, '')}`,
        what = stopAim && stopAim !== 'none' ? (targetAim && targetAim !== 'none' ? 'stop or target' : 'stop') : 'target',
        future = all.find((x) => x.kind === 'perp' && x.base === m.base && !x.id.includes(':')),
        at = limit !== null ? ` at ${num(limit).replace(/,/g, '')}` : '';
      return no(
        'stop',
        side === 'long'
          ? `A coin gets its ${what} once it is yours. Buy it without${future ? ', or go long with it' : ''}?`
          : `A coin you sell takes no ${what} with it.`,
        ...(side === 'long'
          ? [`buy ${m.id} ${amount}${at}`, future && `long ${future.id} ${amount}${at}${exit('stop', stopAim)}${exit('target', targetAim)}`]
          : []
        ).filter((x): x is string => !!x),
      );
    }
    stopAim ??= 'none';
    targetAim ??= 'none';
  }
  if (stopAim === undefined || stopAim === null) {
    stop('stop', stopAim === null ? 'Enter a stop price.' : 'Where is the stop? Or say “no stop”.');
    const x = suggest(m, dir, start);
    if (stopAim === null) on(x);
    else on(`stop ${x}`, how.in !== 'risk' && 'no stop');
    return done(null);
  }
  if (targetAim === null) {
    on('2r', '3r');
    return no('target', 'Enter a target price.');
  }
  const st = price(stopAim, 'stop', dir, start, null);
  const tg = targetAim === undefined ? 'none' : price(targetAim, 'target', dir, start, st && st !== 'none' ? parse(st) : null);
  if (!st || !tg) {
    if (!st && !problems.some((x) => x.weight === 'stops')) stop('stop', 'There is no entry yet.');
    return done(null);
  }
  if (how.in === 'risk' && st === 'none') {
    return no('stop', 'Sizing by risk needs a stop. Set a stop, or size in dollars.', `${coin} stop ${suggest(m, dir, start)}`);
  }
  if (p && p.dir !== dir && st === 'entry')
    return no(
      'stop',
      `You hold a ${shortName(m.id)} ${p.dir === 1 ? 'long' : 'short'}. To close a part of it and move its stop, say close.`,
      `close half ${coin}, stop to entry`,
    );
  if (p && p.dir !== dir && (st !== 'none' || tg !== 'none')) {
    // Against what is held, a small order only closes a part. A stop of its own would have nothing to protect.
    const at = st === 'none' ? null : parse(st),
      right = at === null || (dir === 1 ? at < start : at > start);
    const asked = parse(how.amount),
      big =
        how.in === 'base' ? asked : how.in === 'quote' ? div(asked, start) : at === null || at === start ? 0n : div(asked, abs(start - at));
    if (right && big <= max(p.size, p.size + p.size / 50n))
      return no(
        'market',
        `You hold ${/^[AEFHILMNORSX]/.test(m.base) ? 'an' : 'a'} ${m.base} ${p.dir === 1 ? 'long' : 'short'}. This would only make it smaller, so it takes no stop and no target.`,
        ...(how.in === 'base' && big < p.size ? [`close ${num(big)} ${coin}`] : []),
        `flip ${coin}`,
        `close ${coin}`,
      );
  }
  if (limit !== null) {
    const passed = passedWords(side!, text(start), text((dir === 1 ? b.ask : b.bid) ?? mark));
    if (passed) problems.push({ field: 'price', words: passed, weight: 'warns' });
  }
  if (targetAim === undefined && st !== 'none') on('target 2r');
  if (limit === null && !atMarket) on(`at ${num(toStep(m, dir === 1 ? start - start / 200n : start + start / 200n)).replace(/,/g, '')}`);
  const trade = (target: Dec | 'none') =>
    ({
      do: 'open',
      market: m.id,
      side: side!,
      size: how,
      kind: limit !== null ? 'limit' : 'market',
      ...(limit !== null ? { price: text(limit) } : {}),
      ...(lev !== null ? { leverage: text(lev) } : {}),
      stop: st,
      target,
    }) as const;
  return done(paid(trade(tg), tg, dir, trade, 'none' as const));
}

/** Two percent away, on the market's step, written as it is typed. */
function suggest(m: Market, dir: Dir, from: Amount): string {
  return num(toStep(m, dir === 1 ? from - from / 50n : from + from / 50n)).replace(/,/g, '');
}

/** One wrong letter in a longer name: "bitcon", "solona". Only when no other market is as near. */
function close(w: string, book: Names): readonly Market[] | null {
  if (w.length < 5) return null;
  const hits = [...book.exact].filter(([k]) => k.length >= 5 && Math.abs(k.length - w.length) <= 1 && one(k, w)).map(([, ms]) => ms);
  return new Set(hits.map((x) => x[0]!.base)).size === 1 ? hits[0]! : null;
}
function one(a: string, b: string): boolean {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return (
    a.slice(i + 1) === b.slice(i) ||
    a.slice(i) === b.slice(i + 1) ||
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}
