import { percentThatIsAPrice, priceThatIsNone } from '../numbers.js';
import { allDay, atOnceAndNotAfter, leavesADayLate, lookedAtThen, momentsIn, namesADayElsewhere } from './days.js';
import { atTheBell, inPercent, inTheMiddle, withVolume } from './shorthand.js';
import { gistOf } from './gist.js';
import { HUNDRED_PERCENT, type Said } from './said.js';
import { INTERVAL_MS, exprSchema, type Expr, type Interval, type Rules, type Settings } from '@intafaced/strategy-lab-contract';
import { SCALE, div, formatAmount, mul, parseAmount } from '@intafaced/money-math';
import * as line from '../../format/indicators.js';
import { ZONES, ZONE_NAMES } from '../../format/local-time.js';
import { whyNoStart } from '../../format/start-money.js';
import { need } from '../../fx.js';
import type { CoinNames } from '../coins.js';
import { spelled } from '../spelling.js';
import { asWritten, plainText } from './plain-text.js';
import { Asked, Doubt, Phrases, Unclear, share, type Asking, type Cond, type Value } from './phrases.js';
import { FILLER, SIGNIFICANT, claims, speaksOfOthers } from './harmless.js';

/**
 * Reads an idea the way people talk about one: the coin, the candles, the stop and the size wherever they stand, and around them who buys and
 * sells when. Every word has to be understood or known to change nothing. A remark without a number, a rule or a "not" in it is named and left.
 */

interface Act {
  readonly is: 'act';
  readonly enter: boolean;
  /** null: "exit" says nothing about the side. */
  readonly long: boolean | null;
  readonly conds: Cond[];
  /** "Stay in while ...", "hold only when ...": out again as soon as it is no longer so. */
  readonly holds: boolean;
  /** Where in the text it stood. */
  readonly at?: number;
  /** "Fade it": against the way it went. */
  readonly fades?: boolean;
  /** "Sell at the next close": one candle after the entry, unless a rule stands beside it. */
  readonly next?: boolean;
  /** "Hold it as long as ...": it ends when that is no longer so. */
  readonly whilst?: boolean;
  /** Said with "sell", which speaks of what was bought. */
  readonly sells?: boolean;
}
const remarkOf = (words: string): string => `Taken as a remark that changes nothing: "${asWritten(words.replace(/coin_/g, ''))}".`;
const UNKNOWN = 'the lab does not know these words here';
type Item =
  | Act
  | { readonly is: 'cond'; readonly cond: Cond; readonly when: boolean; readonly only: boolean; readonly end: number }
  | { readonly is: 'mark'; readonly strong: boolean }
  | { readonly is: 'then' };

const WORDS =
  '(?: (?:it|them|all|everything|my|the|a|an|this|that|some|one|more|position|trade|long|short|<coin>|order|coins?|contract|bag|full|whole|back(?! (?:up |down )?to)|out|again|here|there|another|new|small|market|both|both sides|(?:on |at )?(?:the )?(?:close|open|end) of (?:the |that |this )?(?:<n>(?:st|nd|rd|th)?|last|final|next|same) (?:candle|day|one)|(?:on|in|with|for|of)(?= (?:<coin>|it|my|the (?:position|trade)))|next day(?: open)?|the next day(?: open)?|(?:at )?the open of the next (?:day|candle)|the next days open|the open of the (?:next|following) (?:day|candle)|the close of (?:the|that) (?:day|candle)|next morning|at market|at the close|the close|at close|on the close|right there|right away|immediately|straight away|at (?:the )?(?:next )?(?:candle )?(?:open|close)|next (?:candle )?open|on (?:the )?next (?:candle|bar)(?: open)?|at next open|the next open|the next candle|as well|too|perp|perps|perpetual|spot|now|then|just|off))*';

/** "Cover next day" says when, and "buy next day" only that nobody can buy sooner. */
const OUT = WORDS.replace('next day(?: open)?|the next day(?: open)?|', '').replace('the next days open|', '').replace('next morning|', '');

class Talk extends Phrases {
  readonly items: Item[] = [];
  readonly coins = new Map<string, string>();
  stop: { readonly n: string; readonly sign: boolean | null } | null = null;
  target: { readonly n: string; readonly sign: boolean | null } | null = null;
  trail: string | null = null;
  /** The gain from which on the stop follows the price. */
  trailFrom: string | null = null;
  /** A stop that is a line and no percentage. */
  stopAt: { readonly level: Value } | { readonly atrs: string; readonly n: string } | null = null;
  furthest: string | null = null;
  reward: string | null = null;
  /** A target that is a line. */
  goal: Value | null = null;
  risk: { readonly usd: string } | { readonly percent: string } | null = null;
  size: Settings['size'] | null = null;
  /** What the test begins with, in dollars. */
  startMoney: string | null = null;
  noStop = false;
  both = false;
  onlyLong = false;
  onlyShort = false;
  otherwiseOut = false;
  mirrored = false;
  breakEven: string | null = null;
  evenAtR: string | null = null;
  /** Hours and days outside of which nothing is opened. */
  readonly always: Expr[] = [];
  /** A target in average ranges. */
  goalAtrs: { readonly atrs: string; readonly n: string } | null = null;
  /** Orders whose rule was taken as the stop. */
  readonly said = new Set<number>();
  /** "Unless ...", "skip it if ...": nothing is opened then. */
  readonly never: Cond[] = [];
  /** "Stop above" (true) and "stop below" a line. */
  readonly stopSides = new Set<boolean>();
  /** "Sell" is only known to open a short, or to end a long, once the whole text is read. */
  readonly sells: boolean;
  private readonly puts: boolean;

  constructor(
    s: string,
    interval: Interval,
    private readonly withStories = false,
  ) {
    super(s, interval);
    const buys =
      /\b(?:buys?|buying|bought|long|longs|purchas(?:e|ing)|(?:get|jump|hop|go|come|back|ape) in|accumulat(?:e|ing)|scoop up|load up|pick up|grab|catch the knife|enter|entering|entry(?! (?:: )?(?:sell|short)))\b(?! (?:back|it back|them back|again|to cover))/.test(
        s,
      );
    this.puts = !buys && !/\b(?:short|shorting|shorted|long)\b/.test(s);
    this.sells =
      !buys &&
      !/\bsell (?:all )?(?:of )?my\b/.test(s) &&
      !/\b(?:put|puts|invest|throw|spend) (?:in )?\d+ usd/.test(s) &&
      !/\b(?:short|shorting|shorted)\b/.test(s);
  }

  run(): void {
    if (VOLUME_OF_THE_DAY_BEFORE.test(this.s)) this.speaksOfDays = true;
    while (!this.done) {
      if (
        this.mark() ||
        this.setting() ||
        this.act() ||
        this.rule() ||
        this.bareFrame() ||
        // "... and it is low" names no line.
        (!(this.small.to === this.at && this.sees('is')) && this.declared()) ||
        this.claim() ||
        this.filler() ||
        this.remark() ||
        this.story()
      )
        continue;
      this.fail(this.why ?? UNKNOWN);
    }
  }
  private why: string | null = null;

  private mark(): boolean {
    if (this.has('[.|;?!]')) this.items.push({ is: 'mark', strong: true });
    else if (this.has('[,:]')) this.items.push({ is: 'mark', strong: false });
    else if (this.has('(?:and |so )?then|=')) {
      this.items.push({ is: 'then' });
    } else return false;
    return true;
  }
  protected override get behindOrder(): boolean {
    return this.lastItem?.is === 'act';
  }
  /** What came last in this sentence, whatever comma or "then" stands behind it. */
  private get itemBefore(): Item | undefined {
    return this.items.findLast((i) => i.is !== 'then' && !(i.is === 'mark' && !i.strong));
  }
  private get lastItem(): Item | undefined {
    return this.items.at(-1);
  }
  private get lastAct(): Act | undefined {
    return this.items.findLast((i): i is Act => i.is === 'act');
  }

  // ---- what can stand anywhere ----

  private once<T>(had: T | null, now: T, what: string): T {
    if (had !== null && JSON.stringify(had) !== JSON.stringify(now)) this.fail(`you named two ${what}. Say the one you mean`);
    return now;
  }
  private setting(): boolean {
    const { lastAct } = this;
    const isOut = [() => this.stops(), () => this.targets(), () => this.others()].some(
      (read) => this.attempt(() => (read() ? true : null)) ?? false,
    );
    // "Sell at +5%": when to sell is said by the target.
    // "Sell at the next close, stop 3%" says nothing about when by its stop, and "exit: 3% stop" does.
    const isClose = this.items.at(-1) === lastAct || this.target !== null || this.trail !== null || this.stopAt !== null;
    if (isOut && isClose && lastAct?.at !== undefined) this.said.add(lastAct.at);
    return isOut || (this.attempt(() => (this.coin() || this.sizes() ? true : null)) ?? this.timeframe() !== null);
  }
  private coin(): boolean {
    const got = this.take(
      '(?:(?:on|for|in|of|coin|symbol|asset|pair|market|instrument|ticker|the|trade|trading|test|with|using|about) (?:: |= |is )?)*(<coin>)(?: (?:perp|perps|perpetual|perpetuals|futures|spot|only|/ usdt|/ usd|usdt|chart|itself|market|price))*',
    );
    if (got === null) return false;
    const name = need(got[1]).slice(5);
    this.coins.set(name, name);
    if (
      this.has(
        '(\\d+ (?:minute|hour|day|week)|daily|hourly|weekly)(?! (?:high|low|average|ago|later|ema|sma|ma|rsi|in a row|\\w+ (?:high|low)))',
      )
    ) {
      const said = this.s.slice(0, this.at).trim().split(' ');
      const last = need(said.at(-1));
      this.isInterval(/^(daily|hourly|weekly)$/.test(last) ? last : said.slice(-2).join(' '));
      this.take('(?:candle|chart|time ?frame|tf|close|closes|bars?|only)');
    }
    return true;
  }
  private stops(): boolean {
    const PRE =
      '(?:(?:with|and|or|use|using|put|set|place|keep|have|add|like|maybe|plus|but|a|an|the|my|its|hard|tight|fixed|initial|strict|maximum|max|high|mental|emergency|catastrophe|disaster|safety|simple|small|wide|also|just|always|then|of|for|give it|i|would|will|we|to|percent|at) )*';
    const LOSS =
      '(?:stop loss|stopped out|stopped|stop|stops|invalidation|invalid|cut (?:my |the |our )?loss(?:es)?|cutting (?:my )?loss(?:es)?|cut|abort|bail(?: out)?|max loss|loss|get stopped(?: out)?|i lose|exit at a loss|limit loss|losing)';
    const MID =
      '(?: (?:is|at|of|in|to|=|:|if|when|it|its|drops|falls|goes|moves|the|price|by|around|about|a|an|me|out|on|loss|stop|for|trade|position|set|down|up|lower|higher|under|below|above|over|more than|against me|against|any|another|once|further|just|then|let us say|say|down to|up to|we are|i am|im|away|wrong|like|only|distance|size|worse than|than|reaches|hits|gets|initial|placed|goes against me|goes against me by|i dunno|,(?= (?:like|say|i|maybe|about|\\d))))*';
    const TAIL =
      '(?: (?:or worse|below|under|above|away|from|off|over|of|against|lower|higher|down|up|me|loss|my|the|entry|price|buy|open|where|i|bought|it|paid|got in|sold|stop|max|maximum|fixed|just in case|in case|further|away from|opening|purchase|level|point|what|please|underneath|on every trade|each time|per trade|on (?:the|each|every) (?:trade|position)|or so|too))*';
    const n = this.take(
      `${PRE}(?:no|without|with no|never|not|dont)(?: (?:use|using|any|a|an|set|need|want|have))* (?:stop loss(?:es)?|stop|stops|cut loss|hard stop|fixed stop|hard stop loss|sl)(?:(?: or| /| and| ,)? ?(?:no |a )?(?:fixed )?(?:take profit|target|target profit))?(?: (?:needed|at all|for now|please|used|because.*?(?= [.,;|])))?`,
    );
    if (n !== null) {
      this.noStop = true;
      return true;
    }
    if (this.has(`${PRE}(?:stop loss|stop|stops)(?: is)?(?: :| =)? (?:none|no|off)`)) return (this.noStop = true);
    if (
      this.has(
        '(?:(?:never|dont|do not|and|but|no) )+(?:sell|selling|close|sell anything)(?: it| them| ever)?(?: at| for)? (?:a|any)? ?loss(?: ever)?',
      )
    )
      return (this.noStop = true);
    if (this.trails()) return true;
    const wrong = this.take(
      '(?:(?:and|or|but|,) )*(?:if (?:it keeps (?:falling|dropping|going down|rising|going up|pumping|dumping)|it goes (?:wrong|against me|the wrong way|south)|im wrong|i am wrong|wrong|not)|worst case|otherwise)(?: ,)?(?: (?:i|just|then|we|will|to))* (?:get out|sell|exit|close(?: it)?|cut(?: it)?|bail|leave|out|stop(?: out)?)(?: (?:at|after|if|it|drops|when|its|is|by|down|a|loss|of))*(?: (minus|plus))? <n>(?: %)?(?! (?:candle|hour|day|minute|usd))',
    );
    if (wrong !== null) {
      this.stop = this.once(this.stop, { n: need(wrong[2]), sign: wrong[1] ? wrong[1] === 'plus' : null }, 'stops');
      return true;
    }
    const far = this.take(
      '(?:(?:and|with|but|a|the|my|an) )*(?:at most|never more than|no more than|max|furthest stop(?: at)?|emergency stop(?: at)?|at the furthest) <n> % (?:away|below|under|above|from entry|from the entry|below entry|below the entry|down|stop)',
    );
    if (far !== null) {
      this.furthest = this.once(this.furthest, need(far[1]), 'furthest stops');
      return true;
    }
    // "Stop: 8% trailing from the highest close" follows the price.
    this.lead(`(?:stop loss|stop|sl) : (?=<n> % (?:trailing|trail) )`);
    if (this.trails()) return true;
    const start = this.at;
    const at = this.take(`${PRE}${LOSS}${MID}(?: (plus|minus))? <n> %${TAIL}`) ?? null;
    if (at !== null) {
      if (this.sees('(?:of|from) (?:the )?(?:account|money|cash|high|peak|top)')) return false;
      // "Stop 2% above the 200 EMA" is measured from that line.
      const isFromLine =
        / (?:above|below|under|over) (?:the )?$/.test(need(at[0])) &&
        this.sees(
          '(?:\\d+ (?:day |hour |candle )?(?:ema|sma|ma|average|hma)|ema|sma|ma|upper|lower|vwap|supertrend|previous|kijun|cloud|swing|recent)',
        );
      if (isFromLine) {
        this.at = start;
        return this.stopsAtLine(PRE);
      }
      this.stop = this.once(this.stop, { n: need(at[2]), sign: signIn(need(at[0]), at[1]) }, 'stops');
      return true;
    }
    if (this.sees(`${PRE}(?:${LOSS} (?:: )?)?<n> % (?:trailing|trail)`)) return false;
    const before = this.take(
      `${PRE}(?:(plus|minus) )?<n> % (?:(?:hard|tight|fixed|initial|protective|max|high|maximum|catastrophe|disaster|safety|just in case|away) )*(?:stop loss|stop|stops|max loss|loss limit|loss|invalidation)(?! (?:in|over|within))${TAIL}`,
    );
    if (before !== null) {
      this.stop = this.once(this.stop, { n: need(before[2]), sign: before[1] ? before[1] === 'plus' : null }, 'stops');
      return true;
    }
    return this.stopsAtLine(PRE) || this.bareStop();
  }
  private trails(): boolean {
    const asExit = this.attempt(() => {
      if (!this.has('(?:(?:with|and|use|using|then|,) )+(?:a|the|an)?')) return null;
      const by = this.value();
      return by !== null &&
        by.is === 'price' &&
        !('num' in by.e) &&
        this.has('as (?:(?:the|my|an|a) )*(?:exit|trailing stop|trailing exit|way out)')
        ? by
        : null;
    });
    if (asExit !== null) {
      this.trailLine = this.once(this.trailLine, asExit, 'trailing stops');
      this.isExitLine = true;
      return true;
    }
    const begins = this.take(
      '(?:(?:and|then|but) )*(?:once|when|after|if|at|as soon as)(?: (?:(?:it|its|is|i am|im|we are|the trade|the position|price|up|down|in|profit|by|reaches|hits|at|a|plus|goes|gets to|has made|made|of) )*)?<n> %(?: (?:up|down|profit|in profit|of profit|gain|in the green))*(?: (?:,|then|i|we|start|starts|begin|begins|to|activate|turn on|use|a|the))*(?= (?:<n> % )?(?:trailing|trail|trails)(?: |$))',
    );
    const got =
      this.take(
        '(?:(?:with|and|or|use|using|put|set|place|keep|have|add|plus|but|a|an|the|my|its|exit|sell|by|on|via|just|then|out|get|hit|stopped|when|until|i|let it run|with only|only|start|starts|starting|begin) )*(?:trailing|trail|trails)(?: (?:it|the|a|my|stop|stop loss|loss|exit|by|of|at|is|behind|:|=|with|position|an|out|like|just|say|let us say|about))* <n> %(?: (?:from(?! (?:[a-z]+ ){0,4}<n> %)|below|under|off|the|high|highest|peak|top|price|it|gets|after(?! (?:[a-z]+ ){0,4}<n> %)|i|buy|since|entry|behind|stop|reached|trailing|loss|away|close|of|its|best))*',
      ) ??
      this.take(
        '(?:(?:with|and|or|use|using|put|set|place|keep|have|add|plus|but|a|an|the|my|its|just|then|on|by) )*<n> % (?:trailing|trail)(?: (?:stop loss|stop|behind it|below|from|the|high|highest|close|since|entry|peak|exit|until it gets stopped out|until stopped out|to let it run|on it|loss))*',
      );
    if (got !== null) {
      this.trail = this.once(this.trail, need(got[1]), 'trailing stops');
      const { trailFrom } = this;
      const then =
        begins ??
        this.take(
          '(?:(?:but|and|only|starting|start|activated|active) )*(?:once|when|after|if|at|from|as soon as)(?: (?:(?:it|its|is|i am|im|we are|the trade|the position|price|up|down|in|profit|by|reaches|hits|at|a|plus|goes|gets to|has made|made|of|first) )*)?<n> %(?: (?:up|down|profit|in profit|of profit|gain|in the green))*(?= (?:[.,;|)]|and))',
        );
      if (then !== null) {
        const isWon = /\b(?:profit|plus|gain|green|made)\b/.test(need(then[0]));
        if (!isWon && !(this.sides.short && !this.sides.long ? /\bdown\b/ : /\bup\b/).test(need(then[0])))
          return this.fail('say from when the stop follows the price, as "once it is up 5%"');
        this.trailFrom = this.once(trailFrom, need(then[1]), 'starts of the trailing stop');
      }
      return true;
    }
    return (
      this.attempt(() => {
        const LEAD = '(?:(?:with|and|use|using|put|set|then|a|an|the|my|i|exit|on|via) )*';
        const by =
          this.take(
            `${LEAD}(?:trailing|trail|trails|chandelier)(?: (?:it|the|a|my|stop|stop loss|by|of|at|exit|is|=|:|with|\\())* <n> (?:times )?atrs?(?: \\( <n> \\)| <n>)?(?: (?:trailing|stop|behind|below|above|from|the|highest|lowest|high|low|peak|since|entry|price|close|of))*`,
          ) ?? this.take(`${LEAD}<n> (?:times )?atrs?(?: \\( <n> \\)| <n>)? (?:trailing|trail|chandelier)(?: (?:stop loss|stop|exit))*`);
        if (by !== null) {
          const n = by[2] || by[3] || '';
          if (n === '') this.note('You named no length for the average range (ATR), so it is that of the usual 14 candles.');
          this.trailAtrs = this.once(this.trailAtrs, { atrs: need(by[1]), n: n || '14' }, 'trailing stops');
          return true;
        }
        if (
          !this.has(
            `${LEAD}(?:trailing|trail|trails)(?: (?:it|the|a|my|stop|stop loss|by|at|is|with|using|on|along|behind|under|below|above|just|use))*(?= )`,
          )
        )
          return null;
        const along = this.value();
        if (along === null || along.is !== 'price' || 'num' in along.e) return null;
        this.lead('(?:(?:on|a|the|daily|closing|basis|closes|close) )+(?=[.,;|])');
        this.trailLine = this.once(this.trailLine, along, 'trailing stops');
        return true;
      }) ?? false
    );
  }
  trailAtrs: { readonly atrs: string; readonly n: string } | null = null;
  trailLine: Value | null = null;
  /** That line was said as a way out and not as a stop, so a stop in percent is still theirs to name. */
  isExitLine = false;
  /** "stop below the recent swing low", "stop 2 ATR below entry". */
  private stopsAtLine(PRE: string): boolean {
    return (
      this.attempt(() => {
        const another = this.take(
          '(?:(?:if|when|and) )*(?:it |price )?(?:goes|moves|runs|falls|rises|drops) (?:(?:another|an|one|a|further) )*(?:<n> )?atrs?(?: \\( <n> \\))? (?:against me|against|the wrong way|away)',
        );
        if (another !== null && this.lastAct?.enter === false && this.lastAct.conds.length === 0) {
          if (!another[2]) this.note('You named no length for the average range (ATR), so it is that of the usual 14 candles.');
          this.stopAt = this.once(this.stopAt, { atrs: another[1] || '1', n: another[2] || '14' }, 'stops');
          return true;
        }
        const over = this.attempt(() => {
          const got = this.take(
            `${PRE}(?:stop loss|stop|stops)(?: (?:is|at|of|=|:|to|a))* <n> (?:(?:times|the|daily) )*atrs?(?: \\( <n> \\)| <n>)? (above|over|below|under) (?!(?:my |the )?(?:entry|fill))`,
            '',
          );
          if (got === null) return null;
          const from = this.value();
          if (from === null || from.is !== 'price' || 'num' in from.e) return null;
          if (!got[2] && !got[3]) this.note('You named no length for the average range (ATR), so it is that of the usual 14 candles.');
          const away = line.times({ fn: 'atr', args: [line.num(got[2] || got[3] || '14')] }, need(got[1]));
          return { e: /above|over/.test(need(got[4])) ? line.plus(from.e, away) : line.minus(from.e, away), is: 'price' as const };
        });
        if (over !== null) {
          this.stopAt = this.once(this.stopAt, { level: over }, 'stops');
          return true;
        }
        const byPart = this.attempt(() => {
          const got = this.take(
            `${PRE}(?:stop loss|stop|stops)(?: (?:is|at|of|=|:|to|a|goes|placed|sits))* <n> % (above|over|below|under|beyond|past) (?!(?:my |the |our )?(?:entry|fill|buy|price|where|what|it|i|we)(?= ))`,
            '',
          );
          if (got === null) return null;
          const from = this.lineOfCandle() ?? this.value();
          if (from === null || from.is !== 'price' || 'num' in from.e) return null;
          const word = need(got[2]);
          const up = /above|over/.test(word)
            ? true
            : /below|under/.test(word)
              ? false
              : (from.side ?? (this.sides.short && !this.sides.long));
          this.stopSides.add(up);
          return { e: line.times(from.e, share(need(got[1]), up)), is: 'price' as const };
        });
        if (byPart !== null) {
          this.stopAt = this.once(this.stopAt, { level: byPart }, 'stops');
          return true;
        }
        const atr =
          this.take(
            `${PRE}(?:stop loss|stop|stops|invalidation)(?: (?:is|at|of|=|:|distance|sits|goes|placed|set|to|a))* <n> (?:times )?(?:(?:the|daily|\\*) )*atrs?(?: \\( <n> \\)| <n>)?(?: (?:below|under|above|from|away|the|my|entry|entry price|price|fill|of|stop|away from))*`,
          ) ??
          this.take(`${PRE}<n> (?:times )?atrs?(?: \\( <n> \\)| <n>)? (?:stop loss|stop|stops)(?: (?:below|under|above|from|the|entry))*`);
        if (atr !== null) {
          const n = atr[2] || atr[3] || '';
          if (n === '') this.note('You named no length for the average range (ATR), so it is that of the usual 14 candles.');
          this.stopAt = this.once(this.stopAt, { atrs: need(atr[1]), n: n || '14' }, 'stops');
          return true;
        }
        const said = this.take(
          `${PRE}(?:stop loss|stop|stops|invalidation|(?:bail|cut|exit|out|get out|abort)(?: out)?(?= (?:below|under|beneath|above|over) (?:(?:the|that|its) )*(?:entry|signal|green|red|breakout|trigger|same|setup|engulfing|hammer)))(?: (?:is|at|=|:|goes|placed|sits|set|just|right|in|it|on|to|if|when|price|closes|breaks|loses|a|the|tick|one|1|touch|slightly|beyond|past|gets back to|goes))*(?: (?:below|under|above|beneath|over|underneath))? (?=(?:the|its|that|this|entry|signal|recent|last|swing|previous|\\d|low|high|upper|lower|other|opposite|candle|engulfing|hammer|wick|breakout))`,
          '',
        );
        if (said === null) return null;
        const middle = this.lineOfCandle();
        if (middle !== null) {
          this.stopAt = this.once(this.stopAt, { level: middle }, 'stops');
          return true;
        }
        const behind = this.sees('(?:(?:the|on|of) )*(?:(?:previous|last) (?:day|week|month|hour|\\d+)|previous candle (?:high|low))')
          ? this.value()
          : null;
        const isLow =
          behind !== null
            ? null
            : this.take(
                '(?:(?:the|its|that|this|recent|last|entry|signal|breakout|same|previous|current|trigger|of|days|day|wick|rejection|bar|candle|engulfing|pattern|green|red|hammer|setup|reversal) )*(?:(?:swing|pivot|local|recent) )*(low|high|lows|highs|wick|bottom)(?: (?:of|the|that|signal|entry|candle|bar|day|wick|same|breakout|point))*',
              );
        let level: Value | null = null;
        if (isLow !== null) {
          const words = need(isLow[0]);
          const isHigh = /high/.test(words) || (/wick/.test(words) && this.sides.short && !this.sides.long);
          const side = { side: isHigh };
          if (/swing|recent|pivot|local/.test(words)) {
            this.note(
              `The recent swing ${isHigh ? 'high' : 'low'} is read as the ${isHigh ? 'highest high' : 'lowest low'} of 10 candles.`,
            );
            level = { e: line.over(isHigh ? 'highest' : 'lowest', line.price(isHigh ? 'high' : 'low'), '10'), is: 'price', ...side };
          } else level = { e: line.price(isHigh ? 'high' : 'low'), is: 'price', ...side };
        } else level = behind ?? this.value();
        if (level === null || (level.is !== 'price' && level.is !== 'number')) return null;
        const side = /\b(?:above|over)\b/.test(need(said[0]))
          ? true
          : /\b(?:below|under|beneath|underneath)\b/.test(need(said[0]))
            ? false
            : null;
        if (side !== null) this.stopSides.add(side);
        if (level.is === 'number' && !/\d{3}/.test('num' in level.e ? level.e.num : '') && this.sees('(?:%|take profit)')) return null;
        if (level.is === 'number' && !this.speaksOfLevels) return null;
        this.stopAt = this.once(this.stopAt, { level }, 'stops');
        return true;
      }) ?? false
    );
  }
  /** "The midpoint of the breakout candle". */
  private lineOfCandle(): Value | null {
    const got = this.take(
      '(?:(?:the|a|half|at) )*(?:midpoint|mid|middle|50 %|half) (?:of |point of )?(?:(?:the|that|this) )*(?:(?:entry|signal|breakout|trigger|same|engulfing|green|red) )*(?:candle|bar|body)',
    );
    if (got === null) return null;
    if (need(got[0]).endsWith('body ')) return { e: line.by(line.plus(line.price('open'), line.CLOSE), line.num(2)), is: 'price' };
    return { e: line.midOf('1'), is: 'price' };
  }
  private get sides(): { readonly long: boolean; readonly short: boolean } {
    return { long: /\b(buy|buying|long|bought)\b/.test(this.s), short: /\b(short|shorting)\b/.test(this.s) };
  }
  /** Whether a bare number can be a price in this text, as in "buy 0.40 sell 0.55". */
  private get speaksOfLevels(): boolean {
    return (
      / usd /.test(this.s) ||
      /\b(?:at|above|below|under|over|breaks|hits|buy|sell|short|long|target|targeting|cover) (?:the )?\d+(?:\.\d+)?(?! ?(?:%|candle|minute|hour|day|week|month|times|r |ema|sma|ma|and|:|\/|usd))/.test(
        this.s,
      )
    );
  }
  /** "TP 8 SL 3": what is written without a sign is percent where no price is named anywhere. */
  private bareStop(): boolean {
    const got =
      this.take('(?:stop loss|stop|sl)(?: :| =| at| of)? <n>(?= (?:[.,;|)/]|take profit|target|and|then|,|both in|all in))') ??
      (this.target === null ? null : this.take('(?:cut|cut it|bail|out)(?: at| on)? <n>(?= [.,;|)])'));
    if (got === null) return false;
    const n = need(got[1]);
    if (Number(n) > 50 || /usd/.test(this.s)) return false;
    this.note(`"Stop ${n}" is read as ${n}%.`);
    this.stop = this.once(this.stop, { n, sign: null }, 'stops');
    return true;
  }
  private targets(): boolean {
    const PRE = '(?:(?:with|and|or|use|using|put|set|place|have|add|plus|but|a|an|the|my|its|to|then|i|also|just|for|will|we|would) )*';
    const NAME =
      '(?:take profit target|take profit|target profit|profit target|target|targeting|targets|take|aim for|aiming for|aim|goal|looking for|cash out|book profit|profit|take gains|bank|close in profit|gain|grab|i win|i earn|i make|i gain|i am up|im up|i have)';
    const MID =
      '(?: (?:is|at|of|in|to|=|:|if|when|it|its|the|price|by|around|about|a|an|on|for|after|goes|up|down|set|once|im|i am|we are|reaches|reach|hits|gets|just|say|profit|gain|like|be|another|only|lower|higher|rises|drops|moves))*';
    const TAIL =
      '(?: (?:profit|gain|gains|above|below|from|over|under|entry|my|the|price|buy|higher|lower|up|down|of|in|where|i|bought|on|each|every|bag|trade|or more|open|away|in profit|target|if it bounce|for me|too))*';
    const none = this.take(
      `${PRE}(?:no|without|with no)(?: (?:fixed|any|a|set))* (?:take profit|target|profit target|target profit)(?: (?:needed|at all|please))?|(?:take profit|target)(?: :| =| is)? none`,
    );
    if (none !== null) return true;
    const r =
      this.take(`${PRE}(?:${NAME}|exit|sell|out|cover|flat|take it)?${MID} ?<n> ?r(?: (?:target|profit|take profit|multiple|or more))*`) ??
      this.take(`${PRE}(?:(?:${NAME}|with|at|of|a|minimum) )*(?:risk reward)(?: (?:of|is|=|:|at|ratio|to|minimum|about))* (?:1:<n>|<n>)`) ??
      this.take(
        `${PRE}(?:${NAME})(?: (?:is|at|of|for|=|:|a|the))* <n> times (?:(?:my|the|that|of|initial) )*(?:risk|stop|stop loss|r|distance|stop distance|risked amount|loss)(?: distance| size)?`,
      ) ??
      this.take(`${PRE}(?:${NAME}) (?:is |at |for |= |: )*1:<n>(?: risk reward| r)?`);
    if (r !== null) {
      const n = r.slice(1).find((x) => x !== '');
      this.reward = this.once(this.reward, need(n), 'targets');
      return true;
    }
    if (
      this.has(
        `${PRE}(?:${NAME})(?: (?:is|at|of|for|=|:))* (?:twice|double|2 times) (?:(?:the|my|that|of) )*(?:risk|stop|stop loss|distance|loss|that)`,
      )
    ) {
      this.reward = this.once(this.reward, '2', 'targets');
      return true;
    }
    const turned =
      this.take(`${PRE}(?:reward risk)(?: (?:of|is|=|ratio|at))* (?:<n>:1|<n>)`) ??
      this.take('(?:1 r|risk 1)(?: ,)? (?:to )?(?:make|earn|win|reward) <n>(?! %)');
    if (turned !== null) {
      this.reward = this.once(this.reward, need(turned.slice(1).find((x) => x !== '')), 'targets');
      return true;
    }
    const at = this.take(`${PRE}${NAME}${MID}(?: (plus|minus))? <n> %${TAIL}`);
    if (at !== null) {
      // "Take 5% of my money" is no target.
      if (this.sees('(?:of|in|within|risk)') || /% (?:profit |gains? )*(?:of|in|on) (?:my |the )*$/.test(need(at[0]))) return false;
      this.target = this.once(this.target, { n: need(at[2]), sign: signIn(need(at[0]), at[1]) }, 'targets');
      return true;
    }
    const before = this.take(
      `${PRE}(?:(?:at|of|around|once|up|quick|scalp|simple|easy|modest|nice) )*(?:(plus|minus) )?<n> % (?:(?:fixed|quick|up|scalp|final|single|simple|gross|net|clean) )*(?:take profit|target|profit|profits|in profit|gain)(?! (?:in|over|within))${TAIL}`,
    );
    if (before !== null) {
      this.target = this.once(this.target, { n: need(before[2]), sign: before[1] ? before[1] === 'plus' : null }, 'targets');
      return true;
    }
    const atrs =
      this.take(
        `${PRE}(?:take profit|target|profit target|aim for)(?: (?:is|at|=|:|of|a|the|to))* <n> (?:times )?(?:the )?atrs?(?: \\( <n> \\)| <n>)?(?: (?:above|below|from|away|the|entry|profit|target))*`,
      ) ?? this.take(`${PRE}<n> (?:times )?atrs?(?: \\( <n> \\)| <n>)? (?:take profit|target|profit target|profit)`);
    if (atrs !== null) {
      const n = atrs[2] || atrs[3] || '';
      if (n === '') this.note('You named no length for the average range (ATR), so it is that of the usual 14 candles.');
      this.goalAtrs = this.once(this.goalAtrs, { atrs: need(atrs[1]), n: n || '14' }, 'targets');
      return true;
    }
    const line2 = this.attempt(() => {
      if (
        !this.has(
          `${PRE}(?:take profit|target|targeting|aim for|exit target)(?: (?:is|at|=|:|back|to|the|a|on|when|price|touches|hits|reaches))*(?= )`,
        )
      )
        return null;
      const goal = this.value();
      return goal === null || (goal.is !== 'price' && !(goal.is === 'number' && this.speaksOfLevels)) || this.sees('%') ? null : goal;
    });
    const back =
      line2 ??
      this.attempt(() => {
        if (this.lastAct?.enter !== true || !this.has('(?:(?:it|and|ride|straight|all the way) )*back (?:(?:down|up) )?to(?= )'))
          return null;
        const goal = this.value();
        return goal === null || goal.is !== 'price' ? null : goal;
      });
    if (back !== null) {
      this.goal = this.once(this.goal, back, 'targets');
      return true;
    }
    if (line2 !== null) {
      this.goal = this.once(this.goal, line2, 'targets');
      return true;
    }
    const bare = this.take('(?:take profit|target)(?: :| =| at| of)? <n>(?= (?:[.,;|)/]|stop|and|then|,))');
    if (
      bare !== null &&
      Number(bare[1]) <= 100 &&
      !/usd/.test(this.s) &&
      /(?:stop loss|stop) (?:\d+(?:\.\d+)? (?!usd)|at \d+(?:\.\d+)? %)/.test(this.s)
    ) {
      this.note(`"Target ${bare[1]}" is read as ${bare[1]}%.`);
      this.target = this.once(this.target, { n: need(bare[1]), sign: null }, 'targets');
      return true;
    }
    return false;
  }
  /** What the test begins with: "start with $10,000", "my account is $5,000", "I have $2,000". "Starting at $50,000" can be a price, so it is asked about. */
  private starts(): boolean {
    const USD = '<n> usd(?: (million|mil|billion))?';
    const BEGINS = '(?:start|starting|begin|beginning|started)';
    const ENDS = '(?= (?:[.,:;|)]|and|but))';
    const said =
      this.take(
        `(?:(?:i|we|the|my|test|with|a|initial|of) )*${BEGINS}(?: (?:with|(?:account|money|cash)(?: (?:at|from))?|of|out|:|=|is|the|test|a|capital))* ${USD}(?: (?:account|in cash|cash|starting|start|money))*(?: ,?(?: ?and)? (?:reinvest|reinvesting|compound|compounding)(?: (?:the|my|all|any|profit|profits|gains|everything|it))*)?`,
      ) ??
      this.take(`(?:initial|starting) (?:account|cash|money)(?: :| =| of| is)? ${USD}`) ??
      this.take(
        `(?:(?:with|from|on|i have|have)(?: a| an)? )?${USD} (?:(?:trading )?account|to start|to play with|to trade(?: with)?|(?:starting|initial)(?: account| cash| money)?)`,
      ) ??
      this.take(
        `(?:(?:the|my|with|a|an|total|trading) )*(?:account|budget|savings|cash)(?: (?:size|value|balance|account|of|is|has|:|=))* ${USD}${ENDS}`,
      ) ??
      this.take(`(?:i have got|i have|i got|ive got|have|(?:test|try|backtest)(?: (?:it|this|that))? with) ${USD}${ENDS}`) ??
      // Without a sign it can only be dollars: "start with 10k".
      this.take(
        `(?:(?:i|we|the|my|with|a) )*(?:${BEGINS}|initial)(?: (?:account|money|cash|balance))? (?:with|account|money|cash|of|is|:|=) <n>${ENDS}`,
      );
    if (said === null) return false;
    const n = need(said[1]);
    const money = said[2] ? inFull(n, said[2]) : n;
    this.startMoney = this.once(this.startMoney, money, 'amounts to start with');
    const no = whyNoStart(money);
    if (no !== null) throw new Doubt(money, no);
    return true;
  }
  private sizes(): boolean {
    const MONEY =
      '(?:account account|\\d+(?:\\.\\d+)? usd (?:(?:million|mil|billion) )?(?:trading )?account|account|money|cash|savings|total|net worth|position size|total account|trading account|account value|account money|stake|budget|pot)';
    const risk =
      this.take(
        `(?:(?:i|we|only|with|and|a|to|want|would|normally|always|use|size|sized|position|so|that|for|max) )*(?:risk|risking|risks|risked)(?: (?:of|is|only|about|=|:|no more than|just|max|at most|exactly|size|a))* <n> %(?: (?:of|my|the|a) )*(?: ?(?:of |my |the |a |total )*${MONEY})?(?: (?:per|on each|on every|each|every|a|on the|for each|for every) (?:trade|position|idea|time|entry|shot|setup))?`,
      ) ??
      this.take(`(?:(?:with|a|at|and|for) )*<n> % (?:(?:account|of account|per trade|trade) )*risk(?: per trade| each| a trade)?`) ??
      this.take(
        `(?:(?:i|we|position|sized?|size|each|trade|so|that|the|a|every|and|if|hitting|then|to|stopped|out|stop|hit|loss|off|losing) )+(?:costs? me|loses?|lose|costs?|risks?|is)(?: (?:exactly|only|about|just|max|at most))* <n> %(?: of)?(?: (?:my|the))? ${MONEY}`,
      );
    if (risk !== null) {
      this.risk = this.once(this.risk, { percent: need(risk[1]) }, 'risks');
      return true;
    }
    const riskUsd =
      this.take(
        '(?:(?:i|we|only|with|and|a|to|want|size|for) )*(?:risk|risking)(?: (?:of|is|only|about|=|:|no more than|just|max))* <n> usd(?: (?:per|on each|on every|each|every|a|on the) (?:trade|position|idea|time|entry|shot|attempt))?',
      ) ?? this.take('<n> usd risk(?: (?:per|each|a|every) (?:trade|position|attempt|time))?');
    if (riskUsd !== null) {
      this.risk = this.once(this.risk, { usd: need(riskUsd[1]) }, 'risks');
      return true;
    }
    if (this.starts()) return true;
    const usd = this.take(
      '(?:(?:i|we|id|ill|use|using|put|putting|puts|invest|investing|spend|spending|with|for|size|position size|sized|order size|and|each|trade|trading|per trade|at|amount|a|of|fixed|notional|is|=|:|in|just|only|like|say|throw|always|bet|stake|go in with|position) )*<n> usd(?: (?:worth|of|in|into|it|on|at|per|each|every|a|trade|trades|time|position|shot|pop|entry|size|notional|per trade|order|go|positions|times|fixed|every time|each time|whenever(?= (?:[.,;|])))(?= ))*',
    );
    if (usd !== null) {
      const n = need(usd[1]);
      // "At $500" is a price, and "for $500" a size.
      const said = need(usd[0]);
      const isPrice =
        /\bat \d/.test(said) ||
        (!/\b(use|using|put|putting|puts|invest|investing|spend|spending|with|size|sized|worth|of|per|each|trade|throw|bet|stake|amount|notional|buy|in|into|go in with|every)\b/.test(
          said,
        ) &&
          !/^(for )?\d+ usd (?=$)/.test(said)) ||
        (/\bin \d/.test(said) && !/put|invest/.test(said));
      if (
        isPrice ||
        this.sees(
          '(?:is|crosses|falls|rises|goes|stays|profit|gain|loss|up|down|below|above|more|higher|lower|cheaper|a (?:day|week|month)|(?:day|week|month|hour|daily|weekly|monthly))',
        )
      )
        return false;
      this.size = this.once(this.size, { usd: n }, 'sizes');
      // "I put in $200" is how somebody buys.
      if (this.puts && /\b(?:put|putting|puts|throw|invest|spend|bet)\b/.test(said))
        this.items.push(this.made({ enter: true, long: true }));
      return true;
    }
    const part =
      this.take(
        `(?:(?:use|using|put|putting|invest|investing|with|for|size|position size|sized?|and|each|trade|trading|go in with|allocate|at|:|=|is|in|on|only|my|a|of|bet|stake|risking|position|always|just|but|never more than|no more than|at most|max) )*<n> %(?: of)?(?: (?:my|the|available|total|whole|current|a|our))* ${MONEY}(?: (?:per trade|each time|each|per position|every time|whenever|a time|for each trade|on every trade|on each trade|size|in(?: the position)?|into it|on it|position|a trade))*`,
      ) ?? this.take('(?:position size|size|order size|sizing)(?: is| of| =| :)? <n> %');
    if (part !== null) {
      this.size = this.once(this.size, { percentOfMoney: need(part[1]) }, 'sizes');
      return true;
    }
    if (
      this.has(
        `(?:(?:go|going|and|with|put|use|using|invest|trade|in|at|compound|compounding|always|invested) )*(?:all in|all of my ${MONEY}|(?:my |the )?(?:full|whole|entire) (?:account|money|position|size|stake|cash)|all my ${MONEY}|everything i have|all the money|100 %|full compounding|full in|max size)(?: (?:each time|every time|per trade|on bitcoin|position|invested|compounding|long))*`,
      )
    ) {
      this.size = this.once(this.size, { percentOfMoney: HUNDRED_PERCENT }, 'sizes');
      return true;
    }
    if (
      this.has(
        `(?:(?:with|use|using|put|and|invest|for) )*(?:half|0.5)(?: of)?(?: (?:my|the))? ${MONEY}(?: (?:each time|every time|per trade|in|on it))*`,
      )
    ) {
      this.size = this.once(this.size, { percentOfMoney: '50' }, 'sizes');
      return true;
    }
    return false;
  }
  /** Costs, days and money of the test are set beside the words. Saying so keeps nobody in the dark. */
  private asides(): boolean {
    const costs = this.has(
      '(?:(?:with|and|plus|include|including|incl|assume|fees|fee|costs|slippage|commission|commissions|:|=|,|trading|taker|maker|of) )*(?:<n> % (?:(?:taker|maker|trading|round trip|exchange) )*(?:fee|fees|slippage|commission|commissions|costs)|(?:fees|fee|costs|slippage|commission|commissions)(?: (?::|=|of|is|at|are))* <n> %|(?:fees|slippage|costs) (?:incl|included|including))(?: (?:per|each|a|every|side|trade|way|order|taker|maker|both|sides))*',
    );
    if (costs) {
      this.note('Fees and slippage are not taken from the words: the test takes those of the exchange.');
      return true;
    }
    const days = this.has(
      '(?:(?:test|run|check|try|backtest|date range|dates|period|from|over|for|in|during|:|=|it|this|on|data|since) )*(?:\\d{4}-\\d\\d-\\d\\d (?:to|until|;|through|and) (?:\\d{4}-\\d\\d-\\d\\d|today|now)|(?:since|from) 20\\d\\d(?: (?:onwards?|on|until now|to now|to 20\\d\\d|until 20\\d\\d))?|(?:the )?(?:last|past) (?:<n> )?years?)(?= [.,;|?!)])',
    );
    if (days) this.note('The days tested are not taken from the words: they are set beside them.');
    return days;
  }
  /** "Weekdays only", "only between 13:00 and 17:00 UTC". */
  private hours(): boolean {
    return (
      this.attempt(() => {
        const days: Readonly<Record<string, Expr>> = {
          weekdays: { op: '<=', a: { clock: 'weekday' }, b: line.num(5) },
          weekends: { op: '>=', a: { clock: 'weekday' }, b: line.num(6) },
        };
        const LEAD =
          '(?:(?:and|but|,|\\(|i|just|only|trade|trades|trading|take|take trades|entries|enter|open|test|on|during|the|works?) )*';
        const isWeek =
          this.has(`${LEAD}(?:weekdays?|work days?|working days?|monday (?:to|through|;|until) friday)(?: only)?(?= (?:[.,;|)]))`) ||
          this.has(
            `${LEAD}(?:not|no|never|except|skip|avoid|excluding|without)(?: (?:on|at|during|the|trades|trading|over|entries))* weekends?(?= [.,;|)])`,
          );
        const isEnd =
          !isWeek && this.has(`${LEAD}(?:only|just)(?: (?:on|at|during|the|trade))* weekends?(?= [.,;|)])|(?:on )?weekends? only`);
        if (isWeek || isEnd) {
          this.note(`A trade is only opened on ${isWeek ? 'Monday to Friday' : 'Saturday and Sunday'}, by UTC.`);
          this.always.push(need(days[isWeek ? 'weekdays' : 'weekends']));
          return true;
        }
        const DAYS = '(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?';
        const off = this.take(
          `(?:(?:and|but|,|\\(|i|just|please) )*(?:not|no|never|except|skip|avoid|excluding|without|dont)(?: (?:on|at|during|the|trade|trades|trading|open|buy|over|entries|new|for|it is))* ${DAYS}(?: (?:or|and|,)+ (?:on )?${DAYS})?(?= [.,;|)])`,
        );
        if (off !== null) {
          const order = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
          for (const day of [off[1], off[2]])
            if (day) this.always.push({ op: '!=', a: { clock: 'weekday' }, b: line.num(order.indexOf(day) + 1) });
          this.note('A day begins at 00:00 UTC, and a trade that is open then stays open.');
          return true;
        }
        if (
          !this.lead(
            '(?:(?:and|but|,|\\(|i|just|only|trade|trades|trading|take|take trades|entries|enter|test|during) )*(?:only|just|trade|trading|test) (?=(?:between|from) \\d)',
          )
        )
          return null;
        const at = this.clock();
        if (at?.is !== 'so') return null;
        this.has('only|please');
        if (!this.sees('[.,;|)]')) return null;
        this.always.push(at.e);
        return true;
      }) ?? false
    );
  }
  private others(): boolean {
    if (this.hours()) return true;
    if (this.has(COSTS_HEARD)) {
      this.note(COSTS);
      return true;
    }
    if (this.asides()) return true;
    const side = this.take('side (?:: |= )?(both|long only|long|short only|short)(?= [.,;|])');
    if (side !== null) {
      if (side[1] === 'both') this.both = true;
      else if (need(side[1]).startsWith('long')) this.onlyLong = true;
      else this.onlyShort = true;
      return true;
    }
    if (
      this.has(
        '(?:(?:i|and|but|,|just|we|then) )*(?:never sell(?: it)?|no selling|hold (?:it )?forever|keep (?:it )?forever|hodl(?: it)?|never sold|hold (?:it |everything )?until (?:now|the end|today)|no exit(?: rule)?|leave it alone)(?= [.,;|])',
      )
    )
      return true;
    if (
      this.has(
        '(?:(?:and|the|but|just|it) )*(?:long only|only long|only longs|longs only|long side only|only go long|no short|no shorting|never short|never shorting|no short selling|only the long side|dont short|do not short|only buy no short|one direction)(?: (?:here|please|trades))?',
      )
    )
      return (this.onlyLong = true);
    if (
      this.has(
        '(?:(?:and|the|but|just) )*(?:short only|only short|short side only|short side|no long|only shorting)(?: (?:here|please|trades|test on|test))?',
      )
    )
      return (this.onlyShort = true);
    if (
      this.has(
        '(?:(?:trade|trading|go|do|play|it|in|for|and|the|works|test|take|with|on|please|strategy) )*(?:both ways|both directions|both sides|both long and short|long and short|long / short|short and long|either way|either direction|long or short|always in the market|in both directions|reverse on (?:the )?(?:opposite|opposing) (?:signal|cross)|flip on (?:the )?opposite (?:signal|cross)|flip on (?:the )?close|flip strategy|flip|stop and reverse|always in)(?: (?:please|strategy|trades|test|allowed))?(?! (?:when|if|to|it|red|green|bullish|bearish|up|down|long|short))',
      )
    )
      return (this.both = true);
    if (
      this.has(
        '(?:(?:and|the|do|with|just|then) )*(?:vice versa|(?:the )?(?:opposite|reverse|mirror|inverse|same but opposite|mirrored|same in reverse)(?: (?:for|on|to|when|go))+ (?:the )?(?:short|shorting)(?: side)?|(?:short|shorts?) (?:for|on|is|are|in|does|do|when)? ?(?:the )?(?:opposite|reverse|mirror|inverse|vice versa|mirrored))',
      )
    )
      return (this.mirrored = true);
    if (
      this.has(
        '(?:(?:,|and|or|just) )*(?:otherwise|else|if not|when not)(?: (?:,|i|we|sit|stay|stays|be|go|just|am|hold|holding|in|to|into|out|is|its|then|keep|remain))* (?:cash|flat|out|usd|usdc|usdt|nothing|stables|sidelines|on the sidelines)|(?:(?:,|and|or|just|sit|stay|go|be|hold) )*(?:in |to )?(?:cash|flat|out|usdc?|stables) (?:the rest of the time|the rest|otherwise|the remaining time|when not)',
      )
    )
      return (this.otherwiseOut = true);
    const even = this.take(
      '(?:(?:and|then|i|also) )*(?:move|moving|put|set|bring|shift)(?: (?:the|my))? (?:stop loss|stop)(?: (?:up|down))? to (?:break even|entry|my entry|the entry|entry price)(?: (?:once|when|after|if|at|as soon as)(?: (?:it|its|is|we are|im|i am|up|price|in profit|by|goes|the trade|at|reaches|hits|profit|a))* <n> (%|r)(?: (?:up|profit|in profit|of profit|gain))*)',
    );
    if (even !== null) {
      if (even[2] === 'r') this.evenAtR = need(even[1]);
      else this.breakEven = need(even[1]);
      return true;
    }
    if (
      this.has(
        '(?:(?:with|at|no|use|using|and|on) )*(?:1 times leverage|no leverage|without leverage|zero leverage|leverage 1|not leveraged|unleveraged|no margin)',
      )
    )
      return true;
    if (
      this.sees(
        '(?:(?:with|at|use|using|and|on|max|high) )*(?:<n> times (?:leverage|lev|levrage|long|short|margin|levered)|leverage)|(?:with|at|use|using|on) <n> times(?= (?:when|if|once|whenever|stop|[.,|])|$)',
      )
    )
      return this.fail('the lab does not borrow, so there is no leverage. It tests with your own money only');
    if (
      this.has(
        '(?:(?:include|including|incl|with|assume|and|model|use|after|minus|take) )*(?:<n> % )?(?:taker |maker |trading |exchange |round trip )*(?:fees?|slippage|commissions?|costs?)(?: (?:and|or|are|is|of|:|=|included|incl|per|each|a|on|side|fill|order|trade|way|<n> %|bps|<n> bps|slippage|fees?|please|both sides))*',
      )
    ) {
      this.note(COSTS);
      return true;
    }
    if (
      this.has(
        '(?:(?:and|with|just|only|the|there is|have|keep|max|maximum|high|a|of) )*(?:1 trades? (?:max|at once)|one trade max|no overlapping trades?|no overlap|no pyramiding|pyramiding (?:off|0|none)|one (?:position|trade)(?: open)? at a time|1 (?:position|trade)(?: open)? at a time|(?:concurrent |open )*positions?(?: :| =)? ?1|1 (?:concurrent |open )*positions?|never (?:average|averaging|add|adding)(?: down| to (?:it|a loser|losers|the position))?|no averaging(?: down)?|no adding(?: to it)?|dont add(?: to it| while long)?|one position max|one at a time|single position|no re entry until flat|max 1)(?: (?:open|only|max|at a time|on each side))*',
      )
    )
      return true;
    if (
      this.has(
        '(?:(?:and|run|test|tested|testing|backtest|back test|check|over|for|on|from|in|during|using|it|this|the|a|data|period|date range|do|through|see|show me|see how|with|lets|would have|have done|done) )*(?:(?:the )?(?:last|past|previous) (?:<n> )?(?:years?|months?|week|month|couple of years|few years|few months)(?: of data| data)?|since (?:the )?(?:start of |beginning of |january |jan |early |end of )?(?:19|20)\\d\\d|(?:from |in |of |for |during |over |on |all of |the whole of |between )+(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* )?(?:19|20)\\d\\d(?: ?(?:to|until|thru|through|and|;|-)+ ?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* )?(?:(?:19|20)\\d\\d|now|today))?|last year|this year|2 years|years?)(?= (?:[.,;|)]|and|buy|short|when|to|data|only|please))',
      )
    ) {
      this.note(PERIOD);
      return true;
    }
    return false;
  }

  /** "SOL 15m", "4h: ...": a length of candle that stands by itself. */
  private bareFrame(): boolean {
    const got = this.take(
      '(?:(?:on|the|a|in|my) )*(\\d+ (?:minute|hour|day|week)|daily|hourly|weekly|monthly)(?! (?:high|low|average|ago|later|(?:ema|sma|ma)(?= )(?! (?:\\( )?\\d+(?: ?[,/] ?\\d+)?)|in a row|in|range|before|of|max|and sell|and close|roc|return|change|rsi|momentum)(?= ))(?: (?:chart|candle|close|closes|bars?|breakout|scalp|swing|strategy|setup|trade|play)(?= ))?',
    );
    if (got === null) return false;
    this.isInterval(need(got[1]));
    return true;
  }

  // ---- who does what ----

  private act(): boolean {
    if (this.sees('(?:close|closes|closing|long|short|out|in|flat|open|enter|trade|take)') && this.sawCond()) return false;
    const from = this.at;
    const did = this.attempt((): Act | null => {
      const act = this.acting();
      // "Close at the end of 12 candles": a number is never swallowed by an order.
      return act !== null && act.conds.length === 0 && /\d candle/.test(this.s.slice(from, this.at)) ? null : act;
    });
    if (did === null) return false;
    // "RSI below 30 and the trend is bullish" is one more condition, and no second order.
    const [, joint, bullish] = /^(and |but )?(.*\bbullish)\b/.exec(this.s.slice(from, this.at)) ?? [];
    const isMore = this.lastAct?.enter === true || (joint !== undefined && this.itemBefore?.is === 'cond');
    if (bullish !== undefined && did.enter && isMore) throw new Unclear(asWritten(bullish), UNKNOWN);
    this.coinsSince(from);
    this.items.push({ ...did, at: from });
    return true;
  }
  /** A coin inside a rule is the one it is about: "when BTC falls, buy ETH" names two. */
  private coinsSince(from: number): void {
    for (const [, coin = ''] of this.s.slice(from, this.at).matchAll(/coin_(\w+)/g)) this.coins.set(coin, coin);
  }
  /** "Close above the average" is a rule and "close the trade" an order. */
  private sawCond(): boolean {
    const from = this.at;
    const isOrder =
      this.sees(
        '(?:close|closing|closes) (?:it|the (?:trade|position|long|short|whole|deal)|my|position|everything|out|half|all|long|short|when|if|after|at|on|in|<n>|trade|plus|minus|once|by|as)',
      ) || this.sees('(?:long|short|enter|open|in|out|flat|take|trade) (?!entry)');
    if (isOrder) return false;
    let got = false;
    try {
      got = this.attempt(() => (this.one() === null ? null : true)) ?? false;
    } catch (error) {
      if (!(error instanceof Unclear)) throw error;
    }
    this.at = from;
    return got;
  }
  private acting(): Act | null {
    const I =
      '(?:(?:i|we|you|id|ill|im|then|so|just|also|will|would|want|wanted|like|to|going|can|could|lets|let us|now|do|please|try|trying|always|only|and|but|be|am|market|immediately|simply|should|must|it|the bot|system|make|makes?|look|looking|again|a|an|the|first|start|started|kept|rule|signal|is|test|strategy|idea|interested|interested in|plan|about|how|what|my|thinking|of|place|by|on|open|opening|enter|entering|get|go|going|take|there|place|put|exactly|jump|hop|step|coin|usually|normally|do a|need|needs|:|=|for|time|at|have|has|had|been|it is|its|that is|when) )*';
    const ENTRY = '(?: (?:entry|entries|trade|trades|position|positions|side|order|signal|setup|rule|condition|trigger)(?= ))*';
    const label = this.take(
      '(?:(?:condition|rule|signal|trigger|rules|conditions) (?:for|to) )?(?:(long|buy|bull)|(short|sell|bear)|(both))? ?(?:entry|entries|enter|setup|trigger|open|_ ?entry)(?: (?:rule|condition|signal|long|when|if|on|at|is|criteria|trigger|\\( long \\)|\\( buy \\)))* ?(?:(?:\\( )?(short)(?: \\))? ?)?(?::|=|;)',
    );
    const plain =
      label === null
        ? (this.take(
            '(?:(?:condition|rule|signal|trigger|rules|conditions) (?:for|to) )?(?:(long|buy)|(short|sell))(?: (?:when|if|rule|condition|signal))? ?:',
          ) ?? this.take('(?:condition|rule|signal|trigger|rules|conditions) (?:for|to) (?:(long|buy|entry)|(short))(?= )'))
        : null;
    if (plain !== null)
      return this.made(
        /\bsell\b/.test(need(plain[0])) && !this.sells ? { enter: false, long: null } : { enter: true, long: (plain[1] ?? '') !== '' },
      );
    if (label !== null)
      return this.made({
        enter: true,
        long: label[2] || label[4] ? false : label[1] ? true : this.sides.short && !this.sides.long ? false : true,
      });
    const out =
      this.take(
        '(?:(?:condition|rule|signal|trigger|rules) (?:for|to) )?(?:exit|exits|leave|close|sell|out|exit rule|_ ?exit)(?: (?:rule|condition|signal|when|if|on|at|is|criteria|trigger))* ?(?:\\( )?(?:(long|longs)|(short))?(?: \\))? ?(?::|=)',
      ) ?? this.take('(?:(long)|(short))(?: |_)(?:exit|exits)(?: :| =| ;)?');
    if (out !== null) return this.made({ enter: false, long: out[1] ? true : out[2] ? false : null });
    const cover = this.take(
      `${I}(?:cover|covering|covered|buy (?:it |them |<coin> )?(?:back|to cover)|buying (?:it )?back|bought (?:it )?back|buy again|buy <a>?short back|close (?:the |my |that )?(?:short|shorts)(?: position)?|exit (?:the )?short|get out of the short|take the short off)${OUT}`,
    );
    if (cover !== null) return this.made({ enter: false, long: false });
    // "Get in long whenever RSI holds beneath 30" is an entry.
    const isEntry = this.sees(`${I}(?:get|go|jump|hop|step|come|put me) in`);
    const holds = isEntry
      ? null
      : this.take(
          `${I}(?:stay|stays|be|remain|sit|hold|holding|keep|own|am|is|only hold|holding|in)(?: (?:only|just|the))*(?: (?:long|short|in|<coin>|it|in the market|invested|a long|a short|a position|in <coin>|long <coin>|short <coin>|in it|on|only|the coin))* (?:as long as|while|only when|only while|only if|whenever|when|if|so long as)`,
        );
    if (holds !== null) {
      const words = need(holds[0]);
      const said = /\bshort\b/.test(words) ? false : /\blong\b/.test(words) ? true : null;
      // "Buy when A, hold it as long as B": out as soon as B is no longer so, and nothing B has to be for going in.
      const { lastAct, lastItem } = this;
      if (lastAct?.enter === true && !lastAct.holds && lastItem?.is !== 'act' && this.items.some((i) => i.is === 'cond'))
        return { ...this.made({ enter: false, long: said }), whilst: true };
      return this.made({ enter: true, long: said ?? !(this.sides.short && !this.sides.long), holds: true });
    }
    const short = this.take(
      `${I}(?:short|shorting|shorted|sell short|short sell|sell <coin> short|selling short|sell it short|go short|flip to short|flip short|close(?: it| the long)? and (?:go|open|flip)(?: a)? short|switch to short|go to short|open (?:a )?short|bet against|short selling)(?: (?:the|a|an|this))*(?: open| close(?! (?:if|when|at|on|after|the|it|once)))?${WORDS}${ENTRY}`,
    );
    if (short !== null) return this.made({ enter: true, long: false });
    const isOne = this.take(
      '(?:is|thats|that is|means|equals|=)(?: (?:a|my|the|an))* (?:(short|sell)|(buy|long))(?: (?:signal|entry|trade|setup|for me|to me|here))*(?= [.,;|)])',
    );
    if (isOne !== null) return this.lastItem?.is === 'cond' ? this.made({ enter: true, long: (isOne[1] ?? '') === '' }) : null;
    const fade = this.take(
      `${I}(?:fade|fading(?! (?:[.,;|)]|and|then|buy|sell|stop))|trade (?:the opposite way|against it|the other way)|go the opposite way|go against it)${WORDS}`,
    );
    if (fade !== null) return { ...this.made({ enter: true, long: null }), fades: true };
    const long = this.take(
      `${I}(?:buy|buying|bought|buys|purchase|purchasing|long(?! (?:only|term|side|upper|lower|wick))|longing|go long|enter long|going long|flip to long|flip long|close(?: it| the short)? and (?:go|open|flip)(?: a)? long|switch to long|trade <coin> long|accumulate|accumulating|scoop up|take(?= (?:the |a )?(?:first|next|longs?|trade when))|get in|jump in|hop in|go in|come in|get back in|back in|enter|entering|entry|load up(?: on)?|grab|pick up|ape in|catch the knife|i enter|(?<!the )open(?! (?:is|was|price|of|above|below|over|under|crosses|falls|drops|rises|goes|breaks|<|>))|buy in|bullish(?! (?:engulf|pin|candle|cross|close|macd|trend|bar|hammer|signal|on)))(?: (?:the|a|an|this|some|more))*${WORDS}${ENTRY}`,
    );
    if (long !== null) {
      const words = need(long[0]);
      if (/\b(?:not|never)\b/.test(words)) return null;
      return this.made({ enter: true, long: true });
    }
    const until = this.take(
      '(?:(?:and|then|just|so|it|i|we|the|position|trade|that|stay|stays|staying|hold|holding|keep|keeping|hang|ride|riding|let|run|wait|waiting|waited|remain|in|on|long|short|with|<coin>|sit|for|onto|to|this|them|until|give it|let it run) )*(?:until|and wait for|and hold for(?= a (?:new|close|cross))|wait for|waited for)(?: (?:when|the moment|the time))*',
    );
    if (until !== null) return this.lastAct === undefined ? null : this.made({ enter: false, long: null });
    const sell = this.take(
      `${I}(?:sell|selling|sold|sells|exit|exits|exiting|get out|getting out|go out|gtfo|out|(?<!\\b(?:on|a|the|daily|hour|minute|at|candle|its|every|each|any) )close(?! (?:is|above|below|over|under|crosses|falls|returns|gets|goes|>|<|of|price|near|in the|up|down|higher|lower|back))|closing(?! (?:price|above|below|over|under|high|low|in|up|down))|closed|flatten|flat|abort|liquidate|dump it|dump|unload|offload|cash out|take it out|leave|bail(?: out)?|step aside|go to cash|move to cash|back to cash|exit to cash|to cash|cash|off|scratch|sit in cash|stay in cash|be in cash|hold cash|sit out|book it|take profits?|get rid|done|im done|i am done|get flat|go flat|be flat|get me out|trade out|quit|cut|end(?! of)|get stopped out|im out|pull out|take off)(?: (?:the|a|an|this|some|more|of))*${OUT}${ENTRY}(?: (?:for (?:a )?(?:profit|gain|win)|once|as soon as|out of it|to cash|and go flat|and go to cash|into cash|position|and take profits?|and take the profit|and wait|and repeat|for cash))*`,
    );
    if (sell !== null) {
      const words = need(sell[0]);
      const isSell = /\b(?:sell|selling|sold|sells)\b/.test(words);
      if (isSell && this.sells) return this.made({ enter: true, long: false });
      const long = / long\b/.test(words) ? true : / short\b/.test(words) ? false : null;
      return { ...this.made({ enter: false, long }), sells: isSell, ...(/\bnext\b/.test(words) ? { next: true } : {}) };
    }
    return null;
  }
  private made({ enter, long, holds = false }: { readonly enter: boolean; readonly long: boolean | null; readonly holds?: boolean }): Act {
    return { is: 'act', enter, long, conds: [], holds };
  }

  // ---- when ----

  private rule(): boolean {
    const isExit = this.lastAct?.enter === false;
    const from = this.at;
    const no = this.attempt(() => {
      if (
        !this.has(
          '(?:(?:and|but|also|,) )*(?:(?:skip|avoid|ignore)(?: (?:it|the trade|the entry|entries|entry|trades|buying|entering|this|if there|signals?))* (?:if|when|whenever|while)|(?:no|dont|do not|never)(?: (?:trade|trades|buy|enter|entry|entries|go long|go short|short|open|it|anything))+ (?:if|when|while|whenever)|(?:but )?(?:not|except) (?:if|when|while)|unless)(?: (?:the|there is|its|it is))*(?= )',
        )
      )
        return null;
      return this.group();
    });
    if (no !== null) {
      // "Hold it eight weeks unless it closes below": one more way out.
      if (
        isExit &&
        /\bunless $|\bunless (?:\S+ ){1,4}$/.test(
          this.s
            .slice(from, from + 40)
            .split(' ')
            .slice(0, 3)
            .join(' ') + ' ',
        )
      ) {
        this.coinsSince(from);
        this.items.push({ is: 'cond', cond: no, when: true, only: false, end: this.at });
        return true;
      }
      if (isExit) this.fail('it is not clear whether this is about going in or getting out');
      this.coinsSince(from);
      this.never.push(no);
      return true;
    }
    const got = this.attempt(() => {
      const when = this.take(
        '(?:(?:and|but|then|,|or|so|only|also|just|like|say|the|every|each|at|on) )*(?:when|whenever|if|once|as soon as|as|after|every time|each time|the moment|the minute|the day|the first time|at any|on any|on every|on each|on|upon|at|wait for|waiting for|wait until|wait|provided|because|following|given|assuming|suppose|for|with|in case|where|while|as long as|only if|only when|say|unless)(?: (?:that|when|if|then|there is|we have|we see|i see|we get|a|the|to|for|like|also|every|each|ever|is|both|all|only|for|say))*(?= )',
      );
      // "Closes at its high on high volume": those words only go on with the rule before them.
      const isMore =
        this.lastItem?.is === 'cond' && when !== null && /^(?:(?:on|with|at|in|for|and|the|a|every|each) )+$/.test(need(when[0]));
      const only = when !== null && /only|provided|as long as|while/.test(need(when[0]));
      if (when !== null && /unless|because/.test(need(when[0]))) return null;
      this.lead('(?:(?:it is|its|price is|there is|is|the) )+(?=(?:after|down|up|below|above))');
      const isIf =
        when !== null &&
        /\b(?:if|when|whenever|once|unless|as soon as)\b/.test(need(when[0])) &&
        !this.sees('(?:<n> )?(?:candle|hour|day|week) (?:have |has )?(?:pass|passed|passes|later|elapsed)');
      const held = !isIf && (isExit || when === null || /after|wait/.test(need(when[0]))) ? this.heldFor(when !== null) : null;
      if (held !== null) return { is: 'cond' as const, cond: held, when: when !== null, only: false, end: this.at };
      let cond = this.group();
      // "Sell at the upper band": the "at" belongs to the line.
      const at = when === null ? null : /(?:^| )at (?:(?:the|a) )*$/.exec(need(when[0]));
      if (cond === null && at !== null) {
        this.at -= at[0].trimStart().length;
        cond = this.group();
      }
      cond ??= when === null || need(when[0]).endsWith(' at ') ? this.bareLevel() : null;
      return cond === null ? null : { is: 'cond' as const, cond, when: when !== null && !isMore, only, end: this.at };
    });
    if (got === null) return false;
    this.linked(from, got.cond);
    this.coinsSince(from);
    this.saidBefore(from, got.when);
    this.items.push(got);
    return true;
  }
  /** "There is momentum and the RSI is below 30": small talk that is joined to the condition from the front. */
  private saidBefore(from: number, isWhen: boolean): void {
    const { small } = this;
    const isFirst = this.lastItem === undefined || (this.lastItem.is === 'mark' && this.lastItem.strong);
    if (isWhen || !isFirst || small.to !== from || !/(?:^|[.|;?!] )$/.test(this.s.slice(0, small.from))) return;
    const before = this.s.slice(small.from, from);
    const isJoined = /^(?:and|or|but|with|plus) /.test(this.s.slice(from));
    const words = isJoined ? before.trim() : (/^(.*) (?:and|or|but|with|plus) (?:(?:the|a|an) )?$/.exec(before)?.[1] ?? '');
    if (claims(words)) throw new Unclear(asWritten(words), UNKNOWN);
  }
  /** The last run of words that change nothing. */
  private small = { from: 0, to: -1 };
  /** An "or" between two rules that were not read together would be lost here, and an "and" between two ways out. */
  private linked(from: number, cond: Cond): void {
    const { lastItem, lastAct } = this;
    if (lastItem?.is !== 'cond') return;
    const words = this.s.slice(lastItem.end, this.at).split(' ');
    const between = [...this.s.slice(lastItem.end, from).split(' '), ...words.slice(0, 3)];
    if (lastAct?.enter !== false && (cond.is === 'any' || lastItem.cond.is === 'any'))
      this.fail('with "and" and "or" in one rule it is not clear what belongs together. Say it in two sentences');
    if (between.includes('again') && lastAct?.enter !== false)
      this.fail('it is not clear whether this is one more condition or another way in. Say "and" or "or"');
    if (between.includes('or') && lastAct?.enter !== false) this.fail('it is not clear what belongs together with this "or"');
    if (/^(?:and|but|also|plus|\()$/.test(between.find((w) => w !== '') ?? '') && lastAct?.enter === false)
      this.fail('it is not clear what belongs together with this "and"');
  }
  /** "Buy 0.40 sell 0.55": a price right behind the order. */
  private bareLevel(): Cond | null {
    return this.attempt(() => {
      if (this.lastItem?.is !== 'act' || !this.speaksOfLevels) return null;
      const got = this.take('(?:at |in )?<n>(?: usd)?(?= (?:[.,;|)]|and|or|then|sell|buy|stop|take|target|cover|exit|out))');
      if (got === null) return null;
      // "Short when the RSI goes over 75, close at 50" still speaks of the RSI.
      const { last } = this;
      if (last !== null && last.left.is !== 'price') {
        if (last.left.is !== 'percent' || / usd /.test(need(got[0]))) return this.fail('say what has to reach this number');
        // 2.5 is a price, and nobody waits for an RSI of 2.5.
        const level = need(got[1]);
        if (!/^\d+$/.test(level) || Number(level) < 10 || Number(level) > 95) return this.fail('say what has to reach this number');
        this.note(`"${level}" is read as the line named before it, and not as a price.`);
        return {
          is: 'compared',
          c: { left: last.left, right: { e: line.num(level), is: 'number' }, up: null, crosses: false, orEqual: true },
        };
      }
      return { is: 'at', level: need(got[1]), up: null, soft: true };
    });
  }
  /** "after 3 days", "24 hours later", "the next day": how long something is held. */
  private heldFor(hasWhen: boolean): Cond | null {
    // "A touch of the 200 day average, hold 90 days": nobody said who goes in, and still it speaks of getting out.
    if (
      this.lastAct === undefined &&
      this.items.some((x) => x.is === 'cond') &&
      this.sees('(?:(?:and|then) )*(?:hold|holding) (?:it )?(?:for )?<n>')
    )
      this.items.push(this.made({ enter: false, long: null }));
    const { lastAct } = this;
    return this.attempt(() => {
      if (lastAct === undefined) return null;
      const before = this.s.slice(0, this.at);
      const { lastItem } = this;
      // "Sell after the RSI has been above 70 for 3 candles", with nothing between the rule and its "for".
      const goesOn =
        !lastAct.enter &&
        lastItem?.is === 'cond' &&
        (lastItem.end === this.at ? this.sees('for') : before.endsWith(' for ') && lastItem.end === this.at - 'for '.length);
      if (
        goesOn ||
        (lastAct.enter &&
          lastItem?.is === 'cond' &&
          before.endsWith(' for ') &&
          !/\b(?:hold|holding|keep|held|stay|ride)\b[^.;|]*$/.test(before) &&
          this.sees('(?:(?:a|an|about|the next|only|just|at least) )*(?:<n> )?(?:candle|minute|hour|day|week|month)'))
      )
        this.fail(
          'it is not clear whether you hold it that long, or whether the rule has to be so that long. Say "hold it for ..." or "stays above ... for ..."',
        );
      const holds =
        /\b(?:hold|holding|keep|give it|held|stay in|ride|for|holding the short|holding the long)\b(?: \w+){0,4} $/.test(
          this.s.slice(0, this.at),
        ) || this.sees('(?:(?:and|then|to|i|just|it|also) )*(?:hold|holding|keep|give it|held|ride it)');
      const over = this.take('held for (?:>|>=|for|=|at least|more than)* ?<n>(?: candle)?(?= [.,;|)]| or)');
      if (over !== null) return { is: 'held', candles: Number(need(over[1])) };
      const isWaiting = / wait(?:ing)? (?:for )?$/.test(before);
      const waits = this.take(
        `(?:(?:and|then|,|just) )*${isWaiting ? '' : 'wait(?:ing)? (?:for )?'}(?:(?:a|an|one|exactly|about|only|another) )*(?:<n> )?(candle|minute|hour|day|week|month)(?= (?:(?:and|to|then|before|,|i|until) )*(?:sell|selling|close|exit|get out|cover|out|sold))`,
      );
      if (waits !== null) return { is: 'held', candles: Number(this.candles(waits[1] || '1', need(waits[2]))) };
      const later =
        lastAct.enter && !holds && (this.s.slice(0, this.at).endsWith(' after ') || this.sees('(?:(?:and|then|,) )*after'))
          ? this.take(
              '(?:(?:and|then|,) )*(?:after )?(?:(?:a|an|one|exactly|about|only) )*(?:<n> )?(candle|minute|hour|day|week|month)(?= (?:(?:i|we|just|then|,) )*(?:sell|close|exit|get out|cover|out))',
            )
          : null;
      if (later !== null) return { is: 'held', candles: Number(this.candles(later[1] || '1', need(later[2]))) };
      if (lastAct.enter && !holds) return null;
      const got = this.take(
        '(?:(?:and|then|to|i|just|it|also|or) )*(?:(?:hold|holding|keep|keeping|give|giving|held|ride|riding|let)(?: (?:it|the|the short|the long|short|long|each|position|trade|on|them|that|on to it|run|ride|onto it|this|for|coin))* )?(?:(?:after|for|in|within|about|exactly|only|around|a|an|one|full|max|at most|just|another|the|up to|no longer than|like|maybe|by|roughly|time|time stop|=|:|of|high|maximum|more|next) )*(?:<n> )?(candle|minute|hour|day|week|month|fortnight|close|open)(?! (?:high|low|average|ema|sma|ma|donchian|closing|range|channel|extreme) )(?: (?:later|after|on|max|maximum|high|or so|at most|no matter what|at the latest|latest|from then|from entry|after entry|after that|afterwards|total|straight|have passed|pass|passed|elapsed|and then|then|and|sell|exit|close|out|it|i|hold|holding|if nothing|if neither hit|regardless|each time|at the close|at close|on the close|open|close|later at|in the trade|more|before|selling|before i get out|before selling))*',
      );
      if (got === null) return null;
      const words = need(got[0]);
      const n = got[1] || '';
      const unit = need(got[2]);
      // "3 candles after the RSI goes above 70" counts from there, and not from the entry.
      if (/\bafter $/.test(words)) {
        let follows = false;
        this.attempt(() => {
          this.has('(?:the|when|its|it|a|an)');
          follows = this.group() !== null;
          return null;
        });
        if (follows) this.fail('the lab counts candles from the entry, or in a row up to now, and not from another moment before');
      }
      if (/^(close|open)$/.test(unit) && !/next/.test(words)) return null;
      if (n === '' && !/\b(?:a|an|one|next|another|full)\b/.test(words)) return null;
      if (!holds && !hasWhen && !/\b(?:after|later|next|in|within|max|elapsed)\b/.test(words)) return null;
      const [count, of] = unit === 'fortnight' ? ['14', 'day'] : [n || '1', /^(close|open)$/.test(unit) ? 'candle' : unit];
      const candles = Number(this.candles(count, of));
      if (lastAct.enter) this.items.push(this.made({ enter: false, long: null }));
      return { is: 'held', candles };
    });
  }

  // ---- what changes nothing ----

  /**
   * "... and everyone is long": small talk that is joined to a condition is meant as one, so it is refused by name. Behind a comma, or behind
   * a stop, it is named and left.
   */
  private claim(): boolean {
    const isMark = this.lastItem?.is === 'mark' || this.lastItem?.is === 'then';
    const before = this.itemBefore;
    if (before?.is !== 'cond') return false;
    const [lead = '', joint] = /^(?:(and|or|but|with|plus) )?/.exec(this.rest) ?? [];
    if (joint === undefined && !isMark) return false;
    const [words = ''] = /^.*?(?= (?:[.,;:|?!()]|and|or|but|then) )/.exec(this.rest.slice(lead.length)) ?? [];
    const from = this.at;
    this.at += lead.length;
    const end = this.at + words.length + 1;
    while (this.at < end && this.has(FILLER));
    const left = this.s.slice(this.at, end).trim();
    this.at = from;
    if (!claims(words) || !(left === '' || speaksOfOthers(words))) return false;
    const isBehindRule = !/\d|\bstop\b/.test(this.s.slice(before.end, from));
    if (speaksOfOthers(words) || (joint !== undefined && isBehindRule)) throw new Unclear(asWritten(words), UNKNOWN);
    this.at += lead.length;
    this.aside(words);
    return true;
  }

  private filler(): boolean {
    // "So I don't get wiped out" goes as a whole, before its "so I" is taken for nothing.
    if (this.sees('so (?:that )?(?:i|we|it|you) (?:dont|do not|wont|cant|doesnt)') && this.remark()) return true;
    // A remark in brackets goes as a whole, before its first bracket is taken for nothing.
    if (this.withStories && this.rest.startsWith('( ') && this.story()) return true;
    const from = this.at;
    if (!this.has(FILLER)) return false;
    this.small = { from: this.small.to === from ? this.small.from : from, to: this.at };
    return true;
  }
  /** A whole sentence, or what stands behind a "because", without anything in it that could be a rule. It is named and left. */
  /** Where an idea comes from, told before it. Only tried where the text cannot be read otherwise, and named in the notes. */
  private story(): boolean {
    const last = this.lastItem;
    if (!this.withStories) return false;
    const inBrackets = /^\( ([^()]*) \) /.exec(this.rest);
    if (
      inBrackets !== null &&
      !/\d/.test(need(inBrackets[1])) &&
      !OPERATIVE.test(need(inBrackets[1])) &&
      !SIDES.test(need(inBrackets[1]))
    ) {
      this.aside(need(inBrackets[0]).trim());
      return true;
    }
    if (last !== undefined && !(last.is === 'mark' && last.strong)) return false;
    if (this.title()) return true;
    const [clause = ''] = /^.*?(?= (?:[.;|?!]|, (?:so|but|say|lets|and so|then)) )/.exec(this.rest) ?? [];
    const opener = this.sees(STORY) ? '' : (new RegExp(`^${WONDER} `).exec(clause)?.[0] ?? null);
    if (clause === '' || opener === null) return false;
    const said = clause.slice(opener.length);
    // "I noticed that it dumps on Sundays before the open. I want to test ...": the idea only begins behind it.
    const begins =
      this.rest
        .slice(clause.length)
        .search(
          /^ [.;|?!] (?:(?:so|okay|now|and|well) )*(?:i want to|i would like to|id like to|lets|let us|can you|please|what if|test|my idea)\b/,
        ) === 0;
    if (
      /\d/.test(said.replace(/coin_\w+/g, '')) ||
      (OPERATIVE.test(said) && !(begins && !/\b(?:never|not|dont|only|unless|without|except|instead|stop)\b/.test(said)))
    )
      return false;
    for (const [, coin = ''] of clause.matchAll(/coin_(\w+)/g)) this.coins.set(coin, coin);
    this.aside(clause);
    return true;
  }
  private aside(words: string): void {
    this.note(remarkOf(words));
    this.at += words.length + 1;
  }
  /** "Opening range breakout: buy when ...": the name of an idea, which is said behind it. */
  private title(): boolean {
    const [, name = ''] = /^((?:(?:\d+ (?:minute|hour|day) (?:chart )?|[a-z_]+ )){1,10}): /.exec(this.rest) ?? [];
    if (name === '' || OPERATIVE.test(name) || NO_TITLE.test(name)) return false;
    const behind = this.rest.slice(name.length);
    const [side] = SIDES.exec(name) ?? [];
    if (side !== undefined && !new RegExp(`\\b${side}\\b`).test(behind)) return false;
    if (/squeeze/.test(name) && !/width|inside/.test(behind)) return false;
    for (const [, frame] of name.matchAll(/(\d+ (?:minute|hour|day))/g)) this.isInterval(need(frame));
    this.aside(name.trim());
    return true;
  }
  private remark(): boolean {
    const last = this.lastItem;
    const isBecause = this.sees(
      '(?:because|cause|cuz|since|as|in case) (?:its|it|they|that|i|the|this|people|crypto|everyone|he|she|my|there)|so (?:(?:that|i|we|it|you) )+(?:dont|do not|can|cant|wont|never|get|doesnt|am|is)|to (?:avoid|catch|filter|capture|prevent|protect|keep it simple|let it breathe)|for (?:a|the) (?:continuation|bounce|gap fill|reversal|quick)',
    );
    const isStory = this.sees(STORY) || this.sees('(?:is|does|do|would|will|how|what|can|could|which|did|has) [^.|;]*?[?]');
    if (!isBecause && last !== undefined && last.is !== 'mark') return false;
    const [clause = ''] = isBecause
      ? (/^.*?(?= (?:[.,;|?!)]|then|and (?:sell|buy|exit)) )/.exec(this.rest) ?? [])
      : (/^.*?(?= [.,;:|?!] )/.exec(this.rest) ?? [this.rest.trim()]);
    if (clause === '') return false;
    const small = clause.replace(/coin_\w+/g, (name) => {
      this.found = name.slice(5);
      return '';
    });
    if (
      /\d/.test(small) ||
      ((isBecause
        ? /^so (?:that )?i (?:dont|do not|wont|cant) (?:get|lose|end up|blow|miss|panic)\b/.test(clause)
          ? /\b(only|when|unless|buy|sell|stop|enter|trade)\b/
          : /\b(only|not|if|when|unless|buy|sell|stop)\b/
        : SIGNIFICANT
      ).test(small.replace(/\ball day\b/g, '')) &&
        !(isStory && !/\b(?:if|when|whenever|once|unless|stop|only)\b/.test(small)))
    )
      return false;
    if (this.found !== null) this.coins.set(this.found, this.found);
    this.found = null;
    this.note(remarkOf(clause));
    this.at += clause.length + 1;
    return true;
  }
  private found: string | null = null;
}

/** With one of these a sentence can be a rule. */
const OPERATIVE =
  /\b(?:when|whenever|if|once|unless|only|never|not|dont|stop|exit|target|until|while|after|before|above|below|over|under|crosses|cross|without|except|instead|divergence|every|each)\b/;
const SIDES = /\b(?:buy|sell|long|short|bullish|bearish|cover)\b/;
const NO_TITLE =
  /\b(?:entry|enter|entries|filter|risk|size|sizing|side|max|min|maximum|minimum|timeframe|candle|coin\w*|no|cash|account|usd|leverage|then|and|or|profit|loss|hold|session|days?|weekend\w*|weekday\w*|condition\w*|trigger|signal|rule|rules|confirmation)\b/;
const WONDER =
  '(?:(?:so|okay|hey|um|well|honestly|right|,|and|but|like) )*(?:(?:im|i am|i was|been|id like to|i want to|i want|want|can you|could you|can we|could we|lets|let us|help me|trying to|curious to|please|just|always) )*(?:figure out|find out|see|know|check|wonder|wondering|tell me|understand|curious|test) (?:if|whether|how|what|why)';
/** How somebody begins to tell where an idea comes from. The idea itself comes after it. */
const STORY =
  '(?:(?:so|well|okay|honestly|look|,|and|but) )*(?:(?:ive|i have|i) (?:always |often |just |keep |kept )*(?:noticed|hear|heard|read|seen|seeing|hearing|see people|think that|feel like|hate|love|like|got|missed|lost)|my (?:friends?|brother|cousin|dad|uncle|boss|guys?|mate|wife|husband|thinking|theory|coworker|neighbou?r)|(?:some )?people|everyone|everybody|they|i dont|i am|im|looking to|sometimes|theres|there is this|sometimes i|this guy|a friend|someone)';

const signIn = (words: string, sign: string | undefined): boolean | null =>
  sign !== undefined && sign !== ''
    ? null
    : /\b(above|up|higher|over|rises)\b/.test(words)
      ? true
      : /\b(below|down|lower|under|drops|falls)\b/.test(words)
        ? false
        : null;

// ---- from what was said to rules ----

const NOT: Readonly<Record<string, string>> = { '>': '<=', '>=': '<', '<': '>=', '<=': '>' };
function opposite(cond: Cond): Cond | null {
  if (cond.is === 'compared' && cond.c.up !== null) {
    const { left, right, up } = cond.c;
    if ('num' in right.e && right.e.num !== '0') return left.is === 'price' ? { is: 'compared', c: { ...cond.c, up: !up } } : null;
    const turned = right.side === undefined ? right : mirrorOf(right);
    return turned === null ? null : { is: 'compared', c: { ...cond.c, right: turned, up: !up } };
  }
  if (cond.is === 'compared') return cond;
  if (cond.is === 'so' && cond.mirror !== undefined) return { is: 'so', e: cond.mirror, mirror: cond.e };
  if (cond.is === 'move') return { ...cond, up: !cond.up };
  if (cond.is === 'not') {
    const of = opposite(cond.of);
    return of === null ? null : { is: 'not', of };
  }
  if (cond.is === 'all' || cond.is === 'any') {
    const of = cond.of.map(opposite);
    return of.every((c) => c !== null) ? { is: cond.is, of } : null;
  }
  return null;
}
/** What is so as soon as this is not: "above 45" becomes "at or below 45". */
function noLonger(cond: Cond): Cond {
  if (cond.is === 'not') return cond.of;
  if (cond.is === 'all' || cond.is === 'any') return { is: cond.is === 'all' ? 'any' : 'all', of: cond.of.map(noLonger) };
  if (cond.is === 'compared' && cond.c.up !== null && !cond.c.crosses)
    return { is: 'compared', c: { ...cond.c, up: !cond.c.up, orEqual: cond.c.orEqual !== true } };
  if (cond.is === 'compared' && cond.c.crosses)
    throw new Unclear('', 'a crossing is over at once. Say what has to stay so, as "hold it while the RSI is above 45"');
  return { is: 'not', of: cond };
}
/** The low where the high was, and the lower band where the upper one was. */
function mirrorOf(v: Value): Value | null {
  const text = JSON.stringify(v.e);
  const turn: Readonly<Record<string, string>> = {
    '"highest"': '"lowest"',
    '"lowest"': '"highest"',
    '"high"': '"low"',
    '"low"': '"high"',
    '"op":"+"': '"op":"-"',
    '"op":"-"': '"op":"+"',
  };
  const e = valueOf(text.replace(/"highest"|"lowest"|"high"|"low"|"op":"[+-]"/g, (w) => turn[w] ?? w));
  return e === null || v.side === undefined ? null : { e, is: v.is, side: !v.side };
}
const valueOf = (text: string): Expr | null => {
  const read = exprSchema.safeParse(JSON.parse(text));
  return read.success ? read.data : null;
};

export const NO_ENTRY = 'it does not say when to buy or to sell short, as "buy when the 20 EMA crosses above the 50 EMA"';
class Builder {
  readonly rules: { enterLong?: Expr; exitLong?: Expr; enterShort?: Expr; exitShort?: Expr } = {};
  target: string | null;
  stop: string | null;
  readonly notes: string[] = [];
  private readonly entries = new Map<boolean, Cond>();

  /** `beside`: the stop that is set next to the words. What is risked and what is won are measured by it where the words name none. */
  constructor(
    private readonly t: Talk,
    private readonly beside: string | null,
  ) {
    this.target = t.target?.n ?? null;
    this.stop = t.stop?.n ?? null;
  }
  private fail(why: string, words = ''): never {
    throw new Unclear(words, why);
  }
  private note(why: string): void {
    if (!this.notes.includes(why)) this.notes.push(why);
  }

  build(): Said {
    const acts = this.paired();
    const { t } = this;
    const enters = acts.filter((a) => a.enter);
    if (enters.length === 0) return this.fail(NO_ENTRY);
    for (const a of enters) this.enter(a);
    if (this.entries.size === 0) return this.fail(NO_ENTRY);
    if ((t.both || t.mirrored) && this.entries.size === 1) this.mirror();
    if (t.onlyLong && this.entries.has(false)) this.fail('it says to go long only, and also when to go short');
    if (t.onlyShort && this.entries.has(true)) this.fail('it says to go short only, and also when to buy');
    this.outs = acts.filter((x) => !x.enter);
    for (const a of this.outs) this.leave(a);
    if (t.otherwiseOut) for (const long of this.entries.keys()) this.exit(long, this.not(long));
    this.signs();
    this.goals();
    this.lineStop();
    this.trails();
    this.rewards();
    for (const long of this.entries.keys())
      sense(need(long ? this.rules.enterLong : this.rules.enterShort), long ? this.rules.exitLong : this.rules.exitShort);
    return {
      rules: { kind: 'rules', inputs: [], lines: [], ...this.rules },
      settings: this.settings(),
      ...(t.startMoney === null ? {} : { startMoney: t.startMoney }),
      notes: [...t.notes, ...this.notes],
      lacksFurthest: this.lacksFurthest,
    };
  }
  private lacksFurthest = false;
  private outs: readonly Act[] = [];

  /** Which rule belongs to which order. */
  private paired(): Act[] {
    const { items } = this.t;
    const acts: Act[] = [];
    let waiting: Cond | null = null;
    let open: Act | null = null;
    /** A comma or more stood between the last order and now. */
    let apart = false;
    let strong = false;
    let waits = false;
    /** Whether the rule of the open order stood behind it, as in "buy when ...". */
    let behind = false;
    const titles: Cond[] = [];
    let lone: Cond | null = null;
    items.forEach((item, i) => {
      if (item.is === 'mark') {
        apart = true;
        strong ||= item.strong;
        // "Golden cross on BTC. Buy when ...": a title.
        if (item.strong && waiting !== null && !waits && acts.length === 0) {
          titles.push(waiting);
          waiting = null;
        }
        return;
      }
      if (item.is === 'then') {
        apart = true;
        return;
      }
      if (item.is === 'act') {
        const act: Act = { ...item, conds: [] };
        const next = items.slice(i + 1).find((x) => x.is !== 'mark' || x.strong);
        const later = items.slice(i + 1).filter((x) => x.is !== 'mark');
        const hasOwn =
          next?.is === 'cond' &&
          (next.when || items[i + 1] === next) &&
          !this.belongsToNext(items, i) &&
          !(!next.when && later[1]?.is === 'act');
        if (waiting !== null) {
          if (hasOwn && act.enter && acts.length === 0 && open === null) {
            // "Golden cross: buy when ...": a title, if the rule says the same.
            if (!apart) this.fail('it is not clear which rule belongs to which order');
            titles.push(waiting);
          } else if (!act.enter && (hasOwn || this.t.said.has(act.at ?? -1)) && !acts.some((a) => a.enter)) {
            // "RSI below 5, exit on a close over the average": the first is the way in, and nobody said which way.
            lone = joinedTo(lone, waiting);
          } else act.conds.push(waiting);
          waiting = null;
        }
        behind = false;
        acts.push(act);
        open = act;
        apart = false;
        strong = false;
        return;
      }
      if (item.is !== 'cond') return;
      const target: Act | null = open;
      // "Wait for A, buy the first green candle, sell at B": what comes first, and how long before, is not said.
      if (target !== null && target.enter && target.conds.length > 0 && !behind && !apart && !item.when && items[i + 1]?.is === 'mark')
        this.fail('it is not clear which rule belongs to which order');
      const later = items.slice(i + 1).find((x) => x.is === 'act' || (x.is === 'mark' && x.strong) || x.is === 'cond');
      const followed = later?.is === 'act';
      if (target !== null && target.conds.length === 0 && !(apart && followed && (strong || !item.when) && !item.only)) {
        target.conds.push(item.cond);
        behind = true;
      } else if (target !== null && behind && followed && !item.when && !item.only) {
        // "Buy at a 3 day low (above the 200 day average), sell when ...": it still belongs to what stands before it.
        if (strong || !target.enter) this.fail('it is not clear which order this rule belongs to');
        target.conds.push(joined(need(target.conds.pop()), item.cond));
      } else if (target !== null && target.conds.some((c) => JSON.stringify(c) === JSON.stringify(item.cond))) {
        // The same once more, in other words.
      } else if (followed && !(item.only && target !== null)) {
        waits = item.when;
        if (waiting !== null) waiting = joined(waiting, item.cond);
        else waiting = item.cond;
      } else if (target !== null && item.only && strong && target.conds.length > 0 && acts.some((a) => a.enter && a.conds.length > 0)) {
        // "Long when A. Short when B. Only when C": a sentence of its own is about every way in.
        for (const a of acts) if (a.enter && a.conds.length > 0) a.conds.push(joined(need(a.conds.pop()), item.cond));
      } else if (target !== null && item.only && target.conds.length > 0 && !target.enter) {
        target.conds.push(joined(need(target.conds.pop()), item.cond));
      } else if (target !== null && target.conds.length > 0) {
        if (!target.enter && !apart && !item.when && [item.cond, target.conds.at(-1)].every((c) => c?.is === 'compared' || c?.is === 'so'))
          this.fail('it is not clear whether one of these is enough to get out, or both have to be so. Say "and" or "or"');
        const had = need(target.conds.pop());
        // "Sell at the band. If it is up 5%" are two ways out, and "Buy when A. Only if B" is one way in.
        target.conds.push(target.enter ? joined(had, item.cond) : either(had, item.cond));
        if (target.enter && !item.only && strong)
          this.fail('it is not clear whether this is one more condition or another way in. Say "and" or "or"');
      } else if (target !== null) target.conds.push(item.cond);
      else {
        waits = item.when;
        waiting = waiting === null ? item.cond : joined(waiting, item.cond);
      }
      apart = false;
      strong = false;
    });
    // "Long on A, exit on B, short on C, exit on D": each way out belongs to the way in before it.
    const [firstIn, lastIn] = [acts.find((a) => a.enter), acts.findLast((a) => a.enter)];
    if (firstIn !== undefined && lastIn !== undefined && firstIn.long !== lastIn.long) {
      const between = acts.slice(acts.indexOf(firstIn), acts.indexOf(lastIn));
      if (between.some((a) => !a.enter))
        for (const [i, a] of acts.entries())
          if (!a.enter && a.long === null) {
            const own = acts.slice(0, i).findLast((x) => x.enter)?.long;
            if (own !== undefined) acts[i] = { ...a, long: own, sells: false };
          }
    }
    // "Fade three green candles. Short on the close": the second order only names the side.
    const fade = acts.findIndex((a) => a.fades === true && a.conds.length > 0);
    const side = acts.findIndex((a, i) => i > fade && a.enter && a.fades !== true && a.conds.length === 0 && a.long !== null);
    if (fade >= 0 && side > 0 && acts.filter((a) => a.enter).length === 2) {
      const [had, named] = [need(acts[fade]), need(acts[side])];
      const { fades: _, ...order } = had;
      acts[fade] = { ...order, long: named.long };
      acts.splice(side, 1);
    }
    const alone = lone ?? waiting ?? titles[0] ?? null;
    if (lone !== null && waiting !== null) this.fail('it is not clear which rule belongs to which order');
    if (alone !== null && !acts.some((a) => a.enter)) {
      // "20/50 EMA cross, long only": who goes in is said by the side.
      const { onlyLong, onlyShort, both, s } = this.t;
      const speaks = acts.length > 0 || this.stop !== null || this.target !== null || this.t.trail !== null || this.t.stopAt !== null;
      if (
        !onlyLong &&
        !onlyShort &&
        !both &&
        speaks &&
        acts.every((a) => a.long !== false) &&
        !/\bshort/.test(s) &&
        !/\bsell\b/.test(s) &&
        (this.points(alone) !== false || this.risesTo(alone, acts))
      ) {
        this.note('You did not say which way, so it buys.');
        acts.unshift({ is: 'act', enter: true, long: true, conds: [alone], holds: false });
        return acts;
      }
      if (!onlyLong && !onlyShort && !both) return this.fail('it does not say what to do then, as "buy" or "sell"');
      acts.unshift({ is: 'act', enter: true, long: !onlyShort, conds: [alone], holds: false });
      return acts;
    }
    if (waiting !== null) this.fail('it does not say what to do then, as "buy" or "sell"');
    for (const title of titles) {
      const said = JSON.stringify(acts.map((a) => a.conds));
      if (!said.includes(JSON.stringify(title))) this.fail('it names a rule first and then says another one. Say the one you mean');
    }
    return acts;
  }
  /** "Below 500. Out at 550": sold higher than it was bought. */
  private risesTo(c: Cond, acts: readonly Act[]): boolean {
    const [out] = acts.length === 1 ? need(acts[0]).conds : [];
    if (out?.is !== 'at' || c.is !== 'compared' || c.c.left.is !== 'price' || !('num' in c.c.right.e)) return false;
    return Number(out.level) > Number(c.c.right.e.num);
  }
  /** Whether a rule by itself speaks for a rise: a fall below a line does not, and "oversold" says nothing. */
  private points(c: Cond): boolean | null {
    if (c.is === 'compared') return c.c.left.is === 'percent' && 'num' in c.c.right.e ? null : c.c.up;
    if (c.is === 'all' || c.is === 'any') return c.of.some((x) => this.points(x) === false) ? false : null;
    return null;
  }
  /** "RSI below 30 buy, RSI above 70 sell": the rule after "buy" is that of "sell". */
  private belongsToNext(items: readonly Item[], i: number): boolean {
    const at = items.findIndex((x, j) => j > i && x.is === 'cond');
    const between = items.slice(i + 1, at);
    const after = items.slice(at + 1).find((x) => x.is !== 'mark' || x.strong);
    if (between.some((x) => x.is === 'mark' || x.is === 'then') && after?.is === 'act') return true;
    // "If A I buy and after 2 days I sell", "when A buy and when B sell": nothing comes behind the second order.
    const [rule, order, next] = [items[at], items[at + 1], items[at + 2]];
    return rule?.is === 'cond' && rule.when && items[i - 1]?.is === 'cond' && order?.is === 'act' && !order.enter && next?.is !== 'cond';
  }

  private enter(a: Act): void {
    const [given] = a.conds;
    if (given === undefined) {
      const named = this.t.items.flatMap((i) => (i.is === 'act' && i.enter ? [i] : []));
      // "Fade big moves: short when ..." names the idea first; behind a rule it is a word nobody understood.
      const isTitle = a.fades === true && named.length > 1 && named[0]?.at === a.at;
      const otherWay = named.every((i) => i.at === a.at || (i.long !== null && i.long === !a.long));
      if (!isTitle && (a.fades === true || (a.long !== null && otherWay))) return this.fail(NO_ENTRY);
      if (named.length > 1) return;
      return this.fail(NO_ENTRY);
    }
    const long = a.long ?? (a.fades ? this.against(given) : null);
    if (long === null) return this.fail('say whether to buy or to sell short');
    const had = this.entries.get(long);
    if (had !== undefined && JSON.stringify(had) !== JSON.stringify(given))
      this.fail('it says twice when to go in, and not whether one or both have to be so');
    const cond = this.t.never.reduce((c: Cond, no): Cond => joined(c, { is: 'not', of: no }), this.inOrder(given));
    this.entries.set(long, cond);
    this.set(long, cond);
    if (a.holds && !this.t.items.some((i) => i.is === 'act' && !i.enter)) this.exit(long, this.not(long));
  }
  /** "The RSI falls below 45, then crosses back above 50": both at one close cannot be. */
  private inOrder(c: Cond): Cond {
    if (c.is !== 'all') return c;
    const of = c.of.map((x, i) => c.of.slice(i + 1).reduce((first: Cond, next) => this.t.stays(first, next), x));
    for (let i = 0; i + 1 < of.length; i += 1)
      for (let j = i + 1; j < of.length; j += 1) {
        const [a, b] = [need(of[i]), need(of[j])];
        if (
          a.is !== 'compared' ||
          b.is !== 'compared' ||
          !a.c.crosses ||
          !b.c.crosses ||
          a.c.up === null ||
          b.c.up === null ||
          a.c.up === b.c.up
        )
          continue;
        if (JSON.stringify(a.c.left.e) !== JSON.stringify(b.c.left.e)) continue;
        const turned = this.t.turnedBack(a, b);
        if (turned === null) return this.fail('two things cannot happen at the same close. Say which comes first, and how long before');
        of.splice(j, 1);
        of.splice(i, 1, turned);
        return { is: 'all', of };
      }
    return { is: 'all', of };
  }
  private set(long: boolean, cond: Cond): void {
    const e = this.t.always.reduce(line.and, this.expr(cond, { enter: true, long }));
    if (long) this.rules.enterLong = e;
    else this.rules.enterShort = e;
  }
  private against(c: Cond): boolean | null {
    if (c.is === 'move') return !c.up;
    if (c.is === 'compared') return c.c.up === null ? null : !c.c.up;
    if (c.is === 'touch') return c.at.side === undefined ? null : !c.at.side;
    if (c.is === 'all') return this.against(need(c.of[0]));
    return null;
  }
  private mirror(): void {
    const [[long, cond] = []] = this.entries;
    if (long === undefined || cond === undefined) return;
    const other = opposite(cond);
    if (other === null)
      return this.fail(`say also when to ${long ? 'go short' : 'go long'}: the lab cannot turn this rule around by itself`);
    this.entries.set(!long, other);
    this.set(!long, other);
    this.note(`For the ${long ? 'short' : 'long'} side the rule is turned around.`);
  }
  /** No longer so: for "hold it only while ...". */
  private not(long: boolean): Expr {
    const e = need(long ? this.rules.enterLong : this.rules.enterShort);
    if ('op' in e && NOT[e.op] !== undefined) {
      const op = NOT[e.op];
      if (op === '<=' || op === '<' || op === '>=' || op === '>') return { op, a: e.a, b: e.b };
    }
    if ('fn' in e && (e.fn === 'crossover' || e.fn === 'crossunder'))
      return { fn: e.fn === 'crossover' ? 'crossunder' : 'crossover', args: e.args };
    return { not: e };
  }
  private exit(long: boolean, e: Expr): void {
    const had = long ? this.rules.exitLong : this.rules.exitShort;
    if (JSON.stringify(had) === JSON.stringify(e)) return;
    const all = had === undefined ? e : line.or(had, e);
    if (long) this.rules.exitLong = all;
    else this.rules.exitShort = all;
  }
  private leave(a: Act): void {
    const sides = a.long === null ? [...this.entries.keys()] : [a.long];
    if (a.sells && sides.length > 1)
      this.fail('it goes long and short, so say which one this ends, as "close the long when ...", or "exit both when ..."');
    if (a.long !== null && !this.entries.has(a.long))
      this.fail(`it says when to leave a ${a.long ? 'long' : 'short'} position, but never opens one`);
    const [said] = a.conds;
    const cond =
      said === undefined && a.next === true
        ? ({ is: 'held', candles: 1 } as const)
        : said !== undefined && a.whilst === true
          ? noLonger(said)
          : said;
    if (cond === undefined) {
      if (
        this.entries.size < 2 &&
        !this.t.said.has(a.at ?? -1) &&
        !this.outs.some((x) => x !== a && (x.conds.length > 0 || this.t.said.has(x.at ?? -1)))
      )
        this.fail('it says to get out, and not when. Say it, as "sell when it is up 5%" or "sell after 3 days"');
      return;
    }
    const ways = cond.is === 'any' ? cond.of : [cond];
    for (const way of ways) for (const long of sides) this.wayOut(way, long);
  }
  private wayOut(c: Cond, long: boolean): void {
    if (c.is === 'all' && c.of.some((x) => x.is === 'move' || x.is === 'held' || x.is === 'gain' || x.is === 'fromTop')) {
      // "Sell when it is up 5% and stop at 3%" says two things, and "up 5% and RSI above 70" is one.
      this.fail('a target or a time together with another condition is not known to the lab. Say them one by one');
    }
    if (c.is === 'move') {
      if (this.entries.size > 1) this.fail('say the target and the stop by name, as "target 4%, stop 2%"');
      if (c.up === long) this.target = this.only(this.target, c.n, 'targets');
      else this.stop = this.only(this.stop, c.n, 'stops');
      return;
    }
    if (c.is === 'gain') {
      if (c.wins) this.target = this.only(this.target, c.n, 'targets');
      else this.stop = this.only(this.stop, c.n, 'stops');
      return;
    }
    if (c.is === 'fromTop') {
      if (c.up === long) this.fail('say from where: the highest price after the entry, or before it');
      this.t.trail = this.only(this.t.trail, c.n, 'trailing stops');
      return;
    }
    this.exit(long, this.expr(c, { enter: false, long }));
  }
  private only(had: string | null, now: string, what: string): string {
    if (had !== null && Number(had) !== Number(now)) this.fail(`you named two ${what}, ${had}% and ${now}%. Say the one you mean`);
    return now;
  }

  // ---- expressions ----

  private expr(c: Cond, as: Asking): Expr {
    switch (c.is) {
      case 'all':
      case 'any':
        return (c.is === 'all' ? sinceCrossing(c.of) : c.of).map((x) => this.expr(x, as)).reduce(c.is === 'all' ? line.and : line.or);
      case 'so':
        return c.e;
      case 'not':
        return { not: this.expr(c.of, as) };
      case 'gain':
        return this.fail('nothing is won or lost before a position is open. Say from where the price moves');
      case 'compared':
        return this.compared(c.c, as);
      case 'move': {
        this.note(`You did not say in what time it ${c.up ? 'rises' : 'falls'} by ${c.n}%, so the lab looks at 24 hours.`);
        const day = this.t.movedOver({ up: c.up, n: c.n, crosses: true }, Number(this.t.candles('24', 'hour')));
        return this.expr(day, as);
      }
      case 'fromTop': {
        const { interval } = this.t;
        const n = String(interval === '1d' ? 30 : Math.min(500, Number(this.t.candles('20', 'day'))));
        this.note(
          `You did not say from which ${c.up ? 'low' : 'high'}, so it is the ${c.up ? 'lowest low' : 'highest high'} of the last ${interval === '1d' ? 30 : 20} days.`,
        );
        const level = line.ago(line.over(c.up ? 'lowest' : 'highest', line.price(c.up ? 'low' : 'high'), n), 1);
        const at = line.times(level, share(c.n, c.up));
        return { fn: c.up ? 'crossover' : 'crossunder', args: [line.CLOSE, at] };
      }
      case 'touch':
        return this.touch(c, as);
      case 'inTurn': {
        // "2 green candles after 3 red ones": the red ones ended before the first green one, and not one candle ago.
        const second = this.expr(c.second, as);
        return line.and(line.ago(this.expr(c.first, as), inARow(second)), second);
      }
      case 'at': {
        if (as.enter && c.up === null && !c.soft)
          return this.fail(`say from which side it comes, as "when it rises above ${c.level}" or "when it falls below ${c.level}"`);
        // Whoever buys at a price waits for it to come down there, and whoever sells there for a rise.
        const entry = as.enter ? undefined : this.entries.get(as.long);
        const from = entry === undefined ? undefined : this.levelIn(entry, line.CLOSE);
        const up = c.up ?? (from === undefined || from === Number(c.level) ? as.enter !== as.long : Number(c.level) > from);
        const level = line.num(c.level);
        if (as.enter && c.up === null)
          this.note(
            `You did not say from which side, so it ${as.long ? 'buys at that price or lower' : 'sells short at that price or higher'}.`,
          );
        if (!as.enter) return { op: up ? '>=' : '<=', a: line.CLOSE, b: level };
        return { op: up ? '>=' : '<=', a: line.CLOSE, b: level };
      }
      case 'back': {
        // "Long when it crosses above its 50 day, short when it crosses below": the other way of the same.
        const entry = this.entries.get(as.enter ? !as.long : as.long);
        const cross = entry === undefined ? undefined : this.crossIn(entry);
        if (cross === undefined || (as.enter && (c.up === null || c.up === cross.up)))
          return this.fail('it is not clear what crosses back. Say it in full, as "when the 9 EMA crosses below the 21 EMA"');
        const up = c.up ?? !(cross.up ?? as.long);
        return this.compared({ ...cross, up, crosses: true }, as);
      }
      case 'held': {
        const side = as.long ? 'long' : 'short';
        return {
          op: '>=',
          a: { fn: 'lowest', args: [line.pick({ position: side }, line.num(1), line.num(0)), line.num(c.candles)] },
          b: line.num(1),
        };
      }
    }
  }
  private crossIn(c: Cond): Extract<Cond, { is: 'compared' }>['c'] | undefined {
    if (c.is === 'compared') return 'num' in c.c.right.e && c.c.left.is === 'percent' ? undefined : c.c;
    if (c.is === 'all') {
      const found = c.of.flatMap((x) => this.crossIn(x) ?? []);
      const crosses = found.filter((x) => x.crosses);
      return crosses.length === 1 ? crosses[0] : found.length === 1 ? found[0] : undefined;
    }
    return undefined;
  }
  /** The number this line was held against when the position was opened. */
  private levelIn(c: Cond, line: Expr): number | undefined {
    if (c.is === 'all') return c.of.map((x) => this.levelIn(x, line)).find((x) => x !== undefined);
    if (c.is === 'at' && JSON.stringify(line) === '{"price":"close"}') return Number(c.level);
    return c.is === 'compared' && JSON.stringify(c.c.left.e) === JSON.stringify(line) && 'num' in c.c.right.e
      ? Number(c.c.right.e.num)
      : undefined;
  }
  private compared(c: Extract<Cond, { is: 'compared' }>['c'], as: Asking): Expr {
    const isOsc = c.left.is === 'percent' && 'num' in c.right.e;
    // "RSI hits 30" to buy is from above, and "RSI hits 70" to sell from below.
    const level = Number('num' in c.right.e ? c.right.e.num : '50');
    let usual = isOsc ? (as.enter ? level >= 50 : as.long) : (c.right.side ?? as.enter === as.long);
    if (isOsc && !as.enter && c.up === null) {
      // "Short above 75, close at 50": from where it was at the entry to there.
      const entry = this.entries.get(as.long);
      const from = entry === undefined ? undefined : this.levelIn(entry, c.left.e);
      if (from !== undefined && from !== level) usual = level > from;
      else if (as.long ? level < 50 : level > 50) this.fail(`say from which side it comes, as "when it falls to ${level}"`);
    }
    // "Buy at RSI 70": on its way up, or down from there?
    if (isOsc && as.enter && c.up === null && !c.crosses && (as.long ? level >= 50 : level <= 50))
      this.fail(`say from which side it comes, as "when it rises above ${level}" or "when it falls below ${level}"`);
    const up = c.up ?? usual;
    const [a, b] = [c.left.e, c.right.e];
    // "Falls back below" a high it broke: that high as it was then. The one of today has the breakout itself in it.
    if (c.again === true && !as.enter && c.right.side !== undefined && up !== c.right.side && isRolling(b))
      return { op: up ? '>' : '<', a, b: { atEntry: b } };
    if (c.crosses) return { fn: up ? 'crossover' : 'crossunder', args: [a, b] };
    return { op: up ? (c.orEqual ? '>=' : '>') : c.orEqual ? '<=' : '<', a, b };
  }
  private follows(c: Cond, long: boolean): boolean {
    if (c.is === 'all') return c.of.some((x) => this.follows(x, long));
    return c.is === 'compared' && c.c.left.is === 'price' && c.c.up === long && !('num' in c.c.right.e);
  }
  /** "Buy above the upper band, sell at the middle line": the price has left the line behind, and falls back to it. */
  private beyond(c: Cond, at: Expr, long: boolean): boolean {
    if (c.is === 'all') return c.of.some((x) => this.beyond(x, at, long));
    if (c.is !== 'compared' || c.c.left.is !== 'price' || c.c.up !== long || c.c.right.side !== long) return false;
    const longest = (e: Expr): number => Math.max(0, ...[...JSON.stringify(e).matchAll(/"num":"(\d+)"/g)].map((m) => Number(m[1])));
    return longest(at) <= longest(c.c.right.e);
  }
  /** At a line: the low reaches it from above, or the high from below. */
  private touch(c: Extract<Cond, { is: 'touch' }>, as: Asking): Expr {
    // Whoever buys at a line waits for a fall to it, and whoever sells there for a rise.
    const entry = this.entries.get(as.long);
    // Bought above one average, sold at the touch of another: does the price come down to it, or up?
    const isBeyond = !as.enter && c.at.side === undefined && entry !== undefined && this.beyond(entry, c.at.e, as.long);
    if (!as.enter && c.at.side === undefined && entry !== undefined && !isBeyond && this.follows(entry, as.long))
      this.fail('say from which side it touches the line, as "when it falls below the 20 SMA"');
    const fromAbove = isBeyond ? as.long : c.at.side === undefined ? as.long === as.enter : !c.at.side;
    const reached: Expr = fromAbove ? { op: '<=', a: line.price('low'), b: c.at.e } : { op: '>=', a: line.price('high'), b: c.at.e };
    const came: Expr = fromAbove
      ? line.above(line.ago(line.CLOSE, 1), line.ago(c.at.e, 1))
      : line.below(line.ago(line.CLOSE, 1), line.ago(c.at.e, 1));
    const all = as.enter && (c.at.side === undefined || c.sided === true) ? line.and(came, reached) : reached;
    if (!c.bounces) return all;
    return line.and(all, fromAbove ? line.above(line.CLOSE, c.at.e) : line.below(line.CLOSE, c.at.e));
  }

  // ---- stop, target and size ----

  private signs(): void {
    const { t } = this;
    if (t.noStop && t.stop !== null) this.fail('it says to have no stop, and also names one. Say the one you mean');
    if (this.entries.size > 1) return;
    const [long = true] = this.entries.keys();
    if (t.stop !== null && t.stop.sign !== null && t.stop.sign === long)
      this.fail(`a stop ${t.stop.n}% ${long ? 'above' : 'below'} the entry would be a gain`);
    if (t.target !== null && t.target.sign !== null && t.target.sign !== long)
      this.fail(`a target ${t.target.n}% ${long ? 'below' : 'above'} the entry would be a loss`);
  }
  private goals(): void {
    const { goal, goalAtrs } = this.t;
    if (goalAtrs !== null)
      for (const long of this.entries.keys()) {
        const range: Expr = { atEntry: { fn: 'atr', args: [line.num(goalAtrs.n)] } };
        const away = Number(goalAtrs.atrs) === 1 ? range : line.times(range, goalAtrs.atrs);
        const entry: Expr = { held: 'entry' };
        this.exit(
          long,
          long ? { op: '>=', a: line.CLOSE, b: line.plus(entry, away) } : { op: '<=', a: line.CLOSE, b: line.minus(entry, away) },
        );
      }
    if (goal === null) return;
    for (const long of this.entries.keys()) {
      if ('num' in goal.e) this.exit(long, { op: long ? '>=' : '<=', a: line.CLOSE, b: goal.e });
      else this.exit(long, long ? { op: '>=', a: line.price('high'), b: goal.e } : { op: '<=', a: line.price('low'), b: goal.e });
    }
  }
  private lineStop(): void {
    const { t } = this;
    if (t.stopAt === null) return;
    for (const isAbove of t.stopSides)
      if (this.entries.size === 1 && this.entries.has(isAbove))
        this.fail(`a stop ${isAbove ? 'above' : 'below'} a line does not fit a ${isAbove ? 'long' : 'short'} position`);
    for (const long of this.entries.keys()) {
      this.exit(long, long ? line.below(line.CLOSE, this.stopLevel(long)) : line.above(line.CLOSE, this.stopLevel(long)));
    }
    if (this.stop === null) {
      if (t.furthest !== null) this.stop = t.furthest;
      else this.lacksFurthest = true;
    }
    this.note('Your stop is looked at each time a candle closes. The stop in percent is always there.');
  }
  private stopLevel(long: boolean): Expr {
    const at = need(this.t.stopAt);
    if ('atrs' in at) {
      const range: Expr = { atEntry: { fn: 'atr', args: [line.num(at.n)] } };
      const away = Number(at.atrs) === 1 ? range : line.times(range, at.atrs);
      return long ? line.minus({ held: 'entry' }, away) : line.plus({ held: 'entry' }, away);
    }
    const { level } = at;
    if (level.side !== undefined && level.side === long)
      return this.fail(`a stop at a ${long ? 'high' : 'low'} does not fit a ${long ? 'long' : 'short'} position`);
    return 'num' in level.e ? level.e : { atEntry: level.e };
  }
  private trails(): void {
    const { trail, trailFrom, trailAtrs, trailLine, evenAtR } = this.t;
    if (evenAtR !== null && (this.stop === null || this.t.stopAt !== null))
      this.fail('say it in percent, as "move the stop to the entry once it is up 2%"');
    const breakEven =
      evenAtR === null || this.stop === null ? this.t.breakEven : formatAmount(mul(parseAmount(this.stop), parseAmount(evenAtR)));
    for (const long of this.entries.keys()) {
      const best: Expr = { held: long ? 'highest' : 'lowest' };
      if (trailLine !== null) this.exit(long, long ? line.below(line.CLOSE, trailLine.e) : line.above(line.CLOSE, trailLine.e));
      if (trailAtrs !== null) {
        const range: Expr = { fn: 'atr', args: [line.num(trailAtrs.n)] };
        const away = Number(trailAtrs.atrs) === 1 ? range : line.times(range, trailAtrs.atrs);
        this.exit(long, long ? line.below(line.CLOSE, line.minus(best, away)) : line.above(line.CLOSE, line.plus(best, away)));
      }
      if (trail !== null) {
        const fell = long
          ? line.below(line.CLOSE, line.times(best, share(trail, false)))
          : line.above(line.CLOSE, line.times(best, share(trail, true)));
        const was: Expr = { op: long ? '>=' : '<=', a: best, b: line.times({ held: 'entry' }, share(trailFrom ?? '0', long)) };
        this.exit(long, trailFrom === null ? fell : line.and(was, fell));
      }
      if (breakEven !== null) {
        const entry: Expr = { held: 'entry' };
        const was: Expr = { op: long ? '>=' : '<=', a: best, b: line.times(entry, share(breakEven, long)) };
        this.exit(long, line.and(was, long ? line.below(line.CLOSE, entry) : line.above(line.CLOSE, entry)));
      }
    }
    if ((trailAtrs !== null || (trailLine !== null && !this.t.isExitLine)) && this.stop === null) {
      this.stop = this.t.furthest;
      this.lacksFurthest = this.stop === null;
    }
    if (trail === null) return;
    if (trailFrom === null) this.stop ??= trail;
    this.note('The trailing stop follows the best price since the entry and is looked at each time a candle closes.');
  }
  private rewards(): void {
    const { reward } = this.t;
    if (reward === null) return;
    const stop = this.stop ?? this.beside;
    if (this.t.stopAt !== null) {
      for (const long of this.entries.keys()) {
        const entry: Expr = { held: 'entry' };
        const atLine = this.stopLevel(long);
        // Whichever of the two stops is closer at the entry is what the trade risks.
        const level: Expr = stop === null ? atLine : { fn: long ? 'max' : 'min', args: [atLine, line.times(entry, share(stop, !long))] };
        const goal = long
          ? line.plus(entry, line.times(line.minus(entry, level), reward))
          : line.minus(entry, line.times(line.minus(level, entry), reward));
        this.exit(long, { op: long ? '>=' : '<=', a: line.CLOSE, b: goal });
      }
      if (stop !== null)
        this.note(
          `The target is ${reward} times what is risked: the way from the entry to your stop line, or ${stop}% where the line is further away than that.`,
        );
      return;
    }
    // Without any stop nothing is tested, and that is what is asked for first.
    if (stop === null) return;
    const n = formatAmount(mul(parseAmount(stop), parseAmount(reward)));
    this.target = this.only(this.target, n, 'targets');
    this.note(`${reward} times what is risked, with a stop of ${stop}%, is a target of ${n}%.`);
  }

  private settings(): Settings {
    const { t } = this;
    const coins = [...t.coins.keys()];
    if (coins.length > 1) this.fail(`the lab looks at one market in a test, and you named ${coins.join(' and ')}`);
    const [coin] = coins;
    return {
      ...(coin === undefined ? {} : { coin }),
      ...(t.named.size === 0 ? {} : { interval: t.interval }),
      ...this.sized(),
      ...(this.stop === null ? {} : { stopPercent: this.stop }),
      ...(this.target === null ? {} : { takeProfitPercent: this.target }),
    };
  }
  /** What is lost at the stop is what was meant to be risked. */
  private sized(): Pick<Settings, 'size'> {
    const { risk, size } = this.t;
    if (risk === null) return size === null ? {} : { size };
    if (size !== null) return this.fail('say either the size of a trade or what is risked in it');
    const farthest = this.stop ?? this.beside;
    if (farthest === null) {
      this.note(
        `How big a trade is follows from the ${'usd' in risk ? `$${risk.usd}` : `${risk.percent}%`} you risk, once the stop is known.`,
      );
      return {};
    }
    if (this.t.stopAt !== null)
      this.note(
        `Your stop is a line, so how far away it is differs each time. The size is worked out from the furthest it can be, ${farthest}%: a trade never loses more than you said, and often less.`,
      );
    const stop = parseAmount(farthest);
    if ('usd' in risk) {
      const usd = floorTo(div(mul(parseAmount(risk.usd), 100n * SCALE), stop, 'floor'));
      this.note(`To lose $${risk.usd} at a stop of ${farthest}%, a trade is $${usd}. The costs come on top.`);
      return { size: { usd } };
    }
    const part = div(mul(parseAmount(risk.percent), 100n * SCALE), stop, 'floor');
    if (part > 100n * SCALE)
      return this.fail(
        `to risk ${risk.percent}% with a stop at ${farthest}% a trade would need ${floorTo(part)}% of your money, and the lab does not borrow`,
      );
    const percentOfMoney = floorTo(part);
    this.note(
      `To lose ${risk.percent}% of the money at a stop of ${farthest}%, a trade uses ${percentOfMoney}% of it. The costs come on top.`,
    );
    return { size: { percentOfMoney } };
  }
}
/** What cannot be, and what would end a trade the moment it begins, was meant some other way. */
function sense(enter: Expr, exit: Expr | undefined): void {
  if (crossesItself(enter) || (exit !== undefined && crossesItself(exit)))
    throw new Unclear('', 'it cannot be on one side and cross to the other at the same close. Say only the crossing');
  const levels = [enter, exit].flatMap((e) => priceLevels(e)).filter((n) => n > 0);
  const [least, most] = [Math.min(...levels), Math.max(...levels)];
  if (levels.length > 1 && most > 10 * least)
    throw new Doubt(String(least), `${least} and ${most} are too far apart to be two prices of one coin. Say each price in full`);
  if (isFixed(enter) || (exit !== undefined && isFixed(exit)))
    throw new Doubt('', 'this is always so, or never, because both are prices of the same candle. Say which candle or which days you mean');
  const holds = parts(enter, 'and').flatMap(bound);
  for (const [i, a] of holds.entries())
    for (const b of holds.slice(i + 1)) {
      const [low, high] = a.up ? [a, b] : [b, a];
      if (
        a.of === b.of &&
        a.up !== b.up &&
        low.n !== null &&
        high.n !== null &&
        (low.n > high.n || (low.n === high.n && !(low.orAt && high.orAt)))
      )
        throw new Doubt('', 'two of these can never be so at the same time');
    }
  if (exit === undefined) return;
  for (const out of parts(exit, 'or').flatMap((e) => ('fn' in e ? [] : bound(e))))
    for (const had of holds) {
      if (had.of !== out.of || had.up !== out.up) continue;
      const isInside = had.n !== null && out.n !== null ? (out.up ? out.n <= had.n : out.n >= had.n) : had.to === out.to;
      if (isInside)
        throw new Doubt(
          '',
          'the trade would end at the same moment it begins, because the rule to get out is already so then. Say it another way',
        );
    }
}
function parts(e: Expr, op: 'and' | 'or'): readonly Expr[] {
  return 'op' in e && e.op === op ? [...parts(e.a, op), ...parts(e.b, op)] : [e];
}
/** "The RSI is above 30", as a line and the side of it. */
function bound(
  e: Expr,
): readonly { readonly of: string; readonly up: boolean; readonly to: string; readonly n: number | null; readonly orAt: boolean }[] {
  const at = (a: Expr, b: Expr, how: { readonly up: boolean; readonly orAt: boolean }) => [
    { of: JSON.stringify(a), to: JSON.stringify(b), n: 'num' in b ? Number(b.num) : null, ...how },
  ];
  if ('fn' in e && (e.fn === 'crossover' || e.fn === 'crossunder')) {
    const [a, b] = e.args;
    return a === undefined || b === undefined ? [] : at(a, b, { up: e.fn === 'crossover', orAt: false });
  }
  if ('op' in e && (e.op === '>' || e.op === '>=' || e.op === '<' || e.op === '<='))
    return at(e.a, e.b, { up: e.op.startsWith('>'), orAt: e.op.endsWith('=') });
  return [];
}
/** "The MACD is below its signal line and crosses above it": at one close both cannot be. */
function crossesItself(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  if ('op' in e && e.op === 'and' && 'a' in e && 'b' in e) {
    const all = [...parted(e)];
    const sides = all.map((x) =>
      'op' in x && 'a' in x && 'b' in x && /^[<>]$/.test(String(x.op)) ? JSON.stringify([x.op, x.a, x.b]) : '',
    );
    for (const x of all)
      if ('fn' in x && 'args' in x && Array.isArray(x.args) && String(x.fn).startsWith('cross')) {
        const [a, b]: readonly unknown[] = x.args;
        if (sides.includes(JSON.stringify([x.fn === 'crossover' ? '<' : '>', a, b]))) return true;
      }
  }
  return Object.values(e).some(crossesItself);
}
/** Everything that has to be so at once. */
function* parted(e: object): Generator<object> {
  if ('op' in e && e.op === 'and' && 'a' in e && 'b' in e) {
    for (const one of [e.a, e.b]) if (typeof one === 'object' && one !== null) yield* parted(one);
  } else yield e;
}
/** Every number a price is held against. */
function priceLevels(e: unknown): number[] {
  if (typeof e !== 'object' || e === null) return [];
  if ('op' in e && 'a' in e && 'b' in e && typeof e.op === 'string' && /^[<>]/.test(e.op) && ownPrice(e.a) !== null && isNumber(e.b))
    return typeof e.b === 'object' && e.b !== null && 'num' in e.b ? [Number(e.b.num)] : [];
  if ('fn' in e && 'args' in e && Array.isArray(e.args) && String(e.fn).startsWith('cross')) {
    const [a, b]: readonly unknown[] = e.args;
    return ownPrice(a) !== null && typeof b === 'object' && b !== null && 'num' in b ? [Number(b.num)] : [];
  }
  return Object.values(e).flatMap(priceLevels);
}
/** "At the high": the high of a candle is always at its own high, and never above it. */
function isFixed(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  if ('op' in e && 'a' in e && 'b' in e && typeof e.op === 'string' && /^[<>]/.test(e.op)) {
    if (JSON.stringify(e.a) === JSON.stringify(e.b)) return true;
    const [a, b] = [ownPrice(e.a), ownPrice(e.b)];
    if (a !== null && b !== null) {
      const isAbove = a === 'high' || b === 'low';
      const isBelow = a === 'low' || b === 'high';
      if (isAbove && (e.op === '>=' || e.op === '<')) return true;
      if (isBelow && (e.op === '<=' || e.op === '>')) return true;
    }
  }
  return Object.values(e).some(isFixed);
}
const ownPrice = (e: unknown): string | null =>
  typeof e === 'object' && e !== null && 'price' in e && typeof e.price === 'string' && e.price !== 'volume' ? e.price : null;
const floorTo = (amount: bigint): string => formatAmount((amount / 10n ** 16n) * 10n ** 16n);
const joined = (a: Cond, b: Cond): Cond => ({ is: 'all', of: [...(a.is === 'all' ? a.of : [a]), ...(b.is === 'all' ? b.of : [b])] });
/** "Falls below the line and stays below it for 3 candles": it crossed two closes before the third. */
const sinceCrossing = (of: readonly Cond[]): readonly Cond[] =>
  of.map((x) => {
    if (x.is !== 'compared' || !x.c.crosses || x.c.up === null) return x;
    const { left, right, up } = x.c;
    const same = JSON.stringify([left.e, right.e, up]);
    const row = of.flatMap((y) =>
      y.is === 'so' && y.row !== undefined && JSON.stringify([y.row.a, y.row.b, y.row.up]) === same ? [y.row.many] : [],
    )[0];
    return row === undefined ? x : { is: 'so', e: line.ago({ fn: up ? 'crossover' : 'crossunder', args: [left.e, right.e] }, row - 1) };
  });
const VOLUME_OF_THE_DAY_BEFORE =
  /\bvolume\b[^.;|,]*\b(?:(?:previous|last|prior) day|yesterday|day before)\b|\b(?:previous|last|prior) day volume\b/;
const joinedTo = (a: Cond | null, b: Cond): Cond => (a === null ? b : joined(a, b));
const either = (a: Cond, b: Cond): Cond => ({ is: 'any', of: [...(a.is === 'any' ? a.of : [a]), ...(b.is === 'any' ? b.of : [b])] });

const THOUSAND = 'is traded here a thousand at a time, as';
const FRAMES: Readonly<Record<string, Interval>> = {
  '1 minute': '1m',
  '5 minute': '5m',
  '15 minute': '15m',
  '1 hour': '1h',
  '4 hour': '4h',
  '24 hour': '1d',
};
/** Whether a rule holds a price against a number: that number is wrong where the market trades a thousand coins at a time. */
function namesPrice(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  if ('args' in e && Array.isArray(e.args) && 'fn' in e && (e.fn === 'crossover' || e.fn === 'crossunder')) {
    const [a, b]: readonly unknown[] = e.args;
    return isLevel(a, b);
  }
  if ('op' in e && 'a' in e && 'b' in e && typeof e.op === 'string' && /^[<>]/.test(e.op)) return isLevel(e.a, e.b);
  return Object.values(e).some(namesPrice);
}
const isNumber = (e: unknown): boolean => typeof e === 'object' && e !== null && 'num' in e;
const isPriced = (e: unknown): boolean =>
  typeof e === 'object' &&
  e !== null &&
  (('price' in e && e.price !== 'volume') ||
    'held' in e ||
    'day' in e ||
    ('fn' in e && 'args' in e && Array.isArray(e.args) && /^(?:sma|ema|wma|highest|lowest)$/.test(String(e.fn)) && isPriced(e.args[0])));
const isLevel = (a: unknown, b: unknown): boolean => (isNumber(a) && isPriced(b)) || (isPriced(a) && isNumber(b));

/** Each word that is a coin, by the name the exchange has for it. */
export function withCoins(s: string, names: CoinNames, notes: string[]): string {
  return s
    .split(' ')
    .map((word) => {
      const found = names.find(word);
      if (found === null) return word;
      if ('coin' in found) return `coin_${found.coin}`;
      if (!/^k[A-Z]/.test(found.name)) return word;
      notes.push(`${found.name.slice(1)} ${THOUSAND} ${found.name}, so its price is 1,000 times higher.`);
      return `coin_${found.name}`;
    })
    .join(' ');
}

/** As it stands, and where that cannot be read, with the slips of the finger put right. */
export function readTalk(text: string, given: Settings, names: CoinNames): Said {
  let first: Unclear | null = null;
  const tried = (said: string, withStories: boolean, isGist: boolean | 'in their words' = false): Said | null => {
    try {
      return readOnce(said, given, { names, withStories, isGist });
    } catch (error) {
      if (!(error instanceof Unclear)) throw error;
      if (error instanceof Doubt && first === null) throw error;
      first ??= error;
      return null;
    }
  };
  const asItStands = tried(text, false) ?? tried(text, true);
  if (asItStands !== null) return asItStands;
  const gist = tried(text, false, true) ?? tried(text, false, 'in their words');
  if (gist !== null) return gist;
  const right = spelled(text, names.all);
  const said =
    right.notes.length === 0
      ? null
      : (tried(right.text, false) ??
        tried(right.text, true) ??
        tried(right.text, false, true) ??
        tried(right.text, false, 'in their words'));
  if (said === null) throw need(first);
  return { ...said, notes: [...right.notes.map((n) => `${n.why}.`), ...said.notes] };
}
function readOnce(
  text: string,
  given: Settings,
  {
    names,
    withStories,
    isGist = false,
  }: { readonly names: CoinNames; readonly withStories: boolean; readonly isGist?: boolean | 'in their words' },
): Said {
  const notes: string[] = [];
  const note = (words: string): void => {
    if (!notes.includes(words)) notes.push(words);
  };
  const short = inPercent(withVolume(atTheBell(inTheMiddle(plainText(text, names)), note), note), note);
  const plain = short.replace(
    // "Below -20 or 3% stop loss" are a level and a stop.
    /(?<= )(?<!(?:below|above|under|over|minus|plus|to|<|>|<=|>=|=|rsi|ema|sma) )(\d+(?:\.\d+)?)(?: %)? or (\d+(?:\.\d+)?) %(?! (?:trailing|hard|fixed) )/g,
    (_, a: string, b: string) => {
      notes.push(`"${a} or ${b}%" is read as ${a}%.`);
      return `${a} %`;
    },
  );
  const heard = `${withCoins(plain, names, notes)} | `;
  const s = isGist === false ? heard : gistOf(heard, isGist !== true, (words) => notes.push(remarkOf(words)));
  if (s === null) throw new Unclear('', UNKNOWN);
  // "Buy people when ...": a coin that is also an ordinary word, and nothing else that could be the coin.
  if (given.coin === undefined && !s.includes('coin_'))
    for (const [, word = ''] of heard.matchAll(/(?<=^| )(?:buy|buying|long|short|shorting|sell|trade) (\S+)/g)) {
      const found = names.find(word);
      if (found !== null && 'ask' in found) throw new Unclear(word, found.ask);
    }
  if (
    /(?:falls?|drops?|dips?|rises?|jumps?|gains?|pumps?|dumps?|loses?|moves?|up|down|by|target|profit|stop) (?:by |of |at )?0+(?:\.0+)? %/.test(
      s,
    )
  )
    throw new Doubt('0%', 'a move of 0% is no move. Say by how much');
  askedAtOnce(heard);
  // "Buy when it crosses above 9 or below the": the end was never said.
  const [, cut] = /(?:^| )((?:\S+ )?(?:and|or|when|if|the|an|than|of|but|unless|until)) (?:[.|])/.exec(s) ?? [];
  if (cut !== undefined) throw new Doubt(cut, 'a sentence stops in the middle. Say it to the end');
  const [, frame] =
    /(?<![\d.] ?)((?:1|5|15|30) minute|(?:1|2|4) hour|1 day|1 week) (?:(?:exponential|simple) )?(?:ema|sma|ma|moving average|average) (?!\(? ?\d|of \d|length|reversion|revert)/.exec(
      s,
    ) ?? [];
  if (frame !== undefined)
    throw new Doubt(
      frame,
      `"${frame}" names the candles and not how far the average looks back. Say both, as "the 20 EMA on 4 hour candles"`,
    );
  const once = (
    interval: Interval,
  ): {
    readonly said?: Said;
    readonly error?: Unclear;
    readonly named: readonly Interval[];
    readonly days: boolean;
    readonly finer: number | null;
  } => {
    let t: Talk | undefined;
    try {
      t = new Talk(s, interval, withStories);
      t.run();
      const said = new Builder(t, given.stopPercent ?? null).build();
      if (notes.some((n) => n.includes(THOUSAND)) && namesPrice(said.rules))
        throw new Doubt(
          '',
          'this market trades a thousand coins at a time, so its price is 1,000 times higher. Name the coin as the exchange does, with a "k" before it, and its price',
        );
      const day = allDay(lookedAtThen(said.rules), { s, interval, notes: said.notes });
      const none = priceThatIsNone(heard, day.rules);
      if (none !== null)
        throw new Doubt(none, `the ${none} is no price in your words. Say an hour in UTC or with its place, as "at 8:00 New York time"`);
      const near = percentThatIsAPrice(notes, day.rules);
      if (near !== null) throw new Doubt(near, `${near} can be a price or a percentage. Write it as "${near}%" or as "$${near}"`);
      const [asIt] = STOP_FROM_IT.exec(s) ?? [];
      if (asIt !== undefined && /"fn":"(?:ema|sma|highest|lowest)"/.test(JSON.stringify([day.rules.enterLong, day.rules.enterShort])))
        throw new Doubt(
          asIt,
          'say from what the stop is measured: "stop 2%" is from the price you got in at, and "stop 2% below the 50 EMA" from that line',
        );
      const [another] = ANOTHER.exec(s.split(/\b(?:sell|exit|out|cover|close|leave)\b/)[0] ?? '') ?? [];
      if (another !== undefined)
        throw new Doubt(
          another,
          'say in what time it moves that far, as "falls 5% in a day". The lab holds one position at a time and does not count from the last one',
        );
      const [justAfter] = JUST_AFTER.exec(s) ?? [];
      if (justAfter !== undefined) throw new Doubt(justAfter, 'say how long after that, as "when it is down 2% in 1 hour at 01:00 UTC"');
      const [noSpan] = NO_SPAN.exec(heard) ?? [];
      if (noSpan !== undefined) throw new Doubt(noSpan, 'say in how many hours or days it moves that far, as "falls 5% in 3 hours"');
      const [after] = AFTER_A_TIME.exec(heard) ?? [];
      if (after !== undefined)
        throw new Doubt(after, 'say the moment itself, as "at 14:00 UTC", or from when until when, as "between 14:00 and 20:00 UTC"');
      const [whatDay] = HOW_A_DAY_WENT.exec(heard) ?? [];
      if (whatDay !== undefined)
        throw new Doubt(whatDay, 'how a day went is known when the next one begins. Say it as "on Tuesday if Monday was red"');
      const later = atOnceAndNotAfter(heard, day.rules);
      if (later !== null)
        throw new Doubt(
          later,
          'one of these comes after the other, and it is not clear how long after. The lab knows the very next candle, as "on a green candle after a 5% drop in a day"',
        );
      const [howOften] = HOW_OFTEN.exec(s) ?? [];
      if (howOften !== undefined)
        throw new Doubt(
          howOften,
          'the lab sets no limit on how often it trades. It holds one position at a time and takes the next as soon as the rule is so again',
        );
      if (t.isOnAnotherDay && namesADayElsewhere(day.rules))
        throw new Doubt('', 'by UTC that time is on another day. Say the day and the time together, as "on Monday at 7am Bali time"');
      if (leavesADayLate(day.rules, interval))
        throw new Doubt(
          '',
          'this is looked at when a day ends, so it goes in at the end of a day and cannot leave on that same day. Say "sell after 1 day", or a rule that is seen by the hour, as "when it is up 3% in 4 hours"',
        );
      const out = wayOutAtYesterday(heard);
      const held = out?.isSame === true ? heldFromTheEntry(day.rules) : null;
      if (out?.isSame === true && held === null)
        throw new Doubt(
          `yesterday's ${out.line}`,
          `yesterday's ${out.line} is another price with every day the trade lasts. Say how far up or down you get out, as "sell at 3% profit"`,
        );
      const stays =
        out === null
          ? []
          : [
              out.isSame
                ? `Yesterday's ${out.line} in the way out is the one from before the trade, and does not move on with the days.`
                : `Yesterday's ${out.line} in the way out is that of the day before you get out, so it moves on with every day the trade lasts.`,
            ];
      return {
        said: { ...said, rules: held ?? day.rules, notes: [...notes, ...day.notes, ...stays] },
        named: [...t.named],
        days: t.speaksOfDays,
        finer: null,
      };
    } catch (error) {
      if (!(error instanceof Unclear)) throw error;
      return { error, named: [...(t?.named ?? [])], days: (t?.speaksOfDays ?? false) || (t?.daysAnyway ?? false), finer: t?.finer ?? null };
    }
  };
  // "... then the next 15 minute candle": the candles are named, wherever the reading stops.
  const [, early] = /(\d+ (?:minute|hour)) (?:candle|chart|time ?frame|bar)/.exec(s) ?? [];
  let assumed: Interval = given.interval ?? (early === undefined ? undefined : FRAMES[early]) ?? '1h';
  let got = once(assumed);
  if (got.named.length > 1)
    throw new Unclear('', `the lab looks at candles of one length in a test, and you named ${got.named.join(' and ')}`);
  const [named] = got.named;
  if (named !== undefined && named !== assumed) {
    assumed = named;
    got = once(assumed);
  } else if (named === undefined && given.interval === undefined && got.days) {
    assumed = '1d';
    const inDays = once(assumed);
    // "Up 3% in one hour, and sold after 2 days" is seen on candles of an hour, and so is "the high of the last 24 hours".
    if (got.said !== undefined && (inDays.finer !== null || /\d hour/.test(s))) assumed = '1h';
    else {
      // "Falls 3% in 4 hours, but only above its 50 day average": an hour is too short to reach back so far, a day too long.
      const between = got.said === undefined && inDays.said === undefined && inDays.finer !== null ? once('4h') : undefined;
      if (between?.said !== undefined) assumed = '4h';
      got = between?.said === undefined ? (inDays.finer !== null && got.error !== undefined ? got : inDays) : between;
    }
  } else if (named === undefined && given.interval === undefined && got.finer !== null) {
    // "Falls 2% in 15 minutes" cannot be seen on candles of an hour.
    const { finer } = got;
    const fits = (['15m', '5m', '1m'] as const).find((i) => finer % (INTERVAL_MS[i] / 60_000) === 0);
    if (fits !== undefined) {
      assumed = fits;
      got = once(assumed);
    }
  }
  if (got.named.length > 1)
    throw new Unclear('', `the lab looks at candles of one length in a test, and you named ${got.named.join(' and ')}`);
  if (got.error !== undefined) throw got.error;
  const said = withAccount(heard, { ...need(got.said), assumed });
  // Against their own words, and not against what the second look made of them.
  heldAgainst(heard, said);
  return said;
}
const MILLIONS = /\b(\d+(?:\.\d+)?) usd (million|mil|billion)\b/g;
const inFull = (n: string, of: string): string =>
  formatAmount(mul(parseAmount(n), parseAmount(of === 'billion' ? '1000000000' : '1000000')));
/** "Risk 1% of a $15k account" names what the test begins with in passing. */
function withAccount(s: string, said: Said): Said {
  const named = [...s.matchAll(/\b(\d+(?:\.\d+)?) usd (?:(million|mil|billion) )?(?=(?:\w+ )?account\b)/g)].map(([, n = '', of]) =>
    of ? inFull(n, of) : n,
  );
  const [startMoney, another] = new Set([...(said.startMoney === undefined ? [] : [said.startMoney]), ...named]);
  if (startMoney === undefined) return said;
  if (another !== undefined)
    throw new Doubt('', `you named two amounts to start with, $${startMoney} and $${another}. Say the one you mean`);
  const no = whyNoStart(startMoney);
  if (no !== null) throw new Doubt(startMoney, no);
  return { ...said, startMoney };
}
/** "Only once a day": a limit the lab does not have, and never one it passes over. */
const HOW_OFTEN =
  /\b(?:only|just|at most|not more than|no more than|max|maximum)(?: \w+)? (?:once|twice|(?:one|1|\d+) (?:times?|trades?|entry|entries))(?: (?:a|per|each|every|in a) (?:day|week|hour|month|candle))/;
/** "Stop half a percent above it", where a line was named that could be "it". */
const STOP_FROM_IT = /\b(?:stop loss|stop)(?: (?:is|at|of|:))* \d[\d.]* % (?:above|below|under|over) it\b/;
/** "Buy 3% below yesterday's close, sell at yesterday's close": they mean the price it fell from. "Closes above" it is a new line every day. */
const YESTERDAY = String.raw`(?:previous day|yesterday'?s?|prior day|day before(?:'?s)?) (close|high|low|open)`;
const OUT_AT_YESTERDAY = new RegExp(
  String.raw`\b(?:sell|selling|exit|out|cover|leave|profit|target|tp)\b(?: (?!(?:buy|short|long|stop|above|below|under|over|breaks?|crosses)\b)[a-z,]\S*){0,8}? (?:at|to|back|reaches|touches|hits|sees|target|profit|tp|is) (?:the )?${YESTERDAY}\b|\b(?:target|tp) (?:the )?${YESTERDAY}\b`,
);
const wayOutAtYesterday = (text: string): { readonly line: string; readonly isSame: boolean } | null => {
  const [out, one, other] = OUT_AT_YESTERDAY.exec(text) ?? [];
  const line = one ?? other;
  if (out === undefined || line === undefined) return null;
  const elsewhere = text.replace(out, ' ').matchAll(new RegExp(String.raw`\b${YESTERDAY}\b`, 'g'));
  return { line, isSame: [...elsewhere].some(([, named]) => named === line) };
};
/** The same rules, with the way out at the line as it was when the trade began. Null when no such line stands on both sides. */
function heldFromTheEntry(rules: Rules): Rules | null {
  let isHeld = false;
  const way = (enter: Expr | undefined, exit: Expr | undefined): Expr | undefined => {
    if (enter === undefined || exit === undefined) return exit;
    const before = JSON.stringify(enter);
    const hold = (e: Expr): Expr => {
      if (!('op' in e)) return e;
      if (e.op === 'and' || e.op === 'or') return { ...e, a: hold(e.a), b: hold(e.b) };
      if ('num' in e.b || !before.includes(JSON.stringify(e.b))) return e;
      isHeld = true;
      return { ...e, b: { atEntry: e.b } };
    };
    return hold(exit);
  };
  const [exitLong, exitShort] = [way(rules.enterLong, rules.exitLong), way(rules.enterShort, rules.exitShort)];
  if (!isHeld) return null;
  return { ...rules, ...(exitLong === undefined ? {} : { exitLong }), ...(exitShort === undefined ? {} : { exitShort }) };
}
/** Where the price is, and not where it goes: "it is 5%", "trades more than 5%". */
const IS_AT = String.raw`\b(?:is|its|trades|sits|be|gets|was|at)(?: (?:more than|over|at least|about|around|now|already|like))*`;
/** "5% away from the 50 EMA" can be on either side of it. */
const AWAY_FROM = new RegExp(
  String.raw`(?<!\b(?:stops?|loss|target|profit|most|within|trail|trailing)\b[^.;,|]*)(?:\b\d[\d.]* (?:%|atr) away from|${IS_AT} \d[\d.]* (?:%|atr) (?:from|off)) (?:(?:the|its|a|an|\d+|candle|day|hour|week|simple|exponential|moving) )*(?:average|ema|sma|ma|vwap|middle|open|close|supertrend)\b`,
);
/** "It is just above the 50 EMA", "way under it": how far makes the difference, and no number says it. */
const HOW_FAR =
  /(?<!\b(?:stops?|loss|target|profit)\b[^.;,|]*)\b(?:is|its|trades|sits|stays|was|be) (?:(?:only|still|now|already) )*(?:(just barely|just|barely|right|a little(?: bit)?|a bit|slightly)|(?:well|way|far|much|a lot|miles)) (above|below|under|over|higher than|lower than) (?!\$?\d)/;
/** "Every second Friday", "this Friday". */
const NOT_EACH =
  /\b(?:(?:every|each) (?:second|third|fourth|other|2nd|3rd|4th) (?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|day|week|month|hour)|(?:this|next|coming) (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/;
/** "2% or less below its high". */
const OR_LESS =
  /(?<!\b(?:stops?|loss|target|profit|risk|trail|trailing)\b[^.;,|]*)\b\d[\d.]* % or (?:less|closer) (?:away|below|above|under|over|off|from|lower|higher)\b|\b(?:when|once|if)(?: \w+){0,3} (?:less than|at most|no more than|not more than) \d[\d.]* % (?:up|down|in profit|in the green|profit|gain)\b/;
/** "Buy an hour after the RSI falls below 30", and not "an hour after the New York open". */
const WAITS_AFTER =
  /(?<!\b(?:sell(?! (?:\S+ )?short)|exit|out|cover|close|leave|hold|held|sold|stop|profit|target)\b[^.;|,]*)\b(?:a|an|one|\d+) (?:candle|minute|hour|day|week) after (?:when )?(?:it|price|(?:the |its )?(?:price|rsi|macd|\d+ (?:day |hour |candle )?(?:ema|sma|ma|average)|stochastic|volume|histogram)|a (?:drop|fall|rise|pump|dump|red|green|new)) /;
/** "Sell 2 candles after it closes below the 20 EMA". What was bought or opened a while ago is the entry itself. */
const SELLS_AFTER =
  /\b(?:sell|exit|out|cover|close|leave|sold)(?: (?:it|out|all|everything))? (?:a|an|one|\d+) (?:candle|minute|hour|day|week) after (?:when )?(?:it|price|(?:the |its )?(?:price|rsi|macd|\d+ (?:day |hour |candle )?(?:ema|sma|ma|average)|stochastic|volume|histogram)) (?:closes|falls|drops|dips|crosses|rises|goes|breaks|hits|touches|reaches|gets|moves|loses|turns)\b/;
/** "Drops 5% from where I sold", "5% below my last buy". */
const LAST_TRADE =
  /\b(?:where|what|(?:the )?price(?: that)?|when|since|after) (?:i|we) (?:have )?(?:last )?(?:sold|exited|got out|closed out|closed it|left)\b|\b(?:my|the) (?:last|previous) (?:exit|sale|sell|trade|buy|entry|purchase|short|cover)\b(?! day)/;
/** "Hold 3 candles above the 20 EMA": how long it is held, or what has to be so while it is. */
const HOLDS_BEYOND =
  /\b(?:hold|holding|keep)(?: (?:it|on))?(?: for)? (?:a|an|one|\d+) (?:candle|hour|day|week) (?:above|below|over|under) (?:the |its )?\d/;
/** "Buy when the RSI is below 30, stop 4% if it closes under the 50 EMA": it belongs to buying or to getting out. */
const STOP_IF =
  /\b(?:when|if|whenever|once|each time|every time)\b[^.;|]*\b(?:(?:stop|stop loss|take profit|target)(?: (?:at|of|is|:))*|(?:sell|exit|out|cover) (?:at|with|on)) \d[\d.]* %(?: (?:profit|gain|up))? (?:if|when|once|whenever) (?![^.;|,]*\b(?:buy|sell|exit|short|long|out|cover|close|leave|get|go)\b)/;
/** "ETH bounces at 2000, so buy at 2000 and sell at 2200": the first one is what they think of it. */
const PRICE_TODAY =
  /^(?:(?!\b(?:if|when|whenever|once|after|every|each|buy|sell|short|long|entry|enter|as soon as|until)\b)[^.;|])*\b(?:is|its|trades|sits|stands|bounces|bounced|turns|turned|stops|stopped|was)(?: (?:now|at|around|about|always|usually|currently|near|to))+ \$?\d[\d.]*(?: usd)?(?: (?:now|today|right now))?(?! ?(?:%|\d|day|hour|candle|minute))(?=[^.;|]*[ ,.;|](?:buy|short|long)\b(?:(?!\b(?:sell|exit|cover|out)\b)[^.;|,])* at \$?\d)/;
/** "Buy 5% lower than now". */
const THAN_NOW =
  /(?<!\b(?:sell|exit|out|cover|close|leave|profit|target)\b[^.;|,]*)\b\d[\d.]* % (?:lower|cheaper|less|higher|below|under|above|over)(?: than)? (?:now|today|(?:the )?(?:current|present) price|where it is(?: now)?|it is now)(?= (?:[.,;|]|and|sell|with)|$)/;
const UP_TO_MONEY = /\b(?:with|for|of|use|using|spend|spending|invest|put|buy) up to \d[\d.]* usd\b/;
/** "One of the last 5 candles was red", "at least 3 of the last 5". */
const HOW_MANY_OF =
  /\b(?:\d+|one|some|any|most|half|none|a few|several) (?:out )?of (?:the |its )?(?:last|past|previous) \d+ (?:candle|day|hour|minute|week)\b/;
/** "Gains more than 5% on a Monday, buy it Tuesday". */
const DAY_THEN =
  /\b(?:if|when|whenever|once)\b[^.;|]*?\d % (?:[a-z]+ ){0,3}on (?:a |the |any )?((?:mon|tues|wednes|thurs|fri|satur|sun)day)\b[^.;|]*?\b(?:buy|short|long|get in|go in)\b[^.;|,]{0,24}?\b(?!\1)(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/;
/** "Less than 500 dollars above the 50 EMA". */
const MONEY_FROM_LINE =
  /(?<!\b(?:stops?|loss|target|profit|trail|trailing)\b[^.;,|]*)(?:\$\d[\d.]*|\d[\d.]* usd) (?:or more |or less )?(?:above|below|under|over|higher than|lower than) (?!(?:the |my )?(?:entry|buy|price i|what i|where i))(?:the|its|yesterday|previous|today)\b/;
/** "At 9 and 15 UTC", where the first could be a price. */
const TWO_HOURS = /\bat \d{1,2}(?: ,)? (?:and|or) (?:at )?\d{1,2}(?::\d\d)?(?! ?(?:%|\d|usd))\b/;
/** "The RSI crosses 30". */
const WHICH_WAY =
  /\b(?:rsi|stochastic|stoch|mfi|cci)\b(?: (?:line|value|just))? (?:crosses|crossing|crossed) (?:the )?\d+(?! (?:up|down|from|to the|and (?:goes|moves|turns)))\b/;
/** How a line gets somewhere, or stays there. */
const GOES =
  '(?:is|are|was|were|be|has|have|had|been|not|no longer|now|still|just|really|already|back|again|goes|went|gets|got|moves|moved|turns|turned|flips|flipped|becomes|became|crosses|crossed|crossing|rises|rose|rising|climbs|climbed|jumps|jumped|increases|increased|gains|gained|falls|fell|falling|drops|dropped|dips|dipped|sinks|slips|decreases|decreased|breaks|broke|breaks out|hits|hit|touches|touched|reaches|reached|makes|made|making|sets|closes|closed|stays|stayed|holds|remains|stands|sits|trades|bounces|equals|to|from|by|off|through)';
/**
 * "Momentum is above 5", "momentum hits a 20 candle low": the change over how many candles? "Momentum" is also a word that changes nothing
 * ("a momentum strategy"), and left out here it would put the price in its place.
 */
const NO_LENGTH = new RegExp(
  [
    String.raw`(?<!\b\d+ (?:(?:candle|minute|hour|day|week|month) )?(?:price )?|\b(?:rsi|macd|volume|my|your|his|her|our) )\b(?:momentum|mom|roc)`,
    // Of what, or on which candles: "of SOL", "on the 4 hour chart".
    String.raw`(?: (?:of|for|on|in) (?:(?:the|its|this) )*(?:coin_\w+|coin|price|market|(?:\d+ (?:minute|hour|day|week)|daily|hourly|weekly)(?: (?:chart|candle|timeframe))?))?`,
    '(?:',
    String.raw`(?: ${GOES})* (?:(?:above|below|over|under|beyond|between|higher than|lower than|greater than|more than|less than|at least|at most|exceeds|surpasses|loses|reclaims|[<>]=?|=) (?=[-\d$]|minus|zero|its|the|a|yesterday)\S+`,
    String.raw`|(?:(?:at|near|a|an|its|the|new|fresh|\d+|candle|hour|day|week|month) )+(?:high|low|highest|lowest)\b)`,
    String.raw`|(?: ${GOES})+ (?:(?:up |down |higher |lower )?(?:by )?(?:-|minus )?\d[\d.]*(?: %)?|positive|negative|up|down|rising|falling|higher|lower)(?= )`,
    String.raw`|(?: of)(?: (?:more than|less than|at least|at most|over|under|above|below))? (?:-|minus )?\d[\d.]*(?: %)?(?! ?(?:[\d.]|%|candle|minute|hour|day|week|month|(?:in|over|within) (?:a|an|one|the|\d+) ))`,
    ')',
    String.raw`|\b(?:highest|lowest|high|low)(?: (?:value|point|level|reading))? of (?:the |its )?(?:momentum|roc)\b(?! (?:\( )?\d)`,
    String.raw`|\b(?:above|below|over|under|more than|less than|at least|at most) (?:-|minus )?\d[\d.]* (?:% )?(?:of )?momentum(?= (?:[.,;|)]|and|or|then|stop|sell|buy)(?: |$))`,
    // "When momentum: above 5", "at momentum 5". A title, as in "Momentum: buy SOL when ...", stands behind neither.
    String.raw`|\b(?:when|if|once|whenever|and|or) (?:(?:the|its) )*(?:momentum|roc) : (?:above|below|over|under|[<>]=?) |\bat (?:(?:a|the) )?(?:momentum|roc) (?:-|minus )?\d`,
  ].join(''),
);
/** What cannot be read one way, whatever else stands in the sentence. */
function askedAtOnce(heard: string): void {
  const [waits] = WAITS_AFTER.exec(heard) ?? [];
  if (waits !== undefined)
    throw new Asked(
      waits,
      'the lab acts as soon as a rule is so, and does not wait from there. It counts time from when you got in, or in a row up to now',
    );
  const [sells] = SELLS_AFTER.exec(heard) ?? [];
  if (sells !== undefined)
    throw new Asked(
      sells,
      'the lab gets out as soon as a rule is so, and does not wait from there. It counts time from when you got in, or in a row up to now',
    );
  const [lastTrade] = LAST_TRADE.exec(heard) ?? [];
  if (lastTrade !== undefined)
    throw new Asked(
      lastTrade,
      'every trade in a test begins anew and knows nothing of the one before. Say how far it falls and in what time, as "falls 5% in a day"',
    );
  const [holds] = HOLDS_BEYOND.exec(heard) ?? [];
  if (holds !== undefined)
    throw new Asked(
      holds,
      'say each by itself: how long you hold it, as "hold 3 days", and what ends it, as "sell when it closes below the 20 EMA"',
    );
  const [whose] = STOP_IF.exec(heard) ?? [];
  if (whose !== undefined)
    throw new Asked(whose, 'say what that rule is for: "sell when ..." if you get out then, or put it beside the rule to buy with "and"');
  const [where] = PRICE_TODAY.exec(heard) ?? [];
  if (where !== undefined)
    throw new Asked(where, 'where the price is or turned before is no rule. Leave it out, or put "when" before it if you wait for that');
  const [now] = THAN_NOW.exec(heard) ?? [];
  if (now !== undefined)
    throw new Asked(now, 'in a test "now" is every moment there was. Say in what time it falls that far, as "falls 5% in a day"');
  const [upTo] = UP_TO_MONEY.exec(heard) ?? [];
  if (upTo !== undefined) throw new Asked(upTo, 'say one amount, as "with 500 dollars". Every trade uses the same');
  const [aside] = AWAY_FROM.exec(heard) ?? [];
  if (aside !== undefined)
    throw new Asked(aside, 'say on which side of it, as "5% below the 50 EMA", or how near, as "within 1% of the 50 EMA"');
  const [orLess] = OR_LESS.exec(heard) ?? [];
  if (orLess !== undefined)
    throw new Asked(
      orLess,
      / (?:up|down|in profit|in the green|profit|gain)$/.test(orLess)
        ? 'that is so at almost every moment. Say how far it has to go, as "up 5%"'
        : 'the lab does not know this kind of nearness. Say "within 2% of the 50 EMA"',
    );
  const [bare, isClose, side = 'above'] = HOW_FAR.exec(heard) ?? [];
  if (bare !== undefined)
    throw new Asked(
      bare,
      isClose === undefined
        ? `say how far, as "5% ${side} the 50 EMA"`
        : `say how near, as "${side} the 50 EMA and within 1% of the 50 EMA". Without it any distance counts`,
    );
  const [notEach] = NOT_EACH.exec(heard) ?? [];
  if (notEach !== undefined)
    throw new Asked(
      notEach,
      'the lab knows a day that comes back every week, as "every Friday at 9:00 UTC", and not one of them or every second one',
    );
  const [howMany] = HOW_MANY_OF.exec(heard) ?? [];
  if (howMany !== undefined)
    throw new Asked(howMany, 'the lab knows candles in a row, as "3 red candles in a row", and not how many of the last ones were so');
  const [dayThen] = DAY_THEN.exec(heard) ?? [];
  if (dayThen !== undefined)
    throw new Asked(
      dayThen,
      'how a day went is known when the next one begins. Say it as "buy on Tuesday at midnight if it is up 5% in a day"',
    );
  const [inMoney] = MONEY_FROM_LINE.exec(heard) ?? [];
  if (inMoney !== undefined) throw new Asked(inMoney, 'say how far in percent, as "2% above the 50 EMA"');
  const [twoHours] = TWO_HOURS.exec(heard) ?? [];
  if (twoHours !== undefined) throw new Asked(twoHours, 'say each time in full, as "at 9:00 UTC or at 15:00 UTC"');
  const [whichWay] = WHICH_WAY.exec(heard) ?? [];
  if (whichWay !== undefined) throw new Asked(whichWay, 'say from which side, as "crosses above 30" or "crosses below 30"');
  // Only the word itself is quoted: "turns positive" stands here as "crosses above 0", which nobody typed.
  const [howLong] = /\b(?:momentum|mom|roc)\b/.exec(NO_LENGTH.exec(heard)?.[0] ?? '') ?? [];
  if (howLong !== undefined)
    throw new Asked(
      howLong,
      `this is how far the price has moved over so many candles. Say over how many, as "10 candle ${howLong === 'roc' ? 'ROC' : 'momentum'}"`,
    );
}
/** "Buy each time it drops another 5%". */
const ANOTHER = /\b(?:falls|drops|dips|rises|gains|climbs|loses|pumps|dumps|goes up|goes down) (?:by )?(?:another|a further) \d[\d.]* %/;
/** "If Monday closes red" is no candle on a Monday. */
const HOW_A_DAY_WENT =
  /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day (?:(?:is|was|has|had|been|closes|closed|ends|ended|finishes|finished|went|goes|turns|turned|a|the) )+(?:red|green|up|down|lower|higher|positive|negative|bullish|bearish)\b/;
/** "After 14:00 UTC" begins something and does not say when it is over, so it is no single moment either. */
const PLACES = ZONE_NAMES.map((name) => ZONES[name].said).join('|');
const TIME_THERE = new RegExp(String.raw`\b(?:\d\d?:\d\d|\d\d? ?(?:am|pm|utc))\b(?: (?:${PLACES})\b)?`, 'g');
const AFTER_A_TIME = new RegExp(
  String.raw`(?<!\d (?:hour|minute|day|candle) )\b(?:any time |anytime )?after (?:(?:the|about|around|like|on|at) )*(?:\d{1,2}(?::\d\d)? ?(?:am|pm|utc)\b|\d{1,2}:\d\d|noon\b|midnight\b|midday\b|(?:ny|london)_(?:open|close)|(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|(?:\d{1,2}(?::\d\d)? ?(?:am|pm)?) (?:in )?(?:${PLACES})\b)`,
);
/** "Drops 5% in more than 3 hours\" says no length to look back. */
const NO_SPAN = /\d %(?: \w+){0,3} (?:in|within|over) (?:more than|over|at least|longer than) (?:\d+ )?(?:candle|hour|day|week|minute)/;
/** "Drops 2% right after midnight": the fall comes after that time, and the lab would look at the day before it. */
const JUST_AFTER =
  /\d %(?: \w+){0,4} (?:right|just|shortly|soon|directly|straight) after (?:(?:the|at) )*(?:midnight|noon|\d|ny_|london_|new york|open)/;
/** What a line is called, and what stands in the rules where it was read. */
const NAMED: readonly (readonly [RegExp, RegExp])[] = [
  [/\brsi\b/, /"rsi"/],
  [/\bmacd\b/, /"ema"/],
  [/\b(?:stochastic|stoch)\b/, /"lowest"|"rsi"/],
  [/\bvwap\b/, /"vwap"/],
  [/\bsupertrend\b/, /"supertrend"/],
  [/\b(?:bollinger|bb)\b/, /"stdev"|"sma"/],
  [/\b(?:atr|average true range)\b/, /"atr"/],
  [/\bvolume\b/, /"volume"/],
];
const eitherOf = (e: Expr): string[] =>
  'op' in e && e.op === 'or' && 'b' in e ? [...eitherOf(e.a), ...eitherOf(e.b)] : [JSON.stringify(e)];
const isRolling = (e: Expr): boolean =>
  'day' in e || ('of' in e && ('price' in e.of || 'day' in e.of || ('fn' in e.of && /^(?:highest|lowest)$/.test(e.of.fn))));
/** Two times of a clock joined by an "and". */
function isNever(e: Expr): boolean {
  const both = (x: Expr): Expr[] => ('op' in x && x.op === 'and' && 'b' in x ? [...both(x.a), ...both(x.b)] : [x]);
  if ('op' in e && e.op === 'or' && 'b' in e) return isNever(e.a) || isNever(e.b);
  const times = both(e).flatMap((x) =>
    'op' in x && x.op === '==' && 'b' in x && 'clock' in x.a ? [[x.a.clock, JSON.stringify(x.b)] as const] : [],
  );
  // Nor does a price rise 5% and fall 5% over the same candles.
  const ways = both(e).flatMap((x) => {
    if (!('fn' in x) || !/^cross(?:over|under)$/.test(x.fn)) return [];
    const [, to] = x.args;
    return to !== undefined && 'op' in to && 'ago' in to.a ? [[x.fn, JSON.stringify(to.a)] as const] : [];
  });
  if (ways.some(([way, of]) => way === 'crossover' && ways.some(([other, its]) => other === 'crossunder' && its === of))) return true;
  return times.some(([clock, at], i) => times.slice(i + 1).some(([other, then]) => other === clock && then !== at));
}
/** How many candles a rule needs that is the same on each of them: 3 for "3 green candles", and 1 for any other. */
function inARow(e: Expr): number {
  const all = (x: Expr): Expr[] => ('op' in x && x.op === 'and' && 'b' in x ? [...all(x.a), ...all(x.b)] : [x]);
  const [first, ...more] = all(e);
  const same = JSON.stringify(first);
  return more.every((x) => 'of' in x && JSON.stringify(x.of) === same) ? more.length + 1 : 1;
}
/** One thing above and below the same line, or above 70 and below 30: said by somebody, one of the two was meant for something else. */
function isAgainstItself(e: Expr): boolean {
  // Each with how many candles ago it has to be so: the same candle is never red and green.
  const both = (x: Expr, ago = 0): (readonly [Expr, number])[] =>
    'op' in x && x.op === 'and' && 'b' in x ? [...both(x.a, ago), ...both(x.b, ago)] : 'of' in x ? both(x.of, ago + x.ago) : [[x, ago]];
  const sides = both(e).flatMap(([x, ago]) => {
    if (!('op' in x) || !('b' in x) || !/^[<>]=?$/.test(x.op) || 'clock' in x.a || 'num' in x.a) return [];
    return [
      {
        over: x.op.startsWith('>'),
        of: `${ago} ${JSON.stringify(x.a)}`,
        line: JSON.stringify(x.b),
        at: 'num' in x.b ? Number(x.b.num) : null,
      },
    ];
  });
  return sides.some(
    (x) => x.over && sides.some((y) => !y.over && y.of === x.of && (y.line === x.line || (x.at !== null && y.at !== null && x.at >= y.at))),
  );
}
/** The same rule on both sides of an "and" or an "or". */
function isTwice(e: Expr): boolean {
  if (!('op' in e) || !('b' in e) || (e.op !== 'and' && e.op !== 'or')) return false;
  const all = (x: Expr): Expr[] => ('op' in x && x.op === e.op && 'b' in x ? [...all(x.a), ...all(x.b)] : [x]);
  const [of, texts] = [all(e), new Set(all(e).map((x) => JSON.stringify(x)))];
  return texts.size < of.length || of.some(isTwice);
}
const COSTS = 'The costs of a test are the lab’s own: the fee, the gap between buyer and seller, and slippage.';
/** "Account for 0.1% commission", "5 bps per side plus 2 bps slippage each way", "fees: 0.05% per side". */
const COST = '(?:fees?|commissions?|slippage|costs?|spread)';
const EACH = '(?: (?:per|each|every|a|both|round|side|sides|way|ways|trip|trade|order|fill))*';
const COSTS_HEARD = `(?:(?:and|with|plus|,|include|including|incl|account for|deduct|subtract|after|minus|assume|assuming|use|taker|maker|trading|exchange) )*(?:${COST}(?: (?:of|is|are|at|:|=|about))* \\d[\\d.]* (?:%|bps?|basis points?)|\\d[\\d.]* (?:%|bps?|basis points?)${EACH} (?:(?:of|in|for|taker|maker|trading|exchange) )*${COST}|\\d[\\d.]* (?:bps?|basis points?)(?: (?:per|each) (?:side|way|trade|order)))${EACH}`;
const COSTS_SAID = new RegExp(COSTS_HEARD, 'g');
const PERIOD = 'The days it is tested on are chosen beside the test, and not in the words.';
/** Every number somebody says stands in what was understood, as itself or as what it comes to: "5%" as 0.95, "2 day" as 48 candles of an hour. */
function numbersHeld(s: string, understood: string): void {
  const all = new Set([...understood.matchAll(/\d+(?:\.\d+)?/g)].map(([n]) => formatAmount(parseAmount(n))));
  const has = (n: bigint): boolean => all.has(formatAmount(n));
  const HUNDRED = parseAmount('100');
  // The days of the test and the slow line of the stochastic change no rule. The days stand beside the test.
  const told = s
    .replace(MILLIONS, (all, n: string, of: string) => (has(parseAmount(inFull(n, of))) ? '' : all))
    .replace(/\b20[12]\d\b(?:[-/. ]+\d\d?\b(?! ?%)){0,2}(?! usd)/g, '')
    .replace(/\b(?:last|past|previous) \d+ years?\b/g, '')
    .replace(/\b(?:last|past|previous) \d+ (?:day|week|month|years?)\b/g, (span) => (understood.includes(PERIOD) ? '' : span))
    .replace(/\b\d\d? ?(?:am|pm)\b/g, '')
    .replace(/\bstochastic \( [^)]*\)/g, '')
    .replace(understood.includes(COSTS) ? COSTS_SAID : /(?!)/g, '');
  for (const [, said = '', unit = ''] of told.matchAll(
    /(?<![\w.:/])(\d+(?:\.\d+)?)(?![\d.:/]*[:/]\d)(?: (minute|hour|day|week|month|am|pm|utc|%|percent))?/g,
  )) {
    const n = parseAmount(said);
    const isShare = unit === '%' || unit === 'percent';
    if (n <= parseAmount('1') || /^(?:am|pm|utc)$/.test(unit)) continue;
    const isThere =
      has(n) ||
      has(n - parseAmount('1')) ||
      has(n / 100n) ||
      (isShare && has((HUNDRED + n) / 100n)) ||
      (isShare && n < HUNDRED && (has((HUNDRED - n) / 100n) || has(HUNDRED - n))) ||
      (unit !== '' &&
        !isShare &&
        [2n, 4n, 5n, 6n, 7n, 12n, 15n, 24n, 28n, 30n, 42n, 60n, 96n, 168n, 180n, 288n, 672n, 720n, 1_440n].some(
          (k) => has(n * k) || has(n * k - parseAmount('1')) || (n % k === 0n && has(n / k)),
        ));
    if (!isThere) throw new Unclear(`${said}${unit === '' ? '' : ` ${unit}`}`, 'it is not clear what this number stands for');
  }
}
/** "The 50": an average or a price. */
const BARE_LINE = /\bthe (\d{1,3})(?= (?:[.,;|)]|and|or|then|stop|buy|sell|exit|close|on|with|for|line)(?: |$))/g;
const LEAVES = '(?:sell|exit|close|cover|get out)';
const SO_LONG = '(?:\\d+|an?|one) (?:candle|minute|hour|day|week|month)';
/** "Hold 3 days, then sell if the RSI is above 50", "sell after 3 days if it is up 2%", "sell when it is up after 3 days". */
const TIME_AND_RULE = [
  new RegExp(
    `\\b(?:hold|holding|keep|keeping|wait|after)(?: (?:it|for|at least|the|position|trade))* (${SO_LONG})(?: ,)?(?: (?:and|then))* (?:i |we )?${LEAVES}(?: (?:it|only|but))* (?:if|when|once)\\b`,
  ),
  new RegExp(
    `\\b(?:hold|holding|keep|keeping|wait)(?: (?:it|for|at least))* (${SO_LONG})(?: ,)? (?:and )?then ${LEAVES}(?: it)? at \\d[\\d.]* % (?:profit|gain|up)\\b`,
  ),
  // "If nothing else has ended it" is no rule of its own.
  new RegExp(
    `\\b${LEAVES}(?: it)? (?:after )?(${SO_LONG})(?: later)?(?: ,)?(?: (?:and|but|only))* (?:if|when|once)\\b(?![^.,;|]*\\b(?:not|no|still|neither|nothing|stop|target|open)\\b)`,
  ),
  new RegExp(`\\b${LEAVES}\\b(?:(?! or\\b)[^.;,|])* (?:if|when|once)\\b(?:(?! or\\b)[^.;,|])* after (${SO_LONG})\\b`),
];
/** The time and the rule as two ways out, which is what a reader makes of them that knows no "only then". Null: it made something else of them. */
function eitherEnds(time: string, { rules, settings }: Pick<Said, 'rules' | 'settings'>): string | null {
  const ways = [rules.exitLong, rules.exitShort].flatMap((e) => (e === undefined ? [] : parts(e, 'or')));
  const isTime = (e: Expr): boolean => 'op' in e && JSON.stringify(e.a).includes('"when":');
  if (!ways.some(isTime)) return null;
  const long = `${time}${/^(?:1|an?|one) /.test(time) ? '' : 's'}`;
  const target = settings.takeProfitPercent;
  if (target === undefined && ways.every(isTime)) return null;
  const [without, before] =
    target === undefined
      ? ['whether your rule is met or not', 'when your rule is met']
      : [`even if it is not ${target}% in profit`, `at ${target}% profit`];
  return `You may mean that both have to be so, the time and the rule. Here either one ends the trade: ${long} after it began, ${without}, or ${before}, even sooner than that.`;
}
/**
 * Once more, from the outside: a short that was said is a short, a line that was named stands in the rules, one time of the day is one.
 * `guessed` gets what can be meant in two ways, where these rules are one of them. Whoever only reads has to refuse that.
 */
export function heldAgainst(
  s: string,
  { rules, settings, notes, assumed, startMoney }: Said,
  guessed: (doubt: Unclear) => void = (doubt) => {
    throw doubt;
  },
): void {
  const all = JSON.stringify(rules);
  if (VOLUME_OF_THE_DAY_BEFORE.test(s) && (settings.interval ?? assumed) !== '1d' && all.includes('{"of":{"price":"volume"},"ago":1}'))
    throw new Unclear('', 'to hold the volume against that of the day before it needs candles of one day');
  // "RSI below 30, wait for a green candle": it can come later, when the first is over.
  if (
    /\bwait(?:ing)? (?:for|until) (?:(?:a|an|the|first|next|one|it|there|is|closes|to|close|print|prints) )*(?:green|red|bullish|bearish|hammer|engulfing|inside|outside|doji|bounce|retest|pullback)\b/.test(
      s,
    ) &&
    [rules.enterLong, rules.enterShort].some((e) => e !== undefined && 'op' in e && e.op === 'and')
  )
    throw new Unclear(
      '',
      'it is not clear how long it may wait. Say which candle, as "the RSI was below 30 one candle earlier and the candle is green"',
    );
  // "8 < 21" is always so, and was meant for two averages.
  if (
    /"op":"[<>]=?","a":\{"num":"\d{1,3}"\},"b":\{"num":"\d{1,3}"|"args":\[\{"num":"\d{1,3}"\},\{"num":"\d{1,3}"\}\]/.test(
      all.replace(/"fn":"supertrend","args":\[[^\]]*\]/g, ''),
    )
  )
    throw new Unclear('', 'two numbers cannot be compared. Say which lines are meant, as "the 9 EMA crosses above the 21 EMA"');
  const isShort = rules.enterShort !== undefined;
  // "Pumps 10%, wait for a 3% pullback": one after the other, and never both at one close.
  const [pullback] =
    /\bwait(?:ing)? for (?:a |an |the )?(?:\d[\d.]* % )?(?:pull ?back|dip|drop|retrace(?:ment)?|correction|bounce|rebound)\b/.exec(s) ?? [];
  if (pullback !== undefined && /\b(?:if|when|whenever|once|after)\b.*\d %.*\bwait/.test(s))
    throw new Doubt(
      pullback,
      'say from which high it falls back, as "when it is up 10% in a day and 3% below its 24 hour high". The lab looks at one candle at a time',
    );
  // Whoever goes in and then says "sell" gets out. A short nobody asked for is the worst that can be made of it.
  if (
    isShort &&
    rules.enterLong !== undefined &&
    !/\b(?:short\w*|bear\w*|both|either|fad(?:e|ing)|against|opposite|flips?|reverses?|other way|downside)\b/.test(s)
  )
    throw new Doubt(
      'sell',
      'it is not clear whether "sell" ends the trade or opens a short one. Say "get out when ..." or "go short when ..."',
    );
  if (
    /\b(?:short|shorts|shorting)\b(?! (?:ema|sma|ma|term|of|squeeze|average|exit|trade is|period))/.test(s) &&
    !isShort &&
    !/\b(?:no|never|not|dont|without) (?:\w+ )?short/.test(s)
  )
    throw new Unclear('', 'you speak of going short, and it is not clear when');
  if (isShort && /\bsell (?:all )?(?:of )?my\b/.test(s) && !/\bshort/.test(s))
    throw new Unclear(
      '',
      'you sell what you have, and it does not say when to buy it. Say also when to buy, as "buy when it falls 5% in a day"',
    );
  if (isShort && /\bsell\b[^|]*\bbuy (?:it |them )?back\b/.test(s) && !/\bshort/.test(s))
    throw new Unclear('', 'say "short" if you mean to earn from a fall. If you mean to own it, say when to buy and when to sell');
  for (const [name, line] of NAMED)
    if (name.test(s) && !line.test(all) && !notes.some((n) => !n.startsWith('Taken as a remark') && name.test(n.toLowerCase())))
      throw new Unclear(name.exec(s)?.[0] ?? '', 'it is not clear what to do with this line');
  // "Below 20 and cross up" can be the level, and can be its fast line over the slow one.
  if (
    /\b(?:stochastic|stochrsi)\b[^.;]*\b(?:and|then|,) (?:(?:is|it|they|then) )*cross(?:es|ing|ed)?(?: back)? (?:up|down)(?:wards?)?(?= (?:[.,;)]|and|then|buy|open|enter|go|long|short))/.test(
      s,
    )
  )
    throw new Unclear('', 'it is not clear what crosses: its fast line over the slow one, or the level');
  // "SOL over 2025" is a year far more often than a price.
  const [, year] = /\b(?:over|in|on|during|since|for|from|through) (20[12]\d)\b(?! (?:usd|dollars?))/.exec(s) ?? [];
  if (year !== undefined && all.includes(`"num":"${year}"`))
    throw new Unclear(year, 'this can be a year or a price. Write a price as $2025');
  // "Below the 50" beside averages is the average of 50 candles, and no price of 50. Beside an RSI it can be a level of that, but not where the
  // price itself is held against it.
  const isBesideRsi = /\b(?:rsi|stochastic|adx|mfi|cci|williams|level)\b/.test(s);
  for (const n of new Set([...s.matchAll(BARE_LINE)].map(([, said = '']) => said))) {
    const [price, level] = ['\\{"price":"(?!volume)\\w+"\\}', `\\{"num":"${n}"\\}`];
    const isOfPrice = new RegExp(`"a":${price},"b":${level}|"fn":"cross\\w+","args":\\[${price},${level}`).test(all);
    if (isOfPrice || (!isBesideRsi && all.includes(`"b":{"num":"${n}"}`)))
      guessed(
        new Unclear(`the ${n}`, `say whether ${n} is a price, as "${n} dollars", or an average, as "${n} EMA"`, {
          guess: `“The ${n}” can be a price or an average. Here it is a price of $${n}.`,
        }),
      );
  }
  // A way out that is there the moment one gets in was meant for something else.
  for (const [enter, exit] of [
    [rules.enterLong, rules.exitLong],
    [rules.enterShort, rules.exitShort],
  ])
    if (enter !== undefined && exit !== undefined && eitherOf(exit).some((one) => eitherOf(enter).includes(one)))
      throw new Unclear('', 'it would go out for the same reason as it goes in');
  if (
    /\b(?:hold|holding|keep|keeping|stay|staying|remain|ride|riding|sit)(?: (?:on|in|it|them|this|that|the|my|position|trade|long|short|invested|only|just|to))* (?:as long as|so long as|while|until)\b/.test(
      s,
    ) &&
    rules.exitLong === undefined &&
    rules.exitShort === undefined
  )
    throw new Unclear('', 'it is not clear what ends the trade');
  // It is never Monday and Wednesday at once, nor eight and ten.
  if (
    [rules.enterLong, rules.exitLong, rules.enterShort, rules.exitShort].some(
      (rule) => rule !== undefined && (isNever(rule) || isAgainstItself(rule)),
    )
  )
    throw new Unclear('', 'these two are never so at the same moment. Say what comes first, or what happens at each');
  // "Above both" is two things. Somebody may well say one thing twice, too, as "double the volume, yes, twice the average".
  if (
    /\bboth\b/.test(s) &&
    [rules.enterLong, rules.exitLong, rules.enterShort, rules.exitShort].some((rule) => rule !== undefined && isTwice(rule))
  )
    throw new Unclear('', 'it says the same thing twice, so one of the two is not understood');
  // "Long when A, short when B, only when C": of both, or of the last one?
  if (
    rules.enterLong !== undefined &&
    rules.enterShort !== undefined &&
    s.split(/\bonly (?:if|when|while)\b/).length === 2 &&
    /\b(?:buy|long)\b[^|]*\bshort\b[^.;|]*\bonly (?:if|when|while)\b(?![^|]*\b(?:buy|long|short)\b)/.test(s)
  ) {
    const ofLong = parts(rules.enterLong, 'and').map((e) => JSON.stringify(e));
    const isOfBoth = parts(rules.enterShort, 'and').some((e) => ofLong.includes(JSON.stringify(e)));
    guessed(
      new Unclear(
        '',
        'it is not clear whether the last rule is about both ways in. Give it a sentence of its own, as "Only when the ADX is above 25."',
        {
          guess: isOfBoth
            ? null
            : 'You may mean the last rule for both ways in. Here it is only about going short, and it buys without it.',
        },
      ),
    );
  }
  // "Stays below the line for 3 candles" says how long the line held, and not how long the trade does.
  if (
    /"held/.test(all) &&
    /\b(?:stays?|remains?|keeps?|holds?|is|be|was|been|closes?) (?:above|below|over|under|beneath) (?:[^\s.,;|]+ ){1,5}for (?:(?:at least|about|the) )?\d+ (?:candle|day|hour|minute|week)\b/.test(
      s,
    ) &&
    !/\b(?:sell|exit|close|cover|hold|out|leave) (?:it )?(?:after|for) \d+/.test(s)
  )
    throw new Unclear(
      '',
      'it is not clear whether you hold it that long, or whether the rule has to be so that long. Say "hold it for ..." or "... in a row"',
    );
  // "Drops less than 5%" is not a drop of 5%.
  if (
    /\b(?:drop|drops|dropped|fall|falls|fell|dip|dips|rise|rises|gain|gains|jump|jumps|move|moves|lose|loses|lost|down|up|climbs?|pumps?|dumps?)(?: (?:by|is|of|it|only))* (?:less than|at most|no more than|not more than|up to|under|<) \d[\d.]* ?%/.test(
      s,
    )
  )
    throw new Unclear('', 'a move of less than that is no rule the lab knows. Say how far it has to go at least, as "falls 5% in a day"');
  if (
    /(?<!\b(?:stop|sl|risk)\b[^.;,|]*)\b(?:less than|at most|no more than|not more than|<) \d[\d.]* ?% (?:above|below|over|under|off|from|higher|lower)\b/.test(
      s,
    )
  )
    throw new Unclear('', 'the lab does not know this kind of nearness. Say "within 2% of the 50 EMA"');
  if (
    /% (?:(?:for|on) )?\d+ (?:day|candle|hour|week)(?: \w+)? ?(?:in a row|straight|running|consecutive|back to back)|% (?:each|every|per) (?:day|candle|hour) for\b/.test(
      s,
    )
  )
    throw new Unclear(
      '',
      'the lab does not know a move of so many percent several times in a row. Say how far over the whole time, as "up 15% in 3 days"',
    );
  // "Hold 3 days, then sell if the RSI is above 50": not before, and only if. Two ways out would be something else.
  const time = TIME_AND_RULE.map((said) => said.exec(s)?.[1]).find((said) => said !== undefined);
  if (time !== undefined)
    guessed(
      new Unclear(
        '',
        'it is not clear whether the time and the rule both have to be so. Say "sell after 3 days, or when the RSI is above 50"',
        { guess: eitherEnds(time, { rules, settings }) },
      ),
    );
  if (
    (/\btrail\w*\b[^.;|]*\b(?:after|once|when|from)\b[^.;|]* % (?:up|down|profit|in profit|gain)\b/.test(s) ||
      // "Trail the stop once it is up 3%"
      /\btrail\w*\b[^.;|]*\b(?:after|once|when)\b(?: [a-z]+){0,4} (?:up|ahead|gains?|gained) (?:by )?\d[\d.]* %(?! (?:in|within|over)\b)/.test(
        s,
      ) ||
      /\b(?:once|when|after|as soon as|at)\b(?: [a-z]+){0,5} \d[\d.]* ?%(?: (?:up|down|profit|in|gain|,|then|i|we|start|starts|begin|a|the|to|use|activate))*(?: \d[\d.]* ?%)? trail/.test(
        s,
      )) &&
    !all.includes('"held":"entry"')
  )
    throw new Unclear('', 'it is not clear from when on the stop follows the price. Say it as "trail by 2% once it is up 5%"');
  // Whoever goes short where the price "falls to" a line, or long where it "fails at" one, does not say from which side it comes.
  if (
    isShort
      ? /\b(?:drops?|falls?|dips?|comes? down)(?: back)?(?: down)? to (?:the |its )?(?:\d+ )?(?:day |hour )?(?:ema|sma|wma|hma|vwap|average)\b/.test(
          s,
        )
      : /\bfails? at\b/.test(s)
  )
    guessed(
      new Unclear('', 'say from which side it comes, as "when it falls below the 50 EMA"', {
        guess: isShort
          ? 'You may mean that the price comes up to that line. Here it sells short once the price has come down to it.'
          : null,
      }),
    );
  if (/\b(?:target|profit|tp)\b[^.;|]* % (?:, )?(?:and )?then (?:i |we )?(?:start )?trail/.test(s))
    throw new Unclear(
      '',
      'it is not clear whether you sell there or only then let the stop follow. Say it as "trail by 3% once it is up 10%"',
    );
  if (/\bcross(?:es|ing|ed)?(?: back)? (?:up(?:wards?)? (?:below|under|beneath)|down(?:wards?)? (?:above|over)) \d/.test(s))
    throw new Unclear('', 'it is not clear which way it crosses');
  // "Buy 3% below the 20 EMA and sell 3% above it": above the line, and not above the entry.
  if (
    settings.takeProfitPercent !== undefined &&
    /\b(?:ema|sma|wma|hma|vwap|average|band|line|high|low)\b[^.;|]*\b(?:sell|exit|out|close|cover|target|profit)\b[^.;|]* % (?:above|over|below|under) (?:it|that|this)\b/.test(
      s,
    )
  )
    throw new Unclear('', 'it is not clear above or below what you want to get out: the line, or the price you bought at');
  if (/\bcrossed\b[^.;,]*\bby\b/.test(s))
    throw new Unclear('crossed by', 'say it the other way round, as "the 50 EMA crosses above the 200 EMA"');
  const frame = settings.interval ?? assumed;
  if (frame !== undefined && frame !== '1d' && /\bdaily (?:candle|chart|coin_|\uE000)|(?:\uE000|coin_)\w+ daily\b/.test(s))
    throw new Unclear('daily', 'it is not clear whether the candles are those of days');
  numbersHeld(s, [JSON.stringify(rules), JSON.stringify(settings), startMoney ?? '', notes.join(' ')].join(' '));
  const times = new Set([...s.matchAll(TIME_THERE)].map(([t]) => t)).size;
  const named = new Set(
    [...s.matchAll(/\b(?:ny|london)_(?:open|close)\b|\b(?:noon|midday|midnight)\b|day (?:morning|afternoon|evening|night)\b/g)].map(
      ([t]) => t,
    ),
  ).size;
  if (times > 0 && momentsIn(rules) > times + named) throw new Unclear('', 'it is not clear which day this time belongs to');
}
export type { Rules };
