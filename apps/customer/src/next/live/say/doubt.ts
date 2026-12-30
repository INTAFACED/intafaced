/**
 * What the orders made of a sentence leave out or turn round. `meant.ts` proves that every figure of an order was said; this holds the whole sentence
 * against all of its orders: a figure, a part or a market that was said and stands nowhere, and a direction that says the opposite.
 */
import type { SayOrder } from '@intafaced/contracts/trade-say-procedures';
import { plain } from '../../base/command/match';
import { mul, ONE, parse, type Amount } from './seen';
import { FRACTIONS, type Told, type Words } from './words-of';

export interface Doubted {
  readonly words: Words;
  readonly orders: readonly SayOrder[];
  /** What the model says belongs in no order. A figure that it doesn't name there and doesn't use was lost. */
  readonly aside: Words;
  /** The figures the orders were made of. */
  readonly used: ReadonlySet<Amount>;
  /** Markets of theirs that stand in the sentence by their full name. */
  readonly named: readonly string[];
  /** Markets the orders are about, by the same names. */
  readonly markets: ReadonlySet<string>;
  /** Markets of which they have a coin or a long. */
  readonly held: ReadonlySet<string>;
  /** Trades that are open. */
  readonly open: readonly { readonly name: string; readonly dir: 1 | -1 }[];
}

/** They speak of what they had before, or of what they have. */
export const SAME =
  /\b(?:same|again|wieder|noch ?mals?|gleiche?\w*|(?:d\w\w)?selbe\w*|like|wie|as (?:much|many|big|large)|soviel|so viel|last|letzte\w*|before|vorher|my|mein\w*|our|unser\w*|all|alles|ganz\w*|rest|remaining|back|zuruck|doubl\w*|verdoppel\w*|tripl\w*|verdreifach\w*|half|halb\w*|halft\w*)\b/;
/** What they do now is to be as something was. */
export const LIKE = /\b(?:same|again|wieder|noch ?mals?|gleiche?\w*|(?:d\w\w)?selbe\w*|like|wie|last|letzte\w*|before|vorher)\b/;
/** A leverage that no digit says: "fünffach", "tenfold". */
const TIMES = /\b(?:(?!ein|mehr|viel|manch)\w+fach(?:e[mnrs]?)?|\w+fold)\b/,
  STOP = /\b(?:stop\w*|sl|auto ?sell|loss|verlust|out if|raus wenn)\b/i,
  TARGET = /\b(?:target\w*|take profit|tp|profit|ziel\w*|gewinn\w*|cash (?:it )?in)\b/i;
const LONG = /\blong\w*\b/,
  SHORT = /\bshort\w*\b/,
  BUYS = /\b(?:buy\w*|kauf\w*|purchase\w*)\b/,
  SELLS = /\b(?:sell\w*|sold|verkauf\w*|close\w*|dump\w*)\b/,
  /** Something of the kind is named to be left alone, or picked out of all. */
  PICKED =
    /\b(?:plus|minus|green|red|grun\w*|rot\w*|win\w*|los\w*|gewinn\w*|verl\w*|profit\w*|crypto\w*|krypto\w*|stocks?|shares?|aktien\w*|metals?|metall\w*|with|mit|that|die|over|under|uber|unter|except|but|ausser|bis auf|not|nicht|alt\w*|old\w*|neu\w*|new\w*|first|last|erst\w*|letzt\w*|big\w*|small\w*|gro(?:ss|ß)\w*|klein\w*|one of|eine[nmrs]? (?:von|der|meiner))\b/;

export interface Doubt {
  readonly say: string;
  readonly replies: readonly string[];
}
const doubt = (say: string, ...replies: readonly string[]): Doubt => ({ say, replies });
const written = (text: string, at: number): string => /^\d+(?:[.,']\d+)*/.exec(text.slice(at))![0];

/** A figure they said that is in no order and that nobody accounts for. */
function lostOf({ words, used, aside }: Doubted): string | null {
  const is = (n: Told): boolean => n.means.some((v) => used.has(v) || aside.figures.has(v)),
    // "4 and a half cents", "41 fünfzig": the figure is only a part of one that is said in words too, and stands in no other place.
    spoken = words.counted.map((c) => written(words.spoken, c.at)),
    begins = (n: Told): boolean => {
      const alone = spoken.includes(written(words.bare, n.at));
      return words.counted.some(
        (c, i) => is(c) && (alone ? spoken[i] === written(words.bare, n.at) : !words.told.some((x) => x.means.includes(c.means[0]!))),
      );
    },
    lost = words.told.find(
      (n) =>
        !is(n) &&
        !begins(n) &&
        // "1000 euros, the euro is at 1.10, so that's 1100 dollars".
        !words.told.some((x) => x !== n && x.means.some((a) => n.means.some((b) => used.has(mul(a, b, 'floor'))))),
    );
  if (lost) return written(words.bare, lost.at);
  // Spelled ones: "the two losers" counts trades, and "three fifteen" was read as the one figure it stands for.
  if (words.paired.some((v) => used.has(v) || aside.figures.has(v))) return null;
  const spelled = words.counted.find(
    (n) =>
      !is(n) &&
      // "47 tausend" is one figure.
      !/\d\s$/.test(words.spoken.slice(0, n.at)) &&
      !words.told.some((x) => x.means.some((v) => n.means.includes(v))) &&
      (n.means[0]! > 12n * ONE ||
        /^\d+ ?(?:x|times|fold)\b/i.test(words.spoken.slice(n.at)) ||
        n.of !== null ||
        (n.money !== null && n.means[0]! > ONE)),
  );
  return spelled ? written(words.spoken, spelled.at) : null;
}

/** "Half time", "halb acht", "a quarter past", "half asleep": a time or a state, and no part of anything. */
const CLOCK =
  /\b(?:half (?:asleep|awake|decent|serious|joking|drunk|dead)|halb (?:wach|tot|so (?:wild|schlimm))|half ?time|halbzeit\w*|half (?:an? hour|past)|halbe\w* stunde\w*|halb (?:eins|zwei|drei|vier|funf|sechs|sieben|acht|neun|zehn|elf|zwolf|\d+)|quarter (?:past|to|of an hour)|viertel(?:stunde\w*| (?:vor|nach)))\b/g;
/** A part that isn't counted. "Ein bisschen spät" is none. */
const SOME =
  /\b(?:(?:a|just a) (?:(?:little )?bit|little|few|chunk|slice|part) (?:of|off)|some of (?:my|the|it|that|them)|part of (?:my|the|it|that|them)|(?:ein(?:en)? (?:bisschen|wenig|teil|stuck)|bissl|etwas|ein paar)(?: was)? (?:vo[nm]|davon|der|des|meine[nmrs]?|raus|runter))\b/;
/** "Lieber Gold, oder halt warte, ne": what they had settled on is open again. What stands behind a comma afterwards is their answer to the question. */
const UNSETTLED =
  /\b(?:or|oder)[ ,.]+(?:(?:halt|hm+|ach|äh|uh|um|eh|doch)[ ,.]+)*(?:wait|warte?|hm+|nee?|nein|no|nah)\b(?! (?:stop|leverage|lever|target|hebel|ziel|limit)\b)(?!.*, ?\S+(?: \S+){0,3}$)/i;
/** They speak of a trade in trouble: money put into it is there to hold it, or to buy more. */
const TROUBLE =
    /\b(?:druck\w*|zwick\w*|luft|squeez\w*|liqui\w*|hurt\w*|breath\w*|under ?water|rett\w*|rescue|stutz\w*|absicher\w*|bleed\w*|blut\w*)\b/,
  BIGGER = /\b(?:bigger|larger|buy\w*|kauf\w*|nachkauf\w*|gro(?:ss|ß)er|vergro\w*|average|size|coins?|stuck)\b/;
/** Null: nothing speaks against the orders. */
export function doubtOf(d: Doubted): Doubt | null {
  const { words, orders, aside, used, named, markets, held, open } = d,
    { said } = words,
    only = orders.length === 1 ? orders[0]! : null,
    lost = lostOf(d);
  if (UNSETTLED.test(words.bare) && aside.said) return doubt('It isn’t clear which one you settled on. Which market is it, and how much?');
  if (lost) return doubt(`What is the ${lost} for?`);
  // As figures: "half a grand" is 500, and no half is left of it.
  const rest = plain(words.spoken).replace(CLOCK, ' ');
  if (FRACTIONS.some(([re, all]) => re.test(rest) && !re.test(aside.said) && !all.split(' ').some((v) => used.has(parse(v)))))
    return doubt('How much of it?');
  // "Sell a bit of my bnb" is a part, and nobody knows which. Left out it would be all of it.
  if (orders.some((o) => o.do === 'close' && o.size === undefined) && SOME.test(said)) return doubt('How much of it?', 'a quarter', 'half');
  const missed = named.find((n) => !markets.has(n) && !aside.names(n));
  if (missed) return doubt(`What about ${missed}?`);
  const times = TIMES.exec(said)?.[0];
  if (times && !aside.said.includes(times) && orders.some((o) => o.do === 'open') && orders.every((o) => o.leverage === undefined))
    return doubt('With what leverage?');
  for (const o of orders) {
    // "Twice what I risk" stands on the stop, and its figure isn't said as a price.
    const [stop, target] = [o.stop, /r$/i.test(o.target ?? '') ? undefined : o.target].map((x) => toldOf(words, x)),
      [s, t] = [STOP.exec(words.spoken), TARGET.exec(words.spoken)];
    if (stop && target && s && t && s.index < t.index !== stop.at < target.at)
      return doubt('Which one is the stop, and which one the target?');
  }
  if (!only) return null;
  const more = only.do === 'open' && open.find((p) => only.markets?.[0] === p.name && p.dir === (only.side === 'long' ? 1 : -1));
  if (more && only.size_is === 'position' && TROUBLE.test(said) && !BIGGER.test(said))
    return doubt(
      `More margin for your ${more.name} ${only.side}, or a bigger ${only.side}?`,
      'add it as margin',
      `make the ${only.side} bigger`,
    );
  if (only.do === 'open' && only.side) {
    const long = LONG.test(said) || BUYS.test(said),
      short = SHORT.test(said);
    if (long !== short && (only.side === 'long') !== long) return doubt('Long, or short?', 'long', 'short');
    // "Sell my solana" with some of it at hand gives it away, and opens nothing.
    if (only.side === 'short' && !short && SELLS.test(said) && only.markets?.some((m) => held.has(m)))
      return doubt('Give away what you have, or go short?', 'sell what I have', 'go short');
  }
  const all = /\b(?:all|alle|every|each|jede\w*|both|beide\w*)\b(?: \w+){0,2} (longs?|shorts?)\b/.exec(said)?.[1];
  if (all && !PICKED.test(said.replace(all, ''))) {
    const dir = all.startsWith('long') ? 1 : -1;
    if (open.some((p) => p.dir === dir && !markets.has(p.name))) return doubt(`All of your ${dir === 1 ? 'longs' : 'shorts'}?`);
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
