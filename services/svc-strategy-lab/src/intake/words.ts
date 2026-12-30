import { SCALE, div, formatAmount, parseAmount } from '@intafaced/money-math';
import type { Expr, Interval, PriceSeries, Problem, Rules, Settings } from '@intafaced/strategy-lab-contract';
import { INTERVAL_MS, MAX_LENGTH, intervalSchema } from '@intafaced/strategy-lab-contract';
import { INTERVAL_WORDS } from '../format/read-back.js';
import { HUNDRED, need } from '../fx.js';
import { CoinNames, unmarked } from './coins.js';

/**
 * A fixed English for strategies. Every word has to be used by a rule below or be on the short list of words that carry no meaning here.
 * What is left over is refused by name: the lab never guesses what somebody meant.
 */

export interface FromWords {
  readonly rules: Rules | null;
  readonly settings: Settings;
  readonly problems: Problem[];
  readonly notes: Problem[];
}

interface Word {
  readonly text: string;
  readonly line: number;
}

/** Said by people, meaning nothing at the start of a sentence or between an action and its "when". Never skipped right after a condition. */
const EMPTY = new Set(
  'a an the i want to would like please my me it is that this trade trades trading position positions order orders with using use on at in of for from by and then when whenever if chart charts candle candles bar bars timeframe perp perps market per each every just strategy new go goes be there will'.split(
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
  daily: 86_400_000,
  hourly: 3_600_000,
};
const one = (word: string): string => word.replace(/^(minute|min|hour|day|candle|bar|period|dollar|percent)s$/, '$1');

class NotUnderstood extends Error {
  constructor(
    readonly line: number,
    readonly words: string,
    message: string,
  ) {
    super(message);
  }
}

function split(text: string): Word[] {
  const words: Word[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw
      .replace(/[“”"'’`]/g, '')
      .toLowerCase()
      .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
      .replace(/%/g, ' percent ')
      .replace(/\$\s*(\d+(\.\d+)?)/g, ' $1 usd ')
      .replace(/(\d)\s*-\s*(minute|min|hour|day|bar|candle|period)/g, '$1 $2')
      .replace(/take-profit/g, 'take profit')
      .replace(/stop-loss|stoploss/g, 'stop loss')
      .replace(/cross-?over/g, 'crosses above')
      .replace(/cross-?under/g, 'crosses below')
      .replace(/\b(\d+)(m|min|h|d)\b/g, '$1 $2')
      .replace(/\b(sma|ema|rsi|ma)(\d+)\b/g, '$1 $2')
      .replace(/≥/g, '>=')
      .replace(/≤/g, '<=')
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

interface Compared {
  readonly left: Expr;
  readonly right: Expr;
  readonly up: boolean;
  readonly crosses: boolean;
  /** "at or above", "at or below" */
  readonly orEqual: boolean;
}
/** What may follow a finished part without a comma or a full stop. Anything else could still have been about that part. */
const GOES_ON = '. , ; and or ) then with using use on put place set i'.split(' ');
const STARTS = 'when whenever if once as'.split(' ');

type Action = 'enterLong' | 'exitLong' | 'enterShort' | 'exitShort';

class Parser {
  private readonly r: Reader;
  private interval: Interval | undefined;
  private coin: string | undefined;
  /** The first word that could have been the coin, and what to ask about it. */
  private mayBeCoin: { readonly line: number; readonly word: string; readonly ask: string } | undefined;
  private readonly names: CoinNames;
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

  constructor(
    text: string,
    private readonly given: Settings,
    listed: readonly string[],
  ) {
    this.names = new CoinNames(listed);
    this.r = new Reader(split(this.names.mark(text)));
  }

  private fail(why: string, words = this.r.rest()): never {
    throw new NotUnderstood(this.r.line, words, why);
  }

  run(): { rules: Rules | null; settings: Settings } {
    this.findInterval();
    let failed: unknown;
    try {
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
    const settings: Settings = {
      ...(this.coin === undefined ? {} : { coin: this.coin }),
      ...(this.interval === undefined ? {} : { interval: this.interval }),
      ...(this.size === undefined ? {} : { size: this.size }),
      ...(this.stop === undefined ? {} : { stopPercent: this.stop }),
      ...(this.target === undefined ? {} : { takeProfitPercent: this.target }),
    };
    if (this.rules.size === 0) return { rules: null, settings };
    return { rules: { kind: 'rules', inputs: [], lines: [], ...Object.fromEntries(this.rules) }, settings };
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
        isNumber(text) && UNIT_MS[next] !== undefined && chart(last)
          ? intervalOf(Number(text) * UNIT_MS[next])
          : (text === 'daily' || text === 'hourly') && chart(next)
            ? intervalOf(need(UNIT_MS[text]))
            : undefined;
      if (interval === undefined) continue;
      this.r.at = i;
      if (interval === null) this.fail('the lab has candles of 1, 5 and 15 minutes, 1 and 4 hours, and 1 day');
      this.setInterval(interval);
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
    const action = this.setting() ? null : this.action();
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
    this.fail('the lab does not know these words here');
  }

  /** "above the low of the trade" is not "above the low", so nothing that follows is skipped. */
  private ends(...more: string[]): void {
    const { r } = this;
    while (r.attempt(() => (r.take('on|in the|a?') && (this.chart() ?? this.market()) ? true : null)));
    if (!r.done && !GOES_ON.includes(r.peek()) && !more.includes(r.peek()))
      this.fail('the lab does not know these words after what stands before them');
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
    return (
      r.attempt(() => {
        const n = r.number();
        const unit = UNIT_MS[one(r.peek())];
        if (n === null || unit === undefined) return null;
        r.at += 1;
        return r.take('chart|charts|candle|candles|bar|bars|timeframe') ? true : null;
      }) ?? r.attempt(() => (r.take('daily|hourly') && r.take('chart|charts|candle|candles|bar|bars|timeframe') ? true : null))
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
    const STOP = 'stop loss?';
    const TARGET = ['take profit', 'profit target', 'target'];
    const target = (): boolean => TARGET.some((t) => r.take(t));
    return (
      r.attempt(() => {
        r.take('put|place|set|use|with');
        r.take('a|the|my');
        if (!r.take(STOP)) return null;
        r.take('is|at|of|=|:');
        r.take('a');
        const n = percent();
        if (n === null) return this.fail('say the stop in percent, as "a 3% stop"');
        const side = r.peek();
        if (r.take('below|above|under|from the|my? entry price?') && side !== 'from') this.stopIs = side === 'above' ? 'above' : 'below';
        return this.once('stop', n);
      }) ??
      r.attempt(() => {
        r.take('put|place|set|use|with');
        r.take('a|the|my');
        const n = percent();
        if (n === null) return null;
        if (r.take(STOP)) return this.once('stop', n);
        return target() ? this.once('target', n) : null;
      }) ??
      r.attempt(() => {
        r.take('put|place|set|use|with');
        r.take('a|the|my');
        if (!target()) return null;
        r.take('is|at|of|=|:');
        const n = percent();
        if (n === null) return this.fail('say the target in percent, as "take profit at 6%"');
        r.take('profit|gain');
        return this.once('target', n);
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
    return (
      r.attempt(() => {
        r.take('use|with|for|invest|spend|size');
        r.take('of|is|:');
        const n = r.number();
        if (n === null || !(r.take('usd|dollars|dollar|usdc') || r.take('us dollars'))) return null;
        r.attempt(() => (r.take('worth? of|in') ? this.market() : null));
        return set({ usd: n });
      }) ??
      r.attempt(() => {
        r.take('use|with|invest');
        const n = r.number();
        if (n === null || !r.take('percent of')) return null;
        r.take('the|my|all');
        if (!r.take('money|account|equity|capital|balance')) return null;
        return set({ percentOfMoney: n });
      })
    );
  }

  // ---- rules ----

  private action(): Action | null {
    const { r } = this;
    const guard = (work: () => Action | null): Action | null => r.attempt(work);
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
      if (words('cover the|my? short?', 'close|exit|leave the|my? short', 'buy back')) return 'exitShort';
      if (words('close|exit|leave the|my? long')) return 'exitLong';
      if (words('sell short', 'go short', 'open a? short', 'enter a? short', 'short')) return 'enterShort';
      if (words('go long', 'open a? long', 'enter a? long', 'buy', 'long')) return 'enterLong';
      const from = r.at;
      const sells = words('sell it?');
      if (!sells && !words('close the|my|it? position|trade?', 'exit the|my? position|trade?', 'leave the|my? position|trade?', 'get out'))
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

  private rule(action: Action): void {
    const { r } = this;
    // What stands between the action and its condition: "buy BTC on the 1 hour chart when ...".
    while (!r.done && !STARTS.includes(r.peek())) {
      if (r.peek() === '.') this.fail(`it does not say when to ${action.startsWith('enter') ? 'open' : 'close'} the position`);
      if (this.setting(true)) continue;
      if (!EMPTY.has(r.peek()) && !r.take(',')) this.fail('the lab does not know these words here');
      else if (EMPTY.has(r.peek())) r.at += 1;
    }
    if (r.done) this.fail(`it does not say when to ${action.startsWith('enter') ? 'open' : 'close'} the position`);
    if (!r.take('as soon as')) r.at += 1;
    if (this.gain(action)) return this.ends();
    const isEntry = action === 'enterLong' || action === 'enterShort';
    const found: Compared[] = [];
    const condition = this.either(found);
    this.ends();
    if (this.rules.has(action)) this.fail(`it says twice when to ${isEntry ? 'open' : 'close'} the same position. Join them with "or"`, '');
    this.rules.set(action, condition);
    if (isEntry) {
      this.lastEntry = action;
      this.last = found;
    }
  }

  /** "sell when it's up 3%": measured from the entry, so it is the target, and the other way the stop. "Up 3% in a day" speaks of the price. */
  private gain(action: Action): boolean {
    const { r } = this;
    if (action === 'enterLong' || action === 'enterShort') return false;
    const said = r.attempt(() => {
      r.take('it|its|im|youre|price');
      r.take('is|goes|gets');
      const up = r.take('up') ? true : r.take('down') ? false : null;
      const n = up === null ? null : r.number();
      if (up === null || n === null || !r.take('percent')) return null;
      r.take('in profit');
      r.take('from|since|on the|my? entry|trade');
      return /^(in|within|over|during)$/.test(r.peek()) ? null : { wins: up === (action === 'exitLong'), n };
    });
    return said !== null && this.once(said.wins ? 'target' : 'stop', said.n);
  }

  /** One level of `or` and `and`, up to the end of the condition or of its brackets. */
  private either(found: Compared[]): Expr {
    const joined = new Set<string>();
    const both = (): Expr => {
      let left = this.condition(found);
      while (this.joins('and', joined, found)) left = { op: 'and', a: left, b: this.condition(found) };
      return left;
    };
    let left = both();
    while (this.joins('or', joined, found)) left = { op: 'or', a: left, b: both() };
    if (joined.size === 3) this.fail('with "and", "or" and a comma it is not clear what belongs together. Put brackets around it', '');
    return left;
  }
  /** "and" also begins new sentences ("and sell when ..."), so it joins only when a condition follows. */
  private joins(word: 'and' | 'or', joined: Set<string>, found: readonly Compared[]): boolean {
    const { r } = this;
    const from = r.at;
    const comma = r.take(',');
    if (!r.take(word)) {
      r.at = from;
      return false;
    }
    r.take('when|if|while');
    if (!this.startsCondition(found)) {
      r.at = from;
      return false;
    }
    joined.add(word);
    if (comma) joined.add(',');
    return true;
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

  private condition(found: Compared[]): Expr {
    const { r } = this;
    if (r.take('(')) {
      const inside = this.either(found);
      if (!r.take(')')) this.fail('the lab expected the closing bracket here');
      return inside;
    }
    if (found.length === 0 && r.take('the? opposite|reverse happens|occurs?')) {
      const [last, more] = this.last;
      if (last === undefined) return this.fail('there is nothing before this that it could be the opposite of');
      if (more !== undefined)
        this.fail('the entry has several conditions, so its opposite could mean different things. Write the exit out');
      return this.compared({ ...last, up: !last.up, orEqual: false }, found);
    }
    const special = this.newHighOrLow(found) ?? this.moved(found);
    if (special !== null) return special;
    const from = r.at;
    // "it" is what was spoken of last: in this condition, or else in the entry. Before anything was, it is what is bought: its price.
    const spoken = found.length > 0 ? found : this.last;
    const isOne = (of: 'left' | 'right'): boolean => new Set(spoken.map((c) => JSON.stringify(c[of]))).size === 1;
    const isIt = r.take('it|they');
    const it = isIt ? spoken[0] : undefined;
    if (isIt && spoken.length > 0 && !isOne('left')) {
      r.at = from;
      this.fail('it is not clear what "it" is. Name the line or the price');
    }
    const left = it?.left ?? (isIt ? UNNAMED : this.value());
    if (left === null) {
      r.at = from;
      this.fail('the lab expected a price, an average, the RSI, a high or a low, or a number');
    }
    r.take('is|are|closes|trades');
    const back = r.take('back');
    const crosses =
      r.take('crosses|cross|crossed|crossing') ||
      r.take('goes|moves|gets|comes') ||
      r.take('breaks|break') ||
      r.take('rises|climbs|jumps') ||
      r.take('falls|drops|dips');
    const mover = r.words[r.at - 1]?.text ?? '';
    if ((r.take('back') || back) && !crosses) this.fail('say "crosses above" or "crosses below" for coming back');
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
    if (up === null && /^[.,;]?$/.test(r.peek())) r.at = from;
    if (up === null) return this.fail('the lab expected "crosses above", "crosses below", "is above" or "is below"');
    if (crosses && orEqual) {
      r.at = at;
      this.fail('the lab crosses only "above" or "below"');
    }
    if (/^(rises|climbs|jumps)$/.test(mover) && !up) this.fail('it cannot rise below something');
    if (/^(falls|drops|dips)$/.test(mover) && up) this.fail('it cannot fall above something');
    const right = r.attempt(() => this.value());
    if (right === null && it === undefined) return this.fail('the lab expected a value to compare with');
    const second = right ?? it?.right;
    if (second === undefined || (right === null && !isOne('right')))
      return this.fail('the lab does not know the value it is compared with');
    return this.compared({ left, right: second, up, crosses, orEqual }, found);
  }

  private compared(given: Compared, found: Compared[]): Expr {
    const c = { ...given, left: alike(given.left, given.right), right: alike(given.right, given.left) };
    found.push(c);
    if (c.crosses) return { fn: c.up ? 'crossover' : 'crossunder', args: [c.left, c.right] };
    return { op: `${c.up ? '>' : '<'}${c.orEqual ? '=' : ''}`, a: c.left, b: c.right };
  }

  /** "price makes a new 20 bar high": the close is above the highest high of the 20 candles before. */
  private newHighOrLow(found: Compared[]): Expr | null {
    const { r } = this;
    return r.attempt(() => {
      const it = (found.length > 0 ? found : this.last)[0]?.left;
      const isPrice = it !== undefined && 'price' in it && it.price === 'close';
      if (!r.take('the? price|close') && !(isPrice && r.take('it'))) return null;
      if (!r.take('makes|sets|hits|reaches a? new')) return null;
      const n = r.number();
      if (n === null) return this.fail('say over how many candles, as "a new 20 bar high"');
      const length = this.candles(n);
      const up = r.take('high') ? true : r.take('low') ? false : null;
      if (up === null) return this.fail('the lab expected "high" or "low"');
      return this.compared({ left: { price: 'close' }, right: extreme(up, length), up, crosses: false, orEqual: false }, found);
    });
  }

  /** "falls 5% in a day": the close comes to stand more than 5% under the close a day before. With "is down" it is enough that it stands there. */
  private moved(found: Compared[]): Expr | null {
    const { r } = this;
    return r.attempt(() => {
      const it = (found.length > 0 ? found : this.last)[0]?.left;
      const isPrice = it === undefined || ('price' in it && it.price === 'close');
      if (!r.take('the? price|close') && !(isPrice && r.take('it|its'))) return null;
      const is = r.take('is|has');
      const goes = !is && r.take('goes|moves|gets');
      const crosses = goes || !/^(up|down)$/.test(r.peek());
      const up = r.take(crosses && !goes ? 'rises|climbs|jumps|risen|climbed|jumped|gains|gained' : 'up')
        ? true
        : r.take(crosses && !goes ? 'falls|drops|dips|fallen|dropped|dipped|loses|lost' : 'down')
          ? false
          : null;
      if (up === null) return null;
      r.take('by|more than');
      const n = r.number();
      if (n === null || !r.take('percent') || !r.take('in|within|over|during')) return null;
      r.take('the? last|past?');
      const many = r.take('a|an|one') || !isNumber(r.peek()) ? '1' : need(r.number());
      if (!/^(day|hour|minute|min|bar|candle|period)$/.test(one(r.peek())))
        return this.fail('say in what time, as "in a day" or "in 4 hours"');
      const share = div(parseAmount(n), HUNDRED);
      const ago = Number(this.candles(many));
      if (ago === 0 || share === 0n || (!up && share >= SCALE)) return this.fail('the price cannot move like that');
      const then: Expr = { op: '*', a: { of: UNNAMED, ago }, b: { num: formatAmount(up ? SCALE + share : SCALE - share) } };
      return this.compared({ left: UNNAMED, right: then, up, crosses, orEqual: false }, found);
    });
  }

  /** After a number: "day", "hour", "bar" or nothing. Gives the length in candles. */
  private candles(n: string): string {
    const { r } = this;
    const unit = one(r.peek());
    if (unit === 'bar' || unit === 'candle' || unit === 'period') r.at += 1;
    else if (UNIT_MS[unit] !== undefined && unit.length > 1) {
      const interval = this.interval ?? this.given.interval;
      if (interval === undefined) return this.fail('name the candle length first, as "on the 1 hour chart"');
      const count = (Number(n) * UNIT_MS[unit]) / INTERVAL_MS[interval];
      if (!Number.isInteger(count)) this.fail(`${n} ${unit}s is not a whole number of ${interval} candles`);
      if (count > MAX_LENGTH) this.fail(`${n} ${unit}s is ${count} candles of ${interval}; the lab looks back at most ${MAX_LENGTH}`);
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

  private value(): Expr | null {
    const { r } = this;
    r.take('the|a|an|its');
    r.take('current|latest');
    const plain = r.attempt((): Expr | null => {
      if (r.take('closing price|close?') || r.take('price') || r.take('close')) return { price: 'close' };
      if (r.take('opening price') || r.take('open')) return { price: 'open' };
      if (r.take('volume')) return { price: 'volume' };
      if (r.take('high')) return { price: 'high' };
      if (r.take('low')) return { price: 'low' };
      return null;
    });
    if (plain !== null) return plain;

    if (r.take('average volume')) {
      const n = r.take('over|of the? last?') ? r.number() : null;
      if (n === null) return this.fail('say over how many candles, as "average volume over 20 bars"');
      return { fn: 'sma', args: [{ price: 'volume' }, { num: this.candles(n) }] };
    }
    const most = r.take('highest') ? true : r.take('lowest') ? false : null;
    if (most !== null) {
      // Without another word it is the highest price there was, which is the highest high.
      const of = r.take('price') ? null : (['open', 'high', 'low', 'close', 'volume'] as const).find((p) => r.take(p));
      const n = r.take('of|over|in the? last|past?') ? r.number() : null;
      if (n === null) return this.fail('say over how many candles, as "the highest close of the last 20 bars"');
      return extreme(most, this.candles(n), of ?? undefined);
    }
    const named = r.attempt((): Expr | null => {
      const kind = this.kind();
      if (kind === null) return null;
      const inBrackets = r.take('(');
      if (!inBrackets) r.take('of|over|with');
      const n = r.number();
      if (n === null) return this.fail(`say the length, as "14 ${kind === 'rsi' ? 'RSI' : 'EMA'}". The lab does not fill it in`);
      const line = this.line(kind, this.candles(n));
      if (inBrackets && !r.take(')')) this.fail('the lab expected the closing bracket here');
      return line;
    });
    if (named !== null) return named;

    const n = r.number();
    if (n === null) return null;
    const measured = r.attempt((): Expr | null => {
      const length = this.candles(n);
      const kind = this.kind();
      if (kind !== null) return this.line(kind, length);
      if (r.take('high')) return extreme(true, length);
      if (r.take('low')) return extreme(false, length);
      return null;
    });
    if (measured !== null) return measured;
    if (/^(day|hour|minute|bar|candle|period)$/.test(one(r.peek())))
      return this.fail('the lab expected an average, the RSI, a high or a low after the length');
    r.take('usd|dollars|dollar');
    return { num: n };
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
  'fn' in e && (e.fn === 'sma' || e.fn === 'ema') && e.args[0] === UNNAMED && 'price' in beside && beside.price === 'volume'
    ? { fn: e.fn, args: [{ price: 'volume' }, need(e.args[1])] }
    : e;

/** The high or low of the candles before this one, so that a close can be above it. */
const extreme = (up: boolean, length: string, price: PriceSeries = up ? 'high' : 'low'): Expr => ({
  of: { fn: up ? 'highest' : 'lowest', args: [{ price }, { num: length }] },
  ago: 1,
});

function intervalOf(ms: number): Interval | null {
  return intervalSchema.options.find((interval) => INTERVAL_MS[interval] === ms) ?? null;
}

/** `listed`: the names of all markets there are. */
export function readWords(text: string, given: Settings = {}, listed: readonly string[] = []): FromWords {
  const parser = new Parser(text, given, listed);
  try {
    return { ...parser.run(), problems: [], notes: parser.notes };
  } catch (error) {
    if (!(error instanceof NotUnderstood)) throw error;
    return { rules: null, settings: {}, problems: [{ line: error.line, text: error.words, why: error.message }], notes: [] };
  }
}
