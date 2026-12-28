/**
 * More everyday turns of phrase, each put into the plain words the reader proves: "I don't need the Hype trade any longer", "five times is too sporty for
 * me, two will do", "cap the damage at 40 dollars". Every name and every figure that means something stays in it.
 */
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { END, KIND, MONEY, way, X, type Way } from './cover-telegram';

const FIG = '\\$?\\d[\\d.,]*\\d|\\$?\\d',
  MY = '(?:the |my |mein(?:e[nmrs]?)? |de[nmr] |die |das |beim? |meinem )?',
  T = `(?:[- ]?${KIND})?`,
  TIMES = `(?:\\d+|${NUMBER})(?: ?x|[- ]?fach(?:e[nmrs]?)?| times)?`,
  bare = (x: string): string => x.replace(/ ?x$|[- ]?fach(?:e[nmrs]?)?$| times$/iu, '').trim(),
  OUT =
    '(?:will ich raus|bin ich raus|steig ich aus|aussteigen|raus|zumachen|schließen|verkaufen|beenden|zu|weg|sell|close(?: it)?|get out|out|i[’\\x27]?m out|i want out|take it|(?:mach|schließ)(?:e)? (?:ihn|sie|es|das|den)(?: bitte)?(?: zu| dicht)?|soll (?:er|sie|es|das) (?:automatisch |bitte |dann )*(?:zu|raus|weg|geschlossen werden|zugehen|schließen)|bin ich zufrieden(?: und raus)?)',
  LISTED = `(?:${NAMES})(?:(?:, (?:und |and )?| und | and )(?:(?:auf |on |in )?(?:my |the |die |den )?)?(?:${NAMES}))+`,
  /** "50" of a gain is money, and says so. */
  money = (x: string): string => (/\$|dollar|buck|usd/iu.test(x) ? x.trim() : `${x.trim()} dollars`),
  each = (x: string, put: (one: string) => string): string =>
    [...x.matchAll(new RegExp(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'giu'))].map((m) => put(m[0])).join(' and ');

/** What was said first and taken back: that figure may go. */
export const CORRECTED: readonly Way[] = [
  // "Out of my six open positions, …": which ones they are comes behind it.
  way(
    `^(?:out )?(?:of|von) (?:all )?(?:my|meinen) (?:(?:\\d|${NUMBER}) )?(?:open |offenen )?(?:positions|trades|positionen),? (?=(?:leave|keep|close|lass|schließ|behalt)(?:e|en)? (?:only|just|all|the|nur|alle|die) )`,
    () => '',
  ),
  way(
    `^(?<f>[^;?]*?)(?<![\\d.,])(?<a>\\d[\\d.,]*)(?<m>(?: [\\p{L}$%-]+){0,6}),? (?:(?:sorry|ich|i|äh|oops|ups|nein|no|quatsch),? )*(?:meinte|mein(?:e)? natürlich|meant|meant to say) (?<b>\\d[\\d.,]*)(?: (?:sorry|natürlich|of course))?${END}`,
    (g, all) => (/\d/.test(g['f']!) ? all : `${g['f']!}${g['b']!}${g['m']!}`),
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
    `^(?:(?:wait|ok|okay|so|please|bitte)[, ]+)*(?:flip|turn|close|reverse|dreh|schließ|mach)(?:e|en)? ${MY}${X}(?:[- ]${KIND})?[^.;!?\\d]{0,40}?(?:,| ?[–—]| -|\\.)? ?(?:(?:actually|halt|nee|nein|no|nah|stopp?|wait|warte|doch|lieber)[, ]+)+(?:(?:leave|keep|lass)(?:e)? (?:it|ihn|sie|es|den)(?: (?:long|short|open|offen))?|don[’\\x27]?t (?:close|flip|turn) it)(?:,? (?:and|und))?,? (?:(?:just|nur|only) )?(?:put|set|setz|stell|move|gib)(?:e)?(?: (?:nur|ihm|just))* (?:a |an |the |nen |einen |ein |den |das )?(?<w>stopp?|target|ziel) (?:at|bei|auf|to) (?<n>${FIG})(?: rein| hin)?${END}`,
    (g) =>
      `set the ${/^s/iu.test(g['w']!) ? 'stop' : 'target'} of my ${g['x']!} trade to ${/^\d{1,3}(?:\.\d{3})+$/.test(g['n']!) ? g['n']!.replace(/\./g, '') : g['n']!}`,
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
    `(?<=(?:\\d ?x|\\p{L}*fach\\p{L}*|(?:hebel|leverage)(?: von| of)? \\d+)(?!\\p{L}).*)(?:,? ?(?:mit |bei |with |and |und )?(?:(?:einem |meinem )?einsatz(?: von| ist|:)?|(?:meine |my )?(?:eigene |own )(?:kohle|geld|money|cash)(?: (?:dabei|drin|in it|behind it))?:?|eigengeld:?)) (?<n>${MONEY})(?=[\\s.!,]|$)`,
    (g) => ` with ${g['n']!.trim()} margin`,
  ),
  // "Wenn beim Hype 80 Dollar rausspringen, will ich raus", "bank the Hype trade the moment it's 80 dollars up".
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
