import { MONEY_EACH_TIME, sameThing, settingFirst } from './talk/shorthand.js';
import { SCALE, div, formatAmount, parseAmount } from '@intafaced/money-math';
import type { Expr, Interval, PriceSeries, Problem, Rules, Settings } from '@intafaced/strategy-lab-contract';
import { INTERVAL_MS, MAX_LENGTH, intervalSchema } from '@intafaced/strategy-lab-contract';
import { INTERVAL_WORDS } from '../format/read-back.js';
import { HUNDRED, need } from '../fx.js';
import { CoinNames, unmarked } from './coins.js';
import { asTheyWrote, type Reads } from './quote.js';
import { spelled } from './spelling.js';

/**
 * A fixed English for strategies. Every word has to be used by a rule below or be on the short list of words that carry no meaning here.
 * What is left over is refused by name: the lab never guesses what somebody meant.
 */

export interface FromWords {
  readonly rules: Rules | null;
  readonly settings: Settings;
  readonly problems: Problem[];
  readonly notes: Problem[];
  /** It cannot be read on candles this short, but it may be on candles of one day. */
  readonly needsDays: boolean;
}

export interface Word {
  readonly text: string;
  readonly line: number;
}

/** Said by people, meaning nothing at the start of a sentence or between an action and its "when". Never skipped right after a condition. */
export const EMPTY: ReadonlySet<string> = new Set(
  'a an the i want bot test backtest try optional to would like please my me it is that this trade trades trading position positions order orders with using use on at in of for from by and then when whenever if chart charts candle candles bar bars timeframe perp perps market per each every just strategy idea new go goes be there will some but id ill lets we wanna gonna going can could you should ok okay so well scalp swing basically simply actually thanks'.split(
    ' ',
  ),
);

const UNIT_MS: Record<string, number> = {
  minute: 60_000,
  min: 60_000,
  m: 60_000,
  hour: 3_600_000,
  h: 3_600_000,
  day: 86_400_000,
  d: 86_400_000,
  week: 604_800_000,
  w: 604_800_000,
  month: 2_592_000_000,
  daily: 86_400_000,
  hourly: 3_600_000,
  weekly: 604_800_000,
};
const DAY_MS = 86_400_000;
const one = (word: string): string => word.replace(/^(minute|min|hour|day|week|month|candle|bar|period|dollar|percent)s$/, '$1');
/** Spoken numbers, only before something that is counted: "two" in "the two averages" stays a word nobody knows. */
const SPOKEN = 'two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const spoken = (word: string): string =>
  word === 'one' ? '1' : String(SPOKEN.includes(word) ? SPOKEN.indexOf(word) + 2 : (TENS.indexOf(word) + 2) * 10);
/** What a person says and nobody writes: "twenty five", "two hundred", "sixty thousand", "half a percent". */
const spokenNumbers = (line: string): string =>
  line
    .replace(new RegExp(`\\b(${TENS.join('|')})[ -](one|${SPOKEN.slice(0, 8).join('|')})\\b`, 'g'), (_, tens: string, ones: string) =>
      String(Number(spoken(tens)) + Number(spoken(ones))),
    )
    .replace(new RegExp(`\\b(a|one|${SPOKEN.slice(0, 8).join('|')}) hundred\\b`, 'g'), (_, n: string) => `${n === 'a' ? '1' : spoken(n)}00`)
    .replace(new RegExp(`\\b(${[...SPOKEN, ...TENS].join('|')})(?= (?:thousand|grand)\\b)`, 'g'), spoken)
    .replace(/(\d+(?:\.\d{1,6})?) (?:thousand|grand)\b/g, (_, n: string) => formatAmount(parseAmount(n) * 1_000n))
    .replace(/\bhalf a percent\b/g, '0.5 percent')
    .replace(/\b(\d+|one|two|three|four|five) and a half (?=percent)/g, (_, n: string) => `${/\d/.test(n) ? n : spoken(n)}.5 `)
    .replace(new RegExp(`(?<=\\b(?:above|below|under|over|hits|reaches|at|rsi) )(${[...SPOKEN, ...TENS].join('|')})\\b`, 'g'), spoken);
const COUNTED = 'percent|minutes?|hours?|days?|weeks?|months?|candles?|bars?|times|green|red|straight|consecutive';

class NotUnderstood extends Error {
  readonly needsDays: boolean = false;
  constructor(
    readonly line: number,
    readonly words: string,
    message: string,
  ) {
    super(message);
  }
  /** The words are all that follows from this one on. Null: they name exactly what is meant. */
  from: number | null = null;
  startingAt(from: number): this {
    this.from = from;
    return this;
  }
}
/** Longer than any phrase. Somebody who pastes a page gets its beginning back. */
const MOST_QUOTED = 24;
/** What was meant can be read on day candles, and nobody named another length. */
class NeedsDays extends NotUnderstood {
  override readonly needsDays = true;
}

/** A question about the past is the same idea: "what if I bought ...", "how much would I have made buying ...". */
const ASKED =
  /(^|[.?!] )(?:so )?(?:what if|what would (?:happen|have happened) if|how (?:much|well) would (?:i|we|it) (?:have )?(?:made|make|earned|earn|done|do)(?: if| by| with)?|imagine|suppose|lets say) /g;
/** "Fast EMA (9)" names a line, and "the fast EMA" after it means that one. */
function named(line: string, lines: Map<string, string>): string {
  const keep = (name = '', kind = '', n = ''): string => {
    lines.set(`${name} ${kind}`, n);
    return `${n} ${kind === 'average' ? 'moving average' : kind}`;
  };
  return line
    .replace(
      /\b(fast|slow|short|long)(?:er)?(?:[- ]term)? (ema|sma|ma|(?:moving )?average) ?\((\d+)\)/g,
      (...[, name, kind, n]: string[]) => keep(name, kind, n),
    )
    .replace(/\b(\d+)[- ](ema|sma|ma) ?\((fast|slow)\)/g, (...[, n, kind, name]: string[]) => keep(name, kind, n))
    .replace(/\b(fast|slow|short|long)(?:er)?(?:[- ]term)? (ema|sma|ma|(?:moving )?average)\b/g, (all, name: string, kind: string) => {
      const n = lines.get(`${name} ${kind}`);
      return n === undefined ? all : `${n} ${kind === 'average' ? 'moving average' : kind}`;
    });
}

function split(text: string): Word[] {
  const words: Word[] = [];
  const lines = new Map<string, string>();
  const all = settingFirst(sameThing(text));
  all.split('\n').forEach((raw, i) => {
    const line = spokenNumbers(named(raw.replace(/[“”"'’`]/g, '').toLowerCase(), lines).replace(ASKED, '$1'))
      .replace(/&/g, ' and ')
      .replace(/\bentry \((?:long|buy)(?: only)?\)/g, 'buy')
      .replace(/\bentry \(short(?: only)?\)/g, 'short')
      .replace(/\bsell (\S+) short\b/g, 'sell short $1')
      .replace(/\bbuy (?:it|them) back\b/g, 'buy back')
      .replace(/\bthe (?:moment|minute|instant|first time)(?: that)? (?=[a-z])/g, 'when ')
      .replace(/\b(?:i )?(?:never|dont want to|do not want to) lose more than(?= \d)/g, 'stop loss')
      // "wait for ETH to dip 6%, then buy"
      .replace(/\bwait (?:until|till|for when)\b/g, 'when')
      .replace(
        /\bwait for ((?:[a-z0-9]+ ){1,5})to (?=(?:cross|dip|drop|fall|rise|climb|jump|go|come|close|touch|hit|reach|break|be)\b)/g,
        'when $1',
      )
      .replace(/(\d)-(?=(?:ema|sma|ma|rsi)\b)/g, '$1 ')
      .replace(
        new RegExp(`\\b(${SPOKEN.join('|')})-(?=(?:minute|min|hour|day|week|month|bar|candle|period)\\b)`, 'g'),
        (_, n: string) => `${spoken(n)} `,
      )
      .replace(
        /\bcross(?:es)? (up|down) (?=(?:the |its )?(?:ema|sma|ma|\d))/g,
        (_, way: string) => `crosses ${way === 'up' ? 'above' : 'below'} `,
      )
      // "Buying weakness on BTC: buy when ..." begins with a title, and not with an order.
      .replace(/(?<!^\s*(?=\w+ing\b[^.?!:]*:.*\b(?:buy|sell|short|long)\b))\b(?:buying|selling|shorting)\b/g, (word) => word.slice(0, -3))
      .replace(/\bbought\b/g, 'buy')
      .replace(/\bsold\b/g, 'sell')
      .replace(/\bwas\b/g, 'is')
      .replace(/\bsells? off\b/g, 'falls')
      .replace(/\b(double|triple)s (?:compared (?:to|with)|versus|vs|against)\b/g, (_, by: string) =>
        by === 'double' ? 'is twice' : 'is 3 times',
      )
      .replace(/\breclaims\b/g, 'crosses above')
      .replace(/\bloses (?=(?:the|it|its)\b)/g, 'crosses below ')
      .replace(/\b(\d+)\.0+(?![\d.])/g, '$1')
      .replace(/\s*(?:->|=>|→)\s*/g, ' then ')
      .replace(/\b(?:like|about|around|roughly) (?=\d)/g, '')
      .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
      .replace(/%|\bper cent\b|\bpct\b/g, ' percent ')
      // "+3%" and "-2%", but not "5-10%".
      .replace(
        /(?<!(?:percent|\d)\s*)([+-])\s?(\d+(?:\.\d+)?)(?= percent)/g,
        (_, sign: string, n: string) => `${sign === '+' ? 'up' : 'down'} ${n}`,
      )
      .replace(new RegExp(`\\b(${[...SPOKEN, ...TENS].join('|')})\\b(?=\\s+(?:${COUNTED})\\b)|\\bone\\b(?=\\s+percent\\b)`, 'g'), spoken)
      .replace(/(\d+(?:\.\d{1,6})?)k\b/g, (_, n: string) => formatAmount(parseAmount(n) * 1_000n))
      .replace(/(\d)x\b/g, '$1 times')
      .replace(/(\d)\s?hrs?\b/g, '$1 hour')
      .replace(/\b(buy|sell|short|long)( the| this)? token\b/g, '$1 the coin')
      .replace(MONEY_EACH_TIME, '$1per trade')
      .replace(/\b(?:any|each|every)\s?time\b/g, 'whenever')
      .replace(/\bon the day\b/g, 'in a day')
      .replace(/\btp\b/g, 'take profit')
      .replace(/\bsl\b/g, 'stop loss')
      .replace(/\$\s*(\d+(\.\d+)?)/g, ' $1 usd ')
      .replace(/(\d)\s*-\s*(minute|min|hour|day|week|month|bar|candle|period)/g, '$1 $2')
      .replace(/take-profit/g, 'take profit')
      .replace(/stop-loss|stoploss/g, 'stop loss')
      .replace(/cross-?over/g, 'crosses above')
      .replace(/cross-?under/g, 'crosses below')
      .replace(/\b(\d+)(m|min|h|d|w)\b/g, '$1 $2')
      .replace(/\b(sma|ema|rsi|ma)(\d+)\b/g, '$1 $2')
      .replace(/≥/g, '>=')
      .replace(/≤/g, '<=')
      .replace(/[?!]+(?=[\s.]|$)/g, ' . ')
      .replace(/([<>]=?|[()[\]{},;:!?])/g, ' $1 ')
      .replace(/\.(?=\s|$)/g, ' . ');
    for (const part of line.split(/\s+/)) if (part !== '') words.push({ text: part, line: i + 1 });
    words.push({ text: '.', line: i + 1 });
  });
  return words;
}

const isNumber = (word: string | undefined): word is string => word !== undefined && /^\d+(\.\d+)?$/.test(word);

/** Reads words from left to right. A rule either takes all its words or none. */
class Reader {
  at = 0;
  constructor(readonly words: readonly Word[]) {}
  get done(): boolean {
    return this.at >= this.words.length;
  }
  peek(n = 0): string {
    return this.words[this.at + n]?.text ?? '';
  }
  get line(): number {
    return (this.words[this.at] ?? this.words[this.words.length - 1])?.line ?? 1;
  }
  /** Takes the phrase if it is next. `|` separates choices for one word, `?` marks a word that may be missing. */
  take(phrase: string): boolean {
    let at = this.at;
    for (const part of phrase.split(' ')) {
      const maybe = part.endsWith('?');
      const choices = (maybe ? part.slice(0, -1) : part).split('|');
      if (choices.includes(this.words[at]?.text ?? '')) at += 1;
      else if (!maybe) return false;
    }
    if (at === this.at) return false;
    this.at = at;
    return true;
  }
  attempt<T>(work: () => T | null): T | null {
    const from = this.at;
    const got = work();
    if (got === null) this.at = from;
    return got;
  }
  number(): string | null {
    const word = this.peek();
    if (!isNumber(word)) return null;
    this.at += 1;
    return word;
  }
  rest(n = 6): string {
    return unmarked(
      this.words
        .slice(this.at, this.at + n)
        .map((w) => w.text)
        .filter((w) => w !== '.')
        .join(' '),
    );
  }
}

/** How far a price moved, which way, and whether it has to come to stand there or only stand there. */
interface Move {
  readonly n: string;
  readonly up: boolean;
  readonly crosses: boolean;
}
interface Compared {
  readonly left: Expr;
  readonly right: Expr;
  readonly up: boolean;
  readonly crosses: boolean;
  /** "at or above", "at or below" */
  readonly orEqual: boolean;
}
/** What may follow a finished part without a comma or a full stop. Anything else could still have been about that part. */
const GOES_ON = '. , ; and or but ) then with using use on put place set i'.split(' ');
/** Begins something new, also when somebody writes without commas: "when RSI is below 30 sell when RSI is above 70 stop 3%". */
const NEW_PART = 'stop take target profit max maximum sell buy cover exit short'.split(' ');
const STARTS = 'when whenever if once as after while'.split(' ');
const UP =
  'up|rise|rose|climb|jump|pump|surge|rally|gains|gained|rises|risen|climbs|climbed|jumps|jumped|pumps|pumped|surges|surged|rallies|rallied|increase|increases|increased';
const DOWN =
  'down|fall|fell|drop|dip|dump|crash|sink|slide|falls|fallen|drops|dropped|dips|dipped|loses|lost|dumps|dumped|crashes|crashed|sinks|slides|decrease|decreases|decreased';
/** The same moves as a thing: "a 5% drop in a day". */
const A_RISE = 'rise|rises|jump|jumps|pump|pumps|rally|rallies|increase|surge|spike|gain|gains|climbs';
const A_FALL = 'drop|drops|dip|dips|fall|falls|crash|crashes|dump|dumps|decline|pullback|correction|loss|loses';
/** Where nobody says what crosses or stands above, it is what was spoken of last, as with "it". */
const NO_SUBJECT =
  /^(above|below|under|over|crosses|cross|breaks|goes|rises|climbs|falls|drops|rise|fall|drop|go|cross|break|close|hits|reaches|touches|closes|back)$/;
/** What the lab cannot do yet, said in a way that shows what to write instead. */
const NOT_YET: readonly (readonly [RegExp, string])[] = [
  [/^(trailing|trail|trails)$/, 'this trailing stop could not be read. Say it as "3% trailing stop, and a stop of 5%"'],
  [
    /^(risk|risking)$/,
    'say how big each trade is, as "use 20% of my money", or what it risks beside a stop in percent, as "stop 3%, risk 2% per trade"',
  ],
  [
    /^limit$/,
    'the lab trades at the price there is, with the usual costs, and leaves no orders in the book. Say when to buy, as "when it falls to 58000"',
  ],
  [/^(leverage|leveraged|margin|lever)$/, 'the lab tests without leverage: a trade is never bigger than the money there is'],
  [
    /^(dca|averaging|martingale|add|adding|double|half|partial|partially|quarter|third)$/,
    'the lab buys once and sells everything at once, never in parts',
  ],
  [
    /^(until|except|not|dont|doesnt|isnt|never)$/,
    'the lab does not know this kind of "not" or "until". Say what has to be so, as "when the price is above 60000"',
  ],
];
/** What is said of a trade and never of a price. */
const WON = 'recovers|rebounds|bounces|makes|make|made|win|wins|gain';
const FEELING =
  /^(cheap|expensive|low|high|good|bad|strong|weak|bullish|bearish|rising|falling|trending|pumping|dumping|crashing|calm|quiet|volatile)$/;
const CLOCK =
  /^((mon|tues|wednes|thurs|fri|satur|sun)days?|weekends?|weekdays?|mornings?|evenings?|afternoons?|nights?|noon|midnight|am|pm|oclock)$/;

type Action = 'enterLong' | 'exitLong' | 'enterShort' | 'exitShort';

class Parser {
  private readonly r: Reader;
  private interval: Interval | undefined;
  private coin: string | undefined;
  /** The first word that could have been the coin, and what to ask about it. */
  private mayBeCoin: { readonly line: number; readonly word: string; readonly ask: string } | undefined;
  private size: Settings['size'];
  private stop: string | undefined;
  /** After an "and" that has not been followed by anything yet. */
  private hasMore = false;
  private stopIs: 'above' | 'below' | undefined;
  private target: string | undefined;
  private readonly rules = new Map<Action, Expr>();
  private lastEntry: 'enterLong' | 'enterShort' | null = null;
  /** The comparisons of the last entry, for "it crosses below" and "the opposite". */
  private last: Compared[] = [];
  readonly notes: Problem[] = [];
  /** What the condition being read is for. */
  private acting: Action | undefined;
  /** The last condition was joined with "but only if" or "while", which speaks of everything before it. */
  private onlyIf = false;
  /** The left side is the volume, so an average of nothing named is the volume's own. */
  private besideVolume = false;

  /** Where it stopped, for whoever looks for the nearest thing that can be read. */
  get stopped(): Stopped {
    return { at: this.r.at, acting: this.acting, hasNoRule: this.hasNoRule, from: null };
  }
  /** After an action nothing says when. */
  private hasNoRule = false;

  constructor(
    words: readonly Word[],
    private readonly given: Settings,
    private readonly names: CoinNames,
  ) {
    this.r = new Reader(words);
  }

  /** Coin, candles, size, stop and target, wherever they stand, and the words that say them. What else is there does not matter here. */
  parts(): { readonly settings: Settings; readonly said: ReadonlySet<Word> } {
    const { r } = this;
    const said = new Set<Word>();
    try {
      this.findInterval();
    } catch (error) {
      if (!(error instanceof NotUnderstood)) throw error;
    }
    for (r.at = 0; !r.done;) {
      const from = r.at;
      let got = false;
      if (/^risk(ing)?$/.test(r.peek(-1))) {
        // "Risk 1% of my account" is no size.
        r.at += 1;
        continue;
      }
      try {
        // "Down by 100 dollars" is a move and no size.
        const isMove =
          /^(by|to|from|at|above|below|under|over|falls?|drops?|rises?|up|down|loses|gains|than|least|made|make|makes|earn|earned|won|win|lost|lose|reach|reaches|stop|loss|sl|target|profit)$/.test(
            r.peek(-1),
          );
        got = (this.stopOrTarget() ?? (isMove ? null : this.sizeWords()) ?? this.chart() ?? this.market()) === true;
      } catch (error) {
        if (!(error instanceof NotUnderstood)) throw error;
      }
      if (got && r.at > from) for (const word of r.words.slice(from, r.at)) said.add(word);
      else r.at = from + 1;
    }
    return { settings: this.settings(), said };
  }

  /** What cannot be read from this word on, up to where something begins that can: the stop, the size, the coin or the next rule. */
  unread(from: number, understood: ReadonlySet<Word>): readonly Word[] {
    const { words } = this.r;
    const at = (i: number): string => words[i]?.text ?? '.';
    const isEnd = (i: number): boolean => /^[.,;:]$/.test(at(i));
    const isJoint = (i: number): boolean => /^(and|or|but|then|when|whenever|if|while|unless)$/.test(at(i));
    // "Never buy when it falls": all of it is what a "not" speaks of.
    const isNot = [from, from + 1].some((i) => /^(not|never|dont|doesnt|isnt)$/.test(at(i)));
    const afterRun = (i: number): number => {
      let to = i;
      while (to < words.length && understood.has(need(words[to]))) to += 1;
      return to;
    };
    const isSetting = (i: number): boolean => {
      const to = afterRun(i);
      if (to === i) return false;
      const run = words.slice(i, to).map((w) => w.text);
      // "Whales buy SOL like mad" and "a close through $20" are one phrase each, and "whales are buying, $200 per trade" is not.
      if (/^\d\S* (usd|usdc|dollars?)$/.test(run.join(' '))) return /^(per|each|every)$/.test(at(to));
      return run.some((w) => /\d/.test(w)) || (!isNot && (isEnd(to) || isJoint(to)));
    };
    /** What begins well and then goes wrong is still something new. */
    const begins = (i: number, work: () => boolean): boolean => {
      this.r.at = i;
      try {
        return work();
      } catch (error) {
        if (error instanceof NotUnderstood) return true;
        throw error;
      }
    };
    const isRule = (i: number): boolean => begins(i, () => this.peeks(() => this.action()) || this.startsCondition([]));
    /** "The moon is full buy SOL when ..." begins an order without a comma, and "whales buy 5% of supply" doesn't. */
    const isOrder = (i: number): boolean =>
      begins(i, () => {
        if (this.trying(() => this.action()) === null) return false;
        const next = afterRun(this.r.at);
        return isEnd(next) || [...STARTS, 'it', 'with', 'stop'].includes(at(next));
      });
    // "Everyone is short", "whales are buying": where others stand is no order.
    const isState = (i: number): boolean =>
      i > from && /^(is|are|was|were|be|been|being|s|still|already|all|net|heavily|mostly)$/.test(at(i - 1));
    const isNext = (i: number): boolean => !isNot && (isJoint(i) ? isRule(i + 1) : NEW_PART.includes(at(i)) && !isState(i) && isOrder(i));
    let to = isEnd(from) ? from : Math.max(from + 1, afterRun(from));
    while (!isEnd(to) && to - from < MOST_QUOTED && !isSetting(to) && !isNext(to)) to += 1;
    while (to > from + 1 && /^(and|or|but|then|with|on|at|in|for|of|a|an|the|my|use|using|when|if|while)$/.test(at(to - 1))) to -= 1;
    // The reader skips "the" and "my", and takes the "open" of "open interest" and the "4" of "4 hour chart" for itself. They belong to what they stand before.
    let first = from;
    const isSkipped = (i: number): boolean =>
      i >= 0 &&
      !understood.has(need(words[i])) &&
      (/^(a|an|the|my|new|it|this|that|there|is|will|order|chart|market)$/.test(at(i)) ||
        (at(i) === 'open' && at(i + 1) === 'interest') ||
        (isNumber(at(i)) && isSpan(at(i + 1))));
    while (to > from && isSkipped(first - 1)) first -= 1;
    return words.slice(first, to);
  }

  private fail(why: string, words?: string): never {
    if (words !== undefined) throw new NotUnderstood(this.r.line, words, why);
    throw new NotUnderstood(this.r.line, this.r.rest(), why).startingAt(this.r.at);
  }
  /** For what reaches too far back, or speaks of whole days. Where no candle length was named, days are tried then. */
  private failShort(why: string): never {
    throw new (this.interval === undefined ? NeedsDays : NotUnderstood)(this.r.line, this.r.rest(), why).startingAt(this.r.at);
  }
  private failUnknown(): never {
    if (
      this.r
        .rest()
        .split(' ')
        .some((w) => CLOCK.test(w))
    )
      this.fail(
        'the lab cannot place this day or time. Say it as "buy on Monday at 14:00 UTC, sell on Friday at 20:00 UTC", or "only on weekdays"',
      );
    for (const word of [this.r.peek(), this.r.peek(1), this.r.peek(2)]) for (const [is, why] of NOT_YET) if (is.test(word)) this.fail(why);
    return this.fail('the lab does not know these words here');
  }
  /** Said before the yes: what a person left out and everybody means. */
  private filledIn(why: string): void {
    this.notes.push({ line: null, text: '', why });
  }

  run(): { rules: Rules | null; settings: Settings } {
    this.findInterval();
    let failed: unknown;
    try {
      this.title();
      while (!this.r.done) this.next();
    } catch (error) {
      failed = error;
    }
    // Without a coin nothing else in the sentence is certain, so that question comes before all others.
    // With a coin beside the text it is asked only where the reader stopped at that very word.
    const stopsThere = failed instanceof NotUnderstood && this.mayBeCoin !== undefined && failed.words.startsWith(this.mayBeCoin.word);
    if (this.coin === undefined && this.mayBeCoin !== undefined && (this.given.coin === undefined || stopsThere))
      throw new NotUnderstood(this.mayBeCoin.line, this.mayBeCoin.word, this.mayBeCoin.ask);
    if (failed !== undefined) throw failed;
    const wrong = this.stopIs === 'above' ? 'enterLong' : this.stopIs === 'below' ? 'enterShort' : undefined;
    if (wrong && this.rules.has(wrong))
      this.fail(
        `a stop ${this.stopIs} the entry does not stop a ${wrong === 'enterLong' ? 'long' : 'short'} position; say only how many percent`,
        '',
      );
    const settings = this.settings();
    if (this.rules.size === 0) return { rules: null, settings };
    return { rules: { kind: 'rules', inputs: [], lines: [], ...Object.fromEntries(this.rules) }, settings };
  }
  private settings(): Settings {
    return {
      ...(this.coin === undefined ? {} : { coin: this.coin }),
      ...(this.interval === undefined ? {} : { interval: this.interval }),
      ...(this.size === undefined ? {} : { size: this.size }),
      ...(this.stop === undefined ? {} : { stopPercent: this.stop }),
      ...(this.target === undefined ? {} : { takeProfitPercent: this.target }),
    };
  }

  /** Where a candle length stands without the word "chart": "on the 4h when ...", "SOL 15m: buy ...". */
  private readonly charts = new Set<number>();
  private isChartAt(i: number): boolean {
    const word = (n: number): string => this.r.words[i + n]?.text ?? '';
    if (!/^(h|m|d|min|hour|minute|day)$/.test(word(1)) || !/^([.,:;]|when|whenever|if|once|and|buy|sell|short|long|go)?$/.test(word(2)))
      return false;
    if (/^[.,;]?$/.test(word(-1)) && /^[.,;]?$/.test(word(2))) return true;
    if (word(-1) === 'the') return word(-2) === 'on';
    if (word(-1) === 'on') return true;
    const found = this.names.find(word(-1));
    return found !== null && 'coin' in found && !/^(hold|keep|for)$/.test(word(-2));
  }
  /** "Mean reversion on SOL 15m: buy when ...". Only a coin and a candle length count there, and a note says so. */
  private title(): void {
    const { r } = this;
    const end = r.words.findIndex((w) => w.text === ':');
    const words = r.words.slice(0, Math.max(0, end)).map((w) => w.text);
    const isRule = (word: string): boolean =>
      STARTS.includes(word) ||
      /^(buy|sell|long|short|close|exit|entry|enter|open|cover|stop|target|profit|percent|usd|not|only|no|never|without|dont|above|below|[<>]=?|\.)$/.test(
        word,
      );
    if (words.length === 0 || words.length > 10 || words.some(isRule)) return;
    const left: string[] = [];
    while (r.at < end) {
      if (this.chart() ?? this.market()) continue;
      if (/\d/.test(r.peek())) break;
      if (!EMPTY.has(r.peek())) left.push(r.peek());
      r.at += 1;
    }
    if (r.at < end) r.at = 0;
    else if (left.length > 0) this.filledIn(`"${left.join(' ')}" was read as a title and changes nothing.`);
  }

  /** The candle length is read first: "a 50 day average" on 1 hour candles is 1,200 candles, not 50. */
  private findInterval(): void {
    const { words } = this.r;
    for (let i = 0; i < words.length; i += 1) {
      const text = words[i]?.text ?? '';
      const next = one(words[i + 1]?.text ?? '');
      const last = one(words[i + 2]?.text ?? '');
      const chart = (word: string): boolean => /^(chart|charts|candle|candles|bar|timeframe)$/.test(word);
      const interval =
        isNumber(text) && UNIT_MS[next] !== undefined && (chart(last) || this.isChartAt(i))
          ? intervalOf(Number(text) * UNIT_MS[next])
          : (text === 'daily' || text === 'hourly') && chart(next)
            ? intervalOf(need(UNIT_MS[text]))
            : undefined;
      if (interval === undefined) continue;
      this.r.at = i;
      if (interval === null) this.fail('the lab has candles of 1, 5 and 15 minutes, 1 and 4 hours, and 1 day');
      this.setInterval(interval);
      if (!chart(last) && isNumber(text)) this.charts.add(i);
    }
    this.r.at = 0;
  }
  private setInterval(interval: Interval): void {
    if (this.interval !== undefined && this.interval !== interval)
      this.fail(`two candle lengths are named: ${this.interval} and ${interval}`);
    this.interval = interval;
  }

  private next(): void {
    const { r } = this;
    const from = r.at;
    if (/^[.,;:]$/.test(r.peek()) && this.hasMore) this.fail('the lab expected something after "and"', 'and');
    if (r.take('.|,|;|:')) return;
    if (r.take('buy the? dip|dips :|.')) return;
    if (this.conditionFirst() || this.held()) {
      this.hasMore = false;
      return;
    }
    if (/^(buy|sell|short|long|go)$/.test(r.peek(1))) r.take('only');
    const action = this.putIn() ?? (this.setting() ? null : this.action());
    if (action !== null) this.rule(action);
    if (r.at > from) {
      this.hasMore = false;
      return;
    }
    if (EMPTY.has(r.peek())) {
      this.hasMore ||= r.peek() === 'and';
      r.at += 1;
      return;
    }
    if (this.bareCondition()) {
      this.hasMore = false;
      return;
    }
    this.failUnknown();
  }
  /** "put 100 dollars in BTC when ...": that buys it. The size is read after this. */
  private putIn(): Action | null {
    const { r } = this;
    const isBuy = this.peeks(() =>
      r.take('put|invest|spend') && r.number() !== null && r.take('usd|dollars|dollar|usdc') && r.take('in|into|on') ? this.market() : null,
    );
    return isBuy && r.take('put|invest|spend') ? 'enterLong' : null;
  }
  /** "BTC drops 5% in a day, then buy": a condition without a "when" is one only if what to do stands right after it. */
  private bareCondition(): boolean {
    const { r } = this;
    const [from, noted] = [r.at, this.notes.length];
    try {
      if (this.fromEntry() === null) this.either([]);
      r.take(',');
      r.take('then');
      r.take('i|we');
      if (this.action() === null) throw new NotUnderstood(r.line, r.rest(), 'nothing to do');
    } catch (error) {
      if (!(error instanceof NotUnderstood) || error.needsDays) throw error;
      this.notes.length = noted;
      r.at = from;
      return false;
    }
    this.notes.length = noted;
    r.at = from;
    this.whenThen();
    return true;
  }

  /** "above the low of the trade" is not "above the low", so nothing that follows is skipped. */
  private ends(...more: string[]): void {
    const { r } = this;
    while (this.trying(() => (r.take('on|in the|a?') && (this.chart() ?? this.market()) ? true : null)));
    const isNew =
      NEW_PART.includes(r.peek()) || (isNumber(r.peek()) && r.peek(1) === 'percent' && /^(stop|take|target|profit)$/.test(r.peek(2)));
    // "Use $200 to buy BTC when ..."
    const isPurpose = r.peek() === 'to' && /^(buy|short|go|long|sell)$/.test(r.peek(1));
    if (!r.done && !isNew && !isPurpose && !GOES_ON.includes(r.peek()) && !more.includes(r.peek())) this.failUnknownAfter();
  }
  private failUnknownAfter(): never {
    const known = NOT_YET.find(([is]) => is.test(this.r.peek()));
    return this.fail(known?.[1] ?? 'the lab does not know these words after what stands before them');
  }

  // ---- market, candles, size, stop, target ----

  private setting(inRule = false): boolean {
    const { r } = this;
    if (this.stopOrTarget() ?? this.sizeWords()) {
      r.take('for|on? per|each|every|a|the trade|order|time|position');
      this.ends(...(inRule ? [...STARTS, 'for', 'in'] : []));
      return true;
    }
    return this.chart() ?? this.market() ?? false;
  }

  private chart(): true | null {
    const { r } = this;
    if (this.charts.has(r.at)) {
      r.at += 2;
      return true;
    }
    return (
      this.trying(() => {
        const n = r.number();
        const unit = UNIT_MS[one(r.peek())];
        if (n === null || unit === undefined) return null;
        r.at += 1;
        return r.take('chart|charts|candle|candles|bar|bars|timeframe') ? true : null;
      }) ?? this.trying(() => (r.take('daily|hourly') && r.take('chart|charts|candle|candles|bar|bars|timeframe') ? true : null))
    );
  }

  private market(): true | null {
    const { r } = this;
    const isGiven = this.given.coin?.toLowerCase() === unmarked(r.peek());
    const found = isGiven && this.given.coin !== undefined ? { coin: this.given.coin } : this.names.find(r.peek());
    if (found === null) return null;
    if ('ask' in found) {
      if (/^(buy|sell|long|short|trade|on|for|of|in|when|if)$/.test(r.peek(-1)))
        this.mayBeCoin ??= { line: r.line, word: unmarked(r.peek()), ask: found.ask };
      return null;
    }
    const { coin } = found;
    if (this.coin !== undefined && this.coin !== coin)
      this.fail(`two markets are named: ${this.coin} and ${coin}. One strategy trades one market`);
    this.coin = coin;
    r.at += 1;
    return true;
  }

  private once(name: 'stop' | 'target', value: string): true {
    if (this[name] !== undefined && this[name] !== value) this.fail(`two different ${name}s are named: ${this[name]}% and ${value}%`);
    this[name] = value;
    return true;
  }

  private stopOrTarget(): true | null {
    const { r } = this;
    const percent = (): string | null => {
      const n = r.number();
      return n !== null && r.take('percent') ? n : null;
    };
    const STOPS = ['stop loss|it?', 'max|maximum loss'];
    const TARGET = ['take my|the? profit|profits', 'exit target', 'book profit|profits', 'profit target', 'target profit?', 'profit'];
    const stop = (): boolean => STOPS.some((t) => r.take(t));
    const target = (): boolean => TARGET.some((t) => r.take(t));
    // "Take profit when the RSI is above 70", "stop when it closes below the 50 EMA": ways out, read as such.
    const isWayOut = (): boolean => STARTS.includes(r.peek());
    return (
      this.trying(() => {
        r.take('put|place|set|use|with');
        r.take('a|the|my');
        if (!r.take('cut my|the|your? loss|losses|it') && !r.take('stop me out') && !stop()) return null;
        if (isWayOut()) return null;
        r.take('is|at|of|=|:');
        r.take('at');
        r.take('a');
        const sign = r.take('down') ? 'below' : r.take('up') ? 'above' : undefined;
        const n = percent();
        this.stopIs = sign ?? this.stopIs;
        if (n === null) return this.fail('say the stop in percent, as "a 3% stop"');
        const side = r.peek();
        if (r.take('below|above|under|from the|my? entry price?') && side !== 'from') this.stopIs = side === 'above' ? 'above' : 'below';
        return this.once('stop', n);
      }) ??
      this.trying(() => {
        r.take('put|place|set|use|with');
        r.take('a|the|my');
        const n = percent();
        if (n === null) return null;
        if (stop()) return this.once('stop', n);
        return target() ? this.once('target', n) : null;
      }) ??
      this.trying(() => {
        r.take('put|place|set|use|with');
        r.take('a|the|my');
        if (!target() || isWayOut()) return null;
        r.take('is|at|of|=|:');
        r.take('at');
        r.take('a|up');
        const n = percent();
        if (n === null) return this.fail('say the target in percent, as "take profit at 6%"');
        if (!r.take('profit|gain')) r.take('from|above|below the|my? entry price?');
        return this.once('target', n);
      }) ??
      this.trying(() => {
        const n = r.take('take|book a?') ? percent() : null;
        // "short it, take 5%, stop 7%"
        return n !== null && (r.take('profit|profits|gain') || /^[.,;]?$/.test(r.peek())) ? this.once('target', n) : null;
      })
    );
  }

  private sizeWords(): true | null {
    const { r } = this;
    const set = (size: NonNullable<Settings['size']>): true => {
      if (this.size !== undefined && JSON.stringify(this.size) !== JSON.stringify(size)) this.fail('two different sizes are named');
      this.size = size;
      return true;
    };
    // "Start with $10,000" is the money in the account, and no trade of that size.
    const before = r.words.slice(Math.max(0, r.at - 5), r.at).map((w) => w.text);
    if (
      /\b(?:start(?:s|ing|ed)?|begin(?:s|ning)?|initial)(?: (?:with|from|at|of|is|out|:|=|the|an?|my|capital|balance|account|equity|money|cash))*$/.test(
        before.join(' '),
      )
    )
      return null;
    return (
      this.trying(() => {
        r.take('use|with|for|invest|spend|size');
        r.take('of|is|:');
        const n = r.number();
        if (n === null || !(r.take('usd|dollars|dollar|usdc') || r.take('us dollars'))) return null;
        this.trying(() => (r.take('worth? of|in|into') ? this.market() : null));
        return set({ usd: n });
      }) ??
      this.trying(() => {
        r.take('use|with|invest');
        const n = r.number();
        if (n === null || !r.take('percent of')) return null;
        r.take('the|my|all');
        if (!r.take('money|account|equity|capital|balance')) return null;
        return set({ percentOfMoney: n });
      }) ??
      this.trying(() => {
        r.take('use|with|invest|for');
        const share = r.take('all|everything of?') ? '100' : r.take('half of?') ? '50' : null;
        if (share === null || !r.take('the|my money|account|equity|capital|balance')) return null;
        return set({ percentOfMoney: share });
      })
    );
  }

  // ---- rules ----

  private action(): Action | null {
    const { r } = this;
    const guard = (work: () => Action | null): Action | null => this.trying(work);
    const words = (...phrases: string[]): boolean => phrases.some((p) => r.take(p));
    // "and close is above ..." speaks of a price.
    if (
      r.peek() === 'close' &&
      /^(is|cross|crosses|goes|moves|gets|comes|breaks|rises|climbs|jumps|falls|drops|dips|makes|above|below|over|under|[<>]=?)$/.test(
        r.peek(1),
      )
    )
      return null;
    return guard(() => {
      if (words('cover the|my|it? short?', 'close|exit|leave the|my? short', 'buy back')) return 'exitShort';
      if (words('close|exit|leave the|my? long')) return 'exitLong';
      if (words('sell short', 'go short', 'open a? short', 'enter a? short', 'short')) return 'enterShort';
      if (words('go long', 'open a? long', 'enter a? long', 'buy', 'long', 'grab', 'purchase', 'pick|scoop up', 'get|jump in|into'))
        return 'enterLong';
      if (this.peeks(() => (r.take('get some?') ? this.market() : null)) && r.take('get some?')) return 'enterLong';
      // "Take profit at 6%" is a target, and was read as one before this.
      if (/^(take|book|stop)$/.test(r.peek())) {
        const isOut = words('take my|the? profit|profits', 'book profit|profits', 'stop me? out?') && STARTS.includes(r.peek());
        return isOut ? (this.lastEntry === 'enterShort' ? 'exitShort' : 'exitLong') : null;
      }
      const opened = this.unsided();
      if (opened !== null) return opened;
      const from = r.at;
      const sells = words('sell it|them|everything? all?');
      if (
        !sells &&
        !words(
          'close the|my|it? position|trade?',
          'exit the|my? position|trade?',
          'leave the|my? position|trade?',
          'get me? out',
          'get rid of it',
          'cash|bail out',
          'dump|unload it|everything',
          'go? flat',
          'want|be|im|are|am out',
          'let it go',
        )
      )
        return null;
      const [long, short] = [this.rules.has('enterLong'), this.rules.has('enterShort')];
      if (
        long && short
          ? !this.rules.has(this.lastEntry === 'enterShort' ? 'exitLong' : 'exitShort') || (sells && this.lastEntry === 'enterShort')
          : sells && short
      ) {
        r.at = from;
        this.fail('it is not clear which position this ends. Write "close the long" or "close the short"');
      }
      return this.lastEntry === 'enterShort' ? 'exitShort' : 'exitLong';
    });
  }

  /** "Entry: when ...", "open it when ...": the side is that of the exit already named, or else it buys, which a note says. */
  private unsided(): Action | null {
    const { r } = this;
    return this.trying(() => {
      if (!r.take('entry|enter signal|rule|condition?') && !r.take('enter|open it|them') && !r.take('enter|open a|the? position|trade'))
        return null;
      if (r.peek() !== ':' && !STARTS.includes(r.peek())) return null;
      const [long, short] = [this.rules.has('exitLong'), this.rules.has('exitShort')];
      if (long && short) return null;
      if (!long && !short) this.filledIn('You did not say whether it buys or sells short, so it buys.');
      return short ? 'enterShort' : 'enterLong';
    });
  }

  private rule(action: Action): void {
    const { r } = this;
    const isEntry = action === 'enterLong' || action === 'enterShort';
    const failOpen = (): never => {
      this.hasNoRule = true;
      return this.fail(`it does not say when to ${isEntry ? 'open' : 'close'} the position`);
    };
    this.acting = action;
    let isListed = false;
    // What stands between the action and its condition: "buy BTC on the 1 hour chart when ...".
    while (!r.done && !STARTS.includes(r.peek())) {
      if (r.peek() === '.') failOpen();
      if (this.atLevel(action)) return this.ends();
      // "Entry: 9 EMA crosses above 21 EMA."
      if (r.take(':')) {
        isListed = !STARTS.includes(r.peek()) && this.startsCondition([]);
        if (isListed) break;
        continue;
      }
      if (this.setting(true) || r.take('the? dip|dips') || r.take(',')) continue;
      if (/^(hold|hodl|keep)$/.test(r.peek()))
        this.fail(
          'say first when to buy, and then for how long, as "buy when it falls 5% in a day, hold for 3 days". What just holding would have made stands beside every result',
        );
      if (!EMPTY.has(r.peek())) this.failUnknown();
      r.at += 1;
    }
    if (r.done) failOpen();
    // "after 3 days" is read by the condition itself.
    if (!isListed && !r.take('as soon as') && r.peek() !== 'after') r.at += 1;
    if (isEntry) this.keepWhen(action);
    else this.leaveWhen(action);
    this.ends();
  }
  private keepWhen(action: Action): void {
    const found: Compared[] = [];
    this.keep(action, this.either(found), found);
  }

  /** "when it's up 3% or the RSI is above 70": the gain is the target, and the rest is the rule. Whatever comes first ends the trade. */
  private leaveWhen(action: Action): void {
    const { r } = this;
    const found: Compared[] = [];
    let rule: Expr | null = null;
    let owns = 0;
    this.onlyIf = false;
    for (let isMore = true; isMore;) {
      const own = this.own(action);
      if (own !== null) {
        this.leave(own, action);
        owns += 1;
      } else {
        const next = this.either(found);
        rule = rule === null ? next : { op: 'or', a: rule, b: next };
      }
      if (owns > 0 && this.onlyIf) this.fail('it is not clear what the last condition belongs to. Write it as two sentences', '');
      isMore =
        this.trying(() => {
          r.take(',');
          // Up 3% and down 4% are never both so: that "and" lists two ways out.
          const isList = own !== null && r.peek() === 'and';
          if (!r.take('or') && !(isList && r.take('and'))) return null;
          r.take('when|if|once');
          return this.peeks(() => this.own(action)) || (!isList && this.startsCondition(found)) ? true : null;
        }) !== null;
    }
    if (rule !== null) this.keep(action, rule, found);
  }
  /** What an exit says of the trade itself: "it's up 3%", "at a 5% profit", "+3%". */
  private own(action: Action): { readonly up: boolean; readonly n: string } | null {
    const { r } = this;
    const isPriceMove = (): boolean => /^(in|within|over|during|from|above|below|under|off|since)$/.test(r.peek());
    return (
      this.trying(() => {
        r.take('after');
        return this.fromEntry();
      }) ??
      this.trying(() => {
        r.take('at|for|with|on|after');
        r.take('a|an|my');
        const isUp = r.take('up') ? true : r.take('down') ? false : null;
        const first = r.take('profit|gain of') ? true : r.take('loss of') ? false : null;
        const n = r.number();
        if (n === null || !r.take('percent')) return null;
        const isWon = first ?? (r.take('profit|gain') ? true : r.take('loss') ? false : null);
        const up = isWon === null ? (isUp ?? (r.take('up') ? true : r.take('down') ? false : null)) : isWon === (action === 'exitLong');
        return up === null || isPriceMove() ? null : { up, n };
      })
    );
  }
  /** Looks whether this is what comes next, and takes nothing. */
  private peeks(work: () => unknown): boolean {
    const [from, noted] = [this.r.at, this.notes.length];
    const is = work() !== null;
    this.r.at = from;
    this.notes.length = noted;
    return is;
  }

  private keep(action: Action, condition: Expr, found: Compared[]): void {
    const isEntry = action === 'enterLong' || action === 'enterShort';
    if (this.rules.has(action)) this.fail(`it says twice when to ${isEntry ? 'open' : 'close'} the same position. Join them with "or"`, '');
    this.rules.set(action, condition);
    if (isEntry) this.lastEntry = action;
    // "Sell when the RSI is above 70 and buy when it is below 30": what was spoken of first can also be an exit.
    if (isEntry || this.last.length === 0) this.last = found;
  }

  /** "When BTC falls 5% in a day, buy with $200": the condition stands before what is done. */
  private conditionFirst(): boolean {
    const { r } = this;
    if (!STARTS.includes(r.peek()) || (r.peek() === 'as' && r.peek(1) !== 'soon')) return false;
    if (!r.take('as soon as')) r.at += 1;
    this.whenThen();
    return true;
  }
  /** What a condition that stands first is for: "when it is back at the average, sell". Only looks. */
  private actionAhead(): Action | undefined {
    const { r } = this;
    const [from, noted] = [r.at, this.notes.length];
    try {
      for (; !r.done && !/^[.;]$/.test(r.peek()); r.at += 1) {
        const action = this.action();
        if (action !== null) return action;
      }
      return undefined;
    } catch (error) {
      if (!(error instanceof NotUnderstood)) throw error;
      return undefined;
    } finally {
      r.at = from;
      this.notes.length = noted;
    }
  }
  private whenThen(): void {
    const { r } = this;
    this.acting = this.actionAhead();
    const own = this.fromEntry();
    const found: Compared[] = [];
    const condition = own === null ? this.either(found) : null;
    r.take(',');
    r.take('then');
    if (r.take('i|we') && r.take('will|want|would')) r.take('like? to');
    const action = this.action();
    if (action === null) return this.fail('it does not say what to do then, as "buy" or "sell"');
    if (condition !== null) this.keep(action, condition, found);
    else if (own !== null) this.leave(own, action);
    // What is bought, and with how much.
    while (!r.done && !/^([.,;:]|and)$/.test(r.peek())) {
      if (STARTS.includes(r.peek())) this.fail('it says twice when to do this. Join the two with "and" or "or"');
      if (this.setting(true) || r.take('the? dip|dips')) continue;
      if (!EMPTY.has(r.peek())) this.failUnknown();
      r.at += 1;
    }
  }

  /** "sell when it's up 3%", "if I lose 4%": measured from the entry. "Up 3% in a day" and "3% from its high" speak of the price. */
  private fromEntry(): { readonly up: boolean; readonly n: string } | null {
    const { r } = this;
    return this.trying(() => {
      const ahead = this.trying(() => {
        if (!r.take('i|we|im|it|its')) return null;
        r.take('am|are|is|have');
        const n = r.number();
        if (n === null || !r.take('percent')) return null;
        const up = r.take('in? profit') || r.take('up|ahead') ? true : r.take('in? loss') || r.take('down|behind') ? false : null;
        return up === null || /^(in|within|over|during|from|above|below|under|off|since)$/.test(r.peek()) ? null : { up, n };
      });
      if (ahead !== null) return ahead;
      const isPrice =
        r.take('the? trade|position') || r.take('the? price') || r.take('it|its|im|ive|i|youre|you|weve|we') || this.market() !== null;
      r.take('is|am|are|goes|go|gets|get|moves|move|has|have');
      r.take('gone|moved|back');
      const up = r.take(UP) || (isPrice && r.take(WON)) ? true : r.take(DOWN) || r.take('lose') ? false : null;
      r.take('by');
      r.take('at least');
      const n = up === null ? null : r.number();
      if (up === null || n === null || !r.take('percent')) return null;
      r.take('or more');
      if (!r.take('in profit')) r.take('profit');
      r.take('from|since|on the|my? entry|trade');
      r.take('from|since|on where|when|what|the? price? i|we bought|buy|entered|paid|got in? at?');
      return /^(in|within|over|during|from|above|below|under|off|since)$/.test(r.peek()) ? null : { up, n };
    });
  }
  /** Out at a gain is the target, out at a loss the stop. For a short it is the other way round. */
  private leave({ up, n }: { readonly up: boolean; readonly n: string }, action: Action): void {
    if (action === 'enterLong' || action === 'enterShort') this.failTime(n);
    this.once(up === (action === 'exitLong') ? 'target' : 'stop', n);
  }
  private failTime(n: string): never {
    return this.fail(`say in what time, as "falls ${n}% in a day" or "in 4 hours"`, `${n} percent`);
  }

  /** "sell 3 days later", "sell at a 5% profit", "sell at the upper band", "sell at 65000". */
  private atLevel(action: Action): boolean {
    const { r } = this;
    const isEntry = action === 'enterLong' || action === 'enterShort';
    const later = this.trying(() => {
      if (r.take('the? next') && isSpan(r.peek())) return this.candles('1');
      const n = this.duration();
      return n !== null && r.take('later|after') ? n : null;
    });
    if (later !== null) {
      this.keep(action, this.heldFor(later, action), []);
      return true;
    }
    if (!isEntry && this.peeks(() => this.own(action))) {
      this.leaveWhen(action);
      return true;
    }
    if (this.isEvent()) {
      if (isEntry) this.keepWhen(action);
      else this.leaveWhen(action);
      return true;
    }
    const rsi = this.rsiLevel();
    if (rsi !== null) {
      const [left, right] = rsi;
      const up = this.usualSide(left, right);
      if (up === null) this.fail('say from which side, as "when the RSI falls below 30" or "when the RSI rises above 70"');
      const found: Compared[] = [];
      this.keep(action, this.compared({ left, right, up, crosses: false, orEqual: true }, found), found);
      return true;
    }
    // "on the 20 day high" is a level, "on the 15 minute chart" is not.
    if (
      r.peek() === 'on' &&
      !/^(high|low|band)$/.test([1, 2, 3, 4, 5].map((n) => r.peek(n)).find((w) => /^(high|low|band|chart|when|if|[.,])$/.test(w)) ?? '')
    )
      return false;
    if (!/^(at|on)$/.test(r.peek())) return false;
    if (
      isNumber(r.peek(1)) &&
      r
        .rest(6)
        .split(' ')
        .some((w) => CLOCK.test(w))
    )
      this.failUnknown();
    let isPriced = false;
    const level = this.trying(() => {
      r.at += 1;
      isPriced = r.take('a|the? price of');
      const value = this.value();
      return value === null || 'price' in value || /^(percent|per|each)$/.test(r.peek()) ? null : value;
    });
    if (level === null && !isEntry && isNumber(r.peek(1)) && r.peek(2) === 'percent')
      this.fail('say whether that is won or lost, as "sell at a 5% profit"');
    if (level === null) return false;
    // Bought by its RSI and "sell at 50": an RSI of 50 or a price of 50, and a coin can cost that.
    if (!isEntry && !isPriced && 'num' in level && Number(level.num) <= 100 && this.last.some((c) => isRsi(c.left)))
      this.fail(`say whether ${level.num} is the RSI or the price, as "at an RSI of ${level.num}" or "at a price of ${level.num}"`);
    const up = sideOf(level) ?? this.usualSide(UNNAMED, level);
    if (up === null) return this.failSide();
    const found: Compared[] = [];
    this.keep(action, this.compared({ left: UNNAMED, right: level, up, crosses: false, orEqual: true }, found), found);
    return true;
  }
  /** "on a golden cross", "at a new 20 day high", "after a 5% drop in a day", "on RSI below 30": a whole condition without a "when". */
  private isEvent(): boolean {
    const { r } = this;
    const [from, noted] = [r.at, this.notes.length];
    r.take('on|upon|at');
    const start = r.at;
    let is = this.event([]) !== null;
    if (!is) {
      r.at = start;
      try {
        this.condition([]);
        is = true;
      } catch (error) {
        if (!(error instanceof NotUnderstood) || error.needsDays) throw error;
      }
    }
    this.notes.length = noted;
    r.at = is ? start : from;
    return is;
  }
  /** "at RSI 30", "at an RSI of 30": the 30 is what the RSI is at, never its length. */
  private rsiLevel(): readonly [Expr, Expr] | null {
    const { r } = this;
    return this.trying(() => {
      r.take('at|on');
      r.take('a|an|the');
      const length = r.number() ?? '14';
      if (!r.take('rsi')) return null;
      r.take('of|at|is|=');
      const n = r.number();
      if (n === null || isSpan(r.peek())) return null;
      this.filledIn('You named no length for the RSI, so it looks back over the usual 14 candles.');
      return [this.line('rsi', length), { num: n }];
    });
  }
  /**
   * From which side something comes to a level that does not say so itself. An exit is compared with its entry: bought at an RSI below 30 and
   * sold at 50 is on the way up. Without that, a long is sold higher, and an RSI under 50 is low. Null where it could be either.
   */
  private usualSide(left: Expr, level: Expr): boolean | null {
    const { acting } = this;
    if (acting === undefined) return null;
    const [isExit, isLong] = [acting.startsWith('exit'), acting.endsWith('Long')];
    if (isExit)
      for (const c of this.last) {
        if (!same(c.left, left)) continue;
        if ('num' in c.right && 'num' in level) {
          const [before, now] = [Number(c.right.num), Number(level.num)];
          return before === now ? null : before < now;
        }
        if ('op' in c.right && same(c.right.a, level))
          return c.right.op === '-' || (c.right.op === '*' && 'num' in c.right.b && Number(c.right.b.num) < 1);
      }
    if (!('num' in level)) return null;
    if (!isRsi(left)) return isExit ? isLong : null;
    const isHigh = level.num === '50' ? null : Number(level.num) > 50;
    return isHigh === (isExit === isLong) ? isHigh : null;
  }
  private failSide(): never {
    return this.fail('say from which side, as "when it rises above 65000" or "when it falls below 60000"');
  }

  /** "3 days", "a week", "24 hours", in candles. */
  private duration(): string | null {
    const { r } = this;
    return this.trying(() => {
      const many = r.take('a|an|one') ? '1' : r.number();
      return many !== null && isSpan(r.peek()) ? this.candles(many) : null;
    });
  }
  /** Held at every close of the last `n`. Between two trades there is always a close at which nothing is held, so it counts one trade only. */
  private heldFor(n: string, action: Action | undefined): Expr {
    if (action !== 'exitLong' && action !== 'exitShort') return this.fail('say first when to buy, and then for how long it is held');
    const position = action === 'exitLong' ? 'long' : 'short';
    if (Number(n) < 1) this.fail('it has to be held for at least one candle');
    return {
      op: '>=',
      a: { fn: 'lowest', args: [{ when: { position }, so: { num: '1' }, else: { num: '0' } }, { num: n }] },
      b: { num: '1' },
    };
  }
  /** "hold for 3 days", "hold it for a week, then sell". */
  private held(): boolean {
    const { r } = this;
    const n = this.trying(() => (r.take('hold|keep it? for?') ? this.duration() : null));
    if (n === null) return false;
    const action = this.lastEntry === null ? undefined : this.lastEntry === 'enterLong' ? 'exitLong' : 'exitShort';
    this.keep(action ?? 'exitLong', this.heldFor(n, action), []);
    this.trying(() => {
      r.take(',');
      r.take('and');
      r.take('then');
      return r.take('sell|close|exit|cover it?') && /^[.,;]?$/.test(r.peek()) ? true : null;
    });
    this.ends();
    return true;
  }
  /** Like `attempt`, and what it noted on the way goes too. */
  private trying<T>(work: () => T | null): T | null {
    const noted = this.notes.length;
    const got = this.r.attempt(work);
    if (got === null) this.notes.length = noted;
    return got;
  }

  /** One condition, and what may hang on it: "EMA 9 > EMA 21 > EMA 50", "on a closed candle", which every rule here waits for. */
  private chained(found: Compared[]): Expr {
    const { r } = this;
    let is = this.condition(found);
    for (
      let last = found.at(-1);
      last !== undefined && !last.crosses && !last.orEqual && !('num' in last.right) && /^[<>]$/.test(r.peek());
      last = found.at(-1)
    ) {
      if (last.up !== (r.peek() === '>')) this.fail('a chain has to go one way, as "EMA 9 > EMA 21 > EMA 50"');
      r.at += 1;
      const right = this.value();
      if (right === null) return this.fail('the lab expected a value to compare with');
      is = { op: 'and', a: is, b: this.compared({ ...last, left: last.right, right }, found) };
    }
    if (!r.take('on|at a|the? closed candle|bar')) r.take('on|at the? candle|bar? close');
    return is;
  }
  /** One level of `or` and `and`, up to the end of the condition or of its brackets. */
  private either(found: Compared[]): Expr {
    const joined = new Set<string>();
    const both = (): Expr => {
      let left = this.chained(found);
      for (;;) {
        if (this.joins('and', joined, found)) left = { op: 'and', a: left, b: this.chained(found) };
        else if (this.unless(joined, found)) left = { op: 'and', a: left, b: { not: this.condition([...found]) } };
        else return left;
      }
    };
    let left = both();
    while (this.joins('or', joined, found)) left = { op: 'or', a: left, b: both() };
    if (joined.has('or') && (joined.has('only') || joined.has('and')))
      this.fail('with "and" and "or" in one rule it is not clear what belongs together. Put brackets around it', '');
    return left;
  }
  /** "and" also begins new sentences ("and sell when ..."), so it joins only when a condition follows. */
  private joins(word: 'and' | 'or', joined: Set<string>, found: readonly Compared[]): boolean {
    const { r } = this;
    const from = r.at;
    const comma = r.take(',');
    const isOnly = word === 'and' && this.onlyWhile();
    if (!isOnly && !r.take(`${word} also?`)) {
      r.at = from;
      return false;
    }
    r.take('only? when|if|while');
    // "or it's up 5%" in an exit is a target, which stands beside the rule and not in it.
    const { acting } = this;
    const isOwn = word === 'or' && acting?.startsWith('exit') === true && this.peeks(() => this.own(acting));
    if (isOwn || !this.startsCondition(found)) {
      r.at = from;
      return false;
    }
    joined.add(word);
    if (isOnly) joined.add('only');
    this.onlyIf ||= isOnly;
    if (comma) joined.add(',');
    return true;
  }
  /** "unless the RSI is above 70", "but not when it is below its average". */
  private unless(joined: Set<string>, found: readonly Compared[]): boolean {
    const { r } = this;
    const from = r.at;
    r.take(',');
    if (!(r.take('unless') || r.take('but? not when|if|while')) || !this.startsCondition(found)) {
      r.at = from;
      return false;
    }
    joined.add('and').add('only');
    this.onlyIf = true;
    return true;
  }
  /** Other ways to say "and", which speak of everything before them. */
  private onlyWhile(): boolean {
    const { r } = this;
    if (r.take('as long as') || r.take('but') || r.take('while|provided that?')) return true;
    if (r.peek() === 'only') return r.take('only if|when|while');
    // "with the RSI below 30", and not "with a 3% stop".
    return /^with (the |an? )?(\d+ )?(rsi|volume|price)\b/.test(r.rest(4)) && r.take('with');
  }
  private startsCondition(found: readonly Compared[]): boolean {
    const { r } = this;
    const [from, noted] = [r.at, this.notes.length];
    if (r.peek() === '(') return true;
    try {
      if (this.action() !== null) return false;
      this.condition([...found]);
      return true;
    } catch (error) {
      if (!(error instanceof NotUnderstood)) throw error;
      // "and a 3% stop", "and $200 per trade"
      r.at = from;
      r.take('a|the|my');
      if (r.number() !== null && /^(percent|usd|usdc|dollars?)$/.test(r.peek())) return false;
      // A half-read condition is a condition with a mistake in it, not a new sentence, when it starts with a value.
      r.at = from;
      try {
        return r.take('it|they') || this.value() !== null;
      } catch {
        return true;
      }
    } finally {
      r.at = from;
      this.notes.length = noted;
    }
  }

  /** "above 3", "crosses above 3", "close above 3", and not "close is above 3". */
  private hasNoSubject(): boolean {
    const { r } = this;
    return NO_SUBJECT.test(r.peek()) && (r.peek() !== 'close' || /^(above|below|under|over|back|at)$/.test(r.peek(1)));
  }
  private condition(found: Compared[]): Expr {
    const { r } = this;
    if (r.take('(')) {
      const inside = this.either(found);
      if (!r.take(')')) this.fail('the lab expected the closing bracket here');
      return inside;
    }
    const crossBack =
      found.length === 0 && !/^(above|below|over|under|up|down|to)$/.test(r.peek(3)) && r.take('it|they cross|crosses back');
    if (crossBack || (found.length === 0 && r.take('the? opposite|reverse'))) {
      // "On the opposite cross" speaks of what crossed, whatever else had to be so.
      const isCross = crossBack || r.take('cross|crossing');
      if (!isCross) r.take('happens|occurs|signal');
      const [last, more] = isCross ? this.last.filter((c) => c.crosses) : this.last;
      if (last === undefined) return this.fail('there is nothing before this that it could be the opposite of');
      if (more !== undefined)
        this.fail('the entry has several conditions, so its opposite could mean different things. Write the exit out');
      return this.compared({ ...last, up: !last.up, orEqual: false }, found);
    }
    const special =
      this.afterTime() ?? this.newHighOrLow(found) ?? this.moved(found) ?? this.apart(found) ?? this.sold(found) ?? this.event(found);
    if (special !== null) return special;
    const from = r.at;
    // "it" is what was spoken of last: in this condition, or else in the entry. Before anything was, it is what is bought: its price.
    const spoken = found.length > 0 ? found : this.last;
    const isOne = (of: 'left' | 'right'): boolean => new Set(spoken.map((c) => JSON.stringify(c[of]))).size === 1;
    // "its 14 RSI" is a value, "its above 3" is "it is".
    const owned = r.peek() === 'its' ? this.trying(() => this.value()) : null;
    const isNamed = owned === null && r.take('it|its|they');
    const isIt = isNamed || (owned === null && this.hasNoSubject());
    const it = isIt ? spoken[0] : undefined;
    // Several things were spoken of. What "it" is compared with can still say which one: "goes below the 200 EMA".
    const isOpen = isIt && spoken.length > 0 && !isOne('left');
    const failIt = (): never => {
      r.at = from;
      return this.fail('it is not clear what "it" is. Name the line or the price');
    };
    // "The low is below the average and it closes above it": what closes is the price, and no low.
    const isClose = it !== undefined && 'price' in it.left && it.left.price !== 'volume' && /^close[sd]?$/.test(r.peek());
    const left = owned ?? (isClose ? { price: 'close' as const } : it?.left) ?? (isIt ? UNNAMED : this.value());
    if (left === null) {
      r.at = from;
      if (r.peek() === 'funding') this.fail('the lab goes by prices and volume. It counts funding as a cost, but no rule can look at it');
      this.fail('the lab expected a price, an average, the RSI, a high or a low, or a number');
    }
    if (r.take('is|are|closes|close|closed|trades|traded|sits|stays')) r.take('trading|sitting');
    const back = r.take('back');
    const crosses =
      r.take('crosses|cross|crossed|crossing') ||
      r.take('goes|go|moves|move|gets|get|comes|come|returns|return') ||
      r.take('breaks|break|broke out?') ||
      r.take('rises|climbs|jumps|rise|climb|jump') ||
      r.take('falls|drops|dips|fall|drop|dip');
    if (crosses) r.take('through');
    const touches = !crosses && r.take('touches|touch|hits|hit|reaches|tags');
    // "goes down to 60000", "goes up above 65000"
    const way = crosses && /^(to|above|over|below|under)$/.test(r.peek(1)) && r.take('up|down');
    const mover = r.words[r.at - 1]?.text ?? '';
    const isBack = r.take('back') || back;
    const rises = /^(rise|climb|jump)s?$/.test(mover) || (way && mover === 'up');
    const falls = /^(fall|drop|dip)s?$/.test(mover) || (way && mover === 'down');
    // "drops to 60000", "is back at its average"
    const comes = (crosses && r.take('to')) || (isBack && r.take('at|to'));
    const reaches = touches || comes;
    this.besideVolume = 'price' in left && left.price === 'volume';
    // "breaks its 20 day high", "touches the lower band": the level itself says from which side.
    const fromSide = crosses && !comes ? this.fromSide(it?.right ?? null) : null;
    if (fromSide !== null) return this.compared({ left, right: fromSide.level, up: fromSide.up, crosses, orEqual: false }, found);
    if (same(left, MACD) && crosses && r.take('up|down')) {
      const up = r.words[r.at - 1]?.text === 'up';
      return this.compared({ left, right: MACD_SIGNAL, up, crosses, orEqual: false }, found);
    }
    const level = reaches || /^(breaks?|out|through)$/.test(mover) ? this.trying(() => this.value()) : null;
    if (level === null && comes) this.fail('the lab expected a value here');
    if (level !== null) {
      if (isOpen) failIt();
      const own = sideOf(level);
      const side = rises ? true : falls ? false : (own ?? (reaches ? this.usualSide(left, level) : null));
      if (side === null || (own !== null && own !== side)) return this.failSide();
      return this.compared({ left, right: level, up: side, crosses: !reaches, orEqual: reaches }, found);
    }
    if (!isOpen && !('price' in left) && r.take('positive|negative')) {
      const isUp = r.words[r.at - 1]?.text === 'positive';
      return this.compared({ left, right: { num: '0' }, up: isUp, crosses: false, orEqual: false }, found);
    }
    if (!isOpen && !crosses && (/^(twice|double)$/.test(r.peek()) || (isNumber(r.peek()) && r.peek(1) === 'times'))) {
      const right = this.value();
      if (right !== null) return this.compared({ left, right, up: true, crosses: false, orEqual: true }, found);
    }
    const at = r.at;
    const orEqual = r.take('>=|<=') || r.take('at or above|below') || r.take('at least|most');
    const sign = r.words[r.at - 1]?.text ?? '';
    const up = orEqual
      ? /^(>=|above|least)$/.test(sign)
      : r.take('above|over|>') || r.take('greater|higher|more than')
        ? true
        : r.take('below|under|beneath|<') || r.take('less|lower than')
          ? false
          : null;
    // "Drops a lot": only these two words are asked about, because the answer takes their place in the sentence.
    const howMuch = r.peek() === 'a' && /^(lot|bit|little)$/.test(r.peek(1)) ? `a ${r.peek(1)}` : undefined;
    if (up === null && (howMuch !== undefined || FEELING.test(r.peek())))
      this.fail('say it in numbers, as "when it is down 5% in a day" or "when the RSI is below 30"', howMuch);
    if (up === null && (touches || (crosses && isNumber(r.peek())))) this.failSide();
    if (up === null && /^[.,;]?$/.test(r.peek())) r.at = from;
    if (up === null)
      return this.fail('say above or below what, or how far, as "when the price is above 65000" or "when it is up 5% in a day"');
    if (crosses && orEqual) {
      r.at = at;
      this.fail('the lab crosses only "above" or "below"');
    }
    if (rises && !up) this.fail('it cannot rise below something');
    if (falls && up) this.fail('it cannot fall above something');
    // "when a candle closes below it": the line that was spoken of.
    const isThat = spoken.length > 0 && isOne('right') && r.take('it|them');
    const right = isThat ? this.meantLine(spoken[0]?.right) : this.trying(() => this.shifted());
    if (right === null && it === undefined) return this.fail('the lab expected a value to compare with');
    // "crosses above 9 or below" leaves out what is compared and with what: nobody can know what was meant.
    if (right === null && !isNamed && isIt && found.length > 0) return this.fail('the lab expected a value to compare with');
    const second = right ?? it?.right;
    // After "5% below its average", "above" can mean the average or that line 5% below it.
    if (right === null && second !== undefined && 'op' in second && second.op === '*')
      return this.fail('say above or below what, as "above the 50 day average"');
    if (second === undefined || (right === null && !isOne('right')))
      return this.fail('the lab does not know the value it is compared with');
    // To be back above something it has to have been below it.
    const comesBack = crosses || (isBack && !orEqual);
    if (!isOpen) return this.compared({ left, right: second, up, crosses: comesBack, orEqual }, found);
    const meant = spoken.filter((c) => right !== null && same(c.right, right));
    const [only] = meant;
    if (only === undefined || meant.some((c) => !same(c.left, only.left))) return failIt();
    return this.compared({ left: only.left, right: second, up, crosses: comesBack, orEqual }, found);
  }

  /** What "it" is when something is compared with it: after "5% below its average", the average. */
  private meantLine(line: Expr | undefined): Expr {
    if (line !== undefined && !('op' in line && line.op === '*')) return line;
    const [average] = line === undefined ? [] : averagesIn(line);
    return average ?? this.fail('it is not clear what "it" is. Name the line or the price');
  }
  private goingUp(): boolean | null {
    const { r } = this;
    const from = r.take('from below|under|underneath') ? true : r.take('from above|over') ? false : null;
    const to =
      r.take('upwards|upward') || r.take('to the upside') ? true : r.take('downwards|downward') || r.take('to the downside') ? false : null;
    if (from !== null || to !== null) return from !== null && to !== null && from !== to ? null : (from ?? to);
    r.take('while');
    if (!r.take('on the way')) r.take('going|moving|heading');
    return r.take('up') ? true : r.take('down') ? false : null;
  }
  /** "crosses 30 from below", "crosses its average going up". `usual`: what it was compared with before. */
  private fromSide(usual: Expr | null): { readonly level: Expr; readonly up: boolean } | null {
    return this.trying(() => {
      const level = this.value() ?? usual;
      const up = this.goingUp();
      return level === null || up === null ? null : { level, up };
    });
  }

  private compared(given: Compared, found: Compared[]): Expr {
    const c = { ...given, left: alike(given.left, given.right), right: alike(given.right, given.left) };
    const [one, other] = [measureOf(c.left), measureOf(c.right)];
    if (one !== null && other !== null && one !== other) this.fail(`${one} cannot be compared with ${other}`);
    const beside = isRsi(c.left) ? c.right : isRsi(c.right) ? c.left : null;
    if (beside !== null && 'num' in beside && !(Number(beside.num) <= 100)) this.fail('the RSI only goes from 0 to 100');
    found.push(c);
    if (c.crosses) return { fn: c.up ? 'crossover' : 'crossunder', args: [c.left, c.right] };
    return { op: `${c.up ? '>' : '<'}${c.orEqual ? '=' : ''}`, a: c.left, b: c.right };
  }

  /** "price makes a new 20 bar high": the close is above the highest high of the 20 candles before. */
  private newHighOrLow(found: Compared[]): Expr | null {
    const { r } = this;
    return this.trying(() => {
      const it = (found.length > 0 ? found : this.last)[0]?.left;
      const isPrice = it === undefined || ('price' in it && it.price === 'close');
      if (!r.take('the? price|close') && !(isPrice && r.take('it')) && this.market() === null) return null;
      return r.take('makes|sets|hits|reaches a? new') ? this.newLevel(found) : null;
    });
  }
  /** After "new": "20 bar high". */
  private newLevel(found: Compared[]): Expr {
    const { r } = this;
    const n = r.number();
    if (n === null) return this.fail('say over how many candles, as "a new 20 bar high"');
    const length = this.candles(n);
    const up = r.take('high') ? true : r.take('low') ? false : null;
    if (up === null) return this.fail('the lab expected "high" or "low"');
    return this.compared({ left: { price: 'close' }, right: extreme(up, length), up, crosses: false, orEqual: false }, found);
  }
  /** What happens, said as a thing: "a golden cross", "a 5% drop in a day", "a new 20 day high", "three red candles". */
  private event(found: Compared[]): Expr | null {
    const { r } = this;
    return (
      this.aMove(found) ??
      this.streak() ??
      this.yesterdays() ??
      this.coloured() ??
      this.goldenCross(found) ??
      this.trying(() => {
        this.thereIs();
        r.take('a|the|its|every|each');
        return r.take('new') ? this.newLevel(found) : null;
      })
    );
  }

  /** "falls 5% in a day": the close comes to stand more than 5% under the close a day before. With "is down" it is enough that it stands there. */
  private moved(found: Compared[]): Expr | null {
    const { r } = this;
    return this.trying(() => {
      const it = (found.length > 0 ? found : this.last)[0]?.left;
      const isPrice = it === undefined || ('price' in it && it.price === 'close');
      const isIt = !this.price();
      if (isIt && !r.take('it|its') && !(r.take('is') || /^(up|down)$/.test(r.peek()))) return null;
      const is = r.take('is|has');
      const goes = is ? r.take('gone|moved|come') : r.take('goes|go|moves|move|gets|get|comes|come');
      const crosses = goes || !/^(up|down)$/.test(r.peek());
      const up = r.take(goes ? 'up' : UP) ? true : r.take(goes ? 'down' : DOWN) ? false : null;
      if (up === null) return null;
      this.about();
      const n = r.number();
      if (n === null || !r.take('percent')) return null;
      const moved = this.inTime({ n, up, crosses }, found);
      if (moved !== null && isIt && !isPrice) this.fail('it is not clear what "it" is. If you mean the price, write "the price"');
      return moved;
    });
  }
  /** What stands after "5%": "in a day", "over the last 4 hours". */
  private inTime({ n, up, crosses }: Move, found: Compared[]): Expr | null {
    const { r } = this;
    r.take('or more');
    const over = r.peek() === 'over';
    if (r.take('today')) {
      this.filledIn('"Today" was read as the last 24 hours.');
      const interval = this.interval ?? this.given.interval ?? '1h';
      return this.movedBy({ n, up, crosses }, DAY_MS / INTERVAL_MS[interval], found);
    }
    if (!r.take('in|within|over|during')) return /^(from|above|below|under|off|higher|lower)$/.test(r.peek()) ? null : this.failTime(n);
    r.take('less than');
    r.take('the? last|past?');
    r.take('a single');
    const many = r.take('a|an|one') || !isNumber(r.peek()) ? '1' : need(r.number());
    if (!isSpan(r.peek())) return over ? null : this.failTime(n);
    return this.movedBy({ n, up, crosses }, Number(this.candles(many)), found);
  }
  private movedBy({ n, up, crosses }: Move, ago: number, found: Compared[]): Expr {
    const share = div(parseAmount(n), HUNDRED);
    if (ago === 0 || share === 0n || (!up && share >= SCALE)) return this.fail('the price cannot move like that');
    const then: Expr = { op: '*', a: { of: UNNAMED, ago }, b: { num: formatAmount(up ? SCALE + share : SCALE - share) } };
    return this.compared({ left: UNNAMED, right: then, up, crosses, orEqual: false }, found);
  }
  /** "a 5% drop in a day", "a dip of 5% in 24 hours", "a 5% daily drop", "a 5% drop from its 7 day high". */
  private aMove(found: Compared[]): Expr | null {
    const { r } = this;
    return this.trying(() => {
      this.thereIs();
      r.take('a|an|any|the|every|each');
      const first = r.number();
      if (first !== null && !r.take('percent')) return null;
      const span = /^(daily|hourly|weekly)$/.test(r.peek()) ? r.at++ : null;
      this.price();
      const up = r.take(A_RISE) ? true : r.take(A_FALL) ? false : null;
      if (up === null) return null;
      r.take('of|by');
      const n = first ?? r.number();
      if (n === null || (first === null && !r.take('percent'))) return null;
      const move = { n, up, crosses: true };
      if (span !== null) {
        const after = r.at;
        r.at = span;
        const ago = Number(this.candles('1'));
        r.at = after;
        return this.movedBy(move, ago, found);
      }
      return this.inTime(move, found) ?? (r.take('from|off|below|under') && !up ? this.levelled(UNNAMED, move, found) : null);
    });
  }
  /** So many percent above or below a level that comes next. */
  private levelled(left: Expr, { n, up, crosses }: Move, found: Compared[]): Expr {
    const right = this.value();
    if (right === null) return this.fail('the lab expected a value to compare with');
    const share = div(parseAmount(n), HUNDRED);
    if (share === 0n || (!up && share >= SCALE)) return this.fail('the price cannot move like that');
    const level: Expr = { op: '*', a: alike(right, left), b: { num: formatAmount(up ? SCALE + share : SCALE - share) } };
    return this.compared({ left, right: level, up, crosses, orEqual: false }, found);
  }

  /** "the price", "the price of BTC", "BTC". */
  private price(): boolean {
    const { r } = this;
    if (r.take('the? close of the? price') || r.take('the? price|close')) {
      this.trying(() => (r.take('of') ? this.market() : null));
      return true;
    }
    return this.market() !== null;
  }
  private about(): void {
    const { r } = this;
    r.take('by');
    if (!r.take('at least')) r.take('more|over than?');
  }
  /** "3% below the 50 SMA", "down 5% from its 7 day high". */
  private apart(found: Compared[]): Expr | null {
    const { r } = this;
    return this.trying(() => {
      const spoken = (found.length > 0 ? found : this.last)[0]?.left ?? UNNAMED;
      const isIts = r.peek() === 'its' && /^(up|down|\d+(\.\d+)?)$/.test(r.peek(1)) && r.take('its');
      const left = isIts || r.take('it') ? spoken : this.price() ? UNNAMED : this.value();
      if (left === null) return null;
      const is = isIts || r.take('is|are|has|trades|stands|closes|sits|stays');
      if (is) r.take('trading|sitting');
      const goes = !is && r.take('goes|go|moves|move|gets|get|comes|come');
      const crosses = goes || !/^(up|down|\d.*|at|by|more|over)$/.test(r.peek());
      const said = r.take(goes ? 'up' : `${UP}|recovers|rebounds|bounces`) ? true : r.take(goes ? 'down' : DOWN) ? false : null;
      if (!is && !goes && said === null) return null;
      this.about();
      const n = r.number();
      if (n === null || !r.take('percent')) return null;
      r.take('or more');
      const side =
        r.take('above|over') || r.take('higher than')
          ? true
          : r.take('below|under|beneath|off') || r.take('lower than')
            ? false
            : r.take('from')
              ? said
              : null;
      if (side === null) return null;
      if (said !== null && said !== side) return this.fail(`it cannot be ${said ? 'up' : 'down'} and ${side ? 'above' : 'below'} at once`);
      return this.levelled(left, { n, up: side, crosses }, found);
    });
  }
  /** "sell after 3 days", also as one part of an exit. Before anything else, "after" is a "when". */
  private afterTime(): Expr | null {
    const { r } = this;
    if (!r.take('after')) return null;
    const n = this.trying(() => {
      const got = this.duration();
      this.trying(() => (r.take('no matter what') || r.take('at the? latest|most') ? true : null));
      return got !== null && (r.done || GOES_ON.includes(r.peek())) ? got : null;
    });
    return n === null ? null : this.heldFor(n, this.acting);
  }
  private sold(found: Compared[]): Expr | null {
    const { r } = this;
    return this.trying(() => {
      const length = r.take('the? rsi') || r.take('it|its') || this.price() ? '14' : null;
      r.take('is|gets|becomes|looks');
      const isOver = r.take('oversold') ? true : r.take('overbought') ? false : null;
      if (length === null || isOver === null) return null;
      this.filledIn(
        `"${isOver ? 'Oversold' : 'Overbought'}" is read the usual way: the RSI over 14 candles is ${isOver ? 'below 30' : 'above 70'}.`,
      );
      return this.compared(
        { left: this.line('rsi', length), right: { num: isOver ? '30' : '70' }, up: !isOver, crosses: false, orEqual: false },
        found,
      );
    });
  }
  /** "yesterday was a red day". */
  private yesterdays(): Expr | null {
    const { r } = this;
    return this.trying(() => {
      if (!r.take('yesterday is|closed') && !r.take('the? day before is|closed')) return null;
      r.take('a|an');
      const isGreen = r.take('green|up|bullish') ? true : r.take('red|down|bearish') ? false : null;
      if (isGreen === null) return null;
      r.take('day|candle');
      return { of: this.inARow({ op: isGreen ? '>' : '<', a: UNNAMED, b: { price: 'open' } }, '1', 'day'), ago: 1 };
    });
  }
  /** "there is", "we have", in front of a thing that happens. */
  private thereIs(): void {
    const { r } = this;
    if (r.take('there')) r.take('is|are|has|have');
    else r.take('i|we|you have|get|see');
  }
  /** "three green candles in a row". */
  private coloured(): Expr | null {
    const { r } = this;
    return this.trying(() => {
      this.thereIs();
      if (r.take('it|candle is|closes green|red')) {
        const isUp = r.words[r.at - 1]?.text === 'green';
        return GOES_ON.includes(r.peek()) ? { op: isUp ? '>' : '<', a: UNNAMED, b: { price: 'open' } } : null;
      }
      const many = r.take('a|an|one|the') ? '1' : (r.number() ?? '1');
      if (many === '1') r.take('first|next');
      r.take('straight|consecutive');
      const isGreen = r.take('green|bullish|up') ? true : r.take('red|bearish|down') ? false : null;
      const every =
        isGreen !== null && /^(candle|bar)s?$/.test(r.peek(1)) ? (r.take('hourly') ? 'hour' : r.take('daily') ? 'day' : null) : null;
      const unit = every ?? (r.peek() === 'ones' ? 'candle' : one(r.peek()));
      if (isGreen === null || !isSpan(unit)) return null;
      r.at += 1;
      r.take('in a row');
      return this.inARow({ op: isGreen ? '>' : '<', a: UNNAMED, b: { price: 'open' } }, many, unit);
    });
  }
  /** "it is down 3 days in a row", "closes higher 4 candles in a row", "has fallen for 3 straight days": each close against the one before. */
  private streak(): Expr | null {
    const { r } = this;
    return this.trying(() => {
      if (!this.price()) r.take('it|its');
      r.take('is|has|closes|closed|goes');
      r.take('been');
      r.take('going|moving');
      const up = r.take(UP) || r.take('higher') ? true : r.take(DOWN) || r.take('lower') ? false : null;
      if (up === null) return null;
      const isFor = r.take('for');
      const many = r.number();
      const isStraight = r.take('straight|consecutive');
      const unit = one(r.peek());
      if (many === null || !isSpan(unit)) return null;
      r.at += 1;
      if (!r.take('in a row') && !r.take('straight|running') && !isStraight) {
        if (isFor)
          this.fail(`say "${many} ${unit}s in a row" if each of them has to be so, or how far it moves, as "5% in ${many} ${unit}s"`);
        return null;
      }
      return this.inARow({ op: up ? '>' : '<', a: UNNAMED, b: { of: UNNAMED, ago: 1 } }, many, unit);
    });
  }
  private inARow(now: Expr, many: string, unit: string): Expr {
    if (unit !== 'candle' && unit !== 'bar' && UNIT_MS[unit] !== INTERVAL_MS[this.interval ?? this.given.interval ?? '1h'])
      this.failShort(`to look at each ${unit} by itself it needs candles of one ${unit}`);
    const n = Number(many);
    if (!Number.isInteger(n) || n < 1 || n > 10) this.fail('say how many in a row, from 1 to 10');
    return Array.from({ length: n - 1 }, (_, i): Expr => ({ of: now, ago: i + 1 })).reduce((a, b): Expr => ({ op: 'and', a, b }), now);
  }
  private goldenCross(found: Compared[]): Expr | null {
    const { r } = this;
    return this.trying(() => {
      this.thereIs();
      r.take('a|the');
      const up = r.take('golden cross') ? true : r.take('death cross') ? false : null;
      if (up === null) return null;
      r.take('happens|appears|occurs|forms');
      this.filledIn(
        `A ${up ? 'golden' : 'death'} cross is read the usual way: the average of 50 candles crosses ${up ? 'above' : 'below'} the average of 200.`,
      );
      return this.compared({ left: this.line('sma', '50'), right: this.line('sma', '200'), up, crosses: true, orEqual: false }, found);
    });
  }

  /** After a number: "day", "hour", "bar" or nothing. Gives the length in candles. */
  private candles(n: string): string {
    const { r } = this;
    const unit = one(r.peek());
    if (unit === 'bar' || unit === 'candle' || unit === 'period') r.at += 1;
    else if (UNIT_MS[unit] !== undefined && unit !== 'm') {
      const interval = this.interval ?? this.given.interval;
      if (interval === undefined) return this.fail('name the candle length first, as "on the 1 hour chart"');
      const count = (Number(n) * UNIT_MS[unit]) / INTERVAL_MS[interval];
      if (!Number.isInteger(count)) this.fail(`${n} ${unit}s is not a whole number of ${interval} candles`);
      if (count > MAX_LENGTH) this.failShort(`${n} ${unit}s is ${count} candles of ${interval}; the lab looks back at most ${MAX_LENGTH}`);
      // Said also when the number stays: "the 4 hour EMA" is no average of 4 hour candles here.
      if (unit !== 'day' || interval !== '1d')
        this.notes.push({
          line: r.line,
          text: `${n} ${unit}`,
          why: `read as ${count} candle${count === 1 ? '' : 's'} of ${INTERVAL_WORDS[interval]}`,
        });
      r.at += 1;
      return String(count);
    }
    if (!/^\d+$/.test(n)) this.fail('a length is a whole number of candles');
    return n;
  }

  /** "RSI 4h" is the RSI on the chart of 4 hours to most people, and never one over 4 candles. */
  private isChartOfRsi(n: string, unit: string): void {
    if (/^(h|hour|min|minute)$/.test(unit))
      this.fail(
        `say the candles for the whole idea, as "on the ${n} ${unit === 'h' || unit === 'hour' ? 'hour' : 'minute'} chart", and the RSI without them`,
      );
  }

  private value(): Expr | null {
    const { r } = this;
    r.take('the|a|an|its');
    r.take('current|latest');
    const many = r.take('twice|double') ? '2' : this.trying(() => ((n) => (n !== null && r.take('times') ? n : null))(r.number()));
    if (many !== null) {
      // "3 times higher than usual", "twice as much as the average"
      if (!r.take('higher|more|bigger|greater|larger than')) r.take('as much|high|big as');
      const inner = this.value();
      if (inner === null) return this.fail(`the lab expected a value after "${many} times"`);
      return { op: '*', a: inner, b: { num: many } };
    }
    const known = this.knownLine() ?? this.closes();
    if (known !== null) return known;
    const plain = this.trying((): Expr | null => {
      if (r.take('close of the? price') || r.take('closing price|close?') || r.take('price') || r.take('close')) {
        this.trying(() => (r.take('of') ? this.market() : null));
        return { price: 'close' };
      }
      if (r.take('opening price') || r.take('open')) return { price: 'open' };
      if (r.take('volume')) return { price: 'volume' };
      const up = r.take('high') ? true : r.take('low') ? false : null;
      if (up === null) return this.market() === null ? null : UNNAMED;
      const length = this.trying(() => (r.take('of|over|in the? last|past') ? this.lastSpan() : null));
      return length === null ? { price: up ? 'high' : 'low' } : extreme(up, length);
    });
    if (plain !== null) return plain;

    if (this.besideVolume && r.take('usual|normal') && r.peek() !== 'volume') return this.usualVolume();
    if (r.take('average|usual|normal volume')) {
      const n = this.trying(() => (r.take('over|of the? last?') ? r.number() : null));
      if (n === null) return this.usualVolume();
      return { fn: 'sma', args: [{ price: 'volume' }, { num: this.candles(n) }] };
    }
    const most = r.take('highest') ? true : r.take('lowest') ? false : null;
    if (most !== null) {
      // Without another word it is the highest price there was, which is the highest high.
      const of = r.take('price') ? null : (['open', 'high', 'low', 'close', 'volume'] as const).find((p) => r.take(p));
      const length = r.take('of|over|in the? last|past?') ? this.lastSpan() : null;
      if (length === null) return this.fail('say over how many candles, as "the highest close of the last 20 bars"');
      return extreme(most, length, of ?? undefined);
    }
    const named = this.trying((): Expr | null => {
      const kind = this.kind();
      if (kind === null) return null;
      const inBrackets = r.take('(');
      // "RSI over 70" compares it, "RSI over 14 candles" is its length.
      if (!inBrackets && !(kind === 'rsi' && r.peek() === 'over' && !isSpan(r.peek(2)))) r.take('of|over|with');
      const n = r.number();
      if (n === null && kind === 'rsi' && !inBrackets) {
        this.filledIn('You named no length for the RSI, so it looks back over the usual 14 candles.');
        return this.line(kind, '14');
      }
      if (n === null && kind === 'sma' && this.besideVolume) return this.usualVolume();
      if (n === null) return this.fail(`say the length, as "14 ${kind === 'rsi' ? 'RSI' : 'EMA'}". The lab does not fill it in`);
      if (kind === 'rsi') this.isChartOfRsi(n, one(r.peek()));
      const line = this.line(kind, this.candles(n));
      if (inBrackets && !r.take(')')) this.fail('the lab expected the closing bracket here');
      return line;
    });
    if (named !== null) return named;

    const n = r.number();
    if (n === null) return null;
    if (r.peek(1) === 'rsi') this.isChartOfRsi(n, one(r.peek()));
    const measured = this.trying((): Expr | null => {
      // "Above 1.50" is a price: no length has a part of a candle.
      if (!/^\d+$/.test(n) && !isSpan(r.peek())) return null;
      const length = this.candles(n);
      const kind = this.kind();
      if (kind !== null) return this.line(kind, length);
      if (r.take('high')) return extreme(true, length);
      if (r.take('low')) return extreme(false, length);
      return null;
    });
    if (measured !== null) return measured;
    if (isSpan(r.peek()) && r.peek() !== 'm') return this.fail('the lab expected an average, the RSI, a high or a low after the length');
    if (!r.take('usd|dollars|dollar')) r.take('level|mark');
    return { num: n };
  }

  /** "the 20 bar average minus 5%". */
  private shifted(): Expr | null {
    const { r } = this;
    const from = this.value();
    if (from === null || 'num' in from) return from;
    const by = this.trying(() => {
      const up = r.take('plus') ? true : r.take('minus') ? false : null;
      const n = up === null ? null : r.number();
      return up === null || n === null || !r.take('percent') ? null : { up, share: div(parseAmount(n), HUNDRED) };
    });
    if (by === null) return from;
    if (by.share === 0n || (!by.up && by.share >= SCALE)) return this.fail('the price cannot move like that');
    return { op: '*', a: from, b: { num: formatAmount(by.up ? SCALE + by.share : SCALE - by.share) } };
  }

  /** After "the last": "20 bars", "7 days", "week". */
  private lastSpan(): string | null {
    const { r } = this;
    const n = r.take('a|an|one') ? '1' : (r.number() ?? (isSpan(r.peek()) ? '1' : null));
    return n === null ? null : this.candles(n);
  }
  private usualVolume(): Expr {
    this.filledIn('You named no length for the average volume, so it is that of 20 candles.');
    return { fn: 'sma', args: [{ price: 'volume' }, { num: '20' }] };
  }
  /** "a candle closes above", "the 4 hour candle closes below": its closing price. */
  private closes(): Expr | null {
    const { r } = this;
    return this.trying(() => ((this.chart() ?? r.take('candle|bar')) && /^closes?$/.test(r.peek()) ? UNNAMED : null));
  }
  /** Lines everybody draws with the same numbers, and the candle or day before. */
  private knownLine(): Expr | null {
    const { r } = this;
    if (r.take('macd line?')) {
      this.filledIn('The MACD is the usual one: averages of 12 and 26 candles, and 9 for its signal line.');
      return MACD;
    }
    if (r.take('signal line?')) return MACD_SIGNAL;
    const band = this.trying(() => {
      r.take('bollinger|bb');
      const word = r.peek();
      if (!r.take('lower|bottom|upper|top|middle')) return null;
      if (r.take('one')) return this.last.some((c) => same(c.right, bandOf(true)) || same(c.right, bandOf(false))) ? word : null;
      return r.take('bollinger|bb band|line?') || r.take('band') ? word : null;
    });
    if (band !== null) {
      this.filledIn('The Bollinger bands are the usual ones: the average of 20 candles, and 2 standard deviations around it.');
      return band === 'middle' ? BAND_MIDDLE : bandOf(/^(upper|top)$/.test(band));
    }
    if (r.take('todays|daily close|closing')) {
      r.take('price');
      if ((this.interval ?? this.given.interval) !== '1d') return this.failShort('"today\'s close" needs candles of one day');
      return UNNAMED;
    }
    // "yesterday's five day low" is the low of the five days up to yesterday, as every low here.
    if (/^yesterdays \d+ day/.test(r.rest(3))) {
      if ((this.interval ?? this.given.interval) !== '1d') return this.failShort('"yesterday" needs candles of one day');
      r.at += 1;
      return this.value();
    }
    // "returns to the average": the one that was spoken of.
    const averages = this.last.flatMap((c) => averagesIn(c.right));
    const [average] = averages;
    if (average !== undefined && !this.besideVolume && averages.every((a) => same(a, average)) && r.take('average|mean')) return average;
    return this.trying(() => {
      const isDay = r.take('yesterdays|yesterday') || r.take('previous|prior|last day|days');
      if (!isDay && !r.take('previous|prior|last candle|candles|bar|bars')) return null;
      const price = (['open', 'high', 'low', 'close', 'volume'] as const).find((p) => r.take(p));
      if (price === undefined) return null;
      if (isDay && (this.interval ?? this.given.interval) !== '1d')
        return this.failShort('"yesterday" needs candles of one day. Say "on the daily chart", or "the 24 hour high"');
      return { of: { price }, ago: 1 };
    });
  }

  private kind(): 'sma' | 'ema' | 'rsi' | null {
    const { r } = this;
    if (r.take('rsi') || r.take('relative strength index?')) return 'rsi';
    if (r.take('ema') || r.take('exponential moving? average')) return 'ema';
    if (r.take('sma') || r.take('ma') || r.take('simple moving? average') || r.take('moving? average')) return 'sma';
    return null;
  }
  private line(kind: 'sma' | 'ema' | 'rsi', length: string): Expr {
    if (length === '1') this.fail('this would look at one candle only. Say the length in candles, as "14 RSI"');
    return { fn: kind, args: [UNNAMED, { num: length }] };
  }
}

/** The closing price, where the trader did not say of what. */
const UNNAMED: Expr = { price: 'close' };
/** "Volume is above the 20 bar average": beside the volume, an average of nothing named is the volume's own. */
const alike = (e: Expr, beside: Expr): Expr =>
  'op' in e && e.op === '*'
    ? { ...e, a: alike(e.a, beside) }
    : 'fn' in e && (e.fn === 'sma' || e.fn === 'ema') && e.args[0] === UNNAMED && 'price' in beside && beside.price === 'volume'
      ? { fn: e.fn, args: [{ price: 'volume' }, need(e.args[1])] }
      : e;

/** The high or low of the candles before this one, so that a close can be above it. */
const extreme = (up: boolean, length: string, price: PriceSeries = up ? 'high' : 'low'): Expr => ({
  of: { fn: up ? 'highest' : 'lowest', args: [{ price }, { num: length }] },
  ago: 1,
});

const averageOf = (fn: 'ema' | 'sma', length: string): Expr => ({ fn, args: [UNNAMED, { num: length }] });
export const MACD: Expr = { op: '-', a: averageOf('ema', '12'), b: averageOf('ema', '26') };
const MACD_SIGNAL: Expr = { fn: 'ema', args: [MACD, { num: '9' }] };
const BAND_MIDDLE = averageOf('sma', '20');
export const bandOf = (isUpper: boolean): Expr => ({
  op: isUpper ? '+' : '-',
  a: BAND_MIDDLE,
  b: { op: '*', a: { fn: 'stdev', args: [UNNAMED, { num: '20' }] }, b: { num: '2' } },
});
/** From which side a price comes to this level, where the level itself says so: a high from below, a low from above. */
function sideOf(e: Expr): boolean | null {
  if ('of' in e && 'fn' in e.of && /^(highest|lowest)$/.test(e.of.fn)) return e.of.fn === 'highest';
  if ('of' in e && 'price' in e.of && /^(high|low)$/.test(e.of.price)) return e.of.price === 'high';
  const text = JSON.stringify(e);
  return text === JSON.stringify(bandOf(true)) ? true : text === JSON.stringify(bandOf(false)) ? false : null;
}
const same = (a: Expr, b: Expr): boolean => JSON.stringify(a) === JSON.stringify(b);
/** The averages of prices that something was compared with. */
const averagesIn = (e: Expr): Expr[] =>
  'op' in e && e.op === '*' ? averagesIn(e.a) : 'fn' in e && (e.fn === 'sma' || e.fn === 'ema') && measureOf(e) === 'a price' ? [e] : [];
const isRsi = (e: Expr): boolean => 'fn' in e && e.fn === 'rsi';
/** What a value measures, so that a price is never compared with an RSI. A plain number goes with everything. */
function measureOf(e: Expr): string | null {
  if (same(e, MACD)) return 'the MACD';
  if ('price' in e) return e.price === 'volume' ? 'the volume' : 'a price';
  if ('of' in e) return measureOf(e.of);
  if (isRsi(e)) return 'the RSI';
  if ('op' in e) return measureOf(e.a);
  if ('fn' in e && e.args[0] !== undefined) return measureOf(e.args[0]);
  return null;
}
/** A word for a stretch of time or of candles. */
const isSpan = (word: string): boolean => /^(day|d|hour|h|minute|min|week|w|month|bar|candle|period)$/.test(one(word));

function intervalOf(ms: number): Interval | null {
  return intervalSchema.options.find((interval) => INTERVAL_MS[interval] === ms) ?? null;
}

/** `listed`: the names of all markets there are. What cannot be read is read once more with its spelling put right, and a note says so. */
export function readWords(text: string, given: Settings = {}, listed: readonly string[] = []): FromWords {
  const names = new CoinNames(listed);
  const read = (their: string): FromWords => {
    const words = wordsIn(their, names);
    const { stopped, ...got } = readOnce(words, given, names);
    const problems = got.problems.map((p) => {
      const quote = stopped.from === null ? asTheyWrote(p.text, text, readsWith(names)) : unreadIn(words, stopped.from, { text, names });
      return { ...p, text: quote, why: p.why.replace(`"${p.text}"`, () => `"${quote}"`) };
    });
    return { ...got, problems };
  };
  const first = read(text);
  // "By BTC when it falls ..." has no mistake in its grammar, and yet nothing in it buys.
  const opens = ({ rules }: FromWords): boolean => rules !== null && ('enterLong' in rules || 'enterShort' in rules);
  if (first.problems.length === 0 && opens(first)) return first;
  const { text: better, notes } = spelled(text, listed);
  if (notes.length === 0) return first;
  const second = read(better);
  if (second.problems.length > 0 ? !second.needsDays : !opens(second)) return first;
  return { ...second, notes: [...notes, ...second.notes] };
}

export interface Stopped {
  readonly at: number;
  readonly acting: string | undefined;
  readonly hasNoRule: boolean;
  /** From here on nothing was read. Null: the problem names its words itself. */
  readonly from: number | null;
}
/** The text as the reader sees it: small letters, "5 percent" for "5%", a full stop at the end of each line. */
export const wordsIn = (text: string, names: CoinNames): readonly Word[] => split(names.mark(text));
/** A few words of it in one line, as the reader sees them. */
export const readsWith =
  (names: CoinNames): Reads =>
  (text) =>
    unmarked(
      wordsIn(text, names)
        .slice(0, -1)
        .map((w) => w.text)
        .join(' '),
    );
export const partsOf = (words: readonly Word[], names: CoinNames): ReturnType<Parser['parts']> => new Parser(words, {}, names).parts();

/** The words that cannot be read, beginning with this one, as they were written. */
export function unreadIn(
  words: readonly Word[],
  at: number,
  { text, names }: { readonly text: string; readonly names: CoinNames },
): string {
  const unread = new Parser(words, {}, names).unread(at, partsOf(words, names).said);
  return asTheyWrote(unread.map((w) => unmarked(w.text)).join(' '), text, readsWith(names));
}

export function readOnce(words: readonly Word[], given: Settings, names: CoinNames): FromWords & { readonly stopped: Stopped } {
  const parser = new Parser(words, given, names);
  try {
    const read = parser.run();
    // The same is often noted twice: for the entry and for the exit.
    const notes = parser.notes.filter((n, i, all) => all.findIndex((m) => m.why === n.why && m.text === n.text) === i);
    return { ...read, problems: [], notes, needsDays: false, stopped: parser.stopped };
  } catch (error) {
    if (!(error instanceof NotUnderstood)) throw error;
    const problems = [{ line: error.line, text: error.words, why: error.message }];
    return { rules: null, settings: {}, problems, notes: [], needsDays: error.needsDays, stopped: { ...parser.stopped, from: error.from } };
  }
}
