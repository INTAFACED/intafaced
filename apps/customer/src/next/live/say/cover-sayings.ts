/**
 * More ways of saying a plain thing, each put in the words that `cover.ts` knows. The rule for a line in here: it means that one thing about somebody's own
 * trades wherever it is said, and what it holds (a market, an amount, a price) stays in the sentence as it was. Read before `cover-tidy.ts`.
 */
import { patterned } from './patterns';
const B = '(?<![\\p{L}\\d])',
  E = '(?![\\p{L}\\d])';
/** Whole words only. A saying that ends in a space or looks at what comes behind it ends by itself. */
const re = (body: string): RegExp => patterned(`${B}(?:${body})${/(?:\(\?=.*\)| )$/.test(body) ? '' : E}`, 'giu');
/** Some words of the same part of the sentence, with "and" and without. */
const some = (most: number): string => `(?:(?! and | und |, )[^,.;:]){2,${most}}?`,
  list = (most: number): string => `[^,.;:!?]{2,${most}}?`,
  START =
    '(?:(?<=^|[,.;:!?–—]\\s*|\\p{L}: ?)|(?<=(?:^|[.!?]\\s*)(?:ok|okay|so|right|please|bitte|also|and|und|now|jetzt|well|look|alright|alles klar)[ ,]+))',
  /** A figure in digits or in words, with its unit. */
  MONEY = '(?:\\$ ?\\d[\\d.,]*k?|(?:\\d[\\d.,]*|\\p{L}+) ?(?:dollars?|bucks|usd|quid|\\$))',
  DONE_EN = '(?:closed|ended|shut|wound up|finished|gone|flattened)',
  DONE_DE = '(?:closed|geschlossen|zugemacht|beendet|aufgelöst|glattgestellt|dichtgemacht)';
const DIGIT: Readonly<Record<string, string>> = { null: '0', zero: '0', eins: '1', one: '1', zwei: '2', two: '2', drei: '3', three: '3', vier: '4', four: '4', fünf: '5', fuenf: '5', five: '5', sechs: '6', six: '6', sieben: '7', seven: '7', acht: '8', eight: '8', neun: '9', nine: '9' }; // prettier-ignore
const digits = Object.keys(DIGIT).join('|');

type To = string | ((...found: string[]) => string);
export const MORE_SAYINGS: readonly (readonly [RegExp, To])[] = [
  // Figures in words: "null Komma eins", "a couple of shares".
  [
    re(`(?:null|zero|nought|oh)? ?(?:komma|point) (?<n>(?:${digits})(?: (?:${digits}))*)(?! ?(?:\\p{L}+zig|ty|hundred|hundert|dollars?))`),
    (all, n) => (/^(?:null|zero|nought|oh)/i.test(all) ? `0.${n!.toLowerCase().split(' ').map((d) => DIGIT[d]).join('')}` : all), // prettier-ignore
  ],
  [re('a couple(?: of)? (?=(?:\\p{L}+ )?(?:shares|coins|units|barrels|ounces))'), 'two '],
  [
    re(
      '(?<=(?:buy|get|kauf|kaufe|hol|hole|besorg) )(?:(?:mir|me) )?(?:a|an|one|ein|eine|einen) (?=(?:share|aktie|coin|barrel|ounce|unze)(?!\\p{L}))',
    ),
    '1 ',
  ],
  // What stands beside a wish and asks for nothing.
  [
    re(
      "(?:und |and )?(?:und |and )?(?:ab damit|ab dafür|fertig|gut is(?:t|s)?|off (?:it goes|we go)|away we go|let it rip|los geht[’']?s)(?=[.,!]|$)",
    ),
    '',
  ],
  [
    re(
      ',? ?(?:is that (?:ok|okay|possible|doable)|can that be done|can we do that|can you do that|passt das|klappt das|machst du das)(?= ?\\?| ?$)',
    ),
    '',
  ],
  [re('for my (?:own )?(?:account|portfolio|depot)|für mein(?:e|en)? (?:depot|konto|portfolio)|in mein(?:em|en)? (?:depot|portfolio)'), ''],
  [
    re(
      ",? ?(?:ich |i[’']?(?: a)?m )(?:warte|wart|waiting)(?: doch| jetzt| now)? (?:nicht|not|nimmer|no longer)(?: mehr| länger| any ?more)?(?: darauf| drauf| for it| on it| for that)?(?=[.,!]|$)",
    ),
    '',
  ],
  [
    re(
      ",? ?(?:and )?(?:i(?:['’]?d| would) (?:rather|prefer to) (?:hang on to|hold on to|keep|hold) (?:all(?: of)? (?:them|it|\\p{L}+|\\d+)|them|it|my coins|the coins))(?=[.,!]|$)",
    ),
    '',
  ],
  [
    re(
      '(?<=(?:schließen|schliessen|beenden|verkaufen|zumachen|raus|weg|zu|auflösen)[^.]{0,3}),? ?(?:ich )?(?:will|möchte|mag)(?: ich)? (?:da |dort |in dem |darin )?(?:nichts|nix|kein geld)(?: mehr)?(?: drin| drinnen)?(?: haben)?(?=[.,!]|$)',
    ),
    '',
  ],
  [
    re(
      ",? ?(?:i want|i[’']?d like|ich will|ich möchte) (?:it |that |das |es )?(?:all |alles )?(?:as|in|back in|als|in) (?:cash|bargeld|bar)(?: haben)?(?=[.,!]|$)",
    ),
    '',
  ],
  [
    re("(?:dann|da) (?:wäre|waere|ist|hätten wir|gibt es) (?:da )?(?:noch|auch noch)|(?:then|and) there(?:[’']?s| is) (?:still |also )?"),
    '',
  ],
  [
    re(
      "(?:wäre|waere|wär) (?:super|toll|klasse|nett|schön|prima|gut|cool|lieb),? wenn (?:du|sie|ihr|wir)|(?:would be|it[’']?d be|it would be) (?:great|nice|good|lovely|cool) if (?:you|we)(?: could| can)?",
    ),
    'bitte',
  ],
  [
    re('(?:is there )?(?:any|a) (?:chance|way) (?:of |to get |to have |you could |i could get |i can get )(?=\\p{L}|\\d|\\$)'),
    'please put ',
  ],
  [
    re(
      '(?:can|could) you (?:sort it|make it|see to it|arrange it|set it up) so (?:that )?|(?:make sure|see to it|sorg dafür|sieh zu|schau|schau zu|guck),? (?:that |dass )(?=\\p{L})',
    ),
    '',
  ],
  [re('altogether|vollends|flat out|once and for all|ein für alle ?mal|ersatzlos|restlos|sang- und klanglos'), ''],
  [re('(?<=\\d )(?:even|flat|dead|on the dot|on the nose|on the button|glatt|rund|genau|exakt)(?! (?:more|less|if|though))'), ''],
  [re('(?:a|one) single|ein(?:e|en)? einzige[rsn]?'), 'one'],
  [
    re(
      '(?:has|have|hat|haben) (?:had |run |seine[nr]? |ihre[nr]? )(?:its|their|chance|course|day|run)(?: (?:chance|course|day|time|run|gehabt))?',
    ),
    '',
  ],
  [re('say,? (?=(?:about |around )?(?:\\$ ?\\d|\\d[\\d.,]* ?(?:dollars?|bucks)|(?:\\p{L}+ ){1,6}?(?:dollars?|bucks)(?!\\p{L})))'), ''],
  [re('three times over|dreimal so viel hebel'), '3x'],
  [re('two times over'), '2x'],
  [
    re(
      "(?:i[’']?m |im )?(?:up for|after|in the market for|on the lookout for|looking for|keen on (?:getting |having |buying )?|interested in(?: buying| getting)?)(?= (?:some|a bit|a little|a few|\\$ ?\\d|\\d[\\d.,]*(?![\\d.,]* ?(?:r|x|%|percent|times)(?!\\p{L}))(?![\\d.,])))",
    ),
    'buy',
  ],
  [re("i(?:[’']?d| would)? (?:fancy|fancied) (?:some |a bit of |a little )?(?:exposure|a position|a trade) (?:to|in|on)"), 'put'],
  [re('on balance|all in all|on the whole|by and large|unterm strich|im großen und ganzen|alles in allem'), ''],
  [
    re(
      "(?:hebel|leverage) (?<x>(?:beim|bei|auf|vom|on|of|for) (?:dem |the |my |meinem )?\\p{L}+(?: (?:trade|long|short))?)[:,]? (?:ich (?:möchte|will|hätte|mag)(?: gern)?|i(?:[’']?d like| want)|make|mach|setz)? ?(?:ihn |it |that |den )?(?:auf|bei|at|to) (?<n>\\d+(?:[.,]\\d+)?|\\p{L}+)(?: haben)?(?=[.,!]|$)",
    ),
    'change the leverage $<x> to $<n> times',
  ],
  [
    re(
      '(?:sollte|falls|should) (?<x>(?:der |die |das |the )?[^,.;:]{2,24}?) (?:auf|bis auf|to|down to|back to) (?<n>[\\d.,]*\\d) (?:nachgeben|zurückkommen|zurückfallen|abrutschen|absacken|sinken|fallen|kommen|runterkommen|come back|slip|drop back|ease)',
    ),
    'wenn $<x> auf $<n> fällt',
  ],
  [
    re(
      "(?:bin ich|i[’']?m|geh ich|gehe ich|steig ich|steige ich) (?:dann )?(?<n>mit [^,.;:]{2,30}?) (?<d>long|short) (?:dabei|drin|mit dabei|unterwegs)",
    ),
    '$<d> $<n>',
  ],
  [
    re(
      "(?:ich (?:hätte gerne?|möchte gerne?|möchte|will|nehme|brauche)|i(?:[’']?d like| want| need)) (?:ein paar |some )?(?:anteile|anteilscheine|aktien|shares|stock) (?:an|von|der|am|in|of) (?=\\p{L})",
    ),
    'kaufe ',
  ],
  [
    re(
      '(?:beim|bei|auf|on) (?<x>(?:the |my |dem |meinem )?\\p{L}+(?: (?:trade|short|long))?) nicht mehr als (?<n>\\d[\\d.,]* ?(?:dollar|usd|\\$)|\\p{L}+ dollar) (?:verlust|minus|miese)(?: machen| haben)?',
    ),
    'stopp bei $<x> wenn ich $<n> verliere',
  ],
  [
    re(
      `(?<n>${MONEY}) (?:margin|sicherheit|einsatz) (?:beim|bei|auf|für|zum) (?<x>(?:dem |den |meinem )?\\p{L}+(?: (?:trade|short|long))?) (?:hinterlegen|nachlegen|einzahlen|zufügen|hinzufügen|dazugeben|nachschießen|drauflegen)`,
    ),
    'add $<n> margin to $<x>',
  ],
  [re('(?<=coins? )(?:for|in|on|as) spot'), ''],
  [re('(?<!\\d )(?:anteile|anteilscheine) (?:an|am) (?=\\p{L})'), ''],
  [
    re(
      '(?<!turn (?:it|that|this|them) )(?:around|roughly|somewhere around|so um die|um die|circa|ungefähr|etwa) (?=(?:\\$ ?\\d|\\d[\\d.,]* ?(?:dollars?|bucks|\\$)|(?:\\p{L}+ ){0,5}(?:dollars?|bucks)(?!\\p{L})))',
    ),
    '',
  ],
  [re('(?<=auf \\d[\\d.,]* )(?:geändert|angepasst|verschoben|gesetzt|gelegt|abgeändert) werden'), ''],
  [re('order (?:that )?i (?:had|have|put in|placed|left|made)(?: in| there)? (?:for|to) (?<d>sell|buy)(?:ing)?'), '$<d> order for'],
  [
    re(
      '(?:höchstens |maximal |at most |no more than )?(?<n>(?:\\$ ?)?\\d[\\d.,]* ?(?:dollar|usd|\\$)?) (?:auf|on) (?:einen|nen|a|an) (?<d>short|long) (?:bei|auf|in|on) (?<x>\\p{L}+) (?:riskieren|zu riskieren|risk)',
    ),
    '$<d> $<x> mit risiko $<n>',
  ],
  [
    re(
      '(?<a>\\d[\\d.,]*|one|two|three|four|five|six|seven|eight|nine|ten|ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn) (?:von|of) (?:meinen|my|the|den) (?:\\d[\\d.,]*|\\p{L}+(?:zehn|zig|teen|ty|elf|zwölf)|ten|eleven|twelve) (?=\\p{L}+ (?:coins?|münzen)|spot|\\p{L}+[- ]coins?)',
    ),
    '$<a> ',
  ],
  [re('dreh(?:e|en)?(?: sie)?(?: bitte| mir| mal)* (?=(?:die|den|meine|meinen|the|my) (?:leverage|hebel))'), 'ändere '],
  [
    re(
      '(?<w>stopp?|stop loss|sl|ziel|target|take profit) (?<p>bei|at|auf) (?<n>\\d[\\d.,]*) (?:auf|on|für|for|beim|bei) (?<x>(?:the |my |den |dem |meinem? |meinen )?\\p{L}+)(?= ?[–—,;-])',
    ),
    '$<w> bei $<x> $<p> $<n>',
  ],
  [
    re(
      "(?:whatever|everything|anything|alles,? was)(?:[’']s| is| are)? (?=(?:currently |right now |gerade )?(?:showing|sitting|making|running|winning|losing|in profit|in the green|in the red|green|red))",
    ),
    'all trades ',
  ],
  [
    re(
      '(?<=(?:verlust|minus) )(?:zusammenkommen|zusammenkommt|rauskommen|rauskommt|zustande kommen|zustande kommt|anfallen|anfällt|auflaufen|aufläuft|entstehen|entsteht|dabei rauskommt)',
    ),
    '',
  ],
  [
    re(
      'margin (?:on|for|bei|beim|auf|für) (?<x>(?:the |my |den |dem |meinem? )?\\p{L}+(?: (?:trade|short|long))?)[,:] (?=(?:\\$ ?)?\\d|\\p{L}+ (?:dollars?|bucks))',
    ),
    'add margin to $<x> ',
  ],
  [/^für (?=[^.?!]*(?:coins?|münzen|dollars?|aktien?)[^.?!]*,? (?:geht (?:das|des)|würde das gehen) ?\??$)/iu, 'kauf für '],
  [re(',? ?(?:geht das|geht des|würde das gehen)(?= ?\\?| ?$)'), ''],
  [
    re(
      '(?<=(?:nein|no|nee?|sorry|wait|warte|actually|quatsch|lieber),? (?:doch |lieber |rather |make it )*)(?:das doppelte|doppelt so viel|twice (?:that|as much)|double(?: that)?)(?! ?(?:hebel|leverage|x))',
    ),
    'double',
  ],
  [re('verkaufs?[- ]?order auf '), 'verkaufsorder auf '],
  [
    re(
      `(?:bring|take|get|cut|shrink|trim) (?<x>(?:the|my) (?:\\p{L}+ ){1,2}(?:short|long|trade|position|bet)) (?:down |back ){1,2}to (?=(?:\\$ ?)?\\d[\\d.,]* (?:coins?|shares?|units?|barrels?|ounces?|dollars?)|\\p{L}+(?: \\p{L}+)? (?:coins?|shares?|units?|barrels?|ounces?|dollars?))`,
    ),
    'reduce $<x> to ',
  ],
  [
    re(
      '(?:den|die|das|meinen?) (?<d>short|long|trade)(?: position)? (?:auf|bei|in) (?<x>\\p{L}+) (?=(?:(?:bitte|jetzt|heute|noch|gleich|komplett|ganz) )*(?:schließen|schliessen|beenden|zumachen|auflösen|glattstellen|dichtmachen))',
    ),
    'den $<x> $<d> ',
  ],
  [
    re(
      '(?:cancel|scrap|forget|drop|kill|vergiss|storniere?) (?:that|this|die|das) (?=(?:\\p{L}+ ){0,2}(?:order|orders|offer|bid|auftrag)(?!\\p{L}))',
    ),
    'cancel the ',
  ],
  [re('ich bräuchte'), 'ich brauche'],
  [re(',? ?(?:größenordnung|in der größenordnung von|so in der größenordnung|to the tune of|in the region of)'), ' für'],
  [
    re(
      '(?:runde|glatte|a round|a nice round|a cool) (?=\\$|\\d|(?:ein)?hundert|zwei|drei|vier|fünf|sechs|sieben|acht|neun|tausend|(?:one |two |three |four |five )?hundred|a hundred|\\p{L}+zig|\\p{L}+ty)',
    ),
    '',
  ],
  [
    re(
      '(?:es (?:wird|ist) (?:langsam |höchste )?zeit,? )?(?<x>(?:bei|beim|mit) (?:dem |der |meinem )?\\p{L}+(?: (?:trade|short|long))?) (?:feierabend|schluss|ende) (?:zu machen|machen)',
    ),
    'schließ $<x>',
  ],
  [re('(?:und zwar )?mit (?:der|dem) (?:ganzen|gesamten|kompletten) (?:position|trade|bestand)(?=[.,!]|$)'), 'komplett'],
  [
    re(
      '(?:können|kann|dürfen|darf|sollen|soll) (?:komplett |alle |ganz |wieder |jetzt )*(?:zurück )?(?:in|zu) (?:dollar|cash|bargeld)(?= ?[.,!]| ?$)',
    ),
    'verkaufen',
  ],
  [re('nachträglich|im nachhinein|noch nachträglich'), ''],
  [
    re(
      `${START}(?<x>${list(44)}) (?:kann|können|darf|dürfen|sollen|soll) (?:now|jetzt|today|heute|please|bitte|dann) (?:closed|geschlossen|zugemacht) werden`,
    ),
    'schliess $<x>',
  ],
  [
    re(
      '(?:while|solange|as long as) (?:the price is where it is|it is where it is|der (?:preis|kurs) (?:so|da|dort) (?:ist|steht)(?: wo er (?:ist|steht))?)',
    ),
    '',
  ],
  [re("i(?:[’']?m| am) (?:ready|happy|glad) to be (?:done|finished|through) with"), 'close'],
  [
    re(
      '(?:fix|set|arrange) (?<x>(?:the|my) \\p{L}+(?: (?:trade|long|short))?) so (?:that )?it (?:gets out|closes|sells|exits)(?: itself)? at',
    ),
    'get me out of $<x> at',
  ],
  [re('(?:if|when) it turns(?: around| against me| on me)?|wenn (?:es|er|sie) dreht|falls (?:es|er|sie) dreht'), ''],
  [
    re(
      '(?:klingel|klingle|läut|ruf|ping)(?:e)?(?: mich| mir)?(?: bitte| mal| kurz)* (?:durch|an)(?=,? wenn)|(?:ping|buzz|ring|text) me (?=when|if|once)',
    ),
    'sag bescheid ',
  ],
  [
    re(
      '(?<=(?:raus|zu|weg|schließen|out|off|close[^.]*),? )(?:und |and )?(?:secure|lock in|bank|sichere?|mitnehmen) (?:the|my|den|die|das) (?:profits?|gains?|gewinne?)(?=[.,!]|$)',
    ),
    '',
  ],
  [re('(?:darf|kann|can|may) (?:weiter ?)?(?:laufen|run),? (?:aber|but) (?=(?:mit|with) (?:einem|a) )'), ''],
  [re('(?:using|with|mit) (?<n>\\$ ?\\d[\\d.,]*) (?:of|from) my own (?:funds|money|cash|pocket)'), 'with $<n> margin'],
  // "With eighty dollars down": what they put down themselves.
  [re(`(?:with|putting|mit) (?<n>${MONEY}) down(?=[,.;!?]|$| (?:at|on|and|stop|stopp) )`), 'with $<n> margin'],
  // "Wenn 30 Prozent davon weg sind", "bei minus 15 Prozent auf den Einsatz aussteigen": of what they put in.
  [
    re(
      '(?<=(?:eigene\\p{L}* geld|einsatz|margin|own money|stake|of my own|of mine).*)(?:(?:der |the |ein(?:en)? )?(?:stopp?|sl) (?:soll |should )?(?:greifen |kommen |ziehen |trigger |hit )?)?(?:wenn|falls|sobald|if|when|once) (?<n>\\d+) ?(?:%|percent|prozent) (?:davon|of (?:it|that)) (?:weg|futsch|verloren|gone|lost)(?: (?:sind|ist|is|are))?',
    ),
    'stop $<n> prozent vom einsatz',
  ],
  [
    re(
      '(?:bei |at )?(?:minus|-) ?(?<n>\\d+) ?(?:%|percent|prozent) (?:auf|vom|von|of|on) (?:(?:den|dem|meinen|meinem|my|the) )?(?:einsatz|stake|margin|marge)(?: (?:aussteigen|raus|schließen|zumachen|verkaufen|get (?:me )?out|out|close|sell))?',
    ),
    'stop $<n> prozent vom einsatz',
  ],
  [
    re(
      `mach(?:e|en)?(?: sie)?(?: bitte| mir| mal)* (?<x>(?:den|die|das|meinen?|mein|alle) ${list(44)}) zu(?: please| bitte| now| jetzt| danke| thanks)*(?=[.,!]|$)`,
    ),
    'schließ $<x>',
  ],
  [re('(?<=(?:buy|sell) order(?: for| on)? \\p{L}{2,20} )(?:cheaper|cheap|lower|low|higher|billiger|günstiger)'), ''],
  [
    re('(?:ein|einen|a|my|mein) (?:kleine[rsn]?|small|little|tiny|cheeky) (?:einsatz|wette|bet|punt|wager|stake|flutter) (?=(?:auf|on) )'),
    'setz ',
  ],
  [
    re(
      '(?:could|can|may|might) i (?:please |just )?(?:pick up|get|grab|buy|have) (?=(?:\\$ ?)?\\d|(?:\\p{L}+ ){1,5}(?:dollars?|bucks|shares?|coins?))',
    ),
    'buy ',
  ],
  [
    re(
      "(?:ich (?:will|möchte|mag) (?:dabei |da )?(?:höchstens|maximal|nicht mehr als|nur)|i (?:only )?(?:want|am willing|[’']?m willing) to (?:lose|risk)(?: at most| no more than| max| only)?|i don[’']?t want to lose more than) (?<n>\\$? ?\\d[\\d.,]* ?(?:dollars?|bucks|\\$|usd)?)(?: (?:verlieren|riskieren|dabei verlieren))?(?=[,.:;])",
    ),
    'risk $<n>',
  ],
  // "Einsatz 90, Hebel 5": what goes in of their own, in dollars.
  [
    re(
      '(?:einsatz|stake|wager):? \\$? ?(?<n>\\d[\\d.,]*)(?: ?(?:dollars?|bucks|\\$))?(?=,? (?:und |and |bei |mit |at |with )*(?:hebel|leverage) )',
    ),
    '$<n> dollars margin',
  ],
  // With a leverage anywhere it is what goes in of their own, and the trade is that much bigger.
  [
    re('(?:einsatz|stake|wager):? (?:von |of )?\\$? ?(?<n>\\d[\\d.,]*\\d|\\d)(?: ?(?:dollars?|bucks|\\$))?(?!\\d| ?(?:%|prozent|percent))'),
    (all, n, _at, line) =>
      /(?<!\p{L})(?:hebel|leverage|gehebelt|\p{L}*fach\p{L}*)(?!\p{L})|\d ?x(?!\p{L})/iu.test(line!)
        ? `mit ${n!} dollars margin`
        : /\$|dollar|buck/i.test(all!)
          ? `für ${n!} dollars`
          : `für ${n!}`,
  ],
  [re('soll (?:schluss|ende|feierabend) sein'), 'raus'],
  // "Six dollars are enough for me."
  [
    re(
      `,? ?(?:die |the )?${MONEY} (?:gewinn |plus |profit )?(?:reicht|reichen|genügt|genügen|is enough|are enough|is plenty|will do)(?: mir| for me)?(?=[.!]|$)`,
    ),
    '',
  ],
  [re('(?:ein|eine|einen) ganze[rsn]? (?=\\p{L})'), '1 '],
  [re('(?<=\\p{L}, )(?:ein|eine|einen) (?:ganze[rsn]?|volle[rsn]?)(?=\\s*(?:[,.]|$))'), '1 coin'],
  [re('(?:down |up )?a notch,? (?:to )?(?=(?:\\$ ?)?\\p{L}|\\d)'), 'to '],
  [
    re('order (?<x>[^,.;:!?]{0,25}?) ?(?:nimmst|nimm|nehmen|nehme) (?:du |sie |ich )?(?:mir |bitte )*(?:wieder )?raus'),
    'order $<x> stornieren',
  ],
  [re('halve (?<a>[^,.;]{2,30}?) auf (?=mein|dem|den|der)'), 'halve $<a> bei '],
  [re('(?<x>coins) and (?:the |my )?(?:leveraged )?(?<y>long|short|trade) alike'), 'the trade and the coins'],
  [re('ich mach(?:e)? (?:jetzt )?(?:erst ?mal |dann )*feierabend'), ''],
  [re('back(?:ing)? (?:a |an )?(?:rise|rally|gain|climb) in'), 'long'],
  [re('back(?:ing)? (?:a |an )?(?:fall|drop|decline) in'), 'short'],
  ...Object.entries({
    zweier: 2,
    dreier: 3,
    vierer: 4,
    fünfer: 5,
    sechser: 6,
    siebener: 7,
    achter: 8,
    neuner: 9,
    zehner: 10,
    zwanziger: 20,
    fünfundzwanziger: 25,
    fünfziger: 50,
  }).map(([w, n]): [RegExp, string] => [re(`${w}[- ]?hebel`), `${n}x hebel`]),
  [re('(?:the )?profits? taken at'), 'target'],
  [re('(?:looking for|aiming for|going for|i want|ziel sind|ziel ist) (?:an? )?(?=\\d[\\d.,]* ?r(?!\\p{L}))'), 'target '],
  [re('(?<w>raus|out|exit) (?<p>bei|at) (?<a>[\\d.,]*\\d) (?:oder|or) (?:bei |at )?(?<b>[\\d.,]*\\d)'), '$<w> $<p> $<a>, $<p> $<b> too'],
  [re('yolo (?=\\$|\\d)'), 'put '],
  [re('(?:nen |einen |a |an )?(?:fuffi|fuffziger|fünfziger)'), '50 dollar'],
  [
    re(
      "(?<=[.,;!] ?)(?:um|at) \\d{1,2}(?::\\d\\d)?(?: uhr| am| pm)? (?:schau|guck|check|melde|sehe|i[’']?ll (?:check|look|be back)|bin)[^.;,]{0,40}(?=[.!]|$)",
    ),
    '',
  ],
  [re('^bei (?<n>\\d[\\d.,]*) (?<x>\\p{L}+) (?<d>shorten|longen|kaufen|short|long)'), '$<x> bei $<n> $<d>'],
  // "…, no just the Dogecoin."
  [re('(?<=(?:no|nah|nope|nein|nee|actually|wait|sorry),? )just (?:the |do |get )*(?=\\p{L}+(?: one| coins?| trade)?[.!]?$)'), 'only '],
  // More deeds.
  [re('(?:heading|going|pointing|moving) (?:south|downhill|lower)|im sinkflug'), 'going down'],
  [re('(?:heading|going|pointing|moving) (?:north|uphill|higher)'), 'going up'],
  [re('auf (?:einen )?kurs(?:gewinne?|anstieg|steigerung)'), 'long'],
  [re('auf (?:einen )?kurs(?:verluste?|rückgang|rutsch|sturz)'), 'short'],
  [
    re(
      `(?:not |nicht |no longer )(?:so )?(?:keen|happy|comfortable|sure|scharf) (?:on|about|with|darauf,?) (?:being|holding|having|staying|sitting) (?<x>(?:long|short) (?:on |in )?\\p{L}+(?: \\p{L}+)?)(?: position)? any ?more`,
    ),
    'close my $<x>',
  ],
  [
    re(`(?:i )?(?:don['’]?t|do not) want to (?:be|stay|remain) (?<x>(?:long|short) (?:on |in )?\\p{L}+(?: \\p{L}+)?) any ?more`),
    'close my $<x>',
  ],
  [
    re(
      `(?:happy|glad|ready|fine|content|okay|ok) (?:for|with) (?<x>(?:the|my|that) ${list(40)}) (?:to go|to be (?:closed|sold|shut)|going)(?: now| today)?`,
    ),
    'close $<x>',
  ],
  [re(`(?:i want to |i['’]?d like to |let['’]?s )?(?:be|get) out of (?=(?:the|my|that) \\p{L})`), 'close '],
  [
    re(
      `(?:lose|drop|bin|scrap|kill|bag) (?=(?:the|my) (?:\\p{L}+[ ,]+(?:and |und )?){1,5}(?:shorts?|longs?|trades?|positions?)(?!\\p{L}))`,
    ),
    'close ',
  ],
  [
    re(`(?:finish|wrap up|end|conclude|terminate) (?=(?:the|my|that|this) (?:\\p{L}+ ){0,3}(?:short|long|trade|position|bet)(?!\\p{L}))`),
    'close ',
  ],
  [re(`(?:take|pull|get) (?:all )?(?:my|the|all my) (?:money|cash|funds|stake) (?:back )?out of`), 'close'],
  [
    re(
      'take profits? (?:on|bei|beim|in) (?<x>(?:the |my |meinem |dem )?\\p{L}+(?: (?:long|short|trade))?),? (?:alles|all of it|everything|komplett|the lot|the whole lot|the whole thing|ganz)',
    ),
    'close $<x>',
  ],
  [re('ausbuchen|abschließen|abschliessen|zum abschluss bringen|zu ende bringen'), 'schließen'],
  [re(`(?<x>(?:den|die|das|meinen?|mein) ${some(34)}) (?:tüten|packen|sacken) wir(?: jetzt| mal| dann)? ein`), 'schließ $<x>'],
  [re('kann(?:st du)? (?=[^.,;:]{2,40} (?:runter|weg|raus|zu|dicht)(?:[.,!]|$))'), ''],
  [
    re('(?:is|are) to be (?:halved|cut in half)|(?:should|can|could|may) be (?:halved|cut in half)|sind zu halbieren|ist zu halbieren'),
    'halbieren',
  ],
  [
    re(`(?:can|could|may|should) (?<x>(?:the|my|that) ${some(34)}) (?:be given|get|have) (?<y>an? (?:stop(?: loss)?|target|take profit))`),
    'put $<y> on $<x>',
  ],
  [
    re('let (?<x>(?:the |my )?\\p{L}+(?: (?:long|short|trade))?) (?:run|ride|go on),? (?:but|and|just) (?=(?:put|set|stick|add|give))'),
    'for $<x> ',
  ],
  [
    re(
      `(?:(?:i(?:['’]?ve| have)? changed my|having changed my|i['’]?ve had a change of) (?:view|mind|opinion|tune|heart) (?:on|about) )(?<x>(?:the |my )?[^,.;:]{2,24}),? (?:so )?(?:put|make|get|turn) (?:me|it) (?<d>long|short)(?: instead| now| please)*`,
    ),
    'flip $<x> to $<d>',
  ],
  [re(`(?:switch|swap|turn|change|flip) (?<x>(?:the|my) ${some(24)}) over (?:to|into) (?:a |an )?(?<d>long|short)`), 'flip $<x> to $<d>'],
  [re(`(?:turn|convert|change|make) (?<n>${MONEY}) (?:into|to) (?:some )?(?=\\p{L})`), 'buy $<n> of '],
  [
    re(
      `(?:ich hab(?:e)?|i(?:['’]?ve)?(?: got| have)?|there(?:['’]?s| is|['’]?re)|da sind) (?:noch |still |another )?(?<n>${MONEY}) (?:übrig|left(?: over)?|spare|to spare|rumliegen|rumliegend|lying around|sitting around|frei|free),? ?(?:und |and |so )?(?:pack|steck|put|stick|tu|leg|hau|schieb|drop|move)(?:e|en)? (?:die|das|es|it|them|that|those)(?: bitte| please| mal| all)? (?=in |into |on |auf )`,
    ),
    'steck $<n> ',
  ],
  [
    re(
      `(?:und |and )?(?:von|aus|mit) (?:der kohle|der knete|dem geld|dem erlös|dem gegenwert|dem ertrag)(?: dann| danach| gleich| direkt)* (?<x>[^,.;:\\d$]{2,40}?)(?: (?:kaufen|holen|nehmen|anschaffen|rein|besorgen|erwerben))?(?=[,.;!?]|$)`,
    ),
    'und das geld in $<x> stecken',
  ],
  [
    re(
      '(?:und |and )?vo[nm] (?:gegenwert|erlös|geld|ertrag) (?<x>[^,.;:\\d$]{2,40}?) (?:kaufen|holen|nehmen|anschaffen|besorgen|erwerben)(?=[,.;!?]|$)',
    ),
    'und das geld in $<x> stecken',
  ],
  [
    re('(?:and |und )?(?:then |dann )?buy (?<x>[^,.;:\\d$]{2,40}?) (?:davon|damit|from that|with it|with that|out of that)(?=[,.;!?]|$)'),
    'and put the proceeds into $<x>',
  ],
  [re('beides (?:bitte )?(?=[^.]*(?:trade|position)[^.]*(?:münzen|coins))'), ''],
  [re(`cash(?:es)? out (?:if|when|once) it (?:gets to|hits|reaches|goes to|touches)`), 'close at'],
  [re('(?:the |my )?(?<x>\\p{L}+(?: one)?) close at(?= (?:\\d|\\p{L}))'), 'close $<x> at'],
  // Orders that wait.
  [
    re(
      '(?:the|my|that|this|meine?|der|die|das|den) (?:(?:standing|resting|waiting|open|pending|existing|current|bestehende[nrs]?|offene[nrs]?|wartende[nrs]?) )?(?:offer|instruction|order|bid|request|auftrag|order|angebot|gebot) to (?<d>sell|buy) (?:my |the |some |more )?(?<x>\\p{L}+)(?: coins?)? (?:should|is to|needs to|has to|can|must|ought to) (?:come|go|move|drop|be moved|be raised|be lowered|be brought|be set)(?: down| up| back)? to',
    ),
    'move my $<x> $<d> order to',
  ],
  [
    re(
      '(?:cancel|withdraw|scrap|pull|take back|revoke|retract|remove|drop|delete) (?:the|my|that) (?:standing |open |waiting )?(?:offer|instruction|order|bid|request) (?:to|for) (?<d>sell|buy)(?:ing)? (?:my |the |some |more )?(?<x>\\p{L}+)(?: coins?)?',
    ),
    'cancel the $<x> $<d> order',
  ],
  [
    re(
      '(?:the |my )(?<x>\\p{L}+)(?: coin| coins)? (?<d>sale|purchase) (?:can|should|is to|may) (?:come off|go away|be cancel?led|be pulled|be scrapped|disappear)',
    ),
    'cancel the $<x> $<d> order',
  ],
  [
    re(
      '(?:die |der |den |meine |meinen )?(?<x>(?:\\p{L}+[- ])?(?:limit|kauf|verkauf|sell|buy|limit[- ]kauf|limit[- ]verkauf)s?[- ]?(?:order|auftrag)(?: (?:für|bei|auf|in|über) \\p{L}+)?) (?:kann|darf|soll|sollte) (?:entfallen|wegfallen|verschwinden|verfallen|gestrichen werden|storniert werden|gelöscht werden|weg)',
    ),
    'storniere $<x>',
  ],
  [
    re(
      '(?:der|die|den) (?:auftrag|order),? (?<x>\\p{L}+)[- ](?:münzen|coins?) (?:bei|zu|für) (?:\\d[\\d.,]*|\\p{L}+) (?:abzugeben|zu verkaufen|abzustoßen),? (?:soll|muss|kann|ist) (?=auf )',
    ),
    'ändere die $<x> verkauf order ',
  ],
  [
    re(
      '(?:der|die|den) (?:auftrag|order),? (?<x>\\p{L}+)[- ](?:münzen|coins?) (?:bei|zu|für) (?:\\d[\\d.,]*|\\p{L}+) zu kaufen,? (?:soll|muss|kann|ist) (?=auf )',
    ),
    'ändere die $<x> kauf order ',
  ],
  [
    re(
      '(?:für|fuer|bei|beim|for) (?:den |die |der |dem |the |my |meinen? )?(?<x>\\p{L}+)[- ](?<d>nach ?kauf|kauf|verkauf)(?:order|auftrag)? (?:wäre|waere|wären) (?:mir )?(?<n>[\\d.,]*\\d) (?:lieber|besser|angenehmer|recht)(?: als (?:die )?(?:[\\d.,]*\\d))?',
    ),
    'ändere die $<x> kauf order auf $<n>',
  ],
  [re('(?<=order )be (?:scaled|resized|changed|cut|raised|reduced|increased)(?: up| down)? to'), 'change to'],
  // How much.
  [
    re(
      '(?:höchstens|hoechstens|maximal|at most|no more than) (?=\\$?\\d[\\d.,]* ?(?:dollar|usd|\\$)? (?:auf|on|bei|beim) [^,.;:]{3,40} (?:riskieren|risk))',
    ),
    '',
  ],
  [
    re(
      `(?:up |down |hoch |runter |nach oben |nach unten )?(?:by |um )(?:\\$ ?)?\\d[\\d.,]*(?: ?(?:dollars?|points?|punkte?|bucks|cents?|\\$))? ?(?:up |down |hoch |runter )?,? ?(?:so (?:that )?it (?:sits|is|lands|ends up|stands)|so ?dass (?:er|es) (?:dann )?) ?(?:at |bei |auf )?(?=\\d)`,
    ),
    'to ',
  ],
  [
    re(
      '\\d[\\d.,]* (?:dollar|punkte?|cent|dollars|points) (?:enger|höher|tiefer|hoch|runter|weiter|tighter|closer|higher|lower) (?=(?:auf|to) \\d)',
    ),
    '',
  ],
  [re('(?:von|from) \\d+(?:[.,]\\d+)? ?(?:x|fach) (?:up |down |hoch |runter |rauf )?(?=(?:auf|to) \\d+(?:[.,]\\d+)? ?(?:x|fach))'), ''],
  [
    re(
      '(?:place |put in |set |stell |setz )?(?:two|2|zwei) (?<n>\\$ ?\\d[\\d.,]*) limit[- ]?(?:buys?|buy orders?|orders?|käufe) (?:for|of|in|on|für) (?<x>[^,.;:]{2,20}?)[:,]? (?:one |eine? )?(?:at|bei) (?<a>\\d[\\d.,]*\\d) (?:and|und) (?:(?:one|another|the other|eine?) )?(?:at |bei )?(?<b>\\d[\\d.,]*\\d)',
    ),
    'buy $<n> $<x> at $<a> and buy $<n> $<x> at $<b>',
  ],
  [
    re(
      '(?:place |put in |set )?(?:two|three|four|2|3|4) (?:equal |even |same size |identical )?limit[- ]?(?:buys?|buy orders?) (?:for|of|worth|totall?ing) (?<n>\\$ ?\\d[\\d.,]*) (?:of |in )(?<x>[^,.;:]{2,20}?)[:,]? at (?=\\d)',
    ),
    'buy $<n> $<x> in equal parts at ',
  ],
  // A figure put right.
  [
    re(`(?<=(?:nein|ne|nee|no|sorry|wait|nah|ach ne|na warte),? )(?:lieber|doch|rather|make that|better) (?=(?:bei|auf|at|to|\\d|\\$))`),
    '',
  ],
  [
    re(
      `(?<=,? ?(?:sorry|no|nein),? )(?<n>\\d[\\d.,]*|\\p{L}+(?: \\p{L}+)?) (?:is what i meant|i meant|meinte ich|war gemeint|is what i mean)`,
    ),
    '$<n>',
  ],
  // When it suits, and how it is meant: no part of the order.
  [
    re(
      "(?:when(?:ever)? you(?:['’]?re| are) (?:ready|free|around)|when(?:ever)? you (?:get|have|find) (?:a |the )?(?:minute|chance|moment|second|sec|time)|wenn (?:du|sie) (?:mal |kurz |gerade )?(?:zeit|luft|lust|einen moment|ne minute) (?:hast|haben)|if you don['’]?t mind|wenn(?:['’]s| es) (?:geht|recht ist|passt)|wenn(?:['’]s| es)? (?:keine umstände|nichts ausmacht))",
    ),
    '',
  ],
  [re('(?:ist|wäre|waere) es (?:möglich|moeglich|machbar|denkbar)(?:,)? (?=\\p{L})'), 'bitte '],
  [
    re(
      'at (?:the )?(?:going|current|prevailing|present) (?:rate|price)|at whatever (?:the price is|it is (?:now|at)|price (?:it is|you get))|zum (?:aktuellen|jetzigen|momentanen|gerade gültigen) (?:kurs|preis)|zum marktpreis',
    ),
    '',
  ],
  [
    re(
      '(?:wäre|wären|waere|waeren) (?:mir )?(?:recht|lieb|gut|fein|prima|schön|super|toll|nett)|fände ich (?:gut|super|schön|prima)|would (?:be|do) (?:fine|nice|lovely|great|good|perfect|nicely|me)|(?:would|will) suit me(?: fine)?',
    ),
    '',
  ],
  [
    re(
      ",? ?(?:so (?:that )?(?:it|they) (?:can(?:no|['’])?t|cannot|doesn['’]?t|does not|don['’]?t|won['’]?t) (?:(?!stop|limit|price)[^.,;:\\d]){2,40}|damit (?:er|es|sie|der|die|das|mir das|mir der|mir die|nichts|mir nichts|ich nicht)(?! (?:höchstens|maximal|nur))(?:(?!stopp?|limit|verlier|kosten)[^.,;:\\d]){2,40})(?=[.,!]|$)",
    ),
    '',
  ],
  [
    re(
      '(?:,? ?before (?:it|they|this|that) (?:hands?|gives?|turns?|goes|go|loses?|drops?|falls?|bites?|runs?|slips?|changes?|comes? back)(?:(?!stop|limit|dollar|bucks|percent|prozent|loss|verlust|more than|mehr als|\\p{L}*zig |\\p{L}*zehn |\\p{L}+ty )[^.,;:\\d]){0,40}|,? ?bevor (?:er|es|sie|der|die|das)(?:(?!stopp?|limit|dollar|bucks|percent|prozent|loss|verlust|more than|mehr als|\\p{L}*zig |\\p{L}*zehn )[^.,;:\\d]){2,40})(?=[.!]|$)',
    ),
    '',
  ],
  [
    re(
      '(?<=\\p{L} [^.]{8,}),? ?(?:and |und |but |aber )?(?:then |dann )?(?:(?:leave|keep) (?:all )?(?:the )?(?:other ones|others|rest)(?: of them)?(?: alone| open| as they are| running| untouched| be)?|(?:lass|lasse|lassen sie)(?: bitte)? (?:die anderen|den rest|alles andere|die übrigen)(?: bitte)?(?: in ruhe| laufen| offen| stehen| so)?|(?:die anderen|der rest|alles andere) (?:bleiben|bleibt)(?: offen| so| drin| laufen| stehen)?)(?=[.,!]|$)',
    ),
    '',
  ],
  [
    /,? ?(?<![\p{L}\d])(?:\d[\d.,]*|\p{L}+) (?:is|ist) (?:mir |a bit |way |far |etwas |ein bisschen |viel )*(?:too|zu) (?:far|much|high|low|weit|viel|hoch|tief|niedrig|wenig|little|close|nah|tight|eng)(?: away| weg| for me| für mich)?(?=[.,!]|$)/giu,
    '',
  ],
  [
    re(
      ',? ?(?:\\d[\\d.,]*|\\p{L}+) (?:is|was) more than i (?:like|want|need|can take|can stomach)|,? ?(?:\\d[\\d.,]*|\\p{L}+) (?:ist|sind|war) mehr als (?:ich will|mir lieb ist|ich mag)',
    ),
    '',
  ],
  [
    re(
      "(?:no|nein)?,? ?(?:sorry|oh|oops|ups)?,? ?(?:i(?:['’]?m| am|['’]?ve been| was) (?:looking at|on|in|reading) the wrong (?:line|row|one|trade|page)|ich (?:war|bin|schau|gucke?)(?: gerade| grad)? (?:in|auf|bei) (?:der falschen|die falsche) (?:zeile|spalte|stelle))",
    ),
    'no',
  ],
  [
    re(
      '(?:entschuldigen sie|entschuldigung|verzeihung|pardon|verzeihen sie|excuse me|my mistake|my bad)(?=,? ?(?:auf|to|at|bei|nicht|not|ich meine|i mean|\\d))',
    ),
    'nein',
  ],
  [/(?<=(?:^|[.!?]\s*))(?:right|well|listen|alright|look|morning|good (?:morning|evening|afternoon)),? (?=\p{L})/giu, ''],
  // "Up a bit, no, down a bit, I mean to 62": only the last says where.
  [
    re(
      '(?:up|down|higher|lower) a (?:bit|little|touch|tad),? (?:(?:no|or|wait|actually),? (?:up|down|higher|lower) a (?:bit|little|touch|tad),? )?(?:i mean )?(?=to (?:\\d|\\p{L}))',
    ),
    '',
  ],
  [
    re(
      '(?:etwas|ein bisschen|bissl|ein wenig) (?:hoch|runter|höher|tiefer),? (?:(?:nein|oder|ne|nee),? (?:etwas |ein bisschen |ein wenig )?(?:hoch|runter|höher|tiefer),? )?(?:ich meine )?(?=auf (?:\\d|\\p{L}))',
    ),
    '',
  ],
  [re('(?:und |and )?im anschluss'), 'und dann'],
  [
    re(
      "(?:please |just )?go ahead and (?=\\p{L})|i(?:['’]?ve| have) been thinking,? (?:and )?|(?:ich habe? mich entschieden|i(?:['’]?ve| have) (?:decided|made up my mind)|entschieden)[:,.] (?=\\p{L})",
    ),
    '',
  ],
  [
    re(
      "while (?:it|that|they)(?:['’]?s| is|['’]?re| are) (?:still )?(?:ahead|up|green|in profit|in the green|good|winning)|solange (?:er|es|sie|der|die|das) (?:noch )?(?:im plus|grün|vorne) (?:ist|sind|liegt|liegen)|mit gewinn(?= (?:schließen|schliessen|verkaufen|zumachen|raus))",
    ),
    '',
  ],
  [
    re(
      `(?<=${MONEY} )(?:is|are|sind|ist) (?:plenty|enough|genug)|(?<=${MONEY} )(?:reicht|reichen|genügt|genügen|will do|should do|does it)(?: mir| völlig| locker| erstmal| dafür| for (?:now|me))*`,
    ),
    '',
  ],
  [re(`plane?n? (?:ich|wir) (?<x>${MONEY}) ein`), 'kaufe für $<x>'],
  [re(',? ?(?:die|das|der) (?:dürfen|duerfen|sollen|können|kann|soll|darf) (?:dann |jetzt )?gekauft werden'), ''],
  [re('(?<=(?:on|for|an|auf|bei) (?:the|my|die|meine) \\p{L}{2,20} )(?:shares?|aktien?)(?! (?:trade|position|order))'), 'trade'],
  // Wishes that name the end of it.
  [
    re(
      `(?:i(?:['’]?d| would| should) like|i want|i need|let['’]?s (?:get|have)|get|have|please (?:get|have)) (?<x>(?:the|my|both|all|that|this) ${list(40)}) (?:to be )?${DONE_EN}(?: for me)?(?: today| now| right away| tonight)?`,
    ),
    'close $<x>',
  ],
  [
    re(
      `(?:i(?:['’]?d| would| should) like|i want|i need|let['’]?s (?:get|have)|get|have|please (?:get|have)) (?<x>(?:the|my|both|all|that|this) ${list(40)}) (?:to be )?sold(?: off)?(?: for me)?`,
    ),
    'sell $<x>',
  ],
  [
    re(
      `(?:i(?:['’]?d| would| should) like|i want|i need|get|have) (?<x>(?:the|my) ${some(40)}) (?:turned|flipped|switched) (?:the other way(?: round| around)?|around|over)`,
    ),
    'flip $<x>',
  ],
  [re(`${START}(?<x>${list(44)}) can (?:both |all |now )?be ${DONE_EN}`), 'close $<x>'],
  [re(`${START}(?<x>${list(44)}) can (?:both |all |now )?be sold(?: off)?`), 'sell $<x>'],
  [
    re(`${START}(?<x>${list(44)}) (?:kann|können|koennen|darf|dürfen|sollen|soll) (?:beide |alle |jetzt |bitte )*${DONE_DE} werden`),
    'schliess $<x>',
  ],
  [
    re(`${START}(?<x>${list(44)}) (?:kann|können|koennen|darf|dürfen|sollen|soll) (?:beide |alle |jetzt |bitte )*verkauft werden`),
    'verkauf $<x>',
  ],
  [re("(?:i (?:think|guess|reckon|suppose) )?(?:it(?:['’]?s| is) |it['’]?s about |about )?time to (?=\\p{L})"), ''],
  [re(`(?:let|lass|lasse) (?<x>(?:the|my|den|die|das|meinen?|meine) ${some(34)}) (?:go|gehen|ziehen|sausen)`), 'close $<x>'],
  [
    re(
      "that order (?:(?:i had|i have|i(?:['’]ve)? got|of mine) )?(?:for|to) (?:buy(?:ing)?) (?<x>\\p{L}+)(?: (?:cheaper|lower|low|cheap))?",
    ),
    'my $<x> buy order',
  ],
  [re('(?:just )?get (?:it|that|them) (?:taken off|taken out|cancel?led|removed|pulled|deleted)(?: please)?'), 'cancel it'],
  [
    re(
      '(?<=(?:order|auftrag|limit)[^.;]{0,40} )(?:benötige|benoetige|brauche?|will) ich (?:nicht (?:länger|laenger|mehr)|nimmer)(?:,? ?(?:und )?(?:bitte )?(?:herausnehmen|rausnehmen|entfernen|löschen|streichen|wegnehmen))?',
    ),
    'stornieren',
  ],
  [
    re(
      `(?:mach(?:e|en)?(?: wir| ich)?|ich mach(?:e)?) (?<x>(?:beim|bei|mit) ${some(30)}) (?:(?:jetzt|erstmal|erst mal|mal|bitte|gleich|dann) )*kasse`,
    ),
    'schliess $<x>',
  ],
  [re('und zwar (?=(?:komplett|vollständig|vollstaendig|ganz|alles|alle|sofort|jetzt)(?!\\p{L}))'), ''],
  [re('(?:die |alle )?(?:verlustbringer|verlusttrades|miesen)'), 'alle verlierer'],
  [re('(?:die |alle )?(?:gewinnbringer|gewinntrades)'), 'alle gewinner'],
  [re('komm(?:en|t) (?:(?:heute|jetzt|mal|bitte|sofort|alle|alles) )*(?:vom tisch|weg|raus)'), 'schliessen'],
  [
    re(
      '(?:tidy|clean|clear|mop) up (?=(?:all|my|the|every|both)(?!\\p{L}))|räum(?:e|en sie)? (?=(?:alle|meine|die|den)(?!\\p{L})[^.]* (?:auf|ab)(?!\\p{L}))',
    ),
    'close ',
  ],
  [re('cash in (?=(?:the|my|all)(?!\\p{L}))'), 'sell '],
  [re('(?:pop|bung|lob|sling|shove|whack|tuck) (?=\\$|\\d|\\p{L}+ (?:percent|dollars|bucks))'), 'put '],
  [re('erwerben|erstehen|anschaffen|zulegen'), 'kaufen'],
  [
    re('(?:turn|convert|change) (?<x>(?:the |my |all |half )[^,.;:]{2,40}?)(?: back)? (?:into|to|in) (?:dollars|cash|money|usd|usdc)'),
    'sell $<x>',
  ],
  [
    re(
      '(?:wieder |zurück )?(?:in|zu) (?:dollars?|cash|bargeld|geld|usd|usdc) (?:um(?:ge)?wandeln|umgewandelt|(?:um|ein)?ge?tauscht?|(?:um|ein)tauschen|gemacht|machen|verwandeln|verwandelt)(?: werden)?',
    ),
    'verkaufen',
  ],
  // Both ways: up and down, and the other way round.
  [
    re(
      `(?:swap|switch|turn|change|flip|exchange) (?<x>(?:the|my) ${some(20)}) (?:short|long)(?: position| trade| bet)? (?:into|to|for) (?:a |an )?(?:long|short)(?: position| trade| one| bet)?`,
    ),
    'flip $<x>',
  ],
  [
    re(
      '(?:auf|on|in) (?:einen |ein |a |an )?(?:sinkenden?|fallenden?|falling|dropping|sinking) (?<x>\\p{L}{2,}?)[- ]?(?:preis|kurs|price)(?:e|s|es)?',
    ),
    'short $<x>',
  ],
  [
    re(
      '(?:auf|on|in) (?:einen |ein |a |an )?(?:steigenden?|wachsenden?|rising|climbing|higher) (?<x>\\p{L}{2,}?)[- ]?(?:preis|kurs|price)(?:e|s|es)?',
    ),
    'long $<x>',
  ],
  // How much of it.
  [re(`(?<=${MONEY} )(?:(?:worth )?of )?(?:anteile|aktien|anteilen|stücke?|shares?|stock) (?:von|der|an|an der|of|in) (?=\\p{L})`), ''],
  [re(`(?<=(?:für|fuer|for|um) ${MONEY} )(?:welche|some of it|some|was davon|etwas davon)`), ''],
  [
    re(
      `(?<=(?:position|trade|order|auftrag|posten)(?: (?:in|auf|bei|für|von|on))?(?: \\p{L}[\\p{L}&]*){0,3} )(?:über|ueber|in höhe von|im wert von|over) (?=${MONEY})`,
    ),
    'für ',
  ],
  [
    re(
      `(?<=${MONEY} )(?:of|from|out of) my own (?:cash|money|funds|pocket)|(?<=${MONEY} )(?:von )?(?:meinem|meines) eigenen gelde?s?|(?<=${MONEY} )eigenes geld`,
    ),
    'margin',
  ],
  [re('put (?<n>\\$ ?\\d[\\d.,]*|\\p{L}+ (?:dollars|bucks)) of risk (?:on|into|behind)(?: a| an)?'), 'risk $<n> on'],
  [re('(?:actual|real|physical|proper|echte|richtige) (?=\\p{L}+ (?:coins?|tokens?|münzen?)(?!\\p{L}))'), ''],
  [
    re(
      ',? ?(?:just )?(?:to|zum) (?:just |simply |einfach )?(?:hold|keep|halten|behalten|liegenlassen)(?: (?:onto|on to|in my wallet|for a while|long term|langfristig|for now))?(?=[.,!?]|$)',
    ),
    '',
  ],
  [
    re(
      '(?<=coins?(?!\\p{L})[^.]{0,30}),? ?(?:(?:with )?(?:no|without(?: any)?|zero) leverage|ohne (?:jeden )?hebel|unleveraged|nothing leveraged|kein hebel|not? leveraged)',
    ),
    '',
  ],
  [re('nothing leveraged|not leveraged|unleveraged|nothing with leverage|nichts mit hebel|nichts gehebeltes'), 'no leverage'],
  [
    re(
      '(?:bitte )?(?:nur noch|only|just) (?:half|halb|halbe) (?:so|as|the) (?:groß|gross|big|large|size)|(?:to|auf) half (?:its|the|their) size|half as (?:big|large)|halb so (?:groß|gross|big)',
    ),
    'halbieren',
  ],
  // A stop or a target.
  [
    re(
      `(?:can you |could you |please )?(?:protect|cover|guard|secure) (?<x>(?:the|my) ${some(34)}) (?:somewhere |some place )?(?:around|at|near|about|from) (?=\\d|\\p{L})`,
    ),
    'put a stop on $<x> at ',
  ],
  [
    re(
      `(?:schütz|schuetz|sicher)(?:e|en)?(?: sie)?(?: bitte| mir| mal)* (?<x>(?:den|die|das|meinen?|mein) ${some(34)}) (?:irgendwo )?(?:bei|um|nahe) (?<n>[\\d.,]+|\\p{L}+)(?: herum)?(?: ab)?`,
    ),
    'stopp bei $<x> auf $<n>',
  ],
  [re('(?:somewhere |some place |irgendwo )(?=(?:around|near|at|about|bei|um)(?!\\p{L}))'), ''],
  [re(`(?<x>(?:the|my) ${some(34)}) could (?:do with|use) (?<y>an? (?:stop(?: loss)?|target|take profit))`), 'put $<y> on $<x>'],
  [
    re(
      `(?<x>(?:der|die|das|mein|meine) ${some(34)}) (?:könnte|koennte|bräuchte|braucht)(?: noch| mal| schon)* (?<y>(?:einen?|nen?|ein) (?:stopp?|ziel|target))(?: vertragen| gebrauchen)?`,
    ),
    'setz $<y> bei $<x>',
  ],
  [
    re(
      `(?:mir wäre|ich wäre|ich fühle? mich|mir waere|ich waere) (?:wohler|besser|ruhiger|entspannter|lieber|beruhigter|froher),? wenn (?<x>[^.;]{4,60}?) (?:(?:drin|da|gesetzt|dran|dabei|vorhanden) )?(?:wäre|waere|ist|hätte|haette|stünde|stuende|läge|laege)`,
    ),
    'setz $<x>',
  ],
  [
    re(
      "i(?:['’]?d| would) (?:feel|be|sleep) (?:a lot |much |a bit )?(?:better|happier|safer|calmer|more comfortable) (?:if there (?:was|were)|if i had|if it had|with|knowing there(?:['’]?s| is)) (?=an? (?:stop|target))",
    ),
    'put ',
  ],
  [
    re(
      `(?:und |and )?(?:bei|ab|at) (?<n>[\\d.,]*\\d|\\p{L}+) (?:ist (?:für mich |dann )?(?:schluss|feierabend|ende|sense|finito)|i(?:['’]?m| am) (?:out|done|gone)|that['’]?s it)`,
    ),
    'raus bei $<n>',
  ],
  [
    re(
      '(?:limit|cap|keep) (?:what|how much|the amount|the loss|my loss|the losses|my losses)(?: that)?(?: i (?:can|could|might|may|stand to))?(?: lose)? on (?<x>(?:the|my|this|that) [^,.;:]{2,30}?) (?:to|at|under|below) (?:at most |max )?(?=\\$|\\d|\\p{L})',
    ),
    'stop on $<x> if i lose ',
  ],
  [
    re(
      '(?:begrenze?|deckele?|beschränke?)(?:n sie)?(?: bitte| mir)* (?:den|meinen|die) (?:verlust|verluste|möglichen verlust) (?<x>(?:beim|bei|im|auf) [^,.;:]{2,30}?) auf (?:maximal |höchstens )?(?=\\$|\\d|\\p{L})',
    ),
    'stopp $<x> wenn ich verliere ',
  ],
  [
    re(
      `(?:arrange for |arrange |make |have |lass )?(?<x>(?:the|my|this|that) ${some(28)}|it) (?:to )?(?:close|sell|shut|exit) (?:by itself|itself|automatically|on its own|by its own) (?:at|once it (?:hits|reaches))`,
    ),
    'get me out of $<x> at',
  ],
  [
    re(
      '(?:\\d[\\d.,]*|\\p{L}+) (?:dollars?|points?|bucks|cents?|percent|%|prozent) (?:tighter|closer|higher|lower|wider|enger|höher|tiefer|näher)(?:,)? (?:so (?:that )?it (?:sits|is|lands|ends up|stands)|so ?dass (?:er|es) (?:dann )?(?:bei|auf)|i\\.?e\\.?) (?:at |bei |to )?(?=\\d|\\p{L})',
    ),
    'to ',
  ],
  [
    re(
      "(?:(?:put|place|enter|leave|set|stick|pop) (?:in )?|i(?:['’]?d| would) like )?(?:a|an) sell(?:ing)? order (?:in )?(?:for|on) (?<x>(?:all |half )?(?:of )?(?:the|my) [^,.;:]{2,30}?)(?: in)?(?=,| at| for \\d)",
    ),
    'sell $<x>',
  ],
  [
    re(
      '(?:(?:leg|stell|setz|gib|platzier|plaziere?)(?:e|en)?(?: sie)?(?: bitte| mir| mal)* )?(?:eine |ne |die )?verkaufsorder (?:für|fuer|über|auf|von) (?<x>(?:die|den|das|meine[nr]?|alle) [^,.;:]{2,30}?)(?: (?:rein|ein|auf))?(?=,| bei| zu| für \\d)',
    ),
    'verkauf $<x>',
  ],
  // How much of a sale goes on, and where.
  [
    re('(?:with |mit |for |für )?(?:the|dem|das|den) (?:same|selben|gleichen|exact same) (?:money|cash|geld|betrag)(?= |[,.;!?]|$)'),
    'with the proceeds',
  ],
  [
    re(
      '(?<n>one|ein|eine|einen|\\d+|two|zwei|drei|three) (?<x>\\p{L}+) coins?,? (?:aber |but |nur )?(?:als (?:trade|wette|position)|as a (?:trade|bet|position))',
    ),
    '$<n> $<x> trade',
  ],
  [
    re(
      `(?:once|as soon as|sobald) (?<x>${some(26)}) (?:is|are|ist|sind) (?:${DONE_EN}|sold|${DONE_DE}|verkauft|zu),? (?:i want|i['’]?d like|put|move|stick|geht|gehen|kommt|will ich|möchte ich|steck)(?: dann)?(?: bitte)? (?:that|the|all that|all the|das|dieses|den) (?:money|cash|geld|proceeds|erlös|summe)(?: to go)? (?:in|into|to)`,
    ),
    'close $<x>, and put the money into',
  ],
  [
    re(
      '(?:genau )?(?:diese|die|der|das|dieser|dieses) (?:summe|betrag|erlös|erloes|ganze geld|geld) (?:geht|fließt|fliesst|wandert|kommt|soll|gehört)(?: dann| danach| direkt| komplett| gleich| sofort| wieder)* in (?<x>[^,.;:]{2,40}?)(?: rein| hinein| gehen| fließen| wandern)?(?=[,.;!?]|$)',
    ),
    'das geld in $<x> stecken',
  ],
  [
    re(
      '(?:und |and )?(?:dafür|davon|damit|with that|for that)(?: dann| then)? (?<x>[^,.;:\\d$]{2,40}?) (?:holen|kaufen|nehmen|reinholen|besorgen)(?=[,.;!?]|$)',
    ),
    'und das geld in $<x> stecken',
  ],
  // Beside an amount of its own the word only says "instead".
  [re(`dafür (?=[^.]{2,40}(?:with|mit|für|for|over|über) (?:\\$ ?)?(?:\\d|\\p{L}+ (?:dollars?|bucks)))`), ''],
  [
    re(
      'leg(?:e|en)?(?: sie)?(?: bitte)? (?:das|dieses|den) (?:geld|erlös) (?:dann )?(?:beim|bei|auf|zum|zu|in) (?:dem |den |meinem |meinen )?(?<x>[^,.;:]{2,34}?) (?:obendrauf|drauf|dazu|oben drauf|rein)',
    ),
    'das geld in $<x> stecken',
  ],
  [
    re(
      '(?:shift|move|put|send|roll|drop|plough|pour) (?<n>half|a third|a quarter|\\d+ ?%|\\p{L}+ percent) of (?:what comes back|what i get(?: back| for it| from it)?|whatever comes back|what that brings|that money|the money|that cash) (?:back )?(?:into|in|to)',
    ),
    'put $<n> of the proceeds into',
  ],
  [re('passen wir (?=[^.]{0,8}an(?!\\p{L}))|passen sie (?=[^.]{0,40}an(?!\\p{L}))'), 'ändern '],
  [re('(?<=ändern )(?:bitte )?an'), ''],
  [re('verkaufs[- ]?limit'), 'verkaufsorder'],
  [re('kauf[- ]limit'), 'kauforder'],
  [re('heraus(?:nehmen)?'), 'raus'],
  [re('(?:soll|sollte|darf|möge) (?<x>[^.;]{4,60}) erfolgen'), 'soll $<x>'],
  // "Only ten left in the trade": down to that.
  [
    re(
      "(?:i(?:['’]?d| would) (?:feel|be|sleep) (?:a lot |much |a bit )?(?:better|happier|safer|calmer|more comfortable) (?:with|having) |i(?:['’]?d| would) like |i want |have |leave me with |leave |keep )?(?:only|just) (?<n>\\$?\\d[\\d.,]*|\\p{L}+(?: (?:dollars|bucks))?) (?:of )?(?<x>\\p{L}+) (?:left|remaining) (?:in|on) (?:the|my) (?:trade|position)",
    ),
    'reduce the $<x> trade to $<n> $<x>',
  ],
  [
    re(
      '(?:lass|lasse|lassen)(?: sie)?(?: bitte| mir| mal)* (?:nur )?(?:noch )?(?<n>\\$?\\d[\\d.,]*|\\p{L}+(?: dollar)?) (?:übrig|drin|stehen) (?:beim|bei|im|in|vom|von) (?<x>(?:dem |der |meinem |meiner )?\\p{L}+)',
    ),
    'reduziere $<x> trade auf $<n>',
  ],
  [/^de (?=\p{L})/iu, 'der '],
  [re('(?:whenever|when it suits you|at your leisure|bei gelegenheit)(?=[,.!?]|$)'), ''],
  [re('(?:a |an |ein |e )?(?:bissle|bissl|bisserl|bisschen|bissi) (?:was |something )?(?=in |auf |von )'), 'etwas '],
  [re('ape (?:me |us )?(?:into|in)'), 'long'],
  // The leverage.
  [
    re(
      `(?:let['’]?s have|have|get|i want|i need|i['’]?d like) (?<x>(?:the|my) ${some(34)}) (?:brought|taken|turned|cut|pulled|moved|raised|pushed) (?<d>down|up|back|higher|lower)(?: down| up)? to`,
    ),
    'bring $<x> $<d> to',
  ],
  [
    re(
      '(?<a>\\p{L}+fach|\\d+(?:[.,]\\d+)? ?x|\\p{L}+ times) (?:ist|is|sind) (?:mir )?(?:(?:bei|beim|auf|on|for) (?<x>[^,.;:]{2,26}?) )?(?:mir |a bit |etwas )?(?:zu|too) (?:viel|hoch|riskant|heiß|much|high|risky|hot|spicy)(?: (?:on|for|bei|beim) (?<y>[^,.;:]{2,26}?))?,? (?:und |and |i think |mach )?(?<b>\\p{L}+fach|\\d+(?:[.,]\\d+)? ?x|\\p{L}+ times) (?:genügt|genuegt|reicht|langt|is enough|is plenty|will do|does it|tut es|wäre besser|is fine|passt)(?: auch| mir| locker)?',
    ),
    (all, ...rest) => {
      const g = Object(rest.at(-1)) as Record<string, string | undefined>,
        on = g['x'] ?? g['y'];
      return on ? `change the leverage on ${on} to ${g['b']!}` : all;
    },
  ],
  [
    /(?<=(?:short|long|buy|sell|kauf\w*) [^.]{4,40}?),? ?(?:actually|no|nein|ach|wait|hm+),? (?:switch|change|make|swap) (?:that|it) (?:to|for)(?= \p{L})/giu,
    ', no,',
  ],
  [re('lässt(?: du| ihr)?(?: bitte)? (?=offen|laufen|stehen|so)|laesst(?: du)? (?=offen|laufen|stehen|so)'), 'lass '],
  [
    re(
      '(?:kann|könnte|koennte|darf|dürfte|duerfte) ich (?:bitte |mal |mir )*(?<x>[^,.;:?]{4,60}?) (?:haben|kriegen|bekommen|kaufen)(?=[?.!]|$)',
    ),
    'kauf $<x>',
  ],
  [
    re('setz(?:e|en)?(?: sie)?(?: mir| bitte| mal)+ (?:den|die|das) (?<x>[^,.;:]{2,20}?) (?<d>long|short)(?=,? (?:für |mit |\\d|\\$))'),
    '$<d> $<x>',
  ],
  [
    re(
      '(?:open|eröffnen?|eroeffnen?|mach(?:e|en)?)(?: sie| wir)?(?: bitte| mir)* (?:a |an |eine[nr]? )?(?<d>long|short)[- ]position (?:in|on|auf|bei) ',
    ),
    '$<d> ',
  ],
];
const once = (sentence: string): string =>
  MORE_SAYINGS.reduce((s, [from, to]) => {
    const now = typeof to === 'string' ? s.replace(from, to) : s.replace(from, to as (all: string) => string);
    return now === s ? s : now.replace(/ {2,}/g, ' ').trim();
  }, sentence);
/** One saying may stand inside another, so what changed is read a second time. */
export const said = (sentence: string): string => {
  const now = once(sentence);
  return now === sentence ? now : once(now);
};
