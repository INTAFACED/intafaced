/**
 * Counts and shares in the words, held against the order: "two thousand of the little guys" are coins and no dollars, "three equal bids" share what is said
 * once, "my winner" is one of them. Where the order says otherwise it is asked, and never done.
 */
import type { Market } from '../../plug';
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';
import { patterned } from './patterns';
import { ONE, parse, text, ZERO, type Mine } from './seen';

export interface Tally {
  readonly words: string;
  readonly next?: readonly string[];
}
const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  /** "30 dollars out of my Bitcoin coins". */
  FROM_OWN = w(`(?:aus|von|vom|from|out of) (?:mein(?:e[nmrs]?)?|my) (?:\\p{L}+ )?${NAMES}`),
  SOME = w('(?:some|a bit of|a little|bit of|etwas|bisschen|ein paar|a few|n paar) (?:cash|money|geld|kohle|dollars?|bucks|change|asche)'),
  ONE_OF = w(
    '(?:the|my) other (?:long|short|trade|position|one)|den anderen (?:long|short|trade)|die andere position|(?:my|the|that) (?:\\p{L}+ )?(?:winner|loser)(?:[- ](?:trade|long|short|position))?|(?:mein|meinen|den|der) (?:\\p{L}+ )?(?:gewinner|verlierer)(?:[- ](?:trade|long|short|position))?',
  ),
  PARTED = w(
    'split|spread|scale|verteil\\p{L}*|aufgeteilt|aufteilen|equal(?:ly)?|(?:gleiche|gleich große)n? (?:teile|orders?|aufträge)|in (?:zwei|drei|vier) teilen?|(?:into|in|over|across) (?:two|three|four|2|3|4) (?:\\p{L}+ )?(?:orders?|bids|buys|parts|steps|lots|tranches|entries)',
  ),
  EACH = w('each|apiece|je|jeweils|every|jede[rsnm]?|pro'),
  NOT_WAITING = w(
    '(?:aren[’\\x27]?t|not|nicht) (?:\\p{L}+ ){0,3}(?:for sale|waiting|in (?:the|an|my) order|on (?:the )?(?:offer|market)|verkauf|angeboten|order|auftrag)',
  ),
  OTHERS = patterned(
    `(?<!\\p{L})(?<!(?:keep|leave|lass|lasse|behalt|behalte|hold|not|nicht) )(?:the|die|my|meine|den|all|alle) (?:others|rest|(?:other|anderen|übrigen|restlichen) (?:longs|shorts|trades|positions|positionen|ones|two|three|four|five|zwei|drei|vier|fünf)|(?:anderen|übrigen|restlichen)(?! (?:long|short|trade|position)(?!\\p{L})))(?! (?:one|can|could|may|stays?|bleib\\p{L}*|lauf\\p{L}*|läuft|alone|open|offen|running|behalten|stehen|untouched|in ruhe|darf|dürfen|sollen? (?:bleiben|laufen)))(?!\\p{L})`,
    'iu',
  ),
  TWICE = w('double|twice|doppelt\\p{L}*|verdoppel\\p{L}*|two times|zweifach\\p{L}*');

export function tallied(s: Mine, all: readonly Market[], sentence: string, lines: readonly string[]): Tally | null {
  const figures = compileSpokenNumbers(sentence).replace(/,(?=\d{3})/g, ''),
    one = lines.length === 1 ? lines[0]! : '',
    buys = /^buy (\S+) \$([\d.]+)/.exec(one),
    opened = /^(?:buy|long|short) (\S+) \$([\d.]+)/.exec(one);
  if (buys && FROM_OWN.test(sentence) && s.coins.some((c) => c.market === buys[1] && c.amount > ZERO))
    return {
      words: `Sell $${buys[2]!} of your ${baseOf(buys[1]!)}, or buy more?`,
      next: [`close $${buys[2]!} ${buys[1]!}`, one],
    };
  if (
    opened &&
    patterned(
      `(?<![\\d.$])${opened[2]!.replace('.', '[.,]')} (?:of (?:the|them|those|these)|davon|stück|pieces|coins|units)(?!\\p{L})`,
      'iu',
    ).test(figures) &&
    !patterned(`\\$ ?${opened[2]!.replace('.', '\\.')}`).test(figures)
  )
    return {
      words: `${opened[2]!} ${baseOf(opened[1]!)}, or $${opened[2]!} of it?`,
      next: [
        one
          .replace(`$${opened[2]!}`, '')
          .replace(/^(\w+) /, `$1 exactly ${opened[2]!} `)
          .replace(/ {2,}/g, ' ')
          .trim(),
        one,
      ],
    };
  if (SOME.test(sentence) && !/\d/.test(figures) && lines.some((l) => /^(?:buy|long|short) \S+ (?:\$|\d)/.test(l)))
    return { words: 'How much exactly?' };
  const gone = lines.flatMap((l) => /^close (?:[\d.]+% )?(\S+-PERP)$/.exec(l)?.[1] ?? []);
  if (gone.length > 1 && gone.length === lines.length && ONE_OF.test(sentence) && !w('and|und|both|beide\\p{L}*|all|alle').test(sentence))
    return { words: 'Which one?', next: [...lines] };
  const sums = lines.map((l) => /^(?:long|short|buy) (\S+) \$([\d.]+)(?: |$)/.exec(l));
  if (sums.length > 1 && sums[0] && PARTED.test(sentence) && !EACH.test(sentence)) {
    const [, , n] = sums[0];
    if (
      sums.every((m) => m?.[2] === n) &&
      figures.split(/[^\d.]+/).filter((x) => x === n).length === 1 &&
      !patterned(`(?:of|zu|à|über|mit) \\$?${n!.replace('.', '\\.')}`).test(figures)
    )
      return { words: `$${n!} each, or $${n!} for all of them together?` };
  }
  const coins = /^close (\S+-USDC)(?: at [\d.]+)?$/.exec(one)?.[1];
  if (coins && NOT_WAITING.test(sentence) && s.orders.some((o) => o.market === coins && o.side === 'sell'))
    return { words: `How many ${baseOf(coins)}? Some of them wait in an order.` };
  // "Nvidia is my core, but the other longs, kill them".
  if (gone.length === 1 && lines.length === 1 && s.pos.length > 1 && OTHERS.test(sentence))
    return {
      words: 'Which ones should close?',
      next: s.pos
        .filter((p) => p.market !== gone[0])
        .slice(0, 4)
        .map((p) => `close ${p.market}`),
    };
  // An order moved to where it stands already: something else was meant.
  for (const l of lines) {
    const m = /^move (\S+) order to ([\d.]+)$/.exec(l);
    if (!m) continue;
    const there = s.orders.filter((o) => baseOf(o.market).toLowerCase() === baseOf(m[1]!).toLowerCase() && o.price);
    if (there.length && there.every((o) => parse(o.price!) === parse(m[2]!)))
      return {
        words: `The order for ${baseOf(there[0]!.market)} waits at ${m[2]!} already. Cancel it?`,
        next: [`cancel ${there[0]!.market}`],
      };
  }
  // "Double leverage" on a trade that has more than two times already.
  const lever = /^(\S+-PERP) 2x$/.exec(one)?.[1],
    held = lever && s.pos.find((p) => p.market === lever);
  if (held && held.lev && held.lev >= 2n * ONE && TWICE.test(sentence))
    return {
      words: `2×, or twice the ${text(held.lev)}× it has now?`,
      next: [one, `${held.market} ${text(held.lev * 2n)}x`],
    };
  return null;
}
