/**
 * Other ways to say the same: "swap 0.3 of my ether for solana", "one in four of my Ripple can go", "take 120 of margin off the Ether short and add it to
 * the Tesla one", "cut it at 4% down". Each is put in the words the reader that goes word by word knows. A word that means something is never dropped here:
 * what isn't put in other words stays, and has to find its place in the order like any other.
 */
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';

const X = `(?<x>${NAMES})s?`,
  Y = `(?<y>${NAMES})s?`,
  END = '[\\s.!]*$',
  START =
    '^(?:(?:hey|hi|so|ok|okay|yo|ja|yes|please|bitte|now|also|und|and|then|dann|just|can you|could you|könntest du|kannst du)[, ]+)*',
  REAL = '(?:real |actual |spot |physical |echte\\p{L}* |own )?',
  COIN = '(?:[- ](?:coins?|münzen|tokens?))?',
  KIND = '(?:long|short|trade|position|bet|wette)',
  MONEY = `(?:\\$ ?)?${NUMBER}(?: ?(?:\\$|dollars?|bucks|usdc?))?`,
  MARGIN = '(?:margin|sicherheit|collateral)',
  /** "One in four", "every third", "jede vierte": such a part of them. */
  ONE_IN: Readonly<Record<string, string>> = { two: '50', second: '50', zweite: '50', four: '25', fourth: '25', vierte: '25', five: '20', fifth: '20', fünfte: '20', ten: '10', tenth: '10', zehnte: '10', '2': '50', '4': '25', '5': '20', '10': '10' }; // prettier-ignore

type Way = readonly [said: RegExp, put: (g: Record<string, string | undefined>, all: string) => string];
const way = (body: string, put: Way[1], flags = 'iu'): Way => [new RegExp(body, flags), put];
const WAYS: readonly Way[] = [
  // "Leg noch ein bisschen Margin auf …": how much isn't said, and is asked.
  way(`(?<!\\p{L})(?:noch )?(?:ein (?:bisschen|wenig|bissl)|etwas)(?: mehr)? (?=${MARGIN}(?!\\p{L}))`, () => 'etwas ', 'giu'),
  // "Setz dafür einen Stopp": instead of what went before, and no money for it.
  way(
    '(?<!\\p{L})(?<v>(?:setz|stell|mach|leg|put|set|pack|gib)(?:e|en)?) (?:dafür|stattdessen|instead) (?=(?:einen |nen |den |a |the )?(?:stopp?|ziel|target))',
    (g) => `${g['v']!} `,
    'giu',
  ),
  // "0.002 coins of my Bitcoin long": so much of the trade.
  way(
    `(?<!\\p{L})(?<n>${NUMBER}) (?:coins?|units?|münzen|stück) (?<of>of|from|von|aus) (?<my>my |the |meinem |dem )(?=${NAMES}[- ]${KIND}(?!\\p{L}))`,
    (g) => `${g['n']!.trim()} ${g['of']!} ${g['my']!}`,
    'giu',
  ),
  // "Mit dreißig Dollar gegen Ether halten".
  way(
    `${START}(?:mit |with |put )?(?<n>${MONEY}) (?:gegen|against) ${X}(?: (?:halten|wetten|setzen|gehen))?${END}`,
    (g) => `short ${g['x']!} with ${g['n']!}`,
  ),
  // "My Bitcoin should go, and the money should turn into Cardano".
  way(
    `(?<=\\p{L})(?:,| and| und|, and|, und) (?:the|that|das|dieses) (?:money|cash|geld) (?:should|shall|can|could|soll|sollte|kann) (?:turn into|become|go into|zu|in) (?<c>some )?(?<r>${REAL})${X}(?<k>${COIN})(?: (?:werden|gehen|fließen))?${END}`,
    (g) => ` and put the proceeds into ${g['r'] ?? ''}${g['x']!}${g['k'] ?? ''}`,
  ),
  // "I'd quite like a stake in Brent", "might I have a little Avalanche?": how much is asked.
  way(
    `${START}(?:i(?:[’\\x27]d| would) (?:quite |really |rather )?(?:like|love|fancy)|(?:might|may|could|can) i (?:please )?have|i (?:quite )?fancy|ich hätte gern(?:e)?) (?:a (?:little|bit)(?: bit)?(?: (?:of|more))?|(?:a |an )?(?:small )?(?:stake|piece|slice) (?:in|of)|some|ein (?:bisschen|wenig|stück)|etwas) (?<r>${REAL})${X}(?<k>${COIN})[\\s.!?]*$`,
    (g) => `buy some ${g['r'] ?? ''}${g['x']!}${g['k'] ?? ''}`,
  ),
  // "Swap 0.3 of my ether for solana": coins, for only those can be swapped.
  way(
    `${START}(?:swap|exchange|trade|convert|change|tausch(?:e)?|wechsel|wechsle) (?<n>half|all|${NUMBER})(?: ?%)? (?:of |von )?(?:my |mein(?:en|em|er|e)? )${REAL}${X}${COIN} (?:for|into|to|gegen|in) (?:some |ein paar )?${REAL}${Y}${COIN}(?: (?:um|ein|please|bitte))*${END}`,
    (g, all) =>
      `sell ${g['n']!.trim()}${/^\W*(?:\p{L}+ )+[\d.,]+ ?%/u.test(all) ? '%' : ''} of my ${g['x']!} coins and put the proceeds into ${g['y']!} coins`,
  ),
  // "That order to short Ripple, make it 1,000 coins".
  way(
    `${START}(?:that|the|my|die|meine) (?:waiting |open |pending |wartende )?order to (?:short|buy|sell|long|go long|go short)(?: on)? ${X}${COIN}[,:]? (?:make|turn|set) (?:it|that) (?:to )?(?<n>${NUMBER})(?: (?:coins?|units?|instead|please))*${END}`,
    (g) => `size my ${g['x']!} order to ${g['n']!.trim()}`,
  ),
  // "One in four of my Ripple".
  way(
    `(?<!\\p{L})(?:one in|every|each|jede[rnms]?) (?<n>${Object.keys(ONE_IN).join('|')})(?:r|n|m|s)? (?:of |von )?(?=(?:my|mein\\p{L}*) )`,
    (g) => `${ONE_IN[g['n']!.toLowerCase()]!}% of `,
  ),
  way(
    `${START}(?<n>\\d+%|half) of my (?<r>${REAL})${X}(?<k>${COIN}) (?:can|may|should|could|must|has to) (?:be sold|be closed|go)${END}`,
    (g) => `sell ${g['n']!} of my ${g['r'] ?? ''}${g['x']!}${g['k'] ?? ''}`,
  ),
  // "Below 45,500 I don't want to be in any more".
  way(
    '(?:unter|below|under|beneath) (?<p>\\$?\\d[\\d.,]*\\d) (?:will ich (?:da )?(?:nicht mehr|raus)(?: (?:drin|dabei|investiert))?(?: sein)?|bin ich raus|i(?:[’\\x27]m| am) out|i want (?:to be )?out|i (?:do not|don[’\\x27]?t) want to be in(?: (?:it|there))?(?: any ?more)?)',
    (g) => `stop at ${g['p']!}`,
  ),
  // Margin off one trade and on another.
  way(
    `(?<!\\p{L})(?<v>pull|take|remove|move|withdraw|zieh|nimm|hol)(?:e)? (?<n>${MONEY}) (?:of )?${MARGIN}(?: back)? (?<f>from|off|out of|aus|von|vom) (?<m>(?:my |the |meinem |dem |mein )?${NAMES}(?:[- ]${KIND})?)(?: (?:raus|ab|weg|runter|out))? (?:and|und) (?:add|put|move|stick|throw|pack|leg|steck|schieb|tu)(?:e)? (?:(?:it|them|that|die|das|sie|es|alles)(?: (?:all|direkt|directly|gleich|straight|right))?|(?<h>${MONEY}) (?:davon|of it|of that)) (?:to|on|onto|into|behind|auf|in|zu|zum) (?<t>(?:my |the |meinen |den |mein )?${NAMES}(?:[- ]${KIND})?)(?: (?:drauf|rauf|dazu|instead))?${END}`,
    (g) =>
      `remove ${g['n']!.trim()} margin from ${g['m']!} and add ${(g['h'] ?? g['n']!).trim()} margin to ${g['t']!}`.replace(
        /(?<=(?:remove|add) )(\d[\d.,]*)(?= margin)/gu,
        '$$$1',
      ),
  ),
  // "Cut it at 4% down and exit at 10% up".
  way(
    '(?<!\\p{L})(?:cut|bail|stop|exit|get out|get me out|out|raus|sell)(?: (?:it|me|out))* (?:at|bei) (?<p>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent) (?:down|lower|drunter|tiefer)',
    (g) => `stop at ${g['p']!}%`,
  ),
  way(
    '(?<!\\p{L})(?:exit|sell|get out|get me out|cash out|take profits?|take it|out|raus)(?: it)? (?:at|bei) (?<p>\\d+(?:[.,]\\d+)?) ?(?:%|percent|prozent) (?:up|higher|drüber|höher)',
    (g) => `target at ${g['p']!}%`,
  ),
  // "Get me 3 hype coins, or was it 4, yes 4".
  way(
    `(?<!\\p{L})(?<a>${NUMBER})(?<mid> [^,;.\\d]{1,40}?),? (?:or was it|or is it|oder waren(?:[’\\x27]s| es)|oder war es) (?<b>${NUMBER})[,.;–—-]+ ?(?:yes|yeah|yep|ja|genau|right)?,? ?\\k<b>${END}`,
    (g) => `${g['b']!.trim()}${g['mid']!}`,
  ),
  // "Xrp: 250 of them out".
  way(
    `${START}(?:my |the |meine )?${X}(?<k>${COIN})[:,] ?(?<n>${NUMBER}) (?:of (?:them|those|these)|davon|von denen) (?:out|raus|weg|off|verkaufen|sell)${END}`,
    (g) => `sell ${g['n']!.trim()} ${g['x']!} coins`,
  ),
  // "Sell half of my 12 spot Solana coins now and leave the other 6 to sell at 74".
  way(
    '(?<=(?:now|at market|jetzt|sofort|coins|münzen)),? (?:and|und) (?:leave|keep|put|set|lass|stell) (?:the |die )?(?:other|rest|remaining|anderen|restlichen)(?: (?:six|\\d[\\d.,]*|half|hälfte|ones?|coins?|münzen))*(?: (?:to sell|for sale|zum verkauf|up for sale|waiting|to go))+ (?:at|bei|for|zu) (?<p>\\$?\\d[\\d.,]*)',
    (g) => ` and park the rest to sell at ${g['p']!}`,
  ),
  // "Tauschst du mir bitte meine Bitcoin-Münzen wieder in Dollar um?"
  way(
    `${START}(?:tausch|wechsel|mach|wandel|wandle|turn|change|convert)(?:e|st)? (?:(?:mir|bitte|du|mal|please) )*(?:mein(?:e|en)? |my )(?:ganzen |all )?(?<r>${REAL})${X}(?<k>${COIN}) (?:wieder |back |zurück )?(?:in|into|to|zu) (?:cash|geld|us-?dollars?|dollars?)(?: (?:um|zurück|please|bitte))*[\\s.!?]*$`,
    (g) => `sell my ${g['r'] ?? ''}${g['x']!}${g['k'] ?? ''}`,
  ),
  // "A 3x short on Apple over four hundred dollars": how much of it.
  way(
    `(?<=(?:long|short|trade|position|coins?|kauf|limit)(?:[- ]?limit)?(?: (?:auf|in|on) ${NAMES})?) über (?=(?:\\$ ?)?${NUMBER} ?(?:\\$|dollar|bucks))`,
    () => ' für ',
    'giu',
  ),
];
/** "Schließt du mir bitte …?", "verkaufst du mal …?": put as a question by the verb alone. */
const DU =
    /^(?<v>schließ|schliess|verkauf|kauf|mach|setz|stell|leg|zieh|nimm|streich|lösch|halbier|dreh|heb|senk|erhöh|verschieb|tausch)(?:s?t|est) du (?:(?:mir|mal|bitte|eben|kurz|vielleicht|doch) )*(?<x>[^?]{4,})\?+\s*$/iu,
  NIMMST = /^nimmst du (?:(?:mir|mal|bitte|eben|kurz) )*(?<x>[^?]{4,})\?+\s*$/iu;

export function sameThing(sentence: string): string {
  const du = DU.exec(sentence)?.groups,
    nimm = NIMMST.exec(sentence)?.groups;
  let s = du ? `${du['v']!} ${du['x']!}` : nimm ? `nimm ${nimm['x']!}` : sentence;
  for (const [said, put] of WAYS)
    s = s.replace(said, (...found) => put(found.at(-1) as Record<string, string | undefined>, found[0] as string));
  return s;
}

/** The names of two markets have a figure in them, and "S&P-500-Long" is no 500 dollars. The same length, so every mark stays in its place. */
export const namesOnly = (line: string): string =>
  line.replace(/(?<=S ?& ?P)-(500)(-?)/giu, (_, n: string, dash: string) => ` ${n}${dash && ' '}`)
    .replace(/(?<=Nasdaq)-(100)(-?)/giu, (_, n: string, dash: string) => ` ${n}${dash && ' '}`); // prettier-ignore

/** The same for plain questions: "how deep are my pockets", "was liegt an Münzen rum", "which one has been running the longest". */
const QUESTIONS: readonly Way[] = [
  way(
    '^\\W*(?:(?:and|so|und|also|ok|hey) )*(?:what(?:[’\\x27]?s| is) my (?:current |present )?liquidity|how (?:deep|full) are my pockets|how (?:much )?liquid am i|womit kann ich (?:noch |jetzt )?(?:arbeiten|spielen|handeln|traden)|was habe? ich (?:noch )?(?:zum spielen|auf tasche|in der tasche)|wie (?:flüssig|liquide) bin ich|how much (?:dry )?powder do i have|what can i (?:still )?(?:work|play) with)(?!\\p{L})[^?.!]*',
    (_, all) => (/(?<!\p{L})(?:ich|wie)(?!\p{L})/iu.test(all) ? 'Wie viel Geld habe ich frei' : 'How much cash do I have free'),
  ),
  way(
    'was (?:liegt|liegen|habe? ich|ist|sind) (?:da |hier |bei mir |so )?an (?:münzen|coins)(?: (?:rum|herum|da|so))*',
    () => 'welche Münzen habe ich',
  ),
  way(
    '(?<!\\p{L})(?:läuft|laufen|steht|ist|liegt)(?: (?:denn|schon|jetzt|eigentlich|bei mir|da))* am längsten(?: (?:offen|schon))*',
    () => 'ist der älteste',
  ),
  way(
    '(?:has|have) been (?:sitting|running|going|lying|hanging|around|there|on)(?: (?:there|around|on|open|about))* (?:the )?longest',
    () => 'has been open the longest',
  ),
  way('(?<=did .*(?:trade|long|short|position)) end up (?:making|earning|bringing(?: in)?|losing)', () => ' make'),
  way('(?<=(?:is|are|steht|liegt|ist) [\\p{L}&\\d ]{2,20}) gerade(?= |$|[?.!])', () => ''),
];
export const sameQuestion = (sentence: string): string =>
  QUESTIONS.reduce(
    (s, [said, put]) => s.replace(said, (...found) => put(found.at(-1) as Record<string, string | undefined>, found[0] as string)),
    sentence,
  );
