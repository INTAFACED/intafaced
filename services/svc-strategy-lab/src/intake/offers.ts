import { parseAmount } from '@intafaced/money-math';
import type { Expr, Offer, OfferKind, Settings } from '@intafaced/strategy-lab-contract';
import { unmarked, type CoinNames } from './coins.js';
import { FIXES, STOP } from './fixes.js';
import type { Draft } from './intake.js';
import { swapsANumber } from './numbers.js';
import { inPlainWords } from './plain.js';
import type { Unclear } from './talk/phrases.js';
import { spelled } from './spelling.js';
import { asTheyWrote } from './quote.js';
import { oursFor, toStart, type OurRule, type Side } from './rules-of-ours.js';
import { EMPTY, partsOf, readsWith, wordsIn, type Stopped, type Word } from './words.js';

/**
 * What stands beside a text the lab could not read: up to three whole ideas near it. Each is found by changing as little as possible until the
 * reader itself understands it, is then written anew from what was understood, and is read once more. So nothing is offered that the lab would
 * refuse, and every change is named.
 */

export type Lacks = 'entry' | 'coin' | 'stop';
/** A reading against the words it was made from: what it took for granted there, and whether they can be meant so at all. */
export interface Held {
  readonly guesses: readonly Unclear[];
  readonly holds: boolean;
}
/** What the reader makes of some words. */
export type Tried =
  | { readonly draft: Draft; readonly heldTo: (text: string) => Held }
  | { readonly lacks: readonly Lacks[] }
  | { readonly stopped: Stopped; readonly why: string }
  | null;
export interface Asked {
  readonly text: string;
  readonly form: Settings;
  readonly names: CoinNames;
  readonly listed: readonly string[];
  readonly tryOut: (words: readonly Word[]) => Tried;
}

interface State {
  readonly words: readonly Word[];
  readonly cost: number;
  /** What was changed, in whole sentences. */
  readonly changed: readonly string[];
  /** Their words as they came, and those of them that a change speaks of. What is neither here nor there any more was left out. */
  readonly base: readonly Word[];
  readonly spoken: ReadonlySet<Word>;
  /** Words of ours. They are never left out again. */
  readonly made: ReadonlySet<Word>;
  /** One of our rules that stands for an entry of theirs. */
  readonly ours: OurRule | null;
}

/** How many words are read in all while looking. A long text gets fewer tries, so that nobody waits for somebody else's. */
const MOST_WORDS_READ = 4000;
const MOST_WORDS = 150;
const noCoin = (coin: string): string => `The lab found no coin in your words that it can test, so this is ${coin}.`;
const NO_COIN = noCoin('BTC');
const noStop = (percent: string): string => `The lab tests nothing without a stop. Here it is ${percent}%.`;

/** "Not oversold" is no reason to offer "oversold". */
const NOT_SO = /\b(not|no|never|dont|doesnt|didnt|isnt|arent|wont|cant|without|except|avoid|unless|neither|nor)\b/;
const NOT =
  /^(not|no|never|dont|doesnt|didnt|isnt|arent|wont|cant|without|except|avoid|unless|until|till|instead|otherwise|neither|nor|opposite)$/;
/** What a phrase can begin with, or what can stand right after one. */
const JOINT =
  /^([.,;:()]|when|whenever|if|once|while|and|or|but|then|for|after|before|with|without|unless|until|because|so|since|as|in|on|at|during|within|from|buy|sell|short|long|cover|close|exit|stop|take|target|use)$/;
const VERB =
  /^(is|are|has|have|above|below|under|over|crosses|cross|closes|rises|falls|drops|breaks|goes|gets|hits|touches|trades|[<>]=?)$/;
/** After one of these something has to come. */
const HANGS =
  /^(is|are|has|been|by|of|the|a|an|its|to|than|at|least|most|above|below|under|over|crosses|cross|falls|drops|rises|dips|up|down|times|between|[<>]=?)$/;
const isActing = (word: string): boolean => /^(buy|long|short|sell|cover|close|exit)$/.test(word);

const asWords = (text: string, line = 1): Word[] => text.split(' ').map((word) => ({ text: word, line }));
const textOf = (words: readonly Word[]): string => unmarked(words.map((w) => w.text).join(' '));
const sayPercent = (text: string): string =>
  text
    .replace(/ percent\b/g, '%')
    .replace(/\brsi\b/g, 'RSI')
    .replace(/\bema\b/g, 'EMA')
    .replace(/\bsma\b/g, 'SMA')
    .replace(/\bmacd\b/g, 'MACD')
    .replace(/\bbollinger\b/g, 'Bollinger');

const startOf = (words: readonly Word[], cost: number, changed: readonly string[]): State => ({
  words,
  cost,
  changed,
  base: words,
  spoken: new Set(),
  made: new Set(),
  ours: null,
});
/** What a rule can look at. A word beside it can make it another thing: "MACD histogram", "yesterday's volume". */
const MEASURE = /^(rsi|macd|ema|sma|ma|average|volume|price|bands?|vwap|atr|adx|signal)$/;
/** "You did not say ..." is only true where nothing that says it was left out. */
const CLAIMS: readonly (readonly [RegExp, RegExp])[] = [
  [
    /^You did not say (?:which way|from which side)/,
    /\b(from|up|down|upwards?|downwards?|lower|higher|above|below|under|over|less|more|falls?|rises?|drops?|climbs?)\b/,
  ],
  [
    /^You did not say in what time/,
    /\b(minutes?|min|hours?|days?|weeks?|months?|bars?|candles?|today|yesterday|overnight|daily|weekly|hourly|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b/,
  ],
  [/^You did not say how long/, /\b\d+ (?:day|hour|week|bar|candle|period)\b/],
];
/** Left out on its own, it changes nothing. */
const TRIFLE = /^(price|it|get|current|itself|touches|everything|all|my)$/;
/** Each stretch of their words that is not used any more, as they wrote it. */
function leftOut({ base, words, spoken }: State): string[] {
  const still = new Set(words);
  const out: string[] = [];
  let run: string[] = [];
  for (const word of [...base, { text: '.', line: 0 }]) {
    const isMark = /^[.,;:()]$/.test(word.text);
    if (!isMark && !still.has(word) && !spoken.has(word)) run.push(unmarked(word.text));
    else if (/^[,:]$/.test(word.text) && !still.has(word) && !spoken.has(word) && run.length > 0) run.push(word.text);
    else if (word.text !== ',' || !still.has(word) || run.length > 0) {
      const text = run
        .join(' ')
        .replace(/( (?:[,:]|on|at|and|with|when|if))+$/, '')
        .replace(/^(?:and|or|but|then|when|if|while) /, '');
      if (text.split(' ').some((said) => said !== '' && !EMPTY.has(said) && !JOINT.test(said) && !TRIFLE.test(said))) out.push(text);
      run = [];
    }
  }
  return out;
}

/** Bought at 600 and sold at 650 or below: that is sold in the same moment. */
function isOutAtOnce(enter: Expr | undefined, exit: Expr | undefined): boolean {
  const [a, b] = [limitOf(enter), limitOf(exit)];
  if (a === null || b === null || a.of !== b.of) return false;
  return b.up ? parseAmount(a.at) >= parseAmount(b.at) : parseAmount(a.at) <= parseAmount(b.at);
}
function limitOf(e: Expr | undefined): { readonly of: string; readonly up: boolean; readonly at: string } | null {
  if (e === undefined) return null;
  const [a, b] = 'op' in e ? [e.a, e.b] : 'fn' in e ? [e.args[0], e.args[1]] : [undefined, undefined];
  const op = 'op' in e ? e.op : 'fn' in e ? (e.fn === 'crossover' ? '>' : e.fn === 'crossunder' ? '<' : undefined) : undefined;
  if (a === undefined || b === undefined || op === undefined || !/^[<>]/.test(op) || !('num' in b)) return null;
  return { of: JSON.stringify(a), up: op.startsWith('>'), at: b.num };
}

/** An amount is a size only where the words say so: "$500 per trade", "with $500", "buy $500 of". "In $500 steps" is none. */
function speaksOfSize(text: string, size: NonNullable<Settings['size']>): boolean {
  const money = `${('usd' in size ? size.usd : size.percentOfMoney).replace(/\.0+$/, '').replace('.', '\\.')}(?:\\.0+)? (?:percent|usd)`;
  const before =
    '\\b(?:use|using|with|put|putting|invest|investing|spend|spending|size|sized|bet|betting|allocate|each|position|stake|amount|only|just|buy|buying|long|short|for)(?: (?:of|is|a|an|in|about|around|only|just|like|my|size|position|:|=))* ';
  const after =
    ' (?:(?:of|worth|per|each|a|an|the|my|every|total|,) )*(?:trades?|positions?|orders?|time|entry|size|worth|money|account|capital|equity|balance|portfolio|funds|bankroll|cash|stake|each)\\b';
  const isOther =
    '(?! (?:stop|sl|steps?|apart|moves?|risk|below|above|under|over|from|up|down|drop|dip|higher|lower|off|gain|profit|target|tp|trail))';
  return (
    new RegExp(`${before}${money}${isOther}|${money}${after}`).test(text) || ('percentOfMoney' in size && !new RegExp(money).test(text))
  );
}
const PARTLY =
  /\b(?:mov|trail|rais|bring|pull|shift|slid)\w* (?:(?:the|my|your|a) )*(?:stop|sl)\b|\bbreak ?-?even\b|\bscale\b|\b(?:thirds?|half|halves|quarters?|partials?|partially|the rest)\b/i;
/** "Start with $10,000" is the money in the account, and "$30 per coin" is a move of the price. Neither is the size of a trade. */
const NO_SIZE = /\b(?:start(?:s|ing|ed)?|begin(?:s|ning)?|initial) (?:\w+ ){0,3}?\d+(?:\.\d+)? usd\b|\b(?:per|a|each) coin\b/;
/** "1.5% above the high", "at the session low, at most 2.5%": such a stop hangs on a line of the chart, and its number alone is another stop. */
const LINE_STOP =
  /\b(?:stop|sl)\b(?:[^.;]|\.(?=\d)){0,40}? percent (?:above|below|under|over|past|beyond) (?!(?:(?:the|my|our|where|what) )*(?:entry|entered|price|buy|bought|fill|it|i|we)\b)|\b(?:stop|sl)\b(?: loss)?(?: (?:is|at|goes|just|right|set|put|placed|under|below|above|over|beyond|behind|near|on|the|a|an|my))+ (?:\w+ ){0,4}?(?:low|high|lows|highs|wick|ema|sma|ma|band|vwap|swing|line|support|resistance)\b/;
/** A time of the day or a year that became a price of one or two digits, or of four. */
const TIMES = /\b(\d{1,2})(?: ?: ?\d\d\b| ?(?:am|pm|utc|gmt|o'?clock)\b)|\b(?:in|over|during|since|of|from|for|on) (20[12]\d)\b/gi;

class Search {
  private wordsRead = 0;
  private readonly open: State[] = [];
  private readonly seen = new Set<string>();
  private readonly found = new Map<string, { readonly offer: Offer; readonly out: number }>();
  /** The words that name coin, candles, size, stop and target. They are never left out. */
  private readonly kept: ReadonlySet<Word>;
  private readonly settings: Settings;
  /** Those of them that stand in their own words. The others only stood in the form. */
  private readonly wrote: Settings;
  private readonly words: readonly Word[];
  private readonly better: Pick<State, 'words' | 'changed'> | null;
  private readonly side: Side;
  private readonly namesStop: boolean;

  constructor(private readonly asked: Asked) {
    this.words = wordsIn(asked.text, asked.names);
    const { text: better, notes } = spelled(asked.text, asked.listed);
    this.better = notes.length === 0 ? null : { words: wordsIn(better, asked.names), changed: notes.map((n) => `${n.why}.`) };
    const [mine, theirs] = [partsOf(this.words, asked.names), partsOf(this.better?.words ?? [], asked.names)];
    this.wrote = { ...theirs.settings, ...mine.settings };
    // What is risked is no size, and here it would be taken for one.
    if (/\brisk/.test(textOf(this.words)) && !/\brisk reward\b/.test(textOf(this.words))) {
      const { size: _, ...others } = this.wrote;
      this.wrote = others;
    }
    if (this.wrote.size !== undefined && (NO_SIZE.test(textOf(this.words)) || !speaksOfSize(textOf(this.words), this.wrote.size))) {
      const { size: _, ...others } = this.wrote;
      this.wrote = others;
    }
    if (LINE_STOP.test(textOf(this.words))) {
      const { stopPercent: _, ...others } = this.wrote;
      this.wrote = others;
    }
    // "At 3% profit move the stop" and "a third at 80" are no target for the whole trade.
    if (PARTLY.test(asked.text)) {
      const { takeProfitPercent: _, ...others } = this.wrote;
      this.wrote = others;
    }
    // The coin they wrote is the one they mean, whatever stands beside the words.
    // "BTC falls and ETH is up, so I buy PEPE": the one that is bought, and not the first one named.
    const traded = this.words.flatMap((w, i) => {
      const before = this.words[i - 1]?.text ?? '';
      const coin = isActing(before) || /^(?:buying|longing|shorting)$/.test(before) ? asked.names.find(w.text) : null;
      return coin === null ? [] : [coin];
    })[0];
    if (traded !== undefined && this.wrote.coin !== undefined) {
      const { coin: _, ...others } = this.wrote;
      this.wrote = 'coin' in traded ? { ...others, coin: traded.coin } : others;
    }
    this.settings = { ...this.wrote, ...asked.form, ...(this.wrote.coin === undefined ? {} : { coin: this.wrote.coin }) };
    this.kept = new Set([...mine.said, ...theirs.said]);
    const text = textOf(this.words);
    this.namesStop = /\b(stop|loss|sl|cut)\b/.test(
      text.replace(/\b(?:no|without (?:a|any)?) ?stop\b|\b(?:move|trail) (?:the |my )?stop\b/g, ''),
    );
    this.side = /\b(short|shorting)\b/.test(text) && !/\b(?:buy(?! back)|long|short (?:ema|sma|ma|term))\b/.test(text) ? 'short' : 'long';
  }

  run(): Offer[] {
    if (this.words.length <= MOST_WORDS) this.push(startOf(this.words, 0, []));
    if (this.better !== null && this.better.words.length <= MOST_WORDS) this.push(startOf(this.better.words, 0.3, this.better.changed));
    let limit = Infinity;
    while (this.open.length > 0 && this.found.size < 3 && this.wordsRead < MOST_WORDS_READ) {
      this.open.sort((a, b) => a.cost - b.cost);
      const state = this.open.shift();
      if (state === undefined || state.cost > limit) break;
      this.next(state);
      // The second and third have to be about as near as the first.
      if (this.found.size > 0 && limit === Infinity) limit = state.cost + 1.6;
    }
    if (this.found.size === 0) this.fromParts();
    // What leaves out the least comes first.
    return [...this.found.values()].sort((a, b) => a.out - b.out).map(({ offer }) => offer);
  }

  private push(state: State): void {
    const key = textOf(state.words);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.open.push(state);
  }

  private next(state: State): void {
    this.wordsRead += state.words.length;
    const tried = this.asked.tryOut(state.words);
    if (tried === null) return;
    if ('draft' in tried) return this.hold(state, tried);
    if ('lacks' in tried) return this.fill(state, tried.lacks);
    if (tried.why.includes('belongs together')) this.brackets(state, tried.stopped.at);
    this.repair(state, tried.stopped);
  }

  /** What is missing altogether. */
  private fill(state: State, lacks: readonly Lacks[]): void {
    const add = (words: string, cost: number, changed: string): void =>
      this.push({ ...state, words: [...state.words, ...asWords(words)], cost: state.cost + cost, changed: [...state.changed, changed] });
    if (lacks.includes('entry')) {
      // "Sell BTC when it falls 5% in a day", and nothing was bought before.
      const i = state.words.findIndex((w) => w.text === 'sell');
      if (i < 0) return this.enterWith(state, state.words.length, true);
      const said = textOf(this.words);
      const back = state.words.findIndex((w, j) => w.text === 'back' && state.words[j - 1]?.text === 'buy');
      if (back >= 0)
        this.push({
          ...state,
          words: state.words.filter((_, j) => j !== back),
          cost: state.cost + 0.4,
          changed: [...state.changed, 'A test begins with nothing bought. So it waits until it can buy, and sells after that.'],
          spoken: new Set([...state.spoken, ...state.words.slice(back, back + 1)]),
        });
      if (/\b(my|mine|everything|all|holdings?|bags?)\b/.test(said) && !/\bshort\b/.test(said)) return;
      // Where something was left out, that may have been what they buy on. What they sell on is no idea of its own then.
      if (leftOut(state).length > 0) return;
      return this.push({
        ...state,
        words: state.words.map((w, j) => (j === i ? { ...w, text: 'short' } : w)),
        spoken: new Set([...state.spoken, ...state.words.slice(i, i + 1)]),
        cost: state.cost + 0.5,
        changed: [
          ...state.changed,
          'Nothing was bought before, so this sells short: it earns when the price falls and loses when it rises.',
        ],
      });
    }
    if (lacks.includes('coin')) return add('btc .', 0.5, NO_COIN);
    // Where only the stop is missing, it is the one thing to choose.
    for (const [i, stop] of (state.changed.length === 0 && state.ours === null && leftOut(state).length === 0
      ? [STOP, '3', '10']
      : [STOP]
    ).entries())
      add(`stop ${stop} percent .`, 0.5 + i / 10, this.namesStop ? `The lab could not read your stop. Here it is ${stop}%.` : noStop(stop));
  }

  /** "Get out of SOL if it loses 5%" says nothing about getting in, so no rule of ours is near it. */
  private get isOnlyExit(): boolean {
    const text = textOf(this.words).replace(/\b(?:close|exit|out of|leave)\b[^.;,]*?\b(?:long|short)\b/g, 'close');
    return (
      /^(?:(?:i|we|please|want|to|would|like|get|me) )*(?:sell|close|exit|out|leave|cover)\b/.test(text) &&
      !/\b(?:buy|buying|long|short|shorting|enter|entry|in on|be in|hold|own)\b/.test(text)
    );
  }

  /** One of our rules where theirs could not be read. Only if their words name something near it. */
  private enterWith(state: State, at: number, needsAction: boolean): void {
    if (state.ours !== null || this.isOnlyExit) return;
    const theirs = leftOut(state).join(' ');
    const text = theirs === '' ? textOf(this.words.filter((w) => !this.kept.has(w))) : theirs;
    if (NOT_SO.test(text)) return;
    for (const [i, ours] of oursFor(text, this.side, (word) => this.asked.names.find(word) !== null).entries()) {
      const rule = `${needsAction ? (this.side === 'long' ? 'buy ' : 'short ') : ''}when ${ours.enter} .`;
      this.push({
        ...state,
        words: [...state.words.slice(0, at), ...asWords(rule), ...state.words.slice(at)],
        cost: state.cost + 1 + i / 10,
        ours,
      });
    }
  }

  /** "A and B or C" can mean two things, and both are offered. */
  private brackets(state: State, at: number): void {
    const { words } = state;
    const start = words.slice(0, at).findLastIndex((w) => /^(?:when|whenever|if|once|while)$/.test(w.text)) + 1;
    const rule = words.slice(start, at);
    const joins = rule.flatMap((w, i) => (/^(?:and|or)$/.test(w.text) ? [i] : []));
    const [one, two] = joins;
    if (start === 0 || one === undefined || two === undefined || joins.length > 2 || rule.some((w) => /^[(),;]$/.test(w.text))) return;
    const line = words[start]?.line;
    const inBrackets = (from: number, to: number): Word[] => [
      ...words.slice(0, start + from),
      ...asWords('(', line),
      ...words.slice(start + from, start + to),
      ...asWords(')', line),
      ...words.slice(start + to),
    ];
    for (const [i, made] of [inBrackets(0, two), inBrackets(one + 1, rule.length)].entries())
      this.push({
        ...state,
        words: made,
        cost: state.cost + 0.4 + i / 10,
        changed: [
          ...state.changed,
          'With "and" and "or" in one rule it can mean two things. The brackets show what belongs together here.',
        ],
      });
  }

  private repair(state: State, { at, acting, hasNoRule }: Stopped): void {
    const { words } = state;
    if (hasNoRule && acting?.startsWith('enter') === true) this.enterWith(state, at, false);
    this.coins(state, at);
    this.fix(state, at, acting ?? (this.side === 'long' ? 'enterLong' : 'enterShort'));
    for (let from = Math.max(0, at - 6); from <= at; from += 1)
      for (let to = Math.max(from + 1, at); to <= Math.min(words.length, at + 14); to += 1) this.leaveOut(state, from, to);
  }

  private fix(state: State, at: number, acting: string): void {
    const { words } = state;
    const text = words.map((w) => w.text).join(' ');
    const indexAt = (char: number): number => (char === 0 ? 0 : text.slice(0, char).trimEnd().split(' ').length);
    for (const { is, to } of FIXES)
      for (const m of text.matchAll(new RegExp(is.source, 'g'))) {
        const [from, end] = [indexAt(m.index), indexAt(m.index + m[0].trimEnd().length)];
        // Only where the reader stopped: what it can read stays as it is.
        if (at < from - 1 || at > end) continue;
        const around = {
          dropped: leftOut(state).join(' '),
          before: text.slice(0, m.index).trimEnd(),
          after: text.slice(m.index + m[0].length),
          acting,
        };
        for (const [i, [put, changed]] of to(m, around).entries()) {
          const made = asWords(put, words[from]?.line);
          this.push({
            ...state,
            words: [...words.slice(0, from), ...made, ...words.slice(end)],
            cost: state.cost + 0.5 + i / 10,
            changed: [...state.changed, changed],
            spoken: new Set([...state.spoken, ...words.slice(from, end)]),
            made: new Set([...state.made, ...made]),
          });
        }
      }
  }

  /** A coin whose name is an ordinary word, and a second market. */
  private coins(state: State, at: number): void {
    const { names } = this.asked;
    const { words } = state;
    const coins = words.map((w) => names.find(w.text));
    const named = [...new Set(coins.flatMap((c) => (c !== null && 'coin' in c ? [c.coin] : [])))];
    const replaced = (is: (i: number) => boolean, name: string, changed: string): void =>
      this.push({
        ...state,
        // "If BTC RSI is under 30": the RSI is that of the market anyway.
        words: words.flatMap((w, i) => (!is(i) ? [w] : MEASURE.test(words[i + 1]?.text ?? '') ? [] : [{ ...w, text: names.sure(name) }])),
        spoken: new Set([...state.spoken, ...words.filter((_, i) => is(i))]),
        cost: state.cost + 0.7,
        changed: [...state.changed, changed],
      });
    if (named.length > 1)
      for (const coin of named) {
        const others = named.filter((c) => c !== coin).join(' and ');
        replaced(
          (i) => {
            const c = coins[i];
            return c !== null && c !== undefined && 'coin' in c;
          },
          coin,
          `The lab looks at one market in a test. Here all of it is about ${coin}, and nothing about ${others}.`,
        );
      }
    const [word, asks] = [words[at]?.text ?? '', coins[at]];
    if (named.length === 0) {
      const i =
        asks !== null && asks !== undefined && 'ask' in asks
          ? at
          : coins.findIndex((c, j) => c !== null && 'ask' in c && JOINT.test(words[j - 1]?.text ?? ''));
      const meant = coins[i];
      if (meant !== null && meant !== undefined && 'ask' in meant)
        replaced(
          (j) => j === i,
          meant.name,
          meant.name.toLowerCase() === unmarked(words[i]?.text ?? word)
            ? `“${unmarked(words[i]?.text ?? word)}” is taken as the coin ${meant.name}.`
            : `${meant.name.slice(1)} is traded here a thousand at a time, as ${meant.name}.`,
        );
    }
  }

  private leaveOut(state: State, from: number, to: number): void {
    const { words } = state;
    const out = words.slice(from, to);
    const [before, after] = [words[from - 1]?.text ?? '.', words[to]?.text ?? '.'];
    if (out.some((w) => /^[.;]$/.test(w.text)) || out.slice(1).some((w) => w.text === ',')) return;
    const rest = [...words.slice(0, from), ...words.slice(to)];
    // "It feels right to me", "whales told me": ME is a market too, and among other words, behind no order, it is no coin.
    // Only where the coin is plain without it: "buy near when ..." still means NEAR.
    const isNamed = rest.some((w) => 'coin' in (this.asked.names.find(w.text) ?? {}));
    const others = out.filter((w) => !JOINT.test(w.text) && this.asked.names.find(w.text) === null);
    const isWord = (w: Word): boolean => {
      const [coin, first] = [this.asked.names.find(w.text), out.find((x) => !JOINT.test(x.text))];
      return (
        isNamed &&
        coin !== null &&
        'ask' in coin &&
        others.length > 1 &&
        !isActing(first === w ? before : (out[out.indexOf(w) - 1]?.text ?? ''))
      );
    };
    const isCoin = (w: Word): boolean => this.asked.names.find(w.text) !== null && !(out.includes(w) && isWord(w));
    // "Pepe" is a coin, only written otherwise. "Near" can be an ordinary word.
    const isCoinAsked = out.some((w) => {
      const coin = this.asked.names.find(w.text);
      return coin !== null && 'ask' in coin && coin.name.toLowerCase() !== unmarked(w.text);
    });
    if (isCoinAsked) return;
    const coin = rest.some(isCoin) ? undefined : out.find(isCoin);
    // One of two markets is never left out in passing.
    const nameOf = (w: Word): string => JSON.stringify(this.asked.names.find(w.text));
    if (coin === undefined && out.some((w) => isCoin(w) && !rest.some((r) => nameOf(r) === nameOf(w)))) return;
    // In "falls below 60000 and then climbs above 62000" the last step is the one that counts.
    const isStep = (before === 'then' || out.some((w) => w.text === 'then')) && !out.some((w) => isActing(w.text));
    if (isStep || (out.some((w) => w.text === 'rest') && !/^[.,;]$/.test(after))) return;
    if (out.some((w) => this.kept.has(w) && !isCoin(w))) return;
    const begins = JOINT.test(out[0]?.text ?? '') || /^([.,;:]|and|or|but|then)$/.test(before);
    // Only a whole phrase goes. "During US hours" without "US" would be "during hours".
    // Beside that only what is bought: "corn" in "buy corn when ...", "the first time" in "buy the first time BTC ...".
    const isThing =
      isActing(before) &&
      out.every((w) => !/^\d|^percent$/.test(w.text) && !NOT.test(w.text)) &&
      isCoin(words[to] ?? { text: '', line: 0 });
    const isObject =
      isActing(before) && JOINT.test(after) && out.every((w) => !/^\d|^percent$/.test(w.text) && !JOINT.test(w.text) && !NOT.test(w.text));
    if (!isThing && !isObject && (!begins || !JOINT.test(after))) return;
    // "Never sell BTC below 60000, buy when ...": the coin of the sentence stays when its clause goes.
    if (coin !== undefined && !(/^[.,;:]$/.test(before) && /^[.,;]$/.test(after))) return;
    // "Not above 9" without its "not" is the opposite. So all of what a "not" speaks of goes with it, or nothing.
    if (out.some((w) => NOT.test(w.text)) && !/^[.,;]$/.test(after) && out.map((w) => w.text).join(' ') !== 'otherwise') return;
    if (out.some((w) => isActing(w.text)) && !/^([.,;]|and|stop|take)$/.test(after)) return;
    const content = out.filter((w) => !EMPTY.has(w.text) && !JOINT.test(w.text));
    if (content.length === 0 || out.some((w) => state.made.has(w))) return;
    // A stop is taken over or named as not readable, and never left out as if there had been none.
    if (/^(?:(?:with|a|the|and) )*(?:stop|sl)\b.*\d/.test(textOf(out).replace(/^[,:] /, ''))) return;
    // "Stop at 60000" without "stop" would sell at 60000.
    if (
      out.some((w) => /^(stop|sl|loss|target|tp|profits?|max)$/.test(w.text)) &&
      /^(\d|at$|is$|of$|to$|above$|below$|under$|over$)/.test(after)
    )
      return;
    const last = out.at(-1)?.text ?? '';
    if (MEASURE.test(before) && !JOINT.test(out[0]?.text ?? '') && !JOINT.test(after)) return;
    if (MEASURE.test(after) && !JOINT.test(last) && !EMPTY.has(last)) return;
    // "RSI goes from below 30 to above 30" without "RSI goes" would speak of the price.
    if (/^(from|to|at|in|on|for|as|within|during)$/.test(after) && out.some((w) => MEASURE.test(w.text))) return;
    // "ADX is below 30" without "ADX" would speak of the price, and "falls 6% and recovers 1%" without the middle would fall 1%.
    const next = words.slice(to).find((w) => !/^([.,;:]|and|or|but)$/.test(w.text))?.text ?? '';
    // "RSI is strong, above 60": what stands after the comma still speaks of the RSI.
    if (VERB.test(next) && out.some((w) => w.text !== 'price' && MEASURE.test(w.text))) return;
    const hasNoSubject =
      VERB.test(after) && !(/^(and|or|but)$/.test(out.at(-1)?.text ?? '') && out.some((w) => /^(price|it)$/.test(w.text)));
    // "2 hours after RSI" without "hours after" would be the RSI of 2.
    // And "the 50 day line" without "day line" would be a price of 50.
    if (/^\d/.test(before) && !(JOINT.test(out[0]?.text ?? '') && JOINT.test(after))) return;
    // "At 3.20 and out" without its "out" would buy at what comes after it.
    if (out.at(-1)?.text === 'out') return;
    if (hasNoSubject || HANGS.test(before) || HANGS.test(out.at(-1)?.text ?? '')) return;
    this.push({
      ...state,
      words: coin === undefined ? rest : [...rest, { text: '.', line: coin.line }, { ...coin }, { text: '.', line: coin.line }],
      cost: state.cost + 0.8 + content.length * 0.4,
    });
  }

  /** What the lab would refuse in their words is no offer either, unless its guess is named. */
  private hold(state: State, { draft, heldTo }: Extract<Tried, { draft: Draft }>): void {
    const { guesses, holds } = heldTo(state.words === this.words ? this.asked.text : textOf(state.words));
    // "Below the 50 and above the 200" can never be so with two prices, and often with two averages.
    this.asAverage(state, guesses);
    if (!holds || guesses.some(({ guess }) => guess === null)) return;
    this.finish({ ...state, changed: [...state.changed, ...guesses.flatMap(({ guess }) => guess ?? [])] }, draft);
  }
  /** "Below the 50" is the average of 50 candles far more often than a price of $50, so that one stands first. */
  private asAverage(state: State, guesses: readonly Unclear[]): void {
    const lines = new Set(guesses.flatMap(({ words }) => /^the (\d{1,3})$/.exec(words)?.[1] ?? []));
    if (lines.size === 0) return;
    const text = textOf(this.words);
    const kind = /\bsma\b/.test(text) && !/\bema\b/.test(text) ? 'sma' : 'ema';
    const isLine = (i: number): boolean => lines.has(state.words[i]?.text ?? '') && state.words[i - 1]?.text === 'the';
    const words = state.words.flatMap((w, i) => (isLine(i) ? [w, { text: kind, line: w.line }] : [w]));
    const tried = this.asked.tryOut(words);
    this.wordsRead += words.length;
    if (tried === null || !('draft' in tried)) return;
    const changed = [...lines].map((n) => `“The ${n}” is taken as the average of the last ${n} candles, the ${n} ${kind.toUpperCase()}.`);
    this.hold({ ...state, words, changed: [...state.changed, ...changed] }, tried);
  }

  private finish(state: State, draft: Draft): void {
    const { signal, takeProfitPercent } = draft.strategy;
    const leaves = signal.kind === 'rules' && (signal.exitLong !== undefined || signal.exitShort !== undefined);
    if (state.ours !== null && !leaves && takeProfitPercent === undefined) {
      const words = [...state.words, ...asWords(`${this.side === 'long' ? 'sell' : 'cover'} when ${state.ours.leave} .`)];
      return this.push({ ...state, words, cost: state.cost + 0.01 });
    }
    this.offer(state, draft, state.ours === null && this.isMostlyTheirs(state) ? 'almost' : 'like_it');
  }

  /** More of their rule is there than was left out. */
  private isMostlyTheirs(state: State): boolean {
    const out = leftOut(state).flatMap((text) => text.split(' '));
    if (out.length > 0 && state.changed.includes(NO_COIN)) return false;
    // After a "but" comes what matters to them.
    const kept = new Set([...state.words, ...state.spoken]);
    if (state.base.some((w, i) => state.base[i - 1]?.text === 'but' && !kept.has(w))) return false;
    const isRule = (word: string): boolean => !EMPTY.has(word) && !JOINT.test(word);
    const still = new Set(state.words);
    const there = state.base.filter((w) => (still.has(w) || state.spoken.has(w)) && !this.kept.has(w) && isRule(w.text));
    return out.filter(isRule).length <= there.length;
  }

  private offer(state: State, draft: Draft, kind: OfferKind): void {
    const { names, tryOut } = this.asked;
    if (this.found.has(draft.hash) || this.found.size === 3) return;
    const { signal } = draft.strategy;
    if (signal.kind !== 'rules') return;
    const isSame = (a: unknown, b: unknown): boolean => a !== undefined && JSON.stringify(a) === JSON.stringify(b);
    // Going in and out for the same reason is no idea.
    if (isSame(signal.enterLong, signal.exitLong) || isSame(signal.enterShort, signal.exitShort)) return;
    if (isOutAtOnce(signal.enterLong, signal.exitLong) || isOutAtOnce(signal.enterShort, signal.exitShort)) return;
    const theirs = leftOut(state).join(' ');
    if (CLAIMS.some(([claim, against]) => state.changed.some((c) => claim.test(c)) && against.test(theirs))) return;
    const text = inPlainWords(draft.strategy, draft.notNamed);
    if (text === null) return;
    if (NO_SIZE.test(textOf(this.words)) && draft.strategy.size !== undefined && 'usd' in draft.strategy.size) return;
    if (swapsANumber(this.asked.text, text)) return;
    // "At 06:00 UTC" is a time and never a price of 6.
    if ([...this.asked.text.matchAll(TIMES)].some(([, hour, year]) => new RegExp(`price [a-z ]*\\b${hour ?? year}(?!\\.?\\d)`).test(text)))
      return;
    if (/\b(?:when|and|or) (the [^.,]+?) (?:is|crosses) (?:above|below) \1(?=[.,]| and | or )/.test(text)) return;
    // "Buy $500 when ..., above the 20 EMA" names a size and no price.
    if (/\bwhen \d[\d.]* is (?:above|below)/.test(text)) return;
    // "Short when the RSI comes back through 70, cover at 45" is an RSI of 45, unless they wrote it as money.
    const [, level] = /\bprice is (?:at or )?(?:above|below) (\d+(?:\.\d+)?)(?= ?[.,]| and | or |$)/.exec(text) ?? [];
    const isMoney = level !== undefined && (this.asked.text.includes(`$${level}`) || this.asked.text.includes(`${level}$`));
    if (level !== undefined && Number(level) <= 100 && !isMoney && /\brsi\b/.test(textOf(this.words))) return;
    // What is offered is read once more, with what stands beside the text. It has to give the very same rules.
    const again = tryOut(wordsIn(text, names));
    if (again === null || !('draft' in again) || again.draft.hash !== draft.hash) return;
    // What the reader made of their words on its own, and will no longer say of ours.
    const isTold = new Set(again.draft.notes.map((n) => n.why));
    // The usual lengths stand in the text itself, and the read-back names them once more.
    const isNew = ({ why }: { readonly why: string }): boolean =>
      state.ours === null && !isTold.has(why) && !/\busual\b|^You named no length/.test(why);
    const taken = draft.notes.filter(isNew).map((n) => (n.text === '' ? n.why : `“${n.text}” is ${n.why}.`));
    const said = [...this.said(state, draft, kind), ...state.changed, ...taken];
    const changed = [...said, ...this.notSoHere(said, draft)];
    // The lab refused their words. An offer that cannot say what it does otherwise would only look like them.
    if (changed.length === 0) return;
    this.found.set(draft.hash, { offer: { kind, text, changed }, out: leftOut(state).join(' ').split(' ').length });
  }

  /** What their stop, their size or their buying was, and here is not. */
  private notSoHere(said: readonly string[], draft: Draft): string[] {
    const text = textOf(this.words);
    const { stopPercent } = draft.strategy;
    const isSaid = (what: RegExp): boolean => said.some((one) => what.test(one));
    return [
      ...(/\btrail/.test(text) && !isSaid(/trailing/)
        ? [`Your stop follows the price. Here it stays where it is, ${stopPercent}% from the entry.`]
        : /\bstop\b(?:[^.;]|\.(?=\d)){0,40}? percent (?:above|below|under|over|past|beyond) (?!(?:(?:the|my|our|where|what) )*(?:entry|entered|price|buy|bought|fill|it|i|we)\b)/.test(
              text,
            )
          ? [`Your stop is measured from a line. Here it is ${stopPercent}% from the entry.`]
          : []),
      ...(/\brisk(?:ing|s)?\b/.test(text) && !/\brisk reward\b/.test(text) && !isSaid(/risk/)
        ? ['What you want to risk is not worked into it.']
        : []),
      ...(/\b(?:average (?:price|entry|cost)|dca|add (?:another|more)|adding|another \d+ (?:percent|usd)|buy more)\b/.test(text) &&
      !isSaid(/one trade runs/)
        ? ['Here one trade runs at a time, and nothing is added to it.']
        : []),
    ];
  }

  /** Words of a state as they typed them, also where only the text with its spelling put right was understood. */
  private asTyped(words: string): string {
    const { text, names, listed } = this.asked;
    const reads = readsWith(names);
    return asTheyWrote(words, text, reads, (typed) => reads(spelled(typed, listed).text));
  }

  /** What became of their words. */
  private said(state: State, draft: Draft, kind: OfferKind): string[] {
    const { ours } = state;
    const dropped = leftOut(state);
    const { signal, takeProfitPercent } = draft.strategy;
    const isShort = signal.kind === 'rules' && signal.enterLong === undefined;
    const does = isShort ? ['sells short', 'covers'] : ['buys', 'sells'];
    // With their own letters, as the refusal above it quotes them.
    const left = dropped.map((words) => `“${this.asTyped(words)}”`).join(' and ');
    if (ours === null) {
      const isOpen =
        signal.kind === 'rules' && signal.exitLong === undefined && signal.exitShort === undefined && takeProfitPercent === undefined;
      const lostExit = isOpen && dropped.some((words) => /\b(sell|cover|exit|close|out)\b/.test(words));
      const lost = lostExit ? ' So nothing but the stop ends a trade here.' : '';
      return left === ''
        ? []
        : [
            `${kind === 'almost' ? 'Left out' : 'This is only a part of your idea. Left out is'} ${left}, which the lab cannot read.${lost}`,
          ];
    }
    const [, leave] = [ours.enter, ours.leave];
    const isOurExit = this.leavesAsOurs(draft, ours);
    const rule = `${does[0]} when ${sayPercent(ours.enter)}${isOurExit ? ` and ${does[1]} when ${sayPercent(leave)}` : ''}`;
    if (kind === 'to_start')
      return [`This is not your idea but a common one to start from: it ${rule}. Whether it earns anything is what the test shows.`];
    return [`The lab cannot read ${left === '' ? 'your rule' : left}. The nearest it knows stands here instead: it ${rule}.`];
  }
  private leavesAsOurs(draft: Draft, ours: OurRule): boolean {
    const { signal } = draft.strategy;
    if (signal.kind !== 'rules') return false;
    const { coin, interval } = draft.strategy;
    const tried = this.asked.tryOut(
      wordsIn(
        `${this.side === 'long' ? 'buy' : 'short'} $${coin} when ${ours.enter}. ${this.side === 'long' ? 'sell' : 'cover'} when ${ours.leave}. on the ${interval} chart. stop 5%`,
        this.asked.names,
      ),
    );
    if (tried === null || !('draft' in tried) || tried.draft.strategy.signal.kind !== 'rules') return false;
    const [a, b] = [signal, tried.draft.strategy.signal];
    return JSON.stringify([a.exitLong, a.exitShort]) === JSON.stringify([b.exitLong, b.exitShort]);
  }

  /** Nothing of their rule could be kept: one of ours, with their coin, candles, size, stop and target. */
  private fromParts(isPlain = false): void {
    const { interval, size, stopPercent, takeProfitPercent } = this.settings;
    const asks = this.words.flatMap((w, i) => {
      const meant = isActing(this.words[i - 1]?.text ?? '') ? this.asked.names.find(w.text) : null;
      return meant !== null && 'ask' in meant ? [{ name: meant.name, said: unmarked(w.text) }] : [];
    })[0];
    const coin = this.settings.coin ?? asks?.name;
    const text = textOf(this.words.filter((w) => !this.kept.has(w)));
    const isNot = NOT_SO.test(text);
    const near = isNot || isPlain || this.isOnlyExit ? [] : oursFor(text, this.side, (word) => this.asked.names.find(word) !== null);
    // What only stood in the form is nothing they wrote, such as the coin whose page is open.
    const isTheirs = (key: keyof Settings): boolean =>
      this.wrote[key] !== undefined && JSON.stringify(this.wrote[key]) === JSON.stringify(this.settings[key]);
    const isAsked = this.settings.coin === undefined && asks !== undefined;
    const kept = [
      ...(isAsked || isTheirs('coin') ? ['the coin'] : []),
      ...(isTheirs('interval') ? ['the candles'] : []),
      ...(isTheirs('size') ? ['the size'] : []),
      ...(isTheirs('stopPercent') ? ['the stop'] : []),
      ...(isTheirs('takeProfitPercent') ? ['the target'] : []),
    ];
    const changed = [
      ...(kept.length === 0 ? [] : [`Of what you wrote it keeps ${kept.join(', ').replace(/, ([^,]+)$/, ' and $1')}, and nothing else.`]),
      ...(coin === undefined
        ? [NO_COIN]
        : isAsked
          ? [`“${asks.said}” is taken as the coin ${coin}.`]
          : isTheirs('coin')
            ? []
            : [this.wrote.coin === undefined && asks === undefined ? noCoin(coin) : `This is ${coin}, the coin in the settings.`]),
      ...(stopPercent === undefined ? [this.namesStop ? `The lab could not read your stop. Here it is ${STOP}%.` : noStop(STOP)] : []),
    ];
    const [enter, leave] = this.side === 'long' ? ['buy', 'sell'] : ['short', 'cover'];
    for (const ours of near.length > 0 ? near : toStart(this.side)) {
      const sentence = [
        `${enter} $${coin ?? 'BTC'} when ${ours.enter}.`,
        ...(takeProfitPercent === undefined ? [`${leave} when ${ours.leave}.`] : [`take profit at ${takeProfitPercent}%.`]),
        ...(interval === undefined ? [] : [`on the ${interval} chart.`]),
        ...(size === undefined ? [] : ['usd' in size ? `$${size.usd} per trade.` : `use ${size.percentOfMoney}% of my money.`]),
        `stop at ${stopPercent ?? STOP}%.`,
      ].join(' ');
      const tried = this.asked.tryOut(wordsIn(sentence, this.asked.names));
      if (tried !== null && 'draft' in tried)
        this.offer(
          { words: [], cost: 0, changed, base: [], spoken: new Set(), made: new Set(), ours },
          tried.draft,
          near.length > 0 ? 'like_it' : 'to_start',
        );
    }
    if (this.found.size === 0 && !isPlain) this.fromParts(true);
  }
}

export const offersFor = (asked: Asked): Offer[] => new Search(asked).run();
