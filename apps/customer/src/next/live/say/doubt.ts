/**
 * What an order made of a sentence leaves out or mixes up. `meant.ts` proves that every figure and name of an order was said; this holds the whole
 * sentence against all of its orders. It knows nothing of who made them. What it doubts is asked, with the orders standing ready below the question.
 */
import type { SayOrder } from '@intafaced/contracts/trade-say-procedures';
import { mul, ONE, parse, type Amount } from './seen';
import { FRACTIONS, type Told, type Words } from './words-of';

export interface Doubted {
  readonly words: Words;
  readonly orders: readonly SayOrder[];
  /** The figures the orders were made of. */
  readonly used: ReadonlySet<Amount>;
  /** Figures of what the orders are about: "sell my 900 xrp" only says what they have. */
  readonly theirs: ReadonlySet<Amount>;
  /** Markets that stand in the sentence by their full name. */
  readonly named: readonly string[];
  /** Markets the orders are about, by the same names. */
  readonly markets: ReadonlySet<string>;
  /** Markets of which they have a coin or a long. */
  /** What they have as coins and as an open trade. */
  readonly both: ReadonlySet<string>;
  readonly held: ReadonlySet<string>;
  /** Trades that are open. */
  readonly open: readonly { readonly name: string; readonly dir: 1 | -1 }[];
}

/** They speak of what they had before, or of what they have. */
export const SAME =
  /\b(?:same|again|wieder|noch ?mals?|gleiche?\w*|selbe\w*|dasselbe|like|wie|as much|soviel|so viel|last|letzte\w*|before|vorher|my|mein\w*|all|alles|ganz\w*|rest|remaining|back|zuruck|doubl\w*|verdoppel\w*|tripl\w*|verdreifach\w*|half|halb\w*|halft\w*)\b/;
/** What they do now is to be as something was. */
export const LIKE = /\b(?:same|again|wieder|noch ?mals?|gleiche?\w*|selbe\w*|dasselbe|like|wie|last|letzte\w*|before|vorher)\b/;
const TIMES =
    /\b(?:\d+ ?x|x|\d+(?: \d+)? ?fach\w*|(?!einfach)\w+fach(?:e[mnrs]?)?|\w+ (?:to|zu) (?:1|one|eins)|\w+fold|times|lever\w*|hebel\w*|gehebelt\w*|\d+er|double|doppel\w*)\b/,
  /** Said of a leverage and of nothing else. */
  LEVER =
    /\b(?:(?:\d+ ?x|\w+ x|(?!many|some|all|few|these|those|last)\w+ times|\w+fold|(?!einfach)\w+fach(?:e[mnrs]?)?)(?! (?:the |das |des )?(?:risi[ck]o\w*|risk))|leverage\w*|levered|hebel\w*|gehebelt\w*)\b/,
  PLAIN =
    /\b(?:no|without|zero|ohne|kein\w*|un\w*) ?(?:hebel\w*|leverage\w*|lever\w*)\b|\b(?:nichts?|nix|not|nothing) (?:gehebelt\w*|leveraged|levered)\b/,
  LONG = /\blong\w*\b/,
  SHORT = /\bshort\w*\b/,
  BUYS = /\b(?:buy\w*|kauf\w*|purchase\w*)\b/,
  COIN = /\b(?:coins?|munzen?|spot|real|actual|echte\w*|physi\w*|wallet|hold|own|besitz\w*|gehor\w*)\b/,
  TRADE = /\b(?:trades?|positions?|position\w*|long\w*|short\w*|hebel\w*|gehebelt\w*|leverage\w*|perps?)\b/,
  /** "But not the long", "lass den long laufen": what is named to be left alone. */
  LEFT =
    /\b(?:not|nicht|keep|leave|lass|except|ausser|behalt\w*|without|ohne) (?:(?!and |und )\w+ ){0,2}?(?:(long\w*|short\w*|trades?|positions?|position\w*|perps?)|(?:coins?|munzen?|wallet|spot))\b/g,
  STOP = /\b(?:stop\w*|sl|auto ?sell|loss|verlust|out if|raus wenn)\b/i,
  TARGET = /\b(?:target\w*|take profit|tp|profit|ziel\w*|gewinn\w*|cash (?:it )?in)\b/i,
  WITHOUT =
    /\bstop\w* (?:\w+ )?(?:lass\w*|bleib\w*|stays?)\b|\b(?:leave|keep|lass\w*) (?:\w+ ){0,2}stop|\b(?:without|no|ohne|kein\w*|missing|fehlt|lack\w*|cancel\w*|remove|weg|raus)\b/,
  MORE_THAN = /\b(?:more than|over|above|less than|under|below|at least|mehr als|über|unter|weniger als|mindestens|ab)\s*$/i,
  /** Something is named to be left alone, to say why, or to be taken back. */
  BESIDE =
    /\b(?:except|but|besides|other than|apart|not|dont|never|keep|leave|rather|than|ausser|außer|bis auf|nicht|kein\w*|nur|behalt\w*|lass\w*|bleib\w*|stays?|stayed|remains?|untouched|andere\w*|others?|rest|als|ohne|without|like|wie|because|weil|since|after|nach|instead|statt\w*|lieber|made|lost|gemacht|verloren)\b/;

/** What has to be asked, with each answer as an order where they are known. Without them the orders as they were read stand below the question. */
export interface Doubt {
  readonly say: string;
  readonly orders?: readonly SayOrder[];
}

/** A figure they said and no order used: something of the sentence was lost. */
function lostOf({ words, used, theirs }: Doubted): string | null {
  const is = (n: Told): boolean => n.means.some((v) => used.has(v) || theirs.has(v)),
    // "300 euros, that's 350 dollars" says it twice.
    inDollars = words.told.some((n) => n.money === 'dollars' && n.means.some((v) => used.has(v))),
    lost = words.told.find(
      (n) =>
        !is(n) &&
        !(n.money === 'other' && inDollars) &&
        // "All with more than 5x": it says which, and the trades stand there by name.
        !(MORE_THAN.test(words.bare.slice(0, n.at)) && /^\d+\s?(?:x\b|-?fach|er\b|leverage|hebel)/i.test(words.bare.slice(n.at))) &&
        // "1000 euros, the euro is at 1.10, so that's 1100 dollars".
        !words.told.some((x) => x !== n && x.means.some((a) => n.means.some((b) => used.has(mul(a, b, 'floor'))))),
    );
  if (lost) return /^\d+(?:[.,']\d+)*/.exec(words.bare.slice(lost.at))![0];
  // Spelled ones: "the two losers" counts trades, and "three fifteen" was read as the one figure it stands for.
  if (words.paired.some((v) => used.has(v))) return null;
  const spelled = words.counted.find(
    (n) =>
      !is(n) &&
      // "47 tausend" is one figure.
      !/\d\s$/.test(words.spoken.slice(0, n.at)) &&
      !words.told.some((x) => x.means.some((v) => n.means.includes(v))) &&
      (n.means[0]! > 12n * ONE || n.of !== null || (n.money !== null && n.means[0]! > ONE)),
  );
  return spelled ? /^\d+(?:[.,']\d+)*/.exec(words.spoken.slice(spelled.at))![0] : null;
}

/** Null: nothing speaks against the orders. */
export function doubtOf(d: Doubted): Doubt | null {
  const { words, orders, used, theirs, named, markets, held, open } = d;
  const { said } = words,
    only = orders.length === 1 ? orders[0]! : null,
    opens = orders.filter((o) => o.do === 'open');
  const lost = words.corrects ? null : lostOf(d);
  if (lost) return { say: `What is the ${lost} for?`, orders: [] };
  // ---- the way
  if (only?.do === 'open' && only.side) {
    const long = LONG.test(said) || BUYS.test(said),
      short = SHORT.test(said);
    if (long !== short && (only.side === 'long') !== long)
      return { say: 'Long, or short?', orders: (['long', 'short'] as const).map((side) => ({ ...only, side })) };
  }
  // "Sell my solana" with some of it at hand gives it away, and opens nothing.
  if (
    only?.do === 'open' &&
    only.side === 'short' &&
    !SHORT.test(said) &&
    /\b(?:sell\w*|sold|verkauf\w*|close\w*|dump\w*)\b/.test(said) &&
    only.markets?.some((m) => held.has(m))
  )
    return { say: 'Give away what you have, or go short?', orders: [{ do: 'close', markets: only.markets, what: 'coin' }, only] };
  // ---- the leverage
  if (opens.some((o) => o.leverage !== undefined) && !TIMES.test(said) && !PLAIN.test(said) && !LIKE.test(said))
    return { say: 'With what leverage?' };
  if (
    only?.do === 'open' &&
    only.leverage === undefined &&
    LEVER.test(said) &&
    !PLAIN.test(said) &&
    !(only.what === 'coin' && COIN.test(said))
  )
    return { say: 'With what leverage?' };
  // ---- the coin or the trade
  const left = [...said.matchAll(LEFT)],
    rest = said.replace(LEFT, ' '),
    coin = COIN.test(rest) || left.some((x) => x[1]),
    trade = TRADE.test(rest) || left.some((x) => !x[1]);
  if (
    only?.do === 'close' &&
    only.markets?.length === 1 &&
    coin !== trade &&
    (only.what === 'coin') !== coin &&
    d.both.has(only.markets[0]!)
  )
    return { say: 'The open trade, or the coins?', orders: (['trade', 'coin'] as const).map((what) => ({ ...only, what })) };
  // ---- the stop and the target
  if (orders.some((o) => o.do === 'open' || o.do === 'protect') && !WITHOUT.test(said)) {
    if (/\b(?:stop|stopp|stoploss)\b/.test(said) && orders.every((o) => o.stop === undefined)) return { say: 'Where is the stop?' };
    if (
      (/\b(?:target|ziel|kursziel|gewinnziel|tp)\b/.test(said) ||
        (/\btake profit\b/.test(said) && orders.every((o) => o.do !== 'close'))) &&
      orders.every((o) => o.target === undefined)
    )
      return { say: 'Where is the target?' };
  }
  for (const o of orders) {
    // "Twice what I risk" stands on the stop, and its figure isn't said as a price.
    const [stop, target] = [o.stop, /r$/i.test(o.target ?? '') ? undefined : o.target].map((x) => toldOf(words, x));
    if (!stop || !target) continue;
    const s = STOP.exec(words.spoken),
      t = TARGET.exec(words.spoken);
    if (s && t && s.index < t.index !== stop.at < target.at)
      return { say: 'Which one is the stop, and which one the target?', orders: [o, { ...o, stop: o.target, target: o.stop }] };
  }
  // ---- a part of something
  if (
    !words.corrects &&
    !/\band (?:a )?half\b|einhalb/.test(said) &&
    FRACTIONS.some(([re, all]) => re.test(said) && !all.split(' ').some((v) => used.has(parse(v)) || theirs.has(parse(v))))
  )
    return { say: 'How much of it?' };
  if (
    orders.some((o) => o.size_is?.startsWith('%') && o.size !== '100') &&
    !/%|\bpercent|\bper cent|\bpct|prozent/i.test(words.bare) &&
    !FRACTIONS.some(([re]) => re.test(said))
  )
    return { say: 'How much of it?' };
  // "200 dollars of sui, make that 300" are still dollars.
  if (
    words.corrects &&
    only?.size_is === 'units' &&
    words.counted.some((n) => n.money === 'dollars') &&
    words.counted.every((n) => (n.of !== 'units' && n.money !== null) || (n.of !== 'units' && n.means.some((v) => used.has(v))))
  )
    return { say: 'Dollars, or pieces?', orders: (['position', 'units'] as const).map((size_is) => ({ ...only, size_is })) };
  // ---- what was named
  if (!words.corrects && !BESIDE.test(said)) {
    const missed = named.find((n) => !markets.has(n));
    if (missed) return { say: `What about ${missed}?` };
    const all = /\b(?:all|alle|every|each|jede\w*|both|beide\w*)\b(?: \w+){0,2} (longs?|shorts?)\b/.exec(said)?.[1];
    if (
      all &&
      only &&
      !/\b(?:plus|minus|green|red|grun\w*|rot\w*|win\w*|los\w*|gewinn\w*|verl\w*|profit\w*|crypto\w*|krypto\w*|stocks?|shares?|aktien\w*|metals?|metall\w*|with|mit|that|die|over|under|uber|unter)\b/.test(
        said.replace(all, ''),
      )
    ) {
      const dir = all.startsWith('long') ? 1 : -1;
      if (open.some((p) => p.dir === dir && !markets.has(p.name))) return { say: `All of your ${dir === 1 ? 'longs' : 'shorts'}?` };
    }
  }
  return null;
}

/** Where the figure of a level stands in the sentence, when only one can be meant. */
function toldOf(words: Words, typed: string | undefined): Told | null {
  const n = /\d+(?:\.\d+)?/.exec(typed ?? '')?.[0],
    v = n === undefined ? null : parse(n),
    all = v === null || v === ONE ? [] : words.counted.filter((x) => x.means.includes(v));
  return all.length === 1 ? all[0]! : null;
}
