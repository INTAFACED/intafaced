/**
 * What people wrap around a wish, before `cover.ts` reads it: ways of asking politely, a few sayings put in plain words, and what somebody tells about their
 * day. A saying stands here only if it means that one thing about somebody's own trades. A remark is left out only as a whole, and only when it holds a word
 * from daily life and nothing that an order is made of, that turns it, or that puts it off.
 */
import { patterned } from './patterns';
import { said } from './cover-sayings';
import type { Sort, Word } from './cover-words';

const B = '(?<![\\p{L}\\d])',
  E = '(?![\\p{L}\\d])',
  /** Whole words only. A saying that looks at what comes behind it ends by itself. */
  re = (body: string): RegExp => patterned(`${B}(?:${body})${/(?:\(\?=.*\)| )$/.test(body) ? '' : E}`, 'giu'),
  /** Some words of the same part of the sentence. */
  some = (most: number): string => `(?:(?! and | und |, )[^,.;:]){2,${most}}?`;
const SAYINGS: readonly (readonly [RegExp, string])[] = [
  // Asked politely, and still a wish.
  [re('(?:can|could|cud|would) u'), 'could you'],
  [
    patterned(
      '(?<=^|[.!?,;:—–]\\s*|(?:^|[.!?,;:—–]\\s*)(?:hey|hi|ok|okay|so|and|please|yo|hello|bro|dude|man|mate|hallo|moin|also|und|bitte|guten tag)[ ,]+)(?:would it be possible to|is it possible to|are you able to|(?:can|could|may) (?:we|i|you|ya)(?: please| maybe| perhaps| just| quickly)?(?! have\\b| be\\b| lose\\b| make\\b| see\\b))(?= \\p{L})',
      'giu',
    ),
    'please',
  ],
  [re("s['’]"), 'sie'],
  [/(?<=\p{L} )s(?= \p{Lu}\p{L})/gu, 'das'],
  // Level and safety.
  [re('protective (?:level|order|price)'), 'stop'],
  [re('protective (?=stop)'), ''],
  [re('(?:safety net|sicherheitsnetz|safety stop|sicherungsstopp?|schutzstopp?)'), 'stop'],
  [
    re(
      "so (?:that )?(?:i|we) (?:can(?:no|['’])?t|do(?:n['’]?| no)t|won['’]?t|never) (?:end up |come out |go )?(?:any )?(?:worse than|below|under) (?:what|where) i (?:paid|got in|bought(?: it| in)?|started)",
    ),
    'stop to entry',
  ],
  [re('lock (?:it |this |that |the rest |the remainder )?(?:in )?at (?=(?:break ?even|entry|my entry|cost))'), 'and the stop at '],
  [
    re(
      `sicher(?:n|e|t)?(?: sie)? (?:mir )?(?:bitte )?(?<x>(?:den|die|das|meinen?|mein) ${some(40)}) (?:so )?ab,? (?:so ?)?dass ich (?:damit |dabei |da )?(?:insgesamt )?(?:höchstens|hoechstens|maximal|nicht mehr als)`,
    ),
    'stop bei $<x> wenn ich mehr als',
  ],
  [
    re(
      `(?:pass(?:en)?(?: sie)?(?: bitte)? auf|schau(?:en)?(?: sie)?(?: bitte)?|sorg(?:en?)?(?: sie)?(?: bitte)?(?: dafür)?),? dass ich (?<x>bei ${some(40)}|mit ${some(40)}|beim ${some(40)}) (?:nicht mehr als|höchstens|hoechstens|maximal) (?<n>${some(30)}) (?:verliere|einbüße|einbuesse|einbüsse|verlier)`,
    ),
    'stop $<x> wenn ich $<n> verliere',
  ],
  [re('so (?:that )?i (?:only |can only )?lose (?:max|at most|no more than|a maximum of|maximum|only)'), 'if i lose'],
  [re('(?:einbüße|einbüsse|einbuesse|einbüßen|draufzahle)'), 'verliere'],
  [
    re(
      "(?:ich schlafe sonst nicht|sonst schlafe ich nicht|sonst kann ich nicht schlafen|so i can sleep(?: at night)?|otherwise i (?:can['’]?t|won['’]?t) sleep)",
    ),
    '',
  ],
  [/(?<=\d ?%|percent|prozent|dollars?|points?|cents?) away(?: from (?:the |its )?(?:price|mark|market|current price))?(?!\p{L})/giu, ''],
  [
    re(
      '(?:raus|out|exit) (?:bei|at) (?:plus |\\+ ?)(?<n>\\d+) ?(?:prozent|percent|%) (?:auf den einsatz|auf meinen einsatz|on my margin|on (?:the|my) money|on what i put in)',
    ),
    'take profit bei $<n>% vom einsatz',
  ],
  // Deeds.
  [
    re(
      `(?:exchange|swap|trade) (?!(?:and|und|then|to|at|for|if) )(?<x>(?:all |half )?(?:(?! and )[^,.;:]){0,24}?my ${some(40)}) (?:for|into|to)`,
    ),
    'sell $<x> and put the money into',
  ],
  [
    re(
      `(?:reallocate|rotate|convert|roll|switch) (?<x>(?:100 ?% of |all (?:of )?|half (?:of )?)?my ${some(30)} coins) (?:for|into|to|over to)`,
    ),
    'sell $<x> and put the money into',
  ],
  [
    re(
      '(?:direct|apply|channel|steer|route|stick|chuck|pour|plough|plow|roll) (?<x>the (?:money|proceeds|cash|whole lot)|that (?:money|cash)|whatever comes back|what comes back) (?:straight |right |directly )?(?:into|to|towards|in)',
    ),
    'put the money into',
  ],
  [
    re(
      '(?:put|move|throw|drop) (?:whatever|what) (?:comes back|it releases|it frees(?: up)?|i get(?: back| for it| from it)?|that gives(?: me)?|it brings(?: in)?) (?:straight |right )?(?:into|in|on|to)',
    ),
    'put the money into',
  ],
  [/(?<=(?:proceeds|money|cash) )(?:straight|right|directly) (?=into|in|to|on)/giu, ''],
  [
    re(
      `(?:das geld|den erlös|die kohle|den erloes|die knete)(?: dann)?(?: komplett| direkt| gleich| ganz| voll)? in (?<x>${some(30)}) (?:tauschen|stecken|umschichten|investieren|anlegen|packen|schieben)`,
    ),
    'das geld in $<x> stecken',
  ],
  [
    re('mit dem geld (?:gehen wir|gehe ich|geh ich|gehts|geht es) (?:dann )?in (?<x>[^,.;:]{2,34}?)(?: rein)?(?=[,.!]|$)'),
    'das geld in $<x> stecken',
  ],
  [re('is to be (?:closed|liquidated|wound up|shut)'), 'close'],
  [re('(?:are|is) to be cancel?led'), 'cancel'],
  [re('(?:ist|sind) (?:bitte |unverzüglich |umgehend |sofort )*(?:aufzuheben|zu stornieren|zu löschen|zu streichen)'), 'stornieren'],
  [
    re(
      '(?:ist|sind) (?:bitte |unverzüglich |umgehend |sofort )*(?:zu schließen|zu schliessen|glattzustellen|aufzulösen|zu liquidieren|zu beenden)',
    ),
    'schliessen',
  ],
  [re('(?:unverzüglich |umgehend )?zu liquidieren'), 'schliessen'],
  [re('hiermit (?:weise ich an|beantrage ich|bitte ich)|zudem beantrage ich|weiterhin beantrage ich|ich beantrage'), 'bitte'],
  [
    re(
      `(?:tone|dial|turn|bring|take|wind) (?:the volume )?(?:on |of )?(?<x>(?:the |my )?${some(24)}) down to (?=\\p{L}+ (?:x|times)|\\d+ ?x)`,
    ),
    'change the leverage on $<x> to ',
  ],
  [
    re('(?:a |the )?(?:smaller|lighter) (?:dose|helping|portion|slice|serving) of (?<x>[^,.:]{2,30}?),?(?: please)?[:,]? (?:down )?by'),
    'reduce $<x> by',
  ],
  [re(`(?:lighten|thin out|slim down) (?<x>${some(30)}) by`), 'reduce $<x> by'],
  [
    re(
      '(?:soll|sollte|darf)? ?(?<n>(?:\\d[\\d.,]*|\\p{L}+) (?:dollar|punkte?|cent|prozent|%)) (?:näher|naeher|dichter) (?:ranrücken|ranruecken|ran|heran|dran|heranrücken|kommen)',
    ),
    'um $<n> enger ziehen',
  ],
  [re('rip to the upside|run to the upside|move to the upside'), 'long'],
  [re('rip to the downside|move to the downside'), 'short'],
  [
    re(
      '(?:perhaps|maybe|vielleicht|say) (?=(?:about |around |so |etwa )?(?:\\$|(?:ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|a hundred|one hundred|two hundred|zehn|zwanzig|dreißig|dreissig|vierzig|fünfzig|fuenfzig|sechzig|siebzig|achtzig|neunzig|hundert|zweihundert|\\d+)(?: dollars?| bucks| usd)))',
    ),
    '',
  ],
  [re('scrap that (?=\\p{L}+ (?:short |long |buy |sell )?order)'), 'cancel the '],
  [re('(?:a|an|eine[nr]?|one) (?:fresh|new|frische|neue[nr]?|weitere) (?:order|trade|position|auftrag)(?=[:,])'), 'mach'],
  [
    re(
      `(?:please|can|could) (?:the|my) (?<x>${some(30)}(?:purchase|buy|sale|sell|order|bid)) be (?:done|moved|set|filled|placed|changed|made)(?: to| at)`,
    ),
    'move the $<x> order to',
  ],
  [re('(?:den|die|das) ziehen wir'), 'schliessen'],
  [
    re(
      `ich wollte (?<x>${some(30)}) (?:sowieso|eh|ohnehin|schon lange|schon länger) (?:loswerden|zumachen|schließen|schliessen|verkaufen)`,
    ),
    'schliess $<x>',
  ],
  [re('scale (?=\\$|\\d)'), 'put '],
  [re('mit (?:ganz )?(?:soft|soften|viel|guter|good|calm|chilliger|chill) (?:energy|energie|vibes?)'), ''],
  [re('noch (?:schnell|kurz|eben|rasch)'), ''],
  [/(?<=(?:möchte|moechte|will|kaufe?|hätte gerne?|haette gerne?|gern|gerne) )aktien (?:von|der) /giu, ''],
  [/(?<=(?:fallende|steigende|on|auf|in|short|long|the|die|bei) )Strategy(?!\p{L})/gu, 'MicroStrategy'],
  [
    /^(?:warte|wart|wait|hang on|hold on|moment)(?: mal| kurz| a sec| a second| a moment)?,? (?!(?:for|until|till|bis|auf|with|mit|on|noch|erst)(?!\p{L}))/iu,
    '',
  ],
  [re('den erwerb (?:von|der)'), 'kaufen'],
  [re('kannst(?: du)? (?:gleich |ruhig )?(?:vergessen|knicken|in die tonne (?:hauen|treten)|wegwerfen)'), 'stornieren'],
  [/(?<=(?:order|auftrag),? )cancel ich(?!\p{L})/giu, 'stornieren'],
  [re(`hau(?:en)?(?: mir)?(?: bitte)?(?<x>${some(45)}) (?:naus|nausi|hinaus|außi|aussi|raus)`), 'schliess $<x>'],
  [
    re(`(?<x>${some(30)}) (?:can|kann|darf) (?:komplett |ganz |jetzt |now )?(?:go|weg|gehen)(?: now| jetzt)?(?=[,.]|$| and| und)`),
    'close $<x>',
  ],
  [re('cash (?:the whole|the entire|all of the|out the whole) (?:thing|lot)'), 'close it'],
  [re('(?:showing|sitting on|making|running) an? loss'), 'losing'],
  [re('(?:showing|sitting on|making|running) an? (?:profit|gain)'), 'winning'],
  [
    re(
      `(?:i(?:['’]d| would| should) (?:like|love|prefer) to )?leave (?<x>${some(30)}) (?:untouched|alone|as is|as it is|as they are|in peace)`,
    ),
    'keep $<x>',
  ],
  [re('(?:unbedingt |ruhig |einfach )(?=stehen lassen|laufen lassen|behalten|so lassen)'), ''],
  // "Every trade that doesn't have a stop."
  [
    re("(?:that|which) (?:doesn['’]?t|does not|don['’]?t|do not) have (?:a stop(?: loss)?|any stops?|stops?)(?: on it| set| yet)?"),
    'without a stop',
  ],
  [re('hanging on (?:to)?|hang on to'), 'keep'],
  [re('the actual (?=\\p{L}+(?:$|[,.!]))'), 'the coin '],
  [re('(?:sitting|waiting|hanging|parked|stuck|resting) in the (?:queue|book|line)'), 'waiting'],
  [re('die (?:richtigen|echten) coins?|(?:richtige|echte) (?:coins|münzen|muenzen)|die (?:richtigen|echten),? nicht gewettet'), 'coins'],
  [re('(?:an|en|a|der|nen|einen)? ?hunderter'), '100 dollar'],
  [
    re(
      '(?:mäuse|mäusen|maeuse|tacken|öcken|oecken|steine|mücken|muecken|flocken|kröten|kroeten|taler|eier)(?<=\\d (?:mäuse|mäusen|maeuse|tacken|öcken|oecken|steine|mücken|muecken|flocken|kröten|kroeten|taler|eier))',
    ),
    'dollar',
  ],
  [re('margin is(?= )'), 'margin'],
  [re('(?:leverage|hebel) (?:is|of|soll|sei|ist)(?= )'), 'leverage'],
  [re('limit[- ]?(?:kauf|buys?)'), 'limit kaufen'],
  [re('limit[- ]?verkaufs?(?:order|auftrag)?(?: über| ueber| für| fuer)?'), 'limit verkaufen'],
  [re('mein einziges? offenes? ding'), 'mein einziger trade'],
  [re('ich will'), 'ich will'],
  [re('(?:just )?bring (?=(?:the|my) \\p{L}+ (?:leverage|lever) down)'), 'bring '],
  [
    re(`(?:exchange|swap|convert|trade) (?!(?:and|und|then|to|at|for|if) )(?<x>${some(50)}) and put the money into`),
    'sell $<x> and put the money into',
  ],
  [re('bin (?=(?:the|my|that|it|this) )'), 'close '],
  [/(?<=(?:the|my) \p{L}+ )(?:stack|bag|pile|stash)(?!\p{L})/giu, ''],
  [re('lock (?=\\p{L}+ stop to entry)'), 'put '],
  // What stays needs no word.
  [
    /,?(?: und| and| but| aber)? (?:der |the |my |mein )?(?:stopp?|stop loss|sl) (?:bleibt|stays|remains|can stay|kann bleiben)(?: so| da| there| put| wo er ist| where it is| as it is| as is)?(?=[,.!]|$)/giu,
    '',
  ],
  [
    /(?:ziel|target|take profit) (?:doppelt so weit wie|twice as far as|zweimal so weit wie) (?:der |the )?(?:stopp?|stop loss) (?:bei|at) (?<n>[\d.,]*\d)/giu,
    'stop bei $<n>, ziel 2r',
  ],
  [re('(?:noch |and )?(?:eine|a|another|ne) limit[- ]?order(?=[:,])'), 'limit'],
  [
    re(
      `(?:ich |i )?(?:will|möchte|mag) (?:nicht|ned|net|nich|nimmer|nimma)(?: mehr)? so viel in (?<x>${some(24)}) (?:drin |drinnen )?haben`,
    ),
    'bei $<x>',
  ],
  [
    /,? ?(?:(?:\p{L}+|\d+) ?x|that|it|das|der hebel) ?(?:['’]s|is|ist) (?:way |far |a bit |viel |mir )*(?:too|zu) (?:jumpy|hot|high|risky|wild|spicy|scary|viel|hoch|riskant|heiß|wild)(?!\p{L})/giu,
    '',
  ],
  [
    /(?<no>(?<!\p{L})(?:nein|nee|no|nah|ne)),? (?:lieber |doch |rather |actually )?(?:nicht|don['’]?t|do not) (?:entfernen|löschen|loeschen|wegnehmen|remove|delete)(?: it| ihn| that)?,? /giu,
    '$<no>, ',
  ],
  // The way it is said in Switzerland and in Austria.
  [re('sch?topp?'), 'stopp'],
  [re('bim'), 'beim'],
  [re('uf'), 'auf'],
  [re('abe'), 'runter'],
  [re('gärn'), 'gern'],
  [/^D (?=\p{Lu})/u, 'die '],
  [/(?<n>ein|zwei|drü|vier|füf|sächs|sibe|acht|nün)e(?=(?:zwänz|driss|vierz|füfz|sächz|sibez|achz|nünz)i?g)/giu, '$<n>und'],
  [/drü/giu, 'drei'],
  [/zwänzg/giu, 'zwanzig'],
  [/drissg/giu, 'dreissig'],
  [/füfzg/giu, 'fünfzig'],
  [/sächzg/giu, 'sechzig'],
  [/sibezg/giu, 'siebzig'],
  [/achzg/giu, 'achtzig'],
  [/nünzg/giu, 'neunzig'],
  [/vierzg/giu, 'vierzig'],
  [/füfe?(?=und)|(?<!\p{L})füf(?!\p{L})/giu, 'fünf'],
];

/** The sentence with its sayings in plain words. */
export const tidy = (sentence: string): string => SAYINGS.reduce((s, [from, to]) => s.replace(from, to), said(sentence));

/** Words of daily life. A remark is known by one of them. */
export const LIFE: ReadonlySet<string> = new Set(
  [
    // People and their days.
    'kid kids child children son daughter baby wife husband mum mom mother dad father grandma grandpa grandson granddaughter nephew niece brother sister cousin uncle',
    'aunt friend friends boyfriend girlfriend neighbour neighbours neighbor neighbors roommate flatmate boss colleague colleagues customer customers client clients',
    'patient patients teacher teachers student students nurse nurses doctor doctors dentist plumber barber vet landlord parents family twins toddler crew team',
    'kind kinder sohn tochter frau mann mama papa oma opa enkel enkelin enkelkind enkelkinder bruder schwester cousine onkel tante freund freundin freunde nachbar',
    'nachbarin nachbarn chef chefin kollege kollegin kollegen kunde kundin kunden patienten patient lehrer lehrerin schueler arzt aerztin zahnarzt friseur eltern',
    'familie zwillinge schwiegermutter schwiegervater schwiegereltern vermieter mieter handwerker',
    // Food and drink.
    'coffee tea beer wine breakfast lunch dinner supper sandwich pizza burger cake cookies pasta soup snack bread cheese kitchen oven dishes groceries wasabi',
    'restaurant pub bar cafe canteen barbecue kaffee tee bier wein fruehstueck mittagessen abendessen essen kuchen kekse nudeln suppe brot broetchen kaese kueche ofen',
    'blech teig spuelmaschine geschirr einkauf einkaufen supermarkt kneipe kantine grillen wurst doener glas glaeser tasse tassen',
    // On the way, at home, at work.
    'train bus tram plane flight airport taxi uber traffic motorway interstate highway bike bicycle car truck lorry tractor boat ferry station platform commute',
    'driving parked petrol holiday vacation hotel beach camping suitcase zug bahn flug flughafen stau autobahn fahrrad auto lkw traktor boot faehre bahnhof gleis',
    'urlaub strand koffer reise tanken ampel parkplatz garage home house flat garden lawn bathroom shower sofa couch bed laundry washing dog dogs cat cats horse',
    'chickens cows birds fish garten rasen bad dusche bett waesche hund hunde katze katzen pferd huehner kuehe vogel wohnung haus umzug rent miete',
    'office shift shifts meeting meetings class classes exam homework school university lecture interview kitchen warehouse ward hospital clinic appointment boiler',
    'buero schicht feierabend besprechung termin termine unterricht pruefung hausaufgaben schule uni vorlesung lager krankenhaus klinik praxis station heizung',
    // Body, weather, days.
    'tired sleepy asleep hungry headache fever cold flu sick knee tooth haircut gym run running jog yoga football soccer match game cinema film movie concert party',
    'muede hungrig kopfschmerzen fieber erkaeltung erkaeltet krank knie zahn zaehne fitnessstudio joggen fussball spiel kino konzert feier hochzeit geburtstag',
    'birthday wedding christmas easter snow snowing rain raining sun sunny weather storm degrees wind fog hot schnee schneit regen regnet sonne wetter sturm grad',
    'parking night nacht evening abend weekend wochenende nap laerm',
    'kilo kilos steps followers follower battery charger phone laptop akku ladegeraet handy pancakes',
    'break pause breaks ward trinkgeld teig nudeln noodles tip tips tractor nap bath snooze rounds interstate traffic babysitter jetlag elternabend elternsprechtag kita',
    'parking night nacht evening abend morning weekend wochenende nap noise laerm',
    'cooking baking cleaning painting fishing knitting gardening kochen backen putzen streichen angeln stricken',
  ]
    .join(' ')
    .split(' '),
);
/** What keeps a remark in: a word that turns the wish, puts it off, forbids it, or says when. */
const HOLDS =
  /^(?:no|not|dont|doesnt|didnt|wont|never|nein|nicht|nie|kein\w*|ned|net|against|dagegen|gegen|unless|except|ausser|instead|statt\w*|rather|lieber|wait\w*|warte\w*|wart|stop\w*|hold\w*|halt|cancel\w*|forget|vergiss|vergessen|only|nur|erst|until|till|bis|once|sobald|if|wenn|falls|when|after|nach|nachdem|then|dann|later|spaeter|should|shall|soll\w*|sollte|maybe|perhaps|vielleicht|eventuell|yet|noch|but|aber|or|oder|actually|eigentlich|sorry|mean|meine|meinte|same|gleiche|genauso|double|doppelt|half|halb|halbe|more|less|mehr|weniger|other|andere\w*|also|auch|too|every|each|jede\w*|daily|weekly|monthly|taeglich|woechentlich|euros?|pounds?|percent|prozent)$/;
/** Sorts a remark may hold beside its own words. */
const IDLE: ReadonlySet<Sort> = new Set<Sort>([
  'fill',
  'it',
  'at',
  'to',
  'of',
  'by',
  'unknown',
  'fig',
  'over',
  'under',
  'only',
  'do',
  'and',
  'account',
]);
/** Where a remark begins that hangs on a wish: "… while the pasta boils". Not "after" and not "when": those say when. */
const HANGS = /^(?:while|whilst|waehrend|before|bevor|ehe|because|cause|cos|coz|since|weil|denn|da|for|fuer|vor|between|zwischen|as)$/;

/** How somebody feels about it: "a bit nervous without protection". */
const FEEL =
  /^(?:nervous|worried|scared|anxious|stressed|afraid|excited|bored|angst|nervoes|sorgen?|aufgeregt|gestresst|panik|sleep|schlaf\w*|greedy|gierig)$/;
const lively = (w: Word): boolean => w.said.split(' ').some((x) => LIFE.has(x));
/** Somebody, or something, that a remark tells about. */
const TELLS =
  /^(?:my|mein\w*|our|unser\w*|i|im|ive|we|were|ich|wir|the|der|die|das|it|its|es|he|she|er|sie|a|an|ein\w*|hab\w*|bin|quick|kurz\w*|got|just|gerade|grad|there|theres|no|keine?|still)(?: |$)/;
/** Whether these words only tell something about somebody's day. */
function tale(p: readonly Word[], first: boolean): boolean {
  if (!p.some(lively)) return false;
  const words = p.flatMap((w) => w.said.split(' '));
  if (words.some((x, i) => HOLDS.test(x) && !(x === 'too' && i < words.length - 1))) return false;
  // "Tomorrow, when …" on its own could say when. "My kid turns 8 tomorrow" can't.
  if (
    !first &&
    /^(?:tomorrow|tonight|morgen|heute|next|naechste\w*|monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|at|um|in|am)$/.test(
      words[0]!,
    )
  )
    return false;
  // A number in it could be the amount: "600 dollars for the dentist".
  if (p.some((w) => w.fig && (!TELLS.test(p[0]!.said) || (w.fig.is !== 'N' && w.fig.is !== 'T')))) return false;
  return p.every(
    (w) =>
      IDLE.has(w.sort) || lively(w) || /^(?:get|have|got|had|back|off|going|goes|go|run|running|over|ueber|unterwegs|zu)$/.test(w.said),
  );
}
/** "No time to watch charts", "a bit nervous without protection", "okay, five minutes": nothing is asked for. */
function idle(p: readonly Word[], first: boolean): boolean {
  const words = p.flatMap((w) => w.said.split(' '));
  if (p.some((w) => ['market', 'when', 'long', 'short', 'up', 'down', 'all', 'trades', 'order'].includes(w.sort))) return false;
  if (
    first &&
    p.some((w) => w.fig?.is === 'T') &&
    p.every((w) => w.fig?.is === 'T' || w.sort === 'fill') &&
    /^(?:ok|okay|got|have|quick|kurz|hab|hey|hi)$/.test(words[0]!)
  )
    return true;
  if (p.some((w) => w.fig)) return false;
  if (!first && /^(?:no|keine?) (?:time|zeit|need|nerve|nerves|nerven|bock|lust)(?: |$)/.test(words.join(' '))) return true;
  return (
    words.some((x) => FEEL.test(x)) &&
    !words.some((x) => /^(?:if|wenn|until|till|bis|wait|warte|not|nicht|never|too|zu|should|soll\w*|but|aber|unless)$/.test(x)) &&
    p.every((w) => IDLE.has(w.sort) || ['none', 'stop', 'some'].includes(w.sort))
  );
}
const DEED: ReadonlySet<Sort> = new Set<Sort>([
  'buy',
  'sell',
  'close',
  'do',
  'cancel',
  'move',
  'flip',
  'alert',
  'halve',
  'stop',
  'long',
  'short',
  'market',
]);
/** The sentence without what somebody only tells. */
export function untold(words: readonly Word[]): Word[] {
  const cuts: { by: Word | null; p: Word[] }[] = [{ by: null, p: [] }];
  for (const w of words) {
    if (w.sort === 'end' || w.sort === 'and' || /^(?:so|also|drum|deshalb|anyway)$/.test(w.said)) cuts.push({ by: w, p: [] });
    else cuts.at(-1)!.p.push(w);
  }
  const kept = cuts.filter(({ p }, i) => !p.length || !(tale(p, i === 0) || idle(p, i === 0)));
  if (!kept.some(({ p }) => p.length)) return [...words];
  return kept.flatMap(({ by, p }, i) => {
    let q = p;
    const k = p.findIndex((w) => HANGS.test(w.said));
    if (k >= 0) {
      // "While I'm at the lights put the stop …": up to where the wish begins.
      const go = p.findIndex((w, n) => n > k + 1 && DEED.has(w.sort) && !lively(w) && tale(p.slice(k + 1, n), true));
      if (go > 0 && /^(?:while|whilst|waehrend|before|bevor|ehe|vor)$/.test(p[k]!.said) && !p.slice(k, go).some((w) => w.fig))
        q = [...p.slice(0, k), ...p.slice(go)];
      // "… before the train comes": the tail of a wish that has said all it needs.
      else if (k > 1 && tale(p.slice(k + 1), true) && !p.slice(k).some((w) => w.fig)) q = p.slice(0, k);
    }
    // "… I'm too tired to babysit them."
    const me = q.findIndex((w, n) => n > 1 && /^(?:im|i am|ich bin|gotta|i have to|i gotta|got to|muss)$/.test(w.said));
    if (me > 1 && tale(q.slice(me), true)) q = q.slice(0, me);
    return [...(by && i > 0 ? [by] : []), ...q];
  });
}
