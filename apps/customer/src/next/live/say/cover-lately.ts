/**
 * Turns of phrase that name a trade or a level in a roundabout way, put into the plain words the reader proves: "whatever's making me the most", "the most I
 * can lose on that long is fifteen bucks", "wherever there's no stop yet". Every name and every figure that means something stays in it.
 */
import { NAMES } from './cover-lists';
import { compileSpokenNumbers } from './numbers-spoken';
import { patterned } from './patterns';
import { END, KIND, MONEY, way, type Way } from './cover-telegram';

const MY = '(?:the |that |this |my |mein(?:e[nmrs]?)? |de[nmr] |die |das )?',
  LEVEL = '\\$?\\d[\\d.,]*\\d ?k?|\\$?\\d ?k?',
  MUCH = `(?:${MONEY}|\\$?\\d[\\d.,]*|half|a (?:third|quarter)|die hälfte)`,
  PER = '(?:%|percent|prozent)',
  OF = '(?:of |von |vom )?';

const resized = (g: Readonly<Record<string, string | undefined>>): string =>
  g['b'] ? `add ${g['n']!}${g['u'] ?? ''} to ${g['t']!}` : `close ${g['n']!}${g['u'] ?? ''} of ${g['t']!}`;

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
  // "I think Doge will dump": the price does it, and nobody sells here.
  way(
    `(?<!\\p{L})(?<x>${NAMES})(?<v> will| is going to| is gonna|[’']?s going to|[’']?s gonna|[’']?ll| is about to) (?:dump|crash|tank|nosedive|collapse|plummet|sink|drop hard)(?: hard| big time| badly| soon)?(?!\\p{L})`,
    (g) => `${g['x']!} will fall`,
  ),
  way(
    `^(?:when|if|once|wenn|sobald) ${MY}(?<x>${NAMES})(?<k> ${KIND})?(?:[’']s| is| hits| reaches| gets to| goes to| touches)? (?:at |bei )?(?<n>${LEVEL}),? (?:then )?(?:close|sell|take off|take) (?<h>half|a third|a quarter)(?: of it| off)?,? (?:(?:and|then) )?(?:at|when it hits|when it[’']s at) (?<m>${LEVEL}),? (?:(?:close|sell) )?the (?:rest|other half)${END}`,
    (g) => `close ${g['h']!} of my ${g['x']!}${g['k'] ?? ''} at ${g['n']!} and the rest at ${g['m']!}`,
  ),
  // "100 bucks in gold and 100 in silver, both long, 2x": the leverage is for both of them.
  way(
    `^(?:please |bitte )?(?:put |stick |throw |steck(?:e)? )?(?<n>${MONEY}|\\d[\\d.,]*) (?:in|on|into|auf) (?<x>${NAMES}),? (?:(?:and|und) )?(?<m>${MONEY}|\\d[\\d.,]*) (?:in|on|into|auf) (?<y>${NAMES}),? (?:both|beide[sn]?) (?<s>long|short),? (?:(?:with|at|mit) )?(?<l>\\d+(?:x| ?-?fach))(?: leverage| hebel)?${END}`,
    (g) => {
      const sum = (n: string): string => (/\$|dollar|buck/iu.test(n) ? n : `${n} dollars`);
      return `${g['s']!} ${sum(g['n']!)} of ${g['x']!} ${g['l']!} and ${g['s']!} ${sum(g['m']!)} of ${g['y']!} ${g['l']!}`;
    },
  ),
  // "Tesla short weg, dafür 100 long 3x": the other way round, with an amount of its own.
  way(
    `^${MY}(?<x>${NAMES}) (?<k>long|short) (?:weg|zu|raus|gone|off|closed),? (?:(?:and|und) )?(?:dafür|stattdessen|instead)(?: ein(?:en)?| a)? (?<n>${MONEY}|\\d[\\d.,]*) (?<s>long|short)(?<l> (?:(?:with|at|mit) )?\\d+(?:x| ?-?fach))?${END}`,
    (g) =>
      `close my ${g['x']!} ${g['k']!} and ${g['s']!} ${/\$|dollar|buck/iu.test(g['n']!) ? g['n']! : `${g['n']!} dollars`} of ${g['x']!}${g['l'] ?? ''}`,
  ),
  // "When Solana's at 55 close half, at 50 the rest."
  way(
    `^(?:when|if|once) (?<x>${NAMES})(?:[’']s| is) (?:at|above|below|under|over) (?<n>${LEVEL}),? (?<then>.+)$`,
    (g) => `when ${g['x']!} hits ${g['n']!} ${g['then']!}`,
  ),
  // "Convert everything I have in Link to Ether."
  way(
    `^(?:please |bitte )?(?:convert|turn|change|swap|move|exchange|tausch(?:e)?|wechsel(?:e|le)?) (?:everything|all|alles) (?:(?:that )?i(?: have|[’']?ve got| hold| own)|was ich)? ?(?:in|of|von|an) (?<x>${NAMES})(?: (?:habe?|coins))? (?:to|into|for|in|gegen) (?<y>${NAMES})(?: (?:um|tauschen|wechseln))?${END}`,
    (g) => `sell all my ${g['x']!} coins and buy ${g['y']!} with it`,
  ),
  // "If I lose more than 10 on this thing get me out."
  way(
    `^(?:if|once|when) i(?:[’']?m)? (?:lose|losing|down) (?:more than |over )?(?<n>${MONEY}|\\d[\\d.,]*)(?: (?:on|with) (?:this|that|the|it)(?: (?:thing|one|trade|position))?)?,? (?:then )?(?:get me out|close it|close the trade|i want out|i[’']?m out|sell it)${END}`,
    (g) => `stop at a loss of ${/\$|dollar|buck/iu.test(g['n']!) ? g['n']! : `${g['n']!} dollars`}`,
  ),
  // "I want 10 Nvidia in total": so many there are to be.
  way(
    `^(?:i want|i[’']?d like|get me|have|ich will|ich möchte|ich hätte gern) (?:to have )?(?<n>\\d[\\d.,]*) (?<x>${NAMES})(?: (?:shares?|coins?|aktien?|stück))? (?:in total|altogether|overall|insgesamt|total)(?: haben)?${END}`,
    (g) => `make my ${g['x']!} ${g['n']!} in total`,
  ),
  // "I want to be out by 52k."
  way(
    `^(?:i want to be|i wanna be|get me|ich will) (?:out|raus)(?: of (?:it|this|that))? (?:by|bei|at) (?<n>${LEVEL})(?: sein)?${END}`,
    (g) => `close my trade at ${g['n']!}`,
  ),
  // "Stops on everything that has none, 5 percent."
  way(
    `^(?:please |bitte )?(?:put |set |add )?(?:an? )?(?:stop(?: loss(?:es)?)?s?) (?:on|for|under) (?:everything|all(?: trades)?|(?:any|every)(?:thing| trade| one)|the ones|trades) (?:that (?:has|have)|with|without)(?: none| no stop| one yet| one| a stop)?(?: yet| so far)?,? (?:at |of )?(?<n>\\d+(?:[.,]\\d+)?) ?${PER}(?: (?:away|off|below|under))?${END}`,
    (g, all) => (/(?:with|has|have) (?:a stop|one)(?! yet)/iu.test(all) ? all : `stop on every trade without one, ${g['n']!} percent`),
  ),
  // "Whichever short is doing worse."
  way(
    `(?<!\\p{L})(?:whichever|the) (?<k>short|long|trade|position|stock) (?:that )?is (?:doing |running |going )?(?<h>worse|worst|better|best)(?!\\p{L})`,
    (g) => `my ${/^wors/iu.test(g['h']!) ? 'worst' : 'best'} ${g['k']!}`,
  ),
  // "Close Nvidia and tell me what I made": the closing says that by itself.
  way(
    `(?<=^(?:close|sell|exit|dump)(?!\\p{L})[^,;?!]{2,40}),? (?:and|then) (?:tell|show|let) me (?:know )?(?:what|how much)(?: profit| money)? i(?:[’']?ve| have)? (?:made|lost|earned|got)(?: on it| from it)?${END}`,
    () => '',
  ),
  // "Trade my Ripple for Link": what they have goes, and the other comes.
  way(
    `^(?:please |bitte )?(?:trade|exchange|swap|switch) (?:in )?(?:all )?(?:my |the )(?<x>${NAMES})(?: coins)? (?:for|against|into|to) (?:some |more )?(?<y>${NAMES})(?: coins)?${END}`,
    (g) => `sell all my ${g['x']!} coins and buy ${g['y']!} with it`,
  ),
  way(
    `^(?:meine? |die )?(?<x>${NAMES}) (?:gegen|in|für) (?<y>${NAMES}) (?:tauschen|wechseln|umtauschen),? (?<n>\\d[\\d.,]*) ?(?:stück|coins)${END}`,
    (g) => `sell ${g['n']!} of my ${g['x']!} coins and buy ${g['y']!} with it`,
  ),
  // "I only want 0.02 Bitcoin in that long": so many are to be left in it.
  way(
    `^(?:i |ich )?(?:only|just|nur)? ?(?:want|need|will|möchte)(?: only| just| nur)?(?: noch)? (?<n>\\d[\\d.,]*) (?<x>${NAMES})(?: (?:shares?|coins?|aktien|stück))? (?:in|on) (?:that|the|my|this|dem|meinem) (?<k>long|short|trade|position)(?: haben)?${END}`,
    (g) => `reduce my ${g['x']!} ${g['k']!} to ${g['n']!} units`,
  ),
  // "Average down on Ether with another 200": more of it, and nothing goes down.
  way(
    `^(?:please |bitte )?(?:average|avg|cost average|dca)(?: down| in)? (?:on |into |in )?(?:my |the )?(?<x>${NAMES})(?<k> ${KIND}| coins)? (?:with|by|for) (?:another |an extra |a further )?(?<n>${MONEY}|\\d[\\d.,]*)(?: more)?${END}`,
    (g) => `add ${/\$|dollar|buck/iu.test(g['n']!) ? g['n']! : `${g['n']!} dollars`} to my ${g['x']!}${g['k'] ?? ''}`,
  ),
  // "Good till cancelled": every order here is.
  way(
    `,? ?(?:(?:and |und )?(?:keep it |leave it |halt es )?(?:good|valid|open|gültig)? ?(?:till|until|til|bis) (?:it[’']?s )?(?:cancell?ed|i cancel(?: it)?|further notice|auf widerruf|ich (?:es |sie |ihn )?(?:storniere|lösche|abbreche))|gtc)${END}`,
    () => '',
  ),
  // "Make 100 bucks on Bitcoin and then stop": that is where it closes, and nothing is bought for it.
  way(
    `^(?:let me |i want to |i wanna |i[’']?d like to )?make (?<n>${MONEY}) (?:on|with|from|off) (?:my |the )?(?<x>${NAMES})(?: ${KIND})?(?:,? (?:and )?(?:then )?(?:stop|get (?:me )?out|close(?: it)?|exit|i[’']?m out|out|done))?${END}`,
    (g) => `close my ${g['x']!} trade at ${g['n']!} profit`,
  ),
  // "Stops: Nvidia 135, Ether 1500, Doge 0.052."
  way(
    `^(?<w>stopp?s?|targets?|ziele?)(?:: ?| (?:on|for|bei|für):? )(?<l>(?:${NAMES} (?:at |bei |auf )?\\$?\\d[\\d.,]*(?:,? (?:and |und )?|(?=[\\s.!]*$))){2,6})${END}`,
    (g) =>
      [...g['l']!.matchAll(patterned(`(?<x>${NAMES}) (?:at |bei |auf )?(?<n>\\$?\\d[\\d.,]*\\d|\\d)`, 'giu'))]
        .map((m) => `${m.groups!['x']!} ${/^s/iu.test(g['w']!) ? 'stop' : 'target'} at ${m.groups!['n']!}`)
        .join(' and '),
  ),
  // "Close half of the Solana long and all of the Solana coins": half is said of the first one only.
  way(
    `^(?<v>(?:please |bitte )?(?:close|sell|dump|exit|verkauf(?:e)?|schließ(?:e)?)) (?<h>half|a (?:third|quarter)|die hälfte|ein (?:drittel|viertel)|\\d+ ?${PER}) (?<a>(?:of |von |vom )?${MY}${NAMES}(?:[- ](?:${KIND}|coins?|münzen))?),? (?:and|und) (?:all|the whole|alle?s?|den ganzen|die ganzen)(?: of| von)? (?<b>${MY}${NAMES}(?:[- ](?:${KIND}|coins?|münzen))?)${END}`,
    (g) => `${g['v']!} ${g['h']!} ${g['a']!} and close ${g['b']!}`,
  ),
  // "Alles von Tesla weg, Order auch."
  way(
    `^(?:please |bitte )?(?:(?:close|kill|get rid of|scrap|dump) )?(?:alles|everything|all) (?:von|of|on|in|mit|with) (?<x>${NAMES})(?: (?:weg|raus|zu|gone|off))?,? (?:(?:and |und )?(?:the |my |die |meine )?(?:order|auftrag) (?:too|as well|also|auch)|(?:auch|and also|also|including|inklusive|samt|and|und) (?:the |my |die |der |meine )?(?:order|auftrag))${END}`,
    (g) => `close my ${g['x']!} trade and cancel my ${g['x']!} order`,
  ),
  // "Sell 100 worth of Hype and 100 worth of Link": both are sold.
  way(
    `(?<!\\p{L})(?<v>sell|dump|offload|verkauf(?:e)?) (?<a>${MUCH} (?:worth )?(?:of |von )?${MY}${NAMES}(?:[- ](?:coins?|münzen|shares?|aktien?))?),? (?:and|und|plus) (?=${MUCH} (?:worth )?(?:of |von )?${MY}${NAMES}(?![- ](?:long|short)|\\p{L}))`,
    (g) => `${g['v']!} ${g['a']!} and ${g['v']!} `,
  ),
  // "Forget the short on Ripple": the one that waits.
  way(
    `^(?:please |bitte )?(?:forget|drop|scratch|vergiss) (?:about )?(?:the|my|den|die|meinen?) (?:short|long|buy|sell|bid|kauf|verkauf)(?: order)? (?:on|for|in|bei|für|auf) (?<x>${NAMES})${END}`,
    (g) => `cancel my ${g['x']!} order`,
  ),
  // "… it's getting close": why, and nothing to close.
  way(
    `,? (?:it[’']?s|that[’']?s|es wird|das wird) (?:getting |become |becoming )?(?:a bit |a little |too |way too |langsam |zu )*(?:close|tight|hot|risky|dicey|eng|knapp|heiß)(?: now| there)?${END}`,
    () => '',
  ),
  // "Halve my Tesla order and lower it to 350": the order, both times.
  way(
    `^(?<a>(?:please |bitte )?(?:double|halve|halbier(?:e)?|verdop(?:pel|ple|pele)) (?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die )?)(?<x>${NAMES})(?<o>[- ](?:(?:buy|sell|limit) )?(?:order|auftrag|bid)),? (?:and|und) (?:then )?(?:move|lower|raise|put|set|change|setz(?:e)?|zieh(?:e)?|schieb(?:e)?) (?:it|the price|ihn|sie) (?:up |down |hoch |runter )?(?:to|at|auf|bei) (?<n>${LEVEL})${END}`,
    (g) => `${g['a']!}${g['x']!} order and move the ${g['x']!} order to ${g['n']!}`,
  ),
  // "… and keep the rest in cash": there it is already.
  way(
    `,? (?:and |und )?(?:keep|leave|hold|behalt(?:e)?|lass(?:e)?) (?:the |den |das )?(?:rest|remainder|remaining|übrige) (?:in |as |als |in )?(?:cash|dollars|usd|usdc|bargeld|free|frei|liegen)${END}`,
    () => '',
  ),
  // "Keep the Solana coins, close the long."
  way(
    `^(?:please |bitte )?(?:keep|leave|hold|behalt(?:e)?|lass(?:e)?) ${MY}(?<x>${NAMES})[- ](?:coins?|münzen),? (?:(?:and|but|und|aber) )?(?:close|exit|shut|schließ(?:e)?|mach(?:e)?) ${MY}(?<k>long|short|trade|position)(?: (?:zu|dicht))?${END}`,
    (g) => `close my ${g['x']!} ${g['k']!}`,
  ),
  // "Make my Ether short bigger by 0.2", "den Trade um 20 Dollar kleiner machen": so much more or less of it.
  way(
    `^(?:please |bitte )?(?:make|mach(?:e)?) (?<t>(?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die )?(?:${NAMES}[- ])?(?:trade|position|long|short)) (?:(?<b>bigger|larger|größer)|smaller|kleiner) (?:by|um) (?<n>${MONEY}|\\d[\\d.,]*)(?<u> \\p{L}+)?${END}`,
    (g) => resized(g),
  ),
  way(
    `^(?:please |bitte )?(?:make|mach(?:e)?) (?<t>(?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die )?(?:${NAMES}[- ])?(?:trade|position|long|short)) (?:by|um) (?<n>${MONEY}|\\d[\\d.,]*)(?<u> \\p{L}+)? (?:(?<b>bigger|larger|größer)|smaller|kleiner)${END}`,
    (g) => resized(g),
  ),
  way(
    `^(?<t>(?:my |the |mein(?:e[nmrs]?)? |de[nmr] |die )?(?:${NAMES}[- ])?(?:trade|position|long|short)) (?:by|um) (?<n>${MONEY}|\\d[\\d.,]*)(?<u> \\p{L}+)? (?:(?<b>bigger|larger|größer)|smaller|kleiner)(?: machen)?${END}`,
    (g) => resized(g),
  ),
  // "Get my Hype trade to twice the size."
  way(
    `^(?:please |bitte )?(?:get|bring|make|take|scale) (?:my |the )(?<x>${NAMES} (?:trade|position|long|short)) (?:up )?(?:to )?(?:twice|double) (?:the|its) (?:current )?size${END}`,
    (g) => `double my ${g['x']!}`,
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
