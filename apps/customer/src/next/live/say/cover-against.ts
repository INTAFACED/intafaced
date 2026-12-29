/**
 * What an order may never do against the words it came from, whichever reader made it: close what was to be left alone, take a stop away nobody wanted
 * gone, take a price for an amount, sell for a sentence that only spoke of a profit. Each finds one contradiction, and then it is asked.
 */
import { patterned } from './patterns';
import type { Market } from '../../plug';
import { NAMES } from './cover-lists';
import { said as basesIn } from './cover-pick';
import { parse, text, ZERO, type Look, type Mine } from './seen';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  baseOf = (id: string): string => id.replace(/^[a-z0-9]+:/i, '').replace(/-[A-Z]+$/, ''),
  figure = (x: string): string => x.replace(/,(?=\d{3})/g, '').replace(',', '.'),
  ONE_OF = `(?:(?:my|the|mein\\p{L}*|die|den|das|der) )?(?:${NAMES})(?:[- ](?:long|short|trade|position|coins?))?`,
  LIST = `${ONE_OF}(?:(?:,| and| und|, and| or| oder| &) ${ONE_OF}){0,4}`,
  /** "Leaving Tesla and the S&P untouched", "Gold bleibt". */
  LEFT: readonly RegExp[] = [
    patterned(
      `(?<!\\p{L})(?:keep(?:ing)?|leav(?:e|ing)|except(?: for)?|besides|apart from|other than|but not|lass(?:e|t|en)?|behalt(?:e|en)?|außer|ausser|bis auf|aber nicht) (?<x>${LIST})(?!\\p{L})`,
      'giu',
    ),
    patterned(
      `(?<x>${LIST}) (?:can |kann |soll |sollen |dürfen |darf |should |may )?(?:stays?|remains?|keeps? running|untouched|bleib(?:t|en)|läuft weiter|laufen weiter|unberührt|unangetastet|in ruhe)(?!\\p{L})`,
      'giu',
    ),
  ],
  STOP = 'stopp?(?:s|es)?(?:[- ]?loss(?:es)?)?|\\p{L}*stopp?s?|sl|protection|absicherung|schutz',
  TARGET = 'targets?|ziele?|\\p{L}*ziel|tp|take[- ]?profits?',
  AWAY =
    "remov\\p{L}*|cancel\\p{L}*|delet\\p{L}*|drop|dropping|kill|scrap|scratch|lose|ditch|clear|rip|rips?|strip|yank|bin|pull|pulling|take|taking|tak|get rid|rid|no|without|off|gone|away|out|free|weg|raus|runternehm\\p{L}*|runter|ohne|streich\\p{L}*|lösch\\p{L}*|entfern\\p{L}*|kein\\p{L}*|nimm|nehm\\p{L}*|runter|wegnehm\\p{L}*|aufheb\\p{L}*|heb|abschaff\\p{L}*|schmeiß\\p{L}*|kick|dump|disable|undo|dont need|don['’]t (?:want|need)|brauch\\p{L}* (?:kein\\p{L}*|nicht)",
  MONEY = w(
    'euros?|eur|€|pounds?|gbp|quid|francs?|franken|chf|yen|yuan|rupees?|rupien?|rubel|rubles?|roubles?|dirhams?|lira|krone|kroner|baht|pesos?|zloty|kronen|sterling|pfund',
  ),
  COINS = w('coins?|münzen?|tokens?|spot'),
  A_TRADE = w(
    '\\p{L}*trades?|positions?|\\p{L}*position(?:en)?|longs?|shorts?|bets?|\\p{L}*wetten?|leveraged?|\\p{L}*hebel\\p{L}*|perps?|futures?|margin',
  ),
  SELL_ONLY = w('sell|selling|sold|verkauf\\p{L}*'),
  SHUT = w(
    'close[sd]?|closing|shut|exit|cover|out|buy back|short|schlie(?:ß|ss)\\p{L}*|geschlossen|beend\\p{L}*|glatt\\p{L}*|raus|dicht|zu|eindecken|trade|position',
  ),
  BUYS = w(
    'buy|buying|buys|bids?|kauf\\p{L}*|käufe|get|grab|add|more|purchase|invest\\p{L}*|hol\\p{L}*|nachkauf\\p{L}*|long|accumulate|pick up|limit|orders?|stack|dca|in|rein|für|for|into',
  ),
  AGAIN = w(
    'no|wait|actually|sorry|nee?|nein|doch|make (?:it|that|the)|i mean|meant|lieber|rather|instead|quatsch|moment|korrektur|correction|scratch',
  ),
  GERMAN_PROFIT =
    /(?<!\p{L})(?:gewinne?|profits?|gains?)(?: \p{L}+)? (?:bei|at|ab|von|of) (?:\$ ?(?<a>\d[\d.,]*\d|\d)|(?<b>\d[\d.,]*\d|\d) ?(?:\$|dollars?|bucks))(?!\p{L})/iu,
  OF_MARGIN = /(?<n>\d+(?:[.,]\d+)?) ?(?:%|percent|prozent)[^.,;!?\d]{0,24}(?:margin|marge|sicherheit|collateral|einsatz|stake)(?!\p{L})/iu;

const SELL_TOO =
  /(?<!\p{L})(?:sell|verkaufe?|dump|close|schließe?) (?!orders?|limits?|auftr)(?:[\p{L}\d.,]+ ){0,4}(?:coins|münzen|trade|long|short)(?! ?(?:order|auftrag|limit|buy|sell))[^.;!?]*(?<!\p{L})(?:and|und|then|dann)(?!\p{L})/iu;
const FALLS = w('crash\\p{L}*|plummet\\p{L}*|tank(?:s|ing)?|tumbl\\p{L}*|collaps\\p{L}*|going down|goes down|bearish|overvalued|overpriced|abst(?:ü|ue)rz\\p{L}*|einbr(?:e|i)ch\\p{L}*|zusammenbr\\p{L}*|(?:geht|geh) (?:es )?(?:runter|bergab|abwärts)|überbewertet|zu teuer'),
  RISES = w('moon(?:s|ing)?|rall(?:y|ies|ying)|bullish|undervalued|going up|goes up|soar\\p{L}*|(?:geht|geh) (?:es )?(?:rauf|hoch|bergauf|aufwärts|ab)|durchstart\\p{L}*|unterbewertet'),
  IN_LONG = w('buy\\p{L}*|long\\p{L}*|kauf\\p{L}*|dip|coins?|münzen|shares?|aktien?|if|when|once|wenn|falls|sobald|after|nach|get(?:ting)? some|anyway|trotzdem'),
  IN_SHORT = w('short\\p{L}*|sell\\p{L}*|bet against|against|gegen|puts?|fad(?:e|ing)|leerverk\\p{L}*|if|when|once|wenn|falls|sobald|after|nach|fall\\p{L}*|down|runter'); // prettier-ignore
const TAKES = /(?<!\p{L})(?:take|nimm|nehme?|grab)(?: me| mir)? (?<n>\d+)(?=[\s.!,]*$)/iu;
export interface Against {
  readonly words: string;
  readonly next?: readonly string[];
}
export function against(
  s: Mine,
  look: Look,
  all: readonly Market[],
  sentence: string,
  figured: string,
  lines: readonly string[],
): Against | null {
  // What is left alone, and is gone.
  // Coins that stay say nothing of the trade in the same market, and the other way round.
  const left = new Set(
    LEFT.flatMap((one) => [...sentence.matchAll(one)]).flatMap((m) => {
      const x = m.groups!['x']!,
        coins = COINS.test(x),
        trade = A_TRADE.test(x);
      return [...basesIn(x, all)].flatMap((b) =>
        coins && !trade ? [`${b}-USDC`] : trade && !coins ? [`${b}-PERP`] : [`${b}-USDC`, `${b}-PERP`],
      );
    }),
  );
  if (left.size) {
    const rest = LEFT.reduce((x, one) => x.replace(one, ' '), sentence),
      again = basesIn(rest, all);
    for (const l of lines) {
      // A part of one that stays may go: "the S&P can stay, but only half".
      const id = /^close (?:(?:exactly |\$)[\d.]+ (?:of )?)?(\S+-(?:PERP|USDC))/.exec(l)?.[1]?.replace(/^[a-z0-9]+:/i, '');
      if (id && left.has(id) && !again.has(baseOf(id)))
        return { words: 'Which ones should close?', next: s.pos.filter((p) => !left.has(p.market.replace(/^[a-z0-9]+:/i, ''))).slice(0, 4).map((p) => `close ${p.market}`) }; // prettier-ignore
    }
  }
  // "All three that have a stop": nothing says that the stop itself should go.
  for (const [is, name] of [
    ['stop', STOP],
    ['target', TARGET],
  ] as const)
    if (
      lines.some((l) => patterned(`(?<!\\S)no ${is}(?!\\S)`).test(l) && /^\S+ /.test(l) && !/^(?:buy|long|short) /.test(l)) &&
      !patterned(
        `(?<!\\p{L})(?:${AWAY})(?!\\p{L})(?:[^.;!?]|\\.(?=\\d)){0,60}(?<!\\p{L})(?:${name})(?!\\p{L})|(?<!\\p{L})(?:${name})(?!\\p{L})(?:[^.;!?]|\\.(?=\\d)){0,60}(?<!\\p{L})(?:${AWAY})(?!\\p{L})`,
        'iu',
      ).test(sentence)
    )
      return { words: `Close them, or take the ${is} away?` };
  if (lines.includes('cancel all') && s.orders.length > 1 && w('one of|eine[nrs]? (?:von|meiner|der)|any one').test(sentence))
    return { words: 'Which order?', next: s.orders.slice(0, 4).map((o) => `cancel ${o.market}`) };
  // Money that isn't dollars, and an order in dollars.
  if (MONEY.test(sentence) && lines.some((l) => /\$/.test(l)) && !w('dollars?|bucks|usdc?').test(sentence) && !/\$/.test(sentence))
    return { words: 'How much is that in dollars?' };
  // "Bring the Hype long down to 6": six of them, or six dollars.
  const to =
    /(?<!\p{L})(?:down to|to|auf)(?: just| only| nur)? (?<n>\d[\d.,]*\d|\d)(?![\d.,]*\d| ?(?:%|percent|prozent|\$|dollars?|bucks|x(?!\p{L})|fach|mal|times))/iu.exec(
      figured,
    )?.groups!['n'];
  if (to && !/\$/.test(sentence))
    for (const l of lines) {
      const m = /^close (?:\$[\d.]+|[\d.]+%) (\S+-PERP)$/.exec(l),
        p = m && s.pos.find((x) => x.market === m[1]);
      if (p && p.size > parse(figure(to)))
        return {
          words: `Down to ${figure(to)} ${baseOf(p.market)}, or to $${figure(to)}?`,
          next: [`close exactly ${text(p.size - parse(figure(to)))} ${p.market}`, l],
        };
    }
  // "Sell my coins and drop the sell order for them": both, and not the order alone.
  if (lines.every((l) => l.startsWith('cancel ')) && SELL_TOO.test(sentence))
    return { words: 'Cancel the order, and sell or close too? Say that one alone first.' };
  // "Short eighty, double": at twice.
  if (
    w('double|twice|twofold|doppelt\\p{L}*|zweifach').test(sentence) &&
    lines.some((l) => /^(?:long|short) /.test(l)) &&
    !lines.some((l) => / \d+(?:\.\d+)?x(?: |$)/.test(l)) &&
    !s.pos.some((p) => lines.some((l) => `${l} `.includes(` ${p.market} `)))
  )
    return { words: 'Double: is that 2× leverage, or twice the amount?' };
  // "Gold is about to crash, get me in": nothing in it goes up.
  const way = lines.map((l) => /^(?:if [^,]*, )?(long|short|buy) /.exec(l)?.[1]).filter((x) => x !== undefined);
  if (way.length === 1 && lines.length === 1) {
    const falls = FALLS.test(sentence),
      rises = RISES.test(sentence);
    if (
      (way[0] !== 'short' && falls && !rises && !IN_LONG.test(sentence)) ||
      (way[0] === 'short' && rises && !falls && !IN_SHORT.test(sentence))
    )
      return { words: 'Up or down?', next: [lines[0]!.replace(way[0]!, 'long'), lines[0]!.replace(way[0]!, 'short')] };
  }
  for (const l of lines) {
    // "Sized so a drop to 47k loses 80": a price is no amount.
    const open = /^(?:buy|long|short) (\S+) \$([\d.]+)(?: |$)/.exec(l),
      now = open ? look.mark(open[1]!) : null;
    if (open && now !== null && now > parse('100')) {
      const much = parse(open[2]!);
      if (
        much * 10n > now * 7n &&
        much * 10n < now * 13n &&
        !patterned(`\\$ ?${open[2]!}(?![\\d.])|(?<![\\d.])${open[2]!} ?(?:\\$|dollars?|bucks|usdc?)(?!\\p{L})`, 'iu').test(
          figured.replace(/,(?=\d{3})/g, ''),
        ) &&
        w(`(?:to|hits?|reach\\p{L}*|unter|über|at|bei|auf|below|above) ${open[2]!}`).test(figured.replace(/,(?=\d{3})/g, ''))
      )
        return { words: `${text(much)}: is that the price, or $${text(much)} to put in?` };
    }
    // "Lose 40 percent of the margin at most" puts no 40 dollars in.
    const sum = /\$([\d.]+)/.exec(l)?.[1];
    if (
      sum &&
      !/\$|(?<!\p{L})(?:dollars?|bucks|usdc?)(?!\p{L})/iu.test(sentence) &&
      patterned(`(?<![\\d.,])${sum.replace('.', '[.,]')} ?(?:%|percent|prozent)`, 'iu').test(figured)
    )
      return { words: `${sum}% of what?` };
    // An order is seldom moved that far from what it costs now.
    const moved = /^move (\S+) order to ([\d.]+)$/.exec(l),
      stays = moved && s.orders.find((o) => baseOf(o.market).toLowerCase() === moved[1]!.toLowerCase()),
      at = stays ? look.mark(stays.market) : null;
    if (moved && at !== null && (parse(moved[2]!) * 10n > at * 14n || parse(moved[2]!) * 10n < at * 6n))
      return { words: `${moved[2]!}: is that the price, or how much?` };
    // "Take 100": of them, or dollars.
    if (open && TAKES.exec(figured)?.groups!['n'] === open[2] && !/\$|(?<!\p{L})(?:dollars?|bucks|worth|usdc?)(?!\p{L})/iu.test(sentence))
      return { words: `${open[2]!} ${baseOf(open[1]!)}, or $${open[2]!} of it?` };
    // "Take profit at 50% of margin" is no half of the trade.
    const part = /^close ([\d.]+)% \S+-PERP$/.exec(l),
      of = OF_MARGIN.exec(figured)?.groups!['n'];
    if (part && of && parse(part[1]!) === parse(of.replace(',', '.'))) return { words: `${of}% of the trade, or of your margin?` };
    // "90 dollars of it back to me", and no word of closing.
    if (
      /^close \$[\d.]+ \S+-PERP$/.test(l) &&
      w('back|zurück|return').test(sentence) &&
      // Said with the margin it is margin, and is put right further on.
      !w(
        'margin|marge|einsatz(?:es)?|sicherheit|collateral|stake|close|sell|cut|trim|off|reduce|verkauf\\p{L}*|schließ\\p{L}*|reduzier\\p{L}*|kürz\\p{L}*',
      ).test(sentence)
    )
      return { words: 'Margin back, or a part of the trade closed?' };
    // "Sell dogecoin", by somebody who is short of it.
    const gone = /^close (\S+-PERP)$/.exec(l)?.[1],
      short = gone && s.pos.find((p) => p.market === gone && p.dir === -1);
    if (short && lines.length === 1 && SELL_ONLY.test(sentence) && !SHUT.test(sentence))
      return { words: `You are short ${baseOf(gone)} already. Close that, or sell more?`, next: [l] };
    // Coins can't have a stop here, and the trade beside them isn't meant.
    const guard = /^(\S+)-PERP stop [\d.]+$/.exec(l)?.[1];
    if (guard && COINS.test(sentence) && !A_TRADE.test(sentence) && s.coins.some((c) => baseOf(c.market) === baseOf(guard)))
      return { words: `Coins can’t have a stop here. Put it on the ${baseOf(guard)} trade instead?`, next: [l] };
    const won = GERMAN_PROFIT.exec(figured)?.groups,
      aim = / target ([\d.]+)(?: |$)/.exec(l)?.[1];
    if (won && aim && parse(aim) === parse(figure((won['a'] ?? won['b'])!)))
      return { words: `${aim}: is that the price, or what it should make?` };
    // Three figures beside three prices, by somebody who has the coins: nothing says "buy".
    const up = /^if (\S+)-(?:usdc|perp) rises to [\d.]+, buy /.exec(l)?.[1];
    if (up && !BUYS.test(sentence) && s.coins.some((c) => baseOf(c.market).toLowerCase() === up))
      return { words: `Buy more ${up.toUpperCase()}, or sell what you have?` };
  }
  // "Both, the coins and the trade".
  if (
    lines.length === 1 &&
    /^close \S+$/.test(lines[0]!) &&
    s.pos.length + s.coins.filter((c) => c.amount > ZERO).length > 1 &&
    w('beides|both of (?:them|it)|all the things|all of (?:the|my) (?:things|stuff)').test(sentence) &&
    !basesIn(sentence, all).size
  )
    return {
      words: 'Which two?',
      next: [...s.pos.map((p) => `close ${p.market}`), ...s.coins.map((c) => `close ${c.market}`)].slice(0, 4),
    };
  // Said once and then put right: two stops for one trade are never both meant.
  const stops = lines.flatMap((l) => /^(\S+-PERP) (?:.* )?stop ([\d.]+)/.exec(l)?.slice(1, 3).join(' ') ?? []),
    ids = stops.map((x) => x.split(' ')[0]);
  if (new Set(ids).size < ids.length && !AGAIN.test(sentence)) return { words: 'Which stop? There are two.' };
  return null;
}
/** "A 4% stop, no wait, 2.5": of two stops for one trade the last one counts. */
export function lastOnly(lines: readonly string[], sentence: string): readonly string[] {
  if (!AGAIN.test(sentence)) return lines;
  return lines.filter((l, i) => {
    const m = /^(\S+-PERP) stop [\d.]+$/.exec(l);
    return !m || !lines.slice(i + 1).some((k) => k.startsWith(`${m[1]!} stop `));
  });
}
