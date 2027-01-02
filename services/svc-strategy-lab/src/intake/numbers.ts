import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { Expr, Rules } from '@intafaced/strategy-lab-contract';
import { ZONES, ZONE_NAMES } from '../format/local-time.js';

/**
 * What the numbers in somebody's words are. An offer changes words, but it never makes a price of an hour, or a fall of 25% of the 25%
 * that go into a trade.
 */
const PLACES = ZONE_NAMES.map((name) => ZONES[name].said).join('|');
/** "My time", "Sydney time", and no "first time". */
const CLOCK =
  '(?!(?:\\w+ )?(?:first|second|third|last|next|any|some|every|each|this|that|same|one|a|the|at|by|of|in|more|for)\\b)(?:\\w+ ){1,2}time\\b';
const HOUR = new RegExp(
  `^ ?(?::|(?:am|pm|a\\.m|p\\.m|utc|gmt|oclock|o'clock|h)\\b|(?:oclock )?(?:in the (?:morning|afternoon|evening)|at night|tonight)\\b|(?:in )?(?:${PLACES})\\b|${CLOCK})`,
);
const MONEY = '(?:my|the|our) (?:\\w+ )?(?:money|account|cash|capital|balance|equity|funds|savings|portfolio|wallet|stack)';
const SHARE = new RegExp(
  `^ ?(?:(?:percent|%|usd|dollars?|bucks) ?)?(?:of (?:it|everything|${MONEY})|worth\\b|per trade|each\\b|a trade)|^ ?(?:percent|%) in(?:to)? (?!(?:a|an|the|one|\\d+)\\b)`,
);
const PUT =
  /\b(?:put|puts|putting|invest|investing|stick|throw|use|using|with|risk|risking|bet|spend)(?: (?:just|only|about|around|up|to|like|my))* \$?$/;
const COUNT =
  /^ ?-?(?:(?:straight|consecutive|red|green|more|full|higher|lower) )*(?:candles?|bars?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|times?|x|closes|trades?|ema|sma|ma|wma|period)\b/;
const STOP = /\b(?:stop|stops|stop loss|sl|cut|cut it|bail)(?: (?:loss|is|at|of|=|:|set|to|it|the|a|below|above|under))* \$?$/;
const TARGET = /\b(?:tp|take|target|take profit|profit|goal|targets)(?: (?:profit|is|at|of|=|:|set|to|it|the|a|above|below|over))* \$?$/;

export type Kind = 'hour' | 'share' | 'count' | 'stop' | 'target' | 'percent' | 'plain';
/** Each number as the lab writes it, and every kind it stands for in these words. */
export function kindsOf(text: string): ReadonlyMap<string, ReadonlySet<Kind>> {
  const s = text.toLowerCase();
  const kinds = new Map<string, Set<Kind>>();
  for (const found of s.matchAll(/(?<![\w.])\$?(\d{1,15}(?:\.\d{1,8})?)/g)) {
    const [all, digits = ''] = found;
    const [before, after] = [s.slice(Math.max(0, found.index - 60), found.index), s.slice(found.index + all.length)];
    const kind: Kind = HOUR.test(after)
      ? 'hour'
      : COUNT.test(after)
        ? 'count'
        : SHARE.test(after) || PUT.test(before)
          ? 'share'
          : STOP.test(before) || /^ ?(?:%|percent) (?:stop|sl)\b/.test(after)
            ? 'stop'
            : TARGET.test(before) || /^ ?(?:%|percent) (?:target|tp|take|profit)\b/.test(after)
              ? 'target'
              : /^ ?(?:%|percent)/.test(after)
                ? 'percent'
                : 'plain';
    const n = formatAmount(parseAmount(digits));
    kinds.set(n, (kinds.get(n) ?? new Set()).add(kind));
  }
  return kinds;
}

const PRICE =
  /\bprice (?:is |rises |falls )?(?:to |at |(?:at or )?(?:above|below) |crosses (?:above|below) )(\d+(?:\.\d+)?)(?![\d.]*(?:%| percent| [A-Z]{2,4}\b| day| bar| hour))/g;
const MOVE = /\b(?:falls|rises|up|down|drops) (\d+(?:\.\d+)?)%|\b(\d+(?:\.\d+)?)% (?:above|below)/g;
/** Whether an offer uses a number of theirs for something it never stood for. */
export function swapsANumber(theirs: string, offered: string): boolean {
  const kinds = kindsOf(theirs);
  const isOnly = (digits: string | undefined, allowed: readonly Kind[]): boolean => {
    const its = digits === undefined ? undefined : kinds.get(formatAmount(parseAmount(digits)));
    return its !== undefined && ![...its].some((kind) => allowed.includes(kind));
  };
  return (
    [...offered.matchAll(PRICE)].some(([, n]) => isOnly(n, ['plain', 'stop', 'target'])) ||
    [...offered.matchAll(MOVE)].some(([, a, b]) => isOnly(a ?? b, ['percent', 'plain']))
  );
}

const HOUR_ALONE = new RegExp(
  `\\bat (\\d{1,2}(?: ?(?:oclock|o'clock))? (?:tonight|${CLOCK}))|\\bat (\\d{1,2} (?:oclock|o'clock))(?! (?:utc|gmt|(?:in )?(?:${PLACES}))\\b)`,
  'i',
);
/** "At 8 my time": an hour, and nobody can know which one. */
export function hourWithoutPlace(theirs: string): string | null {
  const [, there, plain] = HOUR_ALONE.exec(theirs) ?? [];
  return there ?? plain ?? null;
}
const TONIGHT = new RegExp(
  `\\btonight,? (?:(?:at|around|about|by) )+(?!(?:1[3-9]|2\\d):)\\d{1,2}(?::\\d\\d)?(?![:.,]?\\d| ?(?:%|percent\\b|[ap]\\.?m\\b|utc\\b|gmt\\b|(?:in )?(?:${PLACES})\\b))`,
  'i',
);
/** "Tonight at 8" is an hour as well, and never a price: that is asked before anybody reads the 8 as one. */
export const hourTonight = (theirs: string): string | null => TONIGHT.exec(theirs)?.[0] ?? null;
export const WHICH_HOUR =
  'the lab cannot know which hour that is. Say it in UTC or with its place, as "at 8:00 UTC" or "at 8:00 New York time"';

/** The numbers these rules hold the price against. */
function levelsIn(rules: Rules): string[] {
  const isPrice = (e: Expr | undefined): boolean => e !== undefined && 'price' in e && e.price !== 'volume';
  const levels: string[] = [];
  const look = (e: Expr | undefined): void => {
    if (e === undefined) return;
    const [a, b] = 'op' in e ? [e.a, e.b] : 'fn' in e ? [e.args[0], e.args[1]] : [];
    const isHeldAgainst = ('op' in e && /^[<>]/.test(e.op)) || ('fn' in e && e.fn.startsWith('cross'));
    if (isHeldAgainst && isPrice(a) && b !== undefined && 'num' in b) levels.push(b.num);
    for (const one of [a, b, 'not' in e ? e.not : undefined, 'of' in e ? e.of : undefined]) look(one);
  };
  for (const rule of [rules.enterLong, rules.enterShort, rules.exitLong, rules.exitShort]) look(rule);
  return levels;
}

/** "At support 40, stop at 38": a number taken as percent that lies so near to a price of theirs that it is one too. */
export function percentThatIsAPrice(notes: readonly string[], rules: Rules): string | null {
  const taken = notes.flatMap((note) => /^"[^"]* (\d+(?:\.\d+)?)" is read as [\d.]+%, because /.exec(note)?.slice(1) ?? []);
  const levels = levelsIn(rules).map(Number);
  return taken.find((n) => levels.some((level) => Number(n) > level / 2 && Number(n) < level * 2)) ?? null;
}

/** A price in these rules that is no price in the words they were read from, as the 8 of "at 8 my time". */
export function priceThatIsNone(theirs: string, rules: Rules): string | null {
  const kinds = kindsOf(theirs);
  return (
    levelsIn(rules).find((level) => {
      const its = kinds.get(formatAmount(parseAmount(level)));
      return its !== undefined && [...its].every((kind) => kind === 'hour' || kind === 'share' || kind === 'count');
    }) ?? null
  );
}
