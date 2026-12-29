/**
 * Counts and shares in the words, held against the order: "two thousand of the little guys" are coins and no dollars, "three equal bids" share what is said
 * once, "my winner" is one of them. Where the order says otherwise it is asked, and never done.
 */
import type { Market } from '../../plug';
import { NAMES } from './cover-lists';
import { saysBeside } from './cover-sized';
import { compileSpokenNumbers } from './numbers-spoken';
import { patterned } from './patterns';
import { ONE, parse, round, text, ZERO, type Mine } from './seen';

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
  /** "One of the shorts", "einen von den Longs": nobody said which. */
  ANY_ONE = w(
    '(?:(?:just |only |nur )?(?:any )?one|eine[nrsm]?|eins) (?:of|von|aus) (?:the|my|those|these|den|meinen|diesen|allen) (?:\\p{L}+ ){0,2}?(?:longs?|shorts?|trades?|positions?|positionen|coins?|münzen|bets|wetten|ones|winners?|losers?|gewinnern?|verlierern?|aktien|stocks?)|eine[nrsm]? (?:der|meiner|dieser) (?:\\p{L}+ ){0,2}?(?:longs|shorts|trades|positionen|coins|münzen|wetten|gewinner|verlierer|aktien)',
  ),
  COUNT_OF = w(
    `(?<![\\d.,])([2-5]) (?:out )?(?:of|von|aus) (?:the |my |those |these |den |meinen |diesen |all )?(?:[2-9] )?(?:(?!${NAMES}(?!\\p{L}))\\p{L}+ ){0,2}?(?:longs|shorts|trades|positions|positionen|coins|münzen|bets|wetten|orders|aufträgen?|winners|losers|gewinnern?|verlierern?|aktien|stocks)`,
  ),
  /** "The two index and Tesla positions". */
  THE_COUNT = w(
    '(?:the|my|those|these|die|meine|diese|alle|all) ([2-5]) (?:\\p{L}[\\p{L}&-]* (?:and|und) )?(?:\\p{L}+ ){0,2}?(?:longs|shorts|trades|positions|positionen|wetten)',
  ),
  OFF_COINS = w(
    '(?<!(?:not|nicht|and not|but not) )(?:off|from|out of|von|aus) (?:my|the|meinen|den) (?:(?!trade|long|short)\\p{L}+ )?(?:coins?|münzen|tokens?)(?! (?:into|in|to|on|for|bleib|stay))',
  ),
  FROM_COINS = w('(?:from|out of|von|aus) (?:my|the|meinen|den) (?:\\p{L}+ )?(?:coins?|münzen|tokens?)'),
  OPENS = w(
    '(?:re)?buy(?:ing)?|bought|long|short|kauf\\p{L}*|hol\\p{L}*|get|grab|nimm|take|put|add|open|enter|go|geh\\p{L}*|gimme|give|gib|pack|steck\\p{L}*|leg\\p{L}*|nach\\p{L}*|want|will|möchte|bid|ape|throw|stick|setz\\p{L}*|bet|wett\\p{L}*|invest\\p{L}*|spend|worth|dollars?|bucks|of|von|into|in|rein',
  ),
  NOT_WAIT = w(
    '(?:instead of|rather than|no more|stop|without|don[’\\x27]?t|not) wait(?:ing)?|(?:an)?statt (?:zu )?warten|nicht (?:mehr )?(?:länger )?warten|at market|zum markt\\p{L}*',
  ),
  BOTH_WAYS = w('(?:both|each|all|beide[sn]?|alle|jeweils) (?:(?:go|as|als|auf|of them) )*(longs?|shorts?)'),
  A_PART = w(
    '(?:leave|keep|only|just|lass\\p{L}*|behalt\\p{L}*|nur) (?:\\p{L}+ ){0,2}?(?:quarter|viertel|third|drittel|half|hälfte|fifth|fünftel|tenth|zehntel)(?!-)|(?:quarter|viertel|third|drittel|half|hälfte|fifth|fünftel) (?:stays?|bleibt|lassen|behalten)',
  ),
  SHOULD_IT = w(
    `(?:if|when|once|in case|should|wenn|falls|sobald|sollte) (?:(?:it|he|she|they|er|sie|es|the price|der (?:kurs|preis)|the market|der markt|(?:the |der |die |das )?${NAMES}) )(?:(?:goes?|geht|does|should|ever|really|then|doch|noch|nochmal|again|wieder|ein|bisschen|etwas|a|bit|little) ){0,4}(?:falls?|drops?|dips?|fallen|fällt|sinkt|up|down|rises?|climbs?|recovers?|bounces?|jumps?|pumps?|dumps?|crash(?:es)?|tanks?|steigt|steigen|hoch|runter|erholt|breaks? (?:out|down)|turns?|dreht)(?![^,;]{0,14}\\d)`,
  ),
  ANY_WAY = w(
    'which(?:ever|soever) way|either way|whatever (?:way|direction|side)|any direction|egal (?:wie|ob|in welche)|(?:you|du|sie) (?:choose|pick|decide|entscheid\\p{L}*)|long or short|long oder short|hoch oder runter|up or down',
  ),
  TO_CLOSE = patterned(
    `(?<!\\p{L})(?:close|shut|exit|dump|kill|sell|schließ(?:e)?|verkauf(?:e)?) (?:my |the |den |die |das |meine?n? )?(?<x>${NAMES}) (?:long|short|trade|position|coins)(?!\\p{L})`,
    'giu',
  ),
  OF_STAKE = w(
    '(?<a>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent) (?:davon|of (?:it|that)|(?:auf|vom|von|of|on|from) (?:(?:den|dem|meinen|meinem|mein|my|the|what i|was ich) )?(?:einsatz|stake|margin|marge|own money|eigenen? geld|put in|eingesetzt))|(?:einsatz|stake|margin)[^,;.]{0,12} (?:minus|plus|down|up|-|\\+) ?(?<b>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent)',
  ),
  AT_TIMES = w(`(?:my|the|mein(?:e[nmrs]?)?|de[nmr]) (?<n>\\d+)(?: ?x|[- ]?fach(?:e[nmrs]?)?) ${NAMES} (?:long|short|trade|position)`),
  PART_OF_GAIN = w(
    `(?:half|a third|a quarter|die hälfte|hälfte|ein drittel|ein viertel|\\d+ ?(?:%|percent|prozent)) (?:(?:of|from|von|vom) )?(?:(?:the|my|der|den|dem|meinem?|meinen) )?(?:${NAMES} )?(?:profits?|gains?|gewinne?|winnings)`,
  ),
  IN_ORDER = w(
    '(?:the )?(?:ones?|rest|others?|coins) (?:that (?:are|is) )?(?:(?:waiting )?in|from) (?:the|an|my) order|(?:in|aus) der order|im auftrag',
  ),
  DOING = w(
    'buy|bid|kauf\\p{L}*|long|short|at|bei|zu|um|auf|for|für|with|mit|get|grab|hol\\p{L}*|put|add|dollars?|bucks|usd|\\d+ ?x|if|when|wenn|falls|limit',
  ),
  AS_OTHERS = w(
    '(?:the same|them|those|dieselben|die gleichen|das gleiche|sie) (?:(?:again|wieder|all|alle) )?(?:as|als) (?:an? )?(?:longs?|shorts?)',
  ),
  STAKE = '(?:einsatz|stake|margin|marge|collateral|sicherheit|eigenes geld|(?:of )?my own (?:money|cash)|own money)',
  OF_IT = w(
    '(?:down|lose|lost|verlier\\p{L}*|verlor\\p{L}*|gone|weg|loss of|minus|verlust von) (?:an? |ein(?:em)? )?(?:quarter|third|half|fifth|tenth|viertel|drittel|hälfte|fünftel|zehntel|\\d+ ?(?:%|percent|prozent)) (?:of (?:it|that|them)|davon)|(?:quarter|third|half|viertel|drittel|hälfte|fünftel) (?:of (?:it|that|them)|davon) (?:is |ist |has |have |are |sind )?(?:gone|lost|weg|verloren|futsch)',
  ),
  INTO = patterned(
    `(?<!\\p{L})(?:put|stick|throw|pack|steck|park|invest|pour|chuck|roll|whack|bung|goes|geht|gehst|proceeds|money|geld|cash|lot|comes? (?:out|back)|rauskommt|zurückkommt)(?!\\p{L})[^,.;!?]{0,40}(?<!\\p{L})(?:into|in|onto|auf) (?:an? |the |my |einen? |nen? |den |das |new |neuen )*(?<x>${NAMES})(?!\\p{L})`,
    'giu',
  ),
  PARTED = w(
    'across|between|zwischen|altogether|in total|total|zusammen|insgesamt|gesamt|split|spread|scale|verteil\\p{L}*|aufgeteilt|aufteilen|equal(?:ly)?|(?:gleiche|gleich große)n? (?:teile|orders?|aufträge)|in (?:zwei|drei|vier) teilen?|(?:into|in|over|across) (?:two|three|four|2|3|4) (?:\\p{L}+ )?(?:orders?|bids|buys|parts|steps|lots|tranches|entries)',
  ),
  EACH = w('each|apiece|je|jeweils|every|jede[rsnm]?|pro'),
  NOT_WAITING = w(
    '(?:aren[’\\x27]?t|not|nicht) (?:\\p{L}+ ){0,3}(?:for sale|waiting|in (?:the|an|my) order|on (?:the )?(?:offer|market)|verkauf|angeboten|order|auftrag)',
  ),
  OTHERS = patterned(
    `(?<!\\p{L})(?<!(?:keep|leave|lass|lasse|behalt|behalte|hold|not|nicht) )(?:the|die|my|meine|den|all|alle) (?:others|rest|(?:other|anderen|übrigen|restlichen) (?:longs|shorts|trades|positions|positionen|ones|two|three|four|five|zwei|drei|vier|fünf)|(?:anderen|übrigen|restlichen)(?! (?:long|short|trade|position)(?!\\p{L})))(?! (?:one|can|could|may|stays?|bleib\\p{L}*|lauf\\p{L}*|läuft|alone|open|offen|running|behalten|stehen|untouched|in ruhe|darf|dürfen|sollen? (?:bleiben|laufen)))(?!\\p{L})`,
    'iu',
  ),
  BUT_SOME = w(
    `(?:but(?: for)?|except(?: for)?|apart from|bis auf|außer|minus) (?:(?:the|my|die|meine) )?(?:last |letzten )?(one|eine?n?|\\d+(?:[.,]\\d+)?)(?! ?(?:%|percent|prozent|x|dollars?|bucks|\\$)|[\\d.,])(?! (?:long|short|trade|position|that|which|with|who|die|mit|having))`,
  ),
  MY_ORDER = w(
    '(?:my|the|mein(?:e[nmrs]?)?|de[nmr]) (?:\\p{L}+[- ]){0,2}?(?:orders?|bids?|(?:(?:ver)?kaufs?-?)?auftrag|auftrags?|kauforders?|kaufaufträge)(?! (?:book|size))',
  ),
  THE_REMAINS = w('rest|remainder|remaining|restlichen?|übrigen?|others?|anderen?'),
  ENDS_ON = w(
    `(?:good|valid|open|leave it|keep it|lasting|expir\\p{L}*|gültig|offen|läuft ab|gilt)(?: (?:only|nur|order|on|am|in))* ?(?:till|until|til|for|through|bis|für)? (?:the |end of |ende |den |zum |diesen? |this |next |nächsten? |\\d+ |one |eine[nr]? |a )*(?:today|tonight|tomorrow|mondays?|tuesday|wednesday|thursday|friday|saturday|sunday|weekend|week|month|day|days|hours?|midnight|heute|morgen|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|wochenende|woche|monat|tage?|stunden?|mitternacht)|(?:only |nur )(?:for |für )(?:today|heute|this week|diese woche)|day order|gtd`,
  ),
  ONLY_SO = w(
    '(?:only|just|nur(?: noch)?) (?:want|need|hold|have|keep|will|möchte|brauche|halten|haben) (?:to (?:have|hold|keep) )?\\$?\\d|(?:want|will|möchte|need|brauche) (?:only|just|nur(?: noch)?) \\$?\\d[^,;]* (?:in|on|haben|halten)',
  ),
  NO_SLOT = w(
    '(?:nee?|no|nein|halt|wait|oh|ah),? stopp?|(?:take|remove|drop|kill|cancel|scrap|lift|nimm|lösch\\p{L}*) (?:\\p{L}+ ){0,3}(?:stopp?|sl|target|tp)|(?:stopp?|sl|target|tp) (?:off|away|weg|raus)|(?:no|without|with no|ohne|kein(?:en)?|skip the|forget the) (?:\\p{L}+ ){0,2}?(?:stopp?|sl|target|tp|take ?profit|kursziel)|(?:can[’\\x27]?t|won[’\\x27]?t|don[’\\x27]?t|didn[’\\x27]?t) stop|stop (?:\\p{L}+ing|the)|has (?:a|no) stop|(?:have|got|had) (?:a |no )?stops?|mit stopp?|mein(?:e[nmrs]?)? stopp?',
  ),
  ORDER_SIZED = w(
    `(?:double|halve|half|halbier\\p{L}*|verdop\\p{L}*|cut|shrink|reduce|verkleiner\\p{L}*) (?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die )?(?:${NAMES}[- ]?)?(?:(?:buy|sell|limit)[- ])?(?:orders?|bids?|auftr[aä]g\\p{L}*|kauforders?)`,
  ),
  OF_MONEY = w(
    '\\d+(?:[.,]\\d+)? ?(?:%|percent|prozent) (?:of|von|vom) (?:(?:my|the|meinem|dem|all my|all meinem) )?(?:money|geld|kohle|account|konto|kapital|capital|portfolio|depot|vermögen|funds|balance|guthaben|bankroll)',
  ),
  LEFT_IN = w(
    '(?:only|just|nur) (?:\\p{L}+ ){0,2}?(?:profits?|gains?|gewinne?)|(?:leave|keep|let|lass\\p{L}*|behalt\\p{L}*) (?:\\p{L}+ ){0,3}?(?:position|trade|rest|it|long|short|run|running|laufen|drin|offen|stehen|einsatz|stake)|(?:position|trade|rest) (?:\\p{L}+ ){0,2}?(?:läuft|laufen|bleibt|stays?|lassen|behalten)',
  ),
  IN_PLACE_OF = patterned('(?<!\\p{L})(?:statt|anstatt|instead of|rather than) (?:at |bei |für |for )?\\$?(\\d+(?:\\.\\d+)?)', 'giu'),
  ONLY_PART = w(
    '(?:only|just|nur) (?:with |mit |for |für )?\\$?\\d[\\d.,]*(?! ?(?:x|fach))|(?:half|hälfte|a third|a quarter|\\d+ ?(?:%|percent|prozent)) of',
  ),
  BACK_IN = w(
    '(?:wieder|zurück|nochmal|erneut) (?:rein|einsteigen|kaufen|reingehen|einkaufen|long|short)|back in(?: again)?|re-?enter|re-?buy|buy (?:it|them) back|zurückkaufen',
  ),
  FOR_THAT = w('(?:for|to pay for|to fund|to cover) (?:it|that|this)|dafür|aus dem [^,;]{0,20}verkauf|from the [^,;]{0,20}sale'),
  THERE = w(
    '(?:sell|close|take|out|off|verkauf\\p{L}*|schließ\\p{L}*|raus|zu) (?:[^,;]{0,24} )?(?:there|at that (?:price|level|point)|at this (?:price|level)|dort|da|zu dem (?:preis|kurs)|bei dem (?:preis|kurs))|(?:there|dort|da) (?:[^,;]{0,24} )?(?:raus|zu|verkaufen|schließen|sell|close|out)',
  ),
  MAKE_IT = w(
    `(?:make|keep|get|protect|secure|cover|mach\\p{L}*|halt\\p{L}*|sicher\\p{L}*|schütz\\p{L}*) (?:my|the|mein(?:e[nmrs]?)?|de[nmr]|die) ${NAMES}(?:[- ](?:long|short|trade|position|bet))?`,
  ),
  MORE = w('more|mehr|add|bigger|larger|double|twice|triple|größer|doppelt|dreifach|another|noch|nochmal|again|size|half|hälfte'),
  TWICE = w('double|twice|doppelt\\p{L}*|verdoppel\\p{L}*|two times|zweifach\\p{L}*');

/** How many a list of closings comes to, "everything except" worked out; all of them can be one too many or few where coins are among them. */
const endsFor = (s: Mine, ends: readonly string[]): readonly number[] => {
  const except = ends.length === 1 ? /^close (?:[\d.]+% of )?everything(?: except (.+))?$/.exec(ends[0]!) : null;
  if (ends.length === 1 && ends[0] === 'cancel all') return [s.orders.length];
  return [except ? s.pos.length - (except[1]?.split(' ').length ?? 0) : ends.length];
};

/** What a clause begins with, and what has to stand in the order for it. */
const DEEDS: readonly (readonly [RegExp, RegExp, string])[] = [
    [/^(?:double|halve|verdop\p{L}*|halbier\p{L}*)(?!\p{L})/iu, /size |exactly |%|\$|\d+x|ounces|shares/, 'double or halve'],
    [/^(?:cancel|delete|scrap|storn\p{L}*|lösch\p{L}*)(?!\p{L})/iu, /cancel|none|close|stop|target/, 'cancel'],
    [/^(?:flip|reverse|drehe?)(?!\p{L})(?!.*(?:hebel|leverage))/iu, /flip|close|long|short/, 'turn round'],
    [/^(?:close|exit|flatten|schließ\p{L}*)(?!\p{L})/iu, /close|flip|stop|target|cancel/, 'close'],
    [/^(?:buy|kauf\p{L}*)(?!\p{L})/iu, /buy|long|short|close|flip|move|size|rises|falls/, 'buy'],
    [/^(?:sell|dump|verkauf\p{L}*)(?!\p{L})/iu, /close|short|sell|stop|target|flip|move|size|cancel|everything|rises|falls/, 'sell'],
  ],
  TAKEN =
    /(?<!\p{L})(?:instead|actually|scratch|wait|warte|doch|lieber|stattdessen|quatsch|sorry|nein|nah|no|nope|meant|meine|not|don[’']?t|nicht|forget|vergiss|rather|statt)(?!\p{L})/iu,
  CLAUSE = /[,;.!?](?!\d)|(?<!\p{L})(?:and|und|then|dann|also|plus)(?!\p{L})/iu,
  SOFT = /^(?:\s|(?:please|bitte|now|jetzt|just|mal|afterwards|danach|auch|again|to)(?!\p{L}))+/iu;
/** A clause that begins with something to do, and nothing in the order does it. */
const undone = (sentence: string, lines: readonly string[]): string | undefined => {
  // What was taken back needn't be there.
  if (TAKEN.test(sentence)) return undefined;
  const all = lines.join(' & ');
  return sentence
    .split(CLAUSE)
    .map((one) => one.replace(SOFT, ''))
    .flatMap((one) =>
      DEEDS.filter(
        ([says, there]) => says.test(one) && !there.test(all) && !all.toLowerCase().includes(says.exec(one)![0].toLowerCase()),
      ).map(([, , name]) => name),
    )[0];
};
const SELLING = /^(?:sell|dump|offload|close|verkauf)/iu,
  EITHER_WAY = patterned(
    '(?<!\\p{L})(?:sell(?:ing)?|dump|offload|close|verkauf\\p{L}*|buy(?:ing)?|kauf\\p{L}*|hol\\p{L}*|get|grab|put|add|into|in|for|für|to|with|mit|gegen|on|auf|long|short|then|dann|take|nimm|want|möchte)(?!\\p{L})',
    'giu',
  );
const PART_WORD = patterned(
  '(?<!\\p{L})(?:half|hälfte|halb\\p{L}*|third|drittel|quarter|viertel|\\d+ ?(?:%|percent|prozent))(?!\\p{L})',
  'giu',
);
/** The parts of one thing come to exactly what they have of it. */
const worksOut = (s: Mine, parts: readonly { much: string; of: string }[]): boolean => {
  const of = parts[0]?.of,
    has = s.pos.find((p) => p.market === of)?.size ?? s.coins.find((c) => c.market === of)?.amount;
  return (
    parts.every((x) => x.of === of && x.much.startsWith('exactly ')) && has === parts.reduce((sum, x) => sum + parse(x.much.slice(8)), ZERO)
  );
};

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
  const ends = lines.filter((l) => /^(?:close|cancel) /.test(l));
  if (ends.length > 1 && ANY_ONE.test(sentence)) return { words: 'Which one?', next: ends.slice(0, 4) };
  // "Take 3 Sol off my coins": where they have none, nothing of the trade goes for it, and none is bought.
  const other = OFF_COINS.test(sentence) && !lines.some((l) => /^(?:close|cancel) .*-USDC/.test(l)) ? lines.find((l) => /^(?:close|flatten|buy|long) /.test(l)) : undefined; // prettier-ignore
  if (other) {
    const id = other.split(' ').find((x) => /-(?:PERP|USDC)$/.test(x));
    return { words: id ? `You own no ${baseOf(id)} coins. What should happen?` : 'Which coins?' };
  }
  // "Kill two of my three shorts": two, and nobody said which.
  const some = (COUNT_OF.exec(figures) ?? THE_COUNT.exec(figures))?.[1];
  if (ends.length && some && !endsFor(s, ends).includes(Number(some))) return { words: `Which ${some}?`, next: ends.slice(0, 4) };
  // "All the Solana, also the ones in the order": what waits in an order are coins, and the trade is another thing.
  const shut = ends.length === lines.length && ends.map((l) => /^close (?:[\d.]+% )?(\S+)-PERP$/.exec(l)?.[1]).find((x) => x),
    waits = shut && s.orders.find((o) => o.side === 'sell' && o.market === `${shut}-USDC`);
  if (waits && IN_ORDER.test(sentence))
    return { words: `Your ${shut} coins or the ${shut} trade?`, next: [`close ${shut}-USDC`, `close ${shut}-PERP`] };
  // "Limit buy Ripple 500 at 0.75": five hundred of them, or for 500 dollars? Either could be paid.
  const limit = /^(buy|long|short) (\S+) \$([\d.]+)(.*) at ([\d.]+)(?= |$)/.exec(one);
  if (
    limit &&
    parse(limit[3]!)! >= 5n * ONE &&
    (parse(limit[3]!)! * parse(limit[5]!)!) / ONE <= 2n * (s.money?.cash ?? s.money?.equity ?? ZERO) &&
    patterned(
      `(?<!(?:\\$|for|für|with|mit|put|risk|risiko|margin|einsatz|add|worth) ?)(?<![\\d.,])${limit[3]!.replace('.', '[.,]')}(?: (?:at|bei|zu|um|@|if|when|wenn|falls)(?!\\p{L})| ?@)`,
      'iu',
    ).test(figures)
  )
    return {
      words: `${limit[3]!} ${baseOf(limit[2]!)}, or $${limit[3]!} of it?`,
      next: [one.replace(` ${limit[2]!} $${limit[3]!}`, ` exactly ${limit[3]!} ${limit[2]!}`), one],
    };
  // "Hype 65 80": two bare figures and a name say nothing of what to do.
  if (/^(?:buy|long|short) \S+ \S+ at [\d.]+$/.test(one) && !DOING.test(figures) && !figures.includes('$'))
    return { words: `What should happen with ${baseOf(one.split(' ')[1]!)}?` };
  // "Close all shorts and open the same as longs", and only the closing is there.
  if (ends.length > 0 && ends.length === lines.length && AS_OTHERS.test(sentence))
    return {
      words: 'Turn them round? Say it for one trade after the other.',
      next: ends.flatMap((l) => (/^close \S+-PERP$/.test(l) ? [l.replace('close', 'flip')] : [])).slice(0, 4),
    };
  // "Flip the short and double it": twice as big on the other side, and no more of the old one.
  const turned = lines.length > 1 ? lines.flatMap((l) => /^flip (\S+)$/.exec(l)?.[1] ?? [])[0] : undefined,
    old = turned && s.pos.find((p) => p.market === turned);
  if (old && lines.some((l) => l.startsWith(old.dir > 0 ? 'long ' : 'short ') && l.includes(old.market)))
    return { words: 'Turn it round first, then say how much more of it.', next: [`flip ${old.market}`] };
  // "Close the short and put what comes out into a Hype long": what the money goes into is never closed.
  if (lines.length > 1)
    for (const l of lines) {
      const id = /^close (?:[\d.]+% |exactly [\d.]+ |\$[\d.]+ )?(\S+)$/.exec(l)?.[1];
      if (!id || lines.some((o) => o !== l && o.includes(id))) continue;
      const goal = [...sentence.matchAll(INTO)].map((m) => m.groups!['x']!.toLowerCase());
      if (all.some((m) => m.id === id && goal.some((g) => g === baseOf(id).toLowerCase() || g === m.name?.toLowerCase())))
        return { words: `Close ${baseOf(id)}, or put money into it?` };
    }
  // "Leverage four, stake 400": the 400 are their own money, and the trade is four times that.
  const levered = /^(long|short) (\S+) \$([\d.]+) ([\d.]+)x(.*)$/.exec(one),
    whole = levered && parse(levered[3]!) && parse(levered[4]!) ? (parse(levered[3]!)! * parse(levered[4]!)!) / ONE : null;
  if (levered && whole && parse(levered[4]!)! > ONE) {
    const n = levered[3]!.replace('.', '[.,]');
    if (
      patterned(
        `(?<!\\p{L})${STAKE}(?: (?:von|of|is|ist|mit))?:? ?\\$? ?${n}(?![\\d%]|[.,]\\d| ?(?:%|percent|prozent))|(?<![\\d.,])${n} ?(?:\\$|dollars?|bucks)? ?${STAKE}(?!\\p{L})`,
        'iu',
      ).test(figures)
    )
      return {
        words: `$${levered[3]!} of your own money, so a trade of $${text(whole)}?`,
        // A stop that was worked out for the smaller trade isn't carried over.
        ...(levered[5] ? {} : { next: [`${levered[1]!} ${levered[2]!} $${text(whole)} ${levered[4]!}x`] }),
      };
  }
  // "40 of mine at five times", "I put in 40 myself": the same, said with whose it is.
  if (levered && whole && parse(levered[4]!)! > ONE) {
    const n = levered[3]!.replace('.', '[.,]');
    if (
      patterned(
        `(?<![\\d.,])${n} ?(?:\\$|dollars?|bucks|usd)? ?(?:(?:of|from|out of) )?(?:down (?:on|for)|mine|my own|myself|von mir|eigene[ns]?|selbst|my (?:own )?pocket)(?!\\p{L})|(?<!\\p{L})(?:my own|eigene) \\$?${n}(?![\\d.,]*\\d)`,
        'iu',
      ).test(figures)
    )
      return {
        words: `$${levered[3]!} of your own money, so a trade of $${text(whole)}?`,
        ...(levered[5] ? {} : { next: [`${levered[1]!} ${levered[2]!} $${text(whole)} ${levered[4]!}x`] }),
      };
  }
  // "Stop if I'm down a quarter of it": of the money in it, where the order has it of the price.
  const share = /^(?:long|short|buy) \S+ .*stop ([\d.]+)%/.exec(one);
  if (share && OF_IT.test(sentence)) return { words: `${share[1]!}% of the price, or of your own money in it?` };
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
  if (
    gone.length === 1 &&
    lines.length === 1 &&
    s.pos.length > 1 &&
    OTHERS.test(sentence) &&
    !A_PART.test(sentence) &&
    !/^close [\d.]+%/.test(one)
  )
    return {
      words: 'Which ones should close?',
      next: s.pos
        .filter((p) => p.market !== gone[0])
        .slice(0, 4)
        .map((p) => `close ${p.market}`),
    };
  // "All stops to breakeven except gold": the stops there are, or one on every trade?
  const stopped = lines.flatMap((l) => /^(\S+-PERP) stop /.exec(l)?.[1] ?? []);
  if (
    stopped.length > 1 &&
    w('(?:all|alle)(?: of)?(?: the| my| meine| die)? (?:stops|stopps)').test(sentence) &&
    !w('trades?|positions?|positionen|longs|shorts').test(sentence) &&
    s.pos.some((p) => p.stop) &&
    s.pos.some((p) => stopped.includes(p.market) && !p.stop && !p.stopUnread)
  )
    return { words: 'Only where a stop stands already, or on every trade?' };
  // "Buy Link in case it dips, 100", "if silver drops, short it with 50": it waits for something, and nobody said for which price.
  const starts = lines.filter((l) => /^(?:buy|long|short) /.test(l));
  if (
    starts.length &&
    SHOULD_IT.test(sentence) &&
    !lines.some((l) => /when \S+ (?:rises|falls) to|^if | (?:stop|target) \$?\d/.test(l)) &&
    !starts.some((l) => / at [\d.]+/.test(l) && / (?:\$[\d.]+|[\d.]+%|exactly [\d.]+)/.test(l))
  )
    return { words: 'At which price, and how much?' };
  // "Buy 100 Bitcoin": a hundred of them can't be paid, and a hundred dollars nobody said.
  const plain = /^(buy|long|short) ([^\s:]+) \$([\d.]+)(.*)$/.exec(one);
  if (
    plain &&
    patterned(
      `(?<!(?:for|für|with|mit|um|over|about|risk|risking|risiko|margin|einsatz|bet|wette|\\$) ?)(?<![\\d.,$])${plain[3]!.replace('.', '[.,]')} (?:(?:real|actual|whole|full|echte|ganze|spot) )?${NAMES}(?! (?:worth|wert|for|für))(?!\\p{L})`,
      'iu',
    ).test(figures)
  )
    return {
      words: `${plain[3]!} ${baseOf(plain[2]!)}, or $${plain[3]!} of it?`,
      next: [`${plain[1]!} exactly ${plain[3]!} ${plain[2]!}${plain[4]!}`, one],
    };
  // "A 10 percent stop on my 10x Bitcoin long": with the leverage beside it, ten of the price or of the money in it?
  const guarded = /^(\S+-PERP) (?:stop|target) [\d.]+$/.exec(one)?.[1],
    beside10 = guarded && AT_TIMES.exec(figures)?.groups?.['n'];
  if (beside10 && /(?<![\d.,])\d+(?:[.,]\d+)? ?(?:%|percent|prozent)(?! ?(?:of|vom|von) )/iu.test(figures))
    return { words: `That share of the price, or of your own money in it? At ${beside10}× that makes a big difference.` };
  // "Take half the Nvidia profit": half of what it has made, and not half of the trade.
  const cut = /^close ([\d.]+)% (\S+)$/.exec(one);
  if (cut && PART_OF_GAIN.test(sentence))
    return { words: `${cut[1]!}% of the whole ${baseOf(cut[2]!)} trade, or only that part of its profit?`, next: [one] };
  // "Two hundred on oil, whichever way you reckon": nobody here reckons for them.
  if (starts.some((l) => /^(?:long|short) /.test(l)) && ANY_WAY.test(sentence)) return { words: 'Up or down?' };
  // "Cancel all my orders close my gold short and go long silver": each of the three has to stand there.
  if (lines.length && !lines.some((l) => /^close .*everything/.test(l)))
    for (const m of figures.matchAll(TO_CLOSE)) {
      const x = m.groups!['x']!.toLowerCase(),
        b = all.find((k) => k.base.toLowerCase() === x || k.name?.toLowerCase() === x)?.base;
      if (
        b &&
        !lines.some((l) => l.includes(b)) &&
        !patterned(
          `(?<!\\p{L})(?:keep|leave|not|behalt(?:e)?|lass(?:e)?|nicht) (?:my |the |den |die |meine?n? )?${x}(?!\\p{L})`,
          'iu',
        ).test(figures) &&
        [...s.pos, ...s.coins].some((p) => baseOf(p.market) === b)
      )
        return { words: `And your ${b}? Say what should happen with it.`, next: lines.slice(0, 4) };
    }
  // "Stop when 30 percent of the stake is gone": of the money in it, where the order has it of the price.
  const staked = OF_STAKE.exec(figures)?.groups;
  if (staked) {
    const n = staked['a'] ?? staked['b']!;
    if (lines.some((l) => l.includes(` stop ${n}%`) || l.includes(` target ${n}%`)))
      return { words: `${n}% of the price, or of your own money in it?` };
  }
  // "Solana and Link, 50 each, coins": 50 coins of each, or for 50 dollars each?
  const apiece = lines.map((l) => /^buy exactly ([1-9][\d.]*) (\S+)-USDC/.exec(l)).find((x) => x);
  if (
    apiece &&
    patterned(`(?<![\\d.,$])${apiece[1]!.replace('.', '[.,]')} (?:each|jeweils|je|apiece)(?!\\p{L})(?! (?:coins|münzen))`, 'iu').test(
      figures,
    )
  )
    return { words: `${apiece[1]!} coins of each, or $${apiece[1]!} each?` };
  // "Sell the Hype coins except two": two of them stay, and all of them would go.
  const stays = BUT_SOME.exec(figures)?.[1];
  if (stays && ends.some((l) => /^close \S+(?: at [\d.]+)?$/.test(l) || l.startsWith(`close exactly ${stays.replace(',', '.')} `)))
    return { words: 'How many should stay, and of which?' };
  // A stop or a target was spoken of, and none stands there.
  const slot =
    lines.length && !TAKEN.test(sentence)
      ? /(?<!\p{L})(?:(?<s>stopp?|sl|stop ?loss)|(?<t>target|tp|take ?profit|kursziel))(?!\p{L})/iu.exec(sentence)?.groups
      : undefined;
  if (
    slot &&
    !NO_SLOT.test(sentence) &&
    !lines.some((l) => /(?:^| )(?:stop|target|entry|protect|risk|at|to|hits|sl|tp|ziel|stopp)(?=[ ,.:]|$)|^if /i.test(l))
  )
    return { words: `Where should the ${slot['s'] ? 'stop' : 'target'} be?` };
  // "I only want 0.02 Bitcoin in that long": how many are to be there, and no more of them.
  const asMany = lines.map((l) => /^(?:buy|long|short) (?:exactly |\S+ \$)([\d.]+)(?: (\S+))?/.exec(l)).find((x) => x);
  if (asMany && ONLY_SO.test(figures) && [...s.pos, ...s.coins].some((x) => lines.some((l) => l.includes(x.market))))
    return { words: `${asMany[1]!} in all, or ${asMany[1]!} more?` };
  // "Good till Friday", "only for today": an order here waits until it is cancelled, and that has to be said.
  if (lines.some((l) => /^(?:buy|long|short|close|move|size) .* (?:at|to) [\d.]+/.test(l)) && ENDS_ON.test(sentence))
    return {
      words: 'An order here waits until it fills or you cancel it. It can’t end by itself. All right like that?',
      next: lines.slice(0, 4),
    };
  // "A target of 80 for Hype and sell half there": there, and not now.
  const level = lines.flatMap((l) => / (?:target|stop|at) ([\d.]+)$/.exec(l)?.[1] ?? [])[0],
    atOnce = lines.find((l) => /^close (?:[\d.]+% |exactly [\d.]+ |\$[\d.]+ )?\S+$/.test(l));
  if (level && atOnce && THERE.test(sentence))
    return { words: `Now, or once the price is at ${level}?`, next: [`${atOnce} at ${level}`, atOnce] };
  // "Double my Link order and move it to 6.80": both of them, or none.
  const left = lines.length ? undone(sentence, lines) : undefined;
  if (left) return { words: `What should I ${left}? Say it on its own.`, next: lines.slice(0, 4) };
  // "Five at 80 and the rest at 90": the rest is seldom as many again.
  const parts = lines.flatMap((l) => {
    const m = /^close (exactly [\d.]+|[\d.]+%|\$[\d.]+) (\S+)/.exec(l);
    return m ? [{ much: m[1]!, of: m[2]! }] : [];
  });
  if (
    THE_REMAINS.test(sentence) &&
    !worksOut(s, parts) &&
    parts.some((a, i) => a.much !== '50%' && parts.some((b, j) => j > i && b.of === a.of && b.much === a.much))
  )
    return { words: 'How much is the rest? Say it as a number.' };
  // "Half of the long and all of the coins": the half belongs to one of them.
  const shares = lines.flatMap((l) => /^close ([\d.]+)% /.exec(l)?.[1] ?? []);
  if (
    shares.length > 1 &&
    new Set(shares).size === 1 &&
    [...sentence.matchAll(PART_WORD)].length === 1 &&
    w('all(?: of)? (?:the|my)|whole|entire(?:ly)?|ganze[nrs]?|komplett\\p{L}*|alle').test(
      /(?:,| and | und )(.*)$/iu.exec(sentence)?.[1] ?? '',
    )
  )
    return { words: 'How much of each? Say it once for each of them.' };
  // "Everything of Tesla, the order too": and the trade there is.
  const only = lines.length && lines.every((l) => l.startsWith('cancel ')) ? s.pos.find((p) => lines.some((l) => l.includes(baseOf(p.market)))) : undefined; // prettier-ignore
  if (only && w('alles|everything').test(sentence))
    return { words: `Your ${baseOf(only.market)} trade as well, or only the order?`, next: [...lines, `close ${only.market}`].slice(0, 4) };
  // "Sell 100 of Hype and 100 of Link", and Link would be bought.
  for (const l of lines) {
    const base = /^buy (?:exactly [\d.]+ )?(\S+)-USDC/.exec(l)?.[1],
      m = base && all.find((k) => k.base === base),
      at = m ? Math.max(...[m.base, m.name ?? m.base].map((n) => figures.toLowerCase().lastIndexOf(n.toLowerCase()))) : -1;
    if (at <= 0) continue;
    const before = figures.slice(0, at),
      verb = [...before.matchAll(EITHER_WAY)].at(-1)?.[0];
    if (verb && SELLING.test(verb) && /(?:\d|\$|dollars?|bucks|of|worth|and|und|von) (?:my |the )?$/iu.test(before))
      return { words: `Sell ${base!} too, or buy it?` };
  }
  // "20 percent of my money": of all there is, or of what is free?
  const slice = lines.map((l) => /^(?:buy|long|short) \S+ ([\d.]+)%/.exec(l)?.[1]).find((x) => x);
  if (slice && s.money && OF_MONEY.test(figures)) {
    const of = (v: bigint): string => text(round((v * parse(slice)) / (100n * ONE), 2)),
      whole = of(s.money.equity),
      free = s.money.cash ? of(s.money.cash) : null;
    return {
      words: `${slice}% of everything in the account ($${whole}), or of what is free${free ? ` ($${free})` : ''}?`,
      next: one && free ? [one.replace(`${slice}%`, `$${free}`), one.replace(`${slice}%`, `$${whole}`)] : [],
    };
  }
  // "Halve my Tesla order": the order, and nothing of the trade.
  if (ORDER_SIZED.test(sentence) && lines.length && !lines.some((l) => l.startsWith('size ')))
    return { words: 'The order that waits, or the trade? Say what should happen with it.' };
  // "Cash out the Bitcoin profit and leave the position": what it has made, and the rest stays.
  const wholly = /^close (\S+)$/.exec(one)?.[1];
  if (wholly && w('profits?|gains?|gewinne?|winnings').test(sentence) && LEFT_IN.test(sentence)) {
    const made = s.pos.find((p) => p.market === wholly)?.profit;
    return {
      words: `All of ${baseOf(wholly)}, or only what it has made?`,
      next: [...(made && made > ZERO ? [`close $${text(round(made, 2))} ${wholly}`] : []), one],
    };
  }
  // "Hype sell at 80 instead of 78, 5 of them": the one at 78 goes there, and no second one beside it.
  const was = [...figures.matchAll(IN_PLACE_OF)].map((m) => parse(m[1]!)),
    waiting = s.orders.find((o) => o.price && was.includes(parse(o.price)));
  if (waiting && lines.length && !lines.some((l) => /^(?:move|size|cancel) /.test(l)))
    return { words: `Your order for ${baseOf(waiting.market)} at ${text(parse(waiting.price!))}: what should it be now?` };
  // "A hundred on Bitcoin long and close the old one": it is one trade, so closing it takes the new part along.
  for (const [i, l] of lines.entries()) {
    const id = /^(?:long|short) .*?(\S+-PERP)/.exec(l)?.[1];
    if (id && s.pos.some((p) => p.market === id) && lines.slice(i + 1).includes(`close ${id}`))
      return { words: `That would close all of ${baseOf(id)}, the new part too. Close it first?`, next: [`close ${id}`] };
  }
  // "Turn Bitcoin round, but only 0.02 of it": a turn takes all of it.
  if (/^flip \S+$/.test(one) && ONLY_PART.test(figures))
    return { words: 'Turning round takes all of it. All right like that?', next: [one] };
  // "Out of Bitcoin, and back in at 47,000": the way back in has to stand there too.
  if (
    lines.length &&
    BACK_IN.test(sentence) &&
    !w('(?:before|bevor|until|ehe) (?:i|we|ich|wir)').test(sentence) &&
    !lines.some((l) => /^(?:buy|long|short|flip) /.test(l))
  )
    return { words: 'Close it now, and how much should go back in, at which price? Say it one after the other.' };
  // "200 of Cardano, sell Link for it": as much of it as that takes, or all of it?
  const pays = lines.length > 1 ? lines.find((l) => /^close \S+-USDC$/.test(l)) : undefined,
    costs = pays && lines.map((l) => /^buy \S+ \$([\d.]+)$/.exec(l)?.[1]).find((x) => x);
  if (pays && costs && FOR_THAT.test(sentence) && figures.includes(costs))
    return {
      words: `Sell all of your ${baseOf(pays.slice(6))}, or $${costs} of it?`,
      next: [`close $${costs} ${pays.slice(6)}`, pays],
    };
  // "Double my Bitcoin order": the one that waits, and no more of the trade.
  const bigger = lines.find((l) => /^(?:buy|long|short) /.test(l) && !/ at [\d.]+/.test(l));
  if (bigger && s.orders.length && MY_ORDER.test(sentence) && !lines.some((l) => /^(?:cancel|move|size) /.test(l)))
    return { words: 'The order that waits, or the trade? Say what should happen with it.' };
  // "Make my Ether short bulletproof": the trade they have, and nothing says that more of it is wanted.
  if (bigger && MAKE_IT.test(sentence) && !/\d/.test(figures) && !MORE.test(sentence) && s.pos.some((p) => bigger.includes(p.market)))
    return { words: 'What should change about that trade: its stop, its target, its size?' };
  // "Leave a quarter, close the rest": a part was said, and all of it would go.
  const entire = /^close (\S+)$/.exec(one)?.[1];
  if (entire && entire !== 'everything' && A_PART.test(sentence)) return { words: `How much of ${baseOf(entire)}?` };
  // "Take 20 profit on Solana": 20 dollars, and no 20 coins of it.
  const banked = /^close (?:exactly |\$)([\d.]+) (\S+)$/.exec(one);
  if (
    banked &&
    patterned(
      `(?<![\\d.,])${banked[1]!.replace('.', '[.,]')} ?(?:\\$|dollars?|bucks|usd)? ?(?:(?:of|in|an|von|the|my) )*(?:profits?|gewinne?|gains?|plus)(?!\\p{L})`,
      'iu',
    ).test(figures)
  )
    return {
      words: `Sell $${banked[1]!} of it now, or close it once it has made $${banked[1]!}?`,
      next: [`close $${banked[1]!} ${banked[2]!}`],
    };
  // "20 on Doge, 30 on Shiba, both long": both of them, and one stands there as a coin.
  const both = lines.length > 1 && BOTH_WAYS.exec(sentence);
  if (both && lines.some((l) => /^buy \S+-USDC /.test(l)))
    return { words: `Say it once for each of them, with “${/^sho/i.test(both[1]!) ? 'short' : 'long'}” beside each name.` };
  // "Buy another 0.01 at 47,000", with the coins and the trade: more of which?
  const again = lines.map((l) => /^buy (?:exactly ([\d.]+) )?(\S+)-USDC(?: \$([\d.]+))?(.*)$/.exec(l)).find((x) => x);
  if (
    again &&
    w('another|more|mehr|noch|nochmal|weitere').test(sentence) &&
    !w('coins?|spot|münzen?|tokens?|real|actual|echte\\p{L}*|richtige\\p{L}*').test(sentence) &&
    s.pos.some((p) => p.market === `${again[2]!}-PERP`)
  )
    return {
      words: s.coins.some((c) => c.market === `${again[2]!}-USDC` && c.amount > ZERO)
        ? `More ${again[2]!} coins, or more of the trade?`
        : `More of your ${again[2]!} trade, or the coin itself?`,
      ...(one
        ? {
            next: [
              one,
              one
                .replace(/^buy /, s.pos.find((p) => p.market === `${again[2]!}-PERP`)!.dir === 1 ? 'long ' : 'short ')
                .replace('-USDC', '-PERP'),
            ],
          }
        : {}),
    };
  // "Stop Ether at 1640, 1700 for Sol": nothing here says buy, so the second figure is a stop too.
  if (lines.some((l) => /^\S+ (?:stop|target) [\d.]+$/.test(l)) && lines.some((l) => /^(?:buy|long|short) /.test(l)) && !OPENS.test(sentence))
    return { words: 'Is every figure a price for the stop or the target? Say them one after the other.', next: lines.filter((l) => /^\S+ (?:stop|target) [\d.]+$/.test(l)).slice(0, 4) }; // prettier-ignore
  // "Just buy the Tesla now instead of waiting": the order goes, and the purchase has to come.
  const called = one ? /^cancel (\S+)$/.exec(one)?.[1] : undefined,
    waited = called && s.orders.find((o) => o.market === called);
  if (waited && NOT_WAIT.test(sentence))
    return { words: `Cancel the order for ${baseOf(waited.market)} first, then say how much you want at the price now.`, next: [one] };
  // "Add 100 to Hype with a stop 3 percent below entry": from the price now, or from where the trade that is there got in?
  const more = /^(long|short) (\S+-PERP) .*stop [\d.]+%/.exec(one),
    held0 = more && s.pos.find((p) => p.market === more[2] && p.dir === (more[1] === 'long' ? 1 : -1));
  if (held0 && saysBeside(sentence) && w('entry|entry price|einstieg\\p{L}*|einstand\\p{L}*').test(sentence))
    return { words: `Your ${baseOf(held0.market)} trade got in at another price than this. At which price should the stop be?` };
  // "Half out 5 dollars above the price": that price has to stand in the order.
  if (
    lines.length &&
    saysBeside(sentence) &&
    !lines.some((l) => /(?: (?:at|stop|target|to|by)|when \S+ (?:rises|falls) to) \$?\d|stop \d/.test(l))
  )
    return { words: 'At which price?' };
  // "Move 100 from my Solana coins to Ripple": money that goes over, and no price of an order.
  if (lines.some((l) => /^move \S+ order to /.test(l)) && FROM_COINS.test(sentence))
    return { words: 'Sell some of those coins for the others? Say how many dollars, and of which.' };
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
