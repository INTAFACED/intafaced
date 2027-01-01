/**
 * A trade as somebody says it who never placed one in a line: "put 200 bucks on eth going up and get me out if it drops 3 percent", "I think sol is going to
 * dump, short it with 200 bucks", "take some profit on eth". It goes on as the line that means the same ("long eth $200 stop 3%"), and whoever reads the
 * words again is told so. Only a whole sentence is taken: one word that isn't known here and it stays as it was typed. What wasn't said, or can be meant in
 * two ways, is asked, and no side, amount or price is ever filled in.
 */
import type { Dec } from '../../plug.ts';
import { mul } from '../dec.ts';
import { everyday } from './everyday.ts';
import { whichDollars } from './numbers.ts';
import { amountOf } from './words.ts';

export interface Ordinary {
  /** The same in the words of a line. */
  readonly line: string | null;
  /** The one thing it leaves open, with the lines that answer it. */
  readonly ask: { readonly field: 'market' | 'size' | 'price' | 'stop'; readonly words: string; readonly next: readonly string[] } | null;
}
type Side = 'long' | 'short';

const LEAD = String.raw`^(?:(?:please|pls|hey|ok(?:ay)?|so|now|just|can you|could you|i(?:['’]?d| would)? (?:want|like) to|i wanna|i['’]?m going to|let['’]?s|let me)[\s,]+)*`,
  N = String.raw`\$?\d(?:[\d.,]*\d)?k?\$?`,
  /** An amount and whether dollars were said. */ SUM = String.raw`(?:another |about )?(${N})(\s*(?:usdc?|dollars?|bucks))?`,
  COIN = String.raw`(?:my |the |some )?\$?([a-z][a-z0-9]*)`,
  SOON = String.raw`(?:(?:is |['’]s |are )?(?:going to |gonna |about to )|will |is |['’]s |are )?`,
  RISE = `${SOON}${String.raw`(?:go(?:es|ing)? (?:up|higher)|up|higher|ris(?:e|es|ing)|pump(?:s|ing)?|climb(?:s|ing)?|moon(?:s|ing)?|rall(?:y|ies|ying))`}`,
  FALL = `${SOON}${String.raw`(?:go(?:es|ing)? (?:down|lower)|down|lower|fall(?:s|ing)?|drop(?:s|ping)?|dump(?:s|ing)?|crash(?:es|ing)?|sink(?:s|ing)?|tank(?:s|ing)?)`}`,
  PUT = '(?:put|bet|stake|throw|place|wager)',
  /** What stands behind the trade. */ TAIL = String.raw`(?=$|[\s,.;!])(.*)$`;
const form = (...parts: string[]): RegExp => new RegExp([LEAD, ...parts].join(''), 'i');

const BACKED = form(PUT, ' ', SUM, String.raw`(?: (?:on|in|into|behind|that))*\s`, COIN, ` (?:(${RISE})|(${FALL}))`, TAIL),
  ON = form(PUT, ' ', SUM, ' (?:on|behind) ', COIN, TAIL),
  INTO = form('(?:put|throw|invest|stick) ', SUM, ' (?:in|into) ', COIN, TAIL),
  FELT = form(
    String.raw`(?:(?:i (?:think|feel|believe|bet|guess|reckon)|i['’]?m sure|(?:looks|feels) like)(?: that)? )?`,
    COIN,
    ` (?:(${RISE})|(${FALL}))`,
    String.raw`[\s,.;]+(?:(?:so|and|then|let['’]?s|i want to|please)\s+)*(?:(?:${PUT} ${SUM} on (?:it|that))|(?:(long|short|buy) (?:it|that) (?:with|for) ${SUM}))`,
    TAIL,
  ),
  OWNED = form('(?:go |open (?:a |an )?)?(long|short|buy) (?:on )?', COIN, TAIL),
  MORE = form('(?:add|put) ', SUM, '(?: more)? (?:to|into) my ', COIN, String.raw`(?: (?:trade|position|long|short))?[.!]?$`),
  /** Said with where it ends: "buy 200 dollars of eth and sell when it hits 110". */ UNTIL = form(
    '(?:go |open (?:a |an )?)?(long|short|buy) (?:me )?(?:',
    SUM,
    ' (?:worth )?(?:(of|in|into|on) )?)?',
    COIN,
    TAIL,
  ),
  PROFIT = form(
    String.raw`(?:take|grab|book|bank) (?:some |a (?:little|bit of) |my |the )?(?:profits?|gains) (?:on|from|off|in) `,
    COIN,
    String.raw`[.!]?$`,
  ),
  DIP = form('(?:buy|get|catch) (?:the |this |a )?(?:dip|pullback|drop) (?:on|in|of) ', COIN, TAIL),
  AFFORD = new RegExp(
    String.raw`^(?:(?:can|could) i (?:still )?afford|do i have (?:enough )?(?:money )?for|is there room for) (?:to (?:buy|put|add) )?${SUM} (?:more )?(?:(on|in|into|of) )?${COIN}(?: (long|short))?[\s?.!]*$`,
    'i',
  ),
  /** What stands behind it is a trade of its own: "can I afford long btc 5000 stop 2%", "… a 5000 btc long". */ ROOM =
    /^(?:(?:can|could) i (?:still )?afford|do i have (?:enough )?(?:money )?for|is there room for) (?:to )?(?:(?:go|open|take|make) )?(?:(a|an|another|the) )?(.+?)[\s?.!]*$/i,
  /** With a side, or with where it ends. */ SIDED = new RegExp(
    String.raw`^(?:${SUM} (?:(of|in|on|into) )?)?${COIN}(?: (long|short)(?= |$)|(?= (?:with (?:a )?)?(?:stop|sl|target|tp|at|@|\d+x)\b))(.*)$`,
    'i',
  ),
  TWO = /^((?:close|exit|flatten|sell)\b[^,;]*?)[\s,;]+(?:and|then)\s+(?:then\s+)?(?:go\s+)?((?:long|short|buy)\s.*\d.*)$/i,
  /** "Long eth and short btc 1000 each": one line holds one of them. */ PAIR =
    /^(?:go\s+)?((?:long|short|buy)\s[^,;]*?)(?:\s*[,;]\s*(?:and\s+|then\s+)?|\s+(?:and|then)\s+(?:then\s+)?)(?:go\s+)?((?:long|short|buy)\s[^,;]*?)(\s+(?:each|apiece))?[.!]?$/i,
  SIDE = /\b(?:long|short|buy|sell|close|exit)\b/gi,
  /** "Risk 1% on btc stop 2%": how much may be lost, in what and where it ends. Which way isn't said. */ RISK = form(
    String.raw`risk(?:ing)? (?:another |about |only )?(${N}(?:\s?(?:usdc?|dollars?|bucks))?|\d+(?:\.\d+)?\s?(?:%|percent)(?: of (?:my )?(?:account|equity|balance|money))?) (?:on|in|into|with) (?!my\b)`,
    COIN,
    TAIL,
  );

const dollars = (sum: string, said: string | undefined): string => {
  const bare = sum.replace(/\$/g, '');
  return said || bare !== sum ? `$${bare}` : bare;
};
interface Tail {
  readonly lev: string | null;
  /** Money of their own that goes in, as it was written. */
  readonly own: string | null;
  readonly sum: string | null;
  readonly at: string | null;
  /** Rises or falls to there, or by so much, and it ends. */
  readonly ends: readonly { readonly way: Way; readonly to: string }[];
}
/** `there`: at that price, and whether that is good or bad wasn't said. */
type Way = 'up' | 'down' | 'stop' | 'target' | 'there';
const FAR = String.raw`(${N})\s*(%|percent|per cent)?(?![\w%])`,
  JOIN = /^(?:[\s,.;!]+|(?:and|but|then|with|using|use|for|please|now|thanks|a|an|the)(?![\w]))+/i,
  LEV = /^(?:at\s+)?(\d{1,3})\s?x(?:\s+leverage)?(?!\w)/i,
  OWN = new RegExp(
    String.raw`^${SUM}\s+(?:(?:of\s+)?(?:my\s+(?:own\s+)?|own\s+)(?:money|cash|margin|funds|collateral)|(?:of\s+)?(?:margin|collateral))(?!\w)`,
    'i',
  ),
  MONEY = new RegExp(String.raw`^${SUM}(?![\w%])`, 'i'),
  AT = new RegExp(String.raw`^(?:at|@)\s*(${N})(?![\w%])`, 'i'),
  NONE = /^(?:no|without)\s+(?:a\s+)?stop(?!\w)/i,
  STOP = new RegExp(String.raw`^(?:stop(?:[\s-]?loss)?|sl)\s+(?:at\s+|of\s+)?${FAR}`, 'i'),
  STOPPED = new RegExp(String.raw`^${FAR}\s+stop(?:[\s-]?loss)?(?!\w)`, 'i'),
  TARGET = new RegExp(String.raw`^(?:take[\s-]?profit|target|tp)\s+(?:at\s+|of\s+)?${FAR}`, 'i'),
  OUT = new RegExp(
    String.raw`^(?:(?:get|take|pull) me out|(?:get )?out|stop me out|(?:close|sell|cut|end)(?: (?:it|that|the trade|all of it))?|i['’]?m out)\s+(?:if|when|once|as soon as)\s+(?:(?:it|that|the price|price)(?:\s+is|['’]s)?\s+)?(?:(drops?|falls?|goes down|dips?|sinks?|loses|down|(?:goes |is )?(?:below|under))|(rises?|climbs?|goes up|gains?|jumps?|up|(?:goes |is )?(?:above|over))|(?:hits?|reach(?:es)?|touch(?:es)?|gets to|is at))\s+(?:(by|to|below|under|above|over)\s+)?${FAR}`,
    'i',
  ),
  /** "And sell at 110": profit or not, it wasn't said. */ OUT_AT = new RegExp(
    String.raw`^(?:(?:get|take|pull) me out|get out|(?:close|sell|exit)(?: (?:it|that|the trade|all of it))?)\s+at\s+(${N})(?![\w%])`,
    'i',
  ),
  /** Says that it ends, whatever it says about when. */ ENDS = /^[\s,;.]*(?:and|but|then)\b.*\b(?:sell|close|exit|cut|stop|out)\b/i;

/** Null: a word in it says something else. */
function tailOf(text: string): Tail | null {
  let left = text,
    lev: string | null = null,
    own: string | null = null,
    sum: string | null = null,
    at: string | null = null;
  const ends: { way: Way; to: string }[] = [];
  const far = (n: string, percent: string | undefined): string => (percent ? `${n}%` : n);
  for (;;) {
    left = left.replace(JOIN, '');
    if (!left) return { lev, own, sum, at, ends };
    let hit: RegExpExecArray | null;
    if ((hit = LEV.exec(left))) {
      if (lev) return null;
      lev = hit[1]!;
    } else if ((hit = NONE.exec(left))) ends.push({ way: 'stop', to: '' });
    else if ((hit = STOP.exec(left) ?? STOPPED.exec(left))) ends.push({ way: 'stop', to: far(hit[1]!, hit[2]) });
    else if ((hit = TARGET.exec(left))) ends.push({ way: 'target', to: far(hit[1]!, hit[2]) });
    else if ((hit = OUT.exec(left))) {
      const [, down, up, word, n, percent] = hit,
        // "Below 95" says where, "drops 3%" how far, and "drops to 3%" or "drops 3" could be anything.
        where = (!down && !up) || Boolean(word && word.toLowerCase() !== 'by') || /below|under|above|over/i.test(down ?? up ?? '');
      if (where === Boolean(percent)) return null;
      ends.push({ way: down ? 'down' : up ? 'up' : 'there', to: far(n!, percent) });
    } else if ((hit = OUT_AT.exec(left))) ends.push({ way: 'there', to: hit[1]! });
    else if ((hit = OWN.exec(left))) {
      if (own ?? sum) return null;
      own = dollars(hit[1]!, 'dollars');
    } else if ((hit = AT.exec(left))) {
      if (at) return null;
      at = hit[1]!;
    } else if ((hit = MONEY.exec(left))) {
      if (own ?? sum) return null;
      sum = dollars(hit[1]!, hit[2]);
    } else return null;
    left = left.slice(hit[0].length);
  }
}
/** Null: two stops, or two targets. */
function behind(side: Side, tail: Tail): string | null {
  const stops: string[] = [],
    targets: string[] = [];
  for (const { way, to } of tail.ends) (way === 'stop' || way === (side === 'long' ? 'down' : 'up') ? stops : targets).push(to);
  if (stops.length > 1 || targets.length > 1 || tail.ends.some((x) => x.way === 'there')) return null;
  return [
    tail.at && ` at ${tail.at}`,
    tail.lev && ` ${tail.lev}x`,
    stops.length ? (stops[0] ? ` stop ${stops[0]}` : ' no stop') : '',
    targets.length ? ` target ${targets[0]}` : '',
  ]
    .filter(Boolean)
    .join('');
}
const together = (front: string, more: string | null): string | null => (more === null ? null : front + more);
/** "2 btc": there the number counts coins, and it stays before them. Behind them, two coins somebody can't pay for would be read as $2. */
const counted = (coin: string, sum: string): string => (sum.startsWith('$') ? `${coin} ${sum}` : `${sum} ${coin}`);
/** What that much of their own holds at so many times. */
function held(own: string, lev: string): Dec | null {
  const sum = amountOf(own.replace('$', ''));
  return sum && !whichDollars(own) ? mul(sum, lev, 'half-up') : null;
}
const line = (text: string): Ordinary => ({ line: text, ask: null }),
  ask = (field: NonNullable<Ordinary['ask']>['field'], words: string, next: readonly (string | null)[]): Ordinary => ({
    line: null,
    ask: { field, words, next: next.filter((x) => x !== null) },
  });

const BOTH: readonly Way[] = ['target', 'stop'];
/** "Out when it hits 110" can be the profit or the end of it, and so it is asked. Null: that isn't open. */
function there(tail: Tail, made: (tail: Tail) => string | null): Ordinary | null {
  const at = tail.ends.find((x) => x.way === 'there');
  if (!at) return null;
  const as = BOTH.map((way) => made({ ...tail, ends: tail.ends.map((x) => (x === at ? { ...x, way } : x)) }));
  return ask('stop', `Is ${at.to} where you take the profit, or your stop?`, as);
}
/** A side, a sum and a coin with what stands behind them. With a leverage the sum can be what goes in, or what the trade is worth. */
function staked(side: Side, coin: string, sum: string, tail: Tail): Ordinary | null {
  if (tail.sum || tail.own) return null;
  const open = tail.lev ? null : there(tail, (t) => together(`${side} ${coin} ${sum}`, behind(side, t))),
    more = behind(side, tail);
  if (open) return open;
  if (more === null) return null;
  if (!tail.lev || tail.lev === '1') return line(`${side} ${coin} ${sum}${more}`);
  const all = held(sum, tail.lev);
  if (!all) return null;
  return ask('size', `Is ${sum.startsWith('$') ? sum : `$${sum}`} your own money in it, or the whole trade?`, [
    `${side} ${coin} $${all}${more}`,
    `${side} ${coin} $${sum.replace('$', '')}${more}`,
  ]);
}

/** "Can I afford …": a trade that isn't made yet, and no question about the account. */
export const asksAfford = (text: string): boolean => ROOM.test(text.trim().replace(/\s+/g, ' '));
/** Null: nothing of this kind. `isCoin`: whether something is traded under that name. */
export function ordinary(typed: string, isCoin: (word: string) => boolean): Ordinary | null {
  const text = typed.trim().replace(/\s+/g, ' ');
  if (text.length < 8 || text.length > 200) return null;
  // "It" and "me" are coins too, and here they are only words.
  const known = (w: string | undefined): string | null =>
    w && isCoin(w.toLowerCase()) && (!everyday(w.toLowerCase()) || (/^[A-Z]{2,}$/.test(w) && /[a-z]/.test(text))) ? w.toLowerCase() : null;
  if (
    /^(?:can|could) i (?:still )?afford (?:(?:this|that)(?: (?:trade|one|position))?|it|a trade|another (?:trade|one)|more)[\s?.!]*$/i.test(
      text,
    )
  )
    return ask('size', 'Which trade? Type it with its stop, and it says what you could lose and what that leaves.', []);
  let hit = AFFORD.exec(text);
  if (hit) {
    // "Another 1000 on btc" is money.
    const coin = known(hit[4]),
      sum = dollars(hit[1]!, hit[2] ?? hit[3]),
      what = hit[3] ? `${coin} ${sum}` : counted(coin ?? '', sum),
      side = hit[5]?.toLowerCase() ?? 'long';
    // What it can cost depends on where it ends, and only they know that.
    return coin
      ? ask('stop', 'Where would you get out? Then it says what you could lose, and what that leaves.', [
          `${side} ${what} stop 2%`,
          `${side} ${what} stop 5%`,
          `${side} ${what} no stop`,
        ])
      : null;
  }
  const [, one, room] = ROOM.exec(text) ?? [];
  if (room) {
    // It goes on as that trade: its line asks what is missing, and its card says what it could lose and what that leaves.
    if ((hit = SIDED.exec(room))) {
      const coin = known(hit[4]),
        said = hit[2] ?? hit[3],
        sum = hit[1] && dollars(hit[1], said),
        front = hit[5]?.toLowerCase() ?? 'long',
        behindIt = hit[6]!;
      if (!coin) return null;
      if (!sum) return line(`${front} ${coin}${behindIt}`);
      const worth = `${front} ${coin} $${sum.replace('$', '')}${behindIt}`,
        coins = `${front} ${counted(coin, sum)}${behindIt}`;
      if (said || sum.startsWith('$')) return line(worth);
      // "A 20 btc long" can be $20 or twenty coins. Behind the coin's name, twenty that are too many to carry would be read as $20, as if they could be afforded.
      if (one && !/^0?\./.test(sum)) return ask('size', `Dollars or coins? $${sum}, or ${sum} ${coin.toUpperCase()}.`, [worth, coins]);
      return line(coins);
    }
    const whole = known(room.replace(/^\$/, ''));
    if (whole) return line(`long ${whole}`);
    return /^(?:long|short|buy) /i.test(room) && room.split(/[\s,]+/).some((w) => known(w.replace(/^\$/, ''))) ? line(room) : null;
  }
  if (/\?\s*$/.test(text)) return null;
  // "The stop to where I got in" is the stop to entry.
  if (
    /\bstop\b/i.test(text) &&
    /\bwhere i (?:got in|entered|bought|came in|started)\b/i.test(text) &&
    !/\b(?:if|when|whenever|once|as soon as)\b/i.test(text)
  )
    return line(
      text
        .replace(/\bwhere i (?:got in|entered|bought|came in|started)\b/i, 'entry')
        .replace(/^(?:take )?half off,? and (?:put |move |set )?(?:the |my )?stop to\b/i, 'close half and stop to'),
    );
  if ((hit = PAIR.exec(text)) && text.match(SIDE)?.length === 2) {
    const [, first = '', second = '', each] = hit,
      coinIn = (part: string): boolean => part.split(/[^a-z0-9]+/i).some((w) => known(w) !== null),
      // "1000 each" is said once, behind the last one.
      much = each && !/\d/.test(first) ? /\s\$?\d[\d.,]*k?(?:\s?(?:usdc?|dollars?|bucks))?$/i.exec(second)?.[0] : '';
    if (coinIn(first) && coinIn(second) && (!each || much))
      return ask('market', 'These are two orders. Which one first?', [`${first}${much}`, second]);
  }
  if ((hit = RISK.exec(text))) {
    const coin = known(hit[2]),
      tail = tailOf(hit[3]!);
    if (!coin || !tail || tail.own || tail.sum) return null;
    const much = hit[1]!.replace(/\s?percent/i, '%').replace(/ of .*$/i, ''),
      risk = much.endsWith('%') ? much : dollars(much.replace(/\s?(?:usdc?|dollars?|bucks)$/i, ''), 'dollars'),
      next = (['long', 'short'] as const).map((side) => together(`${side} ${coin} risk ${risk}`, behind(side, tail)));
    return next.includes(null) ? null : ask('market', 'Long or short?', next);
  }
  if ((hit = BACKED.exec(text))) {
    const coin = known(hit[3]),
      tail = tailOf(hit[6]!);
    return coin && tail ? staked(hit[4] ? 'long' : 'short', coin, dollars(hit[1]!, hit[2]), tail) : null;
  }
  if ((hit = FELT.exec(text))) {
    const [, name, up, , put, putIn, verb, spend, spendIn, rest] = hit,
      coin = known(name),
      side: Side = up ? 'long' : 'short',
      said = verb && (verb.toLowerCase() === 'short' ? 'short' : 'long'),
      tail = tailOf(rest!);
    return coin && tail && (!said || said === side) ? staked(side, coin, dollars((put ?? spend)!, putIn ?? spendIn), tail) : null;
  }
  if ((hit = MORE.exec(text))) {
    const coin = known(hit[3]);
    return coin ? line(`add ${dollars(hit[1]!, hit[2])} to ${coin}`) : null;
  }
  if ((hit = INTO.exec(text) ?? ON.exec(text))) {
    const coin = known(hit[3]),
      tail = tailOf(hit[4]!),
      sum = dollars(hit[1]!, hit[2]);
    if (!coin || !tail || tail.own || tail.sum) return null;
    // Money that goes into a coin buys it. Money on a coin can be on either way.
    if (/ (?:in|into) /i.test(text.slice(0, text.toLowerCase().indexOf(coin))) && !tail.lev) {
      const more = behind('long', tail);
      // A bare number behind the coin is asked about: "100 sol" would be a hundred of them.
      return more === null ? null : line(`buy ${coin} ${sum}${more}`);
    }
    const next = (['long', 'short'] as const).map((side) => {
      const more = behind(side, { ...tail, lev: null });
      // With a leverage the line still has to ask whose money the sum is, so it says no more than that.
      return more === null
        ? null
        : tail.lev && tail.lev !== '1'
          ? `put ${sum} on ${coin} going ${side === 'long' ? 'up' : 'down'}${more} ${tail.lev}x`
          : `${side} ${coin} ${sum}${more}`;
    });
    return ask('market', `Should ${hit[3]!} go up or down?`, next);
  }
  if (
    /\b(?:if|when|once|as soon as|(?:and|then|but) (?:then )?(?:sell|close|exit|cut|get (?:me )?out))\b/i.test(text) &&
    (hit = UNTIL.exec(text))
  ) {
    const coin = known(hit[5]),
      side: Side = hit[1]!.toLowerCase() === 'short' ? 'short' : 'long',
      tail = tailOf(hit[6]!),
      sum = hit[2] ? dollars(hit[2], hit[3]) : tail?.sum;
    if (coin && !tail && hit[2] && ENDS.test(hit[6]!) && !hit[6]!.split(/[^a-z0-9]+/i).some((w) => known(w))) {
      // The end was said in words nobody can work out. The trade is never offered as if it hadn't been.
      const much = hit[4] ? `${coin} ${dollars(hit[2], hit[3])}` : counted(coin, dollars(hit[2], hit[3]));
      return ask(
        'stop',
        'When should it end? Say a price, or how far it may go against you.',
        ['2%', '5%', '10%'].map((x) => `${side} ${much} stop ${x}`),
      );
    }
    if (!coin || !tail || !tail.ends.length || tail.own || (hit[2] && tail.sum)) return null;
    // A coin that is bought to own takes no exit with it, and one that was said is never left out. So this is the trade that can carry it.
    const front = `${side} ${hit[2] && !hit[4] ? counted(coin, sum!) : `${coin}${sum ? ` ${sum}` : ''}`}`,
      made = (t: Tail): string | null => together(front, behind(side, t)),
      open = there(tail, made),
      whole = made(tail);
    return open ?? (whole === null ? null : line(whole));
  }
  if ((hit = PROFIT.exec(text))) {
    const coin = known(hit[1]);
    return coin ? ask('size', 'How much of it?', [`close 25% ${coin}`, `close half ${coin}`, `close ${coin}`]) : null;
  }
  if ((hit = DIP.exec(text))) {
    const coin = known(hit[1]),
      tail = tailOf(hit[2]!),
      more = tail && behind('long', tail);
    if (!coin || !tail || more === null || tail.own || tail.lev) return null;
    if (!tail.sum) return ask('size', 'How much, and at which price?', []);
    return tail.at ? line(`buy ${coin} ${tail.sum}${more}`) : ask('price', 'At which price?', []);
  }
  if ((hit = OWNED.exec(text)) && /\b(?:own|margin|collateral|my)\b/i.test(hit[3]!)) {
    const coin = known(hit[2]),
      tail = tailOf(hit[3]!),
      side: Side = hit[1]!.toLowerCase() === 'short' ? 'short' : 'long';
    if (!coin || !tail?.own) return null;
    if (!tail.lev)
      return ask(
        'size',
        'At how many times your own money?',
        ['2x', '5x', '10x'].map((x) => `${text} ${x}`),
      );
    const all = held(tail.own, tail.lev),
      more = behind(side, tail);
    return all && more !== null ? line(`${side} ${coin} $${all}${more}`) : null;
  }
  if ((hit = TWO.exec(text))) {
    const [, first, second] = hit,
      names = (part: string): boolean => part.split(/[^a-z0-9]+/i).some((w) => known(w) !== null);
    if (names(first!) && names(second!)) return ask('market', 'These are two orders. Which one first?', [first!, second!]);
  }
  return null;
}
