/**
 * "eth rsi goes below 30 on 1h", "btc crosses the 200 ema on 4h", "funding above 0.02%": a condition as somebody types it, and the one reader of it,
 * for an order that waits and for an alert. What it can't read it says, and it never guesses a number.
 */
import {
  comesTrue,
  conditionWords,
  frameWords,
  levelWords,
  ownFormula,
  sideName,
  STUDIES,
  studyOf,
  wrongWith,
  wrongWithWatch,
} from '@intafaced/conditions';
import { watchSchema, type MarketFact, type Watch, type WatchFrame, type WatchSide } from '@intafaced/contracts/alert-watch';
import { div, isDec, mul, plain, round, toPixel } from './dec.ts';

const shares = (what: WatchSide): boolean => what.is === 'fact' && what.fact !== 'interest';
/** What stands behind the number where it is typed. */
export const unitOf = (what: WatchSide): string => (shares(what) ? '%' : what.is === 'fact' ? '$' : '');
const TIMES: Readonly<Record<string, string>> = { k: '1000', t: '1000', m: '1000000', b: '1000000000' };
/** The number as our service keeps it: "0.01" % is 0.0001, "$250m" is 250000000. Null: it isn't one. */
export function levelOf(what: WatchSide, typed: string): string | null {
  const at = /^([-−]?[\d.,]+)\s*(k|m|b|bn|mn|mln|thousand|million|billion)?$/i.exec(typed.trim().replace(/[$%\s]/g, ''));
  const text =
    at?.[1]
      ?.replace('−', '-')
      // "0,005" is a share written with a comma, "2,900" a price in thousands.
      .replace(/^(-?0),/, '$1.')
      .replace(/,(?=\d{3}(\D|$))/g, '')
      .replace(',', '.') ?? '';
  if (!at || !isDec(text)) return null;
  const whole = at[2] ? mul(text, TIMES[at[2][0]!.toLowerCase()] ?? '1', 'half-up') : plain(text);
  return shares(what) ? mul(whole, '0.01', 'half-up') : whole;
}
export const shownLevel = (what: WatchSide, value: string): string => (shares(what) ? mul(value, '100', 'half-up') : value);

/** On the chart it lies over the price, so it can be held against one. */
export function onPrice(side: WatchSide): boolean {
  if (side.is === 'own') {
    const one = ownFormula(side.text);
    return 'on' in one && one.on === 'price';
  }
  return side.is === 'price' || side.is === 'line' || (side.is === 'study' && studyOf(side.id)?.on === 'price');
}

/** What happens, as one says it: "RSI 14 goes below 30", "price crosses EMA 200". */
export function goesWords(watch: Watch, past = false): string {
  const { what, way, than } = watch;
  if (comesTrue(watch)) return `${sideName(what)} ${past ? 'came true' : 'comes true'}`;
  const level = than.is === 'level' ? levelWords(what, than.value) : sideName(than),
    verb = past ? (way === 'through' ? 'crossed' : `went ${way}`) : way === 'through' ? 'crosses' : `goes ${way}`;
  return `${sideName(what)} ${verb} ${level}${what.is === 'fact' && what.fact === 'funding' ? ' an hour' : ''}`;
}
/** What an order waits for when that isn't one price, with its words: "RSI 14 goes below 30 on the 1h close", "RSI 14 went below 30". */
export const whenOfWatch = (watch: Watch): { is: 'watch'; watch: Watch; says: string; past: string; name: string } => ({
  is: 'watch',
  watch,
  says: [goesWords(watch), frameWords(watch)].filter(Boolean).join(' '),
  past: goesWords(watch, true),
  name: conditionWords(watch),
});

export interface Found<M> {
  readonly market: M | null;
  /** Null while something is missing or wrong: `problem` says what. */
  readonly watch: Watch | null;
  readonly problem: string | null;
  /** What may stand behind it to make it whole: " below 30". */
  readonly next: readonly string[];
  /** Words that mean nothing here. */
  readonly strange: readonly string[];
  /** Where the condition ends and something else begins. */
  readonly end: number;
}

/** How each one is called. The longer name stands first, so that "stoch rsi" is no RSI. */
const CALLED: readonly (readonly [string, string])[] = [
  ['srsi', 'stoch(?:astic)?\\s?rsi|srsi'],
  ['rsi', 'rsi|relative strength(?: index)?'],
  ['stoch', 'stochastics?|stoch'],
  ['macd', 'macd'],
  ['ema', 'ema|exponential(?: moving)? average'],
  ['wma', 'wma|weighted(?: moving)? average'],
  ['hma', 'hma|hull(?: moving)?(?: average)?'],
  ['sma', 'sma|ma|(?:simple )?moving average'],
  ['vwap', 'vwap'],
  ['bb', 'bollinger(?: bands?)?|bbands?|bb'],
  ['kc', 'keltner(?: channels?| bands?)?|kc'],
  ['dc', 'donchian(?: channels?| bands?)?|dc'],
  ['st', 'super\\s?trend'],
  ['sar', 'parabolic sar|psar|sar'],
  ['atr', 'atr|average true range'],
  ['adx', 'adx|trend strength'],
  ['cci', 'cci'],
  ['mfi', 'mfi|money flow(?: index)?'],
  ['wr', 'williams(?:\\s?%?r)?|%r'],
  ['roc', 'roc|rate of change'],
  ['obv', 'obv|on.balance volume'],
];
const NAMES = CALLED.map(([id, words]) => [id, new RegExp(`^(?:${words})(?![\\w%])`, 'i')] as const);
/** "200 ema", "50-day ma": the length stands before the name. */
const BEFORE = new RegExp(
  `^(\\d{1,3})(?:[\\s-]?(period|bar|candle|days?|d|hours?|h|weeks?|w))?[\\s-]*(?=(?:${CALLED.map(([, words]) => words).join('|')})(?![\\w%]))`,
  'i',
);
const PART = /^(upper|top|lower|bottom|middle|mid)(?:\s+(?:band|line|channel|bollinger\s+band))?(?![\w])/i;
const PARTS: Readonly<Record<string, number>> = { upper: 0, top: 0, middle: 1, mid: 1, lower: 2, bottom: 2 };
const BANDS = new Set(['bb', 'kc', 'dc']);
/** What people call too high and too low. */
const EXTREMES: Readonly<Record<string, readonly [string, string]>> = {
  rsi: ['30', '70'],
  stoch: ['20', '80'],
  srsi: ['20', '80'],
  mfi: ['20', '80'],
  wr: ['-80', '-20'],
  cci: ['-100', '100'],
};
const FUNDING = /^(?:(8\s?-?\s?h(?:ours?)?|1\s?h|hourly|daily|yearly|annual(?:i[sz]ed)?)\s+)?funding(?:\s+rate)?(?!\w)/i;
const FACTS: readonly (readonly [MarketFact, RegExp])[] = [['interest', /^(?:open interest|oi)(?!\w)/i]];
/** "moves 10% in a day", "is up 5% in 24 hours". */
const MOVE =
  /^(moves?|moved|changes?|swings?|up|rises?|rose|gains?|gained|jumps?|climbs?|pumps?|down|falls?|fell|drops?|dropped|dumps?|loses|lost|sinks?)\s+(?:by\s+|(?:more|less) than\s+|over\s+)?[-−+]?([\d.,]+)\s?(?:%|percent)\s+(?:in|within|over|during)\s+(?:(?:a|one|1|the)\s+)?(?:(?:last|past)\s+)?(?:day|24\s?-?\s?(?:hours?|hrs?|h))(?!\w)/i;
const FRAMES: Readonly<Record<number, WatchFrame>> = { 1: '1m', 5: '5m', 15: '15m', 60: '1h', 240: '4h', 1440: '1d' };
const UNITS: Readonly<Record<string, number>> = { m: 1, h: 60, d: 1440, w: 10_080 };
const COUNTED: Readonly<Record<string, number>> = { one: 1, four: 4, five: 5, fifteen: 15 };
const LENGTH =
  /^(?:(hourly|daily|weekly|hour|day|week|minute|[mhdw]\d{1,3})|(\d{1,4}|one|four|five|fifteen)\s?-?\s?(minutes?|mins?|m|hours?|hourly|hrs?|h|days?|daily|d|weeks?|w))(?!\w)/i;
/** Null: no length of a candle stands here. `frame` null: one that nobody follows. */
function frameAt(text: string): { frame: WatchFrame | null; said: string; long: number } | null {
  const x = LENGTH.exec(text);
  if (!x) return null;
  const word = x[1]?.toLowerCase(),
    letter = word ? (/^[mhdw]\d/.test(word) || !word.startsWith('d') ? word[0]! : 'd') : x[3]!.toLowerCase()[0]!,
    count = word ? Number(/\d+$/.exec(word)?.[0] ?? 1) : (COUNTED[x[2]!.toLowerCase()] ?? Number(x[2]));
  return { frame: FRAMES[count * (UNITS[letter] ?? 1)] ?? null, said: x[0], long: x[0].length };
}
const NUMBER = /^[-−]?\$?(?:\d[\d.,]*\d|\d|\.\d+)(?:\s?(?:bn|mn|mln|thousand|million|billion|[kmb]))?\s?(?:%|percent)?(?![\w.])/i;
const BELOW = /^(?:below|under|beneath|(?:less|lower|smaller) than|<=?)/i,
  ABOVE = /^(?:above|over|(?:more|greater|higher|bigger) than|>=?)/i;
/** Which way a verb points, while no "above" or "below" says it. */
const FALLS = /^(?:falls?|falling|drops?|dropping|dips?|sinks?|loses?|down|lower)$/,
  RISES = /^(?:rises?|rising|climbs?|jumps?|gains?|reclaims?|up|higher|exceeds?|passes|tops)$/,
  MEETS = /^(?:cross|crosses|crossing|crossed|through|flips?)$/,
  TOUCHES = /^(?:hits?|touch|touches|reach|reaches|tags?|taps?)$/,
  CLOSES = /^(?:close|closes|closed|closing|ends|finishes|settles)$/;
const SMALL =
  /^(?:the|a|an|its|it|’s|'s|s|is|are|was|be|at|to|on|in|for|by|of|with|from|goes|go|gets?|moves?|trades?|breaks?|breaking|turns?|back|and|line|band|value|level|rate|candle|bar|chart|timeframe|tf|again|ever|than|=|@|price|mark|cross|as|soon)$/;
/** An hour is what the exchange charges. */
const PER: readonly (readonly [RegExp, string])[] = [
  [/^\s*(?:(?:a|an|per|\/|every)\s*)?8\s?-?\s?h(?:ours?|rs?)?(?!\w)/i, '8'],
  [/^\s*(?:(?:a|an|per|\/|every)\s*)(?:hour|hr|h)(?!\w)/i, '1'],
  [/^\s*(?:(?:a|an|per|\/|every)\s*)(?:day|d)(?!\w)/i, '24'],
  [/^\s*(?:(?:(?:a|an|per|\/|every)\s*)(?:year|yr|annum)|annual(?:i[sz]ed|ly)?|apr|apy)(?!\w)/i, '8760'],
];
const perOf = (said: string | undefined): string =>
  !said ? '1' : said.startsWith('8') ? '8' : /^d/i.test(said) ? '24' : /^[ya]/i.test(said) ? '8760' : '1';

interface Side {
  side: WatchSide;
  /** Which of its lines was named. Null: none was. */
  part: number | null;
}
/** Reads a condition from `from` on, and stops where it is whole. Null: nothing in it is an indicator or what the market says, so it is about a price. */
export function readCondition<M>(line: string, from: number, marketOf: (word: string) => M | null): Found<M> | null {
  let i = from,
    market: M | null = null,
    what: Side | null = null,
    than: Side | null = null,
    frame: WatchFrame | null = null,
    other: string | null = null,
    way: Watch['way'] | null = null,
    firm = 0,
    touches = false,
    closes = false,
    not = false,
    per = '1',
    level: string | null = null,
    said: string | null = null;
  const strange: string[] = [];
  const rest = (): string => line.slice(i);
  const points = (to: Watch['way'], how: number): void => {
    if (how >= firm) [way, firm] = [to, how];
  };
  const put = (side: Side): void => {
    if (!what && !(way && side.side.is === 'study' && onPrice(side.side))) what = side;
    else {
      what ??= { side: { is: 'price' }, part: 0 };
      than = side;
    }
  };
  const whole = (): boolean => way !== null && (than !== null || level !== null);

  /** Its numbers: in brackets always, and bare where something still follows that has to be the level. */
  function numbers(id: string, first: readonly number[]): number[] {
    const most = studyOf(id)?.inputs.length ?? 0,
      set = [...(studyOf(id)?.inputs.map((x) => x.first) ?? [])];
    first.forEach((x, k) => (set[k] = x));
    if (first.length) return set;
    const open = /^\s*\(\s*([\d.\s,/]+)\)/.exec(rest()),
      bare = new RegExp(`^\\s+(\\d+(?:\\.\\d+)?(?:[\\s,/]+\\d+(?:\\.\\d+)?){0,${Math.max(0, most - 1)}})(?![\\w%.])`).exec(rest());
    const held = !!what || (way !== null && !!studyOf(id) && studyOf(id)!.on === 'price'),
      goes = bare && !/^\s*(?:$|[,;]|then\b)/i.test(rest().slice(bare[0].length));
    const taken = open ?? (bare && most > 0 && id !== 'vwap' && (held || (way === null && goes)) ? bare : null);
    if (!taken) return set;
    i += taken[0].length;
    taken[1]!
      .split(/[\s,/]+/)
      .filter(Boolean)
      .forEach((x, k) => (set[k] = Number(x)));
    return set;
  }
  function study(): boolean {
    let at = i,
      part: number | null = null,
      days = false;
    const first: number[] = [],
      before = PART.exec(rest());
    if (before) {
      const next = line.slice(i + before[0].length).trimStart();
      const named = NAMES.find(([id, name]) => BANDS.has(id) && name.test(next));
      // "the lower band" of nothing else is Bollinger's.
      if (!named && !/band/i.test(before[0])) return false;
      part = PARTS[before[1]!.toLowerCase()]!;
      at = line.length - next.length;
      if (!named) {
        i += before[0].length;
        put({ side: { is: 'study', id: 'bb', set: [20, 2], line: part }, part });
        return true;
      }
    }
    const count = BEFORE.exec(line.slice(at));
    if (count) {
      const unit = count[2]?.toLowerCase()[0];
      if (unit === 'w' || unit === 'h') return false;
      days = unit === 'd';
      first.push(Number(count[1]));
      at += count[0].length;
    }
    const hit = NAMES.map(([id, name]) => [id, name.exec(line.slice(at))?.[0]] as const).find(([, word]) => word !== undefined);
    if (!hit) return false;
    const [id, word] = hit;
    // "MA" alone may be a company, so it is one only with its length.
    if (/^ma$/i.test(word!) && !count && !/^\s*\(?\s*\d/.test(line.slice(at + word!.length))) return false;
    if (/^(?:bb|kc|dc)$/i.test(word!) && part === null && !/^\s*(?:\(?\d|upper|lower|top|bottom|middle|mid)/i.test(line.slice(at + 2)))
      return false;
    i = at + word!.length;
    if (days) frame = '1d';
    const set = numbers(id, first);
    if (id === 'macd') {
      const which = /^\s+(line|signal(?: line)?|histogram|hist|gap)(?!\w)/i.exec(rest());
      if (which) {
        i += which[0].length;
        part = /^s/i.test(which[1]!) ? 2 : /^l/i.test(which[1]!) ? 1 : 0;
      }
    } else if (part === null && BANDS.has(id)) {
      const which = /^\s+/.exec(rest()),
        after = which && PART.exec(rest().slice(which[0].length));
      if (which && after) {
        i += which[0].length + after[0].length;
        part = PARTS[after[1]!.toLowerCase()]!;
      }
    }
    put({ side: { is: 'study', id, set, line: part ?? (id === 'macd' ? 1 : 0) }, part });
    return true;
  }
  /** "crosses its signal": the other line of what stands there. */
  function signal(): boolean {
    const x = /^(?:its\s+|the\s+)?signal(?:\s+line)?(?!\w)/i.exec(rest()),
      own = what?.side;
    if (!x || own?.is !== 'study' || !['macd', 'stoch', 'srsi'].includes(own.id)) return false;
    than = { side: { ...own, line: own.id === 'macd' ? 2 : 1 }, part: 0 };
    i += x[0].length;
    return true;
  }
  function crossing(): boolean {
    const x = /^(golden|death)\s+cross(?:es)?(?!\w)/i.exec(rest());
    if (!x) return false;
    i += x[0].length;
    const of = (n: number): Side => ({ side: { is: 'study', id: 'sma', set: [n], line: 0 }, part: 0 });
    [what, than, frame] = [of(50), of(200), frame ?? '1d'];
    points(/^g/i.test(x[1]!) ? 'above' : 'below', 3);
    return true;
  }
  function fact(): boolean {
    const f = FUNDING.exec(rest());
    if (f) {
      per = perOf(f[1]);
      i += f[0].length;
      put({ side: { is: 'fact', fact: 'funding' }, part: 0 });
      return true;
    }
    for (const [one, name] of FACTS) {
      const x = name.exec(rest());
      if (!x) continue;
      i += x[0].length;
      put({ side: { is: 'fact', fact: one }, part: 0 });
      return true;
    }
    const m = what ? null : MOVE.exec(rest());
    if (!m) return false;
    i += m[0].length;
    what = { side: { is: 'fact', fact: 'move' }, part: 0 };
    const verb = m[1]!.toLowerCase(),
      falls = /^(?:down|f|dr|du|l|si)/.test(verb);
    said = `${m[2]}%`;
    level = levelOf(what.side, `${falls ? '-' : ''}${m[2]}`);
    if (/^(?:m|c(?!l)|sw)/.test(verb)) other = 'which way';
    else points(falls ? 'below' : 'above', 3);
    return true;
  }
  /** What may stand behind a condition that is whole: "on the 4h close", "a year", "on the hour". */
  function tail(): boolean {
    const own = what?.side;
    if (own?.is === 'fact' && own.fact === 'funding' && level !== null) {
      const x = PER.map(([re, by]) => [re.exec(rest()), by] as const).find(([hit]) => hit);
      if (x) {
        i += x[0]![0].length;
        per = x[1];
        return true;
      }
    }
    const lead = /^\s*(?:(?:on|at|in|using)\s+)?(?:(?:the|a|an|its)\s+)?/i.exec(rest())![0],
      f = frameAt(rest().slice(lead.length));
    const close = (text: string, sure: boolean): number => {
      const x = /^\s*(?:(?:charts?|candles?|bars?|timeframe|tf)\s*)?(close[sd]?)?(?!\w)/i.exec(text);
      if (!x) return 0;
      // "on 1h close half" goes on with an order.
      const order = /^\s*(?:half|all|every|everything|it|my|the|\d|\$|at market|now|third|quarter)/i.test(text.slice(x[0].length));
      if (x[1] && (!order || sure)) {
        closes = true;
        return x[0].length;
      }
      return x[0].length - (x[1]?.length ?? 0);
    };
    if (f && lead.trim() !== '' && (!frame || f.frame === frame || own?.is === 'fact')) {
      if (own?.is !== 'fact') {
        if (f.frame) frame = f.frame;
        else other = f.said;
      }
      i += lead.length + f.long;
      i += close(rest(), false);
      return true;
    }
    // "rsi below 30 4h": bare, but nothing an order could begin with.
    if (f && !lead.trim() && !frame && /^\s*(?:$|[,;]|then\b|close\b|chart\b|candle\b)/i.test(rest().slice(lead.length + f.long))) {
      if (f.frame) frame = f.frame;
      else other = f.said;
      i += lead.length + f.long;
      i += close(rest(), false);
      return true;
    }
    if (/^(?:on|at)\s/i.test(lead.trimStart()) && /^(?:close|candle close)(?!\w)/i.test(rest().slice(lead.length))) {
      closes = true;
      i += lead.length + /^(?:candle )?close/i.exec(rest().slice(lead.length))![0].length;
      return true;
    }
    return false;
  }

  while (i < line.length) {
    if (whole()) {
      if (tail()) continue;
      break;
    }
    const c = line[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[,;:]/.test(c)) {
      if (what || than || market) break;
      i++;
      continue;
    }
    if (crossing() || fact() || study() || signal()) continue;
    const own = (what as Side | null)?.side;
    const f = frameAt(rest());
    if (f && !(level === null && own?.is === 'fact')) {
      if (f.frame) frame = f.frame;
      else other = f.said;
      i += f.long;
      continue;
    }
    const n = NUMBER.exec(rest());
    if (n) {
      if (!own && !than) return null;
      said = n[0].trim();
      if (level !== null) strange.push(said);
      else level = levelOf(own ?? { is: 'price' }, said);
      if (level === null) strange.push(said);
      i += n[0].length;
      continue;
    }
    const sign = BELOW.exec(rest()) ?? ABOVE.exec(rest());
    if (sign && !/^[a-z]/i.test(line[i + sign[0].length] ?? '')) {
      points(BELOW.test(sign[0]) ? 'below' : 'above', 3);
      i += sign[0].length;
      continue;
    }
    const w = /^[^\s,;]+/.exec(rest())![0],
      low = w.toLowerCase().replace(/[.:!]+$/, '');
    if (low === 'then') break;
    i += w.length;
    if (/^(?:not|never|don.?t|doesn.?t|isn.?t|won.?t|no|or|unless)$/.test(low)) not = true;
    else if (own?.is === 'study' && EXTREMES[own.id] && /^over(?:bought|sold)$/.test(low)) {
      const [cheap, dear] = EXTREMES[own.id]!;
      points(low === 'oversold' ? 'below' : 'above', 3);
      level = low === 'oversold' ? cheap : dear;
    } else if (/^(?:negative|positive)$/.test(low) && own) {
      points(low === 'negative' ? 'below' : 'above', 3);
      level = '0';
    } else if (/^zero$/.test(low) && own) level = '0';
    else if (CLOSES.test(low)) closes = true;
    else if (FALLS.test(low)) points('below', 2);
    else if (RISES.test(low)) points('above', 2);
    else if (MEETS.test(low)) points('through', 1);
    else if (TOUCHES.test(low)) {
      points('through', 1);
      touches = true;
    } else {
      const word = low.replace(/^[$#]/, '').replace(/['’]s$/, ''),
        m: M | null = SMALL.test(low) || market ? null : marketOf(word);
      if (m) market = m;
      else if (!SMALL.test(low)) strange.push(w);
    }
  }

  const w0 = what as Side | null,
    t0 = than as Side | null;
  // A price and a number are what every other line is about.
  if (!w0 && !t0) return null;
  const end = i,
    own: WatchSide = w0?.side ?? { is: 'price' },
    towards = way as Watch['way'] | null;
  const stop = (problem: string, ...next: string[]): Found<M> => ({ market, watch: null, problem, next, strange, end });
  if (not) return stop('Only one plain condition. Leave out “not” and “or”.');
  if (strange.length) return stop(`I don’t know “${strange.join(' ')}”.`);
  if (other === 'which way') return stop('Up or down?');
  if (other !== null) return stop(`It can follow candles of 1m, 5m, 15m, 1h, 4h or 1d, and not of ${other}.`);
  const wrong = wrongWith(own) ?? (t0 && wrongWith(t0.side));
  if (wrong !== null) {
    const name = STUDIES.find((s) => s.id === (own.is === 'study' ? own.id : ''))?.short ?? 'It';
    return stop(`${name} can’t be followed: ${wrong}.`);
  }
  if (t0 === null && level === null) {
    const [low, high] = (own.is === 'study' && EXTREMES[own.id]) || [];
    const ask =
      own.is === 'fact'
        ? own.fact === 'funding'
          ? [' above 0.01%', ' goes negative']
          : own.fact === 'interest'
            ? [' above $1b']
            : []
        : own.is === 'study' && own.id === 'macd'
          ? [' crosses its signal', ' goes above 0']
          : low
            ? [` goes below ${low}`, ` goes above ${high}`]
            : own.is === 'study' && onPrice(own)
              ? [' crosses the 200 ema']
              : [];
    return stop(towards ? `${capital(sideName(own))} ${towards === 'through' ? 'at' : towards} what?` : 'When it does what?', ...ask);
  }
  if (towards === null) return stop(`Above or below ${said ?? (t0 ? sideName(t0.side) : 'it')}?`);
  /** Of a band without a name the one is meant that the price leaves it by. */
  const named = ({ side, part }: Side): WatchSide =>
    side.is === 'study' && part === null && BANDS.has(side.id)
      ? { ...side, line: towards === 'above' ? 0 : towards === 'below' ? 2 : 1 }
      : side;
  const left = named({ side: own, part: w0?.part ?? 0 }),
    // A year's funding is no round number an hour. It ends where it can still be read, so that the words, the kept level and what is judged are one number.
    value =
      level !== null && left.is === 'fact' && left.fact === 'funding' && per !== '1'
        ? round(div(level, per, 'half-up'), 12, 'half-up')
        : level,
    right: WatchSide = t0 ? named(t0) : { is: 'level', value: value! };
  if (right.is === 'study' && !(onPrice(left) && onPrice(right)) && !(left.is === 'study' && left.id === right.id))
    return stop(`${capital(sideName(left))} and ${sideName(right)} aren’t on one scale. Hold it against a number.`);
  if (right.is === 'level' && onPrice(left) && toPixel(right.value) <= 0) return stop('Zero is no price.');
  const ofMarket = left.is === 'fact',
    found: Watch = {
      what: left,
      way: towards,
      than: right,
      frame: ofMarket ? null : (frame ?? '1h'),
      on: ofMarket || (touches && !closes) ? 'touch' : 'close',
    };
  const seen = watchSchema.safeParse(found),
    no = seen.success ? wrongWithWatch(seen.data) : 'it isn’t one condition';
  return seen.success && no === null
    ? { market, watch: seen.data, problem: null, next: [], strange, end }
    : stop(`That can’t be followed: ${no}.`);
}
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
