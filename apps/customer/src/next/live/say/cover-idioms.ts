/** How people talk about it without naming the deed: "ciao Solana long", "nothing short survives the day", "of the Dogecoin short I'd keep just a third". Each in plain words, before `cover-turns.ts`. */
import { SAID } from './cover-idioms-said';
import { FIRST, COUNTED } from './cover-idioms-first';
import { listed } from './cover-lists';
import { named, re, shut, type To } from './cover-turns';

const START = '(?<=^|[.,;:!?–—]\\s?|(?:^|\\s)(?:and|und|then|dann|so|also|ok|okay|yes|ja) )',
  OVER = '(?=\\s*(?:[.,;:!?–—]|$))',
  /** One thing of theirs, said with its own word. */
  MY =
    '(?<x>(?:the |that |my |this |every |all |both |der |die |das |den |dem |mein\\p{L}* |diese\\p{L}* |beide\\p{L}* |alle\\p{L}* )?(?!(?:i|it|me|that|this|es|ich|you|du|him|us|mich|mir)(?!\\p{L}))[^,.;:!?–—\\d]{2,45}?)',
  N =
    '(?:\\p{L}*(?:hundert|tausend)\\p{L}*|(?:(?:a|one|two|three|four|five|six|seven|eight|nine) )?hundred(?: (?:and )?\\p{L}+(?:ty|teen|een|ten|five))?|\\d[\\d.,]*\\d|\\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|fünfzehn|zwanzig|dreißig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig|hundert|zwei|ein(?:e[nr]?|s)?)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)',
  USD = `(?:\\$ ?\\d[\\d.,]*|${N} ?(?:dollars?|bucks|usd|\\$))`,
  P = '\\$?\\d[\\d.,]*\\d|\\$?\\d';
const close = (...found: string[]): string => shut(named(found)['x']!);
/** What is left of what was kept, and the other way round. */
const LEFT: Readonly<Record<string, string>> = { 'a third': 'two thirds', 'one third': 'two thirds', 'ein drittel': 'zwei drittel', 'a quarter': '75%', 'one quarter': '75%', 'ein viertel': '75%', 'a fifth': '80%', 'ein fünftel': '80%', 'a tenth': '90%', 'one tenth': '90%', 'ein zehntel': '90%', half: 'half', 'one half': 'half', 'die hälfte': 'half', 'two thirds': 'a third', 'zwei drittel': 'ein drittel', 'three quarters': '25%', 'drei viertel': '25%' }; // prettier-ignore
const share = Object.keys(LEFT).join('|');
const lessen = (x: string, q: string): string => {
  const it = x.trim();
  return `${/(?<!\p{L})(?:coins?|münzen|spot|tokens?)(?!\p{L})/iu.test(it) ? 'sell' : 'close'} ${LEFT[q.toLowerCase()]!} of ${it}`;
};

export const IDIOMS: readonly (readonly [RegExp, To])[] = [
  ...FIRST,
  ...SAID,
  [
    re(
      '(?:,? ?(?:thanks|thank you|cheers|ta|danke)(?: a (?:mil|million|bunch|lot|ton)| mate| so much| love| dir| schön)?)(?=\\s*[.!]*\\s*$)',
    ),
    '',
  ],
  [re('(?:on|auf|in) (?:my|the|meinem|dem) (?:whole |entire )?(?:account|konto)(?= in one go|\\s*[.!,]|$)'), ''],
  [re('(?:for|für) (?:me|mich)(?=\\s*[.!]*\\s*$)'), ''],
  [re('nach positionsgröße|by (?:position )?size'), ''],
  [re(',? (?:a )?(?:bit |so |totally |completely )?over it(?=\\s*[.!]*\\s*$)'), ''],
  // "Can the Ether trade be closed today?" is a wish, and none of the answers.
  [
    re(
      '(?<=^)(?:can|could|may|kann|könnte) (?<x>(?:the |my |der |die |mein\\p{L}* )[^,.;:!?]{3,40}?) (?:be |get )?(?:closed|shut|sold|geschlossen werden|verkauft werden|zugemacht werden)(?: out| down| off)?(?: \\p{L}+){0,2} ?\\?',
    ),
    (...found) => shut(named(found)['x']!),
  ],
  [
    re('(?<=^(?:kannst du|kannste|können sie|könntest du|könnten sie|can you|could you|would you|will you)(?!\\p{L}).{4,90})\\?(?=\\s*$)'),
    '',
  ],
  [
    re(
      `hebel (?:beim|bei|bei der|vom|von|auf|für) (?<x>\\p{L}[\\p{L}&]*(?:[- ](?:trade|long|short))?) (?:auf|runter auf|hoch auf|zu) (?<n>\\d+|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|zwanzig)(?:x|fach)?`,
    ),
    (...found) => {
      const { x, n } = named(found) as { x: string; n: string };
      return `set ${x} leverage to ${COUNTED.indexOf(n.toLowerCase()) + 1 || n}x`;
    },
  ],
  [
    re(
      'ich (?:hätt|hätte|möcht|möchte|will) (?:gern |gerne )?(?<x>(?:den |meinen |die |meine )[^,.;:!?]{3,30}?) (?:gern |gerne )?(?:geschlossen|zugemacht|beendet|zu haben|dicht)',
    ),
    (...found) => shut(named(found)['x']!),
  ],
  [
    re(
      'nimm (?<h>die hälfte|half|ein drittel|ein viertel) (?:vom|von meinem|of my|of the) (?<x>(?:\\p{L}+[- ])?(?:trade|long|short|position)) mit',
    ),
    'schließ $<h> vom $<x>',
  ],
  [
    re(
      `(?:von der|vom|aus der|from the|from my) (?<x>\\p{L}+)[- ](?:position|bestand|stack|bag) (?<n>${N}) (?:coins|münzen|stück) (?<v>verkaufen|sell|raus)`,
    ),
    'verkauf $<n> $<x> coins',
  ],
  [
    re(
      `(?<=(?:sell|verkauf\\p{L}*|trim|close|dump|nimm|offload|flog) )(?<n>${N}) (?:of|von) (?:my|meine[nr]?|the|den) ${N} (?=(?:(?:real|echten?|spot) )*\\p{L}+ (?:spot )?(?:coins?|münzen|spot))`,
    ),
    '$<n> of my ',
  ],
  [
    re(
      '(?:i[’\\x27]?d|i would|i should|i[’\\x27]?ll) (?:sleep|feel|be|rest) [^,.;:!?]{0,30}?(?:easier|better|calmer|safer|happier) (?:if|when|with) (?<x>(?:my |the )[^,.;:!?\\d]{3,40}?) (?:had|has|having|with) (?=an? )',
    ),
    '$<x> ',
  ],
  // The way it sounds where they come from.
  [re('schlia(?:ß|ss)|schliess ma|schließn|schließ ma'), 'schließ'],
  [re('zuemache|zuamach\\p{L}*|zuemach\\p{L}*'), 'zumachen'],
  [re('kaf ma|kauf ma|kaf'), 'kauf mir'],
  [re('zwoi(?=hundert|hondert)|zwee(?=hundert)|zwo(?=hundert)'), 'zwei'],
  [re('(?<z>\\p{L}+)hondert'), '$<z>hundert'],
  [re('zweehundert|zwoihundert'), 'zweihundert'],
  [re('fuffzsch|fuffzisch|fuffzich'), 'fünfzig'],
  [re('zwanzsch|zwanzisch'), 'zwanzig'],
  [re('dreißsch|dreißisch'), 'dreißig'],
  [re('bidde|bittschee|bittschön|bittscheen'), 'bitte'],
  [re('äther'), 'ether'],
  [re('uff(?= \\p{L})'), 'auf'],
  [re('a (?=aktie|münze)'), 'eine '],
  [re('fir(?= \\p{L}+ (?:dollar|euro))'), 'für'],
  [re('münzli'), 'münzen'],
  [re('(?:,? (?:nu|wa|gell|gelle|ne|oder|woll|innit|la|ngl|ta|cheers mate))(?=\\s*[.!?]*\\s*$)'), ''],
  [
    re(
      '(?<=^)(?:nu|ey|hömma|hey|oida|feck|ah feck it|ope|yo|uh|um|äh|also|well|so um|yeah so|yeah nah|aight|alright|right then|right|na gut|na geh),? (?=\\p{L})',
    ),
    '',
  ],
  [re('(?<=\\d\\.\\d+|(?<!\\d)\\d{4}) grand(?=\\s*[.!]*\\s*$| thanks| cheers| ta)'), ''],
  // Greetings, and what hangs on for manners.
  [
    re(
      '(?<=^)(?:good (?:morning|evening|afternoon|day)|grüß gott|guten (?:morgen|tag|abend)|sehr geehrte damen und herren|hello|hi there)[,.!]? ',
    ),
    '',
  ],
  [re('last (?:thing|one)(?: tonight| today| for (?:today|tonight|now))?(?:, promise)?[,:] '), ''],
  [re('(?:,? at your (?:earliest )?(?:convenience|leisure)|,? when you (?:get|have) (?:a )?(?:chance|sec|second|minute|moment))'), ''],
  [re('(?:hey |so )?(?:i[’\\x27]?m |im |just )?(?:at|on) a red light(?: just now)?,? ?'), ''],
  [re('i(?:[’\\x27]d)? wish to'), 'i want to'],
  [
    re('kindly arrange (?:the )?(?:closure|closing) of|arrange (?:the )?(?:closure|closing) of|i[’\\x27]?m after closing|kindly liquidate'),
    'close',
  ],
  [re(',? (?:so i am|so do it|so mach das|und zwar jetzt|and that[’\\x27]?s that)(?=\\s*[.!]*\\s*$)'), ''],
  [
    re(
      '(?:,| –| —)? ?(?:falls|wenn|if|sofern|as long as) (?:das (?:geld|guthaben)|genug geld|there[’\\x27]?s enough|there is enough|i can afford it|i have enough|i[’\\x27]ve got enough|es) ?(?:langt|reicht|da ist|money|cash|in there|left)?(?=\\s*[.!]*\\s*$)',
    ),
    '',
  ],
  // What stays as it is, said beside what goes.
  [
    re(
      '(?<=(?:close|exit|sell|schließ\\p{L}*|zu|raus|off|out|trim).{0,60}?)(?:,| and| und| –| —)? ?(?:the |den |der |das )?(?:rest|others?|anderen) (?:bleibt|bleiben|stays?|lass(?: ich)? laufen|laufen lassen|läuft weiter|can stay|can run|keeps running|runs on)(?=\\s*[,.;:!?]|$)',
    ),
    '',
  ],
  [
    re(
      '(?:,| and| und| –| —)? ?(?:let|lass) (?:the (?:rest|others?)|(?:the )?other \\p{L}+|den rest|die anderen|it) (?:run|ride|be|laufen|stehen)(?: on)?(?=\\s*[,.;:!?]|$)',
    ),
    '',
  ],
  [
    re(
      '(?<=(?:coins?|münzen?|spot)(?!\\p{L}).{0,30}?)(?:,| and| und| but| aber)? ?(?:not touching|not|don[’\\x27]?t touch|without touching|nicht|ohne) (?:the |my |den |meinen |mein )?(?:\\p{L}{3,8} )?(?:trade|long|short|position)(?: anzufassen| anfassen)?(?=\\s*[,.;:!?]|$)',
    ),
    '',
  ],
  [
    re(
      '(?<=(?:trade|long|short|position)(?!\\p{L}).{0,30}?)(?:,| and| und| but| aber)? ?(?:not|nicht|keep|the|die|lass) (?:the |my |meine |die )?(?:echten |real )?(?:\\p{L}{3,8} )?(?:coins?|münzen?)(?: (?:stay|bleiben|lass liegen|liegen|unberührt|in ruhe))?(?=\\s*[,.;:!?]|$)',
    ),
    '',
  ],
  [
    re(
      '(?<x>die |the |my |meine )?(?<m>\\p{L}+ )?(?:coins?|münzen?) (?:i keep|behalte ich|bleiben|stay),? (?:only|nur|just) (?<t>(?:den |the |my )?(?:\\p{L}+ )?(?:trade|long|short|position))(?=\\s*[.!]*\\s*$)',
    ),
    'close my $<m> trade',
  ],
  // Take it off, leave it, get out of it.
  [re('take (?<x>(?:the |my )?\\p{L}[\\p{L}&]* (?:short|long|trade|position)) off'), 'close $<x>'],
  [
    re(
      '(?<x>(?:the |my )?\\p{L}[\\p{L}&]* (?:short|long|trade|position)), (?:(?:i[’\\x27]?d|i would) like to |please |can you |now |just )?(?:take|get) it off(?: for me)?',
    ),
    'close $<x>',
  ],
  [re('(?:the )?trade off(?= please|\\s*[.!,]|$)'), 'close the trade'],
  [re('(?<=^)(?<x>\\p{L}[\\p{L}&]*) (?:trade|position) flat'), 'close $<x> trade'],
  [
    re(
      '(?<x>(?:den |the |my |meinen )(?:long|short)) (?:auf|on|in|bei) (?<y>\\p{L}[\\p{L}&]*), (?:schmei(?:ß|ss)|hau|wirf|nimm|mach|kick|throw|get|kill) (?:ihn|it|den|das) (?:raus|zu|weg|out|off)',
    ),
    'close $<y> trade',
  ],
  [re('bin (?=(?:the |my )(?:\\p{L}+ ){1,2}(?:trade|long|short|position)s?)'), 'close '],
  [
    re(
      '(?:den |meinen )?trade (?:mit|in|auf|bei) (?<x>\\p{L}+) (?:kannste|kannst du|kann|können wir|darfst du) (?:mal |ruhig |gern )*(?:kicken|knicken|vergessen|beerdigen|einstampfen)',
    ),
    'schließ den $<x> trade',
  ],
  [re('glattmachen|glattstellen|dichtmachen|dicht machen|glatt machen'), 'schließen'],
  [re('ich (?:steig|steige|geh|gehe|bin) (?:beim|bei|aus|aus dem) (?<x>\\p{L}[\\p{L}&]*) (?:aus|raus)'), 'schließ den $<x> trade'],
  [
    re(
      '(?:den |meinen )?(?<x>\\p{L}+)[- ](?<d>short|long|trade) (?:will|möchte|mag) ich (?:nicht|nich) (?:mehr|länger)(?: (?:halten|haben|behalten))?',
    ),
    'schließ den $<x> $<d>',
  ],
  [re('ich (?:mag|will|möchte) (?:den|meinen) trade (?:nicht|nich) mehr(?:, (?:weg|raus|zu)(?: damit)?)?'), 'schließ den trade'],
  [
    re('(?:die |meine )?(?<x>\\p{L}+)[- ](?:order|kauforder|verkaufsorder) (?:lass|lasse) ich (?:sausen|fallen|bleiben|sein)'),
    'cancel $<x> order',
  ],
  [
    re(
      '(?:the |my |and the )?(?<x>\\p{L}+) (?:order|bid|offer), (?:i )?(?:don[’\\x27]?t|do not) (?:want|need) (?:that|it)(?: any ?more)?(?: either)?',
    ),
    'cancel $<x> order',
  ],
  [re('no more (?<x>\\p{L}+) order'), 'cancel $<x> order'],
  [
    re(
      'ich (?:will|möchte|möcht|brauch|brauche) mein(?:e|en)? (?<x>\\p{L}+)[- ](?:angebot|order|gebot|limit)(?: bei \\d[\\d.,]*)? nicht mehr',
    ),
    'cancel $<x> order',
  ],
  [
    re('ich (?:will|möchte|möcht|brauch|brauche) (?:den|meinen) stopp? (?:beim|bei|auf|vom|für) (?<x>\\p{L}+) (?:nicht mehr|nimmer|weg)'),
    'remove the stop on $<x>',
  ],
  [
    re(
      '(?:nimm|mach|hau|zieh|lösch|streich) (?:mir )?(?:den |das |die )?(?<w>stopp?|target|ziel|tp|sl) (?:vom|von|beim|bei|bei meinem|von meinem|auf meinem|auf dem) (?<x>(?:\\p{L}+)(?:[- ](?:long|short|trade))?)(?: komplett| ganz)? (?:raus|weg|ab)',
    ),
    'remove the $<w> on $<x>',
  ],
  [
    re(
      '(?:mach|nimm|hau) (?:beim|bei|bei meinem|vom) (?<x>\\p{L}+(?:[- ](?:long|short|trade))?) (?:den |das )?(?<w>stopp?|target|ziel|tp|sl)(?: von \\d[\\d.,]*)? (?:komplett )?(?:raus|weg|ab)(?: (?:komplett )?ohne \\p{L}+)?',
    ),
    'remove the $<w> on $<x>',
  ],
  [
    re('(?<v>remove|pull|kill|nimm|take|drop|cancel|lose|scrap) (?<d>the|that|das|den|my) \\d[\\d.,]* (?<w>target|stop|ziel|stopp|tp|sl)'),
    '$<v> $<d> $<w>',
  ],
  [
    re(
      '(?<=remove .{3,70}?(?:,| and| und) )(?:add|leg|set|setz|put|mach) (?:nen |einen |a |an )?(?<w>stopp?|target|ziel) (?:at|bei|auf|von) (?=\\$?\\d)(?<p>\\$?\\d[\\d.,]*)(?: rein| dazu| in)?',
    ),
    'stop at $<p>',
  ],
  [
    re(
      '(?<=(?:stopp?|target|ziel|limit|order|sl|tp)(?!\\p{L}).{0,40}?)(?:up |down |rauf |runter |hoch )?(?:a (?:wee )?(?:bit|touch) )?(?:from|von) \\$?\\d[\\d.,]* (?:up |down |rauf |runter |hoch )?(?=(?:to|auf|bis) \\$?\\d)',
    ),
    '',
  ],
  [
    re(
      '(?:[,–—]| mate)? ?(?:\\d+x|\\d+) (?:is|feels|was|ist|war) (?:pure |way |just |a touch |a bit |a tad |too |zu |total |echt )+\\p{L}+(?=\\s*[.!]*\\s*$)',
    ),
    '',
  ],
  // More or less money behind it, with a sign.
  [
    re(`(?<x>\\p{L}[\\p{L}&]*(?: (?:long|short|trade))?) (?:margin|sicherheit|collateral) ?(?:\\+|plus ) ?(?<n>\\$?\\d[\\d.,]*)(?! ?%)`),
    'add $$$<n> margin to $<x> trade',
  ],
  [
    re(`(?<x>\\p{L}[\\p{L}&]*(?: (?:long|short|trade))?) (?:margin|sicherheit|collateral) ?(?:[-−–]|minus ) ?(?<n>\\$?\\d[\\d.,]*)(?! ?%)`),
    'take $$$<n> margin out of $<x> trade',
  ],
  [
    re(
      `take (?<n>${USD}|${N}|a hundred|a tenner|a fiver) (?:of|from|out of) (?:the |my )?(?<x>\\p{L}+)(?: (?:trade|long|short))?[- ]margin(?: back)?(?: out| off)?`,
    ),
    'take $<n> margin out of $<x> trade',
  ],
  // One now and one that waits.
  [
    re(
      `(?<v>kauf|buy|get|hol) (?:mir |me )?(?<n>${USD}) (?:of )?(?<x>[^,.;:!?–—\\d]{2,30}?) (?:jetzt|now|sofort|right now) (?:und|and) (?<m>${USD}) (?:bei|at) (?<p>${P})`,
    ),
    '$<v> $<n> $<x> und $<v> $<m> $<x> bei $<p>',
  ],
  [
    re(
      `(?<v>sell|verkauf\\p{L}*) (?<n>\\d[\\d.,]*) (?<x>(?:of my |von meinen |of |meiner )?[^,.;:!?–—\\d]{2,30}?) (?:jetzt|now|right now) (?:und|and) (?:leave |keep )?(?:a limit (?:for|on) )?(?<m>\\d[\\d.,]*)(?: more)?(?: up)? (?:bei|at) (?<p>${P})`,
    ),
    '$<v> $<n> $<x> und $<v> $<m> $<x> bei $<p>',
  ],
  [
    re(
      `(?<=^(?:i want |ich will |please |bitte )?)(?:buy|kauf|kaufen) (?<n>${USD}) (?:of )?(?<x>[^,.;:!?–—\\d]{2,30}?) half (?:now|jetzt|at market) (?:and|und) (?:the other )?half (?:at |with a |as a )?limit (?:at|bei) (?<p>${P})`,
    ),
    'buy half of $<n> $<x> and buy half of $<n> $<x> at $<p>',
  ],
  // All of a kind.
  [re('every (?:single )?(?:open )?(?<k>crypto|stock|losing|winning) (?:trade|position)'), 'all $<k> trades'],
  [
    re(
      '(?:all|alle) (?:two|three|four|five|six|seven|zwei|drei|vier|fünf|sechs|sieben|\\d) (?:open |offenen )?(?<k>trades|positions|positionen)(?: on my account| auf meinem konto)?',
    ),
    'all my $<k>',
  ],
  [re('(?:,| and| und) (?:clear the (?:deck|slate|board|decks)|call it a (?:day|night)|be done(?: with it)?)(?=\\s*[.!]*\\s*$)'), ''],
  [re('(?<=^)(?:nur|only|just) (?:die |the |my )?(?=(?:verlierer|gewinner|losers|winners)(?!\\p{L}))'), 'alle '],
  [re('shorts off the table'), 'close all shorts'],
  [re('longs off the table'), 'close all longs'],
  // Offered at a price.
  [re(`(?:i want to |ich will )?put (?<x>(?:my |the )?(?:\\p{L}+ )?coins) up (?:for sale )?at (?=\\$?\\d|${N})`), 'sell $<x> at '],
  [re('ein stück (?=(?!vom|von|davon)\\p{L}+(?:\\s*[.!]*\\s*$| für mich))'), 'eine Aktie '],
  [
    re(
      '(?:change|update|amend|edit|adjust|ändere?) (?:the |my |die |meine )?(?<x>\\p{L}+)[- ](?:order|bid|limit) (?:to|auf) (?=\\d|\\p{L}+ (?:coins?|shares?|aktien?|münzen?))',
    ),
    'for the $<x> order, make it ',
  ],
  [
    re(
      `(?:move|change|shift|put) (?:the |my )?(?<x>\\p{L}+) (?:order|bid|limit) to (?<p>${P}) and (?:make it|size it to|set the size to|the size to) (?<n>\\d[\\d.,]*)(?: \\p{L}+)?(?=\\s*[.!]*\\s*$)`,
    ),
    'for the $<x> order, make it $<n> coins at $<p>',
  ],
  [
    re(
      '(?:the |my |die |der |meine )?(?:waiting|pending|resting|open|wartende\\p{L}*) (?:buy|sell|bid|sale|order|kauf|verkauf|kauforder|verkaufsorder|limit)(?: order)? (?:for|on|in|für|bei|auf) (?<x>\\p{L}+) (?:can|may|should|could|kann|darf|soll) (?:go|weg|away|raus)(?: (?:too|as well|away|now|auch))*',
    ),
    'cancel $<x> order',
  ],
  [
    re(
      `(?:nur noch |only |just )?(?<n>${N}) (?<u>aktien?|shares?|coins?|münzen?|stück)? ?(?:statt|anstatt|instead of|rather than) ${N}(?=\\s*[.!]*\\s*$)`,
    ),
    '$<n> $<u>',
  ],
  // An exit, an order nobody needs any more, a swap: in the words people have for it.
  [re('yank|nab|rip(?= (?:\\$|\\d|the|my|out))'), 'pull'],
  [re('outta'), 'out of'],
  [re('crop|shave|prune|clip'), 'trim'],
  [re('near[- ](?=coins?|münzen?|tokens?)'), 'NEAR '],
  [
    re(
      '(?:beim|bei (?:dem|der|meinem)|on the|with the) (?<x>\\p{L}[\\p{L}&]*[- ](?:trade|position|long|short)) (?:jetzt |now |bitte |please )*(?:den ausstieg vornehmen|kasse machen|aussteigen|den ausgang nehmen|cash out|get out)',
    ),
    'schließ den $<x>',
  ],
  [
    re(
      `(?:beim|bei (?:dem|meinem)) trade (?:kasse machen|aussteigen|raus|gewinn mitnehmen),? (?:sobald|wenn) (?<n>${USD}) (?:gewinn|plus|profit) (?:drin|da|erreicht) (?:sind|ist)`,
    ),
    'nimm gewinn bei $<n> gewinn',
  ],
  [re(`buchen? (?:sie |du )?(?:mir )?(?<x>[^,.;:!?–—]{3,60}?) ein`), 'kauf mir $<x>'],
  [
    re(
      '(?:der |die |das |the |my |mein\\p{L}* )?(?:auftrag|order|kauforder|verkaufsorder|buy order|sell order|bid) (?:für|for|on|bei|auf) (?<x>\\p{L}+) (?:wird |is |ist )?(?:nicht (?:mehr|länger) (?:benötigt|gebraucht|nötig|erwünscht)|no longer (?:needed|wanted|required)|not needed (?:any ?more|any longer))',
    ),
    'cancel $<x> order',
  ],
  [
    re(
      '(?:die |the |my |mein\\p{L}* )?(?<x>\\p{L}+)[- ](?:order|kauforder|verkaufsorder|bid) (?:brauch(?:e|t)?|need|will|want) (?:ich |i |es )?(?:nicht mehr|not any ?more|nimmer|nich mehr)',
    ),
    'cancel $<x> order',
  ],
  [
    re('i (?:do not|don[’\\x27]?t|no longer) (?:need|want) (?:the |my |that )?(?<x>\\p{L}+) (?:order|bid|sale) ?(?:any ?more|any longer)?'),
    'cancel $<x> order',
  ],
  [
    re(
      '(?<x>(?:meine |my |the )?\\p{L}+ (?:verkaufs|kauf|buy |sell )?order), (?:scrap|bin|kill|ditch|drop|cancel|streich|vergiss) (?:it|that|die|sie)(?:,? (?:i[’\\x27]?ve |i )?changed my mind)?',
    ),
    'cancel $<x>',
  ],
  [
    re(
      '(?:cross out|strike out|strike off|scratch|void|retract|rescind|take back|withdraw|call off) (?:the |my )?(?<x>\\p{L}+) (?:sale|sell|buy|order|bid|offer|limit)',
    ),
    'cancel $<x> order',
  ],
  [re('(?:waiting|pending) (?:stuff|things|ones|bits)'), 'waiting orders'],
  [
    re(
      '(?:wechseln?|tausche?n?|convert|change|swap|exchange|return|turn) (?:sie )?(?<x>[^,.;:!?–—]{3,50}?(?:coins?|münzen?)) (?:in|into|for|to|back to|back into|gegen|zu) (?:us-?)?(?:dollars?|cash|money|bargeld|usd)(?:, (?:all|alle) (?:\\p{L}+ ){1,3}(?:of them|davon))?',
    ),
    'sell $<x>',
  ],
  [
    re(
      '(?<x>(?:the |my |die |meine )?(?:real |echten? )?\\p{L}+(?:[- ](?:coins|münzen))?) (?:bitte )?(?:to|into|in|zu) (?:cash|dollars?|bargeld|geld)(?=\\s*(?:[.,;:!?–—]|$)|\\s(?:and|und|then|dann))',
    ),
    'sell $<x>',
  ],
  [re('greif(?:en|e|t)? (?:wir |ich )?(?:mit|für) (?<n>[^,.;:!?–—]{3,40}?) zu'), 'kauf für $<n>'],
  [
    re(
      `(?:den|the|my|meinen) (?<x>\\p{L}+)[- ](?:verkaufspreis|kaufpreis|limitpreis|sell price|buy price|limit price) (?:korrigieren|ändern|setzen|legen|change|set|stell\\p{L}*) (?:wir |ich |bitte )?(?:auf|to) (?<p>${P})`,
    ),
    'move $<x> order to $<p>',
  ],
  [
    re(
      'tauschen? (?:sie |mir |bitte )*(?<x>(?:meine |die )?\\p{L}+(?:[- ](?:münzen|coins))?) (?:vollständig |komplett |alle |ganz )*(?:gegen|in|für) (?<y>\\p{L}+)[- ](?:münzen|coins)',
    ),
    'sell $<x> coins and buy $<y> coins with the proceeds',
  ],
  [
    re('(?<x>\\p{L}+) (?:coins|münzen) (?:out|raus|weg), (?<y>\\p{L}+) (?:coins|münzen) (?:in|rein|her)'),
    'sell $<x> coins and buy $<y> coins with the proceeds',
  ],
  [
    re(
      '(?:and |und |, )(?:then |dann )?(?:shove|chuck|stick|put|throw|dump|roll|move|steck|schieb|pack|hau|leg)? ?(?:the cash|the money|every cent|all of it|the lot|what(?:ever)? comes back|what(?:ever)? (?:that|it) (?:brings|raises|makes)(?: in)?|die kohle|das geld|den ertrag|alles)(?: komplett| ganz| back| direkt| straight)* (?:in|into|to|auf) (?:real |echte |some )?(?<y>\\p{L}+) (?<c>coins|münzen|shares|aktien)',
    ),
    ' and put the proceeds into $<y> $<c>',
  ],
  [
    re(
      `(?<=(?:sell|dump|verkauf\\p{L}*|close|cash out|offload) )(?<h>half|a third|a quarter|die hälfte|all|alle) (?:of |von )?(?<m>my|meine[nr]?|the|den|der) ${N} (?=(?:real |echten? |spot )*\\p{L}+(?: spot)? (?:coins?|münzen))`,
    ),
    '$<h> of $<m> ',
  ],
  [
    re(
      `(?<=(?:sell|dump|verkauf\\p{L}*|trim|close|take|cut) .{3,50}?)(?:,| and| und| but)? (?:keep|leave|behalte?|lass) (?:the other |the remaining |die anderen |the last )?${N}(?: (?:running|open|coins|of them|alone|laufen|offen|stehen))?(?=\\s*[.!]*\\s*$)`,
    ),
    '',
  ],
  // Money behind it, said from the trade's side, or from the margin's.
  [
    re(
      `(?:dem|the|give the|give my) (?<x>\\p{L}[\\p{L}&]*[- ](?:trade|long|short|position)) (?:spendier\\p{L}*|gönn\\p{L}*|geb\\p{L}*|gib|gibst)(?: du| wir| ich| bitte)* (?<n>${USD}) (?:extra |mehr |more )?(?:margin|sicherheit|collateral)`,
    ),
    'add $<n> margin to $<x>',
  ],
  [
    re(
      `(?:pull|take|get|hol|nimm|draw) (?<n>${USD}|${N}) (?:back )?(?:out of|from|off|aus|out) (?:the |my |der |dem |meiner )?(?<x>\\p{L}[\\p{L}&]*)(?: (?:trade|long|short))?[- ](?:margin|sicherheit|collateral)(?: (?:back )?(?:out|raus|off))?`,
    ),
    'take $<n> margin out of $<x>',
  ],
  // Turned round.
  [
    re(
      '(?:den |die |das |the |my |mein\\p{L}* )?(?<x>\\p{L}[\\p{L}&]*(?: trade)?) (?:ab sofort |ab jetzt |now |bitte |lieber |jetzt )*(?:long statt short|short statt long|long instead of short|short instead of long)',
    ),
    'flip $<x>',
  ],
  [re('stell(?:e|en sie)? (?<x>(?:meinen |den )?(?:\\p{L}+[- ])?(?:trade|position)) (?:auf|nach) (?:short|long) um'), 'flip $<x>'],
  [
    re(
      '(?<x>\\p{L}[\\p{L}&]* (?:short|long)) (?:aint|ain[’\\x27]t|isn[’\\x27]t|is not|is) [^,.;:!?]{3,40}? flip it(?: (?:long|short|around|over))?',
    ),
    'flip $<x>',
  ],
  // Winners and losers.
  [re('(?:die )?gewinner raus,? (?:die )?verlierer (?:bleiben|behalten|lassen)'), 'close all winners'],
  [re('(?:die )?verlierer raus,? (?:die )?gewinner (?:bleiben|behalten|lassen|laufen lassen|laufen)'), 'close all losers'],
  [
    re(
      '(?<=^(?:ey |hey |also |so )?)(?:(?:ich )?(?:hab |habe )?kein(?:en)? bock mehr auf|sick of|tired of|fed up with|had enough of|genug von) [^,.;:!?]{3,40}?,? (?=(?:hau|close|schmeiß|mach|nuke|kill|dump|get|sell|schließ|bin) )',
    ),
    '',
  ],
  [re('stand (?<x>(?:the |my )?\\p{L}+ (?:trade|long|short|position)) down'), 'close $<x>'],
  [re('shut (?<x>(?:the |my )(?:\\p{L}+ )?(?:trade|long|short|position)) down'), 'close $<x>'],
  // What it moves by, and where that ends.
  [
    re(
      `(?<=(?:stop|stopp|sl|target|ziel|tp|limit) )(?:up|down|rauf|runter|hoch) (?:\\$ ?)?${N} ?(?:dollars?|bucks|points?|punkte)? (?:to|auf) (?=\\$?\\d)`,
    ),
    'to ',
  ],
  [
    re(
      `(?:needs to|should|has to|must|soll|muss) (?:come|go|move|be)(?: in)? (?=(?:\\$ ?)?${N} ?(?:dollars?|bucks|points?|punkte)? (?:tighter|closer|wider|higher|lower))`,
    ),
    '',
  ],
  [re('enger (?:ziehen|machen|setzen|stellen)'), 'enger'],
  [re('punkte (?=höher|tiefer|enger|weiter|rauf|runter)'), 'dollar '],
  [
    re(
      `(?:give|gib) (?<x>(?:my |the |dem |meinem )?\\p{L}[\\p{L}&]*(?: \\p{L}+)? stopp?) (?<n>${USD}) (?:more|mehr) (?:room|space|luft|platz)`,
    ),
    'move $<x> $<n> further away',
  ],
  [re('double (?<x>(?:my |the )?\\p{L}[\\p{L}&]*(?: (?:long|short|trade))?) leverage to (?=\\d)'), 'set $<x> leverage to '],
  // Two or three of them, and what each is for.
  [
    re(
      `(?:zwei|two|2) (?:kaufaufträge|käufe|buy orders|buys|bids|limit orders|limitkäufe) (?:für|for|on|in) (?<x>[^,.;:!?–—\\d]{2,25}),? (?:je|jeweils|each|at) (?<n>${USD})(?: each)?,? (?:einer|eine|one|einen) (?:bei|at|zu) (?<p>${P}) (?:und|and) (?:einer|eine|one|einen|the other)? ?(?:bei|at|zu) (?<q>${P})`,
    ),
    'kauf $<x> $<n> bei $<p> und kauf $<x> $<n> bei $<q>',
  ],
  [re('parked (?=at)'), ''],
  // Where it is kept, and that it would be nice: neither changes what is bought.
  [re('(?:ins|in mein|in meinem|in das|im|into my|in my|to my|for my) (?:depot|portfolio|wertpapierdepot)'), ''],
  [
    re(
      "(?:,? (?:das )?(?:wäre|waere|is|ist|are|would be|wär|that[’']?s) (?:auch |just |mir |schon |doch |me )*(?:nett|schön|fein|gut|super|nice|lovely|plenty|enough|fine|grand|perfect|great|recht|genug|lieb|good)(?: (?:for me|by me|too))?)(?=\\s*[.!]*\\s*$)",
    ),
    '',
  ],
  // Somebody leaves the chat, and no trade.
  [re('(?:ich )?bin (?:dann |mal |kurz |jetzt |erstmal )*(?:weg|off|afk|weg hier)(?=\\s*[.!]*\\s*$)'), 'tschüss'],
  [re("(?:i[’']?m|im|am) (?:off|outta here|gone)(?=\\s*[.!]*\\s*$)"), 'bye'],
  // "Down at 134" is where it stands, and no loss of 134.
  [re('(?:down|up|unten|oben|right|over|drüben) (?=(?:at|bei) \\$?\\d)'), ''],
  [re('stop me out (?:of|on|in) (?<x>[^,.;:!?–—\\d]{2,25}?) (?=at|bei|with)'), 'stop for $<x> '],
  [re(`(?:at|with|bei|nach|after) (?<n>${USD}) (?:of|in|an) (?:a )?(?:loss|losses|verlust|minus)`), 'at a loss of $<n>'],
  [re(`(?<n>${N}) (?:of|von) (?:those|these|them|diesen|denen|den) (?!dollars?|bucks|euros?)(?=\\p{L})`), '$<n> of my '],
  [
    re('(?<=waiting |pending |wartende\\p{L}* |offene\\p{L}* )(?<k>buy|sell|purchase|sale|kauf|verkauf)(?! ?-?(?:orders?|auftr|limit))'),
    '$<k> order',
  ],
  [re("(?:d[’']?)?h[aä]l[bf]ti"), 'hälfte'],
  [re('verchauf\\p{L}*|verchouf\\p{L}*'), 'verkaufen'],
  [re('chauf\\p{L}*|chouf\\p{L}*'), 'kaufen'],
  [re('(?:to|zu|in|into) (?:geld|cash|money|bares) (?:machen|turnen|verwandeln|umwandeln)'), 'verkaufen'],
  [
    re(
      '(?:an?|one|ein(?:e[nr]?)?) (?<u>ounces?|shares?|barrels?|coins?|unzen?|aktien?|fass|fässer|stück) (?:and a half|und eine halbe|und ne halbe|und ein halbe[sr]?)',
    ),
    '1.5 $<u>',
  ],
  [re(`(?<!\\d )(?:one|a|ein(?:e[nr]?)?) and a half (?=ounces?|shares?|barrels?|coins?|unzen?|aktien?)`), '1.5 '],
  [
    re(
      `(?<=.{12,90}(?:,|and|und|but|aber|–|—) ?)(?:and )?(?:give up|quit|bail|throw in the towel|tap out|admit defeat|i[’']?m wrong|call it a day|gib auf|aufgeben) (?:if|when|once|wenn|falls|sobald) (?:it|the price|es|er|der preis|der kurs) (?:climbs?|rises?|goes|falls?|drops?|gets?|hits?|touches|reaches|steigt|fällt|geht|erreicht)(?: (?:up|down|back|auf|über|unter|to|at|above|below|past|under|over))* (?=\\$?\\d|${N})`,
    ),
    'stop at ',
  ],
  [
    re('(?<=(?:trade|position|long|short|wette) (?:bei|at) \\$?\\d[\\d.,]*\\d) (?:automatisch|automatically) (?:zu|closed|close|shut)'),
    ' take profit',
  ],
  // Money behind a trade, named once for both.
  [
    re(
      `(?<=(?:margin|sicherheit|collateral|einsatz)(?!\\p{L}).{2,60}(?:and|und|,|then|dann) )(?<v>steck|pack|leg|schieb|gib|put|add|stick|throw|move|drop)(?<w>e?) (?<n>${USD}) (?:in|into|to|on|onto|auf|zu|behind|hinter) (?<x>(?:my |the |den |die |das |mein\\p{L}* )?[^,.;:!?–—\\d]{2,24}? ?(?:long|short|trade|position))(?: (?:rein|drauf|dazu|in))?(?=\\s*(?:[.,;:!?–—]|$))`,
    ),
    'add $<n> margin to $<x>',
  ],
  [
    re(
      `(?:nimm|zieh|hol|take|pull|move|shift|get|schieb) (?<n>${USD}) (?:of )?(?:margin|collateral|sicherheit|einsatz) (?:raus )?(?:aus|vom|von|from|out of|off) (?<x>[^,.;:!?–—\\d]{2,30}?)(?: (?:raus|heraus|weg|out|ab))? (?:and|und),? (?:pack|leg|steck|schieb|put|add|stick|move|throw|gib) (?:sie|es|das|it|them|that|those|die) (?:auf|in|zu|to|on|onto|into|behind|bei) (?<y>[^,.;:!?–—\\d]{2,30}?)(?: (?:drauf|rein|dazu))?(?=\\s*(?:[.,;:!?–—]|$))`,
    ),
    'take $<n> margin out of $<x> and add $<n> margin to $<y>',
  ],
  [
    re(
      `(?<=^)(?<n>${N}|${USD}) (?:margin|sicherheit|collateral) (?:in|into|to|onto|auf|zu|hinter|behind) (?<x>(?:my |the |den |die |das |mein\\p{L}* )?[^,.;:!?–—\\d]{2,24}?[ -](?:trade|position))(?=\\s*(?:[.,;:!?–—]|$))`,
    ),
    'add $<n> margin to $<x>',
  ],
  [
    re(
      `(?<x>\\p{L}[\\p{L}&]*(?: (?:long|short|trade))?) (?:[-−–] ?|minus )(?<n>\\$?\\d[\\d.,]*)(?: ?(?:dollars?|bucks|\\$))? (?:margin|sicherheit|collateral)`,
    ),
    'take $$$<n> margin out of $<x>',
  ],
  // Both of the orders.
  [
    re(
      '(?<=^(?:(?:please|bitte|also|ok|yo|ey) )?)(?:schmei(?:ß|ss)|nimm|cancel|kill|pull|scrap|streich\\p{L}*|lösch\\p{L}*|storn\\p{L}*|drop|bin|wirf|hau|remove) (?<a>(?:my |the |mein\\p{L}* |die |den )?\\p{L}+) (?:and|und|&) (?<b>(?:my |the |mein\\p{L}* |die |den )?\\p{L}+)[- ](?:orders?|auftr\\p{L}*|limits?)',
    ),
    'cancel $<a> order and cancel $<b> order',
  ],
  // "Out of my coins make Ether": all of them go, and what they bring in buys the other.
  [
    re(
      '(?:aus|from) (?:meinen|den|all(?:en)? meinen|my|all my) (?<x>(?:\\p{L}+[- ])?(?:münzen|coins)) (?:bitte |please |now |jetzt )?(?:make |mach )?(?<y>\\p{L}+[- ](?:münzen|coins)) machen',
    ),
    'verkaufe meine $<x> und kauf vom erlös $<y>',
  ],
  // The trade is what goes, and the coins stay; and the other way round.
  [
    re(
      `(?<=(?:trade|long|short|position)(?!\\p{L}).{0,40}?)(?:,|;| –| —)? (?:and |but |und |aber |just )?(?:leave|keep|lass|behalte?|hands off|finger weg von)(?: mir)? (?:my |the |meine |die |den )?(?:${N} )?(?:spot |solana |\\p{L}{3,8}[- ])?(?:coins?|münzen|spot|bag)(?: \\p{L}+){0,2}(?=\\s*[,.;:!?]|$)`,
    ),
    '',
  ],
  [
    re(
      `(?<=(?:trade|long|short|position)(?!\\p{L}).{0,40}?)(?:,|;| –| —)? (?:and |but |und |aber )?(?:my |the |meine |die )?(?:${N} )?(?:spot )(?:\\p{L}{3,8} )?(?:coins? |münzen )?(?:bleiben|bleibt|stays?|behalte ich|remain)(?: \\p{L}+){0,2}(?=\\s*[,.;:!?]|$)`,
    ),
    '',
  ],
  [
    re(
      `(?<=(?:spot|coins?|münzen)(?!\\p{L}).{0,40}?)(?:,|;| –| —)? (?:and |but |und |aber )?(?:finger weg vo[mn]|hands off|don[’']?t touch|nicht anfassen|(?:der|the|den)(?= [^,.;:!?]{3,20} (?:bleibt|stays|läuft|soll))) (?:(?:the|my|dem|den|meinem) )?(?:\\p{L}{3,8} )?(?:trade|long|short|position)(?: (?:bleibt|stays|läuft|soll)(?: (?:offen|open|an|weiter|laufen|bleiben|on))*)?(?=\\s*[,.;:!?]|$)`,
    ),
    '',
  ],
  [re('sei(?:en sie)? so (?:gut|lieb|nett|freundlich)(?: und)?'), 'bitte'],
  [re('nu (?=aber |mal |mach |is |ist |gloob|glaub|hau )'), ' '],
  [re('(?:do |make |pull )?a one[- ]?eighty (?:on|with) '), 'flip '],
  [re('(?:eine )?180[- ]?grad[- ]?(?:wende|drehung) (?:beim|bei|mit) '), 'dreh '],
  [re('(?:schreib|notier|vermerk)(?: mir| bitte| ordentlich| mal| schnell| dir)* (?:auf ?)?: ?(?=\\p{L})'), ''],
  [re('one (?:further|more|additional|extra) (?=\\p{L})'), '1 more '],
  [re("(?:,) to (?:add to|go with|join) (?:the|my) (?:\\p{L}+|\\d+)(?: (?:i have|i[’']ve got|there))?(?=\\s*[,.;:!?]|$)"), ''],
  // "Close my oldest, wait no, close my newest instead": the last word only says once more that it was put right.
  [
    re(
      '(?<=(?:wait|no|actually|sorry|scratch that|nee|nein|warte|quatsch)(?!\\p{L})[^.!?]{3,80}) (?:instead|stattdessen)(?=\\s*[.!]?\\s*$)',
    ),
    '',
  ],
  // The other of the two stays as it is.
  [
    re(
      '(?<=(?:spot|coins?|münzen)(?!\\p{L}).{0,60}?)(?:,|;| –| —)? (?:and |but |und |aber )?(?:(?:leave|keep) (?:the|my) (?:leveraged|trade|position|futures?|long|short)(?: [\\p{L}]+){0,2}? (?:alone|open|untouched|running|as is|be)|(?:lass|behalte?) (?:den|die|meinen?) (?:gehebelten |hebel-?)?(?:trade|position|long|short)(?: \\p{L}+)?(?: (?:offen|laufen|in ruhe|stehen))?|(?:\\p{L}+ )?(?:trade|position) (?:lassen|behalten|bleibt))(?=\\s*[,.;:!?]|$)',
    ),
    ', keep the trade',
  ],
  [
    re(
      "(?:,|;| –| —)? ?(?:and |but |und |aber )?(?:the |die |my |meine )?(?:coins?|münzen) (?:i want to (?:hang on to|hold on to|keep)|i[’'](?:m keeping|ll keep)|stay|bleiben|will ich behalten|behalte ich)(?=\\s*[,.;:!?]|$)",
    ),
    ', keep the coins',
  ],
  [re('hang on to|hold on to'), 'keep'],
  [
    re(
      `(?<x>(?:${N}(?:[- ]?fach|[- ]?mal|[- ]times|x)|\\d+x)(?: leverage| hebel)?) (?:beim|on|bei|bei der|auf|on the) (?<m>[\\p{L}&]+) (?:is|ist|feels|wird) (?:mir |me |for me |a bit |etwas |bisschen )*(?:zu|too) \\p{L}+(?: for me| mir)?[,.;–—]+ (?:mach|make it|make that|lieber|geh auf|take it to|mach da|bring it to) (?<y>\\d+|\\p{L}+?)e?(?=\\s*[,.;:!?]|$)`,
    ),
    'set $<m> to $<y>x',
  ],
  [re('dreh (?:den|ihn|es|das|die|sie) (?:von \\S+ )?(?=runter|hoch|rauf|zurück)'), 'stell '],
  // What it moves by and where it comes to: the price that was named is the one.
  [
    re(
      `(?:by |um )?${USD} (?:(?:higher|lower|up|down|closer|nearer|tighter|näher|enger|rauf|hoch|höher|runter|tiefer|nach oben|nach unten)(?: ran)?) (?:to|auf) (?=\\$?\\d)`,
    ),
    'to ',
  ],
  [re('(?:by half|in half|um die hälfte)[, ]+(?:from \\S+ |von \\S+ )?(?:down )?(?=(?:to|auf) \\S)'), ''],
  // Coins, and what they are turned into.
  [
    re(
      '(?<x>(?:half |all |the rest of |ein viertel |die hälfte )?(?:of )?(?:my|meine[rn]?) (?:\\p{L}+ )?(?:coins?|münzen)) (?:into|in|to) (?:real |echte )?(?<y>(?!cash|money|dollar|geld|bargeld)[\\p{L}]{3,20})(?: coins?)?',
    ),
    'sell $<x> and buy $<y> coins with the proceeds',
  ],
  [re('(?:zu (?:barem|bargeld|cash|kohle|kröten|penunzen)) machen'), 'verkaufen'],
  [re('(?:verscheuern|verhökern|verscherbeln|verklopfen|versilbern|zu geld machen)'), 'verkaufen'],
  [re('(?:von|mit|aus) (?:dem|de) (?:jeld|jeldern)'), 'vom erlös'],
  [re('koof(?:en|st)?'), 'kauf'],
  [re('(?:dazuholen|reinholen|ranholen|dazukaufen|anschaffen|zulegen|einsacken)'), 'kaufen'],
  // Whose money it is.
  [re('(?:meines|unseres) eigenen kapitals|vom eigenkapital|of my own capital|eigenes kapital'), 'margin'],
  [re('(?:zu|in) (?:barem|bargeld|cash|geld|dollars?) (?:machen|umwandeln|verwandeln|tauschen)'), 'verkaufen'],
  [
    re(
      `(?<n>${USD}|\\d[\\d.,]* ?(?:dollar|\\$)) einsatz (?=(?:in |auf |mit )?(?:nen? |einen? )?(?:\\d|(?:zwei|drei|vier|fünf|zehn)(?:er|fach)))`,
    ),
    '$<n> margin ',
  ],
  [
    re(
      `(?:hol|nimm|zieh|take|pull|get|grab|claw)(?: mir| me| back| bitte)* (?<n>${USD}|\\d[\\d.,]* ?(?:dollar|\\$)|(?:ein)?hundert dollar) (?:aus|from|out of|off|von) (?:dem |der |the |my |meiner |meinem )?(?:polster|margin|puffer|cushion|collateral|einsatz|sicherheit\\p{L}*) (?:vom|von|beim|der|des|on|of|for|behind|in)(?: my| the| dem| der)? (?<x>[^,.;:!?–—]{3,30})`,
    ),
    'take $<n> margin out of $<x>',
  ],
  [
    re(
      `(?:if|wenn|once|when|sobald|as soon as) half (?:of )?my (?:stake|margin|money) is gone, (?:pull the plug|get me out|close it|out)(?: automatically)?`,
    ),
    'stop at 50% of my margin',
  ],
  [re('(?:clear out|empty) (?:the |my )wallet(?:: every coin goes)?'), 'sell all my coins'],
  [re('her damit'), 'kaufen'],
  [re("(?:yes,? )?(?:i know|ich weiß),? (?:that )?i(?:[’']ve| have) (?:already )?got (?:the |some )?coins(?: already)?"), ''],
  // "Gas" is what heats a house. The coin of that name is written in capitals.
  [re('(?<!(?:natural|nat|erd|the) ?)gas(?! (?:coin|token|perp))'), (all) => (all === 'GAS' ? all! : 'natural gas')],
  // Theirs, by how it is doing and how long it is there.
  [
    re(
      '(?:das |der |die |den |the |my |mein\\p{L}* )?(?:zuletzt[- ]?(?:eröffnete[nr]?|geöffnete[nr]?|aufgemachte[nr]?|gekaufte[nr]?)|last[- ]opened|most recently opened)(?: (?:one|trade|position))?',
    ),
    'the newest trade',
  ],
  [
    re(
      "(?:the |my )?(?:one|trade|position)?(?:(?: that| which|whatever)[’']?s|(?: that| which|whatever) (?:has|have))? been (?:sitting |hanging |open |running |lying |on )+(?:there |around )?(?:the )?longest",
    ),
    'the oldest trade',
  ],
  [re('(?:den|der|die|das) (?:mit dem )?(?:am )?längsten (?:offen\\p{L}*|laufend\\p{L}*)(?: trade)?'), 'den ältesten trade'],
  [
    re(
      "(?:alles|alle|everything|anything|all|whatever)(?: trades?| positions?)?,? (?:was |that |which |that is |that[’']s )?(?:gerade |currently |jetzt )?(?:rote zahlen schreibt|rot ist|im roten ist|printing red|showing red|bleeding)",
    ),
    'alle trades im minus',
  ],
  [
    re("die mit gewinn|die im gewinn|the ones? (?:that are |that[’']re )?(?:in profit|making money)|(?:everything|all) that[’']?s winning"),
    'alle trades im plus',
  ],
  [re('(?:the |my )?(?:trade|one|position) mit dem (?:meisten|größten) gewinn|trade with the most profit'), 'best trade'],
  [re('(?<=(?:dem|den|der) )trade mit dem (?:meisten|größten) gewinn'), 'besten trade'],
  [re('gewinntrade'), 'gewinner trade'],
  [re('den (?<x>\\p{L}+) mit dem (?<n>zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|zwanzig)fachen hebel'), 'den $<x> trade'],
  [re('hebel-(?<x>bitcoin|btc|ether|ethereum|eth|solana|sol)'), '$<x> trade'],
  [
    re('wallet-(?<x>\\p{L}+)|(?<y>\\p{L}+) aus der wallet|(?<z>\\p{L}+) in (?:my|the) wallet'),
    (...found) => {
      const n = named(found);
      return `${n['x'] ?? n['y'] ?? n['z']!} coins`;
    },
  ],
  [
    re('the (?<x>\\p{L}+) i (?:actually |really )?own(?:,? not the leveraged one)?|what i hold outright'),
    (...found) => (named(found)['x'] ? `the ${named(found)['x']!} coins` : 'my coins'),
  ],
  [re('(?<x>\\p{L}+),? (?:but )?the coins,? not the (?:long|short|trade)'), '$<x> coins'],
  [re('my (?:little |small |tiny )?stash'), 'my coins'],
  // It is over.
  [
    re(
      `${START}(?:ciao|bye|bye bye|goodbye|farewell|tschüss|tschüs|adieu|adios|so long|servus|auf wiedersehen|time to say goodbye to|say goodbye to|say bye to),? (?:to )?${MY}${OVER}`,
    ),
    close,
  ],
  [re(`${START}${MY},? (?:over and out|out of here|and goodbye|ciao|tschüss|gone)${OVER}`), close],
  [
    re(
      `${START}(?:ende gelände|schluss|aus und vorbei|ende|feierabend) (?:beim|bei|mit|für|with|for) (?:dem zocken auf |dem gezocke (?:auf|mit) )?${MY}${OVER}`,
    ),
    close,
  ],
  [re(`${START}${MY},? für beide ist (?:schluss|ende|feierabend)${OVER}`), close],
  [re(`(?:kann |soll |darf )?${MY} (?:bitte |endlich |jetzt )?geschichte sein`), close],
  [re(`${START}(?:nothing|no) (?<x>short|long) (?:survives|stays|makes it|lives)(?: \\p{L}+){0,3}${OVER}`), 'close out all $<x>s'],
  [re(`${START}no more (?<x>shorts|longs)(?: for me)?,? (?:clear|close|kill|shut) (?:them|em)(?: all)?`), 'close out all $<x>'],
  [re(`${START}${MY} (?:gets|get|bekommt|kriegt) (?:the boot|the chop|the axe|den laufpass)`), close],
  [
    re(
      `(?:termination (?:for|of)|get rid of|say no to|unwind|liquidate|liquidiere|offload|ditch|dump|wrap up|clear out|give up|sell me out of|get me out of|i[’']?m done (?:with|holding(?: my breath over)?)|i[’']?ve had enough of|i[’']?m through with|i am done with|had it with) (?!(?:it|them|that|half|all of it|a )(?!\\p{L}))${MY}(?=\\s*(?:[.,;:!?–—]|$)| (?:and|und|if|when|once|at|for|please|now|today|tonight|before|because) )`,
    ),
    (all, ...found) => (/\d| if | when /i.test(all) ? all : shut(named(found)['x']!)),
  ],
  [re(`${MY} (?:will|möchte|mag) ich nicht mehr (?:sehen|haben|behalten)`), close],
  [re(`${START}(?:ich hab(?:e)? genug|ich hab(?:e)? die (?:nase|schnauze) voll) (?:von|vom) ${MY}${OVER}`), close],
  [re(`${START}${MY}(?: trade)?: (?:finished|done|over|reißleine|ende|schluss|fertig|vorbei|raus|weg)${OVER}`), close],
  [
    re(
      `${START}${MY} (?:reißleine|zu damit|weg damit|fort damit|raus damit|ab zur kasse|bitte versilbern|versilbern|kündigen|liquidieren|loswerden|wieder dichtmachen|dichtmachen|eindampfen|abstoßen)${OVER}`,
    ),
    close,
  ],
  [
    re(
      `${START}${MY}, (?:grab it|bank it|take the money(?: and run)?|bag it|pocket it|reißleine|(?:zu|weg|fort|raus) damit|ab zur kasse|both of them gone)${OVER}`,
    ),
    close,
  ],
  [re(`(?:make|mach) (?<x>(?:my |the |die |meine )coins|die münzen|meine münzen) (?:liquid|flüssig|zu geld|into cash)`), 'sell all $<x>'],
  [
    re(
      `(?:turn|convert|change) (?<q>half|a third|a quarter|all|${N}) (?:of )?(?<x>my coins|the coins|my [\\p{L}]+ coins) (?:in)?to (?:cash|dollars|money)`,
    ),
    'sell $<q> of $<x>',
  ],
  [re(`(?<x>(?:die |meine )?(?:\\p{L}+[- ])?münzen) zur hälfte (?:zu (?:dollar|geld)|verkaufen|weg|raus)`), 'verkaufe die hälfte von $<x>'],
  [re(`${MY} zur hälfte (?:entschärfen|abstoßen|verkaufen|schließen|zumachen|abbauen|weg|raus)`), 'schließe die hälfte von $<x>'],
  // How much of it is left.
  [
    re(
      `(?:of|from|von|vom) ${MY},? (?:i[’']?d (?:like to |want to |rather )?|i (?:want to |only want to )|i[’']?ll |will ich |möchte ich |würde ich )(?:keep|hold|leave|behalte\\p{L}*) (?:just |only |nur )?(?<q>${share})(?: behalten)?`,
    ),
    (...found) => lessen(named(found)['x']!, named(found)['q']!),
  ],
  [
    re(`i (?:only )?want (?:only |just )?(?<q>${share}) of ${MY} (?:left )?(?:running|open|left|to stay|kept)`),
    (...found) => lessen(named(found)['x']!, named(found)['q']!),
  ],
  [
    re(`(?:keep|leave me|behalte|lass mir) (?:only |just |nur )(?<q>${share}) (?:of |vom |von )${MY}${OVER}`),
    (...found) => lessen(named(found)['x']!, named(found)['q']!),
  ],
  [
    re(`take some risk off (?<x>(?:the |my )[^,.;:!?–—\\d]{2,30}?)[:,]? (?:and )?(?:sell|close|trim) (?<q>[^,.;:!?–—]{2,20})`),
    'close $<q> of $<x>',
  ],
  [
    re(
      `a (?:little )?bit less (?:on|of) (?<x>(?:the |my )[^,.;:!?–—\\d]{2,30}?),? (?:say|let[’']?s say|maybe|like) (?<q>[^,.;:!?–—]{2,20})`,
    ),
    'close $<q> of $<x>',
  ],
  [re(`kleiner schnitt beim (?<x>\\p{L}+)[:,]? (?<q>[^,.;:!?–—]{2,20})`), 'schließe $<q> vom $<x> trade'],
  [
    re(`teilverkauf (?:(?:beim|vom|bei) )?(?<x>[\\p{L}]+(?:[- ](?:short|long|trade|coins))?)[,:]? (?<n>\\d[\\d.,]*)(?: \\p{L}+)?`),
    'schließe $<n> vom $<x>',
  ],
  [re(`(?:die )?(?<x>[\\p{L}]+(?:[- ](?:short|long|trade|coins|münzen))?),? minus (?:half|die hälfte)`), 'close half of $<x>'],
  [
    re(
      `(?<n>${N}) (?:von|of|out of|von den|of my|of the) (?<a>${N}) (?<x>[\\p{L}]+)[- ](?<u>aktien|shares|coins|münzen|unzen|fass) (?:abgeben|verkaufen|loswerden|abstoßen|weg|raus|can go)`,
    ),
    'verkaufe $<n> $<x> $<u>',
  ],
  [
    re(
      `(?<x>half|die hälfte|a third|a quarter|ein drittel|ein viertel|drei viertel|three quarters) (?:of |vom |von )?(?<y>[^,.;:!?–—\\d]{2,35}?) (?:darf kasse machen|kassieren|einsacken|will ich sichern|möchte ich sichern|can go,? (?:the other )?half can stay|zu geld machen|eintüten)`,
    ),
    'close $<x> of $<y>',
  ],
  [
    re(`(?:beim|bei) (?<y>[^,.;:!?–—\\d]{2,35}?) die hälfte (?:kassieren|einsacken|mitnehmen|sichern|eintüten|rausnehmen)`),
    'schließe die hälfte von $<y>',
  ],
  [
    re(
      `(?:von|bei|of|on) (?:der |dem |meiner |meinem |my |the )?(?<x>[^,.;:!?–—\\d]{2,30}?) (?:reichen|genügen|reicht|genügt)(?: mir)? (?<n>${N})(?: (?:coins|stück|münzen|aktien|unzen|shares))?(?:,? (?:den |der |the )?(?:überschuss|rest)[^,.;]{0,20})?${OVER}`,
    ),
    'reduce my $<x> trade to $<n>',
  ],
  [re(`(?:beim|bei) (?<x>[^,.;:!?–—\\d]{2,30}?) (?:reichen|genügen) (?<n>${N}) statt (?<m>${N})`), 'reduce my $<x> trade to $<n>'],
  [re(`lass mir (?:nur|bloß|only) (?<n>${N}) (?<x>\\p{L}+) (?:im|in dem|vom) (?<w>short|long|trade)`), 'reduce my $<x> $<w> to $<n> $<x>'],
  [
    re(`out of my (?<m>${N}) (?<x>\\p{L}+) coins i(?: want to|[’']d like to)? (?:be left with|keep|have) (?<n>${N})`),
    'reduce my $<x> coins to $<n> $<x>',
  ],
  // The other way.
  [re(`(?:beim|bei|auf) (?<x>[^,.;:!?–—\\d]{2,35}?) (?:wechsle?|wechsel|tausche?) ich die seite`), 'flip $<x>'],
  [
    re(`${START}(?<x>[^,.;:!?–—\\d]{2,35}?):? from (?<a>bull to bear|bear to bull|long to short|short to long)`),
    (...found) => `flip ${named(found)['x']!} to ${/to (?:bear|short)/i.test(named(found)['a']!) ? 'short' : 'long'}`,
  ],
  [
    re(
      `${START}(?<x>(?:the |my )[^,.;:!?–—\\d]{2,35}?) (?:should|has to|needs to|must) (?:go|run|face|point) (?:in )?the (?:other|opposite) (?:direction|way)`,
    ),
    'flip $<x>',
  ],
  // Margin.
  [re(`(?<n>${USD}) (?:of )?(?:margin|collateral) back to me`), 'take $<n> margin out'],
  [re(`aus dem (?<x>\\p{L}+)-polster (?<n>${USD}) (?:zurückholen|rausholen|nehmen|holen|abziehen)`), 'take $<n> margin out of $<x> trade'],
  [
    re(
      `(?:bei|beim) (?<x>[^,.;:!?–—\\d]{2,30}?) (?:hängt|steckt|liegt) (?:mir )?(?:zu viel|viel) (?:fest|drin|geld)?,? (?:hol|nimm|zieh) (?<n>\\d[\\d.,]*)(?: dollar)? (?:raus|ab|zurück)(?:, position bleibt)?`,
    ),
    'take $$$<n> margin out of $<x> trade',
  ],
  [
    re(`${MY} can (?:manage|do|live|cope|get by) with (?<n>${N}|${USD}) less (?:collateral|margin)`),
    (...found) =>
      `take ${/\$|dollar|bucks/i.test(named(found)['n']!) ? '' : ''}${named(found)['n']!}${/\$|dollar|bucks|usd/i.test(named(found)['n']!) ? '' : ' dollars'} margin out of ${named(found)['x']!}`,
  ],
  [re(`release (?<n>${N}) of the money (?:locked|tied up|stuck) in ${MY}${OVER}`), 'take $<n> dollars margin out of $<x>'],
  [
    re(`${MY} (?:bekommt|kriegt|gets?|braucht) (?:noch )?(?<n>${USD}) (?:nachschuss|top[- ]?up|extra margin|mehr margin)`),
    'add $<n> margin to $<x>',
  ],
  [re(`feed ${MY} (?:another |with )?(?<n>${USD})(?: so it can breathe| to breathe)?`), 'add $<n> margin to $<x>'],
  // Leverage.
  [re('double(?:d)?[- ]edged'), 'risky'],
  [re(`(?:i want |ich will )?more oomph on ${MY}, (?:make it|mach) (?<n>${N} ?x)`), 'set the leverage on $<x> to $<n>'],
  [re(`${MY} gets no more than (?<n>${N} ?x)(?: from me)?`), 'set the leverage on $<x> to $<n>'],
  // Where it ends by itself.
  [
    re(
      `(?:raise|move|push|lift|lower|set|put|bring|shift) (?:the |my )?(?<x>[^,.;:!?–—\\d]{2,25}?) (?:finish line|goal line|goalpost|goalposts|ceiling|gewinnmarke) (?:up |down )?(?:to|at) (?=\\$?\\d)`,
    ),
    'set the $<x> target to ',
  ],
  [re('(?:gewinnmarke|zielmarke|ceiling|goal line)(?: (?:bei|at))? (?=\\$?\\d)'), 'target '],
  [re('(?:the )?(?:floor|safety net|untergrenze|boden) (?:at|of|bei) (?=\\$?\\d)'), 'stop at '],
  [re('(?:a |an? |ein |das )?(?:netz|sicherheitsnetz|auffangnetz) (?:bei|at) (?=\\$?\\d)'), 'einen stop bei '],
  [
    re(`(?:the )?(?:reißleine) (?:bei|at) (?<n>${P}k?)(?: ziehen)?|bei (?<m>${P}k?) (?:bitte )?die reißleine ziehen`),
    (...found) => `stop bei ${named(found)['n'] ?? named(found)['m']!}`,
  ],
  [
    re(
      `(?:mustn[’']?t|must not|can[’']?t|cannot|should not|shouldn[’']?t|darf nicht) (?:cost me|lose(?: me)?|mehr als) more than (?<n>${N}|${USD})`,
    ),
    (...found) => `needs a stop at minus ${named(found)['n']!}${/\$|dollar|bucks|usd/i.test(named(found)['n']!) ? '' : ' dollars'}`,
  ],
  [
    re(
      "(?:sorg dafür, dass ich|sorge dafür, dass ich|make sure i(?: don[’']?t)?) (?:höchstens|maximal|nicht mehr als|lose no more than|lose at most|lose more than) (?<n>[^,.;:!?–—]{1,20}?)(?: verliere)?(?=\\s*[.,;:!?–—]|$)",
    ),
    'stop at minus $<n>',
  ],
  [
    re(
      `(?:sobald|wenn|once|when|as soon as) (?<n>${USD}) (?:plus|gewinn|profit|in profit)(?: da| drin)?(?: sind| ist| are there)?,? (?:einsacken|mitnehmen|raus|zumachen|take it|bank it|cash it)`,
    ),
    'target at plus $<n>',
  ],
  [
    re(
      "(?:when|once|as soon as|if) i[’']?m (?<n>[^,.;:!?–—]{1,20}?) up,? (?:call it a day|call it quits|take it|bank it|we[’']?re done|get out|close it|cash in|ring the bell)",
    ),
    'target at plus $<n>',
  ],
  [
    re(
      "(?:when|once|as soon as|if) i[’']?m (?<n>[^,.;:!?–—]{1,20}?) down,? (?:call it a day|call it quits|we[’']?re done|get out|close it|get me out)",
    ),
    'stop at minus $<n>',
  ],
  [
    re(
      `(?:aber |but )?(?:wenn[’']?s|wenn es|if it[’']?s|wenn er|wenn sie) (?<n>${USD}|${N} (?:prozent|percent|%)) (?:minus|im minus|down|verlust) (?:macht|ist|sind|geht),? (?:dann )?(?:raus|weg|zu|out|schluss|zumachen)`,
    ),
    'stop at minus $<n>',
  ],
  [
    re('profit at (?<n>double|twice|triple|three times) (?:the |my )?risk'),
    (...found) => `target ${/triple|three/i.test(named(found)['n']!) ? '3' : '2'}R`,
  ],
  [
    re(
      "(?:i don[’']?t want|ich will) (?:the |my |den |meinen )?(?<x>\\p{L}+)[- ]?(?<w>stop|target|ziel)(?: (?:any ?more|nicht mehr))(?:, (?:delete|remove|kill|drop|cancel|lösch) (?:it|ihn|es))?",
    ),
    'remove the $<w> on $<x>',
  ],
  // The orders that wait.
  [re('(?:wipe|clear|clean out|empty) (?:the |my )?order ?book(?: of mine)?(?: clean)?'), 'cancel all orders'],
  [
    re(
      'alle (?:aufträge|orders|bestellungen)(?:, die (?:noch )?(?:warten|offen sind),?)? (?:in den papierkorb|in den müll|löschen|weg|raus|streichen)',
    ),
    'cancel all orders',
  ],
  [
    re("i[’']?m not going to (?:short|buy|sell|long) (?<x>\\p{L}+) after all, (?:pull|cancel|drop|kill|scrap) (?:it|that)"),
    'cancel my $<x> order',
  ],
  [
    re('(?<x>\\p{L}+) (?:will|möchte) ich (?:doch )?nicht (?:mehr )?kaufen,? (?:auftrag|order) (?:zurück|weg|löschen|raus|stornieren)'),
    'cancel my $<x> order',
  ],
  [re('(?:shortorder|short-order) auf (?<x>\\p{L}+)'), '$<x> short order'],
  [re('(?<x>\\p{L}+) (?:sale|sell) order,? (?:fort|weg|raus) damit'), 'cancel my $<x> order'],
  [re('(?:that |the |my )(?<x>\\p{L}+) (?:sale|purchase) (?:hanging|waiting|sitting|lying) (?:there|around)'), 'my $<x> order'],
  [
    re("(?:the |my )?(?<x>\\p{L}+) coins can go for (?<n>\\d[\\d.,]*)(?: already)?, don[’']?t wait for (?<m>\\d[\\d.,]*)"),
    'change my $<x> order to $<n>',
  ],
  [re("make it (?<n>[\\p{L}\\d.,]+) for the (?<x>\\p{L}+) coins i[’']?m selling"), 'change my $<x> order to $<n>'],
  [
    re('(?:bei|for) (?<x>\\p{L}+) würde ich (?:inzwischen |jetzt )?(?:auch )?(?<n>\\d[\\d.,]*) zahlen,? pass die order an'),
    'change my $<x> order to $<n>',
  ],
  [
    re('der kaufpreis für (?<x>\\p{L}+) (?:darf|soll|kann) (?:auf )?(?<n>\\d[\\d.,]*)(?: runter| hoch| rauf)?'),
    'change my $<x> order to $<n>',
  ],
  [
    re('(?<x>\\p{L}+) (?:erst )?bei (?<n>\\d[\\d.,]*) (?:einsammeln|kaufen|holen) statt (?:bei )?(?<m>\\d[\\d.,]*)'),
    'change my $<x> order to $<n>',
  ],
  [re('only (?<n>[\\p{L}\\d.,]+) (?<x>\\p{L}+) on that order(?:, not (?:[\\p{L}\\d.,]+))?'), 'change my $<x> order to $<n> $<x>'],
  // What one thing brings pays for the next.
  [
    re(
      '(?:alle |meine |die )?(?<x>\\p{L}+) (?:münzen|coins) (?:direkt )?(?:tauschen|umtauschen|wechseln) (?:gegen|in) (?<y>\\p{L}+)(?: coins| münzen)?|(?:convert|swap|exchange|switch|trade) (?:die |all |my |the )*(?<v>(?!(?:my|the|all|die)(?!\\p{L}))\\p{L}+) coins (?:direkt |directly |straight )?(?:in|into|for|to) (?<w>(?!something)\\p{L}+)(?: coins)?',
    ),
    (...found) => {
      const n = named(found);
      return `sell all my ${n['x'] ?? n['v']!} coins and put the proceeds into ${n['y'] ?? n['w']!} coins`;
    },
  ],
  [
    re(
      '(?:whatever|what) (?<x>(?:the |my )[^,.;:!?–—\\d]{2,30}?) (?:pays out|pays|brings in|brings|gives me|is worth),? (?:park|put|stick|invest|move) (?:it |that )?(?:in|into) (?<y>[^,.;:!?–—\\d]{2,30})',
    ),
    'close out $<x> and put the proceeds into $<y>',
  ],
  [
    re(
      '(?:and|und) (?:reinvest|invest|put|park|plough|plow|stick) (?:what|whatever|everything that|all that) (?:comes back|comes out|i get back|i get|frees up|is freed up|gets freed up)(?: of it)? (?:into|in|on) ',
    ),
    'and put the proceeds into ',
  ],
  [
    re(
      '(?:then )?(?:everything|whatever|all) that (?:frees up|comes back|comes out|is freed) goes (?:on|into) (?<y>[^,.;:!?–—\\d]{2,30}?)(?: (?<d>rising|falling|going up|going down))?(?=\\s*[.,;:!?–—]|$)',
    ),
    (...found) => {
      const { y, d } = named(found);
      return `and put the proceeds into ${y!}${d ? (/ris|up/i.test(d) ? ' long' : ' short') : ''}`;
    },
  ],
  [
    re(
      '(?:,|und|and) (?:frei werdendes geld|das freie geld|den erlös|the money|the proceeds) als (?:marge|margin) auf (?:den |die |das )?(?<y>[^,.;:!?–—\\d]{2,30})',
    ),
    ' and add the proceeds as margin to $<y>',
  ],
  // A bet, by where it goes.
  [re('(?:auf )?(?:talfahrt|richtung süden|southbound|heading south|nach süden|down only|bergab)'), 'short'],
  [re('(?:richtung norden|northbound|heading north|nach norden|up only|bergauf)'), 'long'],
  [
    re(
      '(?:my hunch says |my gut says |i think |i bet |i reckon |ich glaube,? |ich wette,? )?(?<x>[\\p{L}&]+(?: (?:gas|oil|500|100))?) (?:drops|falls|sinks|goes down|will fall|will drop|dürfte fallen|fällt|geht runter|wird fallen)[,.;:!–—]+ (?<n>[^,.;:!?–—]{2,25}?) (?:says so|on it|on that|darauf|drauf|says yes)',
    ),
    'short $<x> for $<n>',
  ],
  [
    re(
      '(?:my hunch says |my gut says |i think |i bet |i reckon |ich glaube,? |ich wette,? |ich sehe )?(?<x>[\\p{L}&]+(?: (?:gas|oil|500|100))?) (?:rises|climbs|goes up|will rise|dürfte steigen|steigt|geht hoch|wird steigen|durch die decke gehen)[,.;:!–—]+ (?<n>[^,.;:!?–—]{2,25}?) (?:says so|on it|on that|darauf|drauf|says yes)',
    ),
    'long $<x> for $<n>',
  ],
  [re('auf teureres (?<x>\\p{L}+)'), 'auf steigendes $<x>'],
  [re('auf billigeres (?<x>\\p{L}+)'), 'auf fallendes $<x>'],
  // Theirs to have.
  [
    re(
      "(?:is what i[’']?m after|would suit me fine|i[’']?ll take|i could do with|i wouldn[’']?t mind owning (?:a slice of|some)|i[’']?d like to own|gekauft wie sie stehen|bitte anschaffen|anschaffen|soll bei mir (?:jetzt )?(?:auch )?vorkommen)",
    ),
    'buy',
  ],
  [re('(?:an )?(?<x>\\p{L}+) führt (?:heute |jetzt )?kein weg vorbei[:,]? '), 'kaufe $<x> '],
  [re('is (?<x>\\p{L}+) something i can own outright\\? (?:if so|then|if yes), '), 'buy $<x> coin '],
  [re('queue up '), 'buy '],
  [re("(?:but )?i[’']?m not paying more than (?=\\$?\\d)"), 'at '],
  [re('(?<n>\\d[\\d.,]*) or better(?=[.!]|$)'), 'at $<n>'],
  [re('(?:treppe|leiter) (?:beim|zum|für den) verkauf[:,]? '), 'verkaufe '],
  [
    re("(?:for )?(?:whatever|what) (?<n>[^,.;:!?–—]{2,20}?) (?:gets|buys) me of (?<x>\\p{L}+)(?:, (?:i[’']?ll take|buy))?"),
    'buy $<n> of $<x>',
  ],
  [re('zur seite legen|bereitlegen'), 'kaufen'],
];
/** The sentence with its idioms in plain words. */
export const literal = (sentence: string): string =>
  listed(
    IDIOMS.reduce((s, [from, to]) => {
      const now = typeof to === 'string' ? s.replace(from, to) : s.replace(from, to as (all: string) => string);
      return now === s ? s : now.replace(/ {2,}/g, ' ').trim();
    }, listed(sentence)),
  );
