/**
 * A sentence that says what to do and leaves something out: "buy btc", "send", "short eth 500". The line at the top opens the form where the rest is
 * typed, with everything that was said already in it. What it didn't say stays empty; nothing is guessed and nothing is sent.
 */
import { coinThere, elsewhereNow } from '../../base/elsewhere.ts';
import { someRead } from '../../base/known.ts';
import { asksWatch, trails } from '../../base/command/newer-lines.ts';
import { EVERY, short as briefly } from '../pay/words.ts';
import { listOf } from '../pay/more-words.ts';
import { add, cmp, isDec, mul, places, toPixel } from '../../base/dec.ts';
import { dealAsked, type Way } from '../../base/command/deal-asked.ts';
import { AT_ONCE, laterIn } from '../../base/command/lines.ts';
import { NEAR, fits, typedOf, whoIn } from '../../base/command/match.ts';
import { plain as bare } from '../../base/command/plain.ts';
import { ordinaryIn } from '../../base/command/everyday.ts';
import { offersToWait, waitsToBreak } from '../../base/command/breakout-words.ts';
import { asksWhichDollars, badNumberIn, numbersIn, priceWord, readsAsDollars, unclearDollars } from '../../base/command/numbers.ts';
import { overTime, spreads } from '../../base/command/over-time.ts';
import { isSale, ownSale, ownThing } from '../../base/command/own-sale.ts';
import { asksAfford, ordinary } from '../../base/command/ordinary.ts';
import { heard } from '../../base/command/heard.ts';
import { inOurWords } from '../../base/command/our-words.ts';
import { ownMoney } from '../../base/command/own-money.ts';
import { marketsOf } from '../../base/command/rows.ts';
import { PAYS_SELF } from '../../base/command/room-names.ts';
import { LADDER } from '../../base/command/several-orders.ts';
import { amountOf, describe } from '../../base/command/words.ts';
import { alsoNow } from '../../base/also.ts';
import { coinAt, doubtsOf, heldWords, holdsNone } from '../../base/also-said.ts';
import { coinsWithStops, heldIn, positionsWithExits, type Held } from '../../base/held.ts';
import { currentStop } from '../../base/held-now.ts';
import { POLITE, readPay } from '../../base/pay-said.ts';
import { metNoun } from '../../base/stop-words.ts';
import { several, shareCovered, unsureSays } from '../../base/cover.ts';
import { withoutForeign } from '../../base/foreign-money.ts';
import { isOld } from '../../base/old.ts';
import { asksMissed, asksNext } from '../../base/command/question-words.ts';
import { manualSays } from '../../base/manual.ts';
import { madeInCents } from '../../base/total.ts';
import type { Dec, Live, Market, Plug, Position } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Activity } from '../../plug/money.ts';
import { sells as canSell, sendable, walletHas } from '../columns/can.ts';
import { isUnread, payFrom, placesOf, staysHome, staysInWallet, unreadHere } from '../columns/can-pay.ts';
import { nameAt } from '../columns/called.tsx';
import { marketsBy } from '../columns/kit.tsx';
import { cash, many, whole } from '../columns/figure.ts';
import { short } from '../columns/outcome.ts';
import { SOME, leftOut } from '../columns/state.tsx';
import { notKnownOf } from '../columns/state-move.tsx';
import { walletSays } from '../from-wallet/words.ts';
import { baseOf, futureOf, idOf, known, marketOf, whereOf, type Page } from '../columns/trail.ts';

export { asksMissed, asksNext };
/** "Am I safe?", "What can hurt me?": what of one's own needs one now. */
export const asksSafe = (text: string): boolean =>
  /\bwhat (can|could|might|would) hurt me\b|\bwhat needs me\b|\bam i (safe|in danger)\b|\b(biggest|worst) (risk|danger)\b/i.test(text);
const exactWords = (x: Dec): string => (isDec(x) ? cash(x, false, places(x)).replace('$', '') : x);
/** The dollars that were typed, to the last digit of them: "$0.001" is no "$0". */
const inSum = (much: Dec): string => (/\.\d\d\d*[1-9]/.test(much) ? `$${exactWords(much)}` : cash(much).replace(/\.00$/, ''));
const words = (t: string): ReadonlySet<string> => new Set(t.split(' '));
const ADDRESS_IN = /\b0x[0-9a-f]{40}\b/i;
/** Said around the name of a thing, never the name itself. */
const AROUND = words(
  'a an the my your our some of for on in at to into from with and or now please worth all half quarter part more less another it its one coin coins token tokens share shares stock stocks price position positions trade trades today usd usdc dollar dollars buck bucks market if when as is s that this',
);
/** In a question these are words, though a coin somewhere is called the same: NEAR, MOVE, SAFE. Whoever means the coin writes it in capitals. */
const SPEECH = words(
  `${[...AROUND].join(' ')} i me we us you am are was were be been do does did have has had get got go goes going gone want would like can could should will may might must yesterday tomorrow tonight week weeks month months year years day days hour hours time times money cash account wallet balance everything anything something nothing portfolio most least much many how what why where which who best worst top big biggest small smallest large largest up down high higher highest low lower lowest rise rises rose risen rising fall falls fell fallen falling drop drops dropped dropping move moves moved moving near nearest safe risk risky open opened close closed hit ring tell stop stops stopped target targets alert alerts order orders fee fees cost costs funding gain gains gained loss losses lose losing lost win wins winning won make makes making made earn earned pay paid pays long longs short shorts buy buying bought sell selling sold send sent sending withdraw deposit deposits add out off not no yes so then than vs versus better worse good bad right wrong still ever never last next new old first two three people person someone somebody them they he she happen happened happens doing left far away crash crashed pump pumped moon dip liquidated liquidation margin leverage profit profits result results rate back here there about over under between compare explain mean means work works ask own hold holding owe owed show give given take taken super magic people just really very only also same each every other markets crypto cryptos metal metals index indices commodity commodities currency currencies company companies gainers losers movers winners winner loser universe should`,
);
/** "Is near up today", "move price": where a name must stand, a word is the name. */
const THERE =
  /^(?:is|how is|hows|how's|what is|what's|whats|why is|did|how did|how does|will|should i (?:buy|sell)) (?:the )?(\S+)(?: (?:up|down|doing|trading|worth|going|do|rise|fall|now|today|moving|at)\b.*)?$|^(\S+) (?:price|today|chart|now)$|\bprice (?:of|for) (\S+)$/i;

/** One thing by one name, though many markets have it: the one that is written so, then the one that trades most. */
function thingOf(plug: Plug, all: readonly Market[], said: string): Asset | null {
  const rows = known(plug.daily?.board?.read())?.rows,
    by = new Map<string, Asset>();
  for (const m of all) {
    const a = known(plug.daily?.asset(m.id).read());
    if (a) by.set(a.id, a);
  }
  const score = (a: Asset): number => (a.symbol.toLowerCase() === said ? 1e15 : 0) + toPixel(rows?.[a.id]?.volume ?? '0');
  return [...by.values()].sort((a, b) => score(b) - score(a))[0] ?? null;
}
const names = new WeakMap<readonly Asset[], ReadonlyMap<string, readonly Asset[]>>();
/** Everything there is by its whole name ("nvidia", "wells fargo"), what trades most first. */
function byName(plug: Plug): ReadonlyMap<string, readonly Asset[]> {
  const all = known(plug.daily?.assets.read());
  if (!all) return new Map();
  let by = names.get(all);
  if (!by) {
    const m = new Map<string, Asset[]>();
    for (const a of all) {
      const k = bare(a.name ?? '').replaceAll(' ', '');
      if (k.length > 3) m.set(k, [...(m.get(k) ?? []), a]);
    }
    names.set(all, (by = m));
  }
  return by;
}
/** The one thing these words name, when they are its name and nothing more: "shiba inu", never "eth funding" or "eth never". */
export function nameAlone(plug: Plug, text: string): Asset | null {
  const [one, second] = namedIn(plug, text),
    said = bare(text).split(' ').filter(Boolean);
  if (!one || second || said.length < 2) return second ? null : (one ?? null);
  const shelf = marketsOf(plug),
    w = said.join('');
  return (thingOf(plug, shelf.calls.get(w) ?? shelf.said.get(w) ?? [], w) ?? byName(plug).get(w)?.[0])?.id === one.id ? one : null;
}
/** "How did my last trade go", without a coin. */
export const LAST_TRADE = /^(what (was|is) |how (was|did) |show( me)? )?(my )?last (closed |ended )?trade( go| do)?$/;
const NAMED = String.raw`([\p{L}\p{N}][\p{L}\p{N}.&'-]*?(?: [\p{L}\p{N}][\p{L}\p{N}.&'-]*?){0,2})`,
  LEAD =
    '^(?:(?:(?:what|how|wie|was) (?:was|is|did|went|war|lief|ist) |(?:show|zeige?)(?: me| mir)? ))?(?:(?:my|the|mein|meinen|der|den) )?',
  NEWEST = '(?:last|latest|newest|most recent|letzte[rn]?|neueste[rn]?) (?:(?:closed|ended|geschlossene[rn]?|beendete[rn]?) )?',
  WENT = '(?: (?:go|went|do|end|gelaufen))?$',
  LAST_IN = [
    new RegExp(`${LEAD}${NEWEST}${NAMED}[ -]trade${WENT}`, 'iu'),
    new RegExp(`${LEAD}${NEWEST}trade (?:in|on|with|of|for|mit|bei|von|auf) (?:the )?${NAMED}${WENT}`, 'iu'),
    new RegExp(`^(?:how (?:did|was|went)|wie (?:lief|war)) (?:my|mein) ${NAMED}[ -]trade${WENT}`, 'iu'),
  ],
  /** "My last trade on Monday" names no coin, however near the name of one is. */
  TIME = /\b(?:\p{L}+day|januar\w*|februar\w*|march|april|june|july|august|(?:septem|octo|novem|decem)ber)\b/iu;
/** "My last SOL trade", "mein letzter SOL-Trade": the coin whose last trade is asked for. Null: that isn't the question, or no coin is named. */
export function lastNamed(plug: Plug, text: string): Asset | null {
  if (!text.trim()) return null;
  const t = text
      .trim()
      .replace(/[’‘`]/g, "'")
      .replace(/\s+/g, ' ')
      .replace(/^(how|what)'s /i, '$1 is ')
      .replace(/[?!.\s]+$/, ''),
    said = LAST_IN.map((re) => re.exec(t)?.[1]).find((x) => x !== undefined);
  if (!said || TIME.test(said)) return null;
  if (said.includes(' ')) return nameAlone(plug, said);
  // A coin that is called like a word is meant where it alone stands in capitals.
  return namedIn(plug, `the ${t === t.toUpperCase() ? said.toLowerCase() : said}`)[0] ?? null;
}
/** "When did I buy SOL": the coin, which way, and Activity's own lists of just that, one for each of its markets. Null: that isn't the question. */
export function dealNamed(plug: Plug, text: string): { asset: Asset; way: Way; lists: readonly Live<Activity>[]; key: string } | null {
  // An empty line names nothing, and every way to write a market isn't worked out for it: it stands on Home from the first picture.
  if (!text.trim()) return null;
  const said = dealAsked(marketsOf(plug), text),
    asset = said && thingOf(plug, said.markets, said.word),
    money = plug.money;
  return asset && money?.activity
    ? {
        asset,
        way: said.way,
        lists: asset.markets.map((market) => money.activity({ what: 'trades', market, text: said.way })),
        key: `${said.way} ${asset.markets.join()}`,
      }
    : null;
}
/** What the first letter needs of every market, worked out before somebody types it. Once is enough for each list of markets. */
export function readsAhead(plug: Plug): void {
  marketsOf(plug);
  lastNamed(plug, 'my last trade');
}
const HOW_THEY_WENT =
  /^(?:how|what)\b.*\bmy\b.*\btrades\b|^(?:how much|what) (?:did|have) (?:i|my)\b.*\b(?:make|made|lose|lost|earn(?:ed)?|gain(?:ed)?)\b/i;
/** "How did my SOL trades go", "What did I lose on SOL": the one coin whose trades are asked for all together. Null: that isn't the question. */
export function tradesNamed(plug: Plug, text: string): Asset | null {
  if (!HOW_THEY_WENT.test(text.trim())) return null;
  const [one, second] = namedIn(plug, text);
  return second ? null : (one ?? null);
}
/** What the beginning of a name can mean, what trades most first: "pen" is Pudgy Penguins or Pendle. */
function begins(plug: Plug, said: string): readonly Asset[] {
  const k = bare(said).replaceAll(' ', ''),
    rows = known(plug.daily?.board?.read())?.rows,
    mine = new Set(someRead(plug.holdings.read()).map((h) => h.asset));
  if (k.length < 2) return [];
  const all = (known(plug.daily?.assets.read()) ?? []).filter((a) =>
      [a.symbol, a.name ?? ''].some((n) => {
        const w = bare(n);
        return w.replaceAll(' ', '').startsWith(k) || (k.length > 2 && w.split(' ').some((x) => x.startsWith(k)));
      }),
    ),
    busy = all.filter((a) => rows?.[a.id]?.counts || mine.has(a.symbol));
  return busy.length ? busy : all;
}
/** The words of a sentence that carry its sense: "tell me a joke" is about a joke. */
export const sense = (text: string): string[] =>
  bare(text)
    .split(' ')
    .filter((w) => w.length > 2 && !SPEECH.has(w));
let last: { text: string; deed: boolean; list: unknown; only: ReadonlySet<string>; found: Asset[] } | null = null;
const NONE: ReadonlySet<string> = new Set();
/** The coins, companies, indices and metals a sentence names, in its order. A slip of one letter counts when nothing else is named. `only`: words that are no coin here. */
export function namedIn(plug: Plug, text: string, deed = false, only = NONE): readonly Asset[] {
  const shelf = marketsOf(plug);
  if (last && last.text === text && last.deed === deed && last.list === shelf && last.only === only) return last.found;
  const loud = new Set((text.match(/\b[A-Z][A-Z0-9]{1,9}\b/g) ?? []).map((w) => w.toLowerCase())),
    all = bare(text).split(' ').filter(Boolean),
    out = new Map<string, Asset>(),
    skip = deed ? AROUND : SPEECH,
    over = (w: string): boolean => only.has(w) || (skip.has(w) && !(loud.has(w) && text !== text.toUpperCase())) || /^\d+[kmx]?$/.test(w);
  for (let i = 0; i < all.length;) {
    let n = Math.min(4, all.length - i);
    for (; n > 0; n--) {
      const part = all.slice(i, i + n),
        w = part.join('');
      if (part.some(over) && !(n > 1 && shelf.said.has(w))) continue;
      const a = thingOf(plug, shelf.calls.get(w) ?? shelf.said.get(w) ?? [], w) ?? byName(plug).get(w)?.[0];
      if (a) {
        out.set(a.id, a);
        break;
      }
    }
    i += Math.max(1, n);
  }
  const there = THERE.exec(text.trim().replace(/[?!.\s]+$/, '')),
    w0 = bare(there?.[1] ?? there?.[2] ?? there?.[3] ?? '');
  if (!out.size && w0 && !AROUND.has(w0)) {
    const a = thingOf(plug, shelf.calls.get(w0) ?? [], w0);
    if (a) out.set(a.id, a);
  }
  if (!out.size) {
    const rows = known(plug.daily?.board?.read())?.rows,
      mine = new Set(someRead(plug.holdings.read()).map((h) => h.asset));
    for (const w of all) {
      if (w.length < 5 || over(w)) continue;
      const t = typedOf(w),
        a = thingOf(
          plug,
          shelf.list
            .filter((x) => {
              const f = fits(t, { whole: x.names.whole, words: [] });
              return f === NEAR || (f !== null && f < 3 && (deed || w.length > 5));
            })
            .map((x) => x.market),
          w,
        );
      if (a && (mine.has(a.symbol) || rows?.[a.id]?.counts)) {
        out.set(a.id, a);
        break;
      }
    }
  }
  last = { text, deed, list: shelf, only, found: [...out.values()] };
  return last.found;
}

export type Deed = 'margin' | 'buy' | 'sell' | 'long' | 'short' | 'close' | 'stop' | 'target' | 'withdraw' | 'send' | 'add' | 'alert';
export interface Opens {
  deed: Deed;
  title: string;
  note: string;
  page: Page;
  /** Whose sign stands before it. */ asset: Asset | null;
  sign: string;
  verb: string;
  /** The sentence can mean several things, and this is one of them. */ which?: true;
  /** An amount was said that this form can't take, and its note says so: it opens and asks for it. */ asks?: true;
  /** The sentence says more than this form holds: another amount or price, or a number of orders. `told`: its words say so. Otherwise nobody would hear of it. */
  leaves?: 'told' | 'untold';
}
const SET = '(?:(?:set|move|change|put|place|add|make|create|raise|lower) )?(?:up )?(?:a |an |my |the )?(?:new )?';
const DEEDS: readonly (readonly [Deed, RegExp])[] = [
  ['close', /^(?:close|exit|get (?:me )?out of)\b/],
  ['sell', /^(?:sell(?: off)?|dump|get rid of|offload|cash out of)\b/],
  ['withdraw', /^(?:withdraw|cash ?out|take (?:my |some )?(?:money|cash|dollars|funds) out|take out)\b/],
  ['add', /^(?:deposit|top ?up|add (?:some |more )?(?:money|funds|cash|dollars|usdc))\b/],
  ['alert', new RegExp(`^${SET}(?:price )?(?:alert|alarm)\\b|^(?:tell|notify|ping|remind|warn|ring|alert) me\\b`)],
  [
    'target',
    new RegExp(
      `^${SET}(?:target|take ?profits?|tp)\\b|^take (?:(?:half|a third|a quarter|part|some|\\d+ ?%) )?(?:of )?(?:the |my )?profits?\\b`,
    ),
  ],
  ['stop', new RegExp(`^${SET}(?:trailing )?(?:stop(?:[- ]?loss)?|sl)\\b|^(?:buy|sell)[- ]stop\\b|^protect\\b`)],
  ['long', /^(?:go )?long\b/],
  ['short', /^(?:go )?short\b/],
  ['send', /^(?:send|pay|transfer|wire)\b/],
  ['buy', /^(?:buy|purchase|invest in|ape(?: into)?|pick up|get)\b/],
];
const NEGATED =
  /^not\b|\b(?:don'?t|doesn'?t|didn'?t|do not|does not|did not|never|won'?t|wouldn'?t|shouldn'?t|can'?t|cannot|not to|no longer)\b/;
/** "Btc stop", "sol buy": the same two words the other way round. Never flip cancellation or negation words into a trade deed. */
const TURNED =
  /^(?:(?:move|set|change|raise|lower|put) )?(?:my |the |a )?(?!my |the |a |set |move |cancel |remove |delete |drop |disable |stop |end |no |not |never |don't )(\S+?)(?:'s)? (long|short|stop|target|alert|buy|sell|close)$/;
/** Said beside a name, and no name: "sell the worst", "long everything 10x limit". */
const BESIDE =
  /^(?:[$\d].*|x|everything|anything|something|them|worst|best|losing|losers?|winning|winners?|red|green|stop|sl|target|tp|limit|leverage|percent|profit|loss|below|above|under|over|about|hits?|reaches|gets|goes|falls?|drops?|rises?|around|near)$/;
/** "Close my account" ends no trade: the line that closes the account answers it. */
const ACCOUNT = /^close (?:my |the |this )?account(?: (?:please|now))*$/;
/** "Pay trading 50" is about a place of their own, and no person. */
const PLACES =
  /^(?:trading|wallet|spending|savings?|vault|pot|safe|exchange|futures|spot|account|desk|bank|card|cash|fees?|everyone|everybody|them|him|her)$/i;
/** Dollars, and the coins that everybody names, also while the list of what is traded isn't there yet. */
const COIN = /^(?:usdc?|usdt|dollars?|eth|ether|ethereum|btc|bitcoin|sol|solana)$/i;
/** "Send eth 0.5" is half a coin, and nobody called eth is paid fifty cents. Whoever means a person of that name writes the @. */
function isCoin(plug: Plug, name: string, words: string): boolean {
  if (words.toLowerCase().includes(`@${name.toLowerCase()}`)) return false;
  const is = (one: string | null | undefined): boolean => one?.toLowerCase() === name.toLowerCase();
  return (
    COIN.test(name) ||
    !!known(plug.daily?.assets.read())?.some((a) => is(a.symbol) || is(a.name)) ||
    !!known(plug.holdings.read())?.some((h) => is(h.asset) || is(h.name))
  );
}
/** A sentence about paying people. An address or a name they gave one stays with the form for addresses. */
function payOf(plug: Plug, words: string): Opens | null {
  if (known(plug.pay?.here.read()) !== true) return null;
  const said = readPay(words.trim().replace(POLITE, ''));
  if (!said || said.names.some((n) => PLACES.test(n))) return null;
  const { way, amount, names, note, every, link, me } = said,
    calls = new Set(someRead(plug.money?.people.read()).flatMap((p) => (p.name ? [p.name.toLowerCase()] : [])));
  if (way === 'pay' && !names.length && !link) return null;
  // A handle is one word. "My wallet", "trading account" or "the landlord" is a place of their own, or somebody whom the form for sending asks about.
  if (way === 'pay' && names.some((n) => /\s/.test(n) || isCoin(plug, n, words))) return null;
  if (way === 'pay' && names.length === 1 && calls.has(names[0]!.toLowerCase())) return null;
  if (names.length > 1 && way === 'pay') return null;
  // "Send agent 47", where somebody saved is called that: the 47 is who, and nobody called agent gets it.
  if (way === 'pay' && amount && !/\d/.test(withoutNames(plug, words))) return null;
  const who = listOf(names.map((n) => `@${n}`)),
    much = amount ? briefly(amount) : null;
  return {
    deed: 'send',
    title:
      way === 'split'
        ? [names.length || !note ? 'Split' : `Split the ${note}:`, much ?? 'a bill', who && `with ${who}`].filter(Boolean).join(' ')
        : way === 'ask'
          ? `Ask ${who} for ${much ?? 'money'}`
          : link
            ? `A link with ${much ?? 'money'} in it`
            : `Pay ${who}${much ? ` ${much}` : ''}${every ? ` ${EVERY[every]}` : ''}`,
    note: way === 'pay' ? 'fills in the form, and pays nothing yet' : 'fills in the form, and asks nobody yet',
    page: {
      k: 'pay',
      way,
      names,
      me,
      link,
      ...(amount ? { amount } : {}),
      ...(note ? { note } : {}),
      ...(every ? { every } : {}),
    },
    asset: null,
    sign: way === 'split' ? 'people' : link ? 'link' : 'person',
    verb: 'Open the form',
  };
}
/**
 * Its form, and what else could be meant. An empty list: the sentence isn't one of these. A name that only begins several ("pen"), or that two things
 * carry at different prices, isn't guessed: each of them stands there, and he picks.
 */
export function formsOf(plug: Plug, typed: string): readonly Opens[] {
  const words = heard(typed);
  // "Tell me when ETH's RSI is below 30" is no alert at a price of 30, and "trail eth 2%" no stop at 2.
  const { calls, said } = marketsOf(plug),
    own = ownSale(words, (w) => !!(calls.get(w) ?? said.get(w))?.length);
  if (
    ((spreads({ plug }) || own) && overTime(inOurWords(words))) ||
    asksWatch(words) ||
    (trails(words) && known(plug.trails?.read()) === true)
  )
    return [];
  // "Sell my long" is no coin, and a risk is no size of a sale: the line says what it can be.
  if (/^(?:please )?(?:close|exit|get out of) (?:my |the )(?:longs?|shorts?)$/i.test(words.trim())) return [];
  if ((ownThing(words) ?? { is: 'coin' }).is !== 'coin' || (isSale(words) && /\brisk\w*\b/i.test(words))) return [];
  // The line says that there are none. "Longs" is no market to look for.
  if (
    /^(?:close|exit) (?:all |every )?(?:of )?(?:my |the )?(?:longs|shorts)\b/i.test(words.trim()) &&
    !known(plug.positions.read())?.length
  )
    return [];
  if (unclearDollars(words)) return [];
  // "Can I afford a 5000 btc long" is that trade, and its line asks what is missing.
  if (asksAfford(words) && ordinary(words, (w) => calls.has(w) || said.has(w))) return [];
  // No form that looks for somebody called "myself", unless they saved one under that name.
  if (PAYS_SELF.test(words.trim()) && !known(plug.money?.people.read())?.some((p) => /^(?:me|myself)$/i.test(p.name?.trim() ?? '')))
    return [];
  // "Buy 200 of bitcoin and sell if it falls 3%": the line carries where it ends or asks for it, and a form would leave that out.
  if (LEAVES.test(words) && ordinary(words, (w) => calls.has(w) || said.has(w))) return [];
  // Who sells what is theirs is never offered more of a short, nor to buy one back: the line says that they have a short there.
  const shorted = (x: Asset | null): boolean =>
      !!x && !!known(plug.positions.read())?.some((p) => p.side === 'short' && marketsBy(plug).get(p.market)?.base === x.symbol),
    // "Sell at a counter" is a page of the manual, and "counter" no coin to look for.
    page = manualSays(words),
    all = formsIn(plug, words).filter(
      (f) =>
        f.leaves !== 'untold' &&
        // "Sell my eth stop entry 1450" waits for a price, and a form would take that price for an amount.
        !((f.page.k === 'swap' || f.page.k === 'trade') && !f.leaves && waitsToBreak(words)) &&
        !(page && f.sign === 'find') &&
        (!own || (f.deed !== 'short' && !(f.deed === 'close' && shorted(f.asset)))),
    );
  // No form fills in one dollar for "1.000" where a thousand may be meant: the line itself asks which.
  return all.length && readsAsDollars(words, (line) => formsIn(plug, line).map(({ page }) => dollarsIn(page))) ? [] : all;
}
const LEAVES = /\b(?:if|when|once|and|then|but)\b.*\b(?:sell|close|exit|cut|out|stop)\b/i;
/** The dollars a form is filled in with. Null: none, or its amount counts coins. */
function dollarsIn(page: Page): string | null {
  if (page.k === 'pay' || page.k === 'trade' || page.k === 'margin' || page.k === 'shift') return page.amount ?? null;
  if (page.k === 'people' || page.k === 'send') return !page.asset || page.asset === 'USDC' ? (page.amount ?? null) : null;
  // Its own field counts a bare number in dollars where something is bought, and in coins where it is sold.
  return page.k === 'swap' && (page.way === 'buy' || page.amount?.startsWith('$')) ? (page.amount?.replace('$', '') ?? null) : null;
}
function formsIn(plug: Plug, words: string): readonly Opens[] {
  const paid = payOf(plug, words);
  if (paid) return [paid];
  const typed = inOurWords(ownMoney(words));
  // The line reads a sentence first, so that "buy 500, no wait, 300 of eth" is 300 here as well. What was taken back, or can mean two things, opens nothing.
  // Read grouped amounts before the spoken reader can turn the decimal comma in "1.000,50" into a second point.
  const line = plug.say?.(numbersIn(typed), null, { owns: true }),
    meant = line?.meant;
  if (meant === null || line?.problems.some((p) => asksWhichDollars(p.words))) return [];
  // Several orders over a range of prices: a form holds one, and would leave the others and both prices out.
  if (LADDER.test((meant ?? typed).trim())) return [];
  // As it was typed: its capitals are what tells a typing mistake.
  const text = meant ?? typed,
    shelf = marketsOf(plug),
    only = ordinaryIn(text, (w) => shelf.calls.has(w) || shelf.said.has(w)),
    to = ADDRESS_IN.exec(text)?.[0] ?? null,
    low = numbersIn(to ? text.replace(to, ' ') : text)
      .trim()
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/[.!?]+$/, ''),
    spoken = low.replace(POLITE, '');
  if (NEGATED.test(spoken) || badNumberIn(spoken)) return [];
  const t = spoken.replace(TURNED, '$2 $1'),
    behind = marginOf(plug, t);
  if (behind) return [behind];
  if (ACCOUNT.test(t)) return [];
  const hit = DEEDS.find(([, re]) => re.test(t));
  if (!hit) return [];
  // A named source belongs to the command. Neither the address form nor its recipient picker can carry it.
  if ((hit[0] === 'send' || hit[0] === 'withdraw' || hit[0] === 'add') && /\b(?:from|out of)\b/i.test(typed)) return [];
  // Never turn a withdrawal with a stray address into a transfer to the person's own wallet.
  if (
    hit[0] === 'withdraw' &&
    /\b0x/i.test(text) &&
    (!to || !/\b(?:to|into)\s+0x[0-9a-f]{40}[.!?]?\s*$/i.test(text) || /\b0x/i.test(text.replace(to, '')))
  )
    return [];
  const [said, re] = hit,
    // "Withdraw 50 to 0x…" goes to whoever has that address.
    deed = to && said === 'withdraw' ? 'send' : said,
    later = /^(?:buy|sell|long|short|close|stop|target)$/.test(deed) ? laterIn(t) : [],
    rest = later
      .reduce((left, one) => left.replace(one.text, ' '), t)
      .replace(re, '')
      // "A few hundred" is no amount: the form asks for it.
      .replace(/\b(?:an? )?(?:few|couple|several)(?: of)? \$?(?:\d+(?:\.\d+)?k?|hundred|thousand|grand)\b/g, ' ')
      // "Buy eth near 1400" says a price, where NEAR isn't the coin that is meant.
      .replace(/\bnear (?=\$?\d)/g, only.has('near') && /^(?:buy|sell|long|short)$/.test(deed) ? 'at ' : '$&')
      .replace(/\s+/g, ' ')
      .trim(),
    // "100 eur of bitcoin" is about Bitcoin, and "500 eur" alone may mean the euro's own market. The sentence itself stays as it was said.
    named = namedIn(plug, withoutForeign(rest), true, only),
    [first = null, second] = named.length ? named : namedIn(plug, rest, true, only),
    lost = first
      ? ''
      : rest
          .split(' ')
          .filter((w) => w && !AROUND.has(w) && !BESIDE.test(w) && !only.has(w))
          .join(' ');
  // "Buy 500, 300 of eth", "buy btc and eth 500": a form that took the first of the two would be a guess. And "but not now" is no order for now.
  if (
    /^(?:buy|sell|long|short)$/.test(deed) &&
    line?.problems.some(
      ({ words }) =>
        /^(?:Two (?:leverages|sides):|A line with “)/.test(words) ||
        // "Ape into eth" names one coin, though APE is one too.
        (words.startsWith('Two markets:') && !!second) ||
        (words.startsWith('Two sizes:') && !TO_PRICE.test(rest)),
    )
  )
    return [];
  // "Get" alone is said of many things; "get me out of everything" only of his trades.
  if (later.length && (first || deed !== 'buy' || !t.startsWith('get'))) {
    const ends = /^(?:sell|close|stop|target)$/.test(deed);
    return [
      {
        deed,
        title: AT_ONCE.title,
        note: AT_ONCE.note(later),
        page: first ? { k: 'coin', id: first.id } : { k: ends ? 'trades' : 'markets' },
        asset: first,
        sign: 'go',
        verb: first ? `Open ${first.name ?? first.symbol}` : ends ? 'Open your trades' : 'Open Markets',
      },
    ];
  }
  // "Sell eth stop 1500": where the reader asks whether the stop of an open trade is meant, that stop is the form, and none that sells or buys.
  if (first && /^(buy|sell|close)$/.test(deed) && EXIT_IN.test(rest)) {
    const { draft, problems, next } = plug.say(t, null),
      [, exit, at] = (!draft && next.length === 1 && /^\S+ (stop|target) (\S+)$/.exec(next[0]!)) || [];
    if (exit && at) return opens(plug, next[0]!, exit as Deed, at, first, '').map((o) => ({ ...o, note: problems[0]?.words ?? o.note }));
  }
  const all =
    /^(send|withdraw|add)$/.test(deed) || t.startsWith('get ')
      ? []
      : first
        ? whereOf(plug, first)
          ? (byName(plug).get(bare(first.name ?? '').replaceAll(' ', '')) ?? [])
          : []
        : lost && !/^(out|all)$/.test(lost)
          ? begins(plug, lost)
          : [];
  const holds = new Set(someRead(plug.holdings.read()).map((h) => h.asset)),
    open = new Set(someRead(plug.positions.read()).map((p) => idOf(plug, p.market))),
    ends = /^(sell|close|stop|target)$/.test(deed),
    his = ends ? all.filter((x) => open.has(x.id) || (deed === 'sell' && holds.has(x.symbol))) : [],
    // With nothing of it there is nothing to choose between: one line says so, however many markets carry the name.
    could = his.length ? his : ends && first ? [first] : all;
  return could.length > 1
    ? could
        .slice(0, 5)
        .flatMap((x) => opens(plug, t, deed, rest, x, '', to).slice(0, 1))
        .map((o) => ({ ...o, which: true as const }))
    : opens(plug, t, deed, rest, could[0] ?? first, could.length ? '' : lost, to);
}
const EXIT_IN = /\b(?:stop|stop-?loss|sl|target|tp|take ?profit)\b/;
const TOPS = /\btop(?:s|ping)?[- ]?(?:\S+ )??(?:itself )?ups?\b|\btop-?ups?\b/;
const ITSELF = /\bauto(?:matic(?:ally)?)?\b|\b(?:by|on) (?:itself|its own)\b|\bitself\b/;
const ENDED = /^(?:stop|end|cancel|disable|remove|no(?: more)?(?! than\b)|(?:switch|turn) off)\b|\b(?:switch|turn)\b.*\boff\b|\boff$/;
/** Every form uses the command reader’s decimal grammar, including a trailing “k”. */
const amountIn = (digits: string, k: string | undefined): Dec | null => amountOf(digits + (k ?? ''));
/** "Eth margin", "auto top up eth": the money behind a trade that is open. It goes in by hand only. Null: the sentence is about something else. */
function marginOf(plug: Plug, t: string): Opens | null {
  const self = TOPS.test(t) && (ITSELF.test(t) || ENDED.test(t)),
    auto = /\bmargin\b/.test(t) && ITSELF.test(t);
  if (!self && !auto && !/^(?:(?:the )?margin (?:of|on|behind|in)\b.*|\S+ margin)$/.test(t)) return null;
  // Every word that says what to do goes, and the name stays: "stop topping sol up".
  const said = t.replace(/\btop-?ups?\b|\b(?:top(?:s|ping)?|ups?|let|auto|itself|own|margin|adds?|max|most|left)\b/g, ' '),
    a = namedIn(plug, said, true)[0] ?? null,
    p = a ? someRead(plug.positions.read()).find((x) => a.markets.includes(x.market)) : undefined;
  if (!a || !p) return null;
  return {
    deed: 'margin',
    asset: a,
    sign: 'go',
    title: `The margin of your ${a.name ?? a.symbol} ${p.side}`,
    note: 'put more in, or take some out',
    page: { k: 'margin', id: a.id, market: p.market },
    verb: 'Change it',
  };
}
/** Before a number they say what it is: a price, a multiple, a loss. Then it isn't what the trade is worth. */
const NAMES = /^(?:at|@|limit|entry|stop|stop-?loss|loss|sl|target|profit|tp|lev|leverage|x|risk)$/;
/** "Sol 1500 3x at 55": from the first word that says something about the trade. */
function saidOf(rest: string): string {
  const all = rest.split(/\s+/),
    n = all.findIndex((w, i) => /^[$@x]?\d/.test(w) || (NAMES.test(w) && all.slice(i + 1, i + 3).some((x) => /^[$@x]?\d/.test(x))));
  return n < 0 ? '' : all.slice(n).join(' ');
}
/** The engine asks "dollars or coins?" of a number that stands alone. This form counts in dollars, and its line says so before Enter. */
function inDollars(said: string): string | null {
  const all = said.split(' '),
    n = all.findIndex(
      (w, i) => /^\d+(?:\.\d+)?k?$/.test(w) && !NAMES.test(all[i - 1] ?? '') && !/^(?:x|%|percent|times)$/.test(all[i + 1] ?? ''),
    );
  return n < 0 ? null : all.map((w, i) => (i === n ? `$${w}` : w)).join(' ');
}
const STOP_SAID = /\b(?:stop(?:[- ]?loss)?|sl)\b(?:\s+(?:at|to|is))?(?:\s*\$?\d[\d.]*k?\s*%?)?/g,
  TARGET_SAID = /\b(?:target|tp|take[- ]?profit)\b(?:\s+(?:at|to|is))?(?:\s*\$?\d[\d.]*(?:k|r)?\s*%?)?/g;
/** What may stand beside a trade's name when all of it, or half, ends at the price there is now. Any other word is an amount, a price or a condition. */
const ENDS = words(
  'a an the my our your of in on out it its this that them these those one ones please now half all whole entire everything position positions trade trades long longs short shorts perp worst best losing loser losers winning winner winners red green',
);
/** Closing never does more than that, so whoever says it asks for nothing else. */
const ONLY = /\breduce[- ]?only\b/g;
/** "500 of sol at 55", "when it falls to 55": the number after these words is a price, never how much. */
const TO_PRICE =
    /(?:\b(at|limit|under|below|over|above|hits?|reaches|(?:gets|goes|falls|drops|dips|rises|climbs|is)(?: (?:back|up|down))?)|(@))(?: (?:at|or|to|below|above|under|over|around|about))*\s*\$?\s*(\d+(?:\.\d+)?)(k)?(?![\d.]*\s*(?:%|percent|x\b))/,
  TO_PRICES = new RegExp(TO_PRICE.source, 'g');
/** A sentence about a coin with its price taken out of it: what is left says how much. `meets`: it isn't named as the price of the order, but as one the market has to come to. */
function priceIn(rest: string): { at: string | null; meets: boolean; left: string } {
  const hit = TO_PRICE.exec(rest);
  if (!hit) return { at: null, meets: false, left: rest };
  return {
    at: amountIn(hit[3]!, hit[4]),
    meets: !hit[2] && !/^(?:at|limit)$/.test(hit[1] ?? ''),
    left: `${rest.slice(0, hit.index)} ${rest.slice(hit.index + hit[0].length)}`.trim(),
  };
}
/** "In 3 steps", "half at 59", "three times": several orders, where a form holds one. */
const SEVERAL =
  /^(?:steps?|parts?|pieces?|tranches?|rungs?|orders?|buys?|bids?|entries|limits|times|twice|thrice|each|halves|thirds?|quarters|split|spread|scaled?|layer(?:s|ed)?|ladder(?:s|ed)?|grid|dca|between)$/;
/** What is left of a sentence once its price is out of it has one number, which says how much. Another one, or a word for several orders, has no place in the form. */
const saysMore = (x: Asset, left: string, first: RegExpExecArray | null): boolean =>
  (!!first && /\d/.test(left.slice(0, first.index) + left.slice(first.index + first[0].length))) ||
  left.split(/[\s,;]+/).some((w) => SEVERAL.test(w) && !callsIt(x, w));
const IN_DOLLARS = 'Amounts and prices here are in dollars. Fill them in again.';
/** "100 euros of bitcoin" is no $100, and "0.5 btc at 70000 euros" no sale at once: with other money in it, a form takes no amount and no price from a sentence, and says so. Of the euro's own market, "500 eur" is a size. */
const amountsOf = (x: Asset, rest: string): string => (withoutForeign(`1 ${x.symbol}`) ? withoutForeign(rest) : rest);
const callsIt = (a: Asset | null, w: string): boolean => !!a && [a.symbol, ...(a.name ?? '').split(' ')].some((n) => n.toLowerCase() === w);
/** The price of a stop, a target or an alert. "On 20 link" or "half" is no price, and "5%" none either: then the form asks. */
function aimIn(rest: string, a: Asset | null, whole: string): { at: string | null; part: boolean } {
  const all = rest.split(/\s+/),
    { price, amounts } = priceWord(all, (w) => callsIt(a, w)),
    n = price === null ? null : /^\$?(\d+(?:\.\d+)?)(k)?$/.exec(all[price]!);
  return {
    at: n ? amountIn(n[1]!, n[2]) : null,
    part: amounts.length > 0 || /\b(?:half|third|quarter|part)\b|\d ?%.* profits?\b/.test(whole),
  };
}
/** The first number of some words, and what it counts. "5%" is no price and no amount: then the form asks. */
function numberIn(said: string, a: Asset | null): { n: RegExpExecArray | null; sum: string | null; coins: boolean } {
  const n = /(\$)?\s*(\d+(?:\.\d+)?)(k)?\s*(\$|usdc?|dollars?|bucks|[a-z]+)?/.exec(said);
  return {
    n,
    sum: n && !/\d\s*(%|percent)/.test(said) ? amountIn(n[2]!, n[3]) : null,
    coins: !!n && !n[1] && !!n[4] && callsIt(a, n[4]),
  };
}
/** A word somebody is called by: "@ben", "trader_783165a38938", "783_ben". "Usd100", "5k" and "20usdc" are sums. */
const isCalled = (w: string): boolean =>
  /^@./.test(w) ||
  (/^(?=.*\d)(?=.*[\p{L}_])[\p{L}\p{N}_.'’-]+$/u.test(w) && !/^(?:(?:usdc?|usdt)\d[\d.]*k?|\d+(?:\.\d+)?\p{L}*[.'’-]*)$/iu.test(w));
/** What is said of a payment without whom it names: the digits in "@trader_783165a38938", or in the "Agent 47" somebody saved, say who and never how much. */
function withoutNames(plug: Plug, said: string): string {
  let left = said.split(/\s+/);
  const saved = (known(plug.money?.people.read()) ?? [])
    .map((p) => bare(p.name ?? ''))
    .filter((name) => /\d/.test(name) && /\p{L}/u.test(name))
    .sort((x, y) => y.length - x.length);
  for (const name of saved)
    for (let from = 0; from < left.length; from++)
      for (let to = left.length; to > from; to--)
        if (bare(left.slice(from, to).join(' ')) === name) left = [...left.slice(0, from), ...left.slice(to)];
  return left.filter((w) => !isCalled(w.replace(/^[("'“]+|[)"'”,;:]+$/g, ''))).join(' ');
}
/** What the reader says of an exit where only its price was left out: the form asks for that itself. */
export const PRICE_LEFT = /^Enter a (?:stop|take profit) price/;
function standing(p: Held, what: 'stop' | 'target'): string {
  const c = what === 'stop' ? currentStop(p) : null;
  const word = metNoun(what, p.coin ? 'coin' : p.side);
  if (c?.is === 'fired' || (what === 'target' && p.targetFired)) return `Its ${word} fired and is still filling.`;
  const last = p[what];
  if (p.read !== 'known')
    return p.read === 'old' && last
      ? `Its ${word} can’t be read right now. Last at ${exactWords(last.trigger)}.`
      : `Its ${word} can’t be read right now, so it may have one.`;
  if (c?.is === 'late') return `It would be liquidated before its ${word}.`;
  const exit = p[what];
  if (!exit) return what === 'stop' ? 'It has none: all of it can go.' : 'It has none yet.';
  const part = c?.is === 'part' ? ` for ${shareCovered(c, p.size)} of it` : c?.is === 'unsure' ? `, but ${unsureSays(c, word)}` : '';
  return several(p, what)
    ? `Several prices${part}, first at ${exactWords(exit.trigger)}.`
    : `It stands at ${exactWords(exit.trigger)}${part}.`;
}
/** `lost`: what was asked for by a name nobody here has. `to`: the address that was typed. */
function opens(plug: Plug, t: string, deed: Deed, rest: string, a: Asset | null, lost: string, to: string | null = null): readonly Opens[] {
  const bad = /\b(worst|losing|losers?|red)\b/.test(rest),
    fine = /\b(best|winning|winners?|green)\b/.test(rest),
    positions = [...(positionsWithExits(plug.positions.read()) ?? [])]
      .filter((p) => (bad ? Number(p.profit) < 0 : fine ? Number(p.profit) > 0 : true))
      .sort((x, y) =>
        bad ? Number(x.profit) - Number(y.profit) : fine ? Number(y.profit) - Number(x.profit) : Number(y.value) - Number(x.value),
      ),
    holdings = (known(plug.holdings.read()) ?? []).filter((h) => h.asset !== 'USDC' && cmp(h.amount, '0') > 0);
  const nameOf = (x: Asset): string => {
      const at = whereOf(plug, x);
      return `${x.name ?? x.symbol}${at ? ` on ${at}` : ''}`;
    },
    thing = (id: string): Asset | null => known(plug.daily?.asset(id).read()),
    at = (x: Asset): Position | undefined => positions.find((p) => x.markets.includes(p.market)),
    has = (x: Asset): Dec => holdings.filter((h) => h.asset === x.symbol).reduce<Dec>((n, h) => add(n, h.amount), '0');
  const { n, sum, coins } = numberIn(/^(?:send|withdraw|add)$/.test(deed) ? withoutForeign(withoutNames(plug, rest)) : rest, a),
    aim = aimIn(rest, a, t);
  /** What may stand as the amount of money that moves: "0.5 btc" is no 0.5 dollars, and "$50 of btc" no 50 btc. Otherwise it stays open. */
  const goes = (asset: string | undefined): string | null =>
      !n
        ? null
        : asset && asset !== 'USDC'
          ? !n[1] && n[4] === asset.toLowerCase()
            ? sum
            : null
          : (!a || a.symbol === 'USDC') && (!!n[1] || !n[4] || AROUND.has(n[4]))
            ? sum
            : null,
    out = goes(undefined);
  const mayGo = sendable(plug);
  // While his trades or his coins aren't read, nobody says that he has none.
  const blind =
    /^(sell|close|stop|target)$/.test(deed) && !known(plug.positions.read())
      ? 'trades'
      : deed === 'sell' && !known(plug.holdings.read())
        ? 'coins'
        : null;
  // Signed out there is nothing to wait for: the line itself offers the way in.
  if (blind && known(plug.who.read())?.as === 'visitor') return [];
  if (blind)
    return [
      {
        deed,
        title: `Your ${blind} can’t be read right now`,
        note: 'Try again in a moment.',
        page: a ? { k: 'coin', id: a.id } : { k: 'next' },
        asset: a,
        sign: 'go',
        verb: a ? `Open ${nameOf(a)}` : 'Upcoming',
      },
    ];
  const of = (d: Deed, x: Asset | null, title: string, note: string, page: Page, verb: string, sign = 'go'): Opens => ({
    deed: d,
    title,
    note,
    page,
    asset: x,
    sign,
    verb,
  });
  // Nobody guesses another coin for a name that isn't known here.
  if (!a && lost && !/^(send|withdraw|add)$/.test(deed) && !t.startsWith('get'))
    return deed === 'stop' || deed === 'target' || (deed === 'alert' && !/\d/.test(rest))
      ? []
      : [
          of(
            deed,
            null,
            `I don’t know “${lost}”`,
            'Look for it in Markets, or type it another way.',
            { k: 'markets' },
            'Open Markets',
            'find',
          ),
        ];
  const trade = (x: Asset, side: 'long' | 'short', note: string): Opens => {
    const market = futureOf(plug, x);
    if (!market)
      return of(
        side,
        x,
        `Nobody can go ${side} on ${nameOf(x)} here`,
        `It has no futures market.${x.own ? ' You can buy it and own it.' : ''}`,
        { k: 'coin', id: x.id },
        `Open ${nameOf(x)}`,
      );
    // The engine reads what was said of it; without a stop in the sentence the form asks for one.
    const mine = amountsOf(x, rest),
      foreign = mine !== rest,
      typed = saidOf(mine),
      name = whereOf(plug, x) ? market : x.symbol.toLowerCase(),
      say = (words: string) => plug.say(`${side} ${name} ${words}${/\b(stop|sl)\b/.test(words) ? '' : ' no stop'}`, null),
      read = (words: string) => {
        const { draft } = say(words);
        return draft?.do === 'open' ? draft : null;
      },
      // "Short 5 ant stop 40": what is wrong with the stop or the target is said, and the form keeps the rest without it.
      wrong = typed
        ? say(typed).problems.find((p) => p.weight === 'stops' && !p.reading && (p.field === 'stop' || p.field === 'target'))
        : undefined,
      said = wrong
        ? typed
            .replace(wrong.field === 'stop' ? STOP_SAID : TARGET_SAID, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        : typed,
      dollars = coins ? null : inDollars(said),
      d = said ? (read(said) ?? (dollars ? read(dollars) : null)) : null,
      // No amount yet: the rest is read beside one that isn't shown.
      more = d ?? (said && !dollars && !coins && !said.includes('$') ? read(`$100 ${said}`) : null),
      worth = /\$\s?(\d+(?:\.\d+)?)(k)?/.exec(dollars ?? said),
      amount = foreign
        ? null
        : d
          ? d.size.in === 'quote'
            ? d.size.amount
            : plug.preview(d).value
          : worth && !coins
            ? amountIn(worth[1]!, worth[2])
            : null,
      at = !foreign && more?.kind === 'limit' ? more.price : null,
      stop = more && more.stop !== 'none' ? more.stop : null;
    const form = of(
      side,
      x,
      [
        `${side === 'long' ? 'Long' : 'Short'} ${nameOf(x)}`,
        // Dollars as they were typed; what a number of coins is worth is worked out, and stands in cents.
        ...(amount ? [d && d.size.in !== 'quote' ? cash(amount).replace(/\.00$/, '') : inSum(amount)] : []),
        ...(more?.leverage ? [`${more.leverage}×`] : []),
        ...(at ? [`at ${exactWords(at)}`] : []),
        ...(stop ? [`stop ${exactWords(stop)}`] : []),
      ].join(', '),
      // Never a part dropped without a word: the form would go on with its own leverage, and at once.
      wrong
        ? wrong.words
        : said && !more
          ? 'I can’t read all of that. Check every field before you go on.'
          : amount && !stop
            ? `${note} Say where it stops.`
            : note,
      {
        k: 'trade',
        id: x.id,
        market,
        side,
        ...(amount ? { amount } : {}),
        ...(more?.leverage ? { lever: Number(more.leverage) } : {}),
        ...(at ? { at } : {}),
        ...(stop ? { stop } : {}),
        ...(more && more.target !== 'none' ? { target: more.target } : {}),
      },
      amount ? 'Go on' : 'Say how much',
    );
    if (foreign) return { ...form, note: IN_DOLLARS, asks: true };
    // "Long sol $500 at 61", with the price at 60: the line asks whether to wait or go in now, and a form would leave that price out.
    const asksWhen = [said, dollars].some((one) => {
      const read = one ? say(one) : null;
      return !!read && !read.draft && offersToWait(read.next);
    });
    return asksWhen ? { ...form, leaves: 'untold' } : form;
  };
  /** A coin of his own, or one he wants to own: how much, and the price it waits for. */
  const swap = (x: Asset, way: 'buy' | 'sell', note: string): Opens => {
    // The price of a stop is no price to buy at: "500 of eth with a stop at 1400". Whoever sells with a target waits for that price.
    const mine = amountsOf(x, rest),
      foreign = mine !== rest,
      said = priceIn(way === 'buy' ? mine.replace(STOP_SAID, ' ').replace(TARGET_SAID, ' ') : mine),
      secondPrice = TO_PRICE.test(said.left),
      cleanLeft = (secondPrice ? said.left.replace(TO_PRICES, ' ') : said.left)
        .replace(STOP_SAID, ' ')
        .replace(TARGET_SAID, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
      { n: first, sum: much, coins: counts } = numberIn(cleanLeft, a),
      mark = x.own ? known(plug.quotes.read())?.[x.own]?.mark : null,
      // "Buy it when it rises to 60" is an order that chases the price. For a coin there is none, and one at 60 would buy at once.
      chases = !secondPrice && said.meets && !!mark && !!said.at && cmp(mark, '0') > 0 && cmp(said.at, mark) === (way === 'buy' ? 1 : -1),
      price = foreign || secondPrice || chases ? null : said.at,
      dollars = !counts && (way === 'buy' || !!first?.[1] || /^(?:\$|usdc?|dollars?|bucks)$/.test(first?.[4] ?? '')),
      exits = [...(rest.match(STOP_SAID) ? ['stop'] : []), ...(rest.match(TARGET_SAID) ? ['target'] : [])].join(' and the '),
      lies = holdings.filter((h) => h.asset === x.symbol && h.where === 'trading').reduce<Dec>((all, h) => add(all, h.amount), '0'),
      part = way === 'sell' && price && !/\d/.test(cleanLeft) ? (half ? '0.5' : /\ball\b/.test(cleanLeft) ? '1' : null) : null,
      amount =
        !foreign && much && (way === 'buy' || x === a)
          ? way === 'buy'
            ? `${much}${dollars ? '' : ` ${x.symbol.toLowerCase()}`}`
            : `${dollars ? '$' : ''}${much}`
          : part && cmp(lies, '0') > 0
            ? mul(lies, part, 'floor')
            : null;
    const form = of(
      deed,
      x,
      [
        `${way === 'buy' ? 'Buy' : 'Sell'} ${nameOf(x)}`,
        ...(amount ? [dollars && much ? inSum(much) : `${exactWords(much ?? amount)} ${x.symbol}`] : []),
        ...(price ? [`at ${exactWords(price)}`] : []),
        // Never left out without a word: the title is what everybody reads.
        ...(way === 'buy' && exits ? [`without the ${exits}`] : []),
      ].join(', '),
      secondPrice
        ? 'I can’t read all of that. Check every field before you go on.'
        : chases
          ? `A coin can only wait for a ${way === 'buy' ? 'lower' : 'higher'} price than now.`
          : EXIT_IN.test(rest)
            ? 'Stop loss and take profit can be set once you own the coin. They’re left out here.'
            : note,
      { k: 'swap', id: x.id, way, ...(amount ? { amount } : {}), ...(price ? { at: price } : {}) },
      amount ? 'Go on' : 'Say how much',
    );
    if (foreign) return { ...form, note: IN_DOLLARS, asks: true };
    if (secondPrice || chases) return { ...form, leaves: 'told' };
    return saysMore(x, cleanLeft, first) ? { ...form, leaves: 'untold' } : form;
  };
  const eachTrade = (d: Deed, make: (p: Position, x: Asset) => Opens): Opens[] =>
    positions
      .slice(0, 6)
      .flatMap((p) => {
        const x = thing(idOf(plug, p.market));
        return x ? [make(p, x)] : [];
      })
      .map((o) => ({ ...o, deed: d }));
  /** Said of the coin and not of one exchange: `formsOf` looked at every market that carries the name. */
  const none = (x: Asset, note: string): Opens[] => {
    const also = alsoNow(plug.also?.read()),
      coin = coinAt(x),
      name = x.name ?? x.symbol,
      [title, more] = isOld(plug.positions)
        ? [`Checking what is open in ${name}`, 'It is being read again at this moment.']
        : holdsNone(also, coin)
          ? [`You have no open trade in ${name}`, note]
          : [`You have no open trade of your own in ${name}`, [...heldWords(also, coin), ...doubtsOf(also)].join(' ')];
    return [of(deed, x, title, more, { k: 'coin', id: x.id }, `Open ${nameOf(x)}`)];
  };
  /** Where a place that could hold this coin wasn't read, nobody says that they have none of it. */
  const unknown = (x: Asset): Opens =>
    of(
      deed,
      x,
      `Your ${x.name ?? x.symbol} balance is unknown right now`,
      `${leftOut(unreadHere(plug, x.symbol))} Try again in a moment.`,
      { k: 'coin', id: x.id },
      `Open ${nameOf(x)}`,
    );
  const stands = (p: Position): string =>
      `${p.side === 'long' ? 'Long' : 'Short'} ${p.leverage}×, ${whole(p.value)}, ${cash(madeInCents(p), true)} now.`,
    /** Who says half is never offered all of it first. */ half = /\bhalf\b/.test(rest);
  /**
   * The review of a trade that ends holds back nothing: one press, and it goes at the price there is. So it opens only for a sentence that says no more
   * than that. With more in it (how much, at which price, when) it is what the engine reads of it, or nothing to press at all.
   */
  const ending = (p: Position | null, plainly: () => Opens[]): Opens[] => {
    const flat = (w: string): string => bare(w).replaceAll(' ', ''),
      called = (w: string): boolean =>
        flat(w)
          ? !!a &&
            !/\d/.test(w) &&
            ([a.symbol, ...(a.name ?? '').split(' ')].some((n) => flat(n).startsWith(flat(w))) ||
              namedIn(plug, w, true).some((x) => x.symbol === a.symbol))
          : /^[-–,;:.!?'"()]+$/.test(w),
      more = rest
        .replace(ONLY, ' ')
        .replace(/\bat (?:the )?market(?: price)?\b/g, ' ')
        .split(/\s+/)
        .filter((w) => w && !ENDS.has(w) && !called(w)),
      turned = !!p && new RegExp(`\\b${p.side === 'long' ? 'shorts?' : 'longs?'}\\b`).test(rest);
    if (!more.length && !turned) return plainly();
    const { draft, problems } = plug.say(t.replace(ONLY, ' ').replace(/\s+/g, ' ').trim(), null);
    if (p && a && draft?.do === 'close' && draft.market === p.market) {
      const { title, note } = describe(draft, marketsBy(plug), () => baseOf(plug, p.market));
      return [of('close', a, `${title}, ${note}`, stands(p), { k: 'sure', draft }, 'Review')];
    }
    const why = problems.find((x) => x.weight === 'stops')?.words;
    return [
      of(
        'close',
        a,
        'I can’t read all of that',
        `${why ? `${why} ` : ''}Nothing is closed.`,
        a ? { k: 'coin', id: a.id } : { k: 'trades' },
        a ? `Open ${nameOf(a)}` : 'Open your trades',
      ),
    ];
  };
  switch (deed) {
    // `marginOf` answered that one already.
    case 'margin':
      return [];
    case 'buy': {
      if (t.startsWith('get') && !a) return [];
      if (!a) return [of(deed, null, 'Buy a coin', 'Pick one, then say how much.', { k: 'markets', buy: true }, 'Pick a coin', 'in')];
      // Gold can't be owned here, a coin that stands for gold can.
      const own =
          a.own && a.group === 'crypto'
            ? []
            : (
                marketsOf(plug).said.get(
                  bare(
                    rest
                      .split(' ')
                      .filter((w) => w && !AROUND.has(w) && !BESIDE.test(w))
                      .join(' '),
                  ).replaceAll(' ', ''),
                ) ?? []
              )
                .flatMap((m) => {
                  const x = thing(m.id);
                  return x?.own && x.id !== a.id && x.group === 'crypto' ? [x] : [];
                })
                .slice(0, 1),
        buys = (x: Asset, note: string): Opens => swap(x, 'buy', note);
      return a.own && a.group === 'crypto'
        ? [
            buys(a, 'It is yours, and it stays in trading.'),
            // The one kind of buying that takes a stop with it.
            ...(EXIT_IN.test(rest) && futureOf(plug, a) ? [trade(a, 'long', 'A long takes its stop with it. The coin isn’t yours.')] : []),
          ]
        : [
            trade(a, 'long', 'You can’t buy it here to own. A long earns when its price rises.'),
            ...own.map((x) => buys(x, `A coin that follows ${nameOf(a).toLowerCase()}. It is yours.`)),
          ];
    }
    case 'sell': {
      const sells = (x: Asset): Opens =>
        swap(
          x,
          'sell',
          `${/^(everything|all)\b/.test(rest) && !a ? 'One coin at a time. ' : ''}${
            Number(has(x))
              ? `${unreadHere(plug, x.symbol).length ? `${SOME}:` : 'You have'} ${many(has(x))} ${x.symbol}.`
              : (walletSays(walletHas(plug, x.symbol), x.symbol) ?? notKnownOf(leftOut(unreadHere(plug, x.symbol))))
          }`,
        );
      if (!a) {
        const by = new Map<string, number>();
        for (const h of holdings) by.set(h.asset, (by.get(h.asset) ?? 0) + Number(h.value ?? 0));
        return [...by]
          .sort((x, y) => y[1] - x[1])
          .slice(0, 6)
          .flatMap(([s]) => {
            const x = thing(s);
            return x && canSell(plug, x, holdings) ? [sells(x)] : [];
          });
      }
      const p = at(a),
        out = canSell(plug, a, holdings) ? [sells(a)] : [],
        inOwn = walletSays(walletHas(plug, a.symbol), a.symbol, !!a.own),
        there = coinThere(elsewhereNow(plug), a.symbol)[0];
      // Selling makes a short bigger, and closing it buys: both are said, the one that sells first.
      if (p?.side === 'short') out.push(trade(a, 'short', `You sell more of it: your short gets bigger.`));
      if (p) {
        const ends = ending(p, () => [
          of(
            'close',
            a,
            `Close ${half ? 'half of ' : ''}your ${p.side} in ${nameOf(a)}`,
            `${p.side === 'short' ? 'That buys it back. ' : ''}It is worth ${whole(p.value)}, and it makes ${cash(madeInCents(p), true)} now.`,
            { k: 'sure', draft: { do: 'close', market: p.market, share: half ? '0.5' : '1', kind: 'market' } },
            'Review',
          ),
        ]);
        // Where a form asks for the rest, nobody has to be told that it wasn't read.
        out.push(...ends.filter((x) => !out.length || x.page.k === 'sure'));
      }
      return out.length
        ? out
        : [
            // Only what lies in trading can be sold. While nobody could look there, what lies elsewhere is no answer.
            !isOld(plug.holdings) && (isUnread(plug, 'trading', a.symbol) || (!Number(has(a)) && unreadHere(plug, a.symbol).length))
              ? unknown(a)
              : Number(has(a))
                ? of(
                    deed,
                    a,
                    `Your ${nameOf(a)} stays where it is`,
                    staysInWallet(plug, a, holdings) ?? `None of it lies in trading.`,
                    { k: 'coin', id: a.id },
                    `Open ${nameOf(a)}`,
                  )
                : of(
                    deed,
                    a,
                    isOld(plug.holdings)
                      ? `Checking how much ${a.name ?? a.symbol} you have`
                      : inOwn
                        ? `Your ${a.name ?? a.symbol} balance is unknown right now`
                        : `You have no ${a.name ?? a.symbol} to sell${there ? ' in the open wallet' : ''}`,
                    inOwn
                      ? inOwn
                      : there
                        ? `${there.name}: ${many(there.amount, 5)} ${a.symbol}. Open that wallet to sell it.`
                        : futureOf(plug, a)
                          ? 'If you think it falls: a short earns when it does.'
                          : 'It can only be bought here.',
                    { k: 'coin', id: a.id },
                    `Open ${nameOf(a)}`,
                  ),
          ];
    }
    case 'long':
    case 'short': {
      const up = deed === 'long',
        note = up ? 'It earns when the price rises.' : 'It earns when the price falls.';
      return a
        ? [trade(a, deed, note)]
        : ['BTC', 'ETH', 'SOL', ...positions.map((p) => idOf(plug, p.market))]
            .filter((x, i, all) => all.indexOf(x) === i)
            .slice(0, 5)
            .flatMap((s) => {
              const x = thing(s);
              return x ? [{ ...trade(x, deed, note), which: true as const }] : [];
            });
    }
    case 'close': {
      const closes = (p: Position, x: Asset, share: '1' | '0.5'): Opens =>
        of(
          deed,
          x,
          share === '1' ? `Close all of ${baseOf(plug, p.market)}` : `Close half of ${baseOf(plug, p.market)}`,
          stands(p),
          { k: 'sure', draft: { do: 'close', market: p.market, share, kind: 'market' } },
          'Review',
        );
      if (!a) return positions.length ? ending(null, () => eachTrade(deed, (p, x) => closes(p, x, half ? '0.5' : '1'))) : [];
      const p = at(a);
      return p
        ? ending(p, () => (half ? [closes(p, a, '0.5'), closes(p, a, '1')] : [closes(p, a, '1'), closes(p, a, '0.5')]))
        : none(a, 'There is nothing to close.');
    }
    case 'stop':
    case 'target': {
      const set = (p: Held, x: Asset): Opens => {
        const now = p.read === 'known' ? p[deed] : null,
          // For a part, on the wrong side of the price, or with a word nobody knows. That only the price is missing is what the form asks itself.
          no = a ? plug.say(t, null).problems.find((x) => x.weight === 'stops' && !x.reading && x.field !== 'market')?.words : undefined,
          why = no && !PRICE_LEFT.test(no) ? no : null;
        return of(
          deed,
          x,
          `${p.read !== 'known' ? 'Check' : now ? 'Move' : 'Set'} the ${metNoun(deed, p.coin ? 'coin' : p.side)} of ${p.coin ? `the ${x.symbol} you own` : baseOf(plug, p.market)}`,
          why
            ? why
            : aim.part && a
              ? `It covers all of your ${p.coin ? x.symbol : `${baseOf(plug, p.market)} ${p.side}`}, not a part of it.`
              : standing(p, deed),
          { k: 'exit', id: x.id, market: p.market, what: deed, ...(aim.at && a ? { at: aim.at } : {}) },
          'Say where',
        );
      };
      const all = [
        ...positions.flatMap((p) => heldIn(p.market, { positions: [p], owned: null }) ?? []),
        ...(coinsWithStops(plug.owned?.read()) ?? []).flatMap((o) => heldIn(o.market, { positions: null, owned: [o] }) ?? []),
      ].flatMap((h) => {
        const x = a ?? thing(idOf(plug, h.market));
        return x?.markets.includes(h.market) ? [set(h, x)] : [];
      });
      if (all.length || !a) return all.slice(0, 6);
      // A coin in trading can have one too.
      return isUnread(plug, 'trading', a.symbol) && !isOld(plug.positions)
        ? [unknown(a)]
        : none(a, `So there is nothing a ${metNoun(deed)} could end.`);
    }
    case 'alert': {
      const rings = (x: Asset, note: string): Opens =>
        of(
          deed,
          x,
          aim.at && a ? `Tell me when ${nameOf(x)} reaches ${exactWords(aim.at)}` : `Tell me about ${nameOf(x)}`,
          aim.at && a ? 'You can still change the price.' : note,
          { k: 'alert', id: x.id, market: marketOf(plug, x), ...(aim.at && a ? { at: aim.at } : {}) },
          aim.at && a ? 'Go on' : 'Say at which price',
          'bell',
        );
      return a
        ? [rings(a, 'Say at which price it rings.')]
        : [...new Set([...positions.map((p) => idOf(plug, p.market)), ...holdings.map((h) => h.asset)])].slice(0, 5).flatMap((s) => {
            const x = thing(s);
            return x ? [rings(x, 'Say at which price it rings.')] : [];
          });
    }
    case 'withdraw':
      return a && Number(has(a)) && mayGo.includes(a.symbol)
        ? [
            of(
              'send',
              a,
              `Send your ${a.symbol} out`,
              'Choose who or which address gets it.',
              { k: 'people', asset: a.symbol },
              'Choose who',
              'out',
            ),
          ]
        : [
            of(
              deed,
              null,
              `Withdraw ${out ? `${inSum(out)} ` : ''}to your wallet`,
              `From trading to your own wallet.${out ? '' : ' Say how much.'}`,
              { k: 'shift', from: 'trading', to: 'wallet', ...(out ? { amount: out } : {}) },
              out ? 'Go on' : 'Say how much',
              'out',
            ),
          ];
    case 'add':
      return [
        of(deed, null, 'Add money', 'Your address, and what may be sent to it.', { k: 'add' }, 'Open', 'in'),
        of(
          deed,
          null,
          `Move ${out ? inSum(out) : 'money'} from your wallet to trading`,
          out ? 'You see the review before anything moves.' : 'Say how much.',
          { k: 'shift', from: 'wallet', to: 'trading', ...(out ? { amount: out } : {}) },
          out ? 'Go on' : 'Say how much',
          'between',
        ),
      ];
    case 'send': {
      const people = known(plug.money?.people.read()) ?? [],
        meant = to ? [] : whoIn(people, /\bto\s+(.+)$/.exec(rest)?.[1] ?? rest),
        who = to ? { address: to, name: nameAt(people, to) } : meant.length === 1 ? meant[0] : undefined,
        asset = a && Number(has(a)) && mayGo.includes(a.symbol) ? a.symbol : undefined,
        stays = a && !asset && Number(has(a)) ? staysHome(plug) : null,
        amount = goes(asset),
        /** What the form is filled in with stands on the line that opens it. */
        what = !amount ? (asset ?? 'money') : asset && asset !== 'USDC' ? `${exactWords(amount)} ${asset}` : inSum(amount),
        // The form says it as well; here it stands before anything is opened.
        why =
          who && amount
            ? plug.money
                ?.preview({ do: 'send', asset: asset ?? 'USDC', amount, from: payFrom(plug, asset ?? 'USDC'), to: who.address })
                .problems.find((p) => p.weight === 'stops')?.words
            : undefined;
      if (stays) return [of(deed, a, `${nameOf(a!)} can’t be sent from here`, stays, { k: 'people' }, 'Send something else', 'person')];
      return [
        who
          ? of(
              deed,
              null,
              `Send ${what} to ${who.name ?? short(who.address)}`,
              why ?? (amount ? 'You see the review before anything is sent.' : 'Say how much.'),
              { k: 'send', to: who.address, name: who.name, ...(asset ? { asset } : {}), ...(amount ? { amount } : {}) },
              amount ? 'Go on' : 'Say how much',
              'person',
            )
          : of(
              deed,
              null,
              `Send ${what} to somebody`,
              meant.length > 1
                ? `${meant.length} people are called that. Choose who.`
                : /\b0x/.test(rest)
                  ? 'An address is 0x and 40 more characters. Paste it again, or choose who.'
                  : /\bto [a-z]/.test(rest)
                    ? 'I don’t know that name yet. Choose who, or type the address.'
                    : amount
                      ? 'Choose who.'
                      : 'Choose who, then say how much.',
              { k: 'people', ...(asset ? { asset } : {}), ...(amount ? { amount } : {}) },
              'Choose who',
              'person',
            ),
        // Whoever writes an @ means a person, and no place of their own.
        ...(who || a || /(?:^|\s)@\S/.test(rest)
          ? []
          : [
              of(
                deed,
                null,
                `Move ${out ? inSum(out) : 'money'} between your own places`,
                placesOf(plug).includes('spending') ? 'Trading, your wallet, spending.' : 'Trading and your wallet.',
                { k: 'shift', from: 'trading', to: 'wallet', ...(out ? { amount: out } : {}) },
                out ? 'Go on' : 'Say how much',
                'between',
              ),
            ]),
      ];
    }
  }
}
