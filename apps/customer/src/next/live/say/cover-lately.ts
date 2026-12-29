/**
 * Turns of phrase that name a trade or a level in a roundabout way, put into the plain words the reader proves: "whatever's making me the most", "the most I
 * can lose on that long is fifteen bucks", "wherever there's no stop yet". Every name and every figure that means something stays in it.
 */
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';
import { END, KIND, MONEY, way, type Way } from './cover-telegram';

const MY = '(?:the |that |this |my |mein(?:e[nmrs]?)? |de[nmr] |die |das )?',
  LEVEL = '\\$?\\d[\\d.,]*\\d|\\$?\\d',
  PER = '(?:%|percent|prozent)',
  OF = '(?:of |von |vom )?';

export const LATELY: readonly Way[] = [
  // "Half of whatever's making me the most."
  way(
    `(?<!\\p{L})(?:whatever|whichever(?: one)?|the (?:one|trade)|was|der(?: trade)?|den(?: trade)?)(?:[’']?s| is| that[’']?s| that is|,? (?:der|was))? (?:making|earning|bringing|macht|bringt) (?:me |mir )?(?:the most|am meisten)(?: (?:money|profit|geld|gewinn|einbringt|bringt|macht))?(?!\\p{L})`,
    () => 'my best trade',
  ),
  way(
    `(?<!\\p{L})(?:whatever|whichever(?: one)?|the (?:one|trade))(?:[’']?s| is| that[’']?s| that is)? (?:losing|costing) (?:me )?the most(?: money)?(?!\\p{L})`,
    () => 'my worst trade',
  ),
  // "The oldest and the newest position, close both."
  way(
    `(?<!\\p{L})(?:my |the |die |meine )(?<a>oldest|newest|biggest|smallest|best|worst|älteste|neueste|größte|kleinste|beste|schlechteste) (?:and|und) (?:my |the |die |meine )?(?<b>oldest|newest|biggest|smallest|best|worst|älteste|neueste|größte|kleinste|beste|schlechteste) (?<k>trades?|positions?|positionen)(?!\\p{L})`,
    (g) =>
      /^\p{ASCII}+$/u.test(g['k']!) &&
      /^(?:trade|position)s?$/iu.test(g['k']!) &&
      /^(?:old|new|big|small|be|wor)/iu.test(g['a']!) &&
      !/ste$/iu.test(g['a']!)
        ? `my ${g['a']!} trade and my ${g['b']!} trade`
        : `meine ${g['a']!} Position und meine ${g['b']!} Position`,
  ),
  // "I want a stop so the most I can lose on that Bitcoin long is fifteen bucks."
  way(
    `^(?:(?:i want|i need|give me|put|set) )?(?:a )?(?:stop )?(?:so (?:that )?)?the most i(?: can| could|[’']?ll| will)? (?:can )?lose (?:on|with) ${MY}(?<x>${NAMES})(?<k> ${KIND})? is (?<n>${MONEY})${END}`,
    (g) => `stop on my ${g['x']!}${g['k'] ?? ' trade'} at a loss of ${/\$|dollar|buck/iu.test(g['n']!) ? g['n']! : `${g['n']!} dollars`}`,
  ),
  // "Überall wo noch kein Stopp drin ist, einen mit fünf Prozent Abstand setzen."
  way(
    `^(?:überall,? wo (?:noch |bisher )?kein(?:er| stopp?| stop)?(?: stopp?)? (?:drin |dran |gesetzt )?(?:ist|liegt|steht)|wherever there(?:[’']s| is) no stop(?: yet)?|(?:every|each|any) trade that has no stop(?: yet)?),? (?:(?:bitte |put |set |add |gets |leg |setz )*)(?:einen?|one|a stop)?(?: (?:mit|bei|at|with|of))? ?(?<n>\\d+(?:[.,]\\d+)?|\\p{L}+) ?${PER}(?: (?:abstand|away|entfernt|entfernung|weg))?(?: (?:setzen|setz|rein|reinlegen|in))?${END}`,
    (g) => `stop on every trade without one, ${compileSpokenNumbers(g['n']!)} percent`,
  ),
  // "Take the Nvidia profit": out of it, all of it. Not "take 20 of the profit".
  way(
    `(?<=^|, |and |und )take (?:the |my )(?<x>${NAMES}) (?:profits?|gains?)(?=,| and| und|[\\s.!]*$)`,
    (g) => `close my ${g['x']!} trade`,
  ),
  // "Hab keinen Bock mehr auf die Dinger": said about them, and nothing to do.
  way(
    `(?:,| -| –|\\.) ?(?:(?:ich |i )?(?:hab|habe|have|got|[’']ve got) (?:einfach |echt |really )?(?:keinen bock|keine lust|keinen nerv|no patience)(?: mehr| left)?(?: (?:auf|für|for) (?:die dinger|das|den mist|den scheiß|die|das zeug|them|it|that))?|(?:i[’']?m )?(?:sick|tired) of (?:them|it|that|these things)|(?:die|das) (?:nerven?|nervt)(?: nur| mich)?(?: noch)?)${END}`,
    () => '',
  ),
  // "Close my Solana long no wait keep Solana close the Ether short instead": what was taken back, and what stands.
  way(
    `^(?:close|sell|dump|exit|schließ(?:e)?|verkauf(?:e)?) ${MY}(?<x>${NAMES})(?: ${KIND})?,? (?:no|nee?|nein|wait|warte|actually|doch)(?:[, ]+(?:no|nee?|nein|wait|warte|actually|doch|nicht))*[, ]+(?:keep|leave|behalt(?:e)?|lass(?:e)?) ${MY}\\k<x>(?: ${KIND})?(?: (?:drin|offen|open|laufen|alone))?,? (?:(?:and|und) )?(?<then>(?:close|sell|dump|exit|schließ(?:e)?|verkauf(?:e)?) .+?)(?: (?:instead|stattdessen|lieber))?${END}`,
    (g) => g['then']!,
  ),
  // "I'd like two and a half Apple shares": to have them is to buy them.
  way(
    `^(?:i[’']?d like|i would like|i want|ich hätte gern(?:e)?|ich möchte|ich will) (?<w>[^,;]{1,24}? (?:${NAMES}) (?:shares?|stocks?|aktien?))(?<then>.*)$`,
    (g) => `buy ${g['w']!}${g['then']!}`,
  ),
  // "Leg mir drei Käufe für Ether rein, bei 1500, 1450 und 1400, jeweils 200 Dollar."
  way(
    `^(?:bitte |please )?(?:leg(?:e)?|stell(?:e)?|setz(?:e)?|mach(?:e)?|put|place|set|give me)(?: mir| me| in)?(?: \\p{L}+)? (?:käufe|kauforders?|kaufaufträge|buys|bids|buy orders) (?:für|auf|for|on|in) (?<x>${NAMES})(?: (?:rein|ein|in))?,? (?:bei|at|zu) (?<a>${LEVEL}),? (?<b>${LEVEL})(?:,? (?:und|and) (?<c>${LEVEL}))?,? (?:jeweils|je|each|every one|for) (?<n>${MONEY})(?: each)?${END}`,
    (g) =>
      [g['a'], g['b'], g['c']]
        .flatMap((p) => (p ? [`buy ${/\$|dollar|buck/iu.test(g['n']!) ? g['n']! : `${g['n']!} dollars`} of ${g['x']!} at ${p}`] : []))
        .join(' and '),
  ),
  // "Gewinn mitnehmen beim Kurs von 190": the target is there.
  way(
    `,? ?(?:und |and )?(?:gewinne? (?:mitnehmen|nehmen|einstreichen)|take (?:the )?profits?|kasse machen)(?: ich)? (?:beim|bei einem|bei|at|at a) (?:kurs|preis|price) (?:von|of) (?<n>${LEVEL})${END}`,
    (g) => `, target ${g['n']!}`,
  ),
  way(
    `,? ?(?:und |and )?(?:beim|bei einem) (?:kurs|preis) ${OF}(?<n>${LEVEL}) (?:gewinne? mitnehmen|kasse machen)${END}`,
    (g) => `, target ${g['n']!}`,
  ),
];
