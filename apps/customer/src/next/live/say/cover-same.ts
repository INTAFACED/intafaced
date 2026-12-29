/**
 * Other ways to say the same: "swap 0.3 of my ether for solana", "one in four of my Ripple can go", "take 120 of margin off the Ether short and add it to
 * the Tesla one", "cut it at 4% down". Each is put in the words the reader that goes word by word knows. A word that means something is never dropped here:
 * what isn't put in other words stays, and has to find its place in the order like any other.
 */
import { DAILY } from './cover-daily';
import { EVERYDAY } from './cover-everyday';
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { COIN, END, KIND, MARGIN, MONEY, REAL, START, TELEGRAM, way, ways, X, type Way } from './cover-telegram';

const Y = `(?<y>${NAMES})s?`,
  /** "One in four", "every third", "jede vierte": such a part of them. */
  ONE_IN: Readonly<Record<string, string>> = { two: '50', second: '50', zweite: '50', four: '25', fourth: '25', vierte: '25', five: '20', fifth: '20', fünfte: '20', ten: '10', tenth: '10', zehnte: '10', '2': '50', '4': '25', '5': '20', '10': '10' }; // prettier-ignore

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
    '(?<=(?:now|at market|jetzt|sofort|coins|münzen)),? (?:and|und) (?:leave|keep|put|set|lass|stell) (?:the |die )?(?:other|rest|remaining|anderen|restlichen)(?: (?<n>\\d[\\d.,]*))?(?: (?:half|hälfte|ones?|coins?|münzen))*(?: (?:to sell|for sale|zum verkauf|up for sale|waiting|to go))+ (?:at|bei|for|zu) (?<p>\\$?\\d[\\d.,]*)',
    (g) => (g['n'] ? ` and sell the other ${g['n']} at ${g['p']!}` : ` and park the rest to sell at ${g['p']!}`),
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
  return ways([...DAILY, ...EVERYDAY, ...TELEGRAM, ...WAYS], du ? `${du['v']!} ${du['x']!}` : nimm ? `nimm ${nimm['x']!}` : sentence);
}

/** The names of two markets have a figure in them, and "S&P-500-Long" is no 500 dollars. The same length, so every mark stays in its place. */
export const namesOnly = (line: string): string =>
  line.replace(/(?<=S ?& ?P)-(500)(-?)/giu, (_, n: string, dash: string) => ` ${n}${dash && ' '}`)
    .replace(/(?<=Nasdaq)-(100)(-?)/giu, (_, n: string, dash: string) => ` ${n}${dash && ' '}`); // prettier-ignore

/** The same for plain questions: "how deep are my pockets", "was liegt an Münzen rum", "which one has been running the longest". */
const FRONT =
    '^(?:[^,:;.?!\\d]{2,40}[,:;.] )?(?:(?:and|so|und|also|ok|hey|please|bitte|now|just|quick|kurz|na|sag mir|tell me|show me|zeig mir|schau|remind me|say)[,:]? )*',
  /** What may stand behind it: "today", "gerade", "bitte". */
  BACK =
    '(?:,? (?:today|now|right now|again|please|quickly|heute|jetzt|gerade|bitte|kurz|mal|so|eigentlich|insgesamt|denn|noch|yet|btw|overall|altogether))*[\\s.!?]*$',
  german = (x: string): boolean =>
    /(?<!\p{L})(?:ich|mein\p{L}*|wie|wieviel|ist|der|die|das|hat|im|beim?|aller|alle|zeig|steckt|übersicht|bestand|checken|ausgeben|durchzählen)(?!\p{L})/iu.test(
      x,
    );
/** "Link" is an ordinary word too, and LINK is the coin. */
const asCoin = (x: string): string => (/^[a-z]{2,5}$/iu.test(x) ? x.toUpperCase() : x);
const QUESTIONS: readonly Way[] = [
  // "Can you check how much …", "kannst du mal nachsehen, wie viel …".
  way(
    '^(?:hey |hi |bitte |please )?(?:(?:can|could|would) you (?:please |quickly |just )?(?:check|look up|see|tell me|have a look at|look at)|(?:kannst|könntest|würdest) du (?:(?:mir|bitte|mal|kurz|schnell|eben) )*(?:checken|nachsehen|nachschauen|schauen|gucken|gucke|prüfen|sagen|herausfinden|rausfinden)),? (?=(?:how|what|which|when|where|whether|if|wie|was|welche|wann|wo|ob)(?!\\p{L}))',
    () => '',
  ),
  way(
    '^(?:is there |do i have |have i )?(?:enough )?(?:money|cash) left (?:for|to make) an? (?<n>[^?.!]{2,24}?) (?:buy|order|purchase|trade)[\\s.!?]*$',
    (g) => `can i afford ${g['n']!}?`,
  ),
  way(`${FRONT}(?:was (?:ist|steht) auf |zeig(?:e)? )?(?:meine[rn]? |der |die )?warteliste${BACK}`, () => 'Welche Aufträge warten?'),
  way(`${FRONT}(?:kurse?|preise?|prices?|quotes?) (?:für|von|for|of) ${X}${BACK}`, (g) => `${g['x']!} price`),
  way(
    `${FRONT}(?:what[’\\x27]?s |what is |was ist )?(?:my total worth|my whole worth|all of (?:it|this|that) worth(?: together)?(?:, .*)?|everything worth(?: together)?|alles zusammen wert)${BACK}`,
    (_, all) => (german(all) ? 'Wie viel Geld habe ich insgesamt?' : 'How much money do I have in total?'),
  ),
  way(
    `${FRONT}(?:at |for )?(?:what|which) (?:price|level) did i (?:get|go|come|buy) (?:in(?:to)?)(?: (?:my|the))? ${X}(?: at)?${BACK}`,
    (g) => `what is my entry in ${g['x']!}?`,
  ),
  // "What's the account worth", "how rich am I", "Kassensturz: was ist insgesamt da?": all of it.
  way(
    `${FRONT}(?:what(?:[’\\x27]?s| is) (?:the|my) (?:whole |total |entire )?(?:account|portfolio|balance)(?: (?:worth|at|total|value))?|how (?:rich|wealthy) am i|(?:my |the )?(?:total|whole|entire) (?:account|balance|portfolio)|how(?:[’\\x27]?s| is) (?:my |the )?(?:account|portfolio)(?:[’\\x27]?s (?:health|balance))?(?: (?:doing|looking))?|wie(?:[’\\x27]?s| (?:steht(?:[’\\x27]?s)?|ist|geht(?:[’\\x27]?s)?)) (?:um )?(?:the |das |mein(?:em)? |dem |es (?:um )?(?:mein |das )?)?(?:portfolio|konto|depot)|wie reich bin ich|was ist (?:mein |das )?(?:ganze[s]? )?(?:konto|depot|portfolio) wert|was ist insgesamt da|kassen?(?:sturz|bestand)(?: (?:melden|machen|bitte))?)${BACK}`,
    (_, all) => (german(all) || /kasse/iu.test(all) ? 'Wie viel Geld habe ich insgesamt?' : 'How much money do I have in total?'),
  ),
  // "Free funds", "just tell me free cash".
  way(
    `${FRONT}(?:my |the |mein )?(?:free|spare|available|freies|verfügbares) (?:funds|cash|money|balance|margin|geld|guthaben|kapital)${BACK}`,
    (_, all) => (/geld|guthaben|kapital/iu.test(all) ? 'Wie viel Geld habe ich frei' : 'How much cash do I have free'),
  ),
  way(`${FRONT}verfügbare liquidität${BACK}`, () => 'Wie viel Geld habe ich frei'),
  // "Status aller Orders ausgeben", "an overview of my orders".
  way(
    `${FRONT}(?:(?:eine |die |den |an? |the )?(?:status|übersicht|liste|stand|overview|list|summary) (?:aller|der|meiner|über (?:alle|meine)|of (?:all )?(?:my )?|for (?:all )?(?:my )?) ?)(?:(?:wartenden|offenen|waiting|open|pending) )?(?<w>orders?|aufträge|trades?|positionen|positions|geschäfte|coins?|münzen)(?: (?:ausgeben|zeigen|anzeigen|bitte|bitte schön|please|geben))*${BACK}`,
    (g, all) =>
      /^(?:order|auftr)/iu.test(g['w']!)
        ? german(all)
          ? 'Welche Orders habe ich offen?'
          : 'Which orders do I have open?'
        : /^(?:coin|münz)/iu.test(g['w']!)
          ? german(all)
            ? 'Welche Münzen habe ich?'
            : 'What coins do I have?'
          : german(all)
            ? 'Wie laufen meine Trades?'
            : 'How are my trades doing?',
  ),
  way(
    `${FRONT}(?:meine |die |my |the )?(?:trades?|positionen|positions?)(?: (?:durchzählen|checken|check|durchgehen|status|overview))+${BACK}`,
    (_, all) => (german(all) ? 'Wie laufen meine Trades?' : 'How are my trades doing?'),
  ),
  way(
    `${FRONT}(?:(?:meine |die |my |the )?(?:coins?|münzen|münzbestand|coinbestand)(?: (?:check|checken|zählen|status|overview))+|inventar(?: checken)?|inventory(?: check)?)${BACK}`,
    (_, all) => (german(all) || /inventar(?!y)/iu.test(all) ? 'Welche Münzen habe ich?' : 'What coins do I have?'),
  ),
  // "Is the trade profitable", "how big is the long", "is there anything on Solana".
  way(
    `${FRONT}(?:is (?:the|my) (?:${X} )?(?<k>trade|long|short|position) (?:profitable|in profit|in the green|making money|winning|up|down|ok|okay|alright)|how (?:big|large) is (?:the|my) (?:${X.replace('?<x>', '?<y>')} )?(?<l>trade|long|short|position)|is there anything (?:open )?(?:on|in) (?<z>${NAMES}))${BACK}`,
    (g) => `How is my ${(g['x'] ?? g['y'] ?? g['z']) ? `${(g['x'] ?? g['y'] ?? g['z'])!} ` : ''}${g['k'] ?? g['l'] ?? 'trade'} doing?`,
  ),
  // "Wie viel Geld klebt im Gold drin?"
  way(
    `${FRONT}(?:wie ?viel|how much)(?: (?:geld|margin|money|cash|einsatz|von mir))* (?:klebt|steckt|hängt|liegt|sitzt|ist|is|sits|have i got|do i have) (?:(?:tied up|stuck|sitting) )?(?:im|in|in meinem|in my|in the|beim|bei) ${X}(?:[- ](?<k>trade|long|short|wette))?(?: (?:drin|fest|drinnen))?${BACK}`,
    (g, all) => (german(all) ? `Wie steht mein ${g['x']!}-${g['k'] ?? 'Trade'}?` : `How is my ${g['x']!} ${g['k'] ?? 'trade'} doing?`),
  ),
  // "Ist beim Ether irgendwo eine Sicherung drin?", "is my stop on Bitcoin still there?"
  way(
    `^(?:(?:kannst du|könntest du|können sie|könnten sie) (?:mal |bitte )*(?:nachsehen|schauen|gucken|prüfen|nachschauen),? |(?:könnte|kann) ich (?:erfahren|wissen),? |(?:sag|schau|check|guck) (?:mir |mal |bitte )*,? ?)?(?:ob |if |whether )?(?:ist |is |there |gibt es |hat )?(?:beim?|bei meinem|für|on|for)(?: my| mein\\p{L}*| den)? ${X}(?:[- ](?:trade|long|short))? (?:irgendwo |irgendein |irgendeine |denn |eigentlich |noch )*(?:ein |eine |einen |a |any )?(?:schutz|sicherung|absicherung|protection|safety net|stopp?|netz)(?: (?:drin|eingestellt|gesetzt|da|drauf|aktiv|vorhanden|set|in place))?(?: ist)?${BACK}`,
    (g, all) => (german(all) ? `Hat mein ${g['x']!}-Trade einen Stopp?` : `Does my ${g['x']!} trade have a stop?`),
  ),
  way(
    `^(?:and |so |hey )?is (?:my|the) stop (?:on|for|at) (?:my |the )?${X}(?:[- ](?:trade|long|short))? (?:still )?(?:sitting |set |in |active |on )?(?:there|set|active|in place|alive|good)?${BACK}`,
    (g) => `Does my ${g['x']!} trade have a stop?`,
  ),
  // "Any money lying around?", "Wie dick ist mein Polster?": what is free.
  way(
    '^\\W*(?:(?:any|is there(?: any)?|have i got(?: any)?|do i have(?: any)?) (?:money|cash|dollars?) (?:lying|sitting|left|idle|spare)(?: (?:around|idle|over|unused))?|(?:any|do i have) spare (?:cash|money))(?!\\p{L})[^?.!\\d]*',
    () => 'How much cash do I have free',
  ),
  way(
    '^\\W*(?:wie dick|wie groß|wie hoch) ist mein (?:freies )?(?:polster|puffer)(?!\\p{L})[^?.!\\d]*',
    () => 'Wie viel Geld habe ich frei',
  ),
  // "Which one is the top performer and which is bleeding the worst?": both stand where all of them stand.
  way(
    '^(?=.*(?:best|top|winning|highest|biggest win|most profit|am stärksten im plus|beste))(?=.*(?:worst|bleeding|losing|lowest|biggest los|tiefsten|schlechteste)).*(?<!\\p{L})(?:trades?|positions?|ones?|which|welche[rs]?)(?!\\p{L}).*$',
    (_, all) => (/(?<!\p{L})(?:welche[rs]?|meine[rn]?|und)(?!\p{L})/iu.test(all) ? 'Wie laufen meine Trades?' : 'How are my trades doing?'),
  ),
  // "Out of all six trades I have open which one is bleeding the most?"
  way(
    '^\\W*(?:out of|of|from|von|unter) (?:all |allen )?(?:my |the |meinen |den )?(?:\\p{L}+ ){0,2}(?:trades?|positions?|positionen)(?: (?:that )?(?:i have|ich habe|i[’\\x27]ve got))?(?: (?:open|offen|running))?,? (?=(?:which|welche[rs]?)(?!\\p{L}))',
    () => '',
  ),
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
  // "What can I trade here" asks for the markets, and not for what is open.
  way(
    '^\\W*(?:what|was) (?:can|kann) (?:i|ich|you|man) (?:trade|buy|handeln|traden|kaufen)(?: (?:here|hier|all|alles|on this|in this app))*[\\s.?!]*$',
    () => 'which markets are there',
  ),
  // "Entry price Nvidia", "average entry of my Bitcoin trade", "Einstieg bei Bitcoin": where they got in.
  way(
    `^\\W*(?:(?:what[’\\x27]?s|what is|what was|was ist|wo ist|wo war|where is) )?(?:(?:my|the|mein|der) )?(?:average |avg |durchschnittliche[rn]? )?(?:entry(?: price)?|buy[- ]?in(?: price)?|einstieg(?:spreis|skurs)?)(?: (?:of|for|on|in|bei|beim|von|vom|für))?(?: (?:my|the|meine[mnr]?|de[mnr]))? (?<x>${NAMES})(?:[- ](?:trade|position|long|short))?[\\s.?!]*$`,
    (g, all) =>
      /(?<!\p{L})(?:einstieg\p{L}*|mein\p{L}*)(?!\p{L})/iu.test(all)
        ? `wie läuft mein ${g['x']!} trade`
        : `how is my ${g['x']!} trade doing`,
  ),
  // "How much do I get if I close Nvidia?"
  way(
    `^\\W*(?:how much|what) (?:do|would|will|can) i (?:get|make|lose|have|earn)(?: out| back| left)? (?:if|when) i (?:close|sell|get out of|exit) (?:my |the )?(?<x>${NAMES})(?<k>[- ](?:trade|position|long|short|coins?))?(?: (?:now|today|right now))*[\\s.?!]*$`,
    (g) => (/coin/iu.test(g['k'] ?? '') ? `what are my ${g['x']!} coins worth` : `how is my ${g['x']!} trade doing`),
  ),
  way(
    `^\\W*(?:was|wie ?viel) (?:krieg(?:e)?|bekomm(?:e)?|mach(?:e)?|hab(?:e)?|verlier(?:e)?) ich(?: raus)?,? wenn ich (?:meine?n? |den |die )?(?<x>${NAMES})(?<k>[- ](?:trade|position|long|short|coins?|münzen))? (?:jetzt )?(?:schließe?|verkaufe?|zumache?)[\\s.?!]*$`,
    (g) => (/coin|münz/iu.test(g['k'] ?? '') ? `was sind meine ${g['x']!} coins wert` : `wie läuft mein ${g['x']!} trade`),
  ),
  // "Zeig mir meine letzten Trades", "my last trades": the ones that ended.
  way(
    '^\\W*(?:(?:show|zeig(?:e)?|list|give)(?: me| mir)? )?(?:my |the |meine |die )?(?:last|recent|past|previous|closed|letzten|vergangenen|geschlossenen|beendeten) (?:trades|positions|positionen)[\\s.?!]*$',
    (_, all) =>
      /(?<!\p{L})(?:letzten|vergangenen|geschlossenen|beendeten)(?!\p{L})/iu.test(all)
        ? 'welche Trades gingen diese Woche zu Ende'
        : 'which trades ended this week',
  ),
  // "Price of one ounce of Gold", "was kostet Link grad".
  way(
    `^\\W*(?:(?:and|so|und|also|ok|hey) )*(?:(?:(?:what[’\\x27]?s|what is|tell me|show me) )?(?:the )?(?:current )?(?:price|cost) (?:of|for)|how (?:much is|much are|much does|expensive is|pricey is)|what does|was kostet|wie ?viel kostet|wie teuer ist|was kosten|(?:der )?(?:aktuelle[rn]? )?(?:preis|kurs) (?:von|für)) (?:(?:an?|one|eine?|1|the|die|der|das) )?(?:(?:single|whole|einzelne|ganze) )?(?:(?:ounce|share|coin|barrel|unze|aktie|stück|münze) )?(?:of |von )?(?<x>${NAMES})(?:[- ]?(?:shares?|coins?|aktien?|münzen?|unzen?|stock))?(?: (?:cost|trading at|going for|worth|right now|now|at the moment|today|currently|per ounce|per share|grade?|gerade|jetzt|aktuell|momentan|im moment|heute|denn|wert|so))*[\\s.?!]*$`,
    (g, all) =>
      /(?<!\p{L})(?:was|wie|kurs|preis)(?!\p{L})/iu.test(all) ? `Wo steht ${asCoin(g['x']!)}?` : `what is ${asCoin(g['x']!)} trading at`,
  ),
  way(
    `^\\W*(?:what[’\\x27]?s|what is) (?<x>${NAMES}) (?:trading|going|standing|sitting) (?:at|for)(?: (?:right now|now|today))*[\\s.?!]*$`,
    (g) => `what is ${asCoin(g['x']!)} trading at`,
  ),
  way(
    `^\\W*(?:wo steht (?:der |die )?(?<x>${NAMES})(?:[- ](?:kurs|preis))?|(?:der )?(?<x2>${NAMES})[- ]?(?:kurs|preis))(?: (?:grade?|gerade|jetzt|aktuell|heute))*[\\s.?!]*$`,
    (g) => `Wo steht ${asCoin((g['x'] ?? g['x2'])!)}?`,
  ),
  way(`^\\W*(?<x>${NAMES})[- ]price(?: (?:now|right now|today))*[\\s.?!]*$`, (g) => `what is ${asCoin(g['x']!)} trading at`),
  way(
    `^\\W*(?:(?:na|so|und|also|ok|hey) )*wie (?:steht[’\\x27]?s|steht es|läuft[’\\x27]?s|läuft es|schaut[’\\x27]?s|sieht[’\\x27]?s)(?: (?:denn|so|grade?|gerade))* (?:um|mit|bei|beim|aus mit) (?:de[mnr] |meine[mnr]? |das |die )?(?<x>${NAMES})(?: aus)?[\\s.?!]*$`,
    (g) => `was macht ${g['x']!}?`,
  ),
  way(
    '^\\W*(?:(?:na|so|und|also|ok|hey) )*wie (?:läuft|steht|schaut|sieht)[’\\x27]?s(?: (?:denn|so|grade?|gerade|bei mir|aus))*[\\s.?!]*$',
    () => 'wie läuft es',
  ),
];
export const sameQuestion = (sentence: string): string => ways(QUESTIONS, sentence);
