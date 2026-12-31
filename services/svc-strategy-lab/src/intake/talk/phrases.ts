import { ZONES, ZONE_NAMES, localTime, timeInWords, utcOf, type ZoneName } from '../../format/local-time.js';
import { MARKETS, bellHours, bellRings, bellTimes } from '../../format/market-hours.js';
import { INTERVAL_MS, MAX_LENGTH, type Expr, type Interval } from '@intafaced/strategy-lab-contract';
import * as line from '../../format/indicators.js';
import { need } from '../../fx.js';
import { asWritten } from './plain-text.js';

/** What stops the reading. The words are the person's, as the reader sees them. */
export class Unclear extends Error {
  /** The words are all that follows, and not only what is meant. */
  readonly goesOn: boolean;
  /** What a reading that goes on all the same makes of it, said to the person. Without one, no such reading may be offered. */
  readonly guess: string | null;
  constructor(
    readonly words: string,
    why: string,
    { goesOn = false, guess = null }: { readonly goesOn?: boolean; readonly guess?: string | null } = {},
  ) {
    super(why);
    this.goesOn = goesOn;
    this.guess = guess;
  }
}

/** The words are known, and what they say cannot be meant so. Then nobody else's reading of them counts either. */
export class Doubt extends Unclear {}
/** A doubt that the words alone show, wherever the reading stops. It says best what is missing, so a person sees this reason. */
export class Asked extends Doubt {}
/** The words are known, and only candles of one day can show what they say. */
export class NeedsDays extends Unclear {}

/** For whom a condition is worked out: "crosses the 50 EMA" is upwards for whoever buys, and downwards for whoever then sells. */
export interface Asking {
  readonly enter: boolean;
  readonly long: boolean;
}
type Measure = 'price' | 'volume' | 'percent' | 'number' | 'other';
export interface Value {
  readonly e: Expr;
  readonly is: Measure;
  /** From where a price comes to it, where the level itself says so: a high from below, a low from above. */
  readonly side?: boolean;
  /** The other edge of an area with two, such as the cloud. */
  readonly other?: Expr;
}
export interface Compared {
  readonly left: Value;
  readonly right: Value;
  /** null: the words do not say it, and who asks decides. */
  readonly up: boolean | null;
  readonly crosses: boolean;
  readonly orEqual?: boolean;
  /** Held against a line some way from the named one: "5% below the average". */
  readonly away?: boolean;
  /** "Falls back below": the line of the entry once more. */
  readonly again?: boolean;
}
export type Cond =
  | { readonly is: 'all' | 'any'; readonly of: readonly Cond[] }
  | { readonly is: 'compared'; readonly c: Compared }
  | {
      readonly is: 'so';
      readonly e: Expr;
      readonly mirror?: Expr;
      /** So many closes in a row on one side of a line. */
      readonly row?: { readonly a: Expr; readonly b: Expr; readonly up: boolean; readonly many: number };
    }
  /** Up or down by so many percent, without a word on since when. */
  | { readonly is: 'move'; readonly up: boolean; readonly n: string }
  /** So many percent under the top, or above the bottom, of an unnamed time. */
  | { readonly is: 'fromTop'; readonly n: string; readonly up: boolean }
  /** At a line, coming from the side the trade needs. */
  | { readonly is: 'touch'; readonly at: Value; /** "From above" was said. */ readonly sided?: boolean; readonly bounces: boolean }
  /** At a price that was named. `soft`: "at", and not "hits". */
  | { readonly is: 'at'; readonly level: string; readonly up: boolean | null; readonly soft: boolean }
  /** Of the position, in its favour or against it: "when I win 5%", "profit 10% or loss 5%". */
  | { readonly is: 'gain'; readonly n: string; readonly wins: boolean }
  | { readonly is: 'not'; readonly of: Cond }
  /** The first of them held one candle before the second. */
  | { readonly is: 'inTurn'; readonly first: Cond; readonly second: Cond }
  | { readonly is: 'back'; readonly up: boolean | null }
  | { readonly is: 'held'; readonly candles: number };

const N = '(\\d+(?:\\.\\d+)?)';
const UNIT = '(candle|minute|hour|day|week|month)';
const MACROS: readonly (readonly [RegExp, string])[] = [
  [/<n>/g, N],
  [/<u>/g, UNIT],
  [/<a>/g, '(?:(?:a|an|the|its|his|my|any|every|each|that|this|some|your|our|one) )*'],
  [
    /<x>/g,
    '(?:(?:about|around|roughly|approximately|approx|circa|like|at least|at most|more than|over|by|another|a further|further|some|only|just|exactly|nearly|almost|maybe|say|uh|um|another|at|of|to|is|a|an|the|as much as|up to|greater than|less than|or so|>|>=|<|<=|=) )*',
  ],
  [/<coin>/g, '(?:coin_[A-Za-z0-9]+)'],
  [
    /<it>/g,
    '(?:(?:(?:the|its|this|that|a|an|any|current|spot|daily|live|market|actual|whole|big) )*(?:price of (?:the )?coin_[A-Za-z0-9]+|coin_[A-Za-z0-9]+(?: price| itself)?|price action|price|coin|token|market|it|they|chart)(?: itself)?)',
  ],
  [
    /<be>/g,
    '(?:(?:is|are|be|been|was|were|has|have|had|gets?|got|stays?|still|remains?|currently|trades?|trading|sits?|sitting|holds?|holding|stands?|already|now|all|both|also|clearly|well|there|being|keeps?|just|actually) )*',
  ],
  [
    /<up>/g,
    '(?:rises?|rising|rose|risen|climbs?|climbing|climbed|jumps?|jumping|jumped|pumps?|pumping|pumped|rall(?:y|ies|ied)|gains?|gained|gaining|goes up|go up|going up|gone up|went up|moves? up|moved up|moving up|spikes?(?: up)?|spiked|shoots? up|surges?|surged|rips?|ripped|increases?|increased|grows?|grew|grow|up|advances?|bounces?|bounced|rebounds?|recovers?|recovered|gets? up|comes? up|runs? up|higher|green)',
  ],
  [
    /<down>/g,
    '(?:falls?|falling|fell|fallen|drops?|dropped|dropping|dips?|dipped|dipping|dumps?|dumped|dumping|loses?|losing|lost|goes down|go down|going down|gone down|went down|moves? down|moved down|moving down|sinks?|slides?|slid|crash(?:es|ed)?|tanks?|tanked|decreases?|decreased|declines?|declined|plunges?|plunged|pulls? back|pulled back|sells? off|sold off|down|corrects?|gets? down|comes? down|red|lower|bleeds?|nukes?|nuked|slips?|retraces?)',
  ],
  [
    /<rise>/g,
    '(?:rise|jump|pump|rally|gain|climb|bounce|spike|surge|move up|rip|increase|rebound|recovery|up move|upmove|run up|green candle|spike up|push up)',
  ],
  [
    /<fall>/g,
    '(?:drop|fall|dip|dump|decline|crash|pullback|pull back|correction|loss|down move|downmove|sell off|selloff|plunge|slide|red candle|drawdown|retracement|move down|flush|decrease|wick down|red move|slump)',
  ],
];
const kept = new Map<string, RegExp>();
/** Whole words only: every pattern ends where a word ends. */
function pattern(source: string, end = ' '): RegExp {
  const key = source + end;
  const had = kept.get(key);
  if (had !== undefined) return had;
  const made = new RegExp(`(?:${MACROS.reduce((s, [from, to]) => s.replace(from, to), source)})${end}`, 'y');
  kept.set(key, made);
  return made;
}

/** "At or above" is not "above". */
const orEqualOf = (op: { readonly orEqual?: boolean }): { readonly orEqual?: true } => (op.orEqual === true ? { orEqual: true } : {});
const PRICE: Value = { e: line.CLOSE, is: 'price' };
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const TF: Readonly<Record<string, Interval>> = {
  '1 minute': '1m',
  '5 minute': '5m',
  '15 minute': '15m',
  '1 hour': '1h',
  '60 minute': '1h',
  '4 hour': '4h',
  '240 minute': '4h',
  '1 day': '1d',
  '24 hour': '1d',
  hourly: '1h',
  hour: '1h',
  daily: '1d',
  day: '1d',
};
const MS: Readonly<Record<string, number>> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
};

/** The usual settings of lines that have some, unless the text names others anywhere. */
interface Usual {
  readonly bollinger: readonly [string, string];
  readonly macd: readonly [string, string, string];
  readonly stochastic: readonly [string, string];
}
function usualIn(s: string): Usual {
  const found = (what: string, how: number): string[] | null => {
    const gap = ' ?[(,/]? ?';
    const all = [
      ...s.matchAll(
        new RegExp(
          `${what}(?: bands?| line| oscillator)?(?: (?:lower|upper|middle|basis|mid)(?: band)?)?${gap}${Array.from({ length: how }, () => N).join(' ?[,/] ?')}(?![\\d.]| ?%)`,
          'g',
        ),
      ),
    ];
    const [first] = all;
    if (first === undefined) return null;
    if (all.some((m) => !same(m.slice(1), first.slice(1))))
      throw new Unclear(asWritten(first[0]), 'name one setting for this line, and not two');
    return first.slice(1);
  };
  const [n = '20', wide = '2'] = found('bollinger', 2) ?? [];
  const [fast = '12', slow = '26', signal = '9'] = found('macd', 3) ?? [];
  // "Exit at stochastic 80" is where it stands, and "the stochastic 14 is below 20" how long it looks back.
  const isLength =
    /stochastic(?: oscillator| indicator)? ?(?:\( ?\d+ ?\)|\d+ (?:is|was|goes|crosses|closes|drops|falls|rises|gets|below|above|under|over|[<>]|%? ?[kd]\b|line))/;
  const three = found('stochastic', 3) ?? found('stochastic', 2) ?? (isLength.test(s) ? found('stochastic', 1) : null) ?? [];
  return {
    bollinger: [n, wide],
    macd: [fast, slow, signal],
    stochastic: [three[0] ?? '14', three[2] === undefined ? '1' : (three[1] ?? '1')],
  };
}

/** Reads phrases from left to right. A phrase takes all its words or none of them. */
const GREEN = line.above(line.CLOSE, line.price('open'));
const RED = line.below(line.CLOSE, line.price('open'));
/** An average, a band or the VWAP: it has a highest and a lowest of its own. The price's own highest and lowest are no such line. */
const isLineOfPrice = (e: Expr): boolean => {
  const said = JSON.stringify(e);
  return /"fn":"(?!highest|lowest)|vwap/.test(said) && !/"fn":"(?:highest|lowest)"/.test(said);
};
/** How a line gets to its highest or lowest. */
const TO = '(?:drops|falls|sinks|dips|slides|rises|climbs|jumps|goes|gets) (?:back )?to';
const isExtremeOf = ({ left, right }: Compared): boolean =>
  left.is !== 'price' &&
  'fn' in right.e &&
  /^(?:highest|lowest)$/.test(right.e.fn) &&
  JSON.stringify(right.e).includes(JSON.stringify(left.e));
/** The high of the day so far has this candle in it, so no close is ever above it: what a price breaks is the one of a candle earlier. */
function beforeNow(e: Expr, which: 'high' | 'low'): Expr {
  if ('day' in e) return e.day === which && e.ago === 0 ? line.ago(e, 1) : e;
  return 'op' in e && 'b' in e ? { ...e, a: beforeNow(e.a, which), b: beforeNow(e.b, which) } : e;
}
const madeBefore = (at: Value): Value => (at.side === undefined ? at : { ...at, e: beforeNow(at.e, at.side ? 'high' : 'low') });

export class Phrases {
  at = 0;
  readonly notes: string[] = [];
  /** Lengths of candle the text names, and whether it speaks of whole days. */
  readonly named = new Set<Interval>();
  speaksOfDays = false;
  /** What was compared last: "it crosses back", "and sell below". */
  get last(): Compared | null {
    return this.lastOne;
  }
  set last(c: Compared | null) {
    this.lastOne = c;
    if (c?.left.is === 'price') this.lastOfPrice = c;
  }
  private lastOne: Compared | null = null;
  /** The last line a price was held against: only a price "closes" anywhere. */
  private lastOfPrice: Compared | null = null;
  readonly usual: Usual;
  /** So many minutes that did not fit into these candles. */
  finer: number | null = null;
  /** A time in another place that is on another day by UTC, with no day named beside it. */
  isOnAnotherDay = false;

  constructor(
    readonly s: string,
    readonly interval: Interval,
  ) {
    this.usual = usualIn(s);
  }

  // ---- words ----

  get rest(): string {
    return this.s.slice(this.at);
  }
  get done(): boolean {
    return this.at >= this.s.length;
  }
  /** `end`: what has to come after it. Without one, the pattern ends in words that bring their own space. */
  take(source: string, end = ' '): string[] | null {
    const p = pattern(source, end);
    p.lastIndex = this.at;
    const m = p.exec(this.s);
    if (m === null || m[0].length === 0) return null;
    this.at = p.lastIndex;
    return m.map((x) => x ?? '');
  }
  /** Words that lead up to a phrase, or none. */
  lead(source: string): boolean {
    return this.take(source, '') !== null;
  }
  has(source: string): boolean {
    return this.take(source) !== null;
  }
  sees(source: string): boolean {
    const from = this.at;
    const got = this.has(source);
    this.at = from;
    return got;
  }
  attempt<T>(work: () => T | null): T | null {
    const { at, last, lastOfPrice, speaksOfDays } = this;
    const [notes, named] = [this.notes.length, [...this.named]];
    const got = work();
    if (got === null) {
      this.at = at;
      this.last = last;
      this.lastOfPrice = lastOfPrice;
      this.speaksOfDays = speaksOfDays;
      this.notes.length = notes;
      this.named.clear();
      for (const one of named) this.named.add(one);
    }
    return got;
  }
  fail(why: string): never {
    throw new Unclear(asWritten(this.rest.split(' ').slice(0, 24).join(' ')), why, { goesOn: true });
  }
  /** For what speaks of whole days, on shorter candles. It quotes nothing: the words are right, and the length of the candles is not. */
  failDays(why: string): never {
    this.speaksOfDays = true;
    throw new NeedsDays('', why);
  }
  note(why: string): void {
    if (!this.notes.includes(why)) this.notes.push(why);
  }

  // ---- candles and time ----

  /** So much time, or so many candles, counted in candles of this test. */
  candles(n: string, unit: string, isWindow = false): string {
    if (unit === 'candle' || unit === '') return n;
    if (!isWindow && (unit === 'day' || unit === 'week' || unit === 'month')) this.speaksOfDays = true;
    const count = (Number(n) * need(MS[unit])) / INTERVAL_MS[this.interval];
    if (!Number.isInteger(count) || count < 1) this.finer = (Number(n) * need(MS[unit])) / 60_000;
    if (!Number.isInteger(count) || count < 1) return this.fail(`${n} ${unit}s cannot be counted in candles of ${this.interval}`);
    if (count > MAX_LENGTH && /^(?:day|week|month)$/.test(unit)) this.daysAnyway = true;
    if (count > MAX_LENGTH)
      return this.fail(`${n} ${unit}s is ${count} candles of ${this.interval}; the lab looks back at most ${MAX_LENGTH}`);
    return String(count);
  }
  /** "on the 4 hour chart", "in 15 minutes chart", "timeframe: 1h". */
  timeframe(): Interval | null {
    return this.attempt(() => {
      // "On a weekly close above 70,000" is a rule.
      if (
        this.sees(
          '(?:(?:on|at|a|the|each|every|when) )*weekly (?:candle )?(?:close|closes|closing)(?: price)? (?:above|below|over|under|back|higher|lower|is)',
        )
      )
        return null;
      const got =
        this.take(
          '(?:only )?(?:(?:on|in|at|using|with|for|from|of|to|by) )?(?:(?:a|an|the|my|its) )*(?:(?:time ?frame|tf|interval|bar size|candle size|resolution|candle|chart)(?: is| of)? (?:: |= )?)?(\\d+ (?:minute|hour|day|week|month)|daily|hourly|weekly|monthly|day|hour)(?: (?:based|only))?(?: (?:candle |bar |price )?(?:chart|charts|time ?frame|tf|candle|closes?|graph|data|basis|bars?|timeframes|sticks?)(?: only)?)+',
        ) ??
        this.take(
          '(?:(?:on|in|using) )(?:(?:the|a) )?(\\d+ (?:minute|hour)|daily|hourly|weekly|dailies|1 day)(?! (?:high|low|average|ago|later|sma|ma |in a row|range|earlier|or))',
        ) ??
        this.take(
          '(?:time ?frame|tf|interval|bar size|candle size|resolution|bars|candle|timeframe is|trading|chart) (?:: |= |(?=\\d+ (?:minute|hour|day) [.,;|]))(\\d+ (?:minute|hour|day|week)|daily|hourly|weekly|minute|hour|day)',
        );
      if (got === null) return null;
      return this.isInterval(need(got[1]));
    });
  }
  isInterval(said: string): Interval {
    const found = TF[said === 'dailies' ? 'daily' : said];
    if (found === undefined) return this.fail(`the lab has candles of 1, 5 and 15 minutes, 1 and 4 hours, and 1 day, and none of ${said}`);
    this.named.add(found);
    return found;
  }

  // ---- values ----

  private length(n: string, unit = ''): string {
    const length = this.candles(n, unit);
    if (!/^\d+$/.test(length) || length === '0') return this.fail('a length is a whole number of candles');
    return length;
  }
  private average(kind: string, length: string): Value {
    const vol = line.price('volume');
    // "The 200 MA" with no candles named is the one of the daily chart.
    if (Number(length) >= 100 && this.interval === '1h') this.speaksOfDays = true;
    const e = kind.startsWith('vw')
      ? line.by(line.over('sma', { op: '*', a: line.CLOSE, b: vol }, length), line.over('sma', vol, length))
      : kind.startsWith('h')
        ? line.hull(Number(length))
        : line.over(/^(ema|exp)/.test(kind) ? 'ema' : /^(wma|wei)/.test(kind) ? 'wma' : 'sma', line.CLOSE, length);
    this.averages.set(JSON.stringify(e), e);
    this.kinds.add(kind.startsWith('h') ? 'hma' : kind);
    this.lengths.set(length, e);
    return { e, is: 'price' };
  }
  /** Every average the text names. */
  private readonly averages = new Map<string, Expr>();
  private readonly kinds = new Set<string>();
  private readonly lengths = new Map<string, Expr>();
  private movingAverage(): Value | null {
    const MA =
      '(ema|exponential (?:moving )?average|exponential ma|sma|simple (?:moving )?average|simple ma|wma|weighted (?:moving )?average|vwma|hma|moving average|moving|ma|average|average line)';
    const OF = '(?: (?:line|price|of (?:the )?(?:price|close|closes)))?';
    return this.attempt(() => {
      this.take(
        '(?:the|its|a|their|that|same|slow|fast|slower|faster|rising|long|short)(?: (?:slow|fast|slower|faster|rising|long|short|term))*',
      );
      const tf = this.take(
        '(\\d+ (?:minute|hour|day)|daily|hourly|weekly)(?= \\d+ (?:day |hour |candle |week )?(?:ema|sma|ma|wma|hma|moving|average|simple|exp))|(\\d+ (?:minute|hour)|daily|hourly)(?= (?:ema|sma|ma) (?:\\( )?\\d)',
      );
      if (tf !== null) this.isInterval((tf[1] ?? '') === '' ? need(tf[2]) : need(tf[1]));
      const got = this.take(`<n>(?: ${'(candle|minute|hour|day|week|month)'})?(?: closes?)? ${MA}${OF}`);
      // "The 20 candle average volume" is no average of the price.
      if (got !== null && this.sees('volume')) return null;
      if (got !== null) return this.average(need(got[3]), this.length(need(got[1]), got[2]));
      const other =
        this.take(`${MA}${OF} (?:\\( )?<n>(?: (candle|minute|hour|day|week|month))?(?: \\))?`) ??
        this.take(
          `${MA}${OF} (?:of|over|for|from|price of) (?:the )?(?:last |past |previous )?<n>(?: (candle|minute|hour|day|week|month))?`,
        );
      if (other !== null) return this.average(need(other[1]), this.length(need(other[2]), other[3]));
      const bare = this.take(
        '<n> (day|week|hour|candle)(?: line)?(?= (?:[.,;:|)]|and|or|then|buy|sell|long|short|is|crosses|cross|dips|dip|drops|drop|falls|rises|climbs|breaks|turns|moves|gets|but|while|with|when|go|exit|goes|get|stop|line|in|on|touch))',
      );
      if (
        bare !== null &&
        Number(bare[1]) >= 5 &&
        !/(?:in|for|last|after|within|past|every|hold|than|of|over) (?:the )?\d+ \w+ $/.test(this.s.slice(0, this.at))
      ) {
        const had = this.lengths.get(this.length(need(bare[1]), bare[2]));
        if (had !== undefined) return { e: had, is: 'price' };
        this.note(`"The ${need(bare[1])} ${need(bare[2])}" was read as the average of ${need(bare[1])} ${need(bare[2])}s.`);
        return this.average('sma', this.length(need(bare[1]), bare[2]));
      }
      const [one] = this.averages.values();
      if (one === undefined || this.averages.size > 1) return null;
      // "Exit when the Hull average turns red", where one was named before.
      const [kind = ''] = this.kinds;
      if (this.kinds.size === 1 && this.has(`(?:${kind}|average|line)(?= (?:turns|flips|is|slopes|rises|falls|points|goes|starts)(?= ))`))
        return { e: one, is: 'price' };
      // "Back to the 50", where the 50 day average was named before.
      const again = this.take('<n>(?= [.,;|)])');
      const back = again === null ? undefined : this.lengths.get(need(again[1]));
      return back === undefined || !/(?:the|its) \d+ $/.test(this.s.slice(0, this.at)) ? null : { e: back, is: 'price' };
    });
  }
  /** "the 20 day high", "the highest high of the last 20 candles", "yesterday's low". */
  private extreme(): Value | null {
    if (this.isThatOne()) return null;
    return this.attempt(() => {
      const high = (word: string): boolean => /^(high|highest|top|peak|max|roof|resistance)/.test(word);
      const made = (isHigh: boolean, n: string, of: (typeof PART)[number] = isHigh ? 'high' : 'low'): Value => ({
        e: line.ago(line.over(isHigh ? 'highest' : 'lowest', line.price(of), n), 1),
        is: 'price',
        side: isHigh,
      });
      this.lead('(?:(?:the|its|a|an|new|fresh|current|old|recent|of|that|broken) )+');
      const NAMES = '(high|low|highest|lowest|top|bottom)';
      const some = this.take(
        `(?:previous |last |past |rolling |prior )?<n> (candle|minute|hour|day|week|month) (?:closing |close |donchian |channel |range |trading |rolling )?${NAMES}(?: close| price| high| low)?(?! (?:of|than))`,
      );
      if (some !== null)
        return made(high(need(some[3])), this.length(need(some[1]), some[2]), / clos/.test(need(some[0])) ? 'close' : undefined);
      const swing = this.take('(?:(?:previous|last|recent|prior|latest|nearest) )*(?:swing|pivot) (high|low)');
      if (swing !== null) {
        this.note(
          `The last swing ${need(swing[1])} is read as the ${swing[1] === 'high' ? 'highest high' : 'lowest low'} of the 10 candles before.`,
        );
        return made(swing[1] === 'high', '10');
      }
      const donchian =
        this.take(
          `(?:<n>(?: (candle|day|hour|week))? )?donchian (?:channel )?(?:\\( <n> \\) )?${'(high|low|upper|lower|top|bottom)'}(?: band| line| channel)?(?: \\( <n>(?: (?:candle|day))? \\))?`,
        ) ?? this.take(`${'(high|low|upper|lower|top|bottom)'} donchian(?: channel)?(?: band| line)?`);
      if (donchian !== null) {
        const isShort = donchian.length < 5;
        const n = isShort ? '' : ((donchian[1] || donchian[3] || donchian[5]) ?? '');
        const side = isShort ? need(donchian[1]) : need(donchian[4]);
        const all = n === '' ? (/donchian(?: channels?)?(?: breakout)? \(? ?(\d+)/.exec(this.s)?.[1] ?? '20') : n;
        if (n === '' && !/donchian\D{0,20}\d/.test(this.s))
          this.note('You named no length for the Donchian channel, so it looks at the usual 20 candles.');
        return made(/^(high|upper|top)$/.test(side), this.length(all, isShort ? '' : donchian[2]));
      }
      const last = this.take(
        `${NAMES}(?: (high|low|open|close|price|point|closing price|closes|closing|level|prices))? (?:of|in|from|over|for|within) (?:the )?(?:last |past |previous |prior |preceding |recent )*(?:<n> )?(candle|minute|hour|day|week|month)(?: before)?`,
      );
      if (last !== null) {
        if (last[3] === '' && last[4] === 'candle') return null;
        if (last[3] === '' && last[4] === 'day' && !/last|past|previous|prior|preceding|recent|before/.test(need(last[0])) && !last[2]) {
          const isHigh = high(need(last[1]));
          this.has('so far');
          return { e: { day: isHigh ? 'high' : 'low', ago: 0 }, is: 'price', side: isHigh };
        }
        return made(
          high(need(last[1])),
          this.length(last[3] || '1', last[4]),
          PART.find((p) => p === (last[2] ?? '').replace(/^clos.*/, 'close')),
        );
      }
      const before = this.take('(?:previous|last|prior) <n> (candle|day|hour|week) (high|low)(?:s)?');
      if (before !== null) return made(before[3] === 'high', this.length(need(before[1]), before[2]));
      if (
        this.has(
          '(?:previous|last|prior) (?:day|daily)(?: range)? (?:mid|middle|midpoint|mid point)|(?:mid|middle|midpoint) of (?:the )?(?:previous|last) day(?: range)?',
        )
      ) {
        this.speaksOfDays = true;
        const h: Expr = { day: 'high', ago: 1 };
        const l: Expr = { day: 'low', ago: 1 };
        return { e: line.by(line.plus(h, l), line.num(2)), is: 'price' };
      }
      const one = this.take(
        '(?:previous|last|prior|that) (?:(candle|day|hour|week|month|daily|weekly|minute|4 hour|1 hour|15 minute|5 minute)(?: candle)? )?(high|low|open|close)(?: price)?',
      );
      if (one !== null) return this.candleBefore(one[1] ?? '', need(one[2]));
      const yesterday = this.take('(high|low|open|close) of (?:the )?(?:previous|last|prior) (candle|day|hour|week|month)');
      if (yesterday !== null) return this.candleBefore(need(yesterday[2]), need(yesterday[1]));
      return null;
    });
  }
  private candleBefore(unit: string, which: string): Value | null {
    const span =
      { daily: 'day', weekly: 'week', '4 hour': '4 hour', '1 hour': 'hour', '15 minute': '15 minute', '5 minute': '5 minute' }[unit] ??
      unit;
    const side = which === 'high' ? { side: true } : which === 'low' ? { side: false } : {};
    const price = which === 'open' ? 'open' : which === 'high' ? 'high' : which === 'low' ? 'low' : 'close';
    if (span === '' && !/candle/.test(this.s.slice(0, this.at).split(' ').slice(-4).join(' ')))
      return this.fail(`the last ${which} of what: say "of the last candle" or "of the last 20 candles"`);
    if (span === '' || span === 'candle') return { e: line.ago(line.price(price), 1), is: 'price', ...side };
    if (span === 'day' || span === '1 day') this.speaksOfDays = true;
    const its = TF[/^\d/.test(span) ? span : `1 ${span}`];
    if (its !== undefined && its === this.interval) return { e: line.ago(line.price(price), 1), is: 'price', ...side };
    if (span === 'day') return { e: { day: price, ago: 1 }, is: 'price', ...side };
    const rolls = { hour: ['60', 'minute'], week: ['7', 'day'], month: ['30', 'day'] }[span];
    if (rolls !== undefined && (which === 'high' || which === 'low')) {
      const [n = '', of = ''] = rolls;
      this.note(`The ${which} of the last ${span} is read as that of the ${n} ${of}s before.`);
      return {
        e: line.ago(line.over(which === 'high' ? 'highest' : 'lowest', line.price(which), this.candles(n, of, true)), 1),
        is: 'price',
        ...side,
      };
    }
    return this.fail(`the ${which} of the last ${span} needs candles of that length`);
  }

  private bandOf(name: string, own: readonly string[] = []): Value {
    const [n, wide] = own.length > 1 ? [need(own[0]), need(own[1])] : [own[0] ?? this.usual.bollinger[0], this.usual.bollinger[1]];
    if (/keltner/.test(this.s) && !/bollinger/.test(this.s)) {
      const m = /keltner(?: channels?)? \(? ?(\d+)(?: ,? ?(\d+(?:\.\d+)?))?/.exec(this.s);
      const [len, by] = [m?.[1] ?? '20', m?.[2] ?? '2'];
      if (m === null)
        this.note('The Keltner channel is the usual one: the exponential average of 20 candles, and 2 average ranges around it.');
      return /^(mid|bas|cent)/.test(name)
        ? { e: line.over('ema', line.CLOSE, len), is: 'price' }
        : { e: line.keltner(/^(up|top)/.test(name) ? '+' : '-', len, by), is: 'price', side: /^(up|top)/.test(name) };
    }
    if (/donchian/.test(this.s) && !/bollinger/.test(this.s)) {
      const n = /donchian(?: channels?)? \(? ?(\d+)/.exec(this.s)?.[1] ?? /(\d+) (?:day|candle) donchian/.exec(this.s)?.[1] ?? '20';
      if (/^(mid|bas|cent)/.test(name)) return { e: line.midOf(n), is: 'price' };
      const isHigh = /^(up|top)/.test(name);
      return {
        e: line.ago(line.over(isHigh ? 'highest' : 'lowest', line.price(isHigh ? 'high' : 'low'), n), 1),
        is: 'price',
        side: isHigh,
      };
    }
    if (own.length === 0 && !/bollinger\D{0,14}\d/.test(this.s))
      this.note('The Bollinger bands are the usual ones: the average of 20 candles, and 2 standard deviations around it.');
    if (/^(mid|bas|cent)/.test(name)) return { e: line.over('sma', line.CLOSE, n), is: 'price' };
    const isUpper = /^(up|top)/.test(name);
    return { e: line.band(isUpper ? '+' : '-', n, wide), is: 'price', side: isUpper };
  }
  private band(): Value | null {
    return this.attempt(() => {
      const PAR = `(?: \\( ${N}(?: , ${N})? \\))?`;
      const got = this.take(
        `<a>(upper|lower|middle|mid|top|bottom|center|central)(?: line of (?:the )?)?(?: \\d+ (?:day|candle|hour))?(?: ?(?:bollinger|keltner))(?: bands?| channels?| lines?)*${PAR}(?: band)?${PAR}`,
      );
      const numbers = (of: readonly string[]): readonly string[] => of.filter((x) => /^\d/.test(x));
      if (got !== null) return this.bandOf(need(got[1]), numbers(got.slice(2)));
      const turned = this.take(
        `<a>(?:bollinger|keltner)(?: bands?| channels?)*(?: _)?${PAR} (upper|lower|middle|mid|top|bottom|basis|center)(?: band| line| channel)?${PAR}`,
      );
      if (turned !== null) return this.bandOf(turned.slice(1).find((x) => /^[a-z]/.test(x)) ?? '', numbers(turned.slice(1)));
      if (this.has('<a>(?:bollinger )(?:bands? )?(?:width|bandwidth)')) {
        const [n, wide] = this.usual.bollinger;
        const middle = line.over('sma', line.CLOSE, n);
        return { e: line.times(line.by(line.minus(line.band('+', n, wide), line.band('-', n, wide)), middle), 100), is: 'percent' };
      }
      if (!/bollinger|keltner|donchian/.test(this.s)) {
        // "The lower band" with no name is the one of Bollinger, and the read-back says so.
        if (/vwap|supertrend|envelope|channel|atr|cloud|deviation/.test(this.s)) return null;
        const plain = this.take('<a>(upper|lower|top|bottom|middle) (?:band|bb)');
        return plain === null ? null : this.bandOf(need(plain[1]));
      }
      const bare = this.take(
        '<a>(upper|lower|middle|mid|top|bottom|basis|center|central|opposite)(?: (?:band|line|one|channel|average|ema|sma)|(?= (?:[.,;|)]|then|and|or|sell|exit|buy|touch|tag|bounce|hit|breakout|test)))(?: \\( [^)]*\\))?',
      );
      return bare === null || bare[1] === 'opposite' ? null : this.bandOf(need(bare[1]));
    });
  }

  private oscillator(): Value | null {
    const LEN = `(?: (?:\\( )?${N}(?: (?:candle|day|hour|week))?(?: \\))?)?`;
    return this.attempt(() => {
      this.lead('(?:(?:the|its|an?|current) )+');
      const tf = this.take(`(\\d+ (?:minute|hour)|1 day|daily|hourly|weekly)(?= (?:\\d+ )?(?:rsi|macd|stochastic|stochrsi|adx|histogram))`);
      if (tf !== null) this.isInterval(need(tf[1]));
      const first = this.take('<n>(?: (candle|day|hour|week|minute))?(?= (?:rsi|adx|cci|mfi|williams|roc))');
      // "Its 14 day RSI" looks at candles of a day.
      if (first !== null && first[2]) first[1] = this.length(need(first[1]), first[2]);
      const length = (n: string | undefined, or: string, name: string): string => {
        const said = n || first?.[1];
        if (said === undefined) this.note(`You named no length for the ${name}, so it looks back over the usual ${or} candles.`);
        return said ?? or;
      };
      // "RSI 4h is below 30": the candles stand behind the name.
      const own = this.attempt(() =>
        this.take(
          'rsi (\\d+ (?:minute|hour)|daily|hourly)(?= (?:is|<|>|below|under|over|above|crosses|drops|falls|goes|rises|dips|hits|gets|at|between|closes|oversold|overbought)(?= ))',
        ),
      );
      if (own !== null) {
        this.isInterval(need(own[1]));
        return { e: line.over('rsi', line.CLOSE, length(undefined, '14', 'RSI')), is: 'percent' };
      }
      // "RSI 30" is a level and "RSI 14 below 30" a length: what comes after it decides.
      const rsi = this.take(
        `(?:rsi|relative strength index|relative strength)(?: (?:indicator|value|thing|line|level|is))?(?: (?:\\( ${N} \\)|${N}(?= (?:<be>)(?:below|under|over|above|<|>|crosses|cross|drops|falls|goes|rises|dips|hits|gets|at|between|on|in|is|closes|oversold|overbought|less|more|reaches|touches|back|pulls|comes|moves|climbs|breaks|turns|touch|lower|higher|makes))|(?:with|of|period|length)? ?${N}(?: candle| period)(?! ?%)))?`,
      );
      if (rsi !== null) return { e: line.over('rsi', line.CLOSE, length(rsi[1] || rsi[2] || rsi[3], '14', 'RSI')), is: 'percent' };
      if (first !== null && !this.sees('adx|cci|mfi|williams|roc')) return null;
      const stoch = this.take('(?:slow |fast |full )?stochrsi(?: oscillator)?(?: \\( [^)]*\\))?(?: %? ?(k|d))?(?: line)?');
      if (stoch !== null) {
        if (/[^\d](?!14\b|3\b)\d+/.test(need(stoch[0]).replace(/%/g, '')))
          return this.fail('the lab knows the stochastic RSI of 14 candles, smoothed over 3');
        this.note('The stochastic RSI is the usual one: 14 candles, smoothed over 3.');
        const k = line.stochRsi('14', '3');
        return { e: stoch[1] === 'd' ? line.over('sma', k, '3') : k, is: 'percent' };
      }
      const sto = this.take(
        '(?:slow |fast |full )?stochastic(?: oscillator| indicator)?(?: \\( [^)]*\\)|(?: \\d+ ?[,/] ?\\d+ ?[,/] ?\\d+))?(?: (?:%? ?(k|d)(?: %)?(?: line)?|line))?',
      );
      if (sto !== null) return this.stochasticLine(sto[1] === 'd');
      if (/stochastic/.test(this.s)) {
        const k = this.take('(?:the )?%? ?(k|d)(?: %| line)*');
        if (k !== null) return this.stochasticLine(k[1] === 'd');
      }
      const adx = this.take(`(?:adx|average directional index)${LEN}`);
      if (adx !== null) return { e: line.adx(length(adx[1], '14', 'ADX')), is: 'percent' };
      const di = this.take(`(?:the )?(plus|minus) ?di${LEN}`);
      if (di !== null) return { e: line.directional(di[1] === 'plus', length(di[2], '14', 'DI')), is: 'percent' };
      const will = this.take(`(?:williams|wpr|will|williams %) ?(?:% )?r?(?: %)?${LEN}`);
      if (will !== null) return { e: line.williams(length(will[1], '14', 'Williams %R')), is: 'number' };
      const cci = this.take(`(?:cci|commodity channel index)${LEN}`);
      if (cci !== null) return { e: line.cci(Number(length(cci[1], '20', 'CCI'))), is: 'number' };
      const mfi = this.take(`(?:mfi|money flow index|money flow)${LEN}`);
      if (mfi !== null) return { e: line.moneyFlow(length(mfi[1], '14', 'money flow index')), is: 'percent' };
      const z = this.take(
        `(?:z ?score|z)(?: \\( ?${N} \\))?(?: of (?:close|price)(?: vs| versus| against)? <n> (?:candle|day|hour) (?:average|sma|ma))?`,
      );
      if (z !== null)
        return {
          e: line.zScore(
            length(
              z[1] ||
                z[2] ||
                (/(\d+) (?:candle|day|hour) (?:average|sma|ma)/.exec(this.s)?.[1] ??
                  /z ?score[^.|]*? (\d+) (?:candle|day|hour)/.exec(this.s)?.[1]),
              '20',
              'z-score',
            ),
          ),
          is: 'number',
        };
      return null;
    });
  }
  private stochasticLine(isSlow: boolean): Value {
    const [n, smooth] = this.usual.stochastic;
    if (!/stochastic\D{0,5}\d/.test(this.s))
      this.note('The stochastic is the usual one: 14 candles, and the slow line is its average of 3.');
    const k = line.stochastic(n, smooth);
    return { e: isSlow ? line.over('sma', k, '3') : k, is: 'percent' };
  }
  macdPart(): 'line' | 'signal' | 'bars' | null {
    if (!/macd/.test(this.s)) return null;
    const PAR = `(?: \\(? ?\\d+ ?[,/] ?\\d+ ?[,/] ?\\d+(?: \\))?)?`;
    if (this.has(`<a>(?:macd${PAR} )?(?:histogram|bars)`)) return 'bars';
    if (this.has(`<a>(?:macd${PAR} )?signal(?: line)?`)) return 'signal';
    return this.has(`<a>(?:macd${PAR}(?: line)?|line${PAR})`) ? 'line' : null;
  }
  private macd(): Value | null {
    return this.attempt(() => {
      const tf = this.take('(\\d+ (?:minute|hour|day)|daily|hourly|weekly)(?= macd)');
      if (tf !== null) this.isInterval(need(tf[1]));
      const part = this.macdPart();
      if (part === null) return null;
      const [fast, slow, n] = this.usual.macd;
      return {
        e: part === 'line' ? line.macdLine(fast, slow) : part === 'signal' ? line.macdSignal(fast, slow, n) : line.macdBars(fast, slow, n),
        is: 'other',
      };
    });
  }
  private ofVolume(): Value | null {
    const vol: Expr = line.price('volume');
    return this.attempt(() => {
      const mean = (n: string | undefined, unit = 'candle'): Value => {
        if (!n) this.note('You named no length for the average volume, so it is that of the usual 20 candles.');
        return { e: line.over('sma', vol, n ? this.length(n, unit) : '20'), is: 'volume' };
      };
      const factor = this.take('<n> (?:times|%) (?:of )?(?:the )?(?:its )?|(double|twice|triple) (?:of )?(?:the )?(?:its )?', '');
      const got =
        this.take(
          `<a>(?:(?:sma|ma|average|ema) (?:of )?(?:the )?(?:\\( )?volume(?: ?,? ?<n>)?(?: (candle|day|hour))?(?: \\))?(?: (?:over|of) (?:the )?(?:last )?<n> (candle|day|hour))?)`,
        ) ??
        this.take(`<a><n>(?: (candle|day|hour))? (?:average volume|volume (?:sma|ma|average))`) ??
        this.take(`<a>volume (?:sma|ma|average)(?: \\(? ?<n>(?: (candle|day|hour))?(?: \\))?)?`) ??
        (factor === null
          ? null
          : this.take(
              `(?:<n>(?: (candle|day|hour))? )?(?:average|normal|usual|sma|ma)(?: (?:volume|of (?:the )?(?:last )?<n> (candle|day|hour)))?`,
            ));
      const before =
        got !== null || factor === null ? null : this.take('(?:volume of )?(?:the )?(?:previous|last) (?:candle|one)(?: volume)?');
      if (before !== null && factor !== null) {
        const by = factor[1]
          ? /%/.test(factor[0] ?? '')
            ? String(Number(factor[1]) / 100)
            : factor[1]
          : factor[2] === 'triple'
            ? '3'
            : '2';
        return { e: line.times(line.ago(vol, 1), by), is: 'volume' };
      }
      if (got !== null) {
        const base = mean(got[1] || got[3], got[2] || got[4] || 'candle');
        if (factor === null) return base;
        const by = factor[1]
          ? /%/.test(factor[0] ?? '')
            ? String(Number(factor[1]) / 100)
            : factor[1]
          : factor[2] === 'triple'
            ? '3'
            : '2';
        return { ...base, e: line.times(base.e, by) };
      }
      if (factor !== null) return null;
      if (
        this.has('<a>(?:last|previous|prior) (?:candle|bar|day)s? volume|<a>volume of (?:the )?(?:last|previous|prior) (?:candle|bar|day)')
      )
        return { e: line.ago(vol, 1), is: 'volume' };
      if (this.has('(?:(?:this|the|current) )*candles? volume')) return { e: vol, is: 'volume' };
      return this.has('<a>(?:(?:current|present|latest|todays|its|of) )*(?:trading )?volume') ? { e: vol, is: 'volume' } : null;
    });
  }
  /** Any price, average, line or number. */
  value(): Value | null {
    const got = this.plainValue();
    if (got === null || 'num' in got.e) return got;
    const by = this.take('times <n>(?! %)');
    const value = by === null ? got : { ...got, e: line.times(got.e, need(by[1])) };
    const back = this.take('of <n> candle ago');
    return back === null ? value : { ...value, e: line.ago(value.e, Number(need(back[1]))) };
  }
  /** "50% retracement of the last 20 candles", "the middle of the 20 day range". */
  private withinRange(): Value | null {
    return this.attempt(() => {
      const of =
        '(?:of|from) (?:(?:the|its|a|last|past|previous) )*<n> (candle|minute|hour|day|week|month)(?: (?:trading |price )?(?:range|move|swing|high to low))?';
      const back = this.take(`(?:the |a )?<n> %? ?(?:fib(?:onacci)? )?(?:retracement|retrace|fib(?:onacci)?|pullback)(?: level)? ${of}`);
      const mid = back === null ? this.take(`(?:the )?(?:middle|mid|midpoint|center|half) ${of.replace('))?', ')) ?')}`) : null;
      if (back === null && mid === null) return null;
      const n = this.length(need((back ?? mid)?.[back === null ? 1 : 2]), need((back ?? mid)?.[back === null ? 2 : 3]));
      const said = back === null ? 50 : Number(back[1]);
      const deep = said < 1 ? said * 100 : said;
      if (!(deep > 0 && deep < 100)) return this.fail('say the part of the move in percent, as "50% retracement of the last 20 candles"');
      const [top, low] = [line.over('highest', line.price('high'), n), line.over('lowest', line.price('low'), n)];
      if (back !== null) this.note('How far it has come back is measured down from the highest high of these candles to their lowest low.');
      return { e: line.minus(top, line.times(line.minus(top, low), String(Math.round(deep * 1000) / 100000))), is: 'price' };
    });
  }
  private plainValue(): Value | null {
    const past = this.take('(?:the )?(open|high|low|close)(?: price)? of <n> candle ago');
    if (past !== null) {
      const which = need(past[1]);
      const e = line.price(which === 'open' ? 'open' : which === 'high' ? 'high' : which === 'low' ? 'low' : 'close');
      return { e: line.ago(e, Number(need(past[2]))), is: 'price' };
    }
    // "BTC 1 day return": the coin is the one of the test.
    if (this.sees('<coin> (?:<n> (?:candle|hour|day|week) )?(?:roc|return|rsi|volume|macd|adx|close|high|low|open)')) this.lead('<coin> ');
    return (
      this.attempt(() => this.times()) ??
      this.withinRange() ??
      this.movingAverage() ??
      this.band() ??
      this.oscillator() ??
      this.macd() ??
      this.ofVolume() ??
      this.extreme() ??
      this.before() ??
      this.known() ??
      this.own() ??
      this.level()
    );
  }
  /** "than yesterday", "what it was 5 days ago", "the daily open". */
  private before(): Value | null {
    return this.attempt(() => {
      const today = this.take('(?:the |its )*(?:daily|day|todays|current day|current daily|that day|this days) (open|high|low)');
      if (today !== null) {
        const which = need(today[1]);
        // On candles of a day it is the candle's own.
        if (which === 'open' && this.interval === '1d') return { e: line.price('open'), is: 'price' };
        return {
          e: { day: which === 'open' ? 'open' : which === 'high' ? 'high' : 'low', ago: 0 },
          is: 'price',
          ...(which === 'open' ? {} : { side: which === 'high' }),
        };
      }
      const roc = this.take(
        '(?:the |its |previous |last |past )*(?:<n> (?:(candle|day|hour|week) )?(?:roc|return|price change|momentum|change|gain|loss)|(?:roc|return|momentum)(?: (?:\\( )?<n>(?: (candle|day|hour))?(?: \\))?)?)(?: (?:in %|%))?',
      );
      if (roc !== null) {
        const n = roc[1] || roc[3];
        if (!n) return null;
        return { e: line.rateOfChange(Number(this.length(n, roc[2] || roc[4]))), is: 'percent' };
      }
      const was = this.take(
        '(?:(?:it|the|its|price|close|what|where|was|value|level|one|that of|closing) )*(?:<n> (candle|day|hour|week|month|minute) (?:ago|earlier|before|back|prior)|(?:a|one|the) (candle|day|hour|week|month) (?:ago|earlier|before)|(previous day|yesterday|last week|last month|previous close|last close|previous candle|the day before|24 hour ago)(?: close| was)?)',
      );
      if (was === null) return null;
      const n = was[1] || '1';
      const unit =
        was[2] ||
        was[3] ||
        (/week/.test(was[4] ?? '') ? 'week' : /month/.test(was[4] ?? '') ? 'month' : /close|candle/.test(was[4] ?? '') ? 'candle' : 'day');
      return { e: line.ago(line.CLOSE, Number(this.candles(n, unit))), is: 'price' };
    });
  }
  /** Lines with a name of their own, and "the average" that was spoken of. */
  private known(): Value | null {
    return this.attempt(() => {
      const atr = this.take(
        '(?:(?:the|its|a) )*(?:<n> (?:day |candle )?)?atr(?: (?:\\( )?<n>(?: \\))?)? ?(?:/|in % of|as % of|relative to|divided by) ?(?:the )?(?:price|close)',
      );
      if (atr !== null) {
        const n = atr[1] || atr[2] || '14';
        return { e: line.times(line.by({ fn: 'atr', args: [line.num(n)] }, line.CLOSE), 100), is: 'percent' };
      }
      const range = this.take(
        '(?:(?:the|its|a) )*(?:<n> (?:day |candle )?)?atr(?: (?:\\( )?<n>(?: \\))?)?(?= (?:is|rises|rising|falls|falling|above|below|over|under|>|<|crosses|goes) )(?! (?:above|below|over|under) (?:the )?(?:entry|high|low))',
      );
      if (range !== null) {
        const n = range[1] || range[2] || '14';
        if (n === '14' && !range[1] && !range[2])
          this.note('You named no length for the average range (ATR), so it is that of 14 candles.');
        return { e: { fn: 'atr', args: [line.num(n)] }, is: 'other' };
      }
      this.lead(
        '(?:(?:the|its|a|todays|daily|session|anchored|day|this) )+(?=(?:vwap|tenkan|kijun|supertrend|psar|average|ma|ema|line|moving))',
      );
      if (this.has('vwap(?: line)?')) {
        this.note('The VWAP begins anew every day at 00:00 UTC.');
        return { e: { day: 'vwap', ago: 0 }, is: 'price' };
      }
      const [, fast = '9', slow = '26'] = /ichimoku[^\d.|]{0,20}(\d+) ?[,/] ?(\d+) ?[,/] ?(\d+)/.exec(this.s) ?? [];
      if (this.has('tenkan(?: line)?')) return { e: line.midOf(fast), is: 'price' };
      if (this.has('kijun(?: line)?')) return { e: line.midOf(slow), is: 'price' };
      const st = this.take('supertrend(?: line)?(?: (?:\\( )?<n> ?[,/] ?<n>(?: \\))?)?');
      if (st !== null) return { e: this.supertrend(st[1], st[2]), is: 'price' };
      if (this.s[this.at - 1] !== ' ' || !/(?:the|its) $/.test(this.s.slice(0, this.at))) return null;
      if (!this.has('(?:average|ma|ema|moving average|average line|line)(?= (?:[.,;|)]|and|or|again|sell|exit|then|with|stop))'))
        return null;
      const lines = averagesIn(this.last?.right.e);
      const [one] = lines;
      if (this.averages.size > 1) return this.fail('you named more than one average. Say which of them');
      if (one !== undefined) return { e: one, is: 'price' };
      return /bollinger/.test(this.s) ? this.bandOf('middle') : null;
    });
  }
  private supertrend(n: string | undefined, factor: string | undefined): Expr {
    const m =
      /supertrend(?: \w+){0,2} \(? ?(\d+) ?[,/] ?(\d+(?:\.\d+)?)/.exec(this.s) ??
      /supertrend.{0,40}?length (\d+).{0,20}?factor (\d+(?:\.\d+)?)/.exec(this.s);
    const [length, wide] = [n || m?.[1], factor || m?.[2]];
    if (!length || !wide) this.note('The supertrend is the usual one: the average range of 10 candles, times 3.');
    return { fn: 'supertrend', args: [line.num(length || '10'), line.num(wide || '3')] };
  }
  /** "the supertrend flips green", "above the cloud". */
  private trendLine(): Cond | null {
    return this.attempt(() => {
      this.lead('(?:(?:when|the|if|a|it|on|<it>) )+');
      if (/supertrend/.test(this.s)) {
        const named =
          this.take('supertrend(?: (?:\\( )?<n> ?[,/] ?<n>(?: \\))?)?(?: (?:line|indicator|signal))?') ??
          (this.last !== null || /supertrend/.test(this.s.slice(0, this.at)) ? ['', '', ''] : null);
        if (named !== null) {
          const said = this.take(
            '(?:(?:it|is|its|flips?|flipping|turns?|goes|changes?|switches|becomes|flipped|gives a|gives|again|back|to|on|a|the|when) )*(green|bullish|up|long|buy|positive|red|bearish|down|short|sell|negative)(?: (?:flip|signal|again))?(?! (?:when|if|side))',
          );
          if (
            said === null &&
            named[0] !== '' &&
            this.has('(?:flips?|flipping|crossover|cross|signals?|strategy|system)(?: (?:strategy|system|trades?|signals?))*')
          )
            return this.keep({ left: PRICE, right: { e: this.supertrend(named[1], named[2]), is: 'price' }, up: null, crosses: true });
          if (said === null || (named[0] === '' && !/flip|turn|goes|change|switch|becom/.test(need(said[0])))) return null;
          const up = /^(green|bullish|up|long|buy|positive)$/.test(need(said[1]));
          return this.keep({
            left: PRICE,
            right: { e: this.supertrend(named[1], named[2]), is: 'price' },
            up,
            crosses: !/^(?:is|its) |^\w+ $/.test(need(said[0])),
          });
        }
      }
      const op = this.operator();
      if (op === null || (op.up === null && op.inside !== true) || !this.has('(?:the )?(?:(?:ichimoku|green|red) )*cloud')) return null;
      const [, a = '9', b = '26', c = '52'] = /ichimoku[^\d.|]{0,20}(\d+) ?[,/] ?(\d+) ?[,/] ?(\d+)/.exec(this.s) ?? [];
      if (op.up === null) {
        const inside = line.and(line.below(line.CLOSE, line.cloud(true, [a, b, c])), line.above(line.CLOSE, line.cloud(false, [a, b, c])));
        this.note('Inside the cloud is between its two edges at the close.');
        return { is: 'so', e: inside, mirror: inside };
      }
      return this.keep({
        left: PRICE,
        right: { e: line.cloud(op.up, [a, b, c]), is: 'price', other: line.cloud(!op.up, [a, b, c]) },
        up: op.up,
        crosses: op.crosses,
      });
    });
  }
  /** "Breaks the 50 day high, sell when it closes back below that high": the one it broke. */
  private isThatOne(): boolean {
    const right = this.last?.right;
    return right?.side !== undefined && 'of' in right.e && this.sees(`(?:that|the same) ${right.side ? 'high' : 'low'}`);
  }
  private own(): Value | null {
    if (this.last?.right.side !== undefined && this.sees('(?:that|the same) (?:high|low)')) {
      if (this.isThatOne()) return null;
      return this.fail('it is not clear which high or low is meant');
    }
    const got = this.take(
      '(?:(?:the|its|that|this|days|candle|same) )*(open|high|low)(?: price)?(?: of (?:(?:the|that|this|its|same|current) )*(?:candle|day))?(?! (?:of(?! \\d+ candle ago)|volume))',
    );
    if (got === null) return null;
    const which = need(got[1]);
    return which === 'open'
      ? { e: line.price('open'), is: 'price' }
      : { e: line.price(which === 'high' ? 'high' : 'low'), is: 'price', side: which === 'high' };
  }
  /** "1.5 times the average volume", "0.98 * SMA(20)". */
  private times(): Value | null {
    const by = this.take('<n> (?:times|\\*) (?:the |its |of )*', '');
    if (by === null) return null;
    const of = this.ofVolume() ?? this.movingAverage() ?? this.band();
    return of === null ? null : { ...of, e: line.times(of.e, need(by[1])) };
  }
  private level(): Value | null {
    const named = this.take(
      '(?:(?:the|a|its) )*(?:(support)|(resistance)) (?:(?:of|at|level|line|around|zone|=|:) )*<n>(?: usd)?(?! (?:%|candle|day|hour|week))',
    );
    if (named !== null) return { e: line.num(need(named[3])), is: 'price', side: (named[2] ?? '') !== '' };
    const less = this.take('minus <n>(?! (?:%|usd))');
    if (less !== null) return { e: { neg: line.num(need(less[1])) }, is: 'number' };
    const got = this.take(
      '(?:(?:the|a|level|price|of|line|at|in|level of|support|resistance|round number) )*(?:<n> usd|<n>(?! (?:%|candle|minute|hour|day|week|month|times|r|ema|sma|ma|usd|red|green|\\w+ in a row|consecutive|straight|:|/)))(?: (?:level|line|mark|price|zone|area|dollar))?',
    );
    if (got !== null) return got[1] ? { e: line.num(need(got[1])), is: 'price' } : { e: line.num(need(got[2])), is: 'number' };
    return this.has('(?:the )?zero(?: line)?|0 line') ? { e: line.num(0), is: 'number' } : null;
  }

  // ---- conditions ----

  /** "above", "crosses back below", "is at least". */
  private operator(): (Pick<Compared, 'up' | 'crosses' | 'orEqual'> & { readonly inside?: boolean }) | null {
    return this.attempt(() => {
      this.lead('<be>');
      const box = this.take(
        '(?:(?:closes|close|closing|closed|goes|gets|comes|pokes|breaks|moves|falls|drops|crosses|finishes|then|spikes|is|trades) )*(?:(back inside|back within|back into|back in(?= the (?:cloud|band|bollinger|channel))|inside|within|in(?= the (?:cloud|band|bollinger|channel)))|(outside|beyond))(?: of)?(?! (?:\\d|a|an))',
      );
      if (box !== null) return { up: null, crosses: /back/.test(need(box[0])), inside: (box[1] ?? '') !== '' };
      const sign = this.take('(>=|<=|>|<|=)(?: =)?');
      if (sign !== null)
        return sign[1] === '=' ? null : { up: need(sign[1]).startsWith('>'), crosses: false, orEqual: /=/.test(need(sign[0])) };
      const isNot = this.has('not|isnt|arent');
      const flip = (up: boolean): boolean => (isNot ? !up : up);
      const UP =
        '(above|over|north of|on top of|past|through|thru|up through|up over|up past|up above|back above|back over|back up over|back up above|back up through|higher than|greater than|more than|bigger than|larger than|more expensive than|worth more than)';
      const DOWN =
        '(below|under|beneath|south of|underneath|down through|down below|down under|back below|back under|back down below|back down under|lower than|less than|smaller than|cheaper than|worth less than|inside below)';
      const state = this.take(
        `(?:(?:far|way|well|clearly|even|both|slightly|stays|back|close|closes|closing|closed|finishes|ends|opens|open|gives a close|puts it|at a price|stays|holds|remains|all) )*(?:at or |equal to or |at least )?(?:${UP}|${DOWN})(?: or (?:equal(?: to)?|at))?(?: the| its)?(?= )`,
      );
      if (state !== null) {
        const said = need(state[0]);
        const up = (state[1] ?? '') !== '';
        // "Through the average" names no side: whoever buys means upwards, and whoever sells then downwards.
        if (!isNot && /^(?:through|thru|past)$/.test(need(state[1]))) return { up: null, crosses: true };
        if (/^(?:far|way|well|slightly) /.test(said)) return this.fail(`"${said.trim()}" names no distance. Say how far, as "3% above"`);
        const crosses = !isNot && /\b(back|up through|through|past)\b/.test(said);
        return { up: flip(up), crosses, orEqual: isNot || /at or|equal|at least/.test(said) };
      }
      if (isNot) return null;
      const whole = this.take(
        `(?:closes|close|prints|closing) (?:a|an|the|one|1) (?:(\\d+ (?:minute|hour)|daily|hourly) )?(?:candle|bar|day)(?: close)? (?:${UP}|${DOWN})`,
      );
      if (whole !== null) {
        if (whole[1]) this.isInterval(whole[1]);
        return { up: (whole[2] ?? '') !== '', crosses: false };
      }
      const more = this.take('(?:(more|higher|bigger|greater)|(less|lower|smaller))(?= \\d)');
      if (more !== null) return { up: (more[1] ?? '') !== '', crosses: false };
      if (this.has('at least')) return { up: true, crosses: false, orEqual: true };
      if (this.has('at most')) return { up: false, crosses: false, orEqual: true };
      const GO =
        '(?:crosses|cross|crossing|crossed|goes|go|going|gone|went|gets|get|got|moves|move|moving|breaks|break|breaking|broke|broken|rises|rise|climbs|climb|pushes|push|pops|pop|jumps|jump|comes|come|coming|came|returns|return|flips|flip|ticks|turns|turn|pokes|poke|punches|falls|fall|falling|fell|drops|drop|dropping|dropped|dips|dip|dipping|dipped|sinks|slips|slip|closes|close|closing|heads|recovers|recover|bounces|bounce|passes|pass|slides|curls|trades|breakout|breakdown|breaks out|break out|breaks down|pulls|pull|makes a cross|does a cross|gives a cross|loses|dives|gets back|reverts|rallies|pumps|dumps|spikes|spike|leaves|stretches|snaps)';
      this.lead('to (?=(?:cross|break|go|get|move|close) )');
      const goes = this.take(
        `(?:then |first |again |finally |only |quickly )*${GO}(?: (?:back|up|down|out|again|right|all the way|its way|clearly|cleanly|decisively|clean|to|and closes|and close|from below|from above|from underneath|a|new|of|crossing))*(?: ${UP}| ${DOWN})(?: the| its)?(?= )`,
      );
      if (goes !== null) {
        const said = need(goes[0]);
        const isThrough = /^(?:through|thru|past)$/.test(goes[1] ?? '');
        const way = !isThrough
          ? null
          : /\b(?:falls?|falling|fell|drop\w*|dip\w*|sinks|slips?|dives|loses|dumps|slides|down|breakdown|from above)\b/.test(said)
            ? false
            : /\b(?:rises?|climbs?|jumps?|pops?|pump\w*|rallies|spikes?|up|breakout|from (?:below|underneath))\b/.test(said)
              ? true
              : null;
        if (isThrough && way === null) return { up: null, crosses: true };
        const up = way ?? (goes[1] ?? '') !== '';
        if (/^(?:(?:then|first|again|finally|only|quickly) )*clos/.test(said) && !/\bback\b/.test(said)) return { up, crosses: false };
        return { up, crosses: true };
      }
      // "When it goes higher" names no line it goes through.
      if (
        this.sees(
          '(?:goes|moves|turns)(?: back)? (?:up|upwards|upward|higher|down|downwards|downward|lower) (?:[.,;:|)?!]|and|or|then|sell|buy|exit|close)',
        )
      )
        return null;
      if (this.has('(?:exceeds?|exceeding|surpass(?:es)?|outpaces?)(?: (?:the|its|of))*')) return { up: true, crosses: false };
      if (
        this.has(
          '(?:crosses|cross|crossing|crossed|breaks|break|goes|moves|passes|pass|turns)(?: back)? (?:up|upwards|upward|to the upside|bullish|higher)(?: (?:the|its|over|above|through|out of))*',
        ) ||
        this.has(
          '(?:reclaims?|regains?|retakes?|takes out|take out|clears?|crossover|gets back over|breakout above|breakout over|tops|beats?(?! (?:just |simply )?(?:buy and|buying|hodl|hold))|overtakes?)(?: (?:the|its|of))*',
        )
      )
        return { up: true, crosses: true };
      if (
        this.has(
          '(?:crosses|cross|crossing|crossed|breaks|break|goes|moves|passes|pass|turns)(?: back)? (?:down|downwards|downward|to the downside|bearish|lower)(?: (?:the|its|under|below|through))*',
        ) ||
        this.has(
          '(?:loses?|lost|crossunder|gives up|breakdown below|breakdown under|undercuts?)(?= (?:the|its|that|vwap|ema|sma|\\d))(?: (?:the|its))*',
        )
      )
        return { up: false, crosses: true };
      if (
        this.has(
          '(?:crosses|cross|crossing|crossed|breaks|break|breaking|broke|passes|pass|crossover with|crossover|closes across|across)(?: (?:out|out of|of|through|with|into))*(?= )',
        )
      )
        return { up: null, crosses: true };
      if (
        this.has(
          '(?:rises|rise|climbs|goes|go|gets|goes back|recovers|comes|gets back|rallies|jumps|bounces|pumps|up)(?: back)?(?: up)? to',
        )
      )
        return { up: true, crosses: false, orEqual: true };
      if (this.has('(?:falls|fall|drops|drop|dips|dip|sinks|pulls back|comes down|goes down|slides|down)(?: back)?(?: down)? to'))
        return { up: false, crosses: false, orEqual: true };
      return null;
    });
  }
  /** The subject of a comparison, or the price where nothing is named. */
  private subject(): { readonly value: Value; readonly named: boolean; readonly it: boolean } {
    const it = this.sees('(?:it|its)(?! (?:own|high|low|highest|lowest|\\d|upper|lower|average|macd|rsi|volume))');
    const own = this.attempt(() => {
      const v = this.value();
      // "$50,000 is above the 200 day average": a number can be what is compared, too.
      return v === null || ('num' in v.e && !this.sees('(?:is|falls|crosses|rises|goes|stays) ')) ? null : v;
    });
    if (own !== null) return { value: own, named: true, it: false };
    // In "and closes back above" nobody says what closes.
    if (this.sees('(?:closes|closing)(?! (?:of|price))')) return { value: PRICE, named: false, it };
    const named = this.has(
      '(?:(?:when|if|a|an|the|its|that|this|current|full|completed|closed|daily|hourly|whole) )*(?:<it>|(?:this|the current) one|(?:candle|close|closes|closing price|body|closing)(?: price)?)(?: of <coin>| of the (?:candle|day))?',
    );
    return { value: PRICE, named, it };
  }
  /** What "it" is, beside this number: after "the RSI goes below 30", "above 70" speaks of the RSI again. */
  private meant(right: Value): Value {
    const { last } = this;
    if (right.is === 'price') return PRICE;
    if (
      right.is === 'number' &&
      'num' in right.e &&
      Number(right.e.num) <= 100 &&
      last !== null &&
      last.left.is === 'price' &&
      this.spokeOfPercent
    )
      return this.fail('it is not clear whether this number is the price or the line named before it. Say which');
    if (last === null || last.left.is === 'price') return PRICE;
    if (right.is !== 'number') return PRICE;
    if ('num' in right.e) this.note(`"${right.e.num}" is read as the line named before it, and not as a price.`);
    return last.left;
  }
  private side(): boolean | null {
    if (this.has('from (?:below|under|underneath|beneath)')) return true;
    if (this.has('from (?:above|over)')) return false;
    return null;
  }

  /** "above 80 on the hourly RSI". */
  private levelFirst(): Cond | null {
    return this.attempt(() => {
      this.has('<it>');
      const op = this.operator();
      if (op === null || op.up === null) return null;
      const got = this.take('<n> on (?:the |its )?(?=(?:(?:\\d+ (?:minute|hour)|daily|hourly) )?(?:rsi|adx|stoch))', '');
      if (got === null) return null;
      const left = this.oscillator();
      return left === null
        ? null
        : this.keep({ left, right: { e: line.num(need(got[1])), is: 'number' }, up: op.up, crosses: op.crosses, ...orEqualOf(op) });
    });
  }
  /** "A weekly close above 70,000": the close of the day a week ends with, on candles of a day. */
  private weekly(): Cond | null {
    return this.attempt(() => {
      if (
        !this.has(
          '(?:(?:on|a|the|its|each|every|when|btc|we|it|if) )*(?:<coin> )?(?:(?:closes|close|finishes|ends) (?:a|the|its|this) (?:week|weekly candle)|weekly (?:candle )?(?:close|closes|closing)(?: is| price)?)(?= (?:above|below|over|under|back|higher|lower|>|<|is|crosses|drops|falls|rises|goes|gets|at|on))',
        )
      )
        return null;
      const op = this.operator();
      if (op === null || op.up === null) return null;
      const right = this.value();
      if (right === null || (right.is !== 'price' && right.is !== 'number') || this.sees('%')) return null;
      this.speaksOfDays = true;
      if (this.interval !== '1d') return this.failDays('a week is counted in candles of one day');
      this.note('A week ends on Monday at 00:00 UTC, with the close of Sunday.');
      const end: Expr = { op: '==', a: { clock: 'weekday' }, b: line.num(1) };
      return {
        is: 'all',
        of: [this.keep({ left: PRICE, right, up: op.up, crosses: false, ...orEqualOf(op) }), { is: 'so', e: end, mirror: end }],
      };
    });
  }
  private compared(): Cond | null {
    return this.attempt(() => {
      const from0 = this.at;
      const { value: subject, named, it } = this.subject();
      this.timeframe();
      const op = this.operator();
      if (op === null) return null;
      // "It opens above yesterday's high" speaks of the open, and "the low is below the average and it closes above it" of the close.
      const said = this.s.slice(from0, this.at);
      const spoken: Value | null =
        subject.e !== line.CLOSE || subject.is !== 'price'
          ? null
          : /\bopen(?:s|ed|ing)?\b/.test(said)
            ? { e: line.price('open'), is: 'price' }
            : /\bclos(?:es?|ed|ing)\b/.test(said)
              ? PRICE
              : null;
      const left = spoken ?? subject;
      this.lead('<x>(?=(?:the|its|a|an|\\d|zero|that|previous|yester|upper|lower|average|high|low|volume|signal|coin_))');
      const two = this.take(
        '(?:both |all (?:of |three )*)?(?:the |its )?(?:<n>(?: (candle|day|hour|week))? , (?:the )?)?<n>(?: (candle|day|hour|week))? (?:, )?(?:and|&) (?:the )?<n>(?: (candle|day|hour|week))? (ema|sma|ma|moving average|average)(?= (?:[.,;:|)]|and|or|then|buy|sell|go|enter|long|short|close|exit|cover|on|with|i|we|while|when|if|at|but) )',
      );
      if (two !== null && op.up !== null) {
        const { up: isAbove, crosses } = op;
        const [, more = '', its = '', a = '', unit = '', b = '', other = '', kind = ''] = two;
        return {
          is: 'all',
          of: [...(more === '' ? [] : [[more, its || unit || other]]), [a, unit || other], [b, other || unit]].map(([n = '', u]) =>
            this.keep({ left, right: this.average(kind, this.length(n, u)), up: isAbove, crosses, ...orEqualOf(op) }),
          ),
        };
      }
      const share100 = left.is === 'percent' ? this.take('(?:plus )?<n> %') : null;
      if (share100 !== null)
        return this.keep({
          left,
          right: { e: line.num(need(share100[1])), is: 'number' },
          up: op.up,
          crosses: op.crosses,
          ...(op.orEqual ? { orEqual: true } : {}),
        });
      const less = left.is === 'percent' ? this.take('minus <n>(?: %)?') : null;
      if (less !== null)
        return this.keep({
          left,
          right: { e: { neg: line.num(need(less[1])) }, is: 'number' },
          up: op.up,
          crosses: op.crosses,
          ...(op.orEqual ? { orEqual: true } : {}),
        });
      const isBoth = /both (?:the )?$/.test(this.s.slice(0, this.at)) || this.has('both(?: the)?');
      const ofItself = /\bits (?:own )?$/.test(this.s.slice(0, this.at)) || this.sees('its (?:own )?(?:<n> |average|ema|sma|ma|moving)');
      const said0 = this.value();
      // "Volume above its 20 candle average" is the average of the volume, and "RSI above its average" that of the RSI.
      const [, over] = said0 !== null && 'fn' in said0.e ? said0.e.args : [];
      const found: Value | null =
        said0?.is === 'price' && 'fn' in said0.e && /^(?:sma|ema)$/.test(said0.e.fn) && over !== undefined
          ? left.is === 'volume'
            ? { e: { fn: said0.e.fn, args: [line.price('volume'), over] }, is: 'volume' }
            : ofItself && (left.is === 'percent' || left.is === 'other')
              ? { e: { fn: said0.e.fn, args: [left.e, over] }, is: left.is }
              : said0
          : said0;
      // "Yesterday's close was below its open", or below the average: both are those of that day.
      const then = 'of' in left.e && 'price' in left.e.of ? left.e.ago : 0;
      const isIts =
        found !== null &&
        then > 0 &&
        (('fn' in found.e && /^(?:sma|ema|wma)$/.test(found.e.fn)) ||
          ('price' in found.e && / its (?:own )?\S+ $/.test(this.s.slice(0, this.at))));
      const right = found !== null && isIts ? { ...found, e: line.ago(found.e, then) } : found;
      if (right !== null && found !== null && isIts && op.up !== null && 'fn' in found.e) {
        const past = this.keep({ left, right, up: op.up, crosses: false, ...(op.orEqual ? { orEqual: true } : {}) });
        this.last = { left: PRICE, right: found, up: op.up, crosses: false };
        return past;
      }
      if (right !== null && isBoth && op.up !== null && op.inside === undefined) {
        const { up: isAbove, crosses } = op;
        const other = this.has('and(?: the)?') ? this.value() : null;
        if (other === null) return null;
        return { is: 'all', of: [right, other].map((v) => this.keep({ left, right: v, up: isAbove, crosses, ...orEqualOf(op) })) };
      }
      if (right === null) return this.comparedAgain({ left, op, spoken, it, from: from0 });
      if (this.sees('%') && left.is !== 'percent') return null;
      this.timeframe();
      this.has(
        'or (?:below|lower|less|above|higher|more|so)(?= (?:[.,;:|)?!]|then|and|or|but|sell|buy|short|exit|close|cover|on|i|we|with|stop|go|enter|get|take) )',
      );
      const from = this.side();
      if (op.inside !== undefined && right.side === undefined) return this.fail('say above or below what');
      const up = from ?? (op.inside === undefined ? op.up : op.inside ? !right.side : (right.side ?? null));
      const who = spoken !== null && spoken !== PRICE ? spoken : named && !it ? left : this.meant(right);
      // "The 9 to cross the 21 going up".
      const goes =
        up === null && op.crosses
          ? this.take(
              '(?:and )?(?:going |to the |moving )?(?:(up|upwards?|upside)|(down|downwards?|downside))(?= (?:[.,;:|)]|and|then|buy|sell|go|enter|long|short|i|with))',
            )
          : null;
      if (goes !== null)
        return this.keep({
          left: named && !it ? left : this.meant(right),
          right: this.asAverage(left, right),
          up: (goes[1] ?? '') !== '',
          crosses: true,
        });
      const isLine = 'fn' in left.e && /^(sma|ema|wma)$/.test(left.e.fn);
      // "EMA 9 crosses 21" speaks of two averages.
      if (
        isLine &&
        left.is === 'price' &&
        right.is === 'number' &&
        'num' in right.e &&
        /^\d+$/.test(right.e.num) &&
        Number(right.e.num) <= 1000 &&
        'fn' in left.e
      ) {
        const { num } = right.e;
        if (Number(num) > 400 || Number(num) < 2)
          return this.fail(`say whether ${num} is a price, as "${num} dollars", or the length of an average`);
        this.note(`"${num}" is read as the average of ${num} candles, and not as a price.`);
        return this.chain(
          this.keep({
            left,
            right: { e: line.over(left.e.fn, line.CLOSE, this.length(num)), is: 'price' },
            up,
            crosses: op.crosses,
            ...orEqualOf(op),
          }),
        );
      }
      const further = up === null ? null : this.further(right, up, who);
      if (further !== null) return further;
      const one = this.keep({ left: who, right, up, crosses: op.crosses || from !== null, ...(op.orEqual ? { orEqual: true } : {}) });
      const also =
        right.is === 'price' && 'fn' in right.e
          ? this.attempt(() => {
              // "Above the 50 EMA, the 100 EMA and the 200 EMA".
              const between = this.attempt(() => (this.has(',(?: the)?') ? this.movingAverage() : null));
              if (!this.has('(?:, )?and(?: the)?')) return null;
              const v = this.movingAverage();
              return v !== null && this.sees('[.,;|)]|then|buy|sell|go|enter|i') ? [...(between === null ? [] : [between]), v] : null;
            })
          : null;
      if (also !== null)
        return {
          is: 'all',
          of: [
            one,
            ...also.map((other) => this.keep({ left: who, right: other, up, crosses: op.crosses || from !== null, ...orEqualOf(op) })),
          ],
        };
      return this.chain(one);
    });
  }
  /** "EMA 9 crosses 21": the second number is an average, too. */
  private asAverage(left: Value, right: Value): Value {
    if (!('fn' in left.e) || !/^(sma|ema|wma)$/.test(left.e.fn) || !('num' in right.e) || !/^\d{1,3}$/.test(right.e.num)) return right;
    return { e: line.over(left.e.fn, line.CLOSE, this.length(right.e.num)), is: 'price' };
  }
  /** "9 EMA > 21 EMA > 50 EMA": the middle one is compared on both sides. */
  private chain(cond: Cond): Cond {
    if (cond.is !== 'compared') return cond;
    const next = this.attempt(() => {
      const sign = this.take('(>=|<=|>|<|above|over|below|under)');
      if (sign === null) return null;
      const right = this.value();
      if (right === null) return null;
      const up = /^(>|above|over)/.test(need(sign[1]));
      const isSign = /[<>]/.test(need(sign[1]));
      if (('num' in cond.c.right.e && 'num' in right.e) || (isSign && cond.c.up !== null && cond.c.up !== up))
        return this.fail('it is not clear what is compared with what here');
      // "The MACD crosses its signal line below zero": it is the MACD that is below it.
      const isZero = cond.c.left.is === 'other' && 'num' in right.e;
      return this.keep({ left: isZero ? cond.c.left : cond.c.right, right, up, crosses: false });
    });
    return next === null ? cond : { is: 'all', of: [cond, this.chain(next)] };
  }
  /** "... and sell when it goes back under": what it was compared with before. */
  private comparedAgain({
    left,
    op,
    spoken,
    it,
    from,
  }: {
    readonly left: Value;
    readonly op: Pick<Compared, 'up' | 'crosses' | 'orEqual'> & { readonly inside?: boolean };
    readonly spoken: Value | null;
    readonly it: boolean;
    readonly from: number;
  }): Cond | null {
    const other = this.lastOfPrice;
    const isOtherLine = this.last !== null && this.last.left.is !== 'price' && other !== null && left.is === 'price';
    // "Above the 20 EMA, only when ADX is above 25, sell when it closes below": below the average, for the ADX closes nowhere.
    if (isOtherLine) {
      const before = this.s.slice(0, from);
      if (spoken === null && !it) return null;
      if (
        spoken !== PRICE ||
        other.left.e !== line.CLOSE ||
        /\b(?:rsi|adx|macd|cci|mfi|line) (?:\( \d+ \) )?clos(?:es?|ed|ing) /.test(before)
      )
        return this.fail('two lines are named before it, and it is not clear which of them is meant here. Say which');
    }
    const last = isOtherLine ? other : this.last;
    if (
      left.is === 'price' &&
      left.e !== line.CLOSE &&
      this.has('(?:it|the price|price)(?= (?:[.,;|)]|and|or|then|buy|sell|enter|go|long|short))')
    )
      return this.keep({ left, right: PRICE, up: op.up, crosses: op.crosses, ...orEqualOf(op) });
    if (last === null) return null;
    // "The 9 EMA crosses the 21 EMA and price is above both".
    if (/\bboth (?:the )?$/.test(this.s.slice(0, this.at))) {
      if (left.e !== line.CLOSE || last.left.is !== 'price' || last.right.is !== 'price' || 'num' in last.right.e || op.up === null)
        return null;
      const { up, crosses } = op;
      return { is: 'all', of: [last.left, last.right].map((right) => this.keep({ left, right, up, crosses, ...orEqualOf(op) })) };
    }
    if ('inside' in op && last.right.side === undefined) return null;
    const isNamed = this.has(
      '(?:it|that (?:weekly |daily |monthly |same )?(?:high|low)|that|them|that one|the same one|that same one|that line|(?:the |its |that )?break ?(?:out|down) (?:level|point|price|line)|this|again|the line|the same|there|that same one|the same line|its average|the average|the ma|the ema|the level|the band|the other one)',
    );
    if (!this.sees('[.,;:|)?!]|and|or|then|buy|sell|exit|close|short|long|again|with|stop|take|go|cover|get|out|=') && !this.done)
      return null;
    this.take('again');
    if (!isNamed && last.away === true) return this.fail('say above or below what');
    const isPrice = left.is === 'price' && left.e === line.CLOSE;
    if (!isPrice && spoken === null && !same(left.e, last.left.e)) return null;
    const up = op.inside === undefined ? op.up : op.inside ? !last.right.side : (last.right.side ?? null);
    // Above the cloud is above its upper edge, and below it is below the lower one.
    const right =
      last.right.other !== undefined && up !== last.up ? { ...last.right, e: last.right.other, other: last.right.e } : last.right;
    const its = spoken !== null && last.left.is === 'price' ? spoken : last.left;
    return this.keep({ ...last, left: its, right, up, crosses: op.crosses || last.crosses, ...orEqualOf(op), again: true });
  }
  /** Whether a line from 0 to 100 was compared, as the RSI is. */
  private spokeOfPercent = false;
  private keep(c: Compared): Cond {
    const of = ({ e, is }: Value): Measure => ('num' in e ? (is === 'price' ? 'price' : 'number') : is);
    const [a, b] = [of(c.left), of(c.right)];
    if (a !== b && a !== 'number' && b !== 'number') this.fail('these two cannot be compared with each other');
    if ('num' in c.left.e && 'num' in c.right.e)
      this.fail('these are two numbers. Say which lines are meant, as "the 9 EMA crosses above the 21 EMA"');
    if (/"fn":"rsi"/.test(JSON.stringify(c.left.e)) && 'neg' in c.right.e) this.fail('this line only goes from 0 to 100');
    if (a === 'volume' && b === 'number' && 'fn' in c.left.e)
      this.fail('say the volume against its average, as "volume above its 20 candle average"');
    if (a === 'percent' && 'num' in c.right.e && Number(c.right.e.num) > 100) this.fail('this line only goes from 0 to 100');
    if (a === 'other' && b === 'number' && 'num' in c.right.e && c.right.e.num !== '0')
      this.fail('the lab compares the MACD with its signal line or with zero');
    if (a === 'percent' && 'num' in c.right.e && c.left.e !== undefined && !('num' in c.left.e)) this.take('%');
    this.last = c;
    this.spokeOfPercent ||= a === 'percent';
    const up = c.up ?? c.right.side;
    if (up === undefined || c.left.is !== 'price') return { is: 'compared', c };
    return { is: 'compared', c: { ...c, right: { ...c.right, e: beforeNow(c.right.e, up ? 'high' : 'low') } } };
  }

  /** "between 50 and 70", "9 EMA > 21 EMA > 50 EMA". */
  private between(): Cond | null {
    return this.attempt(() => {
      const { value: left, named } = this.subject();
      this.lead('<be>');
      const got = this.take('(?:between|from) <n>(?: usd)? (?:and|to) <n>(?: usd)?');
      if (got === null || !named) return null;
      const [low, high] = [need(got[1]), need(got[2])];
      return {
        is: 'all',
        of: [
          this.keep({ left, right: { e: line.num(low), is: 'number' }, up: true, crosses: false, orEqual: true }),
          this.keep({ left, right: { e: line.num(high), is: 'number' }, up: false, crosses: false, orEqual: true }),
        ],
      };
    });
  }
  /** "3% below the 50 SMA", "2 standard deviations under the average", "closes more than 6% below its 20 EMA". */
  private apart(): Cond | null {
    return this.attempt(() => {
      const { value: left } = this.subject();
      this.lead('<be>');
      this.lead('(?:that puts it|that is|which is|where <it> is|that puts <it>) ');
      const goes = this.has(
        '(?:closes|close|goes|go|gets|get|falls|drops|dips|rises|stretches|moves|pulls back|is|puts it|trades|extends|slips)(?: (?:down|up|to|away|out))*',
      );
      this.lead('<x>');
      const got = this.take(
        '<n> (?:times )?(?:the )?(%|atrs?|standard deviations?|std dev(?:iation)?s?|std|stdevs?|sigma|deviations?)(?: \\( \\d+ \\)| \\d+)?(?: or more| or so| away)?',
      );
      if (got === null) return null;
      this.take('<up>(?= (?:above|over|from))|<down>(?= (?:below|under|from|off))|away|cheaper');
      const isUpward = /(?:bounces?|rises?|rebounds?|recovers?|up) (?:\S+ ){0,3}\S+ % $/.test(this.s.slice(0, this.at));
      const up = this.has('above|over|higher than|north of')
        ? true
        : this.has('below|under|beneath|lower than|less than|underneath')
          ? false
          : this.has('off|from')
            ? isUpward
            : null;
      if (up === null) return null;
      const right = this.value();
      if (right === null || right.is !== 'price' || left.is !== 'price') return null;
      // "15% off its high" is no word about the candle of this moment.
      if (
        'price' in right.e &&
        /^(?:high|low)$/.test(right.e.price) &&
        !/candle/.test(this.s.slice(0, this.at).split(' ').slice(-6).join(' '))
      )
        return null;
      const [, n = '', what = ''] = got;
      const moved: Expr =
        what === '%'
          ? line.times(right.e, share(n, up))
          : {
              op: up ? '+' : '-',
              a: right.e,
              b: line.times(
                what.startsWith('atr')
                  ? { fn: 'atr', args: [line.num(/atr \(? ?(\d+)/.exec(this.s)?.[1] ?? '14')] }
                  : line.over('stdev', line.CLOSE, lengthIn(right.e) ?? '20'),
                n,
              ),
            };
      if (what.startsWith('atr') && !/atr \(? ?\d/.test(this.s))
        this.note('You named no length for the average range (ATR), so it is that of the usual 14 candles.');
      const cond = this.keep({ left, right: { e: moved, is: 'price' }, up, crosses: goes && !/clos/.test(this.s.slice(0, this.at)) });
      this.last = { left, right, up, crosses: false, away: true };
      return cond;
    });
  }

  /** "Drops $1000 in 10 minutes". */
  private movedInMoney(): Cond | null {
    return this.attempt(() => {
      this.lead('(?:(?:<it>|it|when|if) )+(?=(?:<up>|<down>) )');
      const got = this.take('(?:(<up>)|(<down>))(?: by)? <x><n> usd(?: or more)?');
      if (got === null) return null;
      const back = this.window();
      if (back === null) return null;
      const [n = '', unit = ''] = back.split(' ');
      const then = line.ago(line.CLOSE, Number(this.candles(n, unit, true)));
      const by = line.num(need(got[3]));
      const way = (isUp: boolean): Expr =>
        isUp ? line.above(line.CLOSE, line.plus(then, by)) : line.below(line.CLOSE, line.minus(then, by));
      const isUp = (got[1] ?? '') !== '';
      return { is: 'so', e: way(isUp), mirror: way(!isUp) };
    });
  }
  /** "drops 5% in a day", "a 5% dip", "-7%", "loses over 12% in seven days". */
  private moved(): Cond | null {
    const from0 = this.at;
    return this.attempt(() => {
      // A part of a move that was made, and not a move of so much.
      if (this.sees('(?:(?:at|to|on|the|a|<it>) )*<n> % (?:fib(?:onacci)? )?(?:retracement|retrace|fib)(?: level)? (?:of|from)'))
        return null;
      this.has(
        '(?:<it>|it is|we are|i am|im|the (?:trade|position))(?= (?:plus|minus|<be>(?:<up>|<down>)|<n> %|make|makes|made|has|had|have|gets|get|close|closes))',
      );
      this.lead(
        '(?:(?:there is|we get|i see|we see|see|after|on|with|get|gets|makes|make|made|makes?|has|have|had|having|prints?|does|puts in|takes) )+(?=(?:a|an|the|any|minus|plus|big|\\d|coin_))',
      );
      const tf = this.take('(?:(?:the|a|an|any|each|every|single|one) )*(\\d+ (?:minute|hour)|daily|hourly)(?= candle )');
      if (tf !== null) this.isInterval(need(tf[1]));
      const bar = this.take(
        '(?:(?:the|a|an|any|each|every|single|whole|one|1|daily|that) )*(candle|day|week|hour)(?: (?:on <coin>|it|that|where it|when it|in which it|where <it>|<it>|has|is|that is))*(?= (?:<up>|<down>|makes|has|with|of|plus|minus|moves|\\d))',
      );
      if (bar !== null && bar[1] === 'day') this.speaksOfDays = true;
      if (bar === null) this.has('<it>');
      else this.lead('(?:makes|has|with|had) (?=(?:a|an) )');
      const off = this.take(
        '<be><x><n> %(?: down| cheaper)? (?:off|below|under|from|down from) (?:(?:its|the|my) )*(?:(?:recent|last|latest|local|current) )*(?:high|top|peak)(?! (?:of|in|over))',
      );
      if (off !== null) return { is: 'fromTop', n: need(off[1]), up: false };
      const first = this.take(
        `<x>(?:(?:quick|sudden|sharp|big|single|huge|clean|proper|real|nice|fast|red|green) )*<n> %(?: (?:or more|or worse|plus))?(?: (?:single|daily|1 day|one day|24 hour|hourly|weekly|1 hour|4 hour|intraday|bigger|big|red|green|move))* (?:<rise>(?= )|(<fall>)|(?:green|up) (?:day|candle)|(red day|red candle|down day|down candle))`,
      );
      const NOUN = this.attempt(() => {
        const g = this.take(
          `(?:(?:a|an|the|any|every|each|big|sharp|quick|sudden|proper|red|green|huge|single|daily) )*(?:<rise>|(<fall>)) (?:of|by) <x><n> %(?: or more)?`,
        );
        return g;
      });
      let up: boolean;
      let n: string;
      let crosses = true;
      let daily = '';
      if (first !== null) {
        [, n = ''] = first;
        up = (first[2] ?? '') === '' && (first[3] ?? '') === '';
        if (need(first[0]).endsWith(' day ')) this.speaksOfDays = true;
        if (/ (?:day|candle) $/.test(need(first[0]))) daily = need(first[0]).endsWith(' day ') ? 'day' : 'candle';
        daily ||= /\b(daily|1 day|one day|24 hour)\b/.test(need(first[0]))
          ? 'day'
          : /\bweekly\b/.test(need(first[0]))
            ? 'week'
            : /\b(hourly|1 hour)\b/.test(need(first[0]))
              ? 'hour'
              : '';
      } else if (NOUN !== null) {
        up = (NOUN[1] ?? '') === '';
        n = need(NOUN[2]);
      } else {
        const signed = this.take(
          '<be>(?:makes |does |return |change |move |moves )?(?:(?:is|of|at|hits|reaches|gets to|by|goes|anything worse than|worse than|more than|at least|over|above|below|under) )*(plus|minus) <n> %(?: (?:or more|or worse|or better|down|up|higher|lower|from entry|move|candle|in total|overall))*',
        );
        const isState = signed === null && this.lead('<be>');
        const beside =
          signed === null
            ? this.take(
                '(?:(?:goes|gets|moves|is|trades|its) )?<x><n> % (?:(higher|up|above|over|more)|(lower|down|below|under|beneath|cheaper|less))(?= (?:than|from|above|below|(?:my |the |our )?(?:entry|buy|purchase|what)|where|i |[.,;|)]|and|or|then|buy|sell|i|in|over|within))',
              )
            : null;
        const verb =
          signed ??
          beside ??
          this.take(
            '(?:(?:suddenly|closes?|closed|closing|finishes|ends|quickly|already|really|just|also|ever|then|first|again) )*(?:(<up>)|(<down>))(?: (?:back|up|down|off|again|hard|for|in value|away|even|worse|suddenly))*(?: <u>)?(?:,)? <x><n> %(?: (?:or more|or worse|or so|plus|more|lower|higher|further|down|up|cheaper))*',
          );
        if (beside !== null) {
          n = need(beside[1]);
          up = (beside[2] ?? '') !== '';
          crosses = false;
        } else if (verb === null) return null;
        else if (signed !== null) {
          up = signed[1] === 'plus';
          n = need(signed[2]);
          crosses = false;
        } else {
          up = (verb[1] ?? '') !== '';
          n = need(verb[4]);
          crosses = !(isState || /^(up|down|red|green|lower|higher)\b/.test(need(verb[0])));
        }
      }
      if (
        this.has(
          '(?:(?:from|above|below|under|over|off|than|of) (?:(?:my|the|our) )*|(?=(?:in my favou?r|against me)))(?:(?:buy|buying|entry|purchase|opening|sell|short|initial)(?: (?:price|point|level|in))?|what i (?:paid|bought(?: it)?(?: at| for)?|payed)|where (?:i|we) (?:bought|got in|entered|shorted|sold|went in|started)(?: it| at| for)?|here|there|my price|my cost|then|in my favou?r|against me)(?= (?:[.,;:|)]|and|or|then|buy|sell|i|we|with|stop|on|when|if|go|exit|close|after|hold|take|=))',
        )
      )
        return { is: 'move', up, n };
      // "Falls 20% from its 30 day high" and "drops 5% below its average" are measured from a line.
      const from = this.attempt(() => {
        if (this.has('since (?:00:00(?: utc)?|midnight(?: utc)?|(?:the )?(?:daily |day )?open(?: of the day)?|the start of the day)'))
          return { e: this.interval === '1d' ? line.price('open') : { day: 'open' as const, ago: 0 }, is: 'price' as const };
        if (!this.has('from|off|below|under|above|over')) return null;
        if (this.has('(?:wherever|whatever|where) (?:it|price) (?:gets|got|goes|went|peaks|peaked|tops)(?: (?:to|out|up to))*'))
          return 'top' as const;
        this.take('(?:the|its|a)(?= )');
        if (
          this.has(
            '(?:last |recent |latest |local |most recent |highest |lowest |swing |its |more )*(?:top|high|peak|highs?|price|point|high price|bottom|low|lows)(?: (?:it|price) (?:reached|made|gets|got|hits)| (?:it )?(?:gets|got|goes|goes to|gets to|reaches)| since (?:the )?entry| after (?:i|we) (?:buy|bought|entered)| reached| it gets(?: after i buy)?| point| price)*(?= (?:[.,;|)]|and|or|then|buy|sell|i|we|with|stop|on|when|if|go|exit|close|after|hold|=))',
          )
        )
          return 'top' as const;
        return this.value();
      });
      if (from === 'top') return { is: 'fromTop', n, up };
      if (from !== null) {
        if (from.is !== 'price') return null;
        this.cameFrom ??= { e: from.e, up };
        return this.keep({ left: PRICE, right: { e: line.times(from.e, share(n, up)), is: 'price' }, up, crosses });
      }
      const back = daily === '' ? this.window() : daily;
      if (
        back === null &&
        !up &&
        /(?:pullback|pull back|pulls? back|pulled back|correction|corrects?|retracement|retraces?|drawdown)\b/.test(
          this.s.slice(from0, this.at),
        )
      )
        return { is: 'fromTop', n, up };
      if (back === null) {
        if (bar !== null) return this.movedOver({ up, n, crosses }, Number(this.candles('1', need(bar[1]), true)));
        if (this.named.size > 0 && /(?:minute|hour|day|daily|hourly) (?:plus|minus) \S+ % $/.test(this.s.slice(0, this.at))) {
          this.note(`"${up ? '+' : '-'}${n}%" is read as the change over one candle.`);
          return this.movedOver({ up, n, crosses }, 1);
        }
        return { is: 'move', up, n };
      }
      const count = Number(
        back.includes(' ') ? this.candles(need(back.split(' ')[0]), need(back.split(' ')[1]), true) : this.candles('1', back, true),
      );
      return this.movedOver({ up, n, crosses }, count);
    });
  }
  movedOver({ up, n, crosses }: { readonly up: boolean; readonly n: string; readonly crosses: boolean }, count: number): Cond {
    if (!up && Number(n) >= 100) this.fail('a price cannot fall by all of itself');
    const right: Value = { e: line.times(line.ago(line.CLOSE, count), share(n, up)), is: 'price' };
    const { last } = this;
    // One candle by itself is a new thing each time. Over several it goes on, and only its beginning counts.
    const c = this.keep({ left: PRICE, right, up, crosses: crosses && count > 1 });
    this.cameFrom ??= { e: line.ago(line.CLOSE, count), up };
    this.last = last?.left.is === 'price' ? last : null;
    return c;
  }
  /** "in a day", "over the last 4 hours", "in one candle": as "4 hour". */
  private window(): string | null {
    return this.attempt(() => {
      const LAST =
        '(?:(?:the|a|an|one|1|last|past|single|less than|under|same|just|only|space of|matter of|course of|that|any|span of|about|at most|previous) )*';
      const bar = this.take(
        `(?:(?:in|within|on|during|over|for) )?${LAST}(\\d+ (?:minute|hour)|daily|hourly|1 day) (?:candle|close|period|chart)`,
      );
      if (bar !== null) {
        this.isInterval(need(bar[1]));
        return '1 candle';
      }
      const many = this.take(
        `(?:in|within|over|during|for|on|across|inside|since|by) ${LAST}<n> <u>(?: (?:candle|period|or less|span|window|straight|stretch|timeframe))?`,
      );
      if (many !== null) return `${need(many[1])} ${need(many[2])}`;
      const one = this.take(`(?:in|within|over|during|for|on|across|inside|per) ${LAST}<u>(?: or less| span)?`);
      if (one !== null) return `1 ${need(one[1])}`;
      if (
        this.has(
          'today|on the day|intraday|that day|per day|since yesterday(?: close)?|from yesterday(?: close)?|compared to yesterday|since (?:the )?previous (?:day )?close|vs yesterday|from (?:the )?(?:previous|day) (?:day )?(?:close|before)',
        )
      )
        return '1 day';
      if (this.has('(?:since|than|from|compared to|vs) last week|this week')) return '1 week';
      if (this.has('from (?:the )?previous (?:candle )?close|on (?:the|a) candle|candle')) return '1 candle';
      return null;
    });
  }

  /** "three red candles in a row", "down 2 days in a row", "a green candle", "5 red 4h candles". */
  private streak(): Cond | null {
    return this.attempt(() => {
      const WAY = '(green|red|up|down|bullish|bearish|positive|negative|white|black|higher|lower|winning|losing)';
      const SPAN = '(?:(\\d+ (?:minute|hour)|daily|hourly|weekly) )?(candle|day|hour|week|closes?|month|minute|ones|session|bar)';
      const turned = this.take(
        '(?:(?:a|the|on|buy|first|next) )*(green|red)(?: (?:candle|close|day|one))? (?:after|following) (?:(?:at least|a|the|like) )*<n> (?:(?:straight|consecutive) )*(green|red)s?(?: (?:candle|close|day|ones))?(?: (?:in a row|straight))?',
      );
      const one = this.take(
        '(?:(?:the|a) )*(?:(previous|last|prior)|(this|current)) (?:candle|bar|one)(?: (?:is|was|closes|closed|ends|ended|turns))* (green|red|bullish|bearish)(?: (?:candle|one))?',
      );
      if (one !== null) {
        const now = isUp(need(one[3])) ? GREEN : RED;
        const other = isUp(need(one[3])) ? RED : GREEN;
        return (one[1] ?? '') !== '' ? { is: 'so', e: line.ago(now, 1), mirror: line.ago(other, 1) } : { is: 'so', e: now, mirror: other };
      }
      if (turned !== null)
        return turned[1] === turned[3]
          ? null
          : {
              is: 'inTurn',
              first: this.row({
                up: turned[3] === 'green',
                n: need(turned[2]),
                unit: / day/.test(need(turned[0])) ? 'day' : 'candle',
                isClose: false,
              }),
              second: this.row({
                up: turned[1] === 'green',
                n: '1',
                unit: / day/.test(need(turned[0])) ? 'day' : 'candle',
                isClose: false,
              }),
            };
      this.lead(
        '(?:(?:there is|there are|we have|we get|we see|i see|see|after|it|price|<it>|has|have|had|having|makes?|made|got|gets|prints?|on|the|a|an|when|is|are|its|closes|already|been|for|comes|come|exactly|like|at least|shows?|forms?|puts in|puts|goes|go|going|gives|wait for|first|next|any|that|gave|big|did|by|already|ends|1) )+(?=(?:\\d|green|red|up|down|bull|bear|straight|consecutive|higher|lower|positive|negative))',
      );
      const count = this.take('<n> (?:(?:consecutive|straight|full|big|or more|successive|completed|continuous) )*', '');
      const straight = count === null ? this.has('consecutive|straight') : /consecutive|straight|successive/.test(need(count[0]));
      const way = this.take(`${WAY}(?: closing| close)?(?: (?:full|consecutive|straight|big))* ${SPAN}`);
      const ROW =
        '(?: (?:in a row|straight|running|consecutively|one after another|on the trot|in succession|continuously|consecutive|back to back|row|in row|together))';
      if (way !== null) {
        const isRow = this.has(ROW.slice(4, -1));
        const every = way[2] ?? '';
        if (every !== '') this.isInterval(every);
        if (
          /\b(?:big|huge|strong|large|long) (?:(?:\w+ )?)(?:green|red|bullish|bearish) /.test(
            this.s.slice(0, this.at).split(' ').slice(-5).join(' '),
          )
        )
          this.note('How big such a candle has to be you did not say, so any size counts.');
        this.has('(?:close|closes|closed|finished|prints)(?! (?:back )?(?:above|below|over|under|outside|inside|beneath)(?= ))');
        const n = count === null ? '1' : need(count[1]);
        if (count === null && straight) return null;
        if (this.sees('of|than|%')) return null;
        return this.row({
          up: isUp(need(way[1])),
          n,
          unit: spanOf(need(way[3])),
          isClose: /higher|lower|up|down/.test(need(way[1])) && isRow,
        });
      }
      const rows =
        count === null
          ? this.take(
              `${WAY}(?: (?:for|by|closes|close|in value))* <n> (?:straight |consecutive )?(?:(daily|hourly) )?(candle|day|hour|week|closes|month)(${ROW})?`,
            )
          : null;
      if (rows !== null)
        return rows[5] || straight || rows[2] === '1' || /straight|consecutive/.test(need(rows[0])) || /^(red|green)/.test(need(rows[0]))
          ? this.row({
              up: isUp(need(rows[1])),
              n: need(rows[2]),
              unit: spanOf(need(rows[4])),
              isClose: !/^(red|green)/.test(need(rows[0])),
            })
          : null;
      if (count === null) return null;
      const later =
        this.take(
          `(candle|day|hour|week|closes|month|daily candle)(?:${ROW})?(?: <it>)? (?:(?:of|finish|finishes|finished|is|are|that|in|on|closing|close|closes|going|with|has|have|been|ended|the|all) )*${WAY}(?: closes?| candle)?(${ROW})?`,
        ) ?? this.take(`(candle|day|hour|week|closes|month)(?:${ROW}) ${WAY}`);
      return later === null
        ? null
        : this.row({
            up: isUp(need(later[2])),
            n: need(count[1]),
            unit: spanOf(need(later[1])),
            isClose: /up|down|higher|lower/.test(need(later[2])),
          });
    });
  }
  private row({
    up,
    n,
    unit,
    isClose,
  }: {
    readonly up: boolean;
    readonly n: string;
    readonly unit: string;
    readonly isClose: boolean;
  }): Cond {
    if (unit !== 'candle') {
      const its = TF[unit];
      if (its === undefined) return this.fail(`to look at each ${unit} by itself it needs candles of one ${unit}, and the lab has none`);
      if (unit === 'day') this.speaksOfDays = true;
      if (its !== this.interval) {
        const why = `to look at each ${unit} by itself it needs candles of one ${unit}`;
        return unit === 'day' ? this.failDays(why) : this.fail(why);
      }
    }
    const many = Number(n);
    if (!Number.isInteger(many) || many < 1 || many > 10) return this.fail('say how many in a row, from 1 to 10');
    const now = (isUpwards: boolean): Expr => {
      const one: Expr = isUpwards
        ? line.above(line.CLOSE, isClose ? line.ago(line.CLOSE, 1) : line.price('open'))
        : line.below(line.CLOSE, isClose ? line.ago(line.CLOSE, 1) : line.price('open'));
      return Array.from({ length: many - 1 }, (_, i) => line.ago(one, i + 1)).reduce(line.and, one);
    };
    if (
      many > 1 &&
      this.has('(?:with|and|on) (?:(?:each|every|on|a|the|time) )*(?:rising|increasing|growing|higher|more) volume(?: each time)?')
    ) {
      const vol = line.price('volume');
      const rises = Array.from({ length: many - 1 }, (_, i) => line.above(line.ago(vol, i), line.ago(vol, i + 1))).reduce(line.and);
      return { is: 'so', e: line.and(now(up), rises), mirror: line.and(now(!up), rises) };
    }
    // "3 green candles that each close outside the upper band", "each close higher than the previous high".
    const each =
      many < 2
        ? null
        : this.take(
            '(?:, )?(?:(?:that |which |with )?(?:each|all|every one|all of them)(?: of them|one)? |that |which )?(?:closes?|closing) (?:(above|over|higher than)|(below|under|lower than)|(outside)) ',
            '',
          );
    if (each !== null) {
      const right = this.value();
      if (right === null || right.is !== 'price') return this.fail('say above or below what each of them closes');
      const isUp = each[1] ? true : each[2] ? false : (right.side ?? null);
      if (isUp === null) return this.fail('say above or below what');
      const one = isUp ? line.above(line.CLOSE, right.e) : line.below(line.CLOSE, right.e);
      this.last = { left: PRICE, right, up: isUp, crosses: false };
      return { is: 'so', e: line.and(now(up), Array.from({ length: many - 1 }, (_, i) => line.ago(one, i + 1)).reduce(line.and, one)) };
    }
    return { is: 'so', e: now(up), mirror: now(!up) };
  }

  /** Shapes of one or two candles, and what traders call by a name. */
  private shape(): Cond | null {
    return this.attempt(() => {
      const first = this.oneShape();
      if (first === null || first.is !== 'so') return first;
      // "Prints a shooting star or a red candle": both belong to the same verb.
      const other = this.attempt(() =>
        this.has('or(?= (?:a |an )?(?:red|green|bull|bear|hammer|shooting|pin|engulf|inside|doji))')
          ? (this.oneShape() ?? this.streak())
          : null,
      );
      return other === null ? first : { is: 'any', of: [first, other] };
    });
  }
  private oneShape(): Cond | null {
    return this.attempt(() => {
      const [o, h, l, c] = [line.price('open'), line.price('high'), line.price('low'), line.CLOSE] as const;
      const said = (e: Expr, mirror: Expr, how?: string): Cond => {
        if (how !== undefined) this.note(how);
        return { is: 'so', e, mirror };
      };
      this.lead(
        '(?:(?:there is|we get|we see|i see|see|after|on|a|an|the|every|each|any|classic|clear|clean|it|<it>|makes?|has|have|prints?|forms?|shows?|gives|gets|daily|first|first day it|the day it|closes|leaves|get|with|when|is|happens|hits?) )+(?=(?:golden|death|bull|bear|engulf|inside|outside|doji|hammer|shooting|pin|over|higher|lower|macd|gc|dc|green|red|up|down|3|three))',
      );
      const cross = this.take(
        '(golden|death|gc|dc)(?: ?(?:cross(?:over)?|x))?(?= )(?: (?:happens|appears|occurs|forms|shows up|comes|day|signal|prints|on the daily))?(?! \\d)',
      );
      if (cross !== null) {
        const up = need(cross[1]).startsWith('g');
        this.speaksOfDays = true;
        this.note(
          `A ${up ? 'golden' : 'death'} cross is read the usual way: the average of 50 candles crosses ${up ? 'above' : 'below'} the average of 200.`,
        );
        return this.keep({ left: this.average('sma', '50'), right: this.average('sma', '200'), up, crosses: true });
      }
      const engulf = this.take(
        '(?:(bullish|green|bull|up)|(bearish|red|bear|down)) (?:engulf(?:ing|s|er|ed)?|eng)(?: (?:candle|pattern|bar))?',
      );
      if (engulf !== null) {
        const before = (e: Expr): Expr => line.ago(e, 1);
        const le = (a: Expr, b: Expr): Expr => ({ op: '<=', a, b });
        const bull = line.and(line.and(line.below(before(c), before(o)), line.above(c, o)), line.and(le(o, before(c)), le(before(o), c)));
        const bear = line.and(line.and(line.above(before(c), before(o)), line.below(c, o)), line.and(le(before(c), o), le(c, before(o))));
        const isBull = (engulf[1] ?? '') !== '';
        const how =
          'An engulfing candle is read the usual way: its body covers the whole body of the candle before, which went the other way.';
        return isBull ? said(bull, bear, how) : said(bear, bull, how);
      }
      const outside = this.take(
        '(?:(bullish|green|bull|up)|(bearish|red|bear|down)) outside (?:candle|bar|day)|outside (?:(bullish|green|bull|up)|(bearish|red|bear|down)) (?:candle|bar|day)|outside (?:candle|bar|day)',
      );
      if (outside !== null) {
        const wide = line.and(line.above(h, line.ago(h, 1)), line.below(l, line.ago(l, 1)));
        const [bull, bear] = [line.and(wide, line.above(c, o)), line.and(wide, line.below(c, o))];
        const how = 'An outside candle has a higher high and a lower low than the candle before.';
        if ((outside[1] ?? '') !== '' || (outside[3] ?? '') !== '') return said(bull, bear, how);
        return (outside[2] ?? '') !== '' || (outside[4] ?? '') !== '' ? said(bear, bull, how) : said(wide, wide, how);
      }
      if (this.has('inside (?:bar|candle|day)')) {
        const inside = line.and(line.below(h, line.ago(h, 1)), line.above(l, line.ago(l, 1)));
        return said(inside, inside, 'An inside candle has a lower high and a higher low than the candle before.');
      }
      const long = (wick: Expr, other: Expr): Expr =>
        line.and({ op: '>=', a: wick, b: line.times(line.BODY, 2) }, line.below(other, line.BODY));
      const [hammer, star] = [long(line.LOWER_WICK, line.UPPER_WICK), long(line.UPPER_WICK, line.LOWER_WICK)];
      const HOW = 'It is read the usual way: one wick is at least twice as long as the body, and the other is shorter than the body.';
      if (this.has('(?:bullish )?(?:hammer|bullish pin ?bar|bullish pin)(?: candle| bar)?'))
        return said(hammer, star, `A hammer has a long lower wick. ${HOW}`);
      if (this.has('(?:shooting star|bearish pin ?bar|bearish pin|inverted hammer)(?: candle| bar)?'))
        return said(star, hammer, `A shooting star has a long upper wick. ${HOW}`);
      const steps = this.take(
        '(?:(?:makes?|prints?|has|after|1st|first) )*<n> (?:(?:consecutive|straight) )*(higher|lower) (high|low)(?: in a row| straight)?(?! of)',
      );
      if (steps !== null && Number(steps[1]) >= 2 && Number(steps[1]) <= 10) {
        const p = steps[3] === 'high' ? h : l;
        const row = (isMore: boolean): Expr => {
          const one = isMore ? line.above(p, line.ago(p, 1)) : line.below(p, line.ago(p, 1));
          return Array.from({ length: Number(steps[1]) - 1 }, (_, i) => line.ago(one, i + 1)).reduce(line.and, one);
        };
        this.stepped = steps[3] === 'high' ? 'high' : 'low';
        return said(
          row(steps[2] === 'higher'),
          row(steps[2] !== 'higher'),
          `${steps[1]} ${need(steps[2])} ${need(steps[3])}s are read candle by candle.`,
        );
      }
      const order = this.take('(?:(?:makes?|prints?|has|a|1st|first) )*(higher|lower) (high|low)(?! of)');
      if (order !== null) {
        if (
          this.stepped !== order[2] &&
          !/candle|bar/.test(
            this.s
              .slice(0, this.at + 12)
              .split(' ')
              .slice(-6)
              .join(' '),
          )
        )
          return this.fail(
            'the lab does not see the swings of a chart, so it cannot tell a higher low or a lower high. Name a level, as "above the low of the last 10 candles"',
          );
        const p = order[2] === 'high' ? h : l;
        const [more, less] = [line.above(p, line.ago(p, 1)), line.below(p, line.ago(p, 1))];
        return order[1] === 'higher' ? said(more, less) : said(less, more);
      }
      const isSaid = /\b(?:closes|close|is|day it) $/.test(this.s.slice(0, this.at));
      const green = this.take(
        `(?:(?:the |that |this )?(?:candle|close|day|bar|it) )?(?:(?:is|closes|close|closing|closed|finishes|ends|turns|prints) )${isSaid ? '*' : '+'}(?:(?:the day|day|in the|a) )*(green|red|up|down|bullish|bearish|higher|lower|positive|negative)(?: (?:candle|on the day|day|close|bar|than it opened))?(?! (?:than|\\d|%|by|to|for|over|through|in))`,
      );
      if (green !== null) {
        // "It turns negative" and "it is bullish" name no candle: what is meant can be a line, a mood or the trade.
        if (
          /up|down|bullish|bearish|positive|negative/.test(need(green[1])) &&
          !/\b(?:candle|close|closes|closed|closing|finishes|ends|day|bar)\b/.test(this.s.slice(0, this.at).split(' ').slice(-7).join(' '))
        )
          return null;
        // "Down on the day" is under where the day began, and "a red day" is a candle of a day.
        if (/ on the day /.test(need(green[0]))) {
          const began: Expr = { day: 'open', ago: 0 };
          const [up, down] = [line.above(c, began), line.below(c, began)];
          return isUp(need(green[1])) ? said(up, down) : said(down, up);
        }
        if (/\bday\b/.test(need(green[0]))) {
          this.speaksOfDays = true;
          if (this.interval !== '1d') this.failDays('to look at each day by itself it needs candles of one day');
        }
        // "Closes lower" is lower than the close before, and "a red candle" lower than its open.
        const than = /higher|lower/.test(need(green[1])) && !/opened/.test(need(green[0])) ? line.ago(c, 1) : o;
        const [up, down] = [line.above(c, than), line.below(c, than)];
        return isUp(need(green[1])) ? said(up, down) : said(down, up);
      }
      return null;
    });
  }

  /** Highs or lows that were read candle by candle. */
  private stepped: 'high' | 'low' | null = null;
  private named2(): Cond | null {
    return this.attempt(() => {
      this.lead(
        '(?:(?:the|a|an|its|when|is|gets?|becomes?|looks?|goes|really|like|there is|we get|on|has|was) )+(?=(?:over|rsi|\\d+ hour rsi|macd|bull|bear|daily|histogram))',
      );
      const sold = this.take(
        `(?:(?:the )?(?:(\\d+ (?:minute|hour)|daily|hourly) )?(?:rsi)(?: (?:\\( )?${N}(?: \\))?)?|<it>)? ?(?:(?:is|gets|becomes|looks|was|goes|enters|hits|in|really|properly|deeply|into|just) )*(oversold|overbought)(?: (?:on|by|in|per) (?:the )?rsi)?(?: (?:territory|zone|level|area))?`,
      );
      if (sold !== null) {
        if (sold[1]) this.isInterval(sold[1]);
        const isOver = sold[3] === 'oversold';
        const v = this.oscillatorNamed(sold[2]);
        this.note(`"${isOver ? 'Oversold' : 'Overbought'}" is read the usual way: the RSI is ${isOver ? 'below 30' : 'above 70'}.`);
        return this.keep({ left: v, right: { e: line.num(isOver ? 30 : 70), is: 'number' }, up: !isOver, crosses: false });
      }
      const PAIR = '(ema|sma|wma|hma|ma|average|moving average|exponential moving average|simple moving average)';
      const JOIN = '(?:/|,|and|x|with|over|crossing|crosses|on|&)';
      const X =
        '(?: (?:line|lines|averages?|golden|bullish|bearish|upward|up))*(?: (cross(?:over|es|ing)?|crossover|crossunder|x))(?: (?:(up|upwards|above|over|bullish|long(?! only| and short))|(down|downwards|below|under|bearish)))?(?: (?:over|system|strategy|happens|signal|trade|trades|entry))*';

      const pair =
        this.take(
          `(?:<n>(?: (candle|day|hour|week))? ${JOIN} <n>(?: (candle|day|hour|week))? ${PAIR}|${PAIR} (?:\\( )?<n> ${JOIN} (?:${PAIR} )?<n>(?: \\))?)${X}(?! (?:<n>|the|its) )`,
        ) ??
        this.take(
          `(?:(?:the|a) )?(?:<n>(?: (candle|day|hour|week))? ${JOIN} <n>(?: (candle|day|hour|week))? ${PAIR}|${PAIR} (?:cross|crossover)(?: of)? (?:\\( )?<n> ${JOIN} (?:${PAIR} )?<n>(?: \\))?)()()()(?= (?:[.,;|)]|to|and|on|when|both|long|strategy))`,
        );
      if (pair !== null) {
        const [a, b] = [need(pair[1] || pair[7]), need(pair[3] || pair[9])];
        const kind = need(pair[5] || pair[6]);
        const unit = pair[4] || pair[2];
        const [quick, late] = Number(a) < Number(b) ? [a, b] : [b, a];
        const said = need(pair[0]);
        const up =
          pair[11] || /\b(bullish|golden|upward|up)\b/.test(said) ? true : pair[12] || /\b(bearish|crossunder)\b/.test(said) ? false : null;
        return this.keep({
          left: this.average(kind, this.length(quick, unit)),
          right: this.average(kind, this.length(late, unit)),
          up,
          crosses: true,
        });
      }
      const [fast, slow, n] = this.usual.macd;
      const [macd, signal, bars]: readonly Value[] = [
        line.macdLine(fast, slow),
        line.macdSignal(fast, slow, n),
        line.macdBars(fast, slow, n),
      ].map((e) => ({ e, is: 'other' as const }));
      const zero: Value = { e: line.num(0), is: 'number' };
      if (!/macd/.test(this.s) || macd === undefined || signal === undefined || bars === undefined) return null;
      const PAR = `(?: \\(? ?\\d+ ?[,/] ?\\d+ ?[,/] ?\\d+(?: \\))?)?`;
      const hist = this.take(
        `<a>(?:macd${PAR} )?histogram (?:(?:goes|flips?|turns?|changes?|is|gets|switch(?:es)?|cross|crosses|moves|ticks|from|negative|red|color|again|back|above|below|zero|green|positive|to|becomes|bars) )*(green|positive|zero|red|negative|above zero|below zero|0)(?= )(?! line)`,
      );
      if (hist !== null) {
        const said = need(hist[0]);
        const up = /(green|positive) $/.test(said)
          ? true
          : /(red|negative) $/.test(said)
            ? false
            : /above/.test(said)
              ? true
              : /below/.test(said)
                ? false
                : null;
        if (up === null) return null;
        return this.keep({ left: bars, right: zero, up, crosses: !/\bis\b/.test(said) });
      }
      const x =
        this.take(
          `<a>(?:(bullish|bull|positive|golden)|(bearish|bear|negative)) macd${PAR}(?: signal)?(?: line)? (?:cross(?:over)?|crossover|x)`,
        ) ??
        this.take(
          `<a>macd${PAR}(?: (?:line|signal|gives|does|makes|prints|a|has|is|turns|flips|goes))* (?:(bullish|bull|up|green|positive|upwards|long)|(bearish|bear|down|red|negative|crossunder|downwards|short))(?: (?:cross(?:over)?|crossover|x|signal))?(?: (?:below|above)(?! (?:0|zero)))?(?= )(?! zero)`,
        ) ??
        this.take(
          `<a>macd${PAR}(?: line)? (?:crosses|cross|crossover|x)(?! (?:(?:back|up|down) )?(?:above|below|over|under|through) (?:the )?(?:0|zero))(?: (?:(up|bullish|over|above|upwards)|(down|bearish|under|below|downwards|crossunder)))?(?: (?:the |its )?signal(?: line)?)?(?= )(?! (?:zero|0))`,
        );
      if (x !== null) {
        this.has('anywhere');
        const said = need(x[0]);
        const up = x[1] ? true : x[2] ? false : null;
        const isCross = /cross|\bx\b/.test(said);
        const turns = isCross || /\b(?:turns|flips|goes|gives|does|makes|prints|signal)\b/.test(said);
        // "MACD is positive" is its line above zero, and "is green" the line above its signal: both stay so, and are no crossing.
        if (!isCross && /\b(?:positive|negative)\b/.test(said) && !/\bsignal\b/.test(said))
          return this.chain(this.keep({ left: macd, right: zero, up, crosses: turns }));
        return this.chain(this.keep({ left: macd, right: signal, up, crosses: turns }));
      }
      const plain = this.take('<a>(?:(bullish|bull)|(bearish|bear)) (?:cross(?:over)?|x|crossover)');
      if (plain !== null && this.last === null) return this.keep({ left: macd, right: signal, up: (plain[1] ?? '') !== '', crosses: true });
      return null;
    });
  }
  private oscillatorNamed(n: string | undefined): Value {
    if (!n) this.note('You named no length for the RSI, so it looks back over the usual 14 candles.');
    return { e: line.over('rsi', line.CLOSE, n || '14'), is: 'percent' };
  }

  /** "RSI at 50", "RSI 70", "stochastic hits 80". */
  private reached(): Cond | null {
    return this.attempt(() => {
      this.lead('(?:(?:at|on|the|when|a|once) )+');
      const left = this.oscillator();
      if (left === null || left.is !== 'percent') return null;
      this.timeframe();
      const got = this.take(
        '(?:(?:is|=|at|hits|reaches|reached|gets|gets to|touches|touch|back|to|back to|goes|goes to|comes|comes to|arrives|arrive|level|of|around|about|crosses|passes|value|or so) )*<n>(?: (?:level|line|mark|again|or so))?(?! (?:%|candle|day|hour|or below|or lower|or less|or above|or higher|or more|,? \\d|usd|and (?:the )?(?:\\d+|below|above)))',
      );
      if (got === null) return null;
      const from = this.side();
      return this.keep({
        left,
        right: { e: line.num(need(got[1])), is: 'number' },
        up: from,
        crosses: from !== null,
        ...(from === null ? { orEqual: true } : {}),
      });
    });
  }
  /** "touches the 50 EMA", "bounces off the lower band", "pulls back to the 21 EMA". */
  private touched(): Cond | null {
    return this.attempt(() => {
      const { value: left, named, it } = this.subject();
      this.timeframe();
      this.lead(
        '(?:(?:it|is|it is|its|price|waiting|for|wait|to|then|will|pull back|pulls back|comes back|comes down|dips|falls|drops|pulls back|and|will|goes|gets|rallies|rises|has|is|waiting|a|on|first|bounces up) )*(?=(?:touch|tag|hit|reach|test|retest|kiss|bounc|reject|into|back|pull|up to|at|to (?:the|its|\\d)))',
      );
      const got = this.take(
        '(?:(?:to|and) )?(?:(?:a|the|first|and|quick|clean) )*(?:(touch(?:es|ed|ing)?|tags?|hits?|reach(?:es|ed)?|tests?|retests?|kiss(?:es)?|gets? (?:back )?(?:up |down )?to|gets? back to|pull(?:s|ing)? ?back(?:s)? (?:to|into|toward|towards|in)|pullback (?:to|into)|comes? (?:back |down |up )?to|comes back into|snaps? back to|returns? to|goes? back to|back (?:to|at)|reverts? to|retrace(?:s|ment)? to|dips? (?:to|into)|into|up to|arrives? (?:at|to)|is at|at|in(?= (?:the )?(?:support|resistance|level|price|0\\.|\\d+(?:\\.\\d+)? usd))|falls? to|drops? to|rises? to|rallies? into|rallies? to|to(?= (?:the|its|\\d))|gets)|(bounc(?:es?|ed|ing)(?: (?:off|from|on|at|up from|up off|of))?|reject(?:s|ed|ion)?(?: (?:at|from|off|by))?|fails at|holds above))(?: (?:the|its|a|of|at|from|off))*(?= )',
      );
      if (got === null) return null;
      const at = this.value();
      if (at === null) return null;
      this.timeframe();
      if (this.sees('%')) return null;
      // "Goes up to 3" comes from below.
      const way = /\b(?:up to|rises? to|rallies? (?:in)?to|up)\b/.test(need(got[0]))
        ? true
        : /\b(?:falls? to|drops? to|dips? (?:in)?to|down|pull\w* ?backs?|retrace\w*)\b/.test(need(got[0]))
          ? false
          : null;
      const from = this.side();
      const bounced = this.has('(?:(?:and|then) )*(?:bounces?|bouncing|holds?)(?: (?:green|off it|up|from it|off|from there|again|back))*');
      // "Comes up to the 50 EMA" is from below, and "falls to" it from above. A "pullback" can be either.
      const said = need(got[0]);
      const came = /\b(?:up to|rises? to|rallies? (?:in)?to)\b/.test(said)
        ? true
        : /\b(?:falls? to|drops? to|down to)\b/.test(said)
          ? false
          : null;
      if (left.is !== 'price' || at.is === 'number' || at.is === 'percent') {
        const who = named && !it ? left : this.meant(at);
        // 2.5 is a price, and nobody waits for an RSI of 2.5.
        const level = 'num' in at.e ? at.e.num : '';
        if (who.is !== 'price' && !named && !it && at.is === 'number' && (!/^\d+$/.test(level) || Number(level) < 10 || Number(level) > 95))
          return this.fail('say what has to reach this number');
        if (who.is === 'price' && at.is === 'number')
          return 'num' in at.e
            ? {
                is: 'at',
                level: at.e.num,
                up: from ?? way,
                soft: /^(?:at|to|back|up to|is at|gets? |goes? back|returns?|comes?)/.test(need(got[0])),
              }
            : null;
        return this.keep({ left: who, right: at, up: from, crosses: from !== null, ...(from === null ? { orEqual: true } : {}) });
      }
      if ('num' in at.e)
        return {
          is: 'at',
          level: at.e.num,
          up: from ?? at.side ?? way,
          soft: /^(?:at|to|back|up to|is at|gets? |goes? back|returns?|comes?)/.test(need(got[0])),
        };
      this.last = { left: PRICE, right: at, up: at.side ?? null, crosses: true };
      const side = from ?? came;
      return {
        is: 'touch',
        at: side === null ? madeBefore(at) : { ...madeBefore(at), side },
        ...(side === null ? {} : { sided: true }),
        bounces: bounced || (got[2] ?? '') !== '',
      };
    });
  }
  /** "200 MA long and short": over it one way, and under it the other. */
  /**
   * "RSI is at its lowest in 20 candles", "volume is the highest of the last 10 candles", "band width at a 50 candle low", "the 20 EMA is at
   * its highest in 50 candles".
   */
  private ownExtreme(): Cond | null {
    return this.attempt(() => {
      const spoken = this.last?.left ?? null;
      // "When RSI is the lowest in 50 candles, ... when it is the highest in 50 candles" is the RSI both times.
      const before = this.last !== null && isExtremeOf(this.last) ? spoken : null;
      const v =
        this.value() ??
        (before !== null && this.has('it(?= (?:is|at|hits|makes|reaches|drops|falls|rises|climbs) )') ? before : null) ??
        // "RSI is below 30 and at its lowest in 20 candles".
        (this.sees('(?:is )?at (?:its|the) (?:highest|lowest)') ? spoken : null);
      if (v === null || 'num' in v.e) return null;
      const isLine = v.is === 'price' && isLineOfPrice(v.e);
      if (v.is === 'price' && !(isLine && this.sees(`(?:is|hits|makes|reaches|sets|${TO})`))) return null;
      const got =
        this.take(
          `(?:(?:is|at|hits|makes|reaches|sets|near|on|a|an|the|its|new|fresh|${TO}) )*<n> (candle|minute|hour|day|week|month) (high|low)(?= (?:[.,;:|)]|and|then|buy|sell|go|long|short|enter|with|stop|while|when))`,
        ) ??
        this.take(
          `(?:(?:is|at|hits|makes|reaches|sets|the|its|${TO}) )*(highest|lowest)(?: (?:level|value|reading|point|it has been))? (?:of|in|over|for|within|since) (?:the )?(?:last |past |previous )?(?:<n>|a) (candle|minute|hour|day|week|month)`,
        );
      if (got === null) return null;
      if (/\bnear\b/.test(need(got[0]))) return this.fail('"near" names no distance. Say "at its lowest of the last 50 candles"');
      const isFirst = /^\d/.test(need(got[1]));
      const [n, unit, which] = isFirst ? [need(got[1]), need(got[2]), need(got[3])] : [got[2] || '1', need(got[3]), need(got[1])];
      const isHigh = which.startsWith('high');
      const length = this.length(n, unit);
      if (length === '1') return this.fail('one candle is always at its own lowest and highest. Say of how many candles');
      const all = line.over(isHigh ? 'highest' : 'lowest', v.e, length);
      // "... sell when it is above 55" speaks of the RSI again, and "price is above it" of the line.
      this.last = isLine
        ? { left: PRICE, right: v, up: isHigh, crosses: false }
        : { left: v, right: { e: all, is: v.is }, up: isHigh, crosses: false };
      return { is: 'so', e: { op: isHigh ? '>=' : '<=', a: v.e, b: all } };
    });
  }
  private flips(): Cond | null {
    return this.attempt(() => {
      this.lead('(?:(?:the|a|on|with|using) )+(?=\\d|ema|sma)');
      const at = this.movingAverage();
      if (at === null) return null;
      const got =
        this.has(
          '(?:flips?|cross(?:es|over)?|strategy|system|trend)(?: (?:strategy|system|cross|flips?))*(?= (?:, )?(?:long and short|both))',
        ) || this.sees('long and short');
      return got ? this.keep({ left: PRICE, right: at, up: null, crosses: true }) : null;
    });
  }
  /** "50 EMA bounce", "lower band touch", "previous day high breakout". */
  private touchedAs(): Cond | null {
    return this.attempt(() => {
      const at = this.value();
      if (at === null || at.is !== 'price' || 'num' in at.e) return null;
      const got = this.take(
        '(?:(touch|tag|test|retest|pullback|pull back|dip|hit)|(bounce|rejection|reject|hold)|(breakout|break|breaks|reclaim|breakdown|loss))(?= (?:[.,;|)]|and|then|buy|sell|long|short|with|on|when|entry|=|trade|strategy|scalp|or|from (?:above|below)))',
      );
      if (got === null) return null;
      const from = this.side();
      if (got[3])
        return this.keep({
          left: PRICE,
          right: at,
          up: /breakdown|loss/.test(got[3]) ? false : got[3] === 'reclaim' ? true : (at.side ?? null),
          crosses: at.side === undefined || 'day' in at.e,
        });
      this.last = { left: PRICE, right: at, up: at.side ?? null, crosses: true };
      return {
        is: 'touch',
        at: from === null ? madeBefore(at) : { ...madeBefore(at), side: from },
        ...(from === null ? {} : { sided: true }),
        bounces: (got[2] ?? '') !== '',
      };
    });
  }
  /** "breaks the 20 day high", "a new 30 day low", "20 bar breakout", "highest close in ten days". */
  private broken(): Cond | null {
    return this.attempt(() => {
      this.lead(
        '(?:(?:there is|we get|on|after|when|if|a|an|the|every|each|first|clean|classic|new|<it>|price|it|makes?|sets?|hits?|prints?|reaches|is|at|buying|buy|with|closes?|that|gets?|puts in|gives|touches|goes to|takes out|at any|any|has|breaks?(?: out of)?|breaking|breaks above|fresh|close|does|that is|trades at|as a|for|then|has a) )+(?=(?:<n>|new|breakout|breakdown|fresh|high|low|daily|day|todays|previous|last|donchian|its|all))',
      );
      const isNew =
        /\b(new|fresh|breaks?|breaking|makes?|hits?|sets?|prints?|reaches|at|on|closes?|takes out|close|is|touches) (?:(?:a|the|its|any|that is) )*$/.test(
          this.s.slice(0, this.at),
        );
      const out = this.take(
        '(?:(?:<n>(?: (candle|day|hour|week|minute|month))? )?(?:(high|low|range|donchian|channel|price) )?(breakout|breakdown|breaks out|break out|breaking out)(?: (?:trade|above|below|over|under|of|to the upside|to the downside|on|from|system))?)(?: (?:the|its|a))?',
      );
      if (out !== null) {
        const [, n = '', unit = '', , what = ''] = out;
        const said = need(out[0]);
        const v = this.value();
        const up =
          what !== 'breakdown' ? (/below|under|downside/.test(said) ? false : /above|over|upside/.test(said) ? true : null) : false;
        if (v !== null && v.is === 'price')
          return this.keep({ left: PRICE, right: v, up: up ?? v.side ?? null, crosses: v.side === undefined });
        const said2 =
          n !== ''
            ? null
            : this.take('(?:the )?(?:(?:previous|last|past) )?<n> (candle|day|hour|week)(?: (?:range|high|low|consolidation(?: range)?))?');
        const [many, of] = said2 === null ? [n, unit] : [need(said2[1]), need(said2[2])];
        if (many === '') return null;
        const length = this.length(many, of);
        const level = (isHigh: boolean): Value => ({
          e: line.ago(line.over(isHigh ? 'highest' : 'lowest', line.price(isHigh ? 'high' : 'low'), length), 1),
          is: 'price',
          side: isHigh,
        });
        const way = (isHigh: boolean): Expr => (isHigh ? line.above(line.CLOSE, level(true).e) : line.below(line.CLOSE, level(false).e));
        this.last = { left: PRICE, right: level(up ?? true), up: up ?? true, crosses: false };
        return what === 'breakdown' || up === false
          ? { is: 'so', e: way(false), mirror: way(true) }
          : { is: 'so', e: way(true), mirror: way(false) };
      }
      const isClose = /\b(?:closes?|closing price) (?:(?:is|at|the|its|a) )*$/.test(this.s.slice(0, this.at));
      const v =
        this.extreme() ?? this.attempt(() => (this.sees('(?:(?:the|its) )*(?:daily|day|todays) (?:high|low)') ? this.before() : null));
      if (v === null || v.side === undefined || !isNew) return null;
      // "The close is the highest in 20 days": the highest close, and not above all wicks.
      if (isClose && 'of' in v.e && 'fn' in v.e.of && /\bclos(?:e|ing price) is the /.test(this.s.slice(0, this.at))) {
        const [, n] = v.e.of.args;
        if (n !== undefined && 'num' in n) {
          const right: Value = { ...v, e: line.ago(line.over(v.side ? 'highest' : 'lowest', line.CLOSE, n.num), 1) };
          return this.keep({ left: PRICE, right, up: v.side, crosses: false });
        }
      }
      return this.further(v, v.side) ?? this.keep({ left: PRICE, right: v, up: v.side, crosses: false });
    });
  }
  /** "Breaks the 20 day high by 1%". */
  private further(right: Value, up: boolean, left: Value = PRICE): Cond | null {
    if (right.is !== 'price' || 'num' in right.e) return null;
    const by = this.take('by (?:(?:at least|more than|over|a|about) )*<n> %(?: or more)?');
    if (by === null) return null;
    const passed = this.keep({ left, right: { ...right, e: line.times(right.e, share(need(by[1]), up)) }, up, crosses: false });
    this.last = { left, right, up, crosses: false, away: true };
    return passed;
  }
  /** "the 50 EMA is rising", "200 EMA sloping up", "rising volume", "high volume". */
  private sloped(): Cond | null {
    return this.attempt(() => {
      const UP =
        '(rising|sloping up|slopes up|trending up|pointing up|going up|slopes upward|sloping upward|upwards|up|increasing|growing|turning up|turns up|rises|expanding|climbing|heading up|turns green|is green|turned green|turning green|slopes higher|ticks up)';
      const DOWN =
        '(falling|sloping down|slopes down|trending down|pointing down|going down|downwards|down|decreasing|shrinking|turning down|turns down|falls|declining|flattening|heading down|turns red|is red|turning red|slopes lower|ticks down)';
      const times =
        this.take('(?:(?:it|when it|on|with) )*(?:(doubles?)|(triples?)) (?:its|the) (?:(?:normal|average|usual|daily) )+volume') ??
        this.take(
          'volume (?:(doubles?)|(triples?)) (?:(?:its|the|from) )*(?:(?:normal|average|usual|daily|volume) )*(?:normal|average|usual)(?: volume)?',
        );
      if (times !== null) {
        this.note('The usual volume is read as its average of 20 candles.');
        return {
          is: 'so',
          e: { op: '>=', a: line.price('volume'), b: line.times(line.over('sma', line.price('volume'), '20'), times[1] ? '2' : '3') },
        };
      }
      if (this.has('(?:with|on) volume(?= [.,;|)])')) return this.bigVolume();
      const than = this.take(
        '(?:(?:with|on|and|the|has|its) )*(?:volume (?:(?:is|was|of|the|candle|entry|breakout) )*(?:(more|higher|bigger|greater|larger|above|over|>)|(less|lower|smaller|below|under|<))(?: than)?|(?:(more|higher|bigger|greater|larger)|(less|lower|smaller)) volume than)(?: (?:the|that of|volume of|on))* (?:previous|last|candle before|one before)(?: (?:candle|one|day|bar))?(?: volume)?',
      );
      if (than !== null) {
        const vol = line.price('volume');
        const isMore = (than[1] ?? '') !== '' || (than[3] ?? '') !== '';
        return { is: 'so', e: (isMore ? line.above : line.below)(vol, line.ago(vol, 1)) };
      }
      const much = this.take(
        '(?:(?:on|with|it|makes|has|does|like|about|at least|over|more than|around) )*<n> times (?:(?:the|its|of|a) )*(?:<n> (?:day|candle) )?(?:(?:average|normal|usual|daily) )+volume',
      );
      if (much !== null) {
        if (!much[2]) this.note('The usual volume is read as its average of 20 candles.');
        const usual = line.over('sma', line.price('volume'), much[2] || '20');
        return { is: 'so', e: { op: '>=', a: line.price('volume'), b: line.times(usual, need(much[1])) } };
      }
      const twice = this.take(
        '(?:on|with|and) (?:(?:about|at least|over|more than|around) )*(?:(double|twice)|(triple)|<n> times) (?:the )?(?:(?:usual|normal|average) )?volume(?= (?:[.,;|)]|and|or|then|buy|sell|go|with))',
      );
      if (twice !== null) {
        this.note('The usual volume is read as its average of 20 candles.');
        const usual = line.over('sma', line.price('volume'), '20');
        return {
          is: 'so',
          e: { op: '>=', a: line.price('volume'), b: line.times(usual, twice[1] ? '2' : twice[2] ? '3' : need(twice[3])) },
        };
      }
      const lead = this.take(
        `(?:(?:on|with|and|there is|a|the) )*(?:(rising|increasing|growing|expanding|more|higher)|(high|big|strong|heavy|decent|good|large|above average|huge|solid|elevated)) volume`,
      );
      const vol = line.price('volume');
      if (lead !== null) {
        if (lead[1]) return { is: 'so', e: line.above(vol, line.ago(vol, 1)) };
        return this.bigVolume();
      }
      // "... cash as soon as it ticks down": the line whose slope was spoken of.
      const again =
        this.slopeOf !== null &&
        this.has('(?:it|they|that)(?= (?:(?:is|starts|begins|to|has|been) )*(?:tick|turn|slop|point|flatten|declin|start|falling|rising))');
      const v = again ? this.slopeOf : this.value();
      if (v === null || 'num' in v.e) return null;
      this.lead('(?:(?:starts|begins) (?:to )?|<be>)');
      if (
        v.is === 'volume' &&
        this.has(
          '(?:(?:much|way|also|is) )*(?:high|big(?! like)|strong|heavy|large|above average|higher than (?:average|normal|usual)|above (?:its |the )?(?:average|normal|usual)|higher(?: then| than) (?:average|the average|normal|usual)|bigger than (?:average|normal|usual)|over average|higher|confirms|spikes?)',
        )
      )
        return this.bigVolume();
      const many =
        v.is === 'volume'
          ? this.take(
              '(?:(?:at least|spikes?|spiking|big|like|is|over|above|more than|>|of) )*(?:<n> times|(double|twice)|(triple))(?: (?:the|than|its|a|of|then|<n> candle|more|bigger|higher))*(?: (?:normal|average|usual|spike|green candle)(?: volume)?)?(?! (?:the )?(?:previous|last))',
            )
          : null;
      if (many !== null) {
        if (!many[4]) this.note('The usual volume is read as its average of 20 candles.');
        return this.keep({
          left: v,
          right: { e: line.times(line.over('sma', vol, many[4] || '20'), many[1] || (many[3] ? '3' : '2')), is: 'volume' },
          up: true,
          crosses: false,
        });
      }
      const way = this.take(
        `(?:${UP}|${DOWN})(?: \\( (?:${UP}|${DOWN}) \\))?(?= (?:[.,;|()]|and|or|then|buy|sell|long|short|while|with|but|when|go|enter|from|again|close|hold|for|cash|sell|exit))`,
      );
      if (way === null) return null;
      const long = this.take(
        'for (?:(?:at least|a|an|the last|full|whole|over|more than) )*(?:<n> )?(?:(?:straight|consecutive|full) )*(candle|day|hour|week)(?: (?:in a row|straight|now))?',
      );
      this.slopeOf = v;
      // "The 20 day average is rising and price dips under it".
      if (v.is === 'price') this.last = { left: PRICE, right: v, up: null, crosses: false };
      const count = long === null ? 1 : Number(this.candles(long[1] || '1', need(long[2])));
      if (count > 60) return this.fail('that is too long to look at each candle by itself');
      const [rises, falls] = [line.above(v.e, line.ago(v.e, 1)), line.below(v.e, line.ago(v.e, 1))];
      const each = (one: Expr): Expr => Array.from({ length: count - 1 }, (_, i) => line.ago(one, i + 1)).reduce(line.and, one);
      const [more, less] = [each(rises), each(falls)];
      return (way[1] ?? '') !== '' ? { is: 'so', e: more, mirror: less } : { is: 'so', e: less, mirror: more };
    });
  }
  private slopeOf: Value | null = null;
  private bigVolume(): Cond {
    this.note('High volume is read as more than its average of 20 candles.');
    const vol = line.price('volume');
    return { is: 'so', e: line.above(vol, line.over('sma', vol, '20')) };
  }
  /** "The whole week was red", "after a green week", "cheaper than last week by 10%". */
  private week(): Cond | null {
    return this.attempt(() => {
      const less = this.take(
        '(?:<it>|it|price)? ?(?:<be>)?(?:(cheaper|lower|less|down)|(higher|more|up))(?: (?:than|from|compared to))+ (?:(?:it|price|was|a|the|its) )*(?:last |previous )?(week|month|day)(?: (?:ago|earlier|price))?(?: (?:by|at least|more than|over|about|around|or so))* <n> %(?: or more)?',
      );
      if (less !== null) {
        const count = Number(this.candles(less[3] === 'week' ? '7' : less[3] === 'month' ? '30' : '1', 'day', true));
        return this.movedOver({ up: (less[2] ?? '') !== '', n: need(less[4]), crosses: false }, count);
      }
      const got =
        this.take(
          '(?:(?:the|whole|entire|last|previous|full|past|that) )+(week|month) (?:was|is|has been|had been|closed|closes|ended|ends|went) (?:in the )?(?:(red|down|negative|lower)|(green|up|positive|higher))',
        ) ??
        this.take(
          '(?:(?:after|it|had|has|has had|is|having|when|follow|following|comes|a|an|the) )*a (?:(?:full|whole|big|really|very) )*(?:(red|down|losing|negative|bad)|(green|up|winning|positive|good)) (week|month)',
        );
      if (got === null) return null;
      const span = /^(week|month)$/.test(need(got[1])) ? need(got[1]) : need(got[3]);
      const isDown = span === got[1] ? (got[2] ?? '') !== '' : (got[1] ?? '') !== '';
      const days = span === 'week' ? '7' : '30';
      this.note(`A ${isDown ? 'red' : 'green'} ${span} is read as a close ${isDown ? 'below' : 'above'} the one ${days} days before.`);
      const e = (up: boolean): Expr => {
        const then = line.ago(line.CLOSE, Number(this.candles(days, 'day', true)));
        return up ? line.above(line.CLOSE, then) : line.below(line.CLOSE, then);
      };
      return { is: 'so', e: e(!isDown), mirror: e(isDown) };
    });
  }
  /** "It closes above the 30 day average and yesterday was below": the close before stood on the other side. */
  private wasBefore(): Cond | null {
    return this.attempt(() => {
      const got = this.take(
        '(?:(?:the|it|a|one) )*(?:previous (?:day|candle|close|one)|(?:day|candle|one) before)(?: (?:close|closed|it|candle|one|was|is|had|been|still|closing))* (?:(below|under)|(above|over))(?: (?:it|that|the line|the average))?',
      );
      const { last } = this;
      if (got === null || last === null) return null;
      const [a, b] = [line.ago(last.left.e, 1), 'num' in last.right.e ? last.right.e : line.ago(last.right.e, 1)];
      return { is: 'so', e: (got[1] ?? '') !== '' ? line.below(a, b) : line.above(a, b) };
    });
  }
  /** "every Monday", "at 14:00 UTC", "on the 1st of the month". Days and hours are those of UTC, and a rule falls when a candle closes. */
  protected clock(): Cond | null {
    return this.attempt(() => {
      const NAMES = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
      const PART = '(?: (morning|open|start|noon|midday|midnight|evening|night|close|end|afternoon))?';
      this.lead(
        '(?:(?:on|every|each|at|by|in|the|it is|its|come|is|all|a|only|late|early|around|just|again|once a week|weekly) )+(?=(?:start|open|opening|beginning|close|end|first|last|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\\d|day|midnight|noon|\\d+(?:st|nd|rd|th)|month))',
      );
      const bell = this.take('(?:(?:at|on|when|every|each|day|daily) )*(ny|london)_(open|close)(?= )');
      if (bell !== null) {
        const [market, when] = [bell[1] === 'ny' ? 'ny' : 'london', bell[2] === 'open' ? 'open' : 'close'] as const;
        if ((bellTimes(market, when).winter * 60_000) % INTERVAL_MS[this.interval] !== 0) {
          this.finer = 15;
          return this.fail(`no candle of ${this.interval} ends when that market ${when}s`);
        }
        this.note(
          `The stock market in ${MARKETS[market].name} ${when}s at ${bellHours(market, when)}. Nothing happens on weekends, and the lab does not know its holidays.`,
        );
        // "At the New York open on Mondays".
        const only = this.take(
          `(?:(?:,|on|every|each|and|if|when|only|just|it is|its|a|the) )*(${NAMES.join('|')})(?! (?:and|or|,) (?:${NAMES.join('|')}))(?= )`,
        );
        const rings = bellRings(market, when);
        if (only === null) return { is: 'so', e: rings };
        return {
          is: 'so',
          e: line.and({ op: '==', a: { clock: 'weekday' }, b: line.num(NAMES.indexOf(need(only[1])) + 1) }, rings),
        };
      }
      const clock = (of: 'minute' | 'weekday' | 'date', n: number): Expr => ({ op: '==', a: { clock: of }, b: line.num(n) });
      const at = (minute: number): Expr => {
        if ((minute * 60_000) % INTERVAL_MS[this.interval] !== 0) {
          this.finer = [60, 15, 5].find((step) => minute % step === 0) ?? 1;
          this.fail(`no candle of ${this.interval} ends at that time`);
        }
        this.note('Days and hours are read in UTC.');
        return clock('minute', minute % 1440);
      };
      const ZONE = `(?:in |by )?(?:${ZONE_NAMES.map((name) => `(${ZONES[name].said})`).join('|')})(?: (?:standard|daylight|local))?(?: time)?`;
      const zoneOf = (): ZoneName | null => {
        const got = this.take(
          `${ZONE}(?= (?:[.,;|)]|and|or|then|if|when|once|on|every|each|with|stop|sl|tp|out|buy|sell|short|long|go|close|cover|exit|get|take|only|for)(?: |$)|$)`,
        );
        return got === null ? null : (ZONE_NAMES[got.slice(1).findIndex((one) => (one ?? '') !== '')] ?? null);
      };
      let zone: ZoneName | null = null;
      const timeOf = (minute: number, weekday: number | null): Expr => {
        if (zone === null) return weekday === null ? at(minute) : line.and(clock('weekday', weekday), at(minute));
        const there = { zone, minute, weekday };
        const { winter, summer } = utcOf(there);
        at(winter.minute);
        if (ZONES[zone].behind < 0 && winter.minute === summer.minute) this.note(`It is ${timeInWords(there)}.`);
        if (weekday === null && (winter.days !== 0 || summer.days !== 0)) this.isOnAnotherDay = true;
        return localTime(there);
      };
      const time = (): number | null => {
        const got =
          this.take(
            '(?:(?:at|around|about|by|,) )*(?:(\\d{1,2}):(\\d\\d)(?::\\d\\d)?(?: ?(am|pm))?|(\\d{1,2}) ?(am|pm)|(midnight|noon|midday))(?: (utc))?',
          ) ??
          this.take('(?:(?:at|around|about|by|,) )*(\\d{1,2})()()()()()(?: (utc))') ??
          // "At 9 London time". A 4 without more could be the afternoon.
          this.take(
            `(?:(?:at|around|about|by|,) )*((?:0|1|2)\\d|8|9)()()()()()(?= (?:in |by )?(?:${ZONE_NAMES.map((name) => ZONES[name].said).join('|')})(?= ))`,
          );
        if (got === null) return null;
        zone = got[7] ? null : zoneOf();
        if (
          zone === null &&
          this.sees(
            '(?:in )?(?:et|est|edt|ny|new york|london|dubai|bali|india|ist|cet|local|my|our|pst|jst|cst|tokyo|berlin|sydney|\\w+ (?:local )?time|time)(?= )',
          )
        )
          return this.fail('the lab does not know that clock. Say the hour in UTC, or name a place, as "8:00 New York time"');
        if (got[6]) return got[6] === 'midnight' ? 0 : 720;
        const [hour, minute] = [Number(got[1] || got[4]), Number(got[2] || 0)];
        const half = got[3] || got[5];
        if (hour > 24 || minute > 59) return null;
        return ((half === 'pm' && hour < 12 ? hour + 12 : half === 'am' && hour === 12 ? 0 : hour) * 60 + minute) % 1440;
      };
      const between = this.take(
        '(?:between|from) (\\d{1,2}):?(\\d\\d)?(?: ?(am|pm))?(?: utc)? (?:and|to|until|;) (\\d{1,2}):?(\\d\\d)?(?: ?(am|pm))?(?: (utc))',
      );
      if (between !== null) {
        const of = (h = '0', m = '', half = ''): number => (Number(h) + (half === 'pm' && Number(h) < 12 ? 12 : 0)) * 60 + Number(m || 0);
        const [from, to] = [of(between[1], between[2], between[3]), of(between[4], between[5], between[6])];
        if (from >= to) return this.fail('say the hours of one day, from the earlier to the later');
        const now: Expr = { clock: 'minute' };
        this.note('Days and hours are read in UTC.');
        return { is: 'so', e: line.and({ op: '>=', a: now, b: line.num(from) }, { op: '<', a: now, b: line.num(to) }) };
      }
      const first = this.take(
        '(?:start|open|opening|beginning|first (?:hour|candle|minute)|close|end|last (?:hour|candle)) of (?=(?:(?:the|every|each|same|that) )*(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|day|month|week))',
        '',
      );
      this.lead('(?:(?:the|every|each) )+');
      const day = this.take(`(${NAMES.join('|')})${PART}(?! (?:and|or|,) (?:${NAMES.join('|')}))`);
      const isLate = (part: string): boolean => /^(evening|night|close|end|last|afternoon)/.test(part);
      if (day !== null) {
        const part = first === null ? need(day[2]) : need(first[0]);
        // "On Monday at the New York open".
        if (first === null && part === '' && this.sees('(?:(?:,|at|on|and|when) )*(?:ny|london)_(?:open|close)(?= )')) {
          this.lead('(?:(?:,|at|on|and|when) )+(?=ny_|london_)');
          const rings = this.clock();
          return rings?.is !== 'so' ? null : { is: 'so', e: line.and(clock('weekday', NAMES.indexOf(need(day[1])) + 1), rings.e) };
        }
        const hour = time();
        this.has('utc');
        const n = NAMES.indexOf(need(day[1])) + 1;
        if (hour !== null) return { is: 'so', e: timeOf(hour, n) };
        if (/^(noon|midday)/.test(part)) return { is: 'so', e: line.and(clock('weekday', n), at(720)) };
        // "Friday afternoon" is no midnight. On candles of a day they named themselves there is no other time.
        const itsHour =
          this.named.has('1d') || /\b(?:daily|1 day|day) (?:candle|chart|time ?frame)/.test(this.s)
            ? undefined
            : { morning: 8, afternoon: 15, evening: 20 }[part];
        if (itsHour !== undefined) {
          const said = need(day[0]).trim();
          this.note(
            `${said[0]?.toUpperCase() ?? ''}${said.slice(1)} is read as ${String(itsHour).padStart(2, '0')}:00 UTC. Name the hour if you mean another.`,
          );
          return { is: 'so', e: line.and(clock('weekday', n), at(itsHour * 60)) };
        }
        const late = isLate(part);
        this.note(
          `${need(day[0])
            .trim()
            .replace(/^./, (x) => x.toUpperCase())} is read as the ${late ? 'end' : 'start'} of that day, at 00:00 UTC.`,
        );
        return { is: 'so', e: line.and(clock('weekday', late ? (n % 7) + 1 : n), at(0)) };
      }
      const month =
        this.take(
          '(?:(1st|first(?: day)?|<n>(?:st|nd|rd|th)?)(?: day)?(?: of (?:(?:the|every|each|a|next) )*month)|(?:first|1st) of (?:the|every|each) month|month start)',
        ) ??
        (first === null
          ? this.take(
              '(\\d{1,2})(?:st|nd|rd|th)(?: of (?:(?:the|every|each) )*month|(?= (?:[.,;:|)]|and|or|at|then|buy|sell|go|long|short|close|exit|with|stop|when|if)))',
            )
          : this.take('month()'));
      if (month !== null) {
        const isEnd = first !== null && isLate(need(first[0]));
        const n = Number(/\d+/.exec(need(month[0]))?.[0] ?? '1');
        if (n < 1 || n > 28) return this.fail('say a day from the 1st to the 28th, which every month has');
        const hour = time();
        if (zone !== null) return this.fail('say the hour of a date in UTC');
        this.note(
          isEnd ? 'The end of a month is the start of the next one, at 00:00 UTC.' : 'That day is read as its start, at 00:00 UTC.',
        );
        return { is: 'so', e: line.and(clock('date', n), at(hour ?? 0)) };
      }
      if (first !== null) {
        if (!this.has('(?:(?:same|that|utc|trading) )*day(?: utc)?')) return null;
        return { is: 'so', e: at(0) };
      }
      const hour = time();
      if (hour === null) return null;
      this.lead('(?:(?:every|each) day|daily|sharp) (?=.)');
      return { is: 'so', e: timeOf(hour, null) };
    });
  }
  /** "cross back", "when it crosses back down", "opposite cross", "bearish cross", "vice versa". */
  private crossedBack(): Cond | null {
    return this.attempt(() => {
      const { last } = this;
      const got =
        this.take(
          '(?:(?:the|a|an|on|it|they|price|when|its|macd|line|lines) )*(?:(?:crosses|cross|crossing|goes|flips|turns|crossover|breaks) back(?: (?:(up|over|above)|(down|under|below)))?(?: (?:again|the other way))?|(?:the )?(?:opposite|reverse|opposing)(?: (?:cross|crossover|signal|direction|happens|way|side|one))?(?: (?:happens|down|occurs))?|(?:crosses|cross|goes|flips) (?:the other way|the opposite way|the opposite direction|again|in the other direction|opposite)|cross (?:up|down) again)(?= (?:[.,;|)]|and|or|then|sell|exit|close|cover|get|buy|with|stop|to|on))',
        ) ??
        this.take(
          '(?:(?:the|a|an|on) )*(?:(bullish|bull|golden)|(bearish|bear|death)) (?:cross(?:over)?|x|crossover)(?: (?:anywhere|happens|down))?',
        );
      const same2 =
        got ??
        (last?.crosses === true
          ? this.take(
              '(?:it |they |the lines )?(?:(crosses? up|crossover|crosses? over|crosses? above)|(crosses? down|crossunder|crosses? under|crosses? below))(?= (?:[.,;|)]|and|or|then|sell|exit|close|cover|get|buy|with|stop))',
            )
          : null);
      if (same2 === null) return null;
      return { is: 'back', up: same2[1] ? true : same2[2] ? false : null };
    });
  }

  /** "the 4 hour candle", "a daily close": the candles of the test, said beside a condition. */
  private frame(): void {
    const got =
      this.take(
        '(?:(?:the|a|an|any|each|every|this|on|in|one|its|of) )*(\\d+ (?:minute|hour)|daily|hourly|1 day)(?= (?:candle|close|closes|closing|chart|price|coin_|it|bar|timeframe))',
      ) ?? this.take('(?:the )?<coin> (\\d+ (?:minute|hour)|daily|hourly|1 day)(?= (?:candle |bar )?(?:close|closes|price) )');
    if (got !== null) this.isInterval(need(got[1]));
  }
  /** "Buy if it drops 3% and then rises 1%": a second step of the way in, and no target. */
  stepByStep(lead: string): void {
    const isStep = this.sees(
      `${lead}(?:(?:<it>|it|price|when|starts to|is|goes) )*(?:rises|rise|bounces|jumps|climbs|recovers|goes up|gains|rallies|up|falls|drops|dips|pulls back|goes down|loses|down)(?: back)?(?: up| down)?(?: by)? <n> %(?= (?:[.,;|)]|again|from|stop|with|and (?!(?:i |then |we )*(?:sell|exit|close|take|get out|cover))))`,
    );
    if (isStep)
      throw new Doubt(
        '',
        'the lab does not follow a price step by step, first one way and then the other. Say one of the two, with its time, and "sell at +5%" for a target',
      );
  }
  /** "Drops 3% and then turns green": the green candle comes later, and the price is still down then. */
  stays(first: Cond, next: Cond): Cond {
    if (first.is === 'move' && next.is === 'so' && same(next.e, first.up ? RED : GREEN)) {
      this.note(`You did not say in what time it ${first.up ? 'rises' : 'falls'} by ${first.n}%, so the lab looks at 24 hours.`);
      return this.movedOver({ up: first.up, n: first.n, crosses: false }, Number(this.candles('24', 'hour', true)));
    }
    if (first.is !== 'compared' || next.is !== 'so' || !first.c.crosses || first.c.up === null || !same(first.c.left.e, line.CLOSE))
      return first;
    const isMove = 'op' in first.c.right.e && 'ago' in first.c.right.e.a;
    return isMove && same(next.e, first.c.up ? RED : GREEN) ? { is: 'compared', c: { ...first.c, crosses: false } } : first;
  }
  /** "The MACD histogram turns positive, sell when it turns negative": the line that was named, and no candle. */
  private turnedAgain(): Cond | null {
    const { last } = this;
    if (last === null || last.left.is === 'price' || last.left.is === 'volume' || last.left.is === 'percent') return null;
    return this.attempt(() => {
      const got = this.take(
        '(?:(?:it|they|the|bars|then|when|<it>) )*(turns?|goes|flips?|gets|is|becomes|crosses)(?: back)?(?: to)? (?:(red|negative)|(green|positive))(?: again)?(?! (?:candle|day|bar|close))',
      );
      if (got === null) return null;
      const isSign = /positive|negative/.test(need(got[0]));
      const isZero = 'num' in last.right.e && last.right.e.num === '0';
      if (!isSign && !isZero && last.right.is !== 'other') return null;
      const right: Value = isSign ? { e: line.num(0), is: 'number' } : last.right;
      return this.keep({ left: last.left, right, up: (got[3] ?? '') !== '', crosses: got[1] !== 'is' });
    });
  }
  /** "The RSI is between 30 and 40 and rising": the line, and which way it goes. */
  private andRising(): Cond | null {
    const { last } = this;
    if (last === null || last.left.is === 'price' || last.left.is === 'volume' || 'num' in last.left.e) return null;
    return this.attempt(() => {
      const got = this.take(
        '(?:(?:it|its|is|it is|still|now) )*(?:(rising|increasing|climbing|growing|going up|pointing up)|(falling|decreasing|dropping|fading|declining|going down|pointing down))(?= (?:[.,;:|)]|and|or|then|buy|sell|go|long|short|enter|with|stop|while|when))',
      );
      if (got === null) return null;
      return this.goesUp(last.left.e, (got[1] ?? '') !== '');
    });
  }
  private goesUp(e: Expr, up: boolean): Cond {
    const [rises, falls] = [line.above(e, line.ago(e, 1)), line.below(e, line.ago(e, 1))];
    return up ? { is: 'so', e: rises, mirror: falls } : { is: 'so', e: falls, mirror: rises };
  }
  /** "Hits 0 and turns up": it was there at the close before, and has turned since. */
  private andTurns(made: Cond): Cond | null {
    const { last } = this;
    if (made.is !== 'compared' || last === null || last.left.is === 'price' || last.left.is === 'volume') return null;
    return this.attempt(() => {
      const got = this.take(
        '(?:, )?(?:and|then|but)(?: (?:then|it|starts|begins|to|back))* (?:turns?|turning|hooks?|curls?|ticks?) (?:back )?(?:(up|upwards?|higher)|(down|downwards?|lower))(?= (?:[.,;:|)]|and|or|then|buy|sell|go|long|short|enter|with|stop|while|when))',
      );
      if (got === null) return null;
      const up = (got[1] ?? '') !== '';
      // A line from 0 to 100 that stood at its end and turns can only leave it: that is the same as crossing it.
      if (last.left.is === 'percent' && 'num' in last.right.e && last.right.e.num === (up ? '0' : '100'))
        return this.keep({ left: last.left, right: last.right, up, crosses: true });
      return { is: 'inTurn', first: made, second: this.goesUp(last.left.e, up) };
    });
  }
  /** "The RSI turns up from below 30". */
  private turnsFrom(): Cond | null {
    return this.attempt(() => {
      const left = this.value();
      if (left === null || left.is === 'price' || left.is === 'volume' || 'num' in left.e) return null;
      const got = this.take(
        '(?:turns?|turning|hooks?|curls?|ticks?) (?:back )?(?:(up|upwards?|higher)|(down|downwards?|lower)) (?:(?:from|while|when|and|it|is|at) )*(?:(below|under)|(above|over)) <n>',
      );
      if (got === null) return null;
      const at = this.keep({ left, right: { e: line.num(need(got[5])), is: 'number' }, up: (got[4] ?? '') !== '', crosses: false });
      return { is: 'inTurn', first: at, second: this.goesUp(left.e, (got[1] ?? '') !== '') };
    });
  }
  /** One condition. What takes the most words is what was meant. */
  one(): Cond | null {
    return this.attempt(() => {
      this.frame();
      const flipped = this.turnedAgain();
      if (flipped !== null) return flipped;
      // "The Hull average turns green, long; turns red, short": the line again, and no candle.
      if (
        this.slopeOf !== null &&
        this.sees('(?:(?:it|they|then|and) )*(?:turns?|flips?|goes|gets) (?:back )?(?:red|green)(?! (?:candle|day|bar))')
      ) {
        this.lead('(?:(?:it|they|then|and) )+(?=(?:turn|flip|goes|gets))');
        const way = need(this.take('(?:turns?|flips?|goes|gets) (?:back )?(red|green)'))[1] === 'green';
        const { e } = this.slopeOf;
        const [rises, falls] = [line.above(e, line.ago(e, 1)), line.below(e, line.ago(e, 1))];
        return way ? { is: 'so', e: rises, mirror: falls } : { is: 'so', e: falls, mirror: rises };
      }
      return this.inBrackets() ?? this.best();
    });
  }
  /** Brackets around a whole rule. A remark in brackets is none. */
  private inBrackets(): Cond | null {
    if (this.depth > 8) return this.fail('there are too many brackets in each other here');
    this.depth += 1;
    try {
      return this.attempt(() => {
        if (!this.has('\\((?: (?:when|if|the|both|either))*(?= )')) return null;
        const cond = this.group();
        if (cond === null || !this.has('\\)')) return null;
        this.closed.add(cond);
        return cond;
      });
    } finally {
      this.depth -= 1;
    }
  }
  private depth = 0;
  /** What stood in brackets: there "and" and "or" belong together as written. */
  private readonly closed = new Set<Cond>();
  private best(): Cond | null {
    // "It hasn't dropped more than 5% this week".
    const no = this.attempt(() => {
      if (
        !this.lead(
          '(?:(?:<it>|it|price) )?(?:hasnt|has not|havent|didnt|did not) (?=(?:(?:dropped|fallen|gone down|lost|risen|gained|gone up|moved up|jumped|pumped|dumped) ))',
        )
      )
        return null;
      const cond = this.moved();
      return cond === null || cond.is !== 'compared' ? null : cond;
    });
    if (no !== null && no.is === 'compared') return { is: 'not', of: { is: 'compared', c: { ...no.c, crosses: false } } };
    const from = this.at;
    const ways: readonly (() => Cond | null)[] = [
      // First, because the first of two that read as far is taken: the others know only the price's highest and lowest.
      () => this.ownExtreme(),
      () => this.between(),
      () => this.reached(),
      () => this.trendLine(),
      () => this.shape(),
      () => this.named2(),
      () => this.apart(),
      () => this.moved(),
      () => this.movedInMoney(),
      () => this.crossedBack(),
      () => this.streak(),
      () => this.week(),
      () => this.wasBefore(),
      () => this.clock(),
      () => this.touched(),
      () => this.touchedAs(),
      () => this.flips(),
      () => this.turnsFrom(),
      () => this.broken(),
      () => this.sloped(),
      () => this.gained(),
      () => this.anatomy(),
      () => this.near(),
      () => this.compared(),
      () => this.levelFirst(),
      () => this.weekly(),
      () => this.times3(),
      () => this.sweep(),
      () => this.recovered(),
      () => this.colours(),
    ];
    let best: { readonly end: number; readonly way: () => Cond | null } | null = null;
    let why: Unclear | null = null;
    for (const way of ways) {
      const { last, lastOfPrice, speaksOfDays, slopeOf } = this;
      const [notes, named] = [this.notes.length, [...this.named]];
      let end = -1;
      try {
        if (way() !== null) end = this.at;
      } catch (error) {
        if (!(error instanceof Unclear)) throw error;
        // What is refused goes first where nothing reads further.
        why ??= error;
        if (speaksOfDays !== this.speaksOfDays) this.daysAnyway = true;
      }
      this.at = from;
      this.last = last;
      this.lastOfPrice = lastOfPrice;
      this.slopeOf = slopeOf;
      this.speaksOfDays = speaksOfDays;
      this.notes.length = notes;
      this.named.clear();
      for (const one of named) this.named.add(one);
      if (end > (best?.end ?? from)) best = { end, way };
    }
    if (best === null) {
      if (why !== null) throw why;
      return null;
    }
    const cond = best.way();
    if (cond !== null) {
      const after = this.afterSome();
      if (after !== null) return { is: 'all', of: [cond, after] };
      const back = this.candlesBack(cond);
      if (back !== null) return back;
      const row = this.inARow(cond);
      if (row !== null) return row;
    }
    this.hadBeen = null;
    this.trailing();
    const had: Cond | null = this.hadBeen;
    return cond === null || had === null ? cond : { is: 'all', of: [cond, had] };
  }
  /** "Back above 35 after dipping below 30": the other level was reached before, not long ago. */
  private hadBeen: Cond | null = null;
  private wasBeyond(last: Compared): Cond | null {
    const got = this.take(
      '(?:, )?(?:after|following|having) (?:(?:it|a|the|has|had|having|been|being|was|dipping|dropping|falling|going|dipped|dropped|fell|gone|rising|spiking|climbing|first|dip|drop|spike|move|get|getting|into|in|oversold|overbought|territory|zone|area) )*(?:(below|under|beneath)|(above|over)) <n>(?= (?:[.,;:|)]|and|then|buy|sell|go|long|short|enter|with|stop))',
    );
    if (got === null || last.up === null || ((got[1] ?? '') !== '') !== last.up) return null;
    const level = need(got[3]);
    if (!('num' in last.right.e) || (last.up ? Number(level) > Number(last.right.e.num) : Number(level) < Number(last.right.e.num)))
      return null;
    this.note('The first of the two has to have happened within the last 10 candles.');
    const best = last.up ? line.over('lowest', last.left.e, '10') : line.over('highest', last.left.e, '10');
    return { is: 'so', e: last.up ? line.below(best, line.num(level)) : line.above(best, line.num(level)) };
  }
  /** "Closes below the 20 SMA two days in a row". */
  private inARow(cond: Cond): Cond | null {
    if (cond.is !== 'compared' || cond.c.up === null) return null;
    const { c } = cond;
    const before = this.s.slice(0, this.at);
    return this.attempt(() => {
      const got = this.take(
        '(?:for )?(?:(?:at least|the) )*<n> (?:(?:straight|consecutive) )*(candle|closes?|day|hour|times?)(?: (in a row|straight|running|consecutively|one after another|back to back))?',
      );
      const lasts = /\b(?:stays?|remains?|keeps?|stayed|staying|has been|been) (?:\S+ ){2,6}$/.test(before);
      if (got === null || (!/straight|consecutive/.test(need(got[0])) && !got[3] && !lasts)) return null;
      if (c.crosses) return this.fail('a line is crossed once, and not several times in a row. Say "closes above it 2 days in a row"');
      const unit = /^(?:clos|time)/.test(need(got[2])) ? 'candle' : need(got[2]);
      if (unit === 'day' && this.interval !== '1d') {
        return this.failDays('to look at each day by itself it needs candles of one day');
      }
      // Four hours above a line are as many closes as fit into them.
      const many = Number(this.candles(need(got[1]), unit));
      if (!Number.isInteger(many) || many < 2 || many > 60) return this.fail('say how many in a row, from 2 to 60');
      const one: Expr = { op: c.up === true ? (c.orEqual ? '>=' : '>') : c.orEqual ? '<=' : '<', a: c.left.e, b: c.right.e };
      const row = { a: c.left.e, b: c.right.e, up: c.up === true, many };
      return { is: 'so', e: Array.from({ length: many - 1 }, (_, i) => line.ago(one, i + 1)).reduce(line.and, one), row };
    });
  }
  /** "The RSI was below 30 one candle earlier": the same rule, looked at so many candles ago. */
  private candlesBack(cond: Cond): Cond | null {
    if (cond.is !== 'compared' || cond.c.up === null) return null;
    const { left, right, up, crosses, orEqual } = cond.c;
    // "Above the 50 EMA 3 candles ago" can be the average of then, or all of it.
    if (!('num' in right.e)) return null;
    return this.attempt(() => {
      const got = this.take(
        '(?:<n>|one|a|the) candles? (?:earlier|ago|before)(?= (?:[.,;:|)]|and|then|buy|sell|go|long|short|enter|with|stop))',
      );
      if (got === null) return null;
      const n = Number(got[1] || '1');
      if (n < 1 || n > 60) return this.fail('say how many candles before, from 1 to 60');
      const e: Expr = crosses
        ? { fn: up ? 'crossover' : 'crossunder', args: [left.e, right.e] }
        : { op: up ? (orEqual ? '>=' : '>') : orEqual ? '<=' : '<', a: left.e, b: right.e };
      return { is: 'so', e: line.ago(e, n) };
    });
  }
  /** "Reclaims the 21 EMA after at least a week below": the closes before it were all on the other side. */
  private afterSome(): Cond | null {
    const { last } = this;
    if (last === null || last.up === null || last.away === true) return null;
    return this.attempt(() => {
      const got = this.take(
        '(?:(?:,|and) )?(?:after|following|having spent) (?:(?:at least|a|being|spending|about|the|full|last|more than) )*(?:<n> )?(?:(?:straight|consecutive|full) )*(candle|closes?|day|hour|week)(?: (?:in a row|straight|or more))?(?: (?:spent|of being|closing|closed))? (?:(below|under|beneath)|(above|over))(?: (?:it|that|the line|the average))?',
      );
      const turned =
        got === null
          ? this.take(
              '(?:(?:,|and) )?(?:after|following) (?:(?:it|has|had|having|been|being|spending|staying|closing|was|trading) )*(?:(below|under|beneath)|(above|over))(?: (?:it|that|the line|the average))? for (?:(?:at least|a|about|the|full|last|more than|over) )*(?:<n> )?(?:(?:straight|consecutive|full) )*(candle|closes?|day|hour|week)(?: (?:in a row|straight|or more))?',
            )
          : null;
      const [, wide = '', of = '', isUnder = ''] = got ?? (turned === null ? [] : ['', turned[3] ?? '', turned[4] ?? '', turned[1] ?? '']);
      if ((got === null && turned === null) || (isUnder !== '') === !last.up) return null;
      const unit = of.startsWith('clos') ? 'candle' : of;
      const many = Number(this.candles(wide || '1', unit));
      if (many > 60) return this.fail('that is too long to look at each candle by itself');
      const one = last.up === true ? line.below(last.left.e, last.right.e) : line.above(last.left.e, last.right.e);
      return { is: 'so', e: Array.from({ length: many - 1 }, (_, i) => line.ago(one, i + 2)).reduce(line.and, line.ago(one, 1)) };
    });
  }
  /** Words of days in what could not be read: then it is read once more on candles of a day. */
  daysAnyway = false;
  /** What may hang on a condition without changing it: every rule here waits for the close. */
  private trailing(): void {
    const { last } = this;
    if (last?.crosses === true && last.up !== null) {
      // "Closes back above it after being below": a cross says so already.
      const was = this.attempt(() => {
        const got = this.take(
          '(?:after|having) (?:(?:a|the|being|been|it was|it|trading|dipping|poking|quick|sweep|sweeping|dip|poke|wick|move|close|closing|going|spending time|was) )*(?:(below|under)|(above|over))(?: (?:it|that|the line|there|the average))?(?= (?:[.,;:|)]|and|then|buy|sell|go|long|short|enter|with|i|stop|open|we))',
        );
        return got === null || ((got[2] ?? '') !== '') === last.up ? null : true;
      });
      if (was === true) return;
    }
    if (last?.crosses === true && last.up !== null && 'num' in last.right.e) {
      const was = this.attempt(() => this.wasBeyond(last));
      if (was !== null) this.hadBeen = was;
    }
    this.take(
      '(?:on|at|by|upon|after|confirmed (?:on|by|at)|and wait for|wait for) (?:(?:the|a|an|that|its|candle|daily|closed) )*(?:close|candle close|closing|closed candle|closing basis|close basis)(?: price)?(?: of (?:the|that) candle)?(?= (?:[.,;:|)]|and|or|then|buy|sell|go|long|short|enter|with|i|stop|exit|open|we|=))|(?:again|though|already|right now|as well|too|first|for once|itself|at all)(?= (?:[.,;:|)]|and|or|then|buy|sell|go|long|short|enter|with|i|stop|exit|open|we))',
    );
  }
  protected get behindOrder(): boolean {
    return false;
  }
  /** "Bollinger bands (20, 2):" only names the settings, which are looked for in the whole text. */
  declared(): boolean {
    // Right behind an order it is where that happens: "sell at the middle band".
    if (this.behindOrder) return false;
    const isLine = this.attempt(() => {
      if (
        !this.lead('(?:(?:with|using|use|the|a|my|idea|is|i|on|based on|take|on the|strategy) )+(?=.)') &&
        this.at > 0 &&
        !/[.,;:|] $/.test(this.s.slice(0, this.at))
      )
        return null;
      const right = this.value();
      if (right === null || right.is !== 'price' || 'num' in right.e || !this.sees('[:.;|]')) return null;
      this.last = { left: PRICE, right, up: null, crosses: true };
      return true;
    });
    if (isLine === true) return true;
    const from = this.at;
    const isNamed = this.has(
      '(?:(?:using|with|use|the|a|on|my|i|for) )*(?:bollinger(?: bands?)?|macd|stochastic|keltner(?: channels?)?|donchian(?: channels?)?|rsi|adx|atr|ichimoku)(?: (?:strategy|system|settings?|breakout|reversion|bounce|flip|trade|channel|cloud))*(?: (?:\\( )?\\d+(?:\\.\\d+)?(?: ?[,/] ?\\d+(?:\\.\\d+)?(?: atr| std)?)*(?: \\))?)?(?: (?:strategy|system|settings?|breakout|flip))*(?= (?:[.:,;|]|buy |sell |long |short ))',
    );
    // "I use the stochastic. Under 20 I buy": then the numbers behind it are its own.
    if (isNamed && this.last === null) {
      const to = this.at;
      this.at = from;
      const notes = this.notes.length;
      this.lead('(?:(?:using|with|use|the|a|on|my|i|for) )+(?=(?:rsi|stochastic))');
      const left = this.oscillator();
      if (left !== null && left.is === 'percent') this.last = { left, right: { e: line.num(50), is: 'number' }, up: null, crosses: false };
      else this.notes.length = notes;
      this.at = to;
    }
    return isNamed;
  }
  /** "Makes a new 10 day low and closes green": the low is new, and the close is spoken of by itself. */
  private reachedNew(c: Cond): Cond {
    if (c.is !== 'compared' || c.c.crosses || c.c.right.side === undefined || c.c.up !== c.c.right.side || !same(c.c.left.e, line.CLOSE))
      return c;
    if (!('of' in c.c.right.e) || !/\b(?:new|fresh|makes?|hits?|sets?|prints?)\b/.test(this.s.slice(0, this.at))) return c;
    return { is: 'compared', c: { ...c.c, left: { e: line.price(c.c.up ? 'high' : 'low'), is: 'price' } } };
  }
  /** "Drops below 30 and then closes back above it": the second is the moment, and the first came before it. */
  turnedBack(first: Cond, second: Cond): Cond | null {
    if (first.is !== 'compared' || second.is !== 'compared') return null;
    const [a, b] = [first.c, second.c];
    if (!same(a.left.e, b.left.e) || a.up === null || b.up === null || a.up === b.up || !b.crosses) return null;
    const back: Cond = { is: 'compared', c: { ...b, crosses: true } };
    if (same(a.right.e, b.right.e)) return back;
    if (!('num' in a.right.e) && !('neg' in a.right.e)) return null;
    this.note('The first of the two has to have happened within the last 10 candles.');
    const best: Expr = a.up ? line.over('highest', a.left.e, '10') : line.over('lowest', a.left.e, '10');
    return { is: 'all', of: [back, { is: 'so', e: a.up ? line.above(best, a.right.e) : line.below(best, a.right.e) }] };
  }
  /** "I win 5%", "profit reaches 10%", "it doubles", "in profit by 3%". */
  private gained(): Cond | null {
    return this.attempt(() => {
      const WHO = '(?:(?:the|my|its|it|is|it is|i|we|am|im|i am|we are|a|price|trade|position|with|at|for|in|once|total|<it>) )*';
      const NEAR = '(?: (?:is|of|at|reaches|reach|reached|hits|hit|by|more than|over|about|like|=|a|gets to|to))*';
      const wins = this.take(
        `${WHO}(?:win|wins|won|make|makes|made|earn|earned|gain|gained|profit|profits|in profit|get|got|have)${NEAR} (?:plus )?<n> %(?: (?:profit|gain|in profit|up|or more|on it))*(?! (?:in|over|within|below|above|under|of|green|red|move|candle))`,
      );
      if (wins !== null && /win|won|earn|gain|profit|makes|(?:\bi|we) (?:make|made|get|got|have)/.test(need(wins[0])))
        return { is: 'gain', n: need(wins[1]), wins: true };
      if (wins !== null) return null;
      const loses = this.take(
        `${WHO}(?:i lose|we lose|loss|in loss|losing|i am losing|im losing)${NEAR} (?:minus )?<n> %(?: (?:loss|or more|on it))*(?! (?:in|over|within|below|above|under|of))`,
      );
      if (loses !== null) return { is: 'gain', n: need(loses[1]), wins: false };
      const turned = this.take(
        '(?:<it>|it|i|my money|the price|price|position)? ?(?:(doubles?|doubled)|(triples?|tripled)|(halves|halved))(?: (?:in value|in price|my money|from there|from here|up))*(?= [.,;|)?!]| or| and| then)',
      );
      if (turned === null) return null;
      return turned[3] ? { is: 'gain', n: '50', wins: false } : { is: 'gain', n: turned[1] ? '100' : '200', wins: true };
    });
  }
  /** "closes in the top 10% of its range", "a long lower wick". */
  private anatomy(): Cond | null {
    return this.attempt(() => {
      const [h, l, c] = [line.price('high'), line.price('low'), line.CLOSE] as const;
      this.lead(
        '(?:(?:<it>|it|and|the|a|candle|day|daily|that|this|when|which|with) )+(?=(?:clos|finish|end|has|have|leav|long|big|huge|super|lower|upper))',
      );
      const area = this.take(
        '(?:(?:<it>|it|is|it is|trades?|trading|sits|closes?|gets?|falls?|drops?|rises?|to|in|into|within|at|near|the) )*(?:(top|upper|highest)|(bottom|lower|lowest)) (?:<n> %|(half|third|quarter))(?: part)? of (?:(?:its|the|a) )*(?:(?:last|past|previous) )?<n> (candle|hour|day|week|month) (?:(?:trading|price|high low) )?range',
      );
      if (area !== null) {
        const percent = area[3] || (area[4] === 'half' ? '50' : area[4] === 'quarter' ? '25' : null);
        if (percent === null || Number(percent) >= 100)
          return this.fail('say the part in percent, as "in the bottom 30% of its 20 day range"');
        const n = this.length(need(area[5]), need(area[6]));
        const [top, low] = [line.over('highest', h, n), line.over('lowest', l, n)];
        const size = line.times(line.minus(top, low), share(percent, true).replace(/^1/, '0'));
        const [high, under]: readonly [Expr, Expr] = [
          { op: '>=', a: c, b: line.minus(top, size) },
          { op: '<=', a: c, b: line.plus(low, size) },
        ];
        return (area[1] ?? '') !== '' ? { is: 'so', e: high, mirror: under } : { is: 'so', e: under, mirror: high };
      }
      const part = this.take(
        '(?:closes?|closing|closed|finishes|finishing|ends) (?:in|within|at) (?:the )?(?:(top|upper|highest)|(bottom|lower|lowest)) (?:<n> %|(half|third|quarter))(?: part)? of (?:(?:its|the|that|day|days|daily|candle|own|total|whole|entire) )*range',
      );
      if (part !== null) {
        // The range of a day is that of a candle only where the candles are days.
        if (/\b(?:day|days|daily) (?:own |total |whole |entire )*range$/.test(need(part[0]).trim()) && this.interval !== '1d') {
          return this.failDays('to look at the range of a day it needs candles of one day');
        }
        const share100 = part[3] || (part[4] === 'half' ? '50' : part[4] === 'quarter' ? '25' : null);
        if (share100 === null) return this.fail('say the part in percent, as "in the top 30% of its range"');
        const size = line.times(line.minus(h, l), share(share100, true).replace(/^1/, '0'));
        const at = Number(share100) >= 100 ? null : size;
        if (at === null) return null;
        const [high, low]: readonly [Expr, Expr] = [
          { op: '>=', a: c, b: line.minus(h, at) },
          { op: '<=', a: c, b: line.plus(l, at) },
        ];
        return (part[1] ?? '') !== '' ? { is: 'so', e: high, mirror: low } : { is: 'so', e: low, mirror: high };
      }
      const wick = this.take(
        '(?:(?:has|have|leaves|leave|with|prints|a|an|the) )*(?:(?:super|very|really) )*(?:(?:long|big|huge|large) )?(lower|upper|bottom|top) (?:wick|shadow|tail)(?: (?:\\( )?(?:(?:is|of|at least|more than|>=|>|that is|lower wick|upper wick) )*(?:<n> times|(twice)) (?:(?:the|its|of|as long as|longer than|size) )*(?:body|candle body|real body)(?: size)?(?: \\))?)?',
      );
      if (wick === null) return null;
      const by = wick[2] || (wick[3] ? '2' : '');
      if (by === '' && !/\b(?:long|big|huge|large) (?:lower|upper|bottom|top)/.test(need(wick[0]))) return null;
      if (by === '') this.note('A long wick is read as one of at least twice the body of the candle.');
      const lower: Expr = { op: '>=', a: line.LOWER_WICK, b: line.times(line.BODY, by || '2') };
      const upper: Expr = { op: '>=', a: line.UPPER_WICK, b: line.times(line.BODY, by || '2') };
      return /lower|bottom/.test(need(wick[1])) ? { is: 'so', e: lower, mirror: upper } : { is: 'so', e: upper, mirror: lower };
    });
  }
  /** "3 closes in a row above the upper band", "closes above 3500 for 2 straight days", "3 green candles that each close above it". */
  private times3(): Cond | null {
    return this.attempt(() => {
      this.lead('(?:(?:<it>|it|on|after|the|when|has|have|had|makes?|gets?|prints?|there are|if|at) )+(?=\\d)');
      const got =
        this.take(
          '<n>(?:st|nd|rd|th)? (?:(?:consecutive|straight|full|separate) )*(?:candle |hourly |daily )?(?:close|closes|candle|bar|day|hour)(?: (?:in a row|straight|running|consecutively))?(?: (?:that |which )?(?:close|closes|closing|closed|finish|finishing))?(?: fully| completely)? (?:(above|over)|(below|under|beneath)|(outside)) ',
          '',
        ) ??
        this.take(
          'closes? <n> (?:straight |consecutive )?(?:times|day|candle|hour)(?: in a row| straight)? (?:(above|over)|(below|under|beneath)|(outside)) ',
          '',
        );
      if (got === null) return null;
      const many = Number(got[1]);
      const right = this.value();
      if (right === null || !Number.isInteger(many) || many < 2 || many > 30) return null;
      this.has('in a row|straight|running');
      const isUp = got[2] ? true : got[3] ? false : (right.side ?? null);
      if (isUp === null) return this.fail('say above or below what');
      if (/ (?:day|daily) /.test(need(got[0])) && this.interval !== '1d') {
        return this.failDays('to look at each day by itself it needs candles of one day');
      }
      const left = right.is === 'price' ? PRICE : this.meant(right);
      const all = (up: boolean, of: Expr): Expr => {
        const one = up ? line.above(left.e, of) : line.below(left.e, of);
        return Array.from({ length: many - 1 }, (_, i) => line.ago(one, i + 1)).reduce(line.and, one);
      };
      this.last = { left, right, up: isUp, crosses: false };
      return { is: 'so', e: all(isUp, right.e) };
    });
  }
  /** "Takes out yesterday's low and closes back above it", in one candle. */
  private sweep(): Cond | null {
    return this.attempt(() => {
      this.lead(
        '(?:(?:<it>|it|when|if|a|an|the|on|after|price|candle|bar|wick|that|any) )+(?=(?:tak|swe|wick|pok|spik|goes|dip|drop|fall|break|slip|trades|pierc|shoot))',
      );
      const got = this.take(
        '(?:(?:dips|dip|drops|drop|trades|goes|falls|breaks|slips|trades) (?:below|under)(?= (?:yester|(?:the )?(?:previous|last|prior) (?:day|candle)))|takes? out|took out|sweeps?|swept|sweeping|wicks?(?: (?:through|below|above|under|over|past))?|pokes?(?: (?:through|below|above|under|over|out of))|spikes? (?:through|below|above|under|over)|pierces?|(?:candle |wick )(?:goes|dips|trades|shoots) (?:below|above|under|over)) ',
        '',
      );
      if (got === null) return null;
      const right = this.value() ?? this.lastOf();
      if (right === null || right.is !== 'price' || right.side === undefined) return null;
      const back = this.take(
        '(?:(?:,|and|but|then) )*(?:(?:(?:candle |it |bar )?(?:closes?|closing|closed|finishes|ends|comes|gets|goes|is) )?back (?:(above|over)|(below|under)|(inside))(?: (?:it|that|the (?:level|line|low|high|range)))?|(reclaims?|recovers?)(?: (?:it|that|the level))?)(?= )(?! (?:\\d|the|its))',
      );
      if (back === null) return null;
      const isLow = !right.side;
      if ((isLow && back[2]) || (!isLow && (back[1] || back[4]))) return null;
      this.note('Both are looked at in one candle: it goes past that price and closes on the other side of it.');
      const [low, high] = [line.price('low'), line.price('high')];
      this.last = { left: PRICE, right, up: isLow, crosses: true };
      const e = (level: Expr, isUp: boolean): Expr =>
        isUp
          ? line.and(line.below(low, level), line.above(line.CLOSE, level))
          : line.and(line.above(high, level), line.below(line.CLOSE, level));
      return { is: 'so', e: e(right.e, isLow) };
    });
  }
  /** "the last bar's low". */
  private lastOf(): Value | null {
    const got = this.take('(?:the )?(?:last|previous) (?:candle|bar) (high|low)');
    return got === null ? null : { e: line.ago(line.price(got[1] === 'high' ? 'high' : 'low'), 1), is: 'price', side: got[1] === 'high' };
  }
  /** Where the price came from in the move that was named: "until it is back where it was", "when it gets half of it back". */
  private cameFrom: { readonly e: Expr; readonly up: boolean } | null = null;
  private recovered(): Cond | null {
    return this.attempt(() => {
      const { cameFrom } = this;
      if (cameFrom === null) return null;
      const LEAD = '(?:(?:it|its|it is|is|price|has|have|when|once|until|the|gets?|goes|comes?|<it>|if) )*';
      const half = this.take(
        `${LEAD}(?:(?:recovers?|recovered|gets? back|retraces?|gives? back|gave back|erases?|makes? back|made back|back|won back|bounces?)(?: (?:up|by))? (?:half|50 %)|half (?:of )?(?:(?:the|that|its) )?(?:drop|move|pump|dump|fall|way|rise) (?:is )?(?:back|recovered|erased|gone))(?: (?:of|the|that|its|drop|move|pump|dump|fall|rise|way|back|it|loss|from|there))*`,
      );
      const full =
        half ??
        this.take(
          `${LEAD}(?:recovers?|recovered|returns?|goes|gets?|comes?|back|is)(?: (?:back|all the way|fully|up|down))*(?: (?:to|at))?(?: (?:(?:the )?(?:price|level|value) (?:it (?:was|had)|from before|before|where it (?:was|started))|where it (?:was|started|fell from|dropped from|came from|began)|there|even|what it was))(?: (?:at|before|the|drop|dump|move|pump|fall|it|dropped|fell|that|happened|started|again|from))*`,
        );
      if (full === null) return null;
      const from = half === null ? cameFrom.e : line.by(line.plus(cameFrom.e, line.CLOSE), line.num(2));
      this.note(
        half === null
          ? 'Back where it was means the price before that move.'
          : 'Half of it back is half the way from the price at the entry to the price before that move.',
      );
      return { is: 'so', e: { op: cameFrom.up ? '<=' : '>=', a: line.CLOSE, b: { atEntry: from } } };
    });
  }
  /** What a MACD histogram does in colours: "from dark red to light red", "starts shrinking", "goes back red". */
  private colours(): Cond | null {
    return this.attempt(() => {
      if (!/histogram/.test(this.s)) return null;
      const [fast, slow, n] = this.usual.macd;
      const bars = line.macdBars(fast, slow, n);
      const [zero, was, before] = [line.num(0), line.ago(bars, 1), line.ago(bars, 2)];
      const HIST = '(?:(?:the|when|if|its|it|on|a|macd|and) )*(?:histogram|it|they|bars)?(?: ?(?:is|are))? ?';
      const [up, down]: readonly [Expr, Expr] = [
        line.and(line.above(bars, was), { op: '<=', a: was, b: before }),
        line.and(line.below(bars, was), { op: '>=', a: was, b: before }),
      ];
      const shade = this.take(
        `${HIST}(?:(?:goes|going|turns|turning|flips|changes|changing|switches|from) )*(?:(dark red to (?:light red|pink))|(dark green to light green|light green to dark green))`,
      );
      if (shade !== null) {
        this.note(
          'Dark red to light red means the bars are below zero and begin to rise, and with green the bars are above zero and begin to fall.',
        );
        return shade[1]
          ? { is: 'so', e: line.and(line.below(bars, zero), up), mirror: line.and(line.above(bars, zero), down) }
          : { is: 'so', e: line.and(line.above(bars, zero), down), mirror: line.and(line.below(bars, zero), up) };
      }
      const less = this.take(
        `${HIST}(?:(?:starts?|starting|begins?|beginning|to) )*(?:shrinks?|shrinking|fades?|fading|weakens?|weakening|gets smaller|getting smaller|losing strength)`,
      );
      if (less !== null) {
        this.note('Shrinking means the bars of the histogram get shorter for the first time, on the side of zero they are on.');
        return { is: 'so', e: line.or(line.and(line.above(bars, zero), down), line.and(line.below(bars, zero), up)) };
      }
      const back =
        this.last !== null && same(this.last.left.e, bars)
          ? this.take(
              '(?:(?:it|when|the|if|histogram|bars|is) )*(?:goes|turns|flips|gets|is|changes)(?: back)?(?: to)? (?:(red|negative)|(green|positive))(?: again)?',
            )
          : null;
      return back === null
        ? null
        : this.keep({ left: { e: bars, is: 'other' }, right: { e: zero, is: 'number' }, up: (back[2] ?? '') !== '', crosses: true });
    });
  }
  /** "within 1% of the 20 EMA". */
  private near(): Cond | null {
    return this.attempt(() => {
      const { last } = this;
      const gap = this.take(
        '(?:the )?(?:gap|distance|difference|spread)(?: (?:to it|between them))?(?: (?:is|gets|shrinks|closes|drops|narrows|falls|to|under|below|only|at|less than|down|just|<))+ <n> %(?: or less)?',
      );
      if (gap !== null) {
        if (last === null || last.right.is !== 'price' || last.away !== true || last.up === null) return null;
        const away = line.times(last.right.e, share(need(gap[1]), last.up));
        return { is: 'so', e: { op: last.up ? '<=' : '>=', a: line.CLOSE, b: away } };
      }
      this.subject();
      this.lead('<be>');
      this.lead('(?:(?:gets|get|comes|come|is|back|trades|closes) )+(?=(?:back )?within)');
      const got = this.take('(?:back )?within <n> % (?:of|from)');
      if (got === null) return null;
      const right = this.value();
      if (right === null || right.is !== 'price') return null;
      const away: Expr = { fn: 'abs', args: [line.minus(line.CLOSE, right.e)] };
      this.last = { left: PRICE, right, up: null, crosses: false };
      return { is: 'so', e: { op: '<=', a: away, b: line.times(right.e, share(need(got[1]), true).replace(/^1/, '0')) } };
    });
  }
  /** Two rules about the same line, as "the RSI is below 30 or above 70". */
  private speakAlike(a: Cond, b: Cond): boolean {
    if (a.is === 'compared' && b.is === 'compared') return a.c.left.is !== 'price' && same(a.c.left.e, b.c.left.e);
    return a.is === 'so' && b.is === 'so' && SHAPED.test(JSON.stringify(a.e)) && SHAPED.test(JSON.stringify(b.e));
  }
  /** Conditions joined by "and" and "or". */
  group(): Cond | null {
    const first = this.one();
    if (first === null) return null;
    let made: Cond = first;
    for (;;) {
      this.stepByStep('(?:, )?(?:and )?then ');
      const before: Cond = made;
      const turn: Cond | null = this.attempt((): Cond | null => {
        const follows = this.take(
          '(?:, |; )?(?:and )?(?:then )?(?:the |on the )?(?:next|following) (?:(\\d+ (?:minute|hour)) )?(?:candle|day|one)(?= (?:is|closes|close|also|then|gets|goes|breaks|opens))',
        );
        const then = follows !== null;
        if (follows !== null && (follows[1] ?? '') !== '') this.isInterval(need(follows[1]));
        const after =
          !then &&
          this.has(
            '(?:, )?(?:right |directly |just |immediately )?after(?: (?:a|the|at least|being))*(?= (?:\\d|red|green|oversold|overbought))',
          );
        if (!then && !after) return null;
        const cond = this.one();
        if (cond === null) return null;
        return then ? { is: 'inTurn' as const, first: before, second: cond } : { is: 'inTurn' as const, first: cond, second: before };
      });
      const turned2: Cond | null = turn ?? this.andTurns(made);
      if (turned2 !== null) {
        made = turned2;
        continue;
      }
      // "A red candle closes below the 20 EMA" is one candle that does both.
      if (
        made.is === 'so' &&
        /\b(?:(?:red|green|bullish|bearish|engulfing|doji) (?:candle|bar|one)|hammer|shooting star|pin bar|engulfing|doji|outside (?:candle|bar|day)) $/.test(
          this.s.slice(0, this.at),
        )
      ) {
        const does: Cond | null = this.attempt(() => {
          this.lead(
            '(?:that |which )?(?:(?:forms?|prints?|appears?|shows up|happens|occurs|is|comes) )+(?=(?:right |just )?(?:above|below|over|under|at|on|near) (?:the |its |a |\\d))',
          );
          this.lead('(?:that |which )(?=(?:closes|closing|close|closed|ends|finishes|is|breaks|touches) )');
          return this.sees('(?:(?:closes|closing|close|closed|ends|finishes) )?(?:back )?(?:above|below|over|under|outside|inside)') ||
            this.sees('at (?:the |its |a )*(?:\\d+ (?:day|candle|hour|week)|previous|lower|upper|middle|ema|sma|vwap)') ||
            this.sees('(?:touches|breaks) ')
            ? this.one()
            : null;
        });
        if (does !== null) {
          made = { is: 'all', of: [made, does] };
          continue;
        }
      }
      const next: { readonly isOr: boolean; readonly cond: Cond; readonly isLoose: boolean } | null = this.attempt(() => {
        const join =
          this.take(
            '(?:, )?(?:(and also|and then only if|and only if|but only if|but only when|only if|only when|and if|and when|as long as|while also|while|provided|with|and|but|plus|when|given that|but also|and also when|if|in a|whilst|and while|at the same time as|/)|(or if|or when|or|or once|or as soon as|and/or))(?: (?:when|if|the|still|also|only|that|its))*(?= )',
          ) ??
          this.take('()(?=(?:above|below|over|under|with|while) (?:the |its |\\d|zero|vwap|ema|sma|ma))', '') ??
          (this.sees(
            'on (?:(?:about|at least|over|more than|around) )*(?:double|twice|triple|<n> times) (?:the )?(?:(?:usual|normal|average) )?volume',
          )
            ? ['', 'on', '']
            : null) ??
          this.take('(,)(?! (?:sell|exit|buy|then|go|short|long|stop|take))');
        if (join === null || this.sees('(?:close|closing) (?:it|at|out|all|half|when|if|on|after|the (?:trade|position)|my|everything)'))
          return null;
        const isClosing = (join[2] ?? '') === '' && this.sees('(?:then )?(?:<it> |it )?clos(?:es|e|ed|ing)');
        if (isClosing) made = this.reachedNew(made);
        const cond = this.andRising() ?? this.one();
        const isLoose =
          /^(?:, )?or (?:if|when|once|as soon as)\b/.test(need(join[0])) ||
          (cond !== null && /^(?:held|gain|move|fromTop|back)$/.test(cond.is));
        return cond === null ? null : { isOr: (join[2] ?? '') !== '', cond, isLoose };
      });
      if (next === null) return made;
      const lastOf: Cond = made.is === 'all' ? need(made.of.at(-1)) : made;
      const turned: Cond | null = next.isOr ? null : this.turnedBack(lastOf, next.cond);
      if (turned !== null) {
        made = made.is === 'all' ? { is: 'all', of: [...made.of.slice(0, -1), turned] } : turned;
        continue;
      }
      const kind = next.isOr ? 'any' : 'all';
      if (made.is === 'all' && kind === 'any' && !this.closed.has(made) && !next.isLoose) {
        // "A and the RSI below 30 or above 70": the two that speak of one line belong together.
        if (!this.speakAlike(lastOf, next.cond))
          return this.fail('with "and" and "or" in one rule it is not clear what belongs together. Say it in two sentences');
        made = { is: 'all', of: [...made.of.slice(0, -1), { is: 'any', of: [lastOf, next.cond] }] };
        continue;
      }
      if (
        (made.is === 'all' || made.is === 'any') &&
        made.is !== kind &&
        made.of.length > 1 &&
        !this.closed.has(made) &&
        !(made.is === 'all' && kind === 'any')
      )
        return this.fail('with "and" and "or" in one rule it is not clear what belongs together. Say it in two sentences');
      made = made.is === kind ? { is: kind, of: [...made.of, next.cond] } : { is: kind, of: [made, next.cond] };
    }
  }
}

const PART = ['close', 'open', 'high', 'low'] as const;
/** The shape of one candle: its close beside its open. */
const SHAPED = /\{"price":"close"\},"b":\{"price":"open"\}/;
/** The averages of prices inside a line, as in "5% below the 50 day average". */
function averagesIn(e: Expr | undefined): Expr[] {
  if (e === undefined) return [];
  if ('fn' in e && /^(sma|ema|wma)$/.test(e.fn)) return [e];
  return 'op' in e && e.op === '*' ? averagesIn(e.a) : [];
}
const isUp = (word: string): boolean => /^(green|up|bullish|positive|white|higher|winning)/.test(word);
const spanOf = (word: string): string =>
  /^(closes?|ones|bar|candle)$/.test(word) ? 'candle' : word === 'session' ? 'day' : word === 'daily candle' ? 'day' : word;
const lengthIn = (e: Expr): string | null => ('fn' in e && e.args[1] !== undefined && 'num' in e.args[1] ? e.args[1].num : null);
/** 5 percent down is 0.95 times. */
export function share(n: string, up: boolean): string {
  const [whole = '0', part = ''] = n.split('.');
  const digits = part.length + 2;
  const all = 10n ** BigInt(digits);
  const moved = up ? all + BigInt(whole + part) : all - BigInt(whole + part);
  const text = moved.toString().padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`.replace(/\.?0+$/, '');
}
