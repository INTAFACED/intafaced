/** What people say instead of "close", "buy", "stop" and "margin". Each is put in the plain word for it; names, amounts and prices stay as they were said. */
import { NAMES } from './cover-lists';
import { named, re, type To } from './cover-turns';

const X =
    '(?<x>(?:(?:the|my|den|die|das|der|dem|mein\\p{L}*|that|this|every|all(?: my)?|jede\\p{L}*) )?(?:[\\p{L}\\d&]+[- ]){0,3}?(?:trades?|shorts?|longs?|positions?|position(?:en)?|bet|wette|deal))',
  OWN = `(?<x>(?:(?:the|my|den|die|das|der|dem|mein\\p{L}*) )?(?:${NAMES})(?:[- ](?:trade|short|long|position|coins?|münzen|bet|wette))?)`,
  AMOUNT =
    '(?<n>\\$ ?\\d[\\d.,]*|(?:\\d[\\d.,]*|(?:one|two|three|four|five|six|seven|eight|nine) (?:ten|eleven|twelve|\\p{L}+teen|\\p{L}+ty)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|(?:\\p{L}+[- ]){0,3}?(?:hundred(?: and)?(?: \\p{L}+(?:ty|teen|een|ten)(?:[- ]\\p{L}+)?)?|thousand|hundert|tausend|ten|eleven|twelve|\\p{L}+teen|\\p{L}+ty(?:[- ]\\p{L}+)?|\\p{L}*(?:zehn|zig|elf|zwölf|hundert\\p{L}*)|one|two|three|four|five|six|seven|eight|nine|a hundred))(?: ?(?:dollars?|bucks|usd|\\$))?)',
  MONEY = '(?<n>\\$ ?\\d[\\d.,]*|(?:\\d[\\d.,]*|(?:\\p{L}+[- ]){0,3}?\\p{L}+)[- ](?:dollars?|bucks|usd))',
  END = '(?=\\s*(?:[.,;:!?–—]|$))',
  LAST = '(?=\\s*[.!]*\\s*$)';
const dollars = (n: string): string => (/\$|dollar|bucks|usd/iu.test(n) ? n : `${n} dollars`);

export const SAID: readonly (readonly [RegExp, To])[] = [
  [
    re(
      '(?:make|mach\\p{L}*) (?<x>(?:it|es|das|(?:the|my|den|die|mein\\p{L}*) [^,.;:!?\\d]{2,28}?)) (?:a (?:bit|little) |etwas |ein bisschen |was )?(?:smaller|kleiner|schmaler)(?: machen)?',
    ),
    'reduce $<x>',
  ],
  [
    re(`(?:(?:kehr|dreh)\\p{L}*) (?<x>(?:(?:den|meinen|die|meine) )?(?:\\p{L}+[- ])?(?:trade|long|short|position)) (?:um|herum)`),
    'flip $<x>',
  ],
  [re(`(?<=(?:trade|long|short|position|${NAMES}) )(?<w>stopp?|ziel|target): (?:gone|off|weg|raus)`), 'remove the $<w>'],
  [
    re('(?:clear|remove|delete|drop|cancel|scrap|kill|lösche?|streiche?) (?:that|the|my|das|den) \\d[\\d.,]* (?<w>stop|target|ziel|stopp)'),
    'remove the $<w>',
  ],
  [re('(?:ein |einen )?(?:festes |feste )?gewinnziel'), 'ein ziel'],
  [
    re(
      `(?<x>(?:(?:der|die|mein|meine|the|my) )?(?:\\p{L}+[- ])?(?:trade|long|short|position)) (?:braucht|needs|kriegt|bekommt|gets|verdient|deserves)(?: von mir| from me)? (?:noch |another |an extra |weitere )?(?<n>\\$ ?\\d[\\d.,]*|(?:\\d[\\d.,]*|(?:\\p{L}+[- ]){0,3}?\\p{L}+)[- ](?:dollars?|bucks|usd)) (?:(?:mehr |more |of )?(?:margin|puffer|polster|rückendeckung|cushion|breathing room|buffer|padding))`,
    ),
    'add $<n> of margin to $<x>',
  ],
  [
    re(
      `(?<n>\\d[\\d.,]*) of my (?<k>spot |real )?(?<x>\\p{L}+)(?: coins)?(?:,| —| –| -) (?:actually|no|wait|hmm|nah)[, ]+(?:sell |make it |make that )?all (?:of (?:it|them)|\\d[\\d.,]*)`,
    ),
    'all of my $<k>$<x> coins',
  ],
  [
    re(
      `(?:set|leave|put|place) (?:a |the )?limit(?: order)? (?:at|for) (?<p>\\$?\\d[\\d.,]*) (?:for|on) (?<x>(?:the )?(?:other|remaining|rest)(?: \\d[\\d.,]*)?)`,
    ),
    'sell $<x> at $<p>',
  ],
  [
    re(
      `(?<x>(?:meine|die|alle) (?:\\p{L}+ ){0,3}\\p{L}*(?:trades|positionen|longs|shorts) [^.;:!?\\d]{3,60}?) (?:dürfen|können|sollen) (?:alle |beide |jetzt |bitte )*(?:geschlossen|beendet|zugemacht) werden`,
    ),
    '$<x> schließen',
  ],
  [
    re(`(?:krypto-)?(?:gewinner|verlierer) (?<l>[^.;:!?\\d]{3,60}?) (?:komplett |ganz )?(?:realisieren|mitnehmen|eintüten)`),
    'trades $<l> schließen',
  ],
  [re(`(?<v>cancel|scrap|kill|drop|remove|streich\\p{L}*|lösch\\p{L}*) (?:that|the|my|den|die|meinen?|this) (?:waiting |open |pending |wartenden? |offenen? )?(?<x>${NAMES})[- ](?<w>buy|sell|kauf|verkauf)(?! (?:order|limit))`), (...found) => { const g = named(found); return `cancel my ${g['x']!} ${/^(?:buy|kauf)/iu.test(g['w']!) ? 'buy' : 'sell'} order`; }], // prettier-ignore
  [
    re(
      `(?:(?:soll|muss|should|must|has to|needs to) )?(?:(?:zumachen|zugehen|schließen|raus|zu|weg|close|be closed|go)(?: automatisch| automatically)?,? )(?:bevor|before) (?:er|sie|es|der|it|that|this|i|ich) (?:mehr als |more than |over |über )?(?<n>\\$ ?\\d[\\d.,]*|(?:\\d[\\d.,]*|(?:\\p{L}+[- ]){0,3}?\\p{L}+)[- ](?:dollars?|bucks|usd)) (?:(?:of |an |im )?(?:verlust|loss|minus) )?(?:bringt|macht|einfährt|loses|lose|verliert|verliere|costs(?: me)?|kostet|ist|down)`,
    ),
    'stop at a loss of $<n>',
  ],
  [
    re(
      `(?<=(?:clos\\p{L}*|schlie\\p{L}*|zu|raus|weg|out)(?: \\p{L}+)?),? (?:und |and )?(?:die |the |my |meine )?(?:\\$ ?\\d[\\d.,]*|\\d[\\d.,]* (?:dollars?|bucks))(?: (?:profit|gewinn))? (?:mitnehmen|einstreichen|einsacken|einstecken|is enough|reichen)(?=\\s*[.!]*$)`,
    ),
    '',
  ],
  [
    re('everything (?<x>short|long)(?: (?:needs to be|has to be|must be|should be|is|can be|gets) (?:gone|closed|out|off))?'),
    'close all my $<x>s',
  ],
  [re('alles (?:was )?(?<x>short|long)(?: ist)?(?:,? (?:muss|soll|kann|darf) (?:weg|raus|zu))?'), 'schließe alle meine $<x>s'],
  [
    re(
      `(?:close|sell|get out of|get me out of|schließ\\p{L}*|verkauf\\p{L}*) (?<x>(?:my |the |meinen |den )?[^,.;:!?\\d]{2,24}?),? (?:bevor|before) (?:er|sie|es|it|that|i|ich) (?:mehr als |more than |over |über )?(?<n>\\$ ?\\d[\\d.,]*|(?:\\d[\\d.,]*|(?:\\p{L}+[- ]){0,3}?\\p{L}+)[- ](?:dollars?|bucks|usd))(?: verlust| loss)? (?:loses|lose|verliert|verliere|macht|bringt|kostet)`,
    ),
    'stop on $<x> at a loss of $<n>',
  ],
  [
    re(
      `(?:close|sell|get out of|get me out of) (?<x>(?:my |the )?[^,.;:!?\\d]{2,24}?),? before (?:it|that|i) (?:loses?|costs me|drops|is down)(?: by)? (?:more than |over )?(?<n>\\$ ?\\d[\\d.,]*|(?:\\d[\\d.,]*|(?:\\p{L}+[- ]){0,3}?\\p{L}+)[- ](?:dollars?|bucks|usd))`,
    ),
    'stop on $<x> at a loss of $<n>',
  ],
  [
    re(
      '(?:set|put|place|draw|setz\\p{L}*|zieh\\p{L}*) (?:a |an |the |eine |die )?(?:boundary|floor|safety line|line in the sand|safety floor|untergrenze|reißleine|notbremse|sicherheitslinie)(?= .*\\d|.*(?:ty|teen|zig|hundred|hundert|thousand|tausend))',
    ),
    'set the stop',
  ],
  // An amount taken back at once: "with thirty, hmm, thirty five".
  [
    re(
      `${AMOUNT.replace('?<n>', '')}(?:,| -| –| —| …|\\.\\.\\.) (?:h+m+|äh+m*|uh+|um+|er+m*|no|nee|nein|make that|make it|or rather),? (?=${AMOUNT.replace('?<n>', '')}${END})`,
    ),
    '',
  ],
  // Margin.
  [
    re(`(?:plus|\\+) ?${AMOUNT} (?:extra |more |mehr )?(?:margin|sicherheit|collateral)`),
    (...found) => `add ${dollars(named(found)['n']!)} of margin`,
  ],
  [re(`(?:minus|[-−]) ?${AMOUNT} (?:margin|sicherheit|collateral)`), (...found) => `remove ${dollars(named(found)['n']!)} of margin`],
  [re(`margin (?:minus|[-−]) ?${AMOUNT}`), (...found) => `remove ${dollars(named(found)['n']!)} of margin`],
  [re(`margin (?:plus|\\+) ?${AMOUNT}`), (...found) => `add ${dollars(named(found)['n']!)} of margin`],
  [re(`(?:bump|raise|boost|top|push|increase) (?:its|the|the trade[’\\x27]?s|the ${X}[’\\x27]?s) margin (?:up )?(?:by|with) ${AMOUNT.replace('?<n>', '?<m>')}`), (...found) => { const g = named(found); return `add ${dollars(g['m']!)} of margin to ${g['x'] ? `the ${g['x']}` : 'the trade'}`; }], // prettier-ignore
  [re(`(?<v>withdraw|add|take|pull|remove|put in|deposit) ${AMOUNT} of margin`), (...found) => { const g = named(found); return `${g['v']!} ${dollars(g['n']!)} of margin`; }], // prettier-ignore
  [re(`${MONEY} (?:puffer|polster|rückendeckung|rückhalt|luft zum atmen|cushion|breathing room|buffer|padding)`), '$<n> margin'],
  [
    re(
      '(?<x>(?:der|mein) (?:\\p{L}+[- ])?(?:trade|long|short|position)) (?:kriegt|bekommt|braucht|verdient)(?: von mir)? (?:noch )?(?=.*margin)',
    ),
    'gib $<x> ',
  ],
  // Leverage.
  [
    re('(?<n>\\d+(?:[.,]\\d+)?) ?x (?:statt|anstatt|anstelle von|instead of|rather than|not) (?:der |the )?\\d+(?:[.,]\\d+)? ?x'),
    'set leverage to $<n>x',
  ],
  [
    re(
      '(?:\\d+x|\\p{L}+ times) is (?:way |far |much )?too (?:hot|much|high|spicy|steep|wild|rich)(?: for me)?, make (?:it|that) (?<n>\\p{L}+|\\d+)(?:x| times)?',
    ),
    'set leverage to $<n>x',
  ],
  [re(`${OWN} nur noch (?:mit )?(?<n>zwei|drei|vier|fünf|sechs|sieben|acht|zehn)fach`), 'hebel von $<x> auf $<n> x'],
  [re('hebel (?<a>.{0,40}?)(?:zurücknehmen|zurückfahren|zurückdrehen|runterschrauben)'), 'hebel $<a>senken'],
  [re(`(?:den |the )?(?:hebel|leverage) (?:auf|on|von|of) (?<x>\\p{L}+) (?:loswerden|gone|get rid of)`), 'close my $<x> trade'],
  [re(`(?:the |my |das |mein )?(?:leveraged|gehebelte[nrs]?) (?<x>${NAMES})`), 'my $<x> trade'],
  [re(`(?:die |meine |my |the )?(?<x>${NAMES})(?:[- ](?:wette|position|bet))? (?:mit hebel|with leverage)`), 'my $<x> trade'],
  // Gone.
  [
    re(
      `(?:dissolve|cut loose|wrap up|wind up|wind down|be done with|end|finish(?: off)?|terminate|buy me out of|buy to close(?: on)?|shut down|put an end to|bring an end to|call time on|call it a day (?:on|with|for)|pull the plug on|see the back of) ${X}`,
    ),
    'close $<x>',
  ],
  [re(`(?:pull|exit from|out of) (?<x>(?:the|my) (?:\\p{L}+ ){1,2}trade)(?=\\s*(?:[.!]|$|, (?:please|thank|thanks|now)))`), 'close $<x>'],
  [re(`buy to close (?:on )?(?:the |my )?(?<x>${NAMES})`), 'close my $<x> short'],
  [re(`time[’\\x27]?s up (?:for|on) ${X}`), 'close $<x>'],
  [
    re(
      `(?:get|have|want|i want|i[’\\x27]?d like|take) ${X} (?:off my (?:hands|books|plate|back)|off (?:the|my) books|over with|over and done with|done with|wound up|dealt with|finished|out of my (?:sight|life|account))`,
    ),
    'close $<x>',
  ],
  [re(`(?:take|get) (?<x>${NAMES}) off the books`), 'close my $<x> trade'],
  [re(`(?:can|could|kann) ${X} be (?:wound up|wrapped up|ended|closed out|shut down)(?: \\?|\\?)?`), 'close $<x>'],
  [
    re(
      `${X} (?:is over|is done|is finished|ist vorbei|ist beendet|ist erledigt|ist durch|hat ausgedient|hat pause verdient|hat feierabend|kann zu|kann weg)${END}(?:, (?:schließen|zumachen|weg|bitte umsetzen|close it|close))?`,
    ),
    'close $<x>',
  ],
  [re(`${OWN} (?:brauch(?:e)? ich|will ich|möchte ich) nicht (?:mehr|länger)${END}(?:, (?:schließen|zumachen|weg|verkaufen))?`), (...found) => { const x = named(found)['x']!; return /coins?|münzen/iu.test(x) ? `verkaufe ${x}` : /trade|short|long|position|bet|wette/iu.test(x) ? `schließe ${x}` : found[0]!; }], // prettier-ignore
  [re(`(?<x>${NAMES}(?:[- ](?:trade|long|short|position))?) beenden`), 'schließe $<x>'],
  [re('(?<x>(?:aus|raus aus) (?:dem|meinem) \\p{L}+)geschäft'), '$<x>trade'],
  [re('losschlagen|abstoßen|verhökern|versilbern|verscherbeln'), 'verkaufen'],
  [re(`(?:den trade|der trade|meinen trade|mein trade),? den ich am längsten habe,?`), 'meinen ältesten trade'],
  [re(`(?:the trade|the one) i(?:[’\\x27]?ve| have)? (?:had|held)(?: the)? longest`), 'my oldest trade'],
  [
    re(
      "bank (?:every|all|each)(?: of)?(?: my| the)? (?:open )?trades?(?: that(?:[’']?s| is| are)| which (?:is|are))? (?:showing a gain|in (?:the )?(?:profit|green|plus)|up|winning)",
    ),
    'close all winning trades',
  ],
  [re('(?:alle )?wetten (?:auf fallende kurse|nach unten|auf fallende preise)'), 'shorts'],
  [re('(?:alle )?wetten (?:auf steigende kurse|nach oben|auf steigende preise)'), 'longs'],
  [
    re(
      'mein(?:e|en)? (?:drei|zwei|vier|beiden|ganzen|sämtlichen) (?:münzsorten|coin-?sorten|coinsorten|coin-arten|münzarten)(?: sollen| können| dürfen)?(?: alle)?(?: verkauft werden| weg| raus)?',
    ),
    'verkaufe alle meine coins',
  ],
  [re('(?<=long|short|trade|position|coins?),? (?:and |und )?(?:let|leave) (?:the other )?half (?:ride|run|be|alone|open)'), ''],
  [
    re(
      '(?:(?:^|[,.;–—] ?)(?:ich will|i want|i only want|nur noch) (?:nur )?(?:longs|shorts|only longs|only shorts)(?: haben| left)?)(?=\\s*[.!]*$)',
    ),
    '',
  ],
  // "Two shares off" of what is there.
  [
    re(
      `(?<=(?:trade|long|short|position)(?::|,| –| —)? )(?:(?:take|take off|nimm) )?(?<n>\\d[\\d.,]*|one|two|three|four|five|six|ein|eine|zwei|drei|vier|fünf|sechs) (?<u>shares?|aktien?|coins?|stück|barrels?|ounces?|unzen?|${NAMES}) (?:off|raus|weg|out|mitnehmen|abbauen)`,
    ),
    'close $<n> $<u>',
  ],
  [
    re(`(?<=(?:trade|long|short|position)(?::|,)? )(?<n>\\$ ?\\d[\\d.,]*|\\d[\\d.,]* (?:dollars?|bucks)) (?:off|raus|weg|out)`),
    'close $<n>',
  ],
  [
    re(
      '(?<=stopp? .{2,30}?) (?:auf|für|on|for) (?:den rest|the rest|the (?:remaining|other)(?: \\p{L}+)?(?: \\p{L}+)?|die (?:übrigen|restlichen)(?: \\p{L}+)?(?: \\p{L}+)?)(?=\\s*(?:[.,;!]|$))',
    ),
    '',
  ],
  // Stops and targets.
  [re('(?:den |das |the )?(?<n>\\d[\\d.,]*)er (?<w>stopp?|ziel|target)'), '$<w>'],
  [
    re(
      '(?<w>stopp?|ziel|target)(?: (?:at |bei |von )?\\d[\\d.,]*)?(?::| kann| can)? (?:gone|off|weg|raus|entfällt)(?=\\s*(?:[.,;!]|$|und |and ))',
    ),
    'remove the $<w>',
  ],
  [
    re(
      'nimm(?: bitte)? (?:den |das )?(?<w>stopp?|ziel|target) (?<x>(?:vom|von|beim|bei) [^,.;:!?\\d]{2,30}?) (?:komplett |ganz |bitte )*(?:heraus|raus|weg)',
    ),
    'entferne den $<w> $<x>',
  ],
  [
    re(
      '(?:a |an |nen |einen )?[-−] ?\\$ ?(?<n>\\d[\\d.,]*) stopp? (?:on|auf) (?<x>(?:my |the |meinen |den )?\\p{L}+(?:[- ](?:long|short|trade|position))?)',
    ),
    'stop on $<x> at a loss of $<n> dollars',
  ],
  [re(`(?:gewinnziel|target|ziel|take[- ]?profit) (?:bei|at|auf|of) (?:plus|\\+) ?${MONEY}`), 'target at a profit of $<n>'],
  [
    re(
      `(?:being |if it[’\\x27]?s |we[’\\x27]?re |i[’\\x27]?m )?(?:up|plus) ${MONEY} (?:is|reichen|reicht|sind|genügt|genügen) (?:plenty|enough|good enough|fine|genug|mir|okay|ok)(?: für mich| for me| völlig| mir)?`,
    ),
    '',
  ],
  [re(`(?:don[’\\x27]?t|do not|never) let ${OWN} (?:lose|cost me)(?: me)? (?:more than|beyond|over|above) ${MONEY.replace('?<n>', '?<m>')}`), (...found) => { const g = named(found); return `stop on ${g['x']!} at a loss of ${g['m']!}`; }], // prettier-ignore
  [re(`(?:mehr als|nicht mehr als) ${MONEY} (?:darf|soll|sollte) ${OWN} (?:nicht )?verlieren`), 'stop on $<x> at a loss of $<n>'],
  [re(`(?:i can (?:stand|stomach|live with)|i[’\\x27]?ll accept|i accept) (?:losing |a |a loss of )?${MONEY}(?: loss)?(?: on ${OWN})?,? (?:no more|not more|max|stop me there|then out|tops|at most)`), (...found) => { const g = named(found); return `stop${g['x'] ? ` on ${g['x']}` : ''} at a loss of ${g['n']!}`; }], // prettier-ignore
  [
    re(
      `${OWN} (?:darf|can|may) (?<p>\\p{L}+|\\d[\\d.,]*) ?(?:%|prozent|percent) (?:fallen|verlieren|drop|fall),? (?:dann|then) (?:raus|zu|weg|out|close|close it)`,
    ),
    'stop on $<x> at $<p>%',
  ],
  [
    re(
      '(?<p>\\p{L}+|\\d[\\d.,]*) ?(?:%|prozent|percent) (?:unter (?:dem )?(?:kurs|preis)|below (?:the )?(?:price|market)) (?:absichern|protect(?: it)?)',
    ),
    'stop at $<p>%',
  ],
  [
    re(
      'stopp? (?:at|bei|zu|zum) (?:cost|my cost|my buy price|my buying price|where i (?:sold|bought|got in|entered)|kaufpreis|einkaufspreis|einstiegspreis|meinem (?:kaufpreis|einstieg|einstiegspreis))',
    ),
    'stop at entry',
  ],
  [re('(?<=stopp? )at (?=at entry)'), ''],
  [
    re(
      `(?:make sure|ensure) (?<x>\\p{L}+) (?:can[’\\x27]?t|cannot|doesn[’\\x27]?t|won[’\\x27]?t) go negative(?: on me)?, stop (?:at|to) entry`,
    ),
    'move the stop of $<x> to entry',
  ],
  [re(`(?:i don[’\\x27]?t want to lose|i won[’\\x27]?t lose|no losses)(?: anything| money)?(?: on (?:this|it|that))?, (?=stop)`), ''],
  [
    re(
      `(?<x>(?:der |mein |the |my )?(?:\\p{L}+[- ])?(?:trade|long|position)) (?:soll |sollte )?(?:erst )?(?:bei|ab) (?<p>\\d[\\d.,]*\\d) (?:rausfliegen|rausfallen|fallen|gestoppt werden)`,
    ),
    'stop bei $<p> für $<x>',
  ],
  [
    re(
      'ich will (?:bei|ab) (?<p>\\d[\\d.,]*\\d) aus (?<x>(?:dem|meinem) (?:\\p{L}+[- ])?(?:trade|long|short)) (?:fallen|fliegen|raus|rausgehen)',
    ),
    'stop bei $<p> für $<x>',
  ],
  [
    re(
      '(?:book|bank|take|lock in|cash) (?:the |my )(?<x>(?:\\p{L}+ )?(?:long|short|trade))(?:[’\\x27]?s)? (?:profits?|gains?|in automatically) at',
    ),
    'target on the $<x> at',
  ],
  [
    re(
      `bei (?<p>\\d[\\d.,]*\\d) (?:soll|sollte|bitte) (?:der |mein )?(?:gewinn|profit) (?:gesichert|mitgenommen|realisiert|eingetütet) werden`,
    ),
    'ziel bei $<p>',
  ],
  // Bought.
  [re(`(?:chuck|sling|fling|lob|toss|bung|throw|stick|stake|punt|whack) ${AMOUNT} (?:at|on|in|into) (?<x>${NAMES})(?: (?<up>rising|going up|climbing|to rise|to go up))?(?=\\s*(?:[.!,;]|$))`), (...found) => { const g = named(found); return g['up'] ? `long ${g['x']!} with ${dollars(g['n']!)}` : `buy ${dollars(g['n']!)} of ${g['x']!}`; }], // prettier-ignore
  [re(`(?:just )?put me in(?:to)? (?<x>${NAMES}) (?:with|for) ${AMOUNT}`), (...found) => { const g = named(found); return `buy ${dollars(g['n']!)} of ${g['x']!}`; }], // prettier-ignore
  [re(`put ${AMOUNT} (?:in|into) (?<x>${NAMES}) and (?:leave|forget) it(?: there| be| alone)?`), (...found) => { const g = named(found); return `buy ${dollars(g['n']!)} of ${g['x']!}`; }], // prettier-ignore
  [re(`(?:ich )?greif(?:e|en)? (?:ich )?bei (?<x>\\p{L}+) zu(?:, |: | mit | für )${AMOUNT}`), (...found) => { const g = named(found); return `kaufe für ${dollars(g['n']!)} ${g['x']!}`; }], // prettier-ignore
  [re(`(?:ich )?tausche? (?:mein )?(?:bargeld|cash|geld|guthaben|dollars?) (?:gegen|in|für) (?:für )?${AMOUNT} (?<x>\\p{L}+)`), (...found) => { const g = named(found); return `kaufe für ${dollars(g['n']!)} ${g['x']!}`; }], // prettier-ignore
  [
    re(`(?:gib|gebt|hol|kauf\\p{L}*)(?: mir)? (?:für|um) (?<n>\\d[\\d.,]*) (?<x>${NAMES})[- ](?:münzen|coins)`),
    'kaufe für $<n> dollar $<x>-coins',
  ],
  [re(`${AMOUNT} (?:bei|in) (?<x>${NAMES}) (?:unterbringen|parken|anlegen|reinstecken|investieren)`), (...found) => { const g = named(found); return `für ${dollars(g['n']!)} ${g['x']!} kaufen`; }], // prettier-ignore
  [re(`(?<x>${NAMES})[- ]?preise(?=,|\\s)`), '$<x>'],
  [re('ölpreise?'), 'öl'],
  [re(`(?:fallende[rs]?|sinkende[rs]?) (?<x>${NAMES}), ${AMOUNT} (?:darauf|drauf|dafür)`), (...found) => { const g = named(found); return `short ${g['x']!} with ${dollars(g['n']!)}`; }], // prettier-ignore
  [re(`(?:steigende[rs]?) (?<x>${NAMES}), ${AMOUNT} (?:darauf|drauf|dafür)`), (...found) => { const g = named(found); return `long ${g['x']!} with ${dollars(g['n']!)}`; }], // prettier-ignore
  [
    re(
      `(?<=(?:long|short) (?:(?:auf|on|bei|in) )?\\p{L}+ )(?:mit|with|für|for) (?<n>\\d[\\d.,]*|(?:\\p{L}+ )?hundred(?: and)?(?: \\p{L}+)?)${LAST}`,
    ),
    (...found) => `with ${dollars(named(found)['n']!)}`,
  ],
  [re(`(?<=^)(?:gut, |also |ok, |dann )*(?:eben |halt |noch )?(?<x>${NAMES}) (?:für|for) (?:die |the )?(?<n>\\d[\\d.,]*)(?: dollar)?(?: w(?:ä|ae)re? was|, passt schon|, mehr ist nicht drin|, mehr nicht|, why not)?${LAST}`), (...found) => { const g = named(found); return /,|w(?:ä|ae)r/u.test(found[0]!) ? `kaufe für ${dollars(g['n']!)} ${g['x']!}` : found[0]!; }], // prettier-ignore
  [
    re(
      `${MONEY} (?:of|worth of) (?<x>${NAMES}) (?:would suit(?: me)?|would do(?: me| nicely)?|sounds (?:good|right)|would be (?:nice|good|great|lovely))`,
    ),
    'buy $<n> of $<x>',
  ],
  [
    re(
      `(?<=^)(?:one|eine?|a) (?<x>${NAMES})[- ](?:share|aktie)(?:,? (?:if i can|for the collection|mehr nicht|bitte|please|for me|für mich|reicht|no more|just the one))?${LAST}`,
    ),
    'buy 1 share of $<x>',
  ],
  [re(`(?<=^)eine (?:echte )?(?<x>${NAMES})[- ]münze(?: kaufen| bitte| holen)?${LAST}`), 'kaufe 1 $<x>-coin'],
  [re('(?<=\\p{L}) (?:is|are) (?:on sale|a bargain|dirt cheap)(?=,)'), ' looks cheap'],
  // Words without weight.
  [re(',? (?:no|ohne|keine) (?:hesitation|questions asked|second thoughts|regrets|zögern|diskussion|wenn und aber|widerrede)'), ''],
  [re(',? (?:egal,? (?:was es kostet|wie|zu welchem preis)|whatever it takes|no matter what)'), ''],
  [re('(?<=(?:at|bei|zu) )(?:glatt|genau|exactly|rund|even) (?=\\p{L}+|\\d)'), ''],
  [re('(?<=remove the (?:target|stop) .*|delete the (?:target|stop) .*|add .*) (?:instead|stattdessen)(?=\\s*[.!]*$)'), ''],
  // Orders that wait.
  [
    re(
      `(?<x>(?:der|die|den|the|my|mein\\p{L}*) (?:kaufauftrag|verkaufsauftrag|kauforder|verkaufsorder|buy order|sell order|bid|order)(?: (?:bei|at|zu) \\d[\\d.,]*\\d)?) (?:ist (?:überholt|hinfällig|unnötig|veraltet)|is (?:obsolete|outdated|pointless|stale)|(?:brauch(?:e)? ich|will ich) nicht mehr)(?:, (?:weg damit|streichen|löschen|weg|raus damit|cancel it|get rid of it))?`,
    ),
    'cancel $<x>',
  ],
  [re(`(?:ich )?(?:will|möchte) (?<x>${NAMES}) nicht mehr (?:zu|bei|für) \\d[\\d.,]* (?<v>kaufen|verkaufen)`), (...found) => { const g = named(found); return `cancel my ${g['x']!} ${/^k/iu.test(g['v']!) ? 'buy' : 'sell'} order`; }], // prettier-ignore
  [
    re('streich\\p{L}*(?: bitte)? (?:alle drei|alle beide|alle zwei|alle vier|sie alle)(?: auf einmal| zusammen| komplett)?(?=\\s*[.!]*$)'),
    'streiche alle',
  ],
  [
    re(`(?:make|set) my (?<x>${NAMES}) (?:bid|order|limit) (?<p>\\d[\\d.,]*|(?:\\p{L}+[- ])+thousand(?: \\p{L}+ hundred)?)${LAST}`),
    'change my $<x> order to $<p>',
  ],
  [
    re(
      `(?:die|meine) (?<x>(?:${NAMES}[- ])?münzen|${NAMES}) (?:gehen|gibt es|geb(?:e)? ich|verkauf(?:e)? ich) erst (?:bei|ab|zu) (?<p>\\d[\\d.,]*|\\p{L}+)(?: dollar)?(?: her| weg)?`,
    ),
    'verkaufe meine $<x> bei $<p> dollar',
  ],
  [
    re(
      `(?:eine|one) (?<x>${NAMES})[- ](?:aktie|share) (?:nur|only) (?:kaufen|buy|bought),? (?:wenn sie|if it|when it) (?<p>\\d[\\d.,]*) (?:kostet|costs)`,
    ),
    'kaufe 1 $<x> aktie bei $<p>',
  ],
  // Coins that are cut in half, and the money goes on.
  [re('(?<x>(?:meine |die )?(?:\\d[\\d.,]* )?(?:echten )?\\p{L}+[- ](?:coins|münzen)) halbieren'), 'die hälfte von $<x> verkaufen'],
  [re('von den (?<x>\\p{L}+)[- ](?:münzen|coins) brauch(?:e)? ich nur noch (?<k>\\p{L}+|\\d+)'), 'cut my $<x> coins down to $<k> coins'],
];
