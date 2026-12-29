/**
 * More everyday turns of phrase, each put into the plain words the reader proves: "I don't need the Hype trade any longer", "five times is too sporty for
 * me, two will do", "cap the damage at 40 dollars". Every name and every figure that means something stays in it.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { END, KIND, MONEY, way, X, type Way } from './cover-telegram';

const FIG = '\\$?\\d[\\d.,]*\\d|\\$?\\d',
  MY = '(?:the |my |mein(?:e[nmrs]?)? |de[nmr] |die |das |beim? |meinem )?',
  T = `(?:[- ]?${KIND})?`,
  TIMES = `(?:\\d+|${NUMBER})(?: ?x|[- ]?fach(?:e[nmrs]?)?| times)?`,
  LEV = `(?:at |mit |with |zu |auf )?(?<l>${TIMES})(?: leverage| hebel)?`,
  bare = (x: string): string => x.replace(/ ?x$|[- ]?fach(?:e[nmrs]?)?$| times$/iu, '').trim(),
  OUT =
    '(?:will ich raus|bin ich raus|steig ich aus|aussteigen|raus|zumachen|schließen|verkaufen|beenden|zu|weg|sell|close(?: it)?|get out|out|i[’\\x27]?m out|i want out|take it|(?:mach|schließ)(?:e)? (?:ihn|sie|es|das|den)(?: bitte)?(?: zu| dicht)?|soll (?:er|sie|es|das) (?:automatisch |bitte |dann )*(?:zu|raus|weg|geschlossen werden|zugehen|schließen)|bin ich zufrieden(?: und raus)?)',
  LISTED = `(?:${NAMES})(?:(?:, (?:und |and )?| und | and )(?:(?:auf |on |in )?(?:my |the |die |den )?)?(?:${NAMES}))+`,
  /** "50" of a gain is money, and says so. */
  money = (x: string): string => (/\$|dollar|buck|usd/iu.test(x) ? x.trim() : `${x.trim()} dollars`),
  each = (x: string, put: (one: string) => string): string =>
    [...x.matchAll(patterned(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'giu'))].map((m) => put(m[0])).join(' and ');

/** Words of an account: what follows a "to" with one of them is part of the order. */
const OF_THE_ACCOUNT = new RegExp(
  `(?<!\\p{L})(?:${NAMES}|trades?|positions?|longs?|shorts?|margin|coins?|dip|rest|stops?|orders?|loss(?:es)?|profits?|gains?|half|leverage|hebel|money|cash|markets?|stocks?|shares?|aktien?|münzen)(?!\\p{L})|\\d`,
  'iu',
);
/** "A quarter of it", "davon ein Drittel": a share of what was named before. */
const SHARE_OF_IT =
    '(?<q>an? (?:quarter|third|half|fifth|tenth)|half|(?:die |der )?hälfte|(?:ein(?:em)? )?(?:viertel|drittel|fünftel|zehntel)|\\d+ ?(?:%|percent|prozent)) (?:of (?:it|that|them|this)|davon|weg|verloren|(?:von|of) (?:dem|the) (?:geld|money))',
  SHARES: Readonly<Record<string, string>> = {
    quarter: '25',
    viertel: '25',
    third: '33',
    drittel: '33',
    half: '50',
    hälfte: '50',
    fifth: '20',
    fünftel: '20',
    tenth: '10',
    zehntel: '10',
  },
  shareOf = (q: string): string => SHARES[/\p{L}+$/u.exec(q.toLowerCase())?.[0] ?? ''] ?? /\d+/.exec(q)![0];
const BARE: Readonly<Record<string, string>> = {
  sold: 'sell',
  closed: 'close',
  bought: 'buy',
  opened: 'open',
  halved: 'halve',
  moved: 'move',
  doubled: 'double',
};

/** What was said first and taken back: that figure may go. */
export const CORRECTED: readonly Way[] = [
  // "Keep the longs close the shorts": the comma nobody says.
  way(
    `^(?<k>(?:(?:please |bitte )?(?:keep|leave|let|behalt(?:e)?|lass(?:e)?) (?:[\\p{L}&’\\x27]+ ){1,4}?)(?:(?:alone|open|run|running|laufen|offen|stehen|untouched) )?)(?<!(?:it|them|to|and|und|but|aber|then|dann|or|not|nicht|don[’\\x27]t|the|my|die|den|meine|a) )(?<d>(?:close|sell|shut|dump|exit|schließ(?:e)?|verkauf(?:e)?|mach(?:e)?) (?!orders?|trades?|positions?|to).+)$`,
    (g) => `${g['k']!.trim()}, ${g['d']!}`,
  ),
  // "Double my S&P, same leverage": how big it is, and the leverage isn't touched.
  way(
    `^(?<w>(?=.*(?<!\\p{L})(?:double|halve|half|cut|trim|reduce|verdopp\\p{L}*|halbier\\p{L}*|hälfte|twice|doppelt\\p{L}*)(?!\\p{L}))[^,;.!?]{6,90}?)(?:,? (?:and|und|but|aber|with|at|mit|bei))?,? (?:(?:the |my |its |de[nmr] |mein(?:en)? )?(?:(?:same|unchanged|gleiche[mnr]?|gleichbleibende[mnr]?|selbe[nr]?) (?:leverage|hebel)|(?:leverage|hebel)(?: (?:stays?|bleibt|remains))? (?:the same|as (?:it )?is|unchanged|untouched|alone|gleich|so|unverändert))|(?:keep|leave|behalte?|lasse?) (?:the |my |its |den |meinen )?(?:same |gleichen )?(?:leverage|hebel)(?: (?:the same|as (?:it )?is|alone|so))?)${END}`,
    (g) => g['w']!,
  ),
  // "20 on Doge, 30 on Shiba, both long".
  way(
    `^(?:(?<a>${MONEY}) (?:on|in|auf|into) (?<x>\\p{L}{2,12})(?:,| and| und|, and|, und) (?<b>${MONEY}) (?:on|in|auf|into) (?<y>\\p{L}{2,12})|(?<x2>\\p{L}{2,12}) (?<a2>${MONEY})(?:,| and| und|, and|, und) (?<y2>\\p{L}{2,12}) (?<b2>${MONEY})),? (?:both|beide[sn]?|each|jeweils|all)(?: (?:go|as|als))? (?<d>longs?|shorts?)(?: ${LEV})?${END}`,
    (g) => {
      const d = /^sho/iu.test(g['d']!) ? 'short' : 'long',
        lev = g['l'] ? ` ${bare(g['l'])}x` : '';
      return `${d} ${g['x'] ?? g['x2']!} ${g['a'] ?? g['a2']!}${lev} and ${d} ${g['y'] ?? g['y2']!} ${g['b'] ?? g['b2']!}${lev}`;
    },
  ),
  // "Hype weg bei 75": out at that price.
  way(
    `^(?<x>${MY}${NAMES}${T}) (?:weg|away|gone) (?:bei|at|zu|wenn|when|if|sobald)(?: (?:er|sie|es|it|it's|at|bei|auf))? (?<p>${FIG})(?: (?:steht|erreicht|ist|kommt))?${END}`,
    (g) => `close ${g['x']!} at ${g['p']!}`,
  ),
  // "Kill the Tesla order, keep the rest".
  way(
    `^(?:please |bitte )?(?:(?:kill|cancel|drop|remove|delete|pull|lösch(?:e)?|streich(?:e)?|storniere?|nimm) ${MY}(?<x>${NAMES}) (?:order|bid|offer|auftrag|kauforder|verkaufsorder)(?: (?:raus|weg))?|${MY}(?<x2>${NAMES}) (?:order|auftrag|kauforder|verkaufsorder) (?:weg|raus|löschen|stornieren|streichen|off|out|gone)),? (?:(?:and|und|but|aber) )?(?:(?:keep|leave|lass(?:e)?|behalt(?:e)?) (?:the |die |den )?(?:rest|others?|other ones|anderen)(?: (?:alone|in|stehen|drin|there|be|as (?:they|it) (?:are|is)))?|(?:the |die |der )(?:rest|others?|anderen) (?:stays?|bleiben|bleibt|can stay|remains?|remain)(?: (?:in|drin|stehen|there))?)${END}`,
    (g) => `cancel my ${g['x'] ?? g['x2']!} order`,
  ),
  // "Bitcoin looks weak today, I want to bet 80 dollars on that".
  way(
    `^(?:(?:so|hey|i think|ich glaube|ich finde|ich denke) )*(?<x>${NAMES}) (?:looks|look|is|seems|feels|sieht|ist|wirkt|scheint)(?: \\p{L}+){0,3}? (?:(?<d>weak|tired|overpriced|overvalued|expensive|toppy|bearish|shaky|schwach|müde|überteuert|überbewertet|teuer|wackelig)|(?<u>strong|cheap|undervalued|bullish|stark|billig|günstig|unterbewertet))(?: (?:today|heute|right now|now|gerade|aus|to me|again|wieder))*(?:,| ?[–—.]| -)(?: (?:so|and|und|also))? (?:(?:i|ich|let[’\\x27]?s|lass)(?: (?:want to|would like to|will|möchte|uns|mal))? )?(?:bet|put|stake|wager|setz(?:e|en)?|wett(?:e|en)?) (?<n>${MONEY}) (?:on (?:that|it|this)|darauf|drauf)(?: (?:setzen|wetten))?${END}`,
    (g) => `${g['d'] ? 'short' : 'long'} ${g['x']!} with ${money(g['n']!)}`,
  ),
  // "Sell half my coins to buy a new guitar": what for says nothing about the order.
  way(
    `^(?<f>(?:please |bitte )?(?:sell|close|cash (?:in|out)|verkauf(?:e)?|dump) .+?),? (?:to|so i can|um|damit ich) (?!(?:the|my) )(?<w>\\p{L}+ (?:for )?(?:a|an|my|the|our|some|the kids|mein\\p{L}*|die|den|das|eine?n?)(?: \\p{L}+){1,3})(?: (?:zu )?(?:kaufen|bezahlen|zahlen|reparieren))?${END}`,
    (g, all) => (OF_THE_ACCOUNT.test(g['w']!) ? all : g['f']!),
  ),
  // "120 Near spot coins", "50 Sui als richtige Coins".
  way(
    `(?<!\\p{L})(?<x>${NAMES}) (?:(?:spot|real|actual|echte|richtige)[- ](?=coins?(?!\\p{L}))|(?:als|as) (?:echte|richtige|real|actual|spot)[- ]?(?=coins?(?!\\p{L}|s?[- ])))`,
    (g) => `${g['x']!} `,
  ),
  way('(?<!\\p{L})(?:reckons)(?!\\p{L})', () => 'likes'),
  way('(?<!\\p{L})(?:scares|frightens|terrifies|spooks) me(?!\\p{L})', () => 'is boring me'),
  way(
    ',? (?:whichever|whatever|no matter) (?:way|which way|how|direction) (?:they|it)(?:[’\\x27]re|[’\\x27]s| are| is)? (?:going|go|goes|doing|do),?',
    () => '',
  ),
  way('(?<=(?:don[’\\x27]?t|do not) (?:want|need) .*) (?:anymore|any more|any longer)(?=[\\s.!]*$)', () => ''),
  way(
    `^(?:please |bitte )?(?:let|lass(?:e)?) (?<w>${MY}(?:${NAMES})(?:[- ]${KIND})?) (?:run|laufen),? (?:but|and|aber|und) (?:close|sell|schließ(?:e)?|verkauf(?:e)?) (?:it|ihn|sie|es)(?: automatically| automatisch)? (?:at|bei) (?<p>\\$?\\d[\\d.,]*)${END}`,
    (g) => `set the target of ${g['w']!} to ${g['p']!}`,
  ),
  // "Close these two, leave the rest open": they stay anyway.
  way(
    `(?<=(?:schließen|zu|raus|close .*|weg|dicht)),? (?:und |and )?(?:(?:den |the )?rest (?:bitte )?(?:offen lassen|offen|behalten|laufen lassen|stehen lassen|lassen|can stay|stays|stays open|bleibt|bleibt offen)|(?:leave|keep) the rest(?: open| alone| running)?)${END}`,
    () => '',
  ),
  way(
    `^alle (?<w>longs|shorts|trades|positionen) (?:um )?(?<n>\\d+ ?(?:%|prozent)|ein drittel|ein viertel|die hälfte) (?:kleiner(?: machen)?|kürzen|reduzieren|verkleinern|runter|abbauen)${END}`,
    (g) =>
      `cut all ${/longs|shorts/iu.test(g['w']!) ? g['w']! : 'trades'} by ${/drittel/iu.test(g['n']!) ? 'a third' : /viertel/iu.test(g['n']!) ? 'a quarter' : /hälfte/iu.test(g['n']!) ? 'half' : g['n']!}`,
  ),
  way('(?<!\\p{L})(?:chop|axe|jettison|offload|sacrifice) (?=(?:it|them|that|my|the|all)(?!\\p{L}))', () => 'close '),
  way(`^ich (?:opfere|opfer) (?<w>.+)$`, (g) => `close ${g['w']!}`),
  way(`^(?<w>.+) (?:absägen|(?:darf|dürfen|kann|können) (?:nach hause|gehen))${END}`, (g) => `close ${g['w']!}`),
  way(
    `^(?:bei|ab|wenn|sobald)(?: der| mein| ein(?:em)?)?(?: trade)?(?: gewinn von)? (?<n>${MONEY})(?: im)? ?(?:gewinn|plus)?(?: hat| ist| macht| liegt)?,? (?:soll|sollte) (?:mein trade|der trade|er)(?: sich)?(?: von (?:allein|selbst)| automatisch| selbst| von alleine)* (?:zugehen|schließen|zumachen|zu)${END}`,
    (g, all) => (/gewinn|plus/iu.test(all) ? `close my trade when i am up ${money(g['n']!)}` : all),
  ),
  // "Exchange 0.2 of my Ether tokens for Bitcoin".
  way(
    `^(?:i (?:wish|want|would like|[’\\x27]?d like) to |please |kindly |bitte )*(?:exchange|convert|swap|change|tausch(?:e)?|trade) (?<n>all(?: of)?|half(?: of)?|\\d[\\d.,]*(?: ?%)?(?: of)?) (?:my |the |mein(?:e[nmrs]?)? )(?<x>${NAMES})(?: (?:tokens?|coins?))? (?:for|into|to|in|gegen) (?<y>${NAMES})(?: (?:tokens?|coins?))?${END}`,
    (g) => `swap ${/^all/iu.test(g['n']!) ? 'all' : g['n']!.replace(/ of$/iu, '') + ' of'} my ${g['x']!} coins for ${g['y']!} coins`,
  ),
  // "Drop a hundred of margin onto my Doge short".
  way(
    `^(?:please |wait |ok(?:ay)? |hey )*(?:drop|throw|stick|chuck|put|shove|lob) (?<n>${MONEY}) (?:of |in |as )?margin (?:on|onto|behind|into|in|to) ${MY}(?<x>${NAMES})(?:[- ]${KIND})?(?: just in case| please)?${END}`,
    (g) => `add ${money(g['n']!)} margin to my ${g['x']!} trade`,
  ),
  way(
    `^(?:die|the|my|meine) (?<n>\\d[\\d.,]*) (?<x>${NAMES})(?: coins?)? (?:brauch(?:e)? ich nicht mehr|will ich nicht mehr|i don[’\\x27]?t need(?: any ?more| any longer)?|können weg|kann weg|können raus)${END}`,
    (g) => `sell ${g['n']!} of my ${g['x']!} coins`,
  ),
  way(
    '(?<!\\p{L})(?:whichever one|whichever|the one that|the trade that) (?:is |[’\\x27]s )?(?:losing|costing) me (?:the )?most(?!\\p{L})',
    () => 'my worst trade',
  ),
  way(
    '(?<!\\p{L})(?:if|when|once) it (?:sinks|falls|drops|goes down) so (?:far|low|much) that i(?:[’\\x27]d be|[’\\x27]m| am| would be) (?<n>[^,]+?) (?:out of pocket|down|in the red)(?!\\p{L})',
    (g) => `if i am down ${g['n']!}`,
  ),
  way(
    `^i (?:don[’\\x27]?t|do not) (?:want|need) (?:a|any|the|my|that) (?<w>stop|target)(?: loss)? (?:on|for|in) (?<x>${MY}${NAMES}(?:[- ]${KIND})?)(?: any ?more| any longer)?${END}`,
    (g) => `remove the ${g['w']!} on ${g['x']!}`,
  ),
  way(
    `^(?:bitte |please )?(?:double|verdoppel(?:e)?|verdoppeln) (?:die |den |the |my |meinen )?(?:leverage|hebel) (?:auf|bei|von|on|of|for) ${MY}(?<x>${NAMES})(?:[- ]${KIND})?${END}`,
    (g) => `double the leverage on my ${g['x']!} trade`,
  ),
  // "The meme dog".
  way('(?<!\\p{L})(?:meme[- ]dog|dog(?:gy)? (?:meme|coin)|hunde[- ]?(?:coin|münze)|the shiba one)(?!\\p{L})', () => 'dogecoin'),
  // "Please annul it", "strike the order".
  way('(?<!\\p{L})annullier(?:e|en|t)?(?!\\p{L})', () => 'stornieren'),
  way(
    `^(?:the |my |die |meine )?(?<o>(?:order|auftrag)(?:[- ][^,;]+)?|[^,;]+[- ]order|(?:verkauf|kauf|buy|sale) [^,;]+),? (?:bitte |please )?(?:strike|scrap|bin|kill|drop|cancel|storn(?:o|iere|ieren)|streich(?:e|en)?)(?: (?:it|that|that one|die|den|bitte|please))*${END}`,
    (g) => `cancel my ${g['o']!}`,
  ),
  // "Both together shut".
  way('(?<!\\p{L})zusammen (?=(?:dicht|zu|raus|weg|schließen|zumachen)(?!\\p{L}))', () => ''),
  // "I need 30 dollars out of my Bitcoin coins".
  way(
    `^(?:ich |i )?(?:brauch(?:e)?|need|could use|will|want) (?<n>${MONEY}) (?:aus|von|from|out of) (?:mein(?:e[nmrs]?)?|my|den|the) (?<x>${NAMES})[- ]?(?<k>coins?|münzen|bag|bestand)?(?: (?:raus|out|haben))?${END}`,
    (g) => `sell ${money(g['n']!)} of my ${g['x']!}${g['k'] ? ' coins' : ''}`,
  ),
  // "Half a grand".
  way('(?<!\\p{L})(?:half a (?:grand|k|thousand)|(?:ein(?:en)? )?halbe[rn]? tausender)(?!\\p{L})', () => '500 dollars'),
  // "Put half my cash into Ether coins": they are bought with it.
  way(
    `^(?:please |bitte )?(?:(?:put|stick|move|throw|invest|steck(?:e)?|pack(?:e)?) )?(?<n>all|half|(?:a )?(?:third|quarter|tenth)|\\d[\\d.]* ?(?:%|percent)|alles?|die hälfte)(?: of| von)? (?:my|the|mein(?:e[nmrs]?)?|das|vom) (?:(?:free|whole|ganzes|freies?) )?(?:cash|money|geld) (?:in|into|to) ${MY}(?<x>${NAMES})[- ](?:coins?|spot|münzen)(?: (?:please|bitte|now|jetzt|rein|stecken|packen))*${END}`,
    (g) => `buy ${g['x']!} coins with ${/^all/iu.test(g['n']!) ? 'all' : /half|hälfte/iu.test(g['n']!) ? 'half' : `${g['n']!} of`} my cash`,
  ),
  // "Move 200 from my cash to the Ether trade as margin".
  way(
    `^(?:please |bitte )?(?:(?:move|shift|put|take|send|transfer|add|top up|schieb(?:e)?|nimm|leg(?:e)?) )?(?<n>${MONEY}) (?:from|out of|of|aus|von|vom) (?:my |the |mein(?:e[nmrs]?)? )?(?:(?:free|spare|freien) )?(?:cash|money|balance|guthaben|geld|konto|wallet) (?:in|into|to|onto|behind|auf|zu|zum|hinter) ${MY}(?<x>${NAMES})(?:[- ]${KIND})?(?: (?:as|als|for) (?:extra |more )?(?:margin|collateral|sicherheit))${END}`,
    (g) => `add ${money(g['n']!)} margin to my ${g['x']!} trade`,
  ),
  // "Top up the Ether trade with 50 from my cash": where it comes from is said, and it comes from nowhere else.
  way(
    `^(?<f>.*\\d.*?)(?:,? (?:from|out of|aus|von|vom) (?:my |the |mein(?:e[nmrs]?)? )?(?:(?:free|spare|freien) )?(?:cash|cash balance|guthaben|bargeld))${END}`,
    (g, all) => (/(?<!\p{L})(?:add|top up|buy|long|short|put|kauf\p{L}*|leg)(?!\p{L})/iu.test(g['f']!) ? g['f']! : all),
  ),
  // "Put all my cash in Bitcoin": money, and no cashing in.
  way(
    `^(?<f>.*?)(?<m>(?:my|the|this|free|spare|mein(?:e[nmrs]?)?|das|freies?|ganzes?) )cash (?:in|into|on|auf) (?<r>${MY}${NAMES}(?!\\p{L}).*)$`,
    (g) => `${g['f']!}${g['m']!}money in ${g['r']!}`,
  ),
  // "Stop for Bitcoin 48,000, I mean target".
  way(
    `^(?<f>[^;?\\d]*?)(?<!\\p{L})(?:stopp?|target|ziel)(?!\\p{L})(?<m>[^;?\\d]*\\$?\\d[\\d.,]*\\d),? (?:(?:sorry|no|nein|nee|ach|oh)[, ]+)*(?:i mean|i meant|ich meine|ich mein|meinte|meine)(?: natürlich| the| den| das)? (?<w>stopp?|target|ziel)${END}`,
    (g) => `${g['f']!}${g['w']!}${g['m']!}`,
  ),
  // "Close Tesla if the loss gets bigger than 30 dollars".
  way(
    `^(?:please |bitte )?(?:close|sell|shut|exit|get (?:me )?out of|schließ|verkauf|mach)?(?:e)? ?${MY}${X}${T}(?: (?:zu|schließen|zumachen|verkaufen|raus|dicht))?,? (?:if|when|once|as soon as|wenn|falls|sobald) (?:the |my |der |mein |ich )?(?:loss|verlust|down|minus)(?: (?:gets|is|goes|becomes|grows|wird|ist))? ?(?:bigger|larger|more|greater|higher|over|above|größer|höher|mehr|über)?(?: (?:than|als|as))? (?<n>${MONEY})(?: (?:wird|ist|überschreitet|beträgt))?${END}`,
    (g) => `set the stop on my ${g['x']!} trade at a loss of ${money(g['n']!)}`,
  ),
  // "Let the Hype sell order stand but cancel the rest".
  way(
    `^(?:please |bitte )?(?:let|leave|keep|lass|behalt)(?:e)? ${MY}${X}(?:[- ](?:sell|buy|limit|verkaufs?|kauf))?[- ]?(?:order|bid|auftrag)?(?: (?:stand|stay|alone|in|standing|waiting|be|stehen|drin))?,? (?:(?:but|and|aber|und) )?(?:cancel|kill|delete|remove|storniere?|lösche?) (?:all )?(?:the |die |den )?(?:rest|others?|other (?:orders|ones)|everything else|anderen?|alles andere)${END}`,
    (g) => `cancel all orders except ${g['x']!}`,
  ),
  // "10 dollars profit is enough", "I'd be happy with 30 dollars profit".
  way(
    `^(?:(?:for |on |with |bei |beim )?${MY}${X}${T}[:,]? )?(?:i[’\\x27]?d be (?:happy|fine|ok) with |mir reichen |ich bin mit )?(?<n>${MONEY}) (?:profit|gain|gewinn|plus)(?: (?:is|are|would be) (?:enough|fine|plenty)(?: for me)?| reich(?:t|en)(?: mir)?| zufrieden)?(?: (?:on|bei|beim|with) ${MY}${X.replace('<x>', '<x2>')}${T})?${END}`,
    (g, all) =>
      /enough|fine|plenty|happy|reich|zufrieden/iu.test(all)
        ? `close ${(g['x'] ?? g['x2']) ? `my ${(g['x'] ?? g['x2'])!} trade` : 'it'} when i am up ${money(g['n']!)} on it`
        : all,
  ),
  way('(?<!\\p{L})leerverkauf(?:e|en|t)?(?!\\p{L})', () => 'shorte'),
  // "Gold: stop 50 dollars under the current one".
  way(
    `^${MY}${X}${T}[:,]? (?<w>stopp?|target|ziel) (?<n>${MONEY}) (?<d>under|below|above|over|unter|über) (?:the current one|the old one|where it is(?: now)?|dem (?:jetzigen|aktuellen|alten))${END}`,
    (g) =>
      `${/^(?:above|over|über)$/iu.test(g['d']!) ? 'raise' : 'lower'} my ${g['x']!} ${/^s/iu.test(g['w']!) ? 'stop' : 'target'} by ${money(g['n']!)}`,
  ),
  // "Nvidia auf 160 laufen lassen, dann raus".
  way(
    `^(?:let |lass(?:e)? )?${MY}${X}${T} (?:run |laufen )?(?:to|till|until|up to|bis|bis auf|auf) (?<n>\\$?\\d[\\d.,]*\\d)(?: (?:laufen lassen|laufen|run))?,? (?:and |und )?(?:then|dann) (?:raus|out|close(?: it)?|zu|zumachen|schließen|verkaufen|sell(?: it)?|weg)${END}`,
    (g) => `set the target of my ${g['x']!} trade to ${g['n']!}`,
  ),
  // "Bitcoin long bis 55000": that is where it ends.
  way(
    `(?<!\\p{L})(?<k>long|short),? (?:bis|till|until)(?: zu| auf)? (?=\\$?\\d)(?!\\d+ ?(?:uhr|am|pm|o.?clock))`,
    (g) => `${g['k']!} target `,
  ),
  // "Verkaufe Link, und mit der Hälfte davon Hype": the second is bought.
  way(
    `(?<a>(?:and|und|,) (?:then |dann )?)(?<b>(?:with|mit|für|from|von) (?:(?:half|der hälfte|a third|einem drittel|the money|dem geld) )?(?:of (?:it|that)|davon|it|that|dem geld|dem erlös|the money|the proceeds)),? ${X}(?<c> coins?| münzen)?${END}`,
    (g) => `${g['a']!}buy ${g['x']!}${g['c'] ?? ''} ${g['b']!}`,
  ),
  way(
    `^(?:the |my |die |mein(?:e)? |das )?${X}[- ](?:thing|one|sache|ding|geschichte|story)[,:]? (?<n>${MONEY}) (?:more|mehr|obendrauf|on top|dazu)${END}`,
    (g) => `put ${money(g['n']!)} more into my ${g['x']!} trade`,
  ),
  // "Close all but the two best": those stay.
  way(
    `(?<!\\p{L})(?:all|everything|every (?:trade|position|one)|all (?:of )?(?:my |the |of them )?(?:trades|positions|ones)|all of them|the lot) (?:but|bar|save(?: for)?|apart from|other than|besides) (?=(?:for )?(?:my |the )?(?:(?:\\d|${NUMBER}) )?(?:best|worst|biggest|largest|smallest|oldest|newest|top|winn|los(?:ers|ing)|longs|shorts|green|red|profitable|most|highest|lowest))`,
    () => 'everything except ',
  ),
  // "Move all stops up 2 percent": from where they are.
  way(
    `^(?<f>(?:please |bitte )?)(?:move|shift|push|bring|pull|slide|nudge|take|put|drag) (?<w>(?:all (?:of )?(?:my |the )?|every |my |the |both )?(?:${NAMES} )?stops?(?: (?:on|of|for) (?:my |the )?${NAMES}(?: ${KIND})?)?) (?<d>up|higher|down|lower) (?:by |another )?(?<n>\\d+(?:[.,]\\d+)?) ?(?:%|percent)${END}`,
    (g) => `${g['f']!}${/^(?:up|higher)$/iu.test(g['d']!) ? 'raise' : 'lower'} ${g['w']!} by ${g['n']!}%`,
  ),
  // "Sell XRP, 0.95 minimum": a price.
  way(
    `^(?<f>(?:please |bitte )?(?:sell|verkauf(?:e)?|offload|dump) ${MY}${X}(?: coins?| münzen)?),? (?:for |at |für |zu |bei )?(?:(?:at least|min(?:imum)?|mindestens|wenigstens|no less than) (?<n>\\$?\\d[\\d.,]*)|(?<m>\\$?\\d[\\d.,]*) (?:minimum|min|mindestens|or better|or more|oder mehr|oder besser))${END}`,
    (g) => `${g['f']!} at ${(g['n'] ?? g['m'])!}`,
  ),
  way(
    `^(?:please |bitte )?(?:get|i want|ich will|hol) (?:me |mir )?(?:at least|minimum|no less than|mindestens) (?<n>\\$?\\d[\\d.,]*) (?:for|für) (?:each of )?(?:my |the |meine |die )${X} (?<c>coins|münzen)${END}`,
    (g) => `sell my ${g['x']!} coins at ${g['n']!}`,
  ),
  // "Dump the trades, keep the coins", and the other way round.
  way(
    `^(?:please |bitte )?(?:dump|sell|close|shut|kill|exit|verkauf|schließ|schmeiß)(?:e|en)? (?:all )?(?:of )?(?:my |the |die |meine |alle )(?<a>coins|münzen|trades|positions|positionen),? (?:(?:and|but|und|aber) )?(?:keep|leave|hold|behalt|lass)(?:e|en)? (?:all )?(?:my |the |die |meine )(?<b>coins|münzen|trades|positions|positionen)(?: (?:open|alone|laufen|offen|stehen|in ruhe))?${END}`,
    (g, all) => {
      const [a, b] = [g['a']!, g['b']!].map((x) => /^(?:coins|münzen)$/iu.test(x));
      return a === b ? all : a ? 'sell all my coins' : 'close all my trades';
    },
  ),
  // "I don't want any shorts open overnight, so get rid of both of them": what they are stands in the reason.
  way(
    `^(?:i (?:do not|don[’\\x27]?t|dont) want (?:any|my) (?<a>shorts|longs) (?:sitting |left |to be |staying )?(?:open|running)(?: \\p{L}+){0,3},? (?:so )?(?:please )?(?:get rid of|close|kill|shut) (?:both|all|them)(?: (?:of them|three|now|right now))*|i[’\\x27]?d (?:sleep|feel|be) (?:\\p{L}+ ){1,3}if (?:all |both )?(?:my |of my )?(?:two |three |four )?(?<b>shorts|longs) (?:were|was) (?:closed|gone|shut)(?: (?:before|by|tonight|today|now)[^,;\\d]{0,30})?)${END}`,
    (g) => `close all my ${(g['a'] ?? g['b'])!}`,
  ),
  // "Since my Tesla trade made $64 this week, I'd like to …": what was, and no part of the order.
  way(
    `^(?:since|because|weil|da) (?:my|the|mein(?:e|er)?|der|die) [^,;.?]{3,50}(?<!\\p{L})(?:made|lost|earned|won|brought|gemacht|verloren|gebracht|verdient|gewonnen)(?!\\p{L})[^,;?]{0,40}, (?=(?:i[’\\x27]?d like|i want|i would like|please|open|buy|close|sell|long|short|kauf|ich (?:will|möchte|würde)|möchte ich|will ich|bitte|mach|setz|put|let[’\\x27]?s)(?!\\p{L}))`,
    () => '',
  ),
  // "Can my S&P target be lifted from 7,600 up to 7,720?"
  way(
    `^(?:can|could|kann|könnte) ${MY}${X}${T} (?<w>target|stopp?|ziel) (?:be |bitte )?(?:lifted |moved |raised |lowered |pushed |shifted |brought )?(?:(?:up |down )?(?:from|von) (?:${FIG}) )?(?:up |down )?(?:to|auf) (?<n>${FIG})(?: (?:verschoben|gesetzt|angehoben|gezogen|gesenkt) werden)?[\\s.!?]*$`,
    (g) => `move the ${/^s/iu.test(g['w']!) ? 'stop' : 'target'} of my ${g['x']!} trade to ${g['n']!}`,
  ),
  // "Out of my six open positions, …": which ones they are comes behind it.
  way(
    `^(?:out )?(?:of|von) (?:all )?(?:my|meinen) (?:(?:\\d|${NUMBER}) )?(?:open |offenen )?(?:positions|trades|positionen),? (?=(?:leave|keep|close|lass|schließ|behalt)(?:e|en)? (?:only|just|all|the|nur|alle|die) )`,
    () => '',
  ),
  way(
    `^(?<f>[^;?]*?)(?<![\\d.,])(?<a>\\d[\\d.,]*)(?<m>(?: [\\p{L}$%-]+){0,6}),? (?:(?:sorry|ich|i|äh|oops|ups|nein|no|quatsch),? )*(?:meinte|mein(?:e)? natürlich|meant|meant to say) (?<b>\\d[\\d.,]*)(?: (?:sorry|natürlich|of course))?(?<e>,? (?:aus|vom|von|from|off|out of) (?:dem |the |my |meinem )?(?:trade|long|short|position|coins))?${END}`,
    (g, all) => (/\d/.test(g['f']!) ? all : `${g['f']!}${g['b']!}${g['m']!}${(g['e'] ?? '').replace(/^,/, '')}`),
  ),
  way(
    `^(?<f>(?:please |bitte )?(?:raise|lift|lower|move|shift|bring|change|push|set) ${MY}(?:waiting )?${X} (?:buy|sell|bid|order)) from (?:${FIG}) to (?=${FIG})`,
    (g) => `${g['f']!} to `,
  ),
  way(
    `^(?<f>(?:bitte )?(?:zieh|schieb|setz|heb|senk|verschieb|änder)(?:e|en)? ${MY}(?:wartende[nrs]? )?${X}[- ](?:order|kauf|verkauf|auftrag)) von (?:${FIG}) auf (?=${FIG})`,
    (g) => `${g['f']!} auf `,
  ),
  // "Statt 2 Tesla nur 1 in der Order".
  way(
    `^(?:statt|instead of) (?:${FIG}|${NUMBER}) ${X}(?:[- ](?:coins?|shares?|aktien?))? (?:nur |only |just )?(?<n>\\d[\\d.,]*|${NUMBER}) in (?:der|meiner|the|my) (?:wartenden |waiting )?(?:verkaufs|kauf|sell |buy )?order${END}`,
    (g) => `change my ${g['x']!} order to ${g['n']!.trim()} coins`,
  ),
  // "Flip my Bitcoin long, actually nah, leave it long, just put a target at 53,000".
  way(
    `^(?:(?:wait|ok|okay|so|please|bitte)[, ]+)*(?:flip|turn|close|reverse|dreh|schließ|mach)(?:e|en)? ${MY}${X}(?:[- ]${KIND})?[^.;!?\\d]{0,40}?(?:,| ?[–—]| -|\\.)? ?(?:(?:actually|halt|nee|nein|no|nah|stopp?|wait|warte|doch|lieber)[, ]+)+(?:(?:leave|keep|lass)(?:e)? (?:it|ihn|sie|es|den)(?: (?:long|short|open|offen))?|don[’\\x27]?t (?:close|flip|turn) it)(?:,? (?:and|und))?,? (?:(?:just|nur|only) )?(?:(?:put|set|setz|stell|move|gib)(?:e)?(?: (?:nur|ihm|just))* (?:a |an |the |nen |einen |ein |den |das )?(?<w>stopp?|target|ziel) (?:at|bei|auf|to) (?<n>${FIG})(?: rein| hin)?|(?:dial|bring|take|turn|set|put|lower|cut|senk|setz|dreh)(?:e)? (?:its |the |the trade[’\\x27]?s |den |seinen )?(?:leverage|lev|hebel) (?:down |up |runter )?(?:to|auf) (?<l>\\d+)(?: ?x|[- ]?fach)?)${END}`,
    (g) =>
      g['l']
        ? `set the leverage on my ${g['x']!} trade to ${g['l']}`
        : `set the ${/^s/iu.test(g['w']!) ? 'stop' : 'target'} of my ${g['x']!} trade to ${/^\d{1,3}(?:\.\d{3})+$/.test(g['n']!) ? g['n']!.replace(/\./g, '') : g['n']!}`,
  ),
  // "… — no, hold on, add 90 dollars of margin to the Solana short": a whole order in place of the first.
  way(
    `^[^;?–—]{8,110}(?:,| ?[–—]| -|\\.) ?(?:(?:actually|halt|wait|warte|ach)[, ]+)*(?:nee|nein|no|nah|nope|scratch that|forget (?:it|that)|vergiss es)(?:[, ]+(?:halt|wait|warte|actually|lieber|doch|sorry|rather))*[, ]+(?<b>(?:add|remove|buy|sell|short|long|close|cancel|kauf|verkauf|schließ|storniere?|streich|nimm|pack|leg)(?:e|en)? (?:lieber |doch |rather |bitte )?(?=[^;?]*${NAMES}(?!\\p{L}))(?=[^;?]*\\d)[^;?]{8,90})$`,
    (g) => g['b']!.replace(/^(\p{L}+) (?:lieber|doch|rather|bitte) /iu, '$1 '),
  ),
  way(
    `^(?<v>buy|kauf(?:e)?) ${X} (?:with|for|mit|für) (?<n>${MONEY}),? (?:actually |nee |no |nein )*(?:forget (?:that|it)|vergiss (?:das|es)|scratch that),? (?:lieber |rather )?(?:buy|kauf(?:e)?|get) (?<y>${NAMES}) (?:with|for|mit|damit|dafür)(?: it| that)?(?: instead)?${END}`,
    (g) => `${g['v']!} ${g['y']!} for ${g['n']!.trim()}`,
  ),
  // "Close my oldest and my newest trade".
  way(
    `^(?<v>close|shut|exit|sell|schließ|beende|mach)(?:e|en)? (?:my |the |mein(?:e[nrs]?)? |den )?(?<a>oldest|newest|biggest|smallest|best|worst|älteste[nrs]?|neueste[nrs]?|größte[nrs]?|kleinste[nrs]?|beste[nrs]?|schlechteste[nrs]?) (?:and|und) (?:my |the |mein(?:e[nrs]?)? |den )?(?<b>oldest|newest|biggest|smallest|best|worst|älteste[nrs]?|neueste[nrs]?|größte[nrs]?|kleinste[nrs]?|beste[nrs]?|schlechteste[nrs]?) (?<k>trades?|positions?|winners?|losers?|gewinner|verlierer|position(?:en)?)(?: zu)?${END}`,
    (g) =>
      /^(?:winner|loser|gewinner|verlierer)/iu.test(g['k']!)
        ? `close my ${g['a']!} trade and close my ${g['b']!} ${g['k']!}`
        : `close my ${g['a']!} trade and close my ${g['b']!} trade`,
  ),
];

export const DAILY: readonly Way[] = [
  // "Close Tesla at a loss of 30", "schließen bei 30 Gewinn".
  way(
    `^(?:please |bitte )?(?:(?:close|exit|sell) ${MY}(?<x>${NAMES})(?<k> (?:trade|position|long|short))?|${MY}(?<x2>${NAMES})(?<k2>[- ](?:trade|position|long|short))? (?:schließen|zu(?:machen)?|raus|close|out|verkaufen)) (?:(?:at|with|bei|mit) (?:an? )?(?<l>loss|profit|gain|win|verlust|gewinn|plus|minus) (?:of |von )?(?<n>${MONEY})|(?:at|with|bei|mit) (?<n2>${MONEY}) (?<l2>loss|profit|gain|win|verlust|gewinn|plus|minus|miese))${END}`,
    (g) =>
      `close my ${(g['x'] ?? g['x2'])!} trade when it is ${/^(?:loss|verlust|minus|miese)/iu.test((g['l'] ?? g['l2'])!) ? 'down' : 'up'} ${money((g['n'] ?? g['n2'])!)}`,
  ),
  // "Sell order for Link, 45 at 9", "place a sell order on 45 Link at 9".
  way(
    `^(?:(?:please|bitte|place|put|set|make|open|leg(?:e)?|setz(?:e)?) )*(?:an? |eine? )?(?:sell(?:ing)?|verkaufs?)[- ]?(?:order|auftrag|limit)(?: in)? (?:for|on|of|für|über|auf) (?:my |the |meine )?(?:(?<x>${NAMES})[,:]? (?<n>\\d[\\d.,]*)|(?<n2>\\d[\\d.,]*) (?<x2>${NAMES}))(?<c> coins| münzen| shares| aktien)? (?:at|bei|zu) (?<p>\\$?\\d[\\d.,]*)${END}`,
    (g) => `sell ${(g['n'] ?? g['n2'])!} ${(g['x'] ?? g['x2'])!}${g['c'] ?? ''} at ${g['p']!}`,
  ),
  // "Half Nvidia out at 150, the rest at 160".
  way(
    `^(?:please |bitte )?(?:(?:close|sell|take|verkauf(?:e)?|schließ(?:e)?) )?(?:die |the )?(?:half|hälfte)(?: of| von| vom| der)? ${MY}(?<x>${NAMES})(?<k>[- ](?:trade|position|long|short|coins?|münzen))?(?: out| raus)? (?:at|bei) (?<a>\\$?\\d[\\d.,]*\\d)(?: out| raus| verkaufen| off)?,? (?:(?:and|und|then|dann) )?(?:(?:the|den|der) )?(?:rest|other half|andere hälfte) (?:out )?(?:at|bei) (?<b>\\$?\\d[\\d.,]*\\d)(?: raus| out)?${END}`,
    (g) => `close half of ${g['x']!}${g['k'] ?? ''} at ${g['a']!} rest at ${g['b']!}`,
  ),
  // "200 less Hype".
  way(
    `^(?:please |bitte )?(?<n>${MONEY}) (?:less|fewer|weniger) (?:of |von )?${MY}(?<x>${NAMES})(?<k> (?:coins?|münzen|shares?|aktien))?${END}`,
    (g) => `${g['x']!}${g['k'] ?? ''} ${g['n']!} weniger`,
  ),
  // "Sell gold and silver short 100 each": one deed for both, said around them.
  way(
    `^(?:please |bitte )?(?:sell|verkauf(?:e)?|go|geh(?:e)?) (?<x>${LISTED}) (?<s>short|long|leer) (?:(?:with|for|mit|für) )?(?<n>${MONEY}) (?:each|apiece|je|jeweils)${END}`,
    (g, all) =>
      /^(?:please |bitte )?(?:sell|verkauf)/iu.test(all) && g['s'] === 'long'
        ? all
        : `${g['s'] === 'long' ? 'long' : 'short'} ${g['x']!} ${money(g['n']!)} each`,
  ),
  // "Biete meine Sol zu 200 an": to sell.
  way(
    `^(?:please |bitte )?(?:biete|offer) (?<w>(?:my |the |mein(?:e[nmrs]?)? |die |den )?)(?<x>${NAMES})(?<k>[- ](?:coins?|münzen))? (?:zu|für|bei|for|at) (?<p>\\$?\\d[\\d.,]*\\d)(?: (?:an|dollar|dollars))*${END}`,
    (g) => `sell ${/mein|my/iu.test(g['w']!) ? 'my ' : ''}${g['x']!}${g['k'] ? ' coins' : ''} at ${g['p']!}`,
  ),
  // "Sell my Ether but keep the trade": then it is the coins.
  way(
    `^(?:please |bitte )?(?:sell|close|dump|verkauf(?:e)?|schließ(?:e)?) (?<n>half (?:of )?|\\d+ ?% of )?${MY}(?<x>${NAMES}),? (?:but|and|aber|und) (?:keep|leave|lass(?:e)?|behalt(?:e)?|don[’\\x27]t touch) ${MY}(?:${NAMES}[- ])?(?<k>trade|position|long|short|coins?|münzen)(?: (?:open|alone|running|laufen|offen|stehen|drin))?${END}`,
    (g) => (/coin|münz/iu.test(g['k']!) ? `close ${g['n'] ?? ''}my ${g['x']!} trade` : `sell ${g['n'] ?? ''}my ${g['x']!} coins`),
  ),
  // "I want 1000 dollars in Nvidia in total", "my Nvidia trade should be 1000 dollars".
  way(
    `^(?:i want|i[’\\x27]?d like|ich will|ich möchte) (?:to have )?(?<n>${MONEY}) (?:in|on|auf) ${MY}(?<x>${NAMES})(?:[- ]${KIND})? (?:in total|total|in all|altogether|insgesamt)${END}`,
    (g) => `bring my ${g['x']!} trade to ${money(g['n']!)}`,
  ),
  way(
    `^(?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die )?(?<x>${NAMES})[- ](?:trade|position) (?:should|soll|ought to) (?:only |nur )?(?:be |have )?(?:auf )?(?<n>${MONEY}(?<=dollars?|bucks|usdc?|\\$ ?[\\d.,]+))(?: (?:big|in total|total|groß))?(?: (?:sein|haben))?${END}`,
    (g) => `bring my ${g['x']!} trade to ${money(g['n']!)}`,
  ),
  // "Make my Nvidia trade 1000 dollars": so big in all.
  way(
    `^(?:please |bitte )?(?:make|mach(?:e)?) (?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die |das )?(?<x>${NAMES})[- ](?:trade|position|bet|wette|(?<=(?:my|mein\\p{L}*) .*)(?:long|short))(?: size)? (?:a |auf |to )?(?<n>\\$ ?\\d[\\d.,]*|${MONEY}(?<=dollars?|bucks|usdc?|\\$))(?: (?:big|in total|total|overall|groß))?${END}`,
    (g) => `bring my ${g['x']!} trade to ${money(g['n']!)}`,
  ),
  // "Add enough to Nvidia to make it 1000": so big in all.
  way(
    `^(?:please |bitte )?(?:add|buy|put)(?: enough| more| something)*(?: (?:to|on|in|into|of))? ${MY}(?<x>${NAMES})(?:[- ]${KIND})? (?:to make it|to get it to|until it is|until it[’\\x27]s|so it[’\\x27]s|so that it is) (?<n>${MONEY})(?: in total| total| big| overall)*${END}`,
    (g) => `bring my ${g['x']!} trade to ${money(g['n']!)}`,
  ),
  // "Make Solana 10 coins smaller".
  way(
    `^(?:please |bitte )?(?:make|mach(?:e)?) ${MY}(?<x>${NAMES})(?:[- ]${KIND})? (?<n>\\d[\\d.,]*)(?: (?:coins?|pieces|stück))? (?:smaller|kleiner)${END}`,
    (g) => `reduce ${g['x']!} by ${g['n']!}`,
  ),
  // "Nvidia minus ten percent, then out".
  way(
    `^${MY}(?<x>${NAMES})(?:[- ]${KIND})? (?:minus|down|runter|drops|fällt) (?<n>(?:\\d[\\d.,]*|${NUMBER}) ?(?:%|percent|prozent)),? (?:(?:and |und )?(?:then|dann) )(?:i[’\\x27]?m |i want |bin ich |will ich )?(?:out|raus|close|zu|weg|sell|verkaufen)${END}`,
    (g) => `close my ${g['x']!} trade if it falls ${g['n']!}`,
  ),
  // "Close everything but keep the coins".
  way(
    `^(?:please |bitte )?(?:close|shut|exit|schließ(?:e)?|mach(?:e)?) (?:everything|all|alles)(?: (?:zu|dicht))?,? (?:but |and |aber |und )?(?:keep|leave|behalt(?:e)?|lass(?:e)?) (?:my |the |meine |die )?(?:coins|münzen)(?: (?:alone|untouched|in ruhe|liegen|da))?${END}`,
    () => 'close all my trades',
  ),
  // "Limit order, Bitcoin, 45000, 50 dollars".
  way(
    `^(?:limit(?:[- ]?order)?|order)[,:]? (?<x>${NAMES})(?<k> coins?)?,? (?:at |bei )?(?<p>\\$?\\d[\\d.,]*k?),? (?:for |für )?(?<n>${MONEY}(?<=dollars?|bucks|usdc?|\\$))${END}`,
    (g) => `buy ${g['x']!}${g['k'] ?? ''} for ${g['n']!} at ${g['p']!}`,
  ),
  // "Average down on Bitcoin with 50": more of the same.
  way(
    `^(?:please |bitte )?(?:average|avg)(?: me)? (?:down|up|in|into|down on|in on)(?: (?:on|in|into))? ${MY}(?<x>${NAMES})(?<k>[- ](?:trade|position|long|short|coins?))? (?:with|by|for) (?<n>${MONEY})${END}`,
    (g) => `add ${money(g['n']!)} to my ${g['x']!}${g['k'] ?? ''}`,
  ),
  // "Only keep Bitcoin and Nvidia".
  way(
    `^(?:please |bitte )?(?:only keep|keep only|just keep|behalt(?:e)? nur|nur) (?:my |the |meine[nr]? )?(?<x>${LISTED})(?: (?:open|offen|behalten))?${END}`,
    (g) => `close everything except ${g['x']!}`,
  ),
  // "Put stops everywhere at 5 percent".
  way(
    `(?:put|set|setz(?:e)?|mach(?:e)?) (?:a |einen? )?stopp?s? (?:everywhere|überall|on everything|auf alles|bei allem)(?: hin)? (?:at |bei |auf |mit |with )?(?<n>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent)(?: (?:below|away|abstand))?${END}`,
    (g) => `put a ${g['n']!}% stop on every trade`,
  ),
  // "Bitcoin, Ether and Solana for 300 in total".
  way(
    `^(?:(?:please |bitte )?(?:buy |kauf(?:e)? |get |hol(?:e)? ))?(?<x>${NAMES}(?:(?:, ?| and | und | & |, and | plus | )${NAMES}){1,3}) (?:for|für) (?:(?:a total of |insgesamt |zusammen )(?<n>${MONEY})|(?<m>${MONEY}) (?:in )?(?:total|all|together|altogether|insgesamt|zusammen|gesamt))${END}`,
    (g) => `buy ${(g['n'] ?? g['m'])!} split across ${g['x']!}`,
  ),
  // "All my Solana into Bitcoin".
  way(
    `^(?:(?:please |bitte )?(?:put|move|turn|roll|steck(?:e)?|pack(?:e)?) )?(?:all(?: of)?|alle?|mein(?:e|en)? (?:ganze[ns]?|gesamte[ns]?)) (?:my |the |meine[nr]? )?(?<x>${NAMES})(?<c> coins| münzen)? (?:into|to|in) (?<y>${NAMES})${END}`,
    (g) => `swap my ${g['x']!}${g['c'] ?? ''} for ${g['y']!}`,
  ),
  // "Move 300 from Solana to Hype".
  way(
    `^(?:please |bitte )?(?:move|shift|roll|verschieb(?:e)?|schieb(?:e)?|pack(?:e)?|steck(?:e)?) (?<n>${MONEY}) (?:from|out of|von|aus) ${MY}(?<x>${NAMES})(?<c> coins| münzen)? (?:to|into|nach|in|zu) ${MY}(?<y>${NAMES})${END}`,
    (g) => `sell ${money(g['n']!)} of my ${g['x']!}${g['c'] ?? ''} and buy ${g['y']!} with it`,
  ),
  way(
    `(?<!\\p{L})(?<n>\\d+(?:[.,]\\d+)? ?(?:%|percent|prozent)|half|a third|a quarter) of my (?:money|funds|balance|capital)(?!\\p{L})`,
    (g) => `${g['n']!} of my account`,
  ),
  way(
    `^(?:please |bitte )?(?:only keep|keep only|behalt(?:e)? nur|nur) ${MY}${X}${T}(?: (?:open|offen|behalten))?${END}`,
    (g) => `close everything except ${g['x']!}`,
  ),
  // "Minus 30 percent on the Nvidia size".
  way(
    `^(?:minus|less|weniger) (?<n>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent) (?:on|off|of|from|bei|beim|vom|von|auf) ${MY}${X}(?:s)?[- ]?(?:size|größe|trade|position)${END}`,
    (g) => `close ${g['n']!}% of my ${g['x']!} trade`,
  ),
  // "Ziel plus 4 Prozent, Stop minus 2": both are percent.
  way(
    `(?<a>(?:target|(?:kurs)?ziel|take profit|tp)(?: bei| at| auf)? ?(?:plus |\\+ ?)?\\d+(?:[.,]\\d+)?)(?<u> ?%| percent| prozent)(?<m>,? (?:and |und )?)(?<s>stopp?(?: loss)?|sl)(?: bei| at| auf)? (?:minus |[-–−] ?)(?<n>\\d+(?:[.,]\\d+)?)(?! ?(?:%|percent|prozent|\\$|dollar)|[\\d.,]*\\d)`,
    (g) => `${g['a']!}${g['u']!}${g['m']!}${g['s']!} ${g['n']!}%`,
  ),
  // "Mach die Hälfte vom Nvidia-Gewinn fest": half of the trade, sold.
  way(
    `^(?:bitte )?(?:mach|sichere?|nimm|realisiere?|streich)(?:e)? (?:mir )?(?:die |den )?(?<p>hälfte|halben|drittel|viertel) (?:(?:vom|von|des|der|meine[ms]) )?${MY}${X}(?:s)?[- ]?(?:trades?[- ]?)?gewinn(?:s|e|en)?(?: (?:fest|mit|ein|raus))?${END}`,
    (g) => `close ${/drittel/iu.test(g['p']!) ? 'a third' : /viertel/iu.test(g['p']!) ? 'a quarter' : 'half'} of my ${g['x']!} trade`,
  ),
  way(
    `^(?:bitte )?(?:behalt(?:e)?|lass) (?:bitte )?nur (?:meine |die )?gewinner(?: (?:offen|laufen|stehen))?${END}`,
    () => 'keep only my winners',
  ),
  way(
    `(?<=${NAMES} (?:verkauf|sell|close|schließ)(?:e|en)?(?: ich)?),? (?:alle miteinander|alle zusammen|allesamt|the lot|all of them)${END}`,
    () => ' alle',
  ),
  way(
    '^i(?: would|[’\\x27]?d) be (?:much |very |most |really |so )?(?:obliged|grateful|thankful) if you (?:would |could )?(?<v>sold|closed|bought|opened|halved|moved|doubled|sell|close|buy|open|halve|move|double)(?!\\p{L})',
    (g) => BARE[g['v']!.toLowerCase()] ?? g['v']!,
  ),
  way(
    `^(?:please |bitte )?(?:halve|cut in half|halbiere?) (?:my |meine |die )?(?<l>${LISTED})(?: (?:coins|holdings|münzen|bestände))${END}`,
    (g) => each(g['l']!, (x) => `sell half of my ${x} coins`),
  ),
  way(
    `^${MY}${X}${T} (?:darf|kann|soll|may|can|should) (?:ruhig |gern |gerne |bitte |noch )*(?:um |by )?(?<n>${MONEY}) (?:wachsen|größer werden|größer sein|zulegen|grow|bigger|be bigger)${END}|^${MY}(?<x2>${NAMES})${T} (?:may|can|should) (?:grow|get bigger|go up) by (?<n2>${MONEY})${END}`,
    (g) => `put ${money((g['n'] ?? g['n2'])!)} more into my ${(g['x'] ?? g['x2'])!} trade`,
  ),
  // "Take my Ripple and turn every bit of it into Solana coins".
  way(
    `^(?:please |bitte )?(?:take|nimm|use) (?:all )?(?:my |mein(?:e|en)? |the |die )${X}(?: coins?| münzen)?,? (?:and |und )?(?:turn|swap|convert|change|put|move|roll|mach|tausch|steck)(?:e)? (?:every (?:bit|last bit|one) of (?:it|them)|all of (?:it|them)|it all|them all|it|them|everything|sie|alles)(?: alle)? (?:into|to|for|in|gegen|zu)(?<r> real| spot)? (?<y>${NAMES})(?<c> coins?| münzen)?(?: um)?${END}`,
    (g) => `sell all my ${g['x']!} coins and buy ${g['y']!}${(g['c'] ?? g['r']) ? ' coins' : ''} with the proceeds`,
  ),
  way(
    `^(?:please |bitte )?(?:withdraw|take|pull|move|get|hol|zieh|nimm)(?:e)? (?<n>${MONEY}) (?:of |an )?(?:margin|collateral|sicherheit) (?:from|out of|off|aus|von|vom) ${MY}${X}(?:[- ](?<k>${KIND}))? (?:back )?(?:into|to|in|auf|zurück (?:in|auf)) (?:my |the |mein(?:e|en)? |das )?(?:free |freies |freie |available )?(?:balance|cash|account|konto|guthaben|geld|money)(?: zurück)?${END}`,
    (g) => `remove ${money(g['n']!)} margin from my ${g['x']!} ${g['k'] ?? 'trade'}`,
  ),
  way(`^(?:bitte )?zieh(?:e)? (?<n>${MONEY}) (?:margin|sicherheit) (?:ab|raus|weg)${END}`, (g) => `take ${money(g['n']!)} margin out`),
  way(
    '(?<!\\p{L})(?:verschlanken|eindampfen|zurückfahren|zusammenstreichen|stutzen|abspecken|runterfahren)(?!\\p{L})',
    () => 'verkleinern',
  ),
  way('(?<!\\p{L})(?:ebenfalls|gleichfalls) ', () => ''),
  way('(?<!\\p{L})(?:at|with|bei|mit) (?:an? |einem )?limit (?:of|von) (?=\\$?\\d)', () => 'at '),
  way(',? (?:allerdings |aber |but )?(?:geduld|mit geduld|warten|patience|be patient) (?:bis|until|till) (?=\\$?\\d)', () => ' limit '),
  // "Bei 47 freu ich mich, bei 40 geb ich auf".
  way(
    '(?:bei|at) (?<n>\\$?\\d[\\d.,]*) (?:freu ich mich|bin ich (?:froh|glücklich|happy)|i[’\\x27]?m happy|i am happy|i[’\\x27]?ll be happy)',
    (g) => `target at ${g['n']!}`,
  ),
  way(
    '(?:bei|at|unter|under|below) (?<n>\\$?\\d[\\d.,]*) (?:geb(?:e)? ich auf|aufgeben|schmeiß ich hin|i give up|i[’\\x27]?ll give up|giving up)',
    (g) => `stop at ${g['n']!}`,
  ),
  way('(?:give up|aufgeben) (?:at|below|under|bei|unter) (?=\\$?\\d)', () => 'stop at '),
  way(
    `(?<=\\p{L}.*),? (?:aber |but |und |and )?(?:nie|niemals|never|nicht|höchstens|not) (?:mehr als |more than |to lose more than |lose more than )(?<n>${MONEY})(?: dabei| davon)? (?:verlieren|riskieren|to lose|loss)${END}`,
    (g) => `, stop at a loss of ${money(g['n']!)}`,
  ),
  // "Why is my Bitcoin long unprotected? Stick a stop on it at 48,150."
  way(
    `^(?:why|warum|wieso) (?:is|has|hat|ist|does) ${MY}${X}${T} [^\\d;]{3,60}?(?:—|–|-|[,.?!]) ?(?:please |bitte |just )*(?:stick|put|set|slap|setz|leg|pack)(?:e|en)? (?:a |an |einen |nen )?stopp? (?:on it |da |ihm |drauf |under it |rein )?(?:at|bei|auf) (?<n>${FIG})(?: drauf| rein)?${END}`,
    (g) => `set the stop on my ${g['x']!} trade to ${g['n']!}`,
  ),
  way(
    `^(?:the |my |der |mein )?${X}${T} (?:has no|has not got a|hat keinen|hat noch keinen) stopp?(?:,? (?:and |und )?(?:that|das|it|this) (?:worries|bothers|scares|nervt|stört|macht)[^,;\\d]{0,24})?,? (?<n>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent) (?:under|below|unter) (?:the |dem |its )?(?:price|preis|kurs)(?: now| jetzt)? (?:would do|will do|is fine|passt|wäre gut|reicht)${END}`,
    (g) => `set the stop on my ${g['x']!} trade ${g['n']!}% below the price`,
  ),
  // "Das Älteste, was ich offen habe, soll geschlossen werden", "was ich als Allererstes aufgemacht habe …".
  way(
    `^(?:das älteste,? was ich offen habe?,?|was ich (?:als )?(?:aller)?erstes? (?:aufgemacht|eröffnet) habe?,?|(?:whatever|what|the one) i opened first,?) (?:soll |kann |should |can )?(?:jetzt |bitte |now |please )*(?:geschlossen werden|schließen|zu|weg|zumachen|be closed|go|close)${END}`,
    () => 'close my oldest trade',
  ),
  way(
    `^(?:das neueste,? was ich offen habe?,?|was ich (?:als )?(?:letztes|zuletzt) (?:aufgemacht|eröffnet) habe?,?|(?:whatever|what|the one) i opened last,?) (?:soll |kann |should |can )?(?:jetzt |bitte |now |please )*(?:geschlossen werden|schließen|zu|weg|zumachen|be closed|go|close)${END}`,
    () => 'close my newest trade',
  ),
  way(
    `^(?:ich will(?:,? dass)?|i want|i[’\\x27]?d like) (?:nichts mehr|nothing|keine orders? mehr) (?:auf (?:die )?ausführung wartet|wartet|(?:to be )?(?:waiting|pending|left waiting)(?: any ?more)?)${END}`,
    () => 'cancel all my orders',
  ),
  way(
    `^(?:i own (?:some )?|ich (?:habe|besitze) (?:noch )?(?:ein paar )?(?:echte )?)${X}(?: coins?| münzen)? (?:outright|for real|in echt),? (?:none of (?:it|them) should stay|(?:it|they|that) (?:can|should) (?:all )?go|sell (?:it|them)(?: all)?|(?:die|das) (?:kann|soll|können|sollen) (?:alle? )?(?:weg|raus))${END}`,
    (g) => `sell all my ${g['x']!} coins`,
  ),
  way(
    `^(?<v>sell|dump|verkauf(?:e)?) (?<n>[^,;.!?]{2,24}? )(?:of |von )?(?:the |meinen |den |dem )?${X} (?:that|which|die|der|das) (?:actually |really |wirklich |tatsächlich )?(?:belongs? to me|i (?:actually |really )?own|mir (?:wirklich |tatsächlich )?gehör(?:t|en))${END}`,
    (g) => `${g['v']!} ${g['n']!.trim()} of my ${g['x']!} coins`,
  ),
  way(
    `^(?:vom|von (?:meinem|dem)) ${X}[- ](?<k>${KIND}) (?:möchte|will) ich (?:die hälfte|die halbe position) (?:nicht mehr(?: haben)?|loswerden|abstoßen)${END}`,
    (g) => `close half of my ${g['x']!} ${g['k']!}`,
  ),
  way(
    `^(?:my |mein(?:e)? )(?:largest|biggest|größte[nrs]?) (?:position|trade|wette|bet)(?: by size| nach größe)? (?:should|can|soll|kann|muss) (?:be )?(?:cut in (?:two|half)|halved|halbiert(?: werden)?)${END}`,
    () => 'halve my biggest trade',
  ),
  way(
    `^(?:my )?${X}(?: (?:trade|long|short|position))? (?:is|are) (?:running |sitting |geared )?at ${TIMES},? (?:but |and )?(?:i[’\\x27]?d|i would) (?:be |feel |sleep )?(?:calmer|better|happier|more comfortable|safer) (?:at|with) (?<n>${TIMES})${END}`,
    (g) => `set the leverage on my ${g['x']!} trade to ${bare(g['n']!)}`,
  ),
  way(
    `^(?:spend|put|use|throw) (?:the whole of |all of |all |everything )?(?:what|that)(?:[’\\x27]?s| is|ever is)? ?(?:not|isn[’\\x27]?t|isnt) tied up (?:on|in|into) ${X}${END}`,
    (g) => `buy ${g['x']!} with all my free money`,
  ),
  way(
    '(?<=(?:raus|verkauf\\p{L}*|weg|zu|sell|close|dump).{0,40}),? (?:und |and )?das geld (?:soll|kann|darf) (?:dann )?(?:zu|in|nach) (?<y>[\\p{L}&]+) (?:wandern|fließen|gehen|rüber|umziehen)',
    (g) => ` und vom Erlös ${g['y']!} kaufen`,
  ),
  // "Alle Positionen bis auf meinen S&P-500-Long und meinen Hype-Long bitte schließen".
  way(
    `^(?:bitte |please )?(?<v>close |shut |schließ(?:e)? |mach(?:e)? )?(?:alle|all|everything|alles)(?: (?:meine|my|offenen|open|positionen|positions|trades?|i have|open|was offen ist))* (?:bis auf|außer|ausser|except(?: for)?|but|apart from) (?<l>(?:my |the |meinen? |den |die |der )?(?:${NAMES})(?:[- ]${KIND})?(?:(?:, | and | und | & )(?:my |the |meinen? |den |die |der )?(?:${NAMES})(?:[- ]${KIND})?)+)(?<w> (?:bitte |sofort |jetzt )*(?:schließen|zumachen|zu|beenden|raus))?(?: bitte| please)?${END}`,
    (g, all) => (g['v'] || g['w'] ? `close all my trades except ${each(g['l']!, (x) => x)}` : all),
  ),
  way('(?<!\\p{L})sp (?=(?:trade|long|short|position|wette|bet)(?!\\p{L}))', () => 'S&P '),
  // "Leave just Tesla and Hype open, exit the other three".
  way(
    `^(?:bitte |please )?(?:lass(?:e|en|t)?|leave|keep) (?:nur |just |only |bloß )(?:my |the |mein(?:e|en)? |die |den )?(?<a>${NAMES}(?:(?:, | und | and | & )(?:my |the |mein(?:e|en)? |die |den )?${NAMES}){0,3}) (?:open|offen|running|laufen|on|an)(?:[,.;]| und| and| -| –)? ?(?:und |and )?(?=[^,;]*(?:rest|ander|other|übrig|remaining|everything|alles))[^,;\\d]{4,60}${END}`,
    (g, all) =>
      /(?<!\p{L})(?:close|exit\p{L}*|shut|zu|zumachen|schließen|weg|raus|kill|beenden|dicht|sell|verkaufen|can go|flatten|go)(?!\p{L})/iu.test(
        all,
      )
        ? `close all my trades except ${g['a']!}`
        : all,
  ),
  way('(?<=(?:my|the|mein|meine|meinen|die|den|der) )sole (?=\\p{L})', () => 'only '),
  way('(?<!\\p{L})(?:the |das |mein(?:e|en|em)? |dem |my )?(?:yellow metal|gelbe[mn]? metall)(?!\\p{L})', () => 'gold'),
  way(
    ',? (?:oder|or) (?:so ähnlich|sowas|so was|something like that|so in der art)(?:,? (?:du weißt schon|you know(?: what i mean)?|weißte))?[\\s.!]*$',
    () => '',
  ),
  way(',? (?:du weißt schon|you know what i mean|weißte|weisste)[\\s.!]*$', () => ''),
  // "Einsatz 45", "my own money in it: 45": what they put in, with the leverage on top.
  way(
    `(?<=(?:\\d ?x|\\p{L}*fach\\p{L}*|(?:hebel|leverage)(?: von| of)? (?:\\d+|${NUMBER}))(?!\\p{L}).*)(?:,? ?(?:mit |bei |with |and |und )?(?:(?:einem |meinem |my |a )?(?:einsatz|stake)(?: von| ist| of| is|:)?|(?:meine |my )?(?:eigene |own )(?:kohle|geld|money|cash)(?: (?:dabei|drin|in it|behind it))?:?|eigengeld:?)) (?<n>${MONEY})(?=[\\s.!,]|$)`,
    (g) => ` with ${g['n']!.trim()} margin`,
  ),
  // "250 margin, stop if I'm down a quarter of it": of the money that goes in, and never of the price.
  way(
    `(?<=(?:margin|marge|einsatz|stake|(?:eigene[ns]?|own) (?:geld|money|cash|kohle))(?!\\p{L})[^;!?]*),? ?(?:with |mit |and |und )?(?:an? |einem |nen )?(?:stopp?(?:[- ]?loss)?|get me out|get out|out|raus|exit|bail|close it|schluss)(?: \\p{L}+)? (?:if|when|once|wenn|sobald|falls) (?:i[’\\x27]?m |i am |i have |i[’\\x27]?ve |i |ich |it[’\\x27]?s )?(?:down |lose |lost )?(?:davon )?${SHARE_OF_IT}(?: (?:is gone|is lost|has gone|gone|lost|down|weg ist|weg|verloren habe|verloren ist|verliere|verloren|futsch|im minus|minus))?(?=[\\s.!,]|$)`,
    (g) => `, stop at a loss of ${shareOf(g['q']!)}% of my margin`,
  ),
  // "Put the whole lot that comes out into a Hype long".
  way(
    '(?<=(?:and|und|then|dann),? )(?:put|stick|throw|pack|steck|park|invest|move|pour|chuck|dump|roll|whack|bung)(?:e)? (?:the (?:whole |entire |full )?(?:lot|amount|sum|thing|pile|pot)|every(?:thing| (?:last )?(?:cent|penny|dollar))|all(?: of it)?|alles|das ganze|jeden cent)(?:,? (?:that|which|was))? (?:comes? (?:out|back|in)|i get(?: (?:out|back))?|(?:dabei |dann )?(?:rauskommt|zurückkommt|reinkommt|frei wird|übrig bleibt)|it (?:brings|makes|returns)|is freed(?: up)?|frees up)(?: of it)?,? (?:into|in to|in|on|auf) ',
    () => 'put the proceeds into ',
  ),
  // "I can stomach losing 55 on it": what it may cost.
  way(
    `,? ?(?:and |und )?(?:i (?:can|could) (?:stomach|live with|handle|accept|take|afford|bear) (?:losing|a loss of)|ich (?:kann|könnte) (?:maximal |höchstens )?(?<n2>${MONEY}) (?:verschmerzen|verkraften)) ?(?<n>${MONEY})?(?: (?:on|with|for|bei|mit) (?:it|this|that|this one|that one|dem|der|dabei))?(?=[\\s.!,;]|$)`,
    (g, all) => ((n) => (n ? `, risk ${n.trim()}` : all))(g['n'] ?? g['n2']),
  ),
  way(`^(?<n>${FIG}) ${X} (?<c>coins? )?(?:weniger|less|fewer)${END}`, (g) => `reduce my ${g['x']!} ${g['c'] ?? ''}by ${g['n']!}`),
  // "Move 100 from my Solana coins to Ripple coins".
  way(
    `^(?:please |bitte )?(?:move|shift|swap|switch|transfer|schieb(?:e)?|tausch(?:e)?|wechsel|verschieb(?:e)?) (?<n>${MONEY})(?: worth)? (?:from|out of|of|von|aus) (?:my |the |meinen |den )?${X} (?:coins?|münzen)? ?(?:over |rüber )?(?:to|into|in|zu|for|für|gegen) (?:my |the |den |meinen )?(?<y>${NAMES})(?: coins?| münzen)?${END}`,
    (g) => `sell ${g['n']!.trim()} of my ${g['x']!} coins and buy ${g['y']!} coins with the proceeds`,
  ),
  // "Get me flat in Ether": nothing of it stays.
  way(
    `^(?:please |bitte )?(?:get (?:me )?|go |be |i want to be |make me |stell mich |geh )(?:flat|glatt|neutral) (?:in|on|bei|in meinem) ${MY}${X}${T}${END}`,
    (g) => `close my ${g['x']!}`,
  ),
  // "Sell enough Link to get 100 dollars": so much of it.
  way(
    `^(?:please |bitte )?(?:sell|dump|unload|verkauf(?:e|en)?) (?:just )?(?:enough|genug|so viel) (?:of )?${MY}${X}(?<c> coins?| münzen)?,? (?:to (?:get|make|raise|free up|have|bring in)|for|so (?:that )?i (?:get|have)|(?:um|für)|dass ich) (?:me )?(?<n>${MONEY})(?: (?:out|back|cash|in cash|zu (?:bekommen|kriegen)|bekomme|kriege|habe))?${END}`,
    (g) => `sell ${g['n']!.trim()}${/\$|dollar|buck|usd/iu.test(g['n']!) ? '' : ' dollars'} of my ${g['x']!}${g['c'] ?? ''}`,
  ),
  // "Wenn beim Hype 80 Dollar rausspringen, will ich raus","bank the Hype trade the moment it's 80 dollars up".
  way(
    `^(?:wenn|sobald|falls|when|once|if|as soon as) ${MY}${X}${T} (?:mir |me )?(?<n>${MONEY})(?: (?:gewinn|profit|plus))? (?:rausspringen|rausspringt|rauskommen|(?:gewinn |profit )?(?:bringt|zeigt|macht|abwirft|gebracht hat|gemacht hat|makes|shows|brings|has made)|(?:im|in) (?:plus|gewinn|profit) (?:ist|liegt|steht)|hinten liegt|vorne liegt|up),? (?:dann )?${OUT}${END}`,
    (g) => `close my ${g['x']!} trade when it is up ${g['n']!.trim()}`,
  ),
  way(
    `^(?:bank|close|sell|take|cash in|exit|pocket) ${MY}${X}${T}(?: by itself| automatically| on its own)?,? (?:the (?:moment|second|minute|instant)|as soon as|once|when) (?:it[’\\x27]?s|it is|i[’\\x27]?m|im) (?<n>${MONEY}) (?:up|in profit|in the green|ahead|to the good)${END}`,
    (g) => `close my ${g['x']!} trade when it is up ${g['n']!.trim()}`,
  ),
  way(`^${MY}${X}${T} (?:brauch(?:e)?|will|möchte) ich (?:nicht (?:mehr|länger)|nimmer)(?: haben)?${END}`, (g, all) =>
    /trade|position|long|short|wette|bet/iu.test(all) ? `close my ${g['x']!} trade` : `close my ${g['x']!}`,
  ),
  way(
    `^i (?:do not|don[’\\x27]?t) (?:need|want) ${MY}${X} (?<k>${KIND})(?: any ?more| any longer)${END}`,
    (g) => `close my ${g['x']!} ${g['k']!}`,
  ),
  // "Cap the damage on my Nvidia trade at 40 dollars".
  way(
    `^(?:cap|limit|keep) (?:the |my )?(?:damage|loss(?:es)?|risk|downside) (?:on|of|for|in) ${MY}${X}${T} (?:at|to|under) (?<n>${MONEY})${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${g['n']!.trim()}`,
  ),
  way(
    `(?<=[,;.] ?(?:and |und )?|and |und )(?:cap|limit|keep) (?:the |my )?(?:damage|loss(?:es)?|risk|downside) (?:at|to|under) (?=\\$?\\d)`,
    () => 'stop at a loss of ',
  ),
  way(
    `^(?:bitte )?(?:begrenz|deckel)(?:e|en)? ${MY}${X}${T} (?:auf|bei) (?:höchstens |maximal |max )?(?<n>${MONEY}) (?:verlust|minus) und (?:nimm|mach|steig)(?:e)? (?:bei|ab) (?<m>${MONEY})(?: (?:gewinn|plus|profit))? (?:mit|zu|aus|raus)${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${g['n']!.trim()} and the target to a gain of ${g['m']!.trim()}`,
  ),
  way(
    `^(?:bitte )?(?:begrenz|deckel)(?:e|en)? ${MY}${X}${T} (?:auf|bei) (?:höchstens |maximal |max )?(?<n>${MONEY}) (?:verlust|minus)${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${g['n']!.trim()}`,
  ),
  way('(?<!\\p{L})(?:a |the )?dollar stopp? of -? ?(?=\\$?\\d)', () => 'a stop at a loss of '),
  way('(?<!\\p{L})(?:a |the )?dollar target of \\+? ?(?=\\$?\\d)', () => 'a target at a gain of '),
  way('(?<!\\p{L})(?:an? )?target (?:winning|that wins|which wins) (?=\\$?\\d)', () => 'target at a gain of '),
  // "Raus bei 200, falls ich falsch liege", "out at 200 if I'm wrong".
  way(
    `(?:raus|out|weg|exit|schluss) (?:bei|at) (?<n>${FIG}),? (?:falls|wenn|if|in case) (?:ich (?:falsch|daneben) lieg(?:e)?|ich mich irre|das schiefgeht|es schiefgeht|i[’\\x27]?m wrong|i am wrong|it goes wrong|this goes wrong)`,
    (g) => `stop at ${g['n']!}`,
  ),
  // "Hype sind mir fünffach zu sportlich, zwei langt", "Hype nur noch zweifach".
  way(
    `^${MY}${X}${T}(?: (?:ist|sind|is|are|at|mit|bei))?(?: mir| mit| me)* ${TIMES} (?:ist |sind |is |are )?(?:mir |me )?(?:zu|too) (?:sportlich|viel|hoch|heiß|riskant|wild|heftig|much|high|hot|risky|spicy)(?: for me)?,? (?:lieber |rather |make it |nur )?(?<n>${TIMES}) (?:langt|reicht|genügt|tut[’\\x27]?s auch|is enough|is plenty|will do|does it|bitte|please)${END}`,
    (g) => `set the leverage on my ${g['x']!} trade to ${bare(g['n']!)}`,
  ),
  way(
    `^${MY}${X}${T} (?:bitte )?(?:nur noch|bloß noch|only|down to) (?<n>(?:\\d+|\\p{L}+?)(?:[- ]?fach|x))(?: (?:gehebelt|hebeln|hebel|leverage|bitte|please|now))*${END}`,
    (g) => `set the leverage on my ${g['x']!} trade to ${bare(g['n']!)}`,
  ),
  way(',? (?:but )?only (?:down )?at (?=\\$?\\d)', () => ' limit '),
  // "Set a stop of -$50 and a target of +$120 on my Nvidia long": dollars, and no prices.
  way(
    `^(?:please |bitte )?(?:set|put|place|setz|stell|gib|leg)(?:e|en)? (?:mir )?(?:an? |the |my |nen |einen |den )?(?:dollar )?stopp? (?:of|at|auf|bei|von) (?:a )?(?:-|–|minus) ?(?<a>${MONEY})(?: ?(?:verlust|loss))?,? (?:and|und) (?:an? |the |ein |das |nen )?(?:dollar )?(?:target|ziel|take profit) (?:of|at|auf|bei|von) (?:\\+|plus) ?(?<b>${MONEY}) (?:on|for|auf|bei|an) ${MY}${X}(?:[- ]${KIND})?(?: bitte| please| rein)*${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${money(g['a']!)} and the target to a gain of ${money(g['b']!)}`,
  ),
  way(
    `^(?:please |bitte )?(?:set|put|setz|stell|gib|leg)(?:e|en)? (?:bei|on|for|auf|für) ${MY}${X}(?:[- ]${KIND})? (?:an? |the |nen |einen |den )?stopp? (?:of|at|auf|bei|von) (?:-|–|minus) ?(?<a>${MONEY})(?: ?(?:verlust|loss))?,? (?:and|und) (?:an? |the |ein |das |nen )?(?:target|ziel) (?:of|at|auf|bei|von) (?:\\+|plus) ?(?<b>${MONEY})${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${money(g['a']!)} and the target to a gain of ${money(g['b']!)}`,
  ),
  way(
    `^(?:set|put) an? stopp? (?:of|at) (?<a>\\d+) ?% of (?:my |the )?margin (?:on|for) ${MY}${X}(?: ${KIND})? and an? target (?:of|at) (?<b>\\d+) ?% of (?:my |the )?margin${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${g['a']!}% of my margin and the target to a gain of ${g['b']!}% of my margin`,
  ),
  // "Long Strategy with 200, and sell it when I'm 60 up": what it made, and no price.
  way(
    `(?<=(?<!\\p{L})(?:long|short|buy|kauf|bet|put)(?!\\p{L}).*\\d.*),? (?:and |und |then )?(?:sell|close|take|get out|exit|bank|cash in)(?: (?:it|that|of it|out))? (?:when|once|if|as soon as) (?:i[’\\x27]?m|i am|it[’\\x27]?s|it is) (?<n>${MONEY}) (?<w>up|down|in profit|in front|ahead|to the good|in the green)${END}`,
    (g) => `, ${/^down/iu.test(g['w']!) ? 'stop at a loss' : 'target at a gain'} of ${money(g['n']!)}`,
  ),
  way(
    `(?<=(?<!\\p{L})(?:long|short|kauf|buy|rauf|runter|hoch)(?!\\p{L}).*\\d.*|\\d.*(?<!\\p{L})(?:long|short)(?!\\p{L}).*),? (?:und |and )?(?:wenn|sobald) (?<n>${MONEY}) (?:rausspringen|gewinn (?:da|drin) sind|im plus sind|verdient sind) ${OUT}${END}`,
    (g) => `, target at a gain of ${money(g['n']!)}`,
  ),
  way(
    `^(?:set|put) ${MY}${X}${T} up so (?:that )?it closes (?:when|once|if) (?:i[’\\x27]?m|im|it[’\\x27]?s) (?<n>${MONEY}) (?:in front|up|ahead|in profit)${END}`,
    (g) => `close my ${g['x']!} trade when it is up ${money(g['n']!)}`,
  ),
  way(
    `^(?:wenn|sobald|falls) (?:mein |der |die |meine )(?<k>${KIND}) (?<n>${MONEY})(?: (?:gewinn|plus))? (?:zeigt|bringt|macht|abwirft|im plus (?:ist|liegt|steht)|vorne liegt),? (?:dann )?${OUT}${END}`,
    (g) => `close my ${g['k']!} when it is up ${money(g['n']!)}`,
  ),
  way(
    `^(?:once|when|if|as soon as|sobald|wenn) ${X} (?:prints|hits|reaches|sees|touches|erreicht|sieht|bei) (?<n>${FIG})(?: erreicht| sieht| ist)?,? (?:i want (?:my |the )?(?:gains?|profits?|win) (?:locked in|taken|banked)(?: and (?:the |my )?(?:position|trade|long|short) (?:gone|closed|out|shut))?|(?:will|möchte) ich (?:meinen |den )?gewinn (?:sichern|mitnehmen|einstreichen))${END}`,
    (g) => `close my ${g['x']!} trade at ${g['n']!}`,
  ),
  // "My Solana long needs another 120 behind it", "200 Dollar Margin auf den Tesla-Short, damit …".
  way(
    `^${MY}${X} (?<k>${KIND}) (?:needs|need|could use|braucht) (?:another |noch |noch mal |weitere )?(?<n>${MONEY})(?: more| mehr)? (?:behind it|of margin|margin|dahinter|polster|als polster|as (?:a )?cushion)(?:,? (?:so|damit|because|weil) [^\\d;?]{4,60})?${END}`,
    (g) => `add ${money(g['n']!)} margin to my ${g['x']!} ${g['k']!}`,
  ),
  way(
    `^(?:bitte |please |noch )?(?<n>${MONEY}) (?:margin|sicherheit|collateral) (?:auf|zu|zum|on|onto|to|für|for|in|into) ${MY}${X}[- ](?<k>${KIND})(?:,? (?:so|damit|because|weil) [^\\d;?]{4,60})?${END}`,
    (g) => `add ${money(g['n']!)} margin to my ${g['x']!} ${g['k']!}`,
  ),
  way(
    `^${MY}${X} (?<k>${KIND}) margin (?:can|may|should|could) (?:come|go|be) (?:down|lowered|reduced|cut) by (?<n>${MONEY})${END}`,
    (g) => `remove ${money(g['n']!)} margin from my ${g['x']!} ${g['k']!}`,
  ),
  way(
    `^${MY}${X}${T} (?:entschärfen|beruhigen|calmer|tamer),? (?:nur noch|bloß noch|only|down to) (?<n>(?:\\d+|\\p{L}+?)(?:[- ]?fach|x))${END}`,
    (g) => `set the leverage on my ${g['x']!} trade to ${bare(g['n']!)}`,
  ),
  way(
    `^(?:mach|schließ|close|shut|get rid of|kill|end|beende)(?:e|en)? ${MY}${X}[- ](?<k>${KIND}) (?:und|and) ${MY}(?:waiting |wartende[nr]? |pending |open )?(?<y>${NAMES})[- ](?:order|kauf|verkauf|auftrag|bid)(?: (?:beide|both|zusammen|together))*(?: (?:weg|zu|raus|dicht|away))?${END}`,
    (g) => `close my ${g['x']!} ${g['k']!} and cancel my ${g['y']!} order`,
  ),
  way(
    `^(?:was|alles,? was|everything (?:that is|that[’\\x27]?s)?|whatever is) (?:im plus|im gewinn|in profit|winning|in the green|grün) (?:ist )?(?:kann|soll|darf|muss|can|should|may)? ?(?:jetzt |bitte |now |alles |all )*(?:geschlossen werden|zu|weg|raus|zugemacht werden|go|be closed|out)${END}`,
    () => 'close all my winning trades',
  ),
  way(
    `^(?:was|alles,? was|everything (?:that is|that[’\\x27]?s)?|whatever is) (?:im minus|im verlust|losing|in the red|rot) (?:ist )?(?:kann|soll|darf|muss|can|should|may)? ?(?:jetzt |bitte |now |alles |all )*(?:geschlossen werden|zu|weg|raus|zugemacht werden|go|be closed|out)${END}`,
    () => 'close all my losing trades',
  ),
  way(
    `^(?:close|finish|end|shut|get rid of|schließ|beende)(?:e|en)? (?:the |my |die )?(?:two|three|zwei|drei|ones?)? ?(?:trades? |ones? |positions? |positionen )?(?:that (?:are not|aren[’\\x27]?t|arent)|which (?:are not|aren[’\\x27]?t)|die (?:nicht|kein(?:e)?)) (?:crypto|krypto)(?: sind)?${END}`,
    () => 'close all my trades except crypto',
  ),
  way(
    `(?<!\\p{L})leave (?:only |just )?(?:the |my )?(?:two |three |ones? )?(?:that aren[’\\x27]?t crypto|that are not crypto) (?:running|open|alone)(?: and|,) (?:shut|close|exit|kill) (?:the )?(?:other|rest)(?: \\p{L}+)?${END}`,
    () => 'close all my crypto trades',
  ),
  way(
    `^(?:der|die|den|the|my|mein(?:e|en)?) ${X}(?:[- ](?:short|long|trade|position|leerverkauf))? (?:soll|should|muss) (?:ab sofort |sofort |jetzt |now )?(?:in die (?:gegenrichtung|andere richtung)|the other way)(?: laufen| drehen| gehen| go| run)?${END}`,
    (g) => `flip my ${g['x']!} trade`,
  ),
  // "Bitcoin darf nicht unter 46.000 fallen, sonst raus".
  way(
    `^${MY}${X}${T} (?:darf|soll) (?:mir )?nicht unter (?<n>${FIG}) (?:fallen|rutschen|gehen|sinken)(?:,? (?:sonst|ansonsten|dann) (?:raus|weg|verkaufen|schließen|zu|bin ich raus))?${END}`,
    (g) => `set the stop on my ${g['x']!} trade to ${/^\$?\d{1,3}(?:\.\d{3})+$/.test(g['n']!) ? g['n']!.replace(/\./g, '') : g['n']!}`,
  ),
  way(
    `^(?:alle )?(?:zwei |drei |vier )?(?:trades?|positionen|wetten) (?:ohne|without) (?:verlustbegrenzung|absicherung|stopp?|sicherung|schutz) (?:dürfen|können|sollen|müssen) (?:jetzt |sofort |bitte )*(?:vom tisch|weg|raus|zu|gehen|geschlossen werden)${END}`,
    () => 'close all my trades without a stop',
  ),
  way(
    `^${MY}${X}${T} (?:soll|should|muss|has to|kann|can) (?:jetzt |now )?(?:in die (?:gegenrichtung|andere richtung)(?: laufen| drehen| gehen)?|(?:run|go) the other way)${END}`,
    (g) => `flip my ${g['x']!} trade`,
  ),
  // "Die Short-Positionen auf Gold und Doge zumachen, den Rest behalten".
  way(
    `^(?:bitte |please )?(?:(?<v>close|shut|exit|schließ(?:e|en)?|mach(?:e)?|beende(?:n)?) )?(?:die |my |meine |the |beide |both )*(?<k>short|long)?[- ]?(?:trades?|positions?|position(?:en)?|wetten|bets|shorts|longs) (?:auf|on|in|bei|von) (?<l>${LISTED})(?: (?:bitte|please|beide|both|jetzt|sofort|direkt))*(?: (?<w>zumachen|zu|schließen|beenden|raus|weg|auflösen|dichtmachen))?(?:,? (?:and |und )?(?:den rest|die anderen|the rest|the others|leave the rest|keep the rest|leave the others|keep the others)(?: (?:behalten|lassen|offen lassen|bleiben|bleibt|laufen lassen|open|alone|stays?|running))*)?${END}`,
    (g, all) => (g['v'] || g['w'] ? each(g['l']!, (x) => `close my ${x} ${g['k'] ?? 'trade'}`) : all),
  ),
  way(
    `^(?:das |the trade |der trade,? )?(?:was|der|what|that)(?:[’\\x27]?s| is)? (?:gerade |aktuell |doing |running )?(?:am besten läuft|(?:the )?best(?: right now)?) (?:soll|kann|should|can|muss) (?:verkauft werden|weg|raus|zu|geschlossen werden|go|be sold|be closed)${END}`,
    () => 'close my best trade',
  ),
  way('(?<=(?:everything|all|alles)) on the (?:trading|trade|leverage|futures|perps?) side', () => ' of my trades'),
  way(
    `^(?:gib|give|mach|turn)(?:e)? (?:mir |me )?(?:für |for )?(?:my |mein(?:e[nmrs]?)? |die )${X} (?:coins?|münzen|tokens?) (?:bargeld|cash|geld|money|dollars?|zu geld|into cash)${END}`,
    (g) => `sell all my ${g['x']!} coins`,
  ),
  way(
    `^(?:give me|gib mir|i want) (?:cash|money|bargeld|geld|dollars) (?:for|für) (?:my |mein(?:e[nmrs]?)? |die )${X} (?:coins?|münzen|tokens?)${END}`,
    (g) => `sell all my ${g['x']!} coins`,
  ),
  // "My Solana long is 400 dollars too big".
  way(
    `^${MY}${X} (?<k>${KIND}) (?:is|ist) (?<n>${MONEY}) (?:too (?:big|large|much|heavy)|zu (?:groß|gross|viel|schwer|fett))${END}`,
    (g) => `reduce my ${g['x']!} ${g['k']!} by ${/\$|dollar|buck/iu.test(g['n']!) ? g['n']!.trim() : `${g['n']!.trim()} dollars`}`,
  ),
  way(
    `(?<=(?:cancel|clear out|remove|delete|kill|scrap|pull|storn\\p{L}*|lösch\\p{L}*|streich\\p{L}*)[^;!?\\d]*)(?:both |beide )?(?<m>my |the |mein(?:e|en)? |die |den )?(?:waiting|pending|resting|wartende[nrs]?) ${X} (?:sell|buy|long|short|bid|verkauf|kauf)(?! ?-?(?:order|limit|auftrag))(?!\\p{L})`,
    (g) => `${g['m'] ?? 'my '}${g['x']!} order`,
    'giu',
  ),
];
