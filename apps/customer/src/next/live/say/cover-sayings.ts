/**
 * More ways of saying a plain thing, each put in the words that `cover.ts` knows. The rule for a line in here: it means that one thing about somebody's own
 * trades wherever it is said, and what it holds (a market, an amount, a price) stays in the sentence as it was. Read before `cover-tidy.ts`.
 */
const B = '(?<![\\p{L}\\d])',
  E = '(?![\\p{L}\\d])';
/** Whole words only. A saying that ends in a space or looks at what comes behind it ends by itself. */
const re = (body: string): RegExp => new RegExp(`${B}(?:${body})${/(?:\(\?=.*\)| )$/.test(body) ? '' : E}`, 'giu');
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
      '(?:,? ?before (?:it|they|this|that) (?:hands?|gives?|turns?|goes|go|loses?|drops?|falls?|bites?|runs?|slips?|changes?|comes? back)(?:(?!stop|limit)[^.,;:\\d]){0,40}|,? ?bevor (?:er|es|sie|der|die|das)(?:(?!stopp?|limit)[^.,;:\\d]){2,40})(?=[.!]|$)',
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
      `(?<=${MONEY}) (?:is|are|sind|ist) (?:plenty|enough|genug)|(?<=${MONEY}) (?:reicht|reichen|genügt|genügen|will do|should do|does it)(?: mir| völlig| locker| erstmal| dafür| for (?:now|me))*`,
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
      const g = rest.at(-1) as unknown as Record<string, string | undefined>,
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
export const said = (sentence: string): string =>
  MORE_SAYINGS.reduce(
    (s, [from, to]) => (typeof to === 'string' ? s.replace(from, to) : s.replace(from, to as (all: string) => string)),
    sentence,
  );
