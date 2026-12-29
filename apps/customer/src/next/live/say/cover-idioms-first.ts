/** Turns of phrase that are looked for before the others: each says a whole order in its own way, so no shorter one may take a word out of it first. */
import { named, re, type To } from './cover-turns';

const N =
    '(?:\\p{L}*(?:hundert|tausend)\\p{L}*|(?:(?:a|one|two|three|four|five|six|seven|eight|nine) )?hundred(?: (?:and )?\\p{L}+(?:ty|teen|een|ten|five))?|\\d[\\d.,]*\\d|\\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|fünfzehn|zwanzig|dreißig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig|hundert|zwei|ein(?:e[nr]?|s)?)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)',
  USD = `(?:\\$ ?\\d[\\d.,]*|${N} ?(?:dollars?|bucks|usd|\\$))`;
/** One to twelve, in the order they are counted in. */
export const COUNTED = ['eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf'];
const COUNTED_EN = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const whole = (n: string): bigint | null => {
  const at = Math.max(COUNTED.indexOf(n.toLowerCase()), COUNTED_EN.indexOf(n.toLowerCase()));
  return /^\d{1,9}$/.test(n) ? BigInt(n) : at >= 0 ? BigInt(at + 1) : null;
};
/** "Keep five of my eight HYPE coins": the other three go. */
const others = (...found: string[]): string => {
  const { n, k, x } = named(found) as { n: string; k: string; x: string },
    [all, kept] = [whole(n), whole(k)];
  return all === null || kept === null || kept >= all ? found[0]! : `sell ${all - kept} ${x} coins`;
};

export const FIRST: readonly (readonly [RegExp, To])[] = [
  // "At nine and a quarter": 9.25, and no quarter of anything.
  [
    re(
      '(?<=(?:at|for|to|say|below|above|under|over|around|near) )(?<n>one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d{1,3}) and (?:a |three )(?<q>quarters?|half)(?! (?:of|percent|per cent))',
    ),
    (...found) => {
      const { n, q } = named(found) as { n: string; q: string },
        v = whole(n);
      return v === null ? found[0]! : `${v}.${/^half$/i.test(q) ? '5' : /three/i.test(found[0]!) ? '75' : '25'}`;
    },
  ],
  [
    re(
      '(?<=^)i (?:don[’\\x27]?t|do not|no longer) (?:really )?(?:want|need|like|fancy) (?:any |the |to have |having )?(?:more )?(?:exposure to |anything to do with )?(?:my )?(?<x>\\p{L}+(?: coins)?)(?: any ?more| any longer)?, (?=(?:so )?(?:sell|close|dump|cut|get rid))',
    ),
    '$<x>: ',
  ],
  // "From 46,400 the long should close by itself."
  [
    re(
      '(?:ab|at|from) (?<p>\\$?\\d[\\d.,]*\\d) (?:soll|should|muss|darf) (?<x>(?:der |mein |my |the )(?:\\p{L}+[- ])?(?:trade|long|short|position)) (?:automatisch |automatically |bitte |von selbst )?(?:zugehen|zumachen|schließen|rausgehen|raus|zu|weg|close|be closed|geschlossen werden|go)(?: automatically| by itself| on its own)?',
    ),
    'schließe $<x> bei $<p>',
  ],
  // "250 dollars at 450, 250 at 435 and 250 at 420": dollars each time.
  [
    re(
      '(?<n>\\d[\\d.,]*) ?(?<u>dollars?|bucks) (?:at|bei|zu|um) \\$?\\d[\\d.,]*\\d(?:(?:,| and| und|, and|, und|;) \\k<n> (?:down |lower |more |tiefer )?(?:at|bei|zu|um) \\$?\\d[\\d.,]*\\d)+',
    ),
    (...found) => {
      const { n, u } = named(found) as { n: string; u: string };
      return found[0]!.replace(/(?<=(?:,| and| und|;) )(\d[\d.,]*)(?= (?:down |lower |more |tiefer )?(?:at|bei|zu|um) )/giu, (v) =>
        v === n ? `${v} ${u}` : v,
      );
    },
  ],
  // "Turn the bitcoin I own back into dollars": sold, and nothing is turned round.
  [
    re(
      '(?:turn|convert|change|swap|exchange|make|mach\\p{L}*|verwandle|wandle?) (?<x>(?:(?! i (?:own|hold|have) )[^,.;:!?–—\\d]){2,40}?)(?<own> (?:that )?i (?:own|hold|have)(?: outright| myself)?)? (?:back )?(?:into|in|to|zu) (?:cash|dollars?|money|bargeld|geld|usd|usdc)(?: um)?(?=\\s*(?:[.,;:!?–—]|$))',
    ),
    (...found) => {
      const { x, own } = named(found) as { x: string; own?: string };
      return /(?<!\p{L})(?:trade|long|short|position|coins?|münzen)(?!\p{L})/iu.test(x) || !own ? `sell ${x}` : `sell ${x} coins`;
    },
  ],
  // What it runs at now is no wish: "my Bitcoin long is at 10x; lower it to 5x".
  [
    re(
      '(?<=(?:my|the|mein\\p{L}*|de[rnm]) (?:\\p{L}+[- ]){0,3}(?:long|short|trade|position)) (?:is|runs|sits|is running|is sitting|läuft|ist|steht|hängt)(?: (?:already|currently|now|still|gerade|schon|noch))? (?:at|on|with|mit|auf|bei) \\d+(?:[.,]\\d+)?(?: ?x|-?fach\\p{L}*)(?=\\s*[,.;:–—])',
    ),
    '',
  ],
  [
    re(
      '(?:is |has |carries |is carrying |runs )?(?:way |far |much )?too (?:much|high a|high) leverage(?: (?:at|on|with) \\d+(?:[.,]\\d+)? ?x)?(?=\\s*[,.;:–—])',
    ),
    '',
  ],
  [re('(?:cut|chop|halve) it (?:in half )?(?:down )?to (?<n>\\d+(?:[.,]\\d+)?) ?x'), 'lower the leverage to $<n>x'],
  [re('halbier(?:e|en sie)? (?:bitte )?(?:den|seinen) hebel (?:bitte )?auf'), 'senke den hebel auf'],
  [
    re(
      '(?<=^)ich fühle? mich (?:bei|beim|mit) (?:dem |meinem |der )?(?<x>\\p{L}+[- ](?:long|short|trade|position))(?: (?:mit|bei|auf) \\d+(?:[.,]\\d+)? ?x)? (?:gar |so |echt |überhaupt )*nicht (?:mehr )?(?:so )?(?:wohl|gut|sicher),? ',
    ),
    '$<x>: ',
  ],
  [
    re(
      '(?:bei|beim|für|für den|für die) (?<x>[^,.;:!?–—]{2,30}?) (?:reicht|genügt|langt)(?: mir| uns)? (?:ein |auch ein )?(?<n>\\d+)(?:er|x|fach\\p{L}*|-fach\\p{L}*) hebel(?: völlig| auch| doch| locker| schon)*(?:, (?:dreh|nimm|stell|mach)\\p{L}* (?:die |den |das )?(?:\\d+x )?(?:bitte |mal |entsprechend )*(?:runter|zurück|kleiner))?(?=\\s*(?:[.,;:!?–—]|$))',
    ),
    'hebel von $<x> auf $<n>x',
  ],
  [re('um (?<n>[^,.;:!?–—]{2,30}?) ausbauen'), 'um $<n> aufstocken'],
  // What it is bought for, before what: "für 130 Dollar Zcash mitnehmen", "Litecoin in den Korb".
  [
    re(
      `(?<=^|(?:und|and|bitte|noch|gern|gerne|dann) )(?:für |for )?(?<n>${USD}|(?:\\p{L}+ )?\\p{L}+ dollar) (?:an |in |von )?(?<x>\\p{L}+)(?: coins?)? (?:mitnehmen|einpacken|in den (?:korb|warenkorb|einkaufswagen)|in (?:the|my) (?:basket|cart|bag))(?=\\s*(?:[.,;:!?–—]|$))`,
    ),
    'kaufe für $<n> $<x>',
  ],
  [re(',? at whatever (?:it|that|the price)(?: costs?| is| goes for)(?: now| right now| today| at)*'), ' at market'],
  [re('(?<=^|(?:and|then|please) )offer (?=(?:my|all my|the) [^,.;:!?–—]{2,30} (?:at|for) )'), 'sell '],
  [re('at (?:the price|what) i (?:paid|got in at|bought (?:it )?(?:at|for)|entered at)(?: for (?:it|them))?'), 'at entry'],
  [
    re(
      '(?:i want |let )(?<x>(?:the|my) \\p{L}+(?: (?:long|trade|position))?) (?:to )?(?:sell|close) itself (?:if|when|once) (?:it|the price) (?:falls|drops|gets|goes|sinks|slides)(?: down| back)? to (?<p>\\$?\\d[\\d.,]*|\\p{L}+(?:[- ]\\p{L}+)?)',
    ),
    'if $<x> falls to $<p>, close $<x>',
  ],
  [
    re(
      '(?:roll|move|moving|shift|plough|pour|put|reinvest) (?<h>(?:half |a third |a quarter )?)(?:of )?(?:what (?:comes|i get) (?:back|out|in|for (?:it|them))|the (?:proceeds|cash|money)) (?:back )?(?:in ?to|on|in)',
    ),
    'put $<h>the proceeds into',
  ],
  [
    re(
      '(?:back|backing) (?<x>\\p{L}+) to (?:keep |go on |continue )?(?<v>climb\\p{L}*|ris(?:e|ing)|go(?:ing)? (?:up|higher)|gain\\p{L}*|run(?:ning)?(?: higher| up)?|fall\\p{L}*|drop\\p{L}*|go(?:ing)? (?:down|lower)|sink\\p{L}*|slid\\p{L}*)',
    ),
    (...found) => {
      const { x, v } = named(found) as { x: string; v: string };
      return `${/^(?:fall|drop|sink|slid)|down|lower/i.test(v) ? 'short' : 'long'} ${x}`;
    },
  ],
  [re('(?:mir schwebt vor|ich habe vor|ich stelle mir vor|ich hätte gern(?:e)?|ich würde gern(?:e)?),? '), ''],
  [
    re(
      '(?:gestaffelt |in stufen |in tranchen |schrittweise )(?:in |bei )?(?<x>(?:echte |richtige )?\\p{L}+(?:[- ]coins?)?)(?:[- ])?(?:einzusteigen|einsteigen|zu kaufen|kaufen|reingehen)(?=\\s*[:,–—])',
    ),
    'kaufe gestaffelt $<x>',
  ],
  [re('auch (?<v>canceln|streichen|löschen|stornieren|cancellen|zurücknehmen|zurückziehen)'), '$<v>'],
  [re('kauf[- ]?limit(?= (?:auch )?(?:canceln|streichen|löschen|stornieren|weg|raus))'), 'kauforder'],
  [re('verkaufs[- ]?limit(?= (?:auch )?(?:canceln|streichen|löschen|stornieren|weg|raus))'), 'verkaufsorder'],
  [
    re(
      'sell (?:all (?:of )?)?(?:the |my )?(?<x>\\p{L}+)(?: coins)? and go (?<s>long|short) (?:on )?(?<y>\\p{L}+) with (?:it|that|the money|the proceeds|the cash)',
    ),
    'sell all my $<x> coins and put the proceeds into a new $<y> $<s>',
  ],
  [re('(?:ich )?lege? mir (?<n>[^,.;:!?–—]{2,40}?) zu(?=\\s*(?:[.!,;]|$))'), 'kaufe $<n>'],
  [
    re(
      `(?<=^)[^,.;:!?–—]{1,20}? (?:quid|pounds?|euros?|pfund|francs?|franken)[ .…,–—]+(?:sorry|no|nope|wait|i mean|nee|nein|ich meine|quatsch)[, ]+(?=${USD})`,
    ),
    '',
  ],
  [
    re(
      '(?:if|when|once) (?<x>(?:my|the) (?:\\p{L}+ )?(?:trade|long|short|position)) (?:gets to|reaches|makes|hits|is up|goes up|shows|earns) (?<n>\\$?\\d[\\d.,]*|\\p{L}+(?:[- ]\\p{L}+)?)(?: dollars?| bucks)?(?: (?:in |of )?(?:profit|gain|plus|up))?,? (?:then )?(?:take it|close it|cash it in|sell it|bank it|take the money|take profit)(?=\\s*[.!]*$)',
    ),
    'target on $<x> at a profit of $<n> dollars',
  ],
  [
    re(
      '(?:unter|below|under) (?<p>\\$?\\d[\\d.,]*) (?:soll|should|muss|must|darf) (?<x>(?:der |mein |my |the )?(?:\\p{L}+[- ])?(?:trade|long|position)) (?:automatisch |automatically |bitte |von selbst )?(?:raus|zu|weg|close|be closed|geschlossen werden|go)',
    ),
    'stop bei $<p> für $<x>',
  ],
  [
    re('(?:die |the |my |meine )?(?<x>\\p{L}+)[- ](?<c>coins|münzen) bis auf (?<k>\\d+|\\p{L}+) verkaufen'),
    'cut my $<x> coins down to $<k> coins',
  ],
  [
    re(
      ',? (?:der |the |und der |and the )?rest (?:läuft weiter|bleibt(?: drin| offen| stehen)?|runs on|keeps running|stays(?: in| open)?)(?=\\s*[.!]*$)',
    ),
    '',
  ],
  [
    re(
      '(?<=(?:dollars?|bucks|\\$|\\d) [^,.;:!?]{2,24}?)(?:,| –| —)? (?:mehr nicht|why not|du weißt schon|you know|and no more|not a cent more|says so|sagt mein bauch)(?=\\s*[.!]*$)',
    ),
    '',
  ],
  [
    re(
      'ich (?:will|möchte|wollte) (?:die |den |das |meine )?(?:\\d[\\d.,]* )?(?<x>\\p{L}+)(?: coins?)? doch nicht (?:mehr )?(?<v>kaufen|verkaufen)',
    ),
    (...found) => {
      const { x, v } = named(found) as { x: string; v: string };
      return `cancel the ${v.toLowerCase() === 'kaufen' ? 'buy' : 'sell'} order for ${x}`;
    },
  ],
  [re('(?:mach |make )?(?:schluss|ende|feierabend) mit (?:dem|meinem) (?<x>\\p{L}+)[- ]hebel'), 'close my $<x> trade'],
  [
    re(
      '(?:the |my )?(?<x>\\p{L}+) (?:buy|sell|bid|order|limit)(?: order)?,? (?:double|raise|bump|up|increase|change|cut|lower|drop) it to (?<n>\\d[\\d.,]*|\\p{L}+(?:[- ]\\p{L}+)?)(?: (?<u>coins?|shares?))',
    ),
    'change my $<x> order to $<n> $<u>',
  ],
  [
    re(
      'buy back (?<n>\\d[\\d.,]*|\\p{L}+) of (?:those|the|my) (?<x>\\p{L}+) (?<u>shares?|coins?)(?: i[’\\x27]?m short| i am short| i shorted)?(?=\\s*[.!]*$)',
    ),
    'close $<n> $<u> of my $<x> short',
  ],
  [re('(?:den |meinen )?letzten trade,? den ich (?:aufgemacht|eröffnet|geöffnet|gemacht|gestartet) habe?,?'), 'meinen neuesten trade'],
  [re('(?:my |the )?(?:very )?first (?:open )?trade(?: i opened)?'), 'my oldest trade'],
  [re('(?:my |the )?first (?<n>two|three|four|[2-5]) (?:open )?trades(?: i opened)?'), 'my $<n> oldest trades'],
  [re('(?<=^)(?<x>(?:my |the |mein\\p{L}* |den )[^,.;:!?–—\\d]{2,30}?),? (?:cut|chop) it in half(?=\\s*[.!]*$)'), 'close half of $<x>'],
  [
    re(
      '(?:my |the )(?<a>oldest|newest|biggest|smallest|best|worst) and (?:my |the )?(?<b>oldest|newest|biggest|smallest|best|worst)(?: (?:trade|one|position)s?)?(?=\\s*[.!]*$)',
    ),
    'my $<a> trade and close my $<b> trade',
  ],
  [
    re(
      '(?<=^)(?:meine |my )?(?<x>\\p{L}+)(?: coins?)? (?:tauschen|swap|swappen|wechseln|exchange|eintauschen) (?:gegen|for|in) (?<y>\\p{L}+)(?: coins?)?, (?:all of it|alles|everything|komplett|all of them|the lot)(?=\\s*[.!]*$)',
    ),
    'sell all my $<x> coins and put the proceeds into $<y> coins',
  ],
  [
    re(
      '(?:put |set )?(?:a |an )?stop on (?<x>(?:my |the )?[^,.;:!?–—\\d]{2,24}?) so (?:that )?i (?:can[’\\x27]?t|don[’\\x27]?t|cannot|never|won[’\\x27]?t) lose more than (?<q>an? (?:tenth|fifth|quarter|third|half)|half|\\d+ ?(?:%|percent)) of (?:my (?:stake|margin|money in it)|what i put in)',
    ),
    (...found) => {
      const { x, q } = named(found) as { x: string; q: string },
        share = { tenth: '10%', fifth: '20%', quarter: '25%', half: '50%' }[q.toLowerCase().replace(/^an? /, '')] ?? q;
      return `stop on ${x} at ${share} of my margin`;
    },
  ],
  [
    re('von beiden (?<k>shorts|longs|trades) die hälfte (?:decken|schließen|weg|raus|zu|verkaufen|zurückkaufen)'),
    'close half of both $<k>',
  ],
  [re('(?<=stopp? )(?:at|bei|auf) (?:plus|\\+) ?\\$?[\\p{L}\\d.,]+(?: dollars?| bucks|\\$)?(?:, (?:lock it in|sicher(?:n| es)?))?'), ''],
  [
    re(
      '(?<=(?:and|und|then|dann) )(?:toss|chuck|pour|dump|swing|shove|plough|stick|whack|slide)(?= (?:the |all the )?(?:proceeds|money|cash) )',
    ),
    'put',
  ],
  [re('across my (?:whole )?account'), ''],
  [re('(?<=^)(?:sure|grand|sound|right so) (?=(?:close|sell|buy|cut|bin|shut|put|add|cancel|take|move|set)(?!\\p{L}))'), ''],
  [re('(?<=[\\p{L}\\d] )(?<!(?:dollars?|bucks) of \\p{L}+ )(?:right now |now )?grand(?=\\s*[.!]*$)'), ''],
  [
    re(
      '(?<=(?:trade|long|short|position))(?:,| aber)? (?:und )?nicht (?:meine|die) (?:\\d[\\d.,]* )?(?:\\p{L}+[- ])?(?:coins?|münzen)(?=\\s*[.!]*$)',
    ),
    '',
  ],
  [re('am (?:stärksten|höchsten|meisten) gehebelte[nr]? (?=trade|position)'), 'highest leverage '],
  [
    re(
      '(?:let go of|forget about|give up(?: on)?|walk away from|drop|scrap) (?:that |the |my )(?<x>\\p{L}+)(?: limit)? (?:bid|offer|order|limit)(?: (?:at|for) \\$?\\d[\\d.,]*)?(?=\\s*(?:[.!,;]|$))',
    ),
    'cancel my $<x> order',
  ],
  // "Let's turn her loose": let go of, and not turned round.
  [re("(?:let[’']?s |i[’']?ll |we )?(?:turn|cut|let|set) (?:it|her|him|that one|this one) (?:loose|free)"), 'close it'],
  [re('(?:lock|locks?) (?<x>(?:my |the )?[^,.;:!?–—\\d]{2,24}?) in at (?:break[- ]?even|entry)'), 'move the stop of $<x> to break even'],
  [re('(?:fancy|fancying) (?:some|a bit of|a little|a slice of) (?=\\p{L})'), 'buy some '],
  [re('leave a (?:limit|limit order) for (?=(?:the )?(?:other|rest|remaining))'), 'close '],
  // "Of my eight coins I mean to retain five": what goes is the rest.
  [
    re(
      '(?:of|von) (?:my|meinen) (?<n>\\d+|\\p{L}+) (?<x>\\p{L}+) (?:coins?|münzen),? (?:i (?:mean|intend|plan|want|would like) to |i[’\\x27]?d like to |i[’\\x27]?ll |ich (?:will|möchte) )(?:only |just |nur )?(?:retain|keep|hold|hang on to|behalten) (?<k>\\d+|\\p{L}+)(?:,? (?:and |und |then )?(?:part with|sell|dump|let go of|lose|get rid of|verkauf\\p{L}*) (?:the |den )?(?:rest|remainder|others?|remaining))?',
    ),
    others,
  ],
  [
    re(
      '(?:keep|retain|hold on to|behalte?) (?:only |just |nur )?(?<k>\\d+|\\p{L}+) (?:of|von) (?:my|meinen) (?<n>\\d+|\\p{L}+) (?<x>\\p{L}+) (?:coins?|münzen),? (?:and |und |then )?(?:part with|sell|dump|let go of|lose|get rid of|verkauf\\p{L}*) (?:the |den )?(?:rest|remainder|others?|remaining)',
    ),
    others,
  ],
  [
    re(
      '(?:sell|verkauf\\p{L}*) (?:my|meine) (?<n>\\d+|\\p{L}+) (?<x>\\p{L}+) (?:coins?|münzen),? (?:except|except for|but|all but|bis auf|außer) (?<k>\\d+|\\p{L}+)(?=\\s*(?:[.!,;]|$))',
    ),
    others,
  ],
  // "A 3% stop on my Nvidia long and my Ether long": the same one for each.
  [
    re(
      '(?:an? )?(?<p>\\d[\\d.,]* ?(?:%|percent|prozent)) (?<w>stop|stopp|target|take profit|trailing stop)(?: loss)? (?:on|for|auf|für|bei) (?<a>(?:my |the |mein\\p{L}* |den )?\\p{L}+ (?:long|short|trade))(?: and| und|,) (?<b>(?:my |the |mein\\p{L}* |den )?\\p{L}+ (?:long|short|trade))(?=\\s*(?:[.!,;]|$))',
    ),
    '$<p> $<w> on $<a> and $<p> $<w> on $<b>',
  ],
  [
    re(
      "(?<=(?:order|short|long|buy|sell|bid|purchase|limit|one) )i (?:had |have |[’'\\x27]?ve |[’\\x27]d )?(?:got )?(?:lined up|queued(?: up)?|set up)",
    ),
    'waiting order',
  ],
  [
    re(
      '(?:i[’\\x27]?m |i am )?done with (?<k>shorts|longs|crypto trades|stocks|stock trades) ?[,;.:–—]* ?(?:so |and )?(?:close|shut|kill|end) (?:every (?:one|single one|last one)|all|the lot)(?: of them)?',
    ),
    'close all $<k>',
  ],
  [re('(?:noch ?mal|another|weitere) (?<n>\\p{L}+zig|\\p{L}*hundert\\p{L}*|\\d+) auf (?<s>short|long)'), '$<n> dollar more $<s>'],
  [
    re(
      '(?<x>(?:der |mein |my |the )?\\p{L}+[- ](?:trade|long|short|position)) (?:soll|sollte|should|can|kann|darf) (?:bei|at) (?<p>\\$?\\d(?:[\\d.,]*\\d)?) (?:von (?:selbst|selber|allein)|automatisch|by itself|automatically|on its own) (?:zugehen|schließen|zu|dichtmachen|close|shut|geschlossen werden|be closed)',
    ),
    'close $<x> at $<p>',
  ],
  // "The ether short closed and a long instead, the same size": turned round.
  [
    re(
      '(?<x>(?:den |my |the |mein\\p{L}* )?\\p{L}+) (?<a>short|long) (?:zu|schließen|dicht|raus|weg|closed?|shut),? (?:und |and )?(?:dafür|stattdessen|instead|then|dann) (?:a |einen? |nen )?(?<b>short|long),? (?:gleiche (?:menge|größe)|gleich groß|same (?:size|amount)|genauso (?:viel|groß))',
    ),
    (...found) => {
      const { x, a, b } = named(found) as { x: string; a: string; b: string };
      return a.toLowerCase() === b.toLowerCase() ? found[0]! : `flip ${x} ${a}`;
    },
  ],
  [re('(?:selling|sell) half of everything i(?:[’\\x27]ve| have)? (?:got )?in (?=coins)'), 'sell half of all my '],
  [
    re(
      '(?:the )?(?<x>\\p{L}+[- ](?:short|long|trade|position)(?: position)?) um (?<n>\\d[\\d.,]*|\\p{L}+) (?<u>coins?|stück|shares?|aktien?|dollar|prozent|%) (?:kleiner|verkleinern|reduzieren|runter|kürzen)',
    ),
    'reduziere $<x> um $<n> $<u>',
  ],
  [
    re(
      '(?:i[’\\x27]?d like to |i want to |please )?(?:cap|limit) (?:the |my )?loss(?:es)? on (?<x>(?:my |the )?\\p{L}+(?: (?:trade|long|short))?) (?:at|to) (?<q>an? (?:tenth|fifth|quarter|third|half)|half|\\d+ ?%|\\d+ percent) of (?:what i put in|my (?:margin|stake|money in it))',
    ),
    (...found) => {
      const { x, q } = named(found) as { x: string; q: string },
        share = { tenth: '10%', fifth: '20%', quarter: '25%', half: '50%' }[q.toLowerCase().replace(/^an? /, '')] ?? q;
      return `stop on ${x} at ${share} of my margin`;
    },
  ],
  [
    re(
      '(?<=^(?:hey )?(?:go ahead and )?(?:shut down|close|shut|end|kill) (?:my |the )[^,.;:!?–—\\d]{2,24}?(?:short|long|trade|position)) i[’\\x27]?m .*$',
    ),
    '',
  ],
  [re('go ahead and (?=(?:shut|close|sell|buy|end|kill|cancel))'), ''],
  [re('shut down (?=(?:my|the) )'), 'close '],
  [re('(?:for|pour) me (?:grand|gran|nan|mum|mate|pal)(?=\\s*[.!]*\\s*$)'), ''],
  [re('(?<x>\\p{L}+) (?:sl|stop loss|stop) none(?=\\s*[.!]*\\s*$)'), 'remove stop of $<x>'],
  // "One forty-dollar Nvidia buy": one of them, for forty.
  [
    re(
      '(?:an?|one|eine?n?) (?<n>(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:-\\p{L}+)?|\\d+)[- ]dollar (?<x>[\\p{L}& ]{2,20}?) (?:buy|purchase)',
    ),
    'buy $<n> dollars of $<x>',
  ],
  [re('(?:ein|one) (?:zehntel|tenth) (?=(?:bitcoin|btc|ether|ethereum|eth|solana|sol|bnb|gold|zec|zcash)(?!\\p{L}))'), '0.1 '],
  [
    re(
      '(?<n>two|three|four|five|six|seven|eight|nine|zwei|drei|vier|fünf|sechs|sieben|acht|neun) (?:zehntel|tenths) (?:of an? )?(?=(?:bitcoin|btc|ether|ethereum|eth|solana|sol|bnb|gold|zec|zcash)(?!\\p{L}))',
    ),
    (...found) => `0.${whole(named(found)['n']!)!} `,
  ],
  // "I no longer want to sell Hype at 78": the order that waits for it goes.
  [
    re(
      '(?:i (?:no longer|don[’\\x27]?t) want to (?<w>sell|buy)|ich (?:will|möchte)) (?<x>(?:my |the |mein\\p{L}* )?[^,.;:!?–—\\d]{2,24}?)(?<c>(?<=\\p{L}) coins?)? (?<at>at|for|bei|für) (?<p>\\$?\\d(?:[\\d.,]*\\d)?|[^,.;:!?\\d]{3,30}?)(?: (?:anymore|any more|any longer)| nicht mehr (?<v>verkaufen|kaufen))?(?=\\s*[.!]*$)',
    ),
    (...found) => {
      const { w, x, v } = named(found) as { w?: string; x: string; v?: string };
      return !w && !v
        ? found[0]!
        : `cancel the ${(w ?? v)!.toLowerCase().replace('verkaufen', 'sell').replace('kaufen', 'buy')} order for ${x}`;
    },
  ],
  [
    re(
      '(?<x>\\p{L}+)[- ](?:verkaufs|kauf)preis (?:auf|zu) (?<p>\\d[\\d.,]*) (?:anheben|erhöhen|hochsetzen|senken|runtersetzen|ändern|setzen|verschieben|legen)',
    ),
    'move the $<x> order to $<p>',
  ],
  [re('(?:the |die |meine |my )?(?:münzen|coins?) (?:nicht|not)(?=\\s*[.!]*$)'), ''],
  [re('(?:den |the )?rest (?:so )?(?:lassen|stehen lassen|alone|as is)(?=\\s*[.!]*$)'), ''],
  [re('(?:sell|go) (?<n>\\$?\\d[\\d.,]*|\\p{L}+(?: \\p{L}+)?) short on (?=\\p{L})'), 'short $<n> dollars on '],
  [re('(?:den |meinen )?(?<x>\\p{L}+)-hebel (?:beenden|schließen|zumachen|dichtmachen|auflösen)'), 'close my $<x> trade'],
  [re(',? ?(?:langfristig|long[- ]term|for the long (?:run|term|haul))(?=\\s*[.!]*$)'), ''],
  [
    re(
      `(?:vom|von meinem|aus dem|aus meinem) (?<x>\\p{L}+[- ](?:short|long|trade)) (?<n>${USD}) (?:margin|sicherheit) (?:abheben|abziehen|abzwacken|entnehmen|wegnehmen)`,
    ),
    'take $<n> margin out of $<x>',
  ],
  [
    re(
      '(?:fatten|beef up|boost|bolster|pad|strengthen|top up|increase|raise) (?:the |my )?margin (?:on|of|for|behind) (?<x>[^,.;:!?–—\\d]{2,20}?) by (?<n>\\$?\\d[\\d.,]*|\\p{L}+(?:[- ]\\p{L}+)?)(?: dollars?| bucks)?(?=\\s*[.!]*$)',
    ),
    'add $<n> dollars margin to the $<x> trade',
  ],
  [
    re(
      `(?<x>(?:den |meinen )?\\p{L}+[- ](?:trade|long|short|position)) mit (?<n>${USD}) (?:margin|sicherheit) (?:stützen|absichern|stärken|unterfüttern|polstern)`,
    ),
    'add $<n> margin to $<x>',
  ],
  [re('(?<=(?:if|when|once|wenn) \\p{L}+ )(?:makes|prints|sees|tags) (?=\\$?\\d)'), 'reaches '],
  [
    re(
      '(?:den |die |the |my )?(?<x>\\p{L}+ (?:long|short|trade|position)), (?:book (?:the |my )?(?:profits?|gains?|loss)|mach (?:den|die|das|ihn|sie) (?:bitte )?(?:zu|dicht)|(?:just )?(?:close|kill|end|shut) (?:it|that)(?: down)?)(?: please| bitte)?(?=\\s*[.!]*$)',
    ),
    'close my $<x>',
  ],
  [
    re(
      '(?:bank|cash in|pocket|book) (?<q>half|a third|a quarter|(?:\\d+|ten|twenty|thirty|forty|fifty) ?(?:%|percent)) (?:of |on )?(?=(?:the |my ))',
    ),
    'close $<q> of ',
  ],
  [re('treat me to '), 'buy me '],
  [re('(?<x>[^,.;:!?–—]{2,40}? coins?) (?:to be|should be|are to be|shall be) sold'), 'sell $<x>'],
  [re('(?<=(?:coin|coins) )(?:bit|part|side|portion)(?=\\s*[.!]*$)'), ''],
  [re('take (?<x>(?:the |my )\\p{L}+ (?:trade|long|short|position)) out(?: at (?:the )?market)?(?=\\s*[.!]*$)'), 'close $<x>'],
  [
    re(`(?:cap|limit) (?:what|how much) i (?:can|could|might) lose on (?<x>[^,.;:!?–—\\d]{2,24}?) (?:at|to) (?<n>${USD})`),
    'stop on $<x> at a loss of $<n>',
  ],
  [
    re(
      `(?:beim|bei|auf) (?<x>[^,.;:!?–—\\d]{2,24}?) (?:maximal|höchstens|nicht mehr als|max) (?<n>${USD}) (?:riskieren|verlieren|verlust)`,
    ),
    'stop on $<x> at a loss of $<n>',
  ],
  [
    re(
      `(?:den )?verlust (?:auf|bei) (?<n>\\d+ ?%|\\p{L}+ prozent|\\d+ prozent) (?:vom|von meinem|des) (?:einsatz(?:es)?|margin) (?:begrenzen|deckeln|kappen|limitieren)`,
    ),
    'stop bei $<n> von meiner margin',
  ],
  [re('(?<=(?:long|short|trade|position|wette) )(?:bitte )?(?:abschalten|abstellen|abdrehen|ausschalten)'), 'schließen'],
  // "A 25 percent of margin stop on my BTC long".
  [
    re(
      '(?:kindly |please |bitte |hey )*(?:drop |put |set |stick |pop |give |mach )?(?:an? |nen |einen )?(?<p>\\d[\\d.,]* ?(?:%|percent|prozent)) (?:of (?:my )?|vom |von der )?(?:margin|einsatz)[- ](?<w>stop|stopp|target)(?: loss)? (?:onto|on|for|auf|to|für|bei) (?<x>[^,.;:!?–—\\d]{2,30}?)(?: (?:setzen|legen|machen|please|bitte))?(?=\\s*(?:[.!,;]|$))',
    ),
    '$<w> on $<x> at $<p> of my margin',
  ],
  [
    re(
      '(?:i[’\\x27]?d (?:sleep better|feel better|be happier|like it) if )?(?<x>(?:my |the )?\\p{L}+ (?:trade|long|short|position)) (?:had|has|gets|got|with) an? (?<p>\\d+ ?(?:%|percent)) of margin stop',
    ),
    'stop on $<x> at $<p> of my margin',
  ],
  [re('(?<x>\\p{L}+ (?:long|short|trade)) \\+ ?\\$?(?<n>\\d[\\d.,]*)\\$? margin(?=\\s*[.!]*$)'), 'add $<n> dollars margin to my $<x>'],
  [
    re('(?<=^)(?:my |the )?(?<x>\\p{L}+) (?:long|short|trade) (?:lev|leverage|hebel) (?:auf |to |at )?(?<n>\\d+)x?(?=\\s*[.!]*$)'),
    'set $<x> leverage to $<n>x',
  ],
  [
    re(
      '(?:kursziel|ziel|target) (?:von|bei|of|at) (?:plus|\\+) ?(?<n>\\d[\\d.,]*) (?:dollars?|\\$|bucks)(?: (?:eingetragen|eintragen|gesetzt|setzen)(?: werden)?)?',
    ),
    'ziel bei $<n> dollar gewinn',
  ],
  // "300 dollars of real LTC now and 300 at 38": the second amount is money as well.
  [
    re(
      '(?:please |bitte |mal )?(?:buy|kauf\\p{L}*|get|hol\\p{L}*)(?: me| mir)? (?<n>\\$ ?\\d[\\d.,]*|\\d[\\d.,]* ?(?:dollars?|bucks|usd|\\$)) (?:of |in |an )?(?<x>[^,.;:!?–—\\d]{2,24}?),? (?:now|jetzt|sofort|right now|gleich),? (?:und|and) (?:nochmal |another |again )?(?<m>\\$?\\d[\\d.,]*)(?: ?(?:dollars?|bucks|usd|\\$))?(?: (?:limit|more|mehr|weitere|again))? (?:bei|at|zu) (?<p>\\$?\\d(?:[\\d.,]*\\d)?)(?=\\s*[.!]*$)',
    ),
    (...found) => {
      const { n, x, m, p } = named(found) as { n: string; x: string; m: string; p: string };
      return `buy ${n} of ${x} and buy ${m.replace('$', '')} dollars of ${x} at ${p}`;
    },
  ],
  // "Sell half of my 900 coins now and leave the other 450 at 0.99".
  [
    re(
      '(?:please |and |bitte )?(?:sell|verkauf\\p{L}*|hau) (?<q>half|die hälfte|\\d[\\d.,]*) (?:of|von|off) (?:my|meinen) (?:\\d[\\d.,]* )?(?<x>[^,.;:!?–—\\d]{2,24}? (?:coins?|münzen)),? (?:now|jetzt|right now|sofort) (?:and|und) (?:leave|put|set|park|stick|have|lass|leg|stell)(?: (?:a )?limit(?: order)? for)? (?:the )?(?:other |remaining |rest |restlichen |anderen )?(?<m>\\d[\\d.,]*)(?: (?:more|others?|weitere|up|sitting|waiting|resting|parked|for sale))* (?:at|bei|for|zu) (?<p>\\$?\\d(?:[\\d.,]*\\d)?)(?=\\s*[.!]*$)',
    ),
    'sell $<q> of my $<x> and sell $<m> of my $<x> at $<p>',
  ],
  // What stays as it is, said at the end without a comma: "raus der sol trade bleibt stehn".
  [
    re(
      '(?<=(?:coins?|münzen)(?!\\p{L}).{0,30}?) (?:und |and )?(?:der|the|my|mein) (?:\\p{L}+[- ])?(?:trade|long|short|position) (?:bleibt|stays|remains)(?: (?:stehen|stehn|offen|open|so|unberührt|untouched|put|as is|wie er ist))?(?: gell| ja| bitte| please)?(?=\\s*[.!]*$)',
    ),
    '',
  ],
  [
    re(
      '(?<=(?:trade|long|short|position|verlierer|gewinner)(?!\\p{L}).{0,70}?),? (?:(?:und |and )?(?:die|the|my|meine) (?:\\d+ )?(?:\\p{L}+ )?(?:coins?|münzen) (?:bleiben|bleibt|stay|remain)(?: (?:liegen|da|drin|put|so))?|(?:und )?(?:lassen|lass) (?:sie )?(?:die|meine) (?:\\d+ )?(?:\\p{L}+ )?(?:coins?|münzen) (?:liegen|da|drin|so|in ruhe))(?: gell| ja| bitte| please)?(?=\\s*[.!]*$)',
    ),
    '',
  ],
  [
    re(
      '(?<=^)(?:hey |hi |yo |mate |sound |sure |right |ok )*(?:just|i[’\\x27]?m|im|been|still|waiting|stuck|sitting|standing|finished) (?:[\\p{L}’\\x27]+ ){1,9}?(?:can|could|would) you (?=(?:take|close|sell|buy|cut|put|move|set|bin|shut|drag|trim|halve|cancel)(?!\\p{L}))',
    ),
    '',
  ],
  [re('(?:dollars?|bucks|\\$) (?:of|in|worth of) (?<x>\\p{L}+) grand(?=\\s*[.!]*$)'), 'dollars of $<x> please'],
  [re('gestaffelte[nr]?|staggered'), ''],
  // An order to sell so many at a price sells them.
  [
    re(
      '(?:(?:put|place|enter|leave|set|stick|pop) (?:in |up )?|i(?:[’\\x27]?d| would) like )?(?:a |an )?(?:limit )?sell(?:ing)?(?: limit)? order (?:in |up )?(?:for|on|of) (?<x>(?:my |the )?\\$?\\d[\\d.,]* [^,.;:!?–—]{2,30}?)(?: in)? (?:at|for) (?<p>\\$?\\d[\\d.,]*)(?: dollars?| bucks)?(?=\\s*(?:[.!,;]|$))',
    ),
    'sell $<x> at $<p>',
  ],
  [
    re(
      '(?:(?:leg|stell|setz|gib|platzier|plaziere?|mach)(?:e|en)?(?: sie)?(?: bitte| mir| mal)* )?(?:eine |ne |die |einen |nen )?verkaufs(?:order|auftrag|limit) (?:für|fuer|über|auf|von) (?<x>\\d[\\d.,]* [^,.;:!?–—]{2,30}?) (?:bei|zu|für|auf) (?<p>\\$?\\d[\\d.,]*)(?: dollars?|\\$)?(?: (?:rein|ein|auf))?(?=\\s*(?:[.!,;]|$))',
    ),
    'verkaufe $<x> bei $<p>',
  ],
  [re('(?<=^)(?:ich brauch(?:e)?|i need)(?: the| das| some| etwas)? (?:cash|geld|money|kohle)[,.;:–—]+ (?=\\p{L})'), ''],
  [
    re(
      '(?<=^)(?:my |mein\\p{L}* )?(?:sister|brother|friend|mate|wife|husband|schwester|bruder|kumpel|mann|frau) (?:says|swears by|sagt|schwört auf) (?<x>\\p{L}+),? (?:so |also )?(?:put|stick|chuck|setz|pack|leg) (?<n>[^,.;:!?–—]{2,24}?) (?:on it|in it|into it|drauf|rein)(?=\\s*[.!]*$)',
    ),
    'buy $<n> dollars of $<x>',
  ],
  [
    re(
      '(?:sell|close|dump|cash out) (?:the lot|it all|it|everything) (?:when|once|if) i[’\\x27]?m up (?:by )?(?<n>\\$?\\d[\\d.,]*|\\p{L}+(?:[- ]\\p{L}+)?)(?: dollars?| bucks)?(?=\\s*[.!]*$)',
    ),
    'set a target at $<n> dollars profit',
  ],
  [
    re(
      '(?:alert|tell|ping|warn|notify) me (?:if|when|once) (?:my |the )?(?<x>\\p{L}+)(?: (?:short|long|trade))? (?:gets|comes|is) (?:near|close to) (?:its|the|my) (?:stop|target),? (?:say|so|at|around|about) (?<p>\\$?\\d[\\d.,]*)',
    ),
    'alert me when $<x> reaches $<p>',
  ],
  // Taken back, and said anew with "just".
  [re('(?<=^)[^.!?;]{2,40}?[,;–—-]+ ?(?:nee|nein|ne|no|nah) (?:halt|warte|wart|wait|quatsch),? (?:nur|just|only) '), ''],
  [
    re(
      `(?<=^)[^.!?;]{0,60}(?:margin|sicherheit|collateral)[^.!?;]{0,40}? ?[–—-]+ ?(?:nee|nein|ne|no|nah),? (?:halt|warte|wart|wait|quatsch),? (?:lass|leave) (?:the |den )?\\p{L}+(?: alone| in ruhe| so)? (?:und|and) (?:leg|pack|steck|schieb|put|add|stick) (?<n>${USD}) (?:auf|onto|on|zu|to) (?<y>\\p{L}+)(?: (?:drauf|dazu|rein))?(?=\\s*[.!]*$)`,
    ),
    'add $<n> margin to $<y>',
  ],
  [re('(?<=^)(?<s>short|long) coin (?=\\$?\\d)'), '$<s> Coinbase '],
  [
    re(
      '(?<=^)(?:(?:sure|hey|yeah|right|grand|ok) )*(?:waiting|sitting|standing|stuck) (?:at|in|on) the \\p{L}+,? (?=(?:close|sell|buy|cut|bin|shut)(?!\\p{L}))',
    ),
    '',
  ],
  [
    re(
      'close all (?:(?:two|three|four|five|six|\\d) )?(?:open |of my |my )*(?:trades|positions) (?:by|in) half(?: right now| now)?(?: grand| cheers)?',
    ),
    'close half of all trades',
  ],
  [re('(?<=(?:sell|sold|dump|close) [^.;:!?]{2,40} and )move the proceeds'), 'put the proceeds'],
  [re('not arsed(?: \\p{L}+){0,3}(?=\\s*[.!]*$)'), ''],
  // The word "trade" between a market and "completely" is the thing, and not the deed.
  [re('(?<=(?:my|the) \\p{L}+ )trade (?:completely|fully|entirely)(?= (?:and|then))'), 'position'],
  [re('(?<=and )roll the (?=proceeds)'), 'put the '],
  [
    re('(?:and|und) (?:then )?(?:roll|put|move|throw|stick) (?:it|that|the lot) into (?:a |an |my )?(?<x>\\p{L}+) (?<s>long|short)'),
    'and put the proceeds into a new $<x> $<s>',
  ],
  [
    re(
      'margin (?:in|into|auf|zu|to) (?<x>(?:den|the|my|meinen) (?:\\p{L}+[- ])?(?:trade|long|short|position)),? (?<n>\\$?\\d[\\d.,]*|\\p{L}+) (?:dollars?|bucks|\\$)',
    ),
    'add $<n> dollars margin to $<x>',
  ],
  [re('(?<x>\\p{L}+), (?:eins|one|einen), (?:just|only|nur) (?:one|einen?|eine) (?<u>coins?|münze|share|aktie)'), 'one $<x> $<u>'],
  [
    re(
      `(?:nimm|zieh|hol|take|pull|move|shift|get|schieb|yank) (?<n>${USD}) (?:of )?(?:margin|collateral|sicherheit|einsatz) (?:raus )?(?:aus|vom|von|from|out of|off) (?<x>[^,.;:!?–—\\d]{2,30}?)(?: (?:raus|heraus|weg|out|ab))?,? (?:and|und|then|dann) (?:pack|leg|steck|schieb|put|add|stick|move|throw|chuck|gib) \\$?(?<m>\\d[\\d.,]*)(?: ?(?:dollars?|bucks|\\$))? (?:auf|in|zu|to|on|onto|into|behind|bei) (?<y>[^,.;:!?–—\\d]{2,30}?)(?: (?:drauf|rein|dazu))?(?: (?:cheers|please|bitte|thanks|danke))?(?=\\s*(?:[.,;:!?–—]|$))`,
    ),
    'take $<n> margin out of $<x> and add $<m> dollars margin to $<y>',
  ],
];
