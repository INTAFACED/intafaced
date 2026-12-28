/** How people talk about it without naming the deed: "ciao Solana long", "nothing short survives the day", "of the Dogecoin short I'd keep just a third". Each in plain words, before `cover-turns.ts`. */
import { named, re, shut, type To } from './cover-turns';

const START = '(?<=^|[.,;:!?–—]\\s?|(?:^|\\s)(?:and|und|then|dann|so|also|ok|okay|yes|ja) )',
  OVER = '(?=\\s*(?:[.,;:!?–—]|$))',
  /** One thing of theirs, said with its own word. */
  MY =
    '(?<x>(?:the |that |my |this |every |all |both |der |die |das |den |dem |mein\\p{L}* |diese\\p{L}* |beide\\p{L}* |alle\\p{L}* )?(?!(?:i|it|me|that|this|es|ich|you|du|him|us|mich|mir)(?!\\p{L}))[^,.;:!?–—\\d]{2,45}?)',
  N =
    '(?:\\d[\\d.,]*\\d|\\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|fünfzehn|zwanzig|dreißig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig|hundert|zwei|ein(?:e[nr]?|s)?)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)',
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
  IDIOMS.reduce((s, [from, to]) => {
    const now = typeof to === 'string' ? s.replace(from, to) : s.replace(from, to as (all: string) => string);
    return now === s ? s : now.replace(/ {2,}/g, ' ').trim();
  }, sentence);
