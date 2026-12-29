/**
 * More roundabout ways to say a plain thing: "whichever trade I've held the longest", "Bitcoin, the real thing, nothing leveraged", "twice what I'm risking".
 * Each is put into the words the reader proves, and every name and figure that means something stays.
 */
import { NAMES } from './cover-lists';
import { END, KIND, MONEY, way, type Way } from './cover-telegram';

const MY = '(?:the |that |this |my |mein(?:e[nmrs]?)? |de[nmr] |die |das )?',
  DOLLARS = (n: string): string => (/\$|dollar|buck/iu.test(n) ? n : `${n} dollars`),
  AMOUNT = `(?:${MONEY}|\\$?\\d[\\d.,]*)`;

export const PLAINER: readonly Way[] = [
  // "Real Bitcoin, nothing leveraged": the coin itself.
  way(
    `(?<!\\p{L})(?:richtige[nrs]?|echte[nrs]?|actual|real|physical|genuine) (?<x>${NAMES})(?!\\p{L}| (?:coins?|münzen|trade|long|short|stocks?|shares?|aktien?|(?:at|bei|zu|um|for) \\$?\\d))`,
    (g) => `${g['x']!} coins`,
  ),
  way(
    `,? (?:nichts gehebeltes|nichts mit hebel|keine wette|kein gehebeltes zeug|nothing leveraged|not (?:a|some) (?:bet|leveraged (?:thing|trade))|einfach (?:nur )?(?:kaufen )?(?:und|and) liegen lassen)(?=,|[\\s.!]*$)`,
    () => '',
  ),
  // "Target twice what I'm risking."
  way(
    `(?<w>target|ziel|tp|take profit)(?: (?:at|bei|of))? (?:twice|double|two times|2 times|das doppelte|doppelt)(?: (?:of|von|vom))? (?:what i(?:[’']?m| am) risking|(?:the|my|dem|meinem|mein) (?:risk|risiko)|risiko|was ich riskiere)(?!\\p{L})`,
    (g) => `${g['w']!} 2r`,
  ),
  // "Bei Solana kommt der gehebelte Teil raus, die echten bleiben liegen."
  way(
    `^(?:bei|from|out of|with) (?<x>${NAMES}) (?:kommt|goes|geht) (?:der gehebelte teil|the leveraged (?:part|bit)|der trade) (?:raus|weg|out)(?:,? (?:und |and )?(?:die echten|die coins|die münzen|the coins|the real ones) (?:bleiben|stay)(?: (?:liegen|da|drin))?)?${END}`,
    (g) => `close my ${g['x']!} trade`,
  ),
  // "… but the real Ether I keep": what isn't touched.
  way(
    `,? (?:aber|und|but|and) (?:die |my |the |meine )?(?:echten |real |actual )?(?:${NAMES})(?: coins?| münzen)? (?:behalte? ich|bleiben(?: liegen)?|i keep|i[’']?m keeping|stays?(?: put)?)${END}`,
    () => '',
  ),
  // "Whatever has no stop yet gets one five percent away."
  way(
    `^(?:whatever|whichever|alles was|every trade that|jeder trade der) (?:has |have |hat )?(?:no stop|keinen stopp?)(?: yet| noch)?(?: hat)? (?:gets|kriegt|bekommt) (?:one|einen)(?: (?:at|bei|mit|with))? (?<n>\\d+(?:[.,]\\d+)?|\\p{L}+) ?(?:%|percent|prozent)(?: (?:away|below|abstand|entfernt|weg|drunter))?${END}`,
    (g) => `stop on every trade without one, ${g['n']!} percent`,
  ),
  // "… and the long gets a target at 53,000."
  way(
    `(?<!\\p{L})(?:der|the|mein|my) (?<k>long|short|trade) (?:kriegt|bekommt|gets) (?:einen|ein|a) (?<w>ziel|target|stopp?) (?:bei|at|von|of) (?<n>\\$?\\d[\\d.,]*)`,
    (g) => `set the ${/^s/iu.test(g['w']!) ? 'stop' : 'target'} of my ${g['k']!} to ${g['n']!}`,
  ),
  // "Close half, or no, all of the trade."
  way(
    `^(?<v>close|sell|exit) (?:half|a third|a quarter|die hälfte),? (?:or |oder )?(?:no|nee?|nein|wait|actually)(?:,? (?:no|wait|actually|doch))*,? (?:alles|all|everything|the whole thing)(?: (?:of|vom|von) (?<w>it|(?:the |my |dem )?trade))?${END}`,
    (g) => (/trade/iu.test(g['w'] ?? '') ? 'close my trade' : `${g['v']!} all of it`),
  ),
  // "Take it at sixty profit and kill it if I'm down thirty."
  way(
    `,? (?:and )?(?:take it|cash (?:it )?(?:in|out)|close it) (?:at|with) (?<n>${AMOUNT}) (?:of )?(?:profit|up)(?!\\p{L})`,
    (g) => `, target at ${DOLLARS(g['n']!)} profit`,
  ),
  way(
    `,? (?:and )?(?:kill|cut|close|dump) it (?:if|when|once) (?:i[’']?m|i am|it[’']?s) (?:down|losing) (?<n>${AMOUNT})(?! ?(?:%|percent))(?!\\p{L})`,
    (g) => `, stop at ${DOLLARS(g['n']!)} loss`,
  ),
  // "Take profit on half the Bitcoin."
  way(
    `^(?:please )?take (?:the )?profits? on (?<h>half|a third|a quarter)(?: of)? ${MY}(?<x>${NAMES})(?<k> ${KIND})?${END}`,
    (g) => `close ${g['h']!} of my ${g['x']!}${g['k'] ?? ' trade'}`,
  ),
  // "Lass mal Near longen mit 5x."
  way(`^(?:lass|lasst) (?:uns )?(?:mal )?(?<x>${NAMES}) (?<k>long|short)en(?!\\p{L})`, (g) => `${g['k']!} ${g['x']!}`),
  // "Close Tesla, then go long on it instead with 200."
  way(
    `^(?<v>close|shut|exit) ${MY}(?<x>${NAMES})(?: ${KIND})?,? (?:and |und )?(?:then )?(?:go )?(?<k>long|short)(?: on)? (?:it|that)(?: instead)? (?:with|for) (?<n>${AMOUNT})(?<l> (?:at )?\\d+x)?${END}`,
    (g) => `close my ${g['x']!} trade and ${g['k']!} ${DOLLARS(g['n']!)} of ${g['x']!}${g['l'] ?? ''}`,
  ),
  // "Close the Ethereum, I mean the Solana trade."
  way(
    `(?<!\\p{L})${MY}${NAMES}(?: ${KIND})?,? (?:i mean|i meant|ich mein(?:e|te)?|no wait|sorry)(?:,)? (?:the |my |den |die |das )(?<x>${NAMES})(?<k> ${KIND}| coins?)(?!\\p{L})`,
    (g) => `my ${g['x']!}${g['k']!}`,
  ),
  // "Buy 200 of Sol, no wait, make that 300."
  way(
    `^(?<v>(?:please |bitte )?(?:buy|get|grab|long|short)(?: me)?) (?:${AMOUNT}) (?:of |worth of )?(?<x>${NAMES}),? (?:no|nah|wait|actually|sorry)(?:,? (?:no|wait|actually|sorry))*,? (?:make (?:that|it)|rather|better) (?<n>${AMOUNT})(?=, )`,
    (g) => `${g['v']!} ${DOLLARS(g['n']!)} of ${g['x']!}`,
  ),
  // "What I opened first of all", "whichever trade I've held the longest": the oldest.
  way(
    `(?<!\\p{L})(?:(?:das|den|die|der)(?: trade| position)?,? (?:was|den|die|das|der) ich (?:als )?(?:aller)?(?:erstes|erste[nrs]?|zuerst) (?:aufgemacht|eröffnet|geöffnet|gekauft) (?:hab|habe|hatte)|(?:the (?:one|trade|position)|whichever(?: (?:trade|one|position))?|whatever|what)(?: that)? i(?:[’']?ve| have)? (?:opened first(?: of all)?|(?:held|had)(?: for)? (?:the )?longest))(?!\\p{L})`,
    (_, all) => (/ich/iu.test(all) ? 'meine älteste Position' : 'my oldest trade'),
  ),
  way(`^(?:please )?wrap up (?=my |the )`, () => 'close '),
  way(`^(?:please )?take off (?<x>(?:my|the) .{2,24}? (?:trade|position|long|short))${END}`, (g) => `close ${g['x']!}`),
  // "Sell the Ripple and use that to long Near at 3x."
  way(
    `,? (?:and|und) (?:use|take) (?:that|it|the (?:money|cash|proceeds)) to (?<k>long|short) (?<x>${NAMES})(?: (?:at|with) (?<l>\\d+x))?${END}`,
    (g) => ` and ${g['k']!} ${g['x']!}${g['l'] ? ` ${g['l']}` : ''} with it`,
  ),
  // "Sell all my Link and go long Link 5x with it": what is sold are the coins.
  way(
    `^(?:please |bitte )?(?:sell|dump|verkauf(?:e)?) (?:all |alle )?(?:of )?(?:my |the |meine |die )(?<x>${NAMES})(?: coins?| münzen)?,? (?:and |und )?(?:then |dann )?(?:go |geh )?(?:dafür |damit )?(?:mit (?<m>\\d+)(?:x|fach) )?(?<k>long|short) (?:on |in |auf )?(?<y>${NAMES})(?: (?:at |with |mit )?(?<l>\\d+)x)?(?: (?:with|for) (?:it|that|the (?:money|cash|proceeds)))?${END}`,
    (g, all) => {
      const times = g['l'] ?? g['m'];
      return /(?:with|for) (?:it|that|the)|dafür|damit/iu.test(all)
        ? `sell my ${g['x']!} coins and ${g['k']!} ${g['y']!}${times ? ` ${times}x` : ''} with it`
        : all;
    },
  ),
  // "Whatever the long gives back when you shut it goes into Ether."
  way(
    `^(?:whatever|what|was) (?:the |my |der )(?<t>(?:${NAMES} )?(?:long|short|trade)) (?:gives back|brings in|returns|einbringt|bringt)(?:,? (?:when|once|if) (?:you|i) (?:shut|close|sell) it)?,? (?:goes|geht) (?:into|in) (?<x>${NAMES})${END}`,
    (g) => `close my ${g['t']!} and buy ${g['x']!} with it`,
  ),
  way(
    `(?<= dollar| dollars|\\$|\\d) (?:von meinem freien geld|aus meinem freien geld|(?:of|from) my free (?:money|cash)) (?=als |as )`,
    () => ' ',
  ),
  // "400 euros, so call it 440 dollars."
  way(
    `\\d[\\d.,]* ?(?:euros?|€|pounds?|pfund|quid|francs?|franken),? (?:(?:also|so) )?(?:call it|let[’']?s say|sagen wir(?: mal)?|that[’']?s|das sind) (?<n>\\d[\\d.,]*) ?(?:dollars?|bucks|usd|\\$),?`,
    (g) => `${g['n']!} dollars`,
  ),
  way(`^(?:please )?(?:stagger|ladder|scale) (?=sell )`, () => ''),
  // "Cancel my Bitcoin order, no, not Bitcoin but the Ripple order."
  way(
    `^(?<v>(?:please |bitte )?(?:cancel|stornier(?:e)?|lösch(?:e)?)) .{2,40}?(?:nee?|nein|no|wait|warte),? (?:halt )?(?:nicht|not) (?:the |die |den )?${NAMES},? (?:sondern|but) (?:the |my |die |den |meine )?(?<x>${NAMES})[- ](?:limit ?)?(?:order|auftrag)${END}`,
    (g) => `cancel my ${g['x']!} order`,
  ),
  way(
    `^(?:nimm|take) (?:beim?|von|vom|on|from) ${MY}(?<x>${NAMES})(?: ${KIND})? (?:die hälfte|half) (?:vom|des|of the|the) (?:gewinns?|profits?)(?: mit| raus)?${END}`,
    (g) => `take half the ${g['x']!} profit`,
  ),
  way(`,? (?<w>and|und) (?:instead|stattdessen) (?=geh|go|do|make|mach|buy|sell|long|short)`, (g) => ` ${g['w']!} `),
];
