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
    '(?:will ich raus|bin ich raus|steig ich aus|aussteigen|raus|zumachen|schließen|verkaufen|beenden|zu|weg|sell|close(?: it)?|get out|out|i[’\\x27]?m out|i want out|take it)',
  LISTED = `(?:${NAMES})(?:(?:, (?:und |and )?| und | and )(?:(?:auf |on |in )?(?:my |the |die |den )?)?(?:${NAMES}))+`,
  each = (x: string, put: (one: string) => string): string =>
    [...x.matchAll(new RegExp(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'giu'))].map((m) => put(m[0])).join(' and ');

/** What was said first and taken back: that figure may go. */
export const CORRECTED: readonly Way[] = [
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
    `^(?:statt|instead of) (?:${FIG}) ${X}(?:[- ](?:coins?|shares?|aktien?))? (?:nur |only |just )?(?<n>\\d[\\d.,]*) in (?:der|meiner|the|my) (?:wartenden |waiting )?order${END}`,
    (g) => `change my ${g['x']!} order to ${g['n']!} coins`,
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
    `(?<=\\d ?(?:x|fach\\p{L}*)(?!\\p{L}).*)(?:,? ?(?:mit |bei |with |and |und )?(?:(?:einem |meinem )?einsatz(?: von| ist|:)?|(?:meine |my )?(?:eigene |own )(?:kohle|geld|money|cash)(?: (?:dabei|drin|in it|behind it))?:?|eigengeld:?)) (?<n>${MONEY})(?=[\\s.!,]|$)`,
    (g) => ` with ${g['n']!.trim()} margin`,
  ),
  // "Wenn beim Hype 80 Dollar rausspringen, will ich raus", "bank the Hype trade the moment it's 80 dollars up".
  way(
    `^(?:wenn|sobald|falls|when|once|if|as soon as) ${MY}${X}${T} (?:mir |me )?(?<n>${MONEY})(?: (?:gewinn|profit|plus))? (?:rausspringen|rausspringt|rauskommen|(?:gewinn |profit )?(?:bringt|zeigt|macht|abwirft|gebracht hat|gemacht hat|makes|shows|brings|has made)|(?:im|in) (?:plus|gewinn|profit) (?:ist|liegt|steht)|hinten liegt|vorne liegt|up),? (?:dann )?${OUT}${END}`,
    (g) => `close my ${g['x']!} trade when it is up ${g['n']!.trim()}`,
  ),
  way(
    `^(?:bank|close|sell|take|cash in|exit|pocket) ${MY}${X}${T},? (?:the (?:moment|second|minute|instant)|as soon as|once|when) (?:it[’\\x27]?s|it is|i[’\\x27]?m|im) (?<n>${MONEY}) (?:up|in profit|in the green|ahead|to the good)${END}`,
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
    `^${MY}${X}${T}(?: (?:ist|sind|is|are|at|mit|bei))?(?: mir| mit| me)? ${TIMES} (?:ist |sind |is |are )?(?:mir |me )?(?:zu|too) (?:sportlich|viel|hoch|heiß|riskant|wild|heftig|much|high|hot|risky|spicy)(?: for me)?,? (?:lieber |rather |make it |nur )?(?<n>${TIMES}) (?:langt|reicht|genügt|tut[’\\x27]?s auch|is enough|is plenty|will do|does it|bitte|please)${END}`,
    (g) => `set the leverage on my ${g['x']!} trade to ${bare(g['n']!)}`,
  ),
  way(
    `^${MY}${X}${T} (?:bitte )?(?:nur noch|bloß noch|only|down to) (?<n>(?:\\d+|\\p{L}+?)(?:[- ]?fach|x))(?: (?:gehebelt|hebeln|hebel|leverage|bitte|please|now))*${END}`,
    (g) => `set the leverage on my ${g['x']!} trade to ${bare(g['n']!)}`,
  ),
  way(',? (?:but )?only (?:down )?at (?=\\$?\\d)', () => ' limit '),
  // "Bitcoin darf nicht unter 46.000 fallen, sonst raus".
  way(
    `^${MY}${X}${T} (?:darf|soll) (?:mir )?nicht unter (?<n>${FIG}) (?:fallen|rutschen|gehen|sinken)(?:,? (?:sonst|ansonsten|dann) (?:raus|weg|verkaufen|schließen|zu|bin ich raus))?${END}`,
    (g) => `set the stop on my ${g['x']!} trade to ${/^\$?\d{1,3}(?:\.\d{3})+$/.test(g['n']!) ? g['n']!.replace(/\./g, '') : g['n']!}`,
  ),
  way(
    `^(?:alle )?(?:trades?|positionen|wetten) (?:ohne|without) (?:verlustbegrenzung|absicherung|stopp?|sicherung|schutz) (?:dürfen|können|sollen|müssen) (?:vom tisch|weg|raus|zu|gehen|geschlossen werden)${END}`,
    () => 'close all my trades without a stop',
  ),
  way(
    `^${MY}${X}${T} (?:soll|should|muss|has to|kann|can) (?:jetzt |now )?(?:in die (?:gegenrichtung|andere richtung)(?: laufen| drehen| gehen)?|(?:run|go) the other way)${END}`,
    (g) => `flip my ${g['x']!} trade`,
  ),
  // "Die Short-Positionen auf Gold und Doge zumachen, den Rest behalten".
  way(
    `^(?:bitte |please )?(?:(?<v>close|shut|exit|schließ(?:e|en)?|mach(?:e)?|beende(?:n)?) )?(?:die |my |meine |the |beide |both )*(?<k>short|long)?[- ]?(?:trades?|positions?|position(?:en)?|wetten|bets|shorts|longs) (?:auf|on|in|bei|von) (?<l>${LISTED})(?: (?<w>zumachen|zu|schließen|beenden|raus|weg|auflösen|dichtmachen))?(?:,? (?:and |und )?(?:den rest|die anderen|the rest|the others|leave the rest|keep the rest|leave the others|keep the others)(?: (?:behalten|lassen|offen lassen|bleiben|bleibt|laufen lassen|open|alone|stays?|running))*)?${END}`,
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
