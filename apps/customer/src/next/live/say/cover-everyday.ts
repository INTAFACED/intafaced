/**
 * Everyday turns of phrase, each put into the plain words the reader proves: "the Ether short should close itself if it reaches 1,620", "top my trade up by
 * 300", "whatever costs me the most can go". Every figure and every name stays in it, and what only says why, or how somebody feels, is left out.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';
import { NUMBER } from './cover-number';
import { END, KIND, MONEY, way, X, type Way } from './cover-telegram';

const FIG = '\\$?\\d[\\d.,]*\\d|\\$?\\d',
  MARGIN = '(?:margin|marge|sicherheit|collateral)',
  PER = '(?:%|percent|prozent)',
  MY = '(?:the |my |mein(?:e[nmrs]?)? |de[nmr] |die |das )?',
  NOT = '(?:wait|no|nope|nee|nein|sorry|actually|warte|quatsch|ach|ach komm|moment|scratch that|nah|i mean|ich meine)',
  PARTS: Readonly<Record<string, string>> = {
    drittel: '33',
    third: '33',
    viertel: '25',
    quarter: '25',
    hälfte: '50',
    half: '50',
    fünftel: '20',
    fifth: '20',
  },
  part = (x: string): string => PARTS[x.toLowerCase()] ?? x;

export const EVERYDAY: readonly Way[] = [
  // "OK, three things: close my S&P long sell 400 of my XRP coins and …": said without a breath between them.
  way('^(?:(?:ok|okay|so|hey|right|also)[, ]+)*(?:two|three|four|a few|zwei|drei|vier|ein paar) (?:things|sachen|dinge)[,:.]? ', () => ''),
  way(
    '(?<=(?:close|sell|cancel|schließ|verkauf)(?:e|en)? [^,;.!?]{2,30} (?:long|short|trade|coins|münzen)) (?=(?:sell|close|cancel|buy|set|add|move|verkauf|schließ|kauf|setz)(?:e|en)? (?!order|limit|bid|auftrag))',
    () => ' and ',
  ),
  way(
    `(?<=(?:sell|unload|dump|offload|ditch|flog|verkauf).{4,60}(?:,| and| then|,? und)) (?:then )?(?:drop|put|stick|throw|move|roll|pour|steck|pack) (?:the whole (?:haul|lot|thing)|it all|all of (?:it|that)|everything|the money|das ganze geld|alles) (?:into|in) (?<r>real |actual |echte |spot )?${X}(?<c> (?:coins?|münzen))?`,
    (g) => ` buy ${g['x']!}${(g['r'] ?? g['c']) ? ' coins' : ''} with the proceeds`,
  ),
  way(
    '(?<!\\p{L})(?:an? )?stopp? (?:losing|that loses|which loses) (?:at most |no more than |max(?:imum)? )?(?=\\$?\\d)',
    () => 'stop at a loss of ',
  ),
  way(
    '(?<!\\p{L})(?:an? )?target (?:gaining|that makes|making|earning|which makes) (?:at least )?(?=\\$?\\d)',
    () => 'target at a gain of ',
  ),
  // Only said, behind the order.
  way(
    ',? (?:if the app lets me|we[’\\x27]?re not chasing it|i know it[’\\x27]?s a lot|so i can[’\\x27]?(?:not|t) lose(?: anything)?|dann kann(?:[’\\x27]?s)? (?:nix|nichts)(?: mehr)? (?:schiefgehen|passieren)|passt|deal|(?:i think |because )\\d+x is (?:making|giving|too|getting)[^.;!?\\d]{3,40}|i need (?:some |the |a bit of )?(?:cash|money|dollars)(?: (?:for|this|over|before) [^,.;!?\\d]{3,30})?)[\\s.!?]*$',
    () => '',
  ),
  way(
    `(?<!\\p{L})(?:with|mit|using) (?:a |an |einer )?${MARGIN} (?:of|von) (?<n>${MONEY})(?! ?[%x])`,
    (g) => `with ${g['n']!.trim()} margin`,
  ),
  // "Bei einem Drittel Verlust vom Einsatz soll Doge gestoppt werden", "beim Ether darf der Verlust nicht über 130 Dollar gehen".
  way(
    `^bei (?:einem |einer |ein )?(?:(?<p>drittel|viertel|fünftel|hälfte)|(?<n>\\d+) ?${PER}) (?:verlust|minus) (?:vom|des|meines|auf den) (?:einsatz(?:es)?|margin) (?:soll|muss) ${X}(?:[- ]${KIND})? (?:gestoppt|geschlossen|beendet|zugemacht) werden${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${part(g['p'] ?? g['n']!)}% of my margin`,
  ),
  way(
    `^(?:beim?|bei meinem|auf) ${X}(?:[- ](?:trade|long|short))? (?:darf|soll) (?:der|mein) verlust (?:nicht (?:über|mehr als)|höchstens|maximal) (?<n>${MONEY})(?: (?:gehen|sein|betragen|werden))?${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${g['n']!.trim()}`,
  ),
  way(
    `^(?:my |the )${X}(?: (?:trade|long|short))? (?:may|must|should|can) not lose more than (?<n>${MONEY})${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${g['n']!.trim()}`,
  ),
  way(
    `,? (?:und |and )?(?:bei|at) (?:einem |einer |a )?(?<p>drittel|viertel|hälfte|third|quarter|half) (?:margin|einsatz)[- ]?(?:verlust|loss)(?: (?:bitte|soll|ist|dann))*(?: (?:schluss|ende|raus|stop|out|zu))?${END}`,
    (g) => `, stop at a loss of ${part(g['p']!)}% of my margin`,
  ),
  // "Set a stop of 30% of margin and a target of 60% of margin on my DOGE short".
  way(
    `^(?:please |bitte )?(?:set|put|place) (?:a |my |the )?stopp? (?:of|at|losing) (?<a>\\d+) ?% of (?:my |the )?margin and (?:a |my |the )?target (?:of|at|gaining) (?<b>\\d+) ?% of (?:my |the )?margin (?:on|for) ${MY}${X}(?: ${KIND})?${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${g['a']!}% of my margin and the target to a gain of ${g['b']!}% of my margin`,
  ),
  way(
    `^(?:please |bitte )?(?:set|put|place) (?:a |my |the )?stopp? at (?<a>\\d+) ?% of (?:my |the )?margin (?:on|for) ${MY}${X}(?: ${KIND})? and (?:keep|have|set|leave) no target${END}`,
    (g) => `set the stop on my ${g['x']!} trade to a loss of ${g['a']!}% of my margin and remove its target`,
  ),
  // "… and keep the leverage at three", "… und den Hebel bei drei lassen".
  way(
    `^(?=.*(?:long|short|buy|kauf|steigende|fallende))(?<f>.*?),? (?:and |und )(?:keep (?:the |my )?(?:leverage|lev) at (?<n>\\d+|${NUMBER})|(?:den )?hebel (?:bei|auf) (?<m>\\d+|${NUMBER}) (?:lassen|halten))${END}`,
    (g) => `${g['f']!} at ${(g['n'] ?? g['m'])!.trim()} times leverage`,
  ),
  // "My long has made a few dollars, I'd be happy to close it now".
  way(
    `^${MY}(?:(?<x>${NAMES})[- ])?(?<k>trade|long|short|position) (?:has|hat) (?:made|gemacht|earned) (?:a few|some|ein paar) (?:dollars?|bucks|dollar|euro)(?: gemacht| verdient)?, (?:i[’\\x27]?d be happy to|let[’\\x27]?s|i want to|please|time to|bitte) (?:close|shut|exit|end) (?:it|that)(?: now| please)?${END}`,
    (g) => `close my ${g['x'] ? `${g['x']} ` : ''}${g['k']!}`,
  ),
  way('(?<!\\p{L})every (?:single )?one of (?:the|my) (?=longs|shorts|trades|coins|winners|losers|orders)', () => 'all my '),
  way(
    `^what(?:[’\\x27]?s| is) left of ${MY}${X},? (?<v>sell|dump|close) (?<n>a third|a quarter|half|a half|two thirds|\\d+ ?%)(?: of it)?${END}`,
    (g) => `${g['v']!} ${g['n']!} of my ${g['x']!}`,
  ),
  way(
    `^top ${MY}${X}(?<k> (?:trade|long|short|position))? up (?:by|with) (?<n>${MONEY})${END}`,
    (g) => `add ${g['n']!.trim()} to my ${g['x']!}${g['k'] ?? ' trade'}`,
  ),
  way(
    `^i(?:[’\\x27]?ve| have) (?:been )?(?:meaning|wanting|thinking) (?:to|about|of) (?:get|buy|getting|buying) (?:some |a bit of )?${X},? (?:so )?(?:could|can|would|please|will)(?: you)? (?:please )?(?:get|buy|grab)(?: me)? (?<n>[^,;.!?]{2,40})${END}`,
    (g) => `buy ${g['n']!.trim()} of ${g['x']!}`,
  ),
  way('(?<!\\p{L})die mir (?:richtig|wirklich|echt|tatsächlich|selbst) (?=gehören)', () => 'die mir '),
  way(
    `^(?:first |then |please )*(?:get rid of|close|drop|kill) ${X} (?:completely|entirely|altogether)?,? (?:both )?the trade and the (?:waiting |open |pending )?order${END}`,
    (g) => `close my ${g['x']!} trade and cancel my ${g['x']!} order`,
  ),
  way(
    '(?<=(?:with|for|using) )(?:everything|all) (?:that |which )?(?:is not|isn[’\\x27]?t) (?:used|in use|invested|tied up)(?: (?:yet|already|right now|anywhere))?',
    () => 'all my free money',
  ),
  way(
    `^i (?:only |just )*(?:want|would like) to own (?:it|them),? (?:no|without) leverage,? (?<n>${FIG}) ${X}(?:,? (?:please|bitte))?${END}`,
    (g) => `buy ${g['n']!} ${g['x']!} coins`,
  ),
  // "Außer dem S&P long soll nichts offen bleiben".
  way(
    `^(?:außer|ausser|bis auf) ${MY}${X}(?:[- ]${KIND})? (?:soll|darf) (?:nichts|kein trade)(?: mehr)? (?:offen )?(?:bleiben|sein|laufen)${END}`,
    (g) => `close all my trades except ${g['x']!}`,
  ),
  way(
    `^(?:nothing|no trade) (?:but|except|other than) ${MY}${X}(?: ${KIND})? (?:should|may|can) (?:stay|be|remain)(?: open)?${END}`,
    (g) => `close all my trades except ${g['x']!}`,
  ),
  way(
    `^(?:was|der trade,? der) mir (?:gerade |aktuell |im moment )?am meisten (?:verlust|minus)(?: (?:bringt|macht|beschert))? (?:soll|kann|muss) (?:weg|raus|zu)${END}`,
    () => 'close my biggest loser',
  ),
  way(
    `^(?:whatever|what|the one that)(?:[’\\x27]?s| is)? (?:costing|costs|losing|loses) me (?:the )?most(?: money)?(?: right now)? (?:can|should|has to|must) (?:go|be closed)${END}`,
    () => 'close my biggest loser',
  ),
  // "Steigt Ether wieder auf 1.660, will ich aus dem Long raus", "the Ether short should close itself if eth reaches 1,620".
  way(
    `^(?:steigt|fällt|geht|klettert|sinkt|kommt) ${X} (?:wieder |zurück |noch mal )*(?:auf|unter|über|bis) (?<n>${FIG}),? (?:dann )?(?:will|möchte) ich (?:aus )?(?:dem |meinem |den |meinen )?(?<k>long|short|trade) (?:raus|aussteigen|schließen)${END}`,
    (g) => `close my ${g['x']!} ${g['k']!} at ${/^\$?\d{1,3}(?:\.\d{3})+$/.test(g['n']!) ? g['n']!.replace(/\./g, '') : g['n']!}`,
  ),
  way(
    `^${MY}${X} (?<k>long|short|trade|position) (?:should|can|has to|must|may) (?:close|shut|end) (?:itself|automatically|by itself|on its own)?,? ?(?:if|when|once) (?:${NAMES}|it|the price) (?:reaches|hits|gets to|touches|is at|drops to|falls to|rises to|climbs to) (?<n>${FIG})(?: on the way (?:up|down))?${END}`,
    (g) => `close my ${g['x']!} ${g['k']!} when it hits ${g['n']!}`,
  ),
  way(
    `^(?:the|my) stopp? (?:should|can|may|must) be (?:at )?(?:my |the )?(?:entry(?: price)?|break ?even|where i (?:got|came|bought) in)${END}`,
    () => 'move my stop to entry',
  ),
  way(
    `^(?:wenn|sobald|falls) (?:mein|der) (?:(?<x>${NAMES})[- ])?(?<k>long|short|trade) (?<n>${MONEY}) (?:vorne|im plus|im gewinn|vorn) (?:liegt|ist|steht),? (?:bitte |dann )*(?:beenden|schließen|zumachen|zu|raus)${END}`,
    (g) => `close my ${g['x'] ? `${g['x']} ` : ''}${g['k']!} when it is up ${g['n']!.trim()}`,
  ),
  // "Close my gold short, actually no, the doge one, leave gold alone".
  way(
    `^(?:please |bitte )?(?<v>close|shut|exit|kill|mach|schließ|beende)(?:e|en)? ${MY}(?<a>${NAMES})(?:[- ]${KIND})?(?: zu)?,? (?:${NOT},? )+(?:the |den |die |my |meinen )?(?<b>${NAMES})(?: one)?(?:, (?:leave |keep |lass )?(?<c>${NAMES}) ?(?:alone|open|stays|bleibt|in ruhe|offen)?)?${END}`,
    (g, all) =>
      g['a']!.toLowerCase() === g['b']!.toLowerCase() || (g['c'] && g['c'].toLowerCase() !== g['a']!.toLowerCase())
        ? all
        : `close my ${g['b']!} trade`,
  ),
  way(`, (?:the |die |den |my |meine[n]? )?(?<x>${NAMES}) (?:bleibt|stays)${END}`, (g) => `, keep my ${g['x']!}`),
  way(
    `^(?:i want|i[’\\x27]?d like|give me|get me|let me have) (?<n>${MONEY})(?: of)? ${MARGIN} back (?:from|out of|off) ${MY}${X}(?: (?<k>${KIND}))?${END}`,
    (g) => `remove ${g['n']!.trim()} margin from my ${g['x']!} ${g['k'] ?? 'trade'}`,
  ),
  // The others are said to go on, and nobody asked for more than that.
  way(
    '(?<=(?:verlust|verlierer|losing|losers?|red|rote|minus)[^,;.!?]{0,30}),? (?:and |but |und |aber )?(?:die |meine |the |my |leave (?:the|my) |keep (?:the|my) |lass die )(?:gewinner|winners?|winning ones|grünen|green ones)(?: (?:laufen|weiter|weiterlaufen|bleiben|offen|stay|open|run|running|alone|can|keep|on))*[\\s.!]*$',
    () => '',
  ),
  way(
    '(?<=(?:gewinner|gewinn|winning|winners?|green|grünen?|plus)[^,;.!?]{0,30}),? (?:and |but |und |aber )?(?:die |meine |the |my |leave (?:the|my) |keep (?:the|my) |lass die )(?:verlierer|losers?|losing ones|roten|red ones)(?: (?:laufen|weiter|weiterlaufen|bleiben|offen|stay|open|run|running|alone|can|keep|on))*[\\s.!]*$',
    () => '',
  ),
  way(
    '(?<=(?<!\\p{L})shorts(?!\\p{L})[^,;.!?]{0,20}),? (?:and |but |und |aber )?(?:die |meine |the |my |leave (?:the|my) |keep (?:the|my) |lass die )longs(?: (?:laufen|weiter|weiterlaufen|bleiben|offen|stay|open|run|running|alone|can|keep|on))*[\\s.!]*$',
    () => '',
  ),
  way(
    '(?<=(?<!\\p{L})longs(?!\\p{L})[^,;.!?]{0,20}),? (?:and |but |und |aber )?(?:die |meine |the |my |leave (?:the|my) |keep (?:the|my) |lass die )shorts(?: (?:laufen|weiter|weiterlaufen|bleiben|offen|stay|open|run|running|alone|can|keep|on))*[\\s.!]*$',
    () => '',
  ),
  way('(?<=^(?:bitte )?(?:schließ|schliess|mach|beend)(?:e|en)? (?:sie )?(?:bitte )?)ausschließlich ', () => 'nur '),
  // "Lösen Sie bitte alle drei Gewinn-Positionen sofort auf".
  way(
    `^(?:bitte )?lös(?:e|en)? (?:sie )?(?:bitte |mal )*(?<w>(?:[^,;.!?](?!(?:auflage|auftr|order)))+?) (?:sofort |bitte |jetzt |wieder )*auf${END}`,
    (g) => `schließe ${g['w']!}`,
  ),
  // "Leg eine Wartekauforder für 100 SUI bei 0,50 an", "setz eine Kaufleiter für drei Hype-Coins: einen bei 65, einen bei 62".
  way(
    '(?<!\\p{L})(?:leg|setz|stell|platzier|mach)(?:e|en)? (?:(?:gleichzeitig|bitte|mir|auch|noch|dazu) )*eine (?:warte|limit)?[- ]?(?:kauforder|kauflimit|kaufauftrag|order) (?:für|über) (?<n>[^,;.!?]{2,40}? (?:bei|zu) \\$?\\d[\\d.,]*\\d)(?: (?:an|auf|ein|rein))?(?=[\\s.!,]|$)',
    (g) => `kaufe ${g['n']!}`,
  ),
  way('^setz(?:e|en)? (?:mir )?(?:bitte )?eine kaufleiter (?:für|über|mit) ', () => 'kaufe '),
  way('(?<=(?:[:,]|und|and) )(?:einen|einer|eine|one) (?=(?:bei|zu|at) \\$?\\d)', () => '1 ', 'giu'),
  way(
    `^(?:[^;.!?\\d]*?(?:cancel|storn|streich|lösch)[^;.!?\\d]*?)(?:,| ?[–—]| -) ?(?:${NOT}[, ]+|doch nicht,? |lieber )+(?:cancel|stornier|streich|lösch)(?:e|en)?(?: lieber| gleich)? (?:alle|all|every)(?: (?:my|meine|the|die|of|waiting|wartenden?|offenen|open))* (?:orders?|aufträge)${END}`,
    () => 'cancel all my orders',
  ),
  // "Get me into Apple for $600 at 3x — wait, short it, not long, stop 358".
  way(
    `^(?:(?:get me (?:into|in)|put me (?:into|in)|pack(?:e|en)?|put|steck(?:e|en)?|leg(?:e|en)?|long|open|go long(?: on)?) )(?<f>[^–—;?]{6,70}?)(?:,| ?[–—]| -|\\.) ?(?:${NOT}[, ]+)+(?:make (?:it|that) (?:a )?|mach )?(?<k>short|long)(?: (?:it|that|draus))?(?:,? (?:not|statt|instead of|nicht) (?:long|short))?(?<r>, [^–—;?]{3,40})?${END}`,
    (g, all) =>
      patterned(`(?<!\\p{L})${g['k']!.toLowerCase() === 'short' ? 'short' : 'long'}(?!\\p{L})`, 'iu').test(g['f']!)
        ? all
        : `${g['k']!.toLowerCase()} ${g['f']!.replace(/(?<!\p{L})(?:long|short) /iu, '').trim()}${g['r'] ?? ''}`,
  ),
  way(
    '(?<!\\p{L})(?:everything|all|alles)(?:,? (?:that |was )?(?:i have|i[’\\x27]?ve got|ich habe?))?(?: (?:open|offen))? (?:on|in|from|im|aus dem) (?:the |my )?(?:crypto|krypto)(?:[- ]?(?:side|bereich|teil|land))?(?: (?:open|offen|habe?))?',
    () => 'all my crypto trades',
  ),
  way(
    `^only (?:the |my )?crypto trades (?:need|have|ought|should|can|may|must)(?: to)? (?:go|be closed|close)(?=,|[\\s.!]*$)`,
    () => 'close all my crypto trades',
  ),
  way(
    `(?<=(?:trades?|positions?|positionen),? )(?:that|which|die) (?:are |sind )?(?:not|n[’\\x27]?t|nicht|no|kein) (?:krypto|crypto)(?: (?:sind|are))?`,
    () => 'except crypto',
  ),
  // The goal that goes and the one that comes are one change.
  way(
    `^(?:lösch|streich|nimm|entfern|remove|cancel|delete|drop)(?:e|en)? (?:das |the |my )?(?:gewinnziel|kursziel|ziel|target|take profit) (?:von|bei|vom|beim|of|on|from) ${MY}${X}(?:[- ]${KIND})? (?:und|and) (?:setz|set|put|leg)(?:e|en)? (?:stattdessen |dafür |instead )?(?:ein |eins |a |one |a new |ein neues )?(?:ziel |target )?(?:bei|auf|at|to) (?<n>${FIG})(?: instead| stattdessen)?${END}`,
    (g) => `set the target of my ${g['x']!} trade to ${g['n']!}`,
  ),
  // "Move the BTC order to 47,000 and make it 0.03 instead of 0.02".
  way(
    `^(?:please |bitte )?(?:move|shift|push|set|put|bring) ${MY}${X} (?:order|bid|buy|sell) to (?<p>${FIG}) and (?:make it|size it to|raise it to|cut it to) (?<n>${FIG})(?! ?(?:\\$|dollars?|%|x))(?: (?:instead of|not|rather than) (?:${FIG}))?${END}`,
    (g) => `move my ${g['x']!} order to ${g['p']!} and make it ${g['n']!} ${g['x']!}`,
  ),
  way(
    `^(?:bitte )?(?:die|meine|den|meinen) ${X}[- ](?:order|auftrag|kauf|kauforder) auf (?<p>${FIG}) (?:setzen|schieben|legen|ziehen) und auf (?<n>${FIG}) (?:erhöhen|verringern|reduzieren|vergrößern|verkleinern|ändern|setzen)${END}`,
    (g) =>
      `move my ${g['x']!} order to ${/^\d{1,3}(?:\.\d{3})+$/.test(g['p']!) ? g['p']!.replace(/\./g, '') : g['p']!.replace(',', '.')} and make it ${g['n']!.replace(',', '.')} ${g['x']!}`,
  ),
  way(
    `^(?:shift|move|push|bring|schieb|verschieb) (?:my |the |die |den )?(?:waiting |wartenden? )?(?<a>${NAMES}) (?:buy|sell|bid|order|kauf|verkauf) (?:to|auf) (?<p>${FIG}) (?:and|und) (?:my |the |die |den )?(?:waiting |wartenden? )?(?<b>${NAMES}) (?:buy|sell|bid|order|kauf|verkauf) (?:to|auf) (?<q>${FIG})${END}`,
    (g) => `move my ${g['a']!} order to ${g['p']!} and move my ${g['b']!} order to ${g['q']!}`,
  ),
  way(
    `^${MY}${X}(?:[- ]${KIND})? (?:zur hälfte|halb|half)(?: (?:zu|raus|weg|out|off|closed))?,? (?:${NOT},? )+(?:ganz|all|alles|komplett|all of it|completely)(?: (?:raus|out|zu|weg|closed))?${END}`,
    (g) => `close my ${g['x']!} trade`,
  ),
  way(
    `^(?:that|the|my) order to (?:sell|buy) (?:${NUMBER}|\\d[\\d.,]*) ${X}(?: coins?)?,? (?:make it|change it to|to) (?<n>${NUMBER}|\\d[\\d.,]*)${END}`,
    (g) => `change my ${g['x']!} order to ${g['n']!.trim()} coins`,
  ),
  way(
    `^(?:alles,? )?was (?:ich )?(?:gehebelt|auf hebel) (?:habe|ist|läuft)(?: ich)?,? (?:bitte )?(?:auflösen|schließen|zu|weg|raus|beenden)${END}`,
    () => 'close all my trades',
  ),
  way(
    `^(?:i[’\\x27]?m |ich bin |bin )?(?:curious about|interested in|neugierig auf|interessiert an) ${X}, (?<n>${MONEY})(?: (?:reichen|reicht|will do|is enough|is plenty|are enough))?${END}`,
    (g) => `${g['n']!.trim()} of ${g['x']!}`,
  ),
  way(
    `^(?:i(?:[’\\x27]?ve got| have)|ich hab(?:e)?) (?<n>${MONEY}) (?:übrig|left|spare|over),? (?:and |und )?(?:die|das|that|it|i|which i|ich)?(?: will| want| möchte| would like)?(?: ich)?(?: them| it)? (?:to go |go |to put )?(?:in|into) ${X}(?: (?:stecken|packen|tun|legen))?${END}`,
    (g) => `put ${g['n']!.trim()} into ${g['x']!}`,
  ),
  way(
    '(?<=\\p{L}.*)(?: |, )(?:aber |but )?(?:nur |only )?(?:bei|at) (?<n>\\$?\\d[\\d.,]*) (?:oder|or) (?:höher|besser|higher|better|above|darüber)',
    (g) => ` limit ${g['n']!}`,
  ),
  // Two things to be told are two alerts.
  way(
    `(?<=(?:ping|alert|tell|notify|warn|sag|gib|meld|bescheid|alarm)[^;!?]*?(?:when|if|wenn|sobald) (?:my |the |der |die )?${NAMES} [\\p{L} ]{2,24}\\$?\\d[\\d.,]*) (?:oder|or) (?:when |if |wenn |sobald )?(?=${NAMES} [\\p{L} ]{2,24}\\$?\\d)`,
    () => ' and tell me when ',
  ),
  way(`(?<=^|[,;.] ?|and |und )alert ${X} (?:at )?(?<n>${FIG})(?=[\\s.!]*$)`, (g) => `alert me when ${g['x']!} hits ${g['n']!}`),
  way(
    `(?<!\\p{L})(?<x>${NAMES}) waiting (?<k>short|long|buy|sell|bid)(?: order)?(?!\\p{L})`,
    (g) => `my waiting ${g['x']!} ${g['k']!} order`,
  ),
];
