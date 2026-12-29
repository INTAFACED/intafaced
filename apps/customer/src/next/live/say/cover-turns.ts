/**
 * Whole turns of phrase, before the single sayings: "the Tesla short can come off", "full exit on my oldest trade", "half of it now, the other half at 53,000",
 * "three equal $300 bids at …". Each is put in the plain words the reader knows, and what it holds (names, amounts, prices) stays as it was said.
 */
import { patterned } from './patterns';
const B = '(?<![\\p{L}\\d])',
  E = '(?![\\p{L}\\d])';
export const re = (body: string): RegExp =>
  patterned(`${/^(?:\(\?:,|\(\?<=)/.test(body) ? '' : B}(?:${body})${/(?:\(\?=.*\)| )$/.test(body) ? '' : E}`, 'giu');
export type To = string | ((...found: string[]) => string);
type Named = Readonly<Record<string, string | undefined>>;
/** The named parts of what was found: the last thing a replacer is given. */
export const named = (found: readonly unknown[]): Named => Object(found.at(-1)) as Named;

const SMALL =
    '(?:now|finally|please|both|all|probably|really|just|completely|fully|right away|today|immediately|right now|for good|early|at once|entirely|jetzt|endlich|bitte|gern|gerne|ruhig|beide|alle|komplett|sofort|heute|schon|mal|dann|auch|einfach|ganz|gleichzeitig|direkt|wieder|restlos|also|then)',
  /** Where a part of a sentence begins. */
  START = '(?<=^|[.,;:!?–—]\\s?|(?:^|\\s)(?:and|und|then|dann|so|also|ok|okay|yes|ja) )',
  /** What is spoken of: some words of one part of the sentence, and nobody who does something. */
  THING =
    '(?<x>(?!(?:i|we|you|he|she|they|ich|du|wir|er|man|how|what|when|if|wenn|wie|was|where|why|who|wer|nothing|nichts|please|bitte|sell|close|buy|kauf\\p{L}*|verkauf\\p{L}*|schlie\\p{L}*|cancel|is|are|ist|sind|can|could|kann)(?!\\p{L}))[^,;:!?–—]{2,75}?)',
  END = '(?=\\s*(?:[.,;:!?–—]|$)|\\s(?:for me|before|bevor|because|weil|and|und|with|mit)(?!\\p{L}))',
  CAN =
    "(?:can|may|should|could|must|might as well|needs? to|ha(?:s|ve) to|(?:ha(?:s|ve)|[’']?s|[’']?ve) got to|gotta|ought to|is to|are to|is ready to|are ready to|kann|können|darf|dürfen|soll|sollen|muss|müssen|sollte|sollten|könnte|könnten|gehört|gehören|wird|werden)",
  SHUT_EN =
    '(?:closed|shut|settled|cleared|cashed in|cashed out|cashed|wound up|wound down|finished|ended|wrapped up|taken off|taken down|sold|sold off|scrapped|cancell?ed|pulled|withdrawn|deleted|removed|booked|dropped|binned|killed|flattened|exited|retired|unwound|closed out|closed down)',
  SHUT_DE =
    '(?:geschlossen|beendet|aufgelöst|zugemacht|glattgestellt|dichtgemacht|verkauft|mitgenommen|eingetütet|abgestoßen|gestrichen|storniert|gelöscht|entfernt|rausgenommen|abgewickelt|liquidiert|rausgeworfen|abgebaut)',
  AWAY = '(?:come |go |vom |off )?(?:off(?: the)?(?: table| board| screen| books?)|vom tisch|away|weg|raus|zu|dicht|fort|down)';
/** What is done with it: an order is taken back, a stop is taken off, coins are sold, and a trade is closed. */
export const shut = (x: string): string => {
  const it = x.trim().replace(/(?: (?:bitte|please|jetzt|now|endlich|sofort))+$/iu, ''),
    front = /^\s/.test(x) ? ' ' : '';
  return front + shutOf(it);
};
const shutOf = (what: string): string => {
  const it = what.replace(/ (?:bet|wager|punt|gamble|wette)$/iu, ' trade');
  if (
    /(?<!\p{L})(?:orders?|bids?|auftr\p{L}*|order\p{L}*|\p{L}*limits?|kauflimit|verkaufslimit|queue)(?!\p{L})/iu.test(it) &&
    !/(?<!\p{L})trades?(?!\p{L})/iu.test(it)
  )
    return `cancel ${it}`;
  if (/ (?:stopp?s?|stop[- ]?loss|targets?|ziele?)$/iu.test(it) && !/(?<!\p{L})(?:without|ohne|with|mit|no|kein\p{L}*)(?!\p{L})/iu.test(it))
    return `remove ${it}`;
  if (
    /^(?:only |nur )?(?:half|a quarter|a third|two thirds|three quarters|ein viertel|ein drittel|zwei drittel|die hälfte|\d+ ?(?:%|percent|prozent)) /iu.test(
      it,
    )
  )
    return `${/(?<!\p{L})(?:coins?|münzen|spot|tokens?)(?!\p{L})/iu.test(it) ? 'sell' : 'close'} ${it}`;
  if (
    /^(?:(?:the|my|der|die|das|mein\p{L}*|den) )?(?:\p{L}+ )?(?:stopp?s?|stop[- ]?loss|targets?|ziele?)(?: (?:on|for|of|at|bei|beim|auf|von|vom) .*)?$/iu.test(
      it,
    )
  )
    return `remove ${it}`;
  if (/(?<!\p{L})(?:coins?|münzen|spot|tokens?)(?!\p{L})/iu.test(it)) return `sell ${it}`;
  // A bare name can be the coins or the trade, and "my" keeps that open.
  return `close out ${it.includes(' ') ? it : `my ${it}`}${it.split(' ').length < 3 ? ' completely' : ''}`;
};
const N =
    '(?:\\d[\\d.,]*\\d|\\d|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|twenty[- ]five|thirty|fifty|a hundred|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|fünfzehn|zwanzig|fünfundzwanzig|dreißig|fünfzig|hundert)',
  USD = `(?:\\$ ?\\d[\\d.,]*|${N} ?(?:dollars?|bucks|usd|\\$))`,
  WHICH = '(?:trade|position|long|short|bet|one|posi|deal)s?';

export const TURNS: readonly (readonly [RegExp, To])[] = [
  // Which of theirs.
  [re('(?:steepest|heaviest|hottest|biggest|largest|maximum|max) leverage'), 'highest leverage'],
  [
    re(
      '(?:der|den|dem|mein\\p{L}*) (?:höchste|höchsten|größte|größten|stärkste|stärksten) hebel(?= (?:in|auf) mein\\p{L}* (?:konto|account|depot))',
    ),
    'der trade mit dem höchsten hebel',
  ],
  [
    re(
      `(?:heaviest|fattest|chunkiest|bulkiest|schwerste[rsnm]?|fetteste[rsnm]?) (?=(?:open |offene\\p{L}* |running |laufende\\p{L}* )?(?:trade|position)s?)`,
    ),
    'biggest ',
  ],
  [
    re(
      '(?:top|best|biggest|star|bester?n?|größte[rnm]?|strongest) (?:earner|winner|performer|gewinner)(?! (?:short|long)|-(?:short|long))',
    ),
    'best trade',
  ],
  [
    re(
      '(?:worst|biggest|heaviest|largest|schlimmste[rnm]?|größte[rnm]?|schwerste[rnm]?|dickste[rnm]?) (?:loser|verlierer|sorgenkind(?: im minus)?|pain|verlustbringer)',
    ),
    'worst trade',
  ],
  [
    re(
      `(?<!(?:every|each|a|jede\\p{L}*) )(?:lone|sole|single|solitary) (?=(?:open |active |running |leveraged |offene\\p{L}* |aktive\\p{L}* |index |stock |crypto |equity |commodity |winning |losing )*${WHICH})`,
    ),
    'only ',
  ],
  [
    re(
      `(?<=my |the )one (?=(?:open |active |running |leveraged |margin |index |stock |crypto |equity |commodity |winning |losing )+${WHICH})`,
    ),
    'only ',
  ],
  [re('equity (?=(?:trade|position|long|short|bet)s?)'), 'stock '],
  [re('rohstoff-?(?<w>trades?|position(?:en)?|wetten?)'), 'rohstoff $<w>'],
  [re('krypto-?flanke(?: meiner (?:offenen )?trades)?'), 'krypto trades'],
  [re('index-(?<w>long|short|trade|position)'), 'index $<w>'],
  [re('(?<g>gewinner|verlierer|winner|loser)-(?<w>longs?|shorts?|trades?)'), '$<g> $<w>'],
  [re('verlust-(?<w>longs?|shorts?|trades?)'), 'verlierer $<w>'],
  [re('plus-trade'), 'gewinner trade'],
  [
    re(
      '(?:without|with no|lacking|missing) (?:a |any )?(?:safety net|protection|protective stop|stop on (?:it|them)|stop attached)|ohne (?:absicherung|sicherung|sicherheitsnetz|netz|schutz)|(?:die |that )?(?:noch |still )?(?:no|keinen|kein) stopp? (?:haben|yet)',
    ),
    'without a stop',
  ],
  [
    re(
      '(?:that |which |die )?(?:already |schon )?(?:carry|carrying|have|haben|with|mit|with an?) (?:a |an |einen |einem )?(?:active |aktivem |aktiven |running |laufendem )stopp?|that (?:already )?(?:carry|carries) a stop',
    ),
    'with a stop',
  ],
  // It can go.
  [
    re(
      `${START}${THING}(?: ${SMALL})* ${CAN}(?: ${SMALL})* (?:be |get )?(?:${SHUT_EN}|${SHUT_DE}|come off|go|gehen|${AWAY})(?: ${SMALL}| werden| off| out| away| the (?:table|board|screen)| vom tisch)*${END}`,
    ),
    (...found) => shut(named(found)['x']!),
  ],
  [
    re(
      `${START}${THING} (?:is|are|ist|sind|has|have|hat|haben)(?: ${SMALL})* (?:done|finished|fertig|durch|over|gelaufen|ausgedient|had enough time|run (?:its|their) course|had (?:its|their) (?:day|time)|no longer (?:wanted|needed)|not (?:needed|wanted) any ?more|hinfällig|überflüssig|erledigt)(?: ${SMALL}| with| für heute| for today| for me)*${END}`,
    ),
    (...found) => shut(named(found)['x']!),
  ],
  [re(`${START}${THING} isn[’']?t (?:needed|wanted)(?: any ?more| any longer)?${END}`), (...found) => shut(named(found)['x']!)],
  [
    re(
      "(?:i[’']?d|i would) (?:be|feel|sleep) (?:happier|relieved|better(?: off)?|glad|calmer|safer|lighter) without (?<x>[^,.;:!?–—]{3,60}?)(?: (?:sitting|hanging|lying|being|running)(?: there| around| about| open)*)?(?=\\s*[.,;:!?–—]|$)",
    ),
    (...found) => shut(named(found)['x']!),
  ],
  [
    re(
      "(?:i[’']?d|i would) (?:rather|prefer) not (?:to )?(?:keep|have|hold|leave) (?<x>[^,.;:!?–—]{3,60}?)(?: (?:open|running|on|around|any ?more|tonight|overnight|today|any longer))+(?=\\s*[.,;:!?–—]|$)",
    ),
    (...found) => shut(named(found)['x']!),
  ],
  [
    re(
      'ohne (?<x>(?:mein|den|die|das|diese)[^,.;:!?–—]{3,60}?) (?:schlafe ich|wäre mir|wär mir|ginge es mir|geht es mir|bin ich|wäre ich|fühle ich mich)(?: \\p{L}+){0,2} (?:besser|wohler|lieber|ruhiger|glücklicher|entspannter)(?=\\s*[.,;:!?–—]|$)',
    ),
    (...found) => shut(named(found)['x']!),
  ],
  // The deed as a name.
  [re('half[- ]exit (?:on|of|from|for) '), 'close half of '],
  [
    re(
      '(?:a |an )?(?:full|complete|total|quick|immediate|entire|straight)[- ](?:exit|clearance|closure|close-?out|liquidation|clear-?out|sell-?off) (?:on|of|from|for|out of|auf|bei|aus) ',
    ),
    'close out ',
  ],
  [re('(?:a |an )?(?:full |complete |total )?cancell?ation (?:of|for) '), 'cancel '],
  [re('(?:komplett|voll|total)(?:ausstieg|verkauf|auflösung|schließung) (?:aus|von|bei|auf|vom) '), 'schließe komplett '],
  [re('(?:auflösung|schließung|liquidierung|liquidation) (?:von |aller |sämtlicher |all )'), 'schließe alle '],
  [re('teilausstieg (?:von|mit|über) (?<q>\\d[\\d.,]* \\p{L}+) (?:bei|aus|von|beim) '), 'schließe $<q> von '],
  [
    re(
      '(?:a )?(?<w>stopp?|target|ziel|stop[- ]?loss)(?:[- ](?:removal|entfernung|löschung|deletion)) (?:on|from|for|of|bei|von|auf|beim) ',
    ),
    'remove the $<w> on ',
  ],
  [
    re(
      '(?:a )?(?:direction|side)(?:[- ](?:reversal|swap|flip|change|switch)) (?:on|for|of|bei|auf|in) |(?:richtungswechsel|seitenwechsel|drehung|umkehr) (?:bei|auf|beim|von|für) ',
    ),
    'flip ',
  ],
  [re('invert (?=it|that|them|my|the)'), 'flip '],
  [
    re(
      `${START}(?<x>(?:the|my|der|die|das|mein\\p{L}*) [^,.;:!?–—]{3,50}?) (?:soll|darf|kann|should|can|may|muss)(?: ${SMALL})* (?:umgedreht|gedreht|turned round|turned around|flipped|reversed|(?:auf|to) (?:die |the )?(?<g>long|short)[- ]?(?:seite|side) (?:wechseln|switch|move|go)|(?:switch|move|go) to (?:the )?(?<h>long|short)(?: side)?|(?:auf|to|over to) (?<f>long|short) (?:gedreht|umgedreht|turned|flipped))(?: werden)?(?: auf (?<d>long|short)| to (?<e>long|short))?${END}`,
    ),
    (...found) => {
      const { x, d, e, f, g, h } = named(found),
        side = d ?? e ?? f ?? g ?? h;
      return `${/^\s/.test(x!) ? ' ' : ''}flip ${x!.trim()}${side ? ` to ${side.toLowerCase()}` : ''}`;
    },
  ],
  [
    re(
      '(?<x>(?:the |my |mein\\p{L}* |der |die |das )[^,.;:!?–—]{3,45}?) (?:belongs|should be|ought to be|gehört|goes) (?:on (?:the )?|auf (?:die )?)?(?<d>long|short)(?:[- ](?:side|seite))? (?:instead|now|stattdessen|jetzt)',
    ),
    'flip $<x> to $<d>',
  ],
  [
    re(
      '(?:turn|flip|switch|bring) (?<x>(?:my|the) [^,.;:!?–—]{3,45}?) (?:around |round |over )?(?:to|onto|on to) (?:the )?(?<d>long|short)(?: side)?',
    ),
    'flip $<x> to $<d>',
  ],
  // What stays as it is, beside what goes.
  [
    re(
      '(?:,? ?(?:while|and|but|aber|und|whereas|während) |[,;–—] ?)(?:keep(?:ing)?|leav(?:e|ing)|lass(?:e|en)?|behalt(?:e|en)?) (?<x>(?:the |my |meine[nr]? |die |den |all )?[^,.;:!?–—]{2,40}?) (?:(?:trade|long|short|coins?) )?(?:open|running|alone|untouched|as (?:it is|they are)|(?:right )?where (?:it is|they are)|in peace|in ruhe|stehen|laufen|liegen)(?=\\s*[.,;:!?–—]|$)',
    ),
    (all, ...found) => {
      const x = named(found)['x']!;
      return `, leave ${x}${/(?<!\p{L})(?:trade|long|short|coins?|spot|position)(?!\p{L})/iu.test(x) ? '' : (/(?:trade|long|short|coins?)(?= (?:open|running|alone|untouched|as|right|where|in|stehen|laufen|liegen))/iu.exec(all)?.[0] ?? '') && ` ${/(?:trade|long|short|coins?)(?= (?:open|running|alone|untouched|as|right|where|in|stehen|laufen|liegen))/iu.exec(all)![0]}`} alone`;
    },
  ],
  [
    re(
      '(?:,? ?(?:while|and|but|aber|und|whereas|während) |[,;–—] ?)(?<x>(?:the |my |meine[nr]? |die |den |all )?[^,.;:!?–—]{2,45}?) (?:stays?|remains?|(?:are|is) staying|(?:shall|should|can|must|soll|sollen|kann|können) (?:stay|remain|bleiben)|bleibt|bleiben)(?: (?:put|there|untouched|on|open|running|right|exactly|just|where|they|it|are|is|as|in place|liegen|stehen|drin|unberührt|unangetastet))*(?=\\s*[.,;:!?–—]|$)',
    ),
    ', leave $<x> alone',
  ],
  [
    re(
      "(?:,? ?(?:and|but|aber|und) |[,;–—] ?)(?:don[’']?t|do not) touch (?:a single (?:coin|one) (?:in|of) |any (?:of |coin in )?)?(?<x>(?:my |the )?[^,.;:!?–—]{2,40}?)(?=\\s*[.,;:!?–—]|$)",
    ),
    ', leave $<x> alone',
  ],
  [
    re(
      '(?:,? ?(?:und|aber) |[,;–—] ?)(?<x>(?:die |den |das |meine[nr]? )[^,.;:!?–—]{2,40}?) (?:rührst du|rühren sie|rühr|fasst du|fass|rührt ihr)(?: bitte| mir)? nicht an(?=\\s*[.,;:!?–—]|$)',
    ),
    ', leave $<x> alone',
  ],
  [re(',? ?(?:and )?nothing (?:touched )?(?:on|from) the spot side(?: touched)?(?=\\s*[.,;:!?–—]|$)'), ''],
  // The leverage.
  [
    re(
      '(?:hebelverdopplung|verdopplung des hebels|leverage[- ]doubling|doubling (?:of )?the leverage) (?:bei|beim|auf|für|on|for|of) (?<x>[^,.;:!?–—]{3,40})',
    ),
    'double the leverage on $<x>',
  ],
  [
    re('(?:hebelhalbierung|halbierung des hebels|halving (?:of )?the leverage) (?:bei|beim|auf|für|on|for|of) (?<x>[^,.;:!?–—]{3,40})'),
    'halve the leverage on $<x>',
  ],
  [
    re(
      '(?:hebelsenkung|hebelerhöhung|hebeländerung|hebelanpassung|leverage (?:cut|change|reduction|increase)) (?:auf|to) (?<n>\\d[\\d.,]* ?x|\\p{L}+fach) (?:bei|beim|für|on|for) (?<x>[^,.;:!?–—]{3,40})',
    ),
    'set the leverage on $<x> to $<n>',
  ],
  [
    re(
      '(?<x>(?:the |my |mein\\p{L}* |der |die |das )[^,.;:!?–—]{3,40}?) (?:soll|darf|kann|should|can)(?: nur| noch| only| now)* (?:mit halbem hebel (?:laufen|weiterlaufen|fahren)|run (?:at|on|with) half the leverage)',
    ),
    'halve the leverage on $<x>',
  ],
  [
    re(
      '(?<x>(?:the |my |mein\\p{L}* |der |die |das )[^,.;:!?–—]{3,40}?) (?:can|could|should) (?:handle|take|carry|bear) (?:double|twice) the leverage',
    ),
    'double the leverage on $<x>',
  ],
  [
    re(
      'den hebel (?:bei|beim|auf|von|vom) (?<x>[^,.;:!?–—]{3,40}?) (?:auf das doppelte|aufs doppelte) (?:hochfahren|erhöhen|setzen|anheben|bringen)',
    ),
    'double the leverage on $<x>',
  ],
  [
    re(
      '(?:step|dial|bring|take|turn|wind) (?<d>down|up) (?:the |die |den |my )?(?:leverage|hebel) (?:on|auf|bei|beim|of) (?<x>[^,.;:!?–—]{3,40}?) (?:to|auf) (?=\\d)',
    ),
    'set the leverage on $<x> to ',
  ],
  [
    re(
      '(?<x>[^,.;:!?–—]{2,40}?) leverage (?:ought to|should|has to|needs to|can|must) (?:sit|be|run|go|stand)(?: down| up)? (?:at|to|on) (?<n>\\d[\\d.,]* ?x|\\p{L}+ times)(?: (?:instead of|not|rather than|statt) \\d[\\d.,]* ?x)?',
    ),
    'set the leverage on $<x> to $<n>',
  ],
  [
    re('(?:auf|to) (?<n>\\d[\\d.,]* ?x|\\p{L}+fach) (?:gebremst|gedrosselt|runtergefahren|reduziert|gesenkt|throttled|slowed)(?: werden)?'),
    'auf $<n> hebel gesenkt werden',
  ],
  // The money behind a trade.
  [
    re(
      `(?:shift|move|transfer|swap) (?<n>${USD}) (?:of )?margin (?:out of|from) (?<x>[^,.;:!?–—]{2,35}?) (?:and )?(?:onto|into|to|on) (?<y>[^,.;:!?–—]{2,35})`,
    ),
    'take $<n> margin out of $<x> and add $<n> margin to $<y>',
  ],
  [
    re(
      `(?<n>${USD}) margin aus (?<x>[^,.;:!?–—]{2,35}?) (?:rausziehen|rausholen|rausnehmen|nehmen|abziehen) und (?:auf|bei|in) (?<y>[^,.;:!?–—]{2,35}?) (?:draufpacken|drauflegen|packen|legen|nachlegen|stecken)`,
    ),
    'take $<n> margin out of $<x> and add $<n> margin to $<y>',
  ],
  [
    re(
      `(?:release|free up|recover|reclaim|get back|pull back|retrieve|liberate|unlock) (?<n>${USD}) (?:of |in )?(?:margin|collateral|own money)?(?: back)?(?: out)? ?(?:from|of|out of) (?<x>[^,.;:!?–—]{3,45})`,
    ),
    'take $<n> margin out of $<x>',
  ],
  [
    re(
      `(?:hol|nimm|zieh|take|pull|get|claw|bring|lös)(?: mir| me| back| bitte)* (?<n>${USD}) (?:of )?(?:margin|collateral|sicherheit|einsatz) (?:aus|from|out of|off|von|vom) (?<x>[^,.;:!?–—]{3,45}?)(?: (?:wieder|back|again))?(?: (?:frei|raus|heraus|zurück|ab|out|back))?(?=\\s*[.,;:!?–—]|$)`,
    ),
    'take $<n> margin out of $<x>',
  ],
  [
    re(
      `(?:toss|throw|chuck|stick|slap|drop|sling|shove|whack|bung|schmeiß|wirf|knall|hau|pack|schieb|steck|leg)(?: mir| bitte| mal)* (?<n>${USD}) (?:of )?(?:margin|collateral|sicherheit|einsatz) (?:onto|on to|on top of|into|auf|in) (?<x>(?:(?:my|the|mein\\p{L}*|den|die|das) )?[^,.;:!?–—]{2,30}? (?:shorts?|longs?|trades?|positions?))(?: (?:drauf|rein|nach))?(?=\\s*[.,;:!?–—]|$)`,
    ),
    'add $<n> margin to $<x>',
  ],
  [
    re(
      `(?<n>${USD}) (?:margin|collateral|sicherheit|einsatz) (?:aus|von|vom) (?<x>[^,.;:!?–—]{3,45}?) (?:zurückholen|zurücknehmen|abziehen|rausholen|entnehmen|rausziehen|herausnehmen)`,
    ),
    'take $<n> margin out of $<x>',
  ],
  [
    re(`(?:margin|sicherheiten)-?entnahme (?:von|über) (?<n>${USD}) (?:aus|von|vom|bei) (?<x>[^,.;:!?–—]{3,45})`),
    'take $<n> margin out of $<x>',
  ],
  [
    re(
      `(?:(?:pack|put|leg|lege|add|give|gib|throw|schieb|schmeiß|steck) )?(?<n>${USD}) (?:frisches kapital|frisches geld|fresh (?:capital|money|cash)|zusatz-?margin|extra-?margin|zusätzliche margin|margin buffer|margin cushion) (?:auf|an|bei|zu|to|on|onto|into|in|behind) (?<x>[^,.;:!?–—]{3,45}?)(?: (?:nachlegen|legen|packen|nachschießen|geben|stecken))?(?=\\s*[.,;:!?–—]|$)`,
    ),
    'add $<n> margin to $<x>',
  ],
  [
    re(
      `(?:another |an extra |a further )?(?<n>${USD}) (?:of |more |in |extra |additional |of extra |more of )*(?:collateral|margin) (?:belongs|goes|should go|can go|needs to go|has to go) (?:on|onto|behind|into|in|to|under) (?<x>[^,.;:!?–—]{3,45})`,
    ),
    'add $<n> margin to $<x>',
  ],
  [
    re(
      `(?:i[’']?d (?:feel|be|sleep) (?:safer|better|happier|calmer) with|i want|i[’']?d like) (?:another )?(?<n>${USD}) (?:of |more |extra |additional )*(?:collateral|margin) (?:behind|on|in|under|for) (?<x>[^,.;:!?–—]{3,45})`,
    ),
    'add $<n> margin to $<x>',
  ],
  [
    re(
      `(?<x>(?:the |my |mein\\p{L}* |der |die |das )?[^,.;:!?–—]{3,45}?) (?:needs|need|could use|can use|wants|deserves|braucht|bräuchte) (?:a |an |another |noch |eine[nr]? )?(?<n>${USD}) (?:of |more |extra |an |in )*(?:margin|collateral)(?: (?:buffer|cushion|puffer|polster|top-?up|more|mehr))?`,
    ),
    'add $<n> margin to $<x>',
  ],
  [
    re(
      `(?:buffer|cushion|bolster|shore up|pad|back up|strengthen|stützen?) (?<x>(?:my |the |mein\\p{L}* )[^,.;:!?–—]{3,40}?) with (?:another |an extra )?(?<n>${USD})(?: (?:of |in )?(?:additional |extra |more )?(?:collateral|margin|from (?:my )?free cash))?`,
    ),
    'add $<n> margin to $<x>',
  ],
  // How far a stop or a target stands away.
  [
    re(
      `(?<x>(?:the |my |mein\\p{L}* |der |die |das |dem |give (?:the |my )?|gib (?:dem |meinem )?)?[^,.;:!?–—]{2,40}? (?:stopp?|stop[- ]?loss)) (?:should |soll |could |can |kann |darf )?(?:sit |needs? |braucht |wants |use |gets? |have |bekommt |kriegt )?(?:um )?(?<n>${USD}|\\d[\\d.,]*)(?: points?| punkte)? (?:more |mehr |of |extra )*(?<w>breathing room|room|space|slack|air|luft|spielraum|platz|tightening|closer|tighter|enger|näher|further away|wider|looser|weiter weg)(?: (?:below|above|than it does now|than now|geben|lassen|dran|ran|sitzen|liegen|rücken|stehen|setzen|sit|please))*`,
    ),
    (all, ...found) => {
      const { x, n, w } = named(found);
      void all;
      return `move ${x!.replace(/^(?:give|gib) /i, '')} ${/tight|closer|enger|näher/i.test(w!) ? `closer by ${n!}` : `further away by ${n!}`}`;
    },
  ],
  // Up and down in other words.
  [re('(?:to|on|auf|zu[r]?) (?:the |die |der )?(?:downside|short side|short-seite)'), 'short'],
  [re('(?:to|on|auf|zu[r]?) (?:the |die |der )?(?:upside|long side|long-seite)(?! (?:goal|target))'), 'long'],
  [
    re(
      '(?:an? )?(?<x>(?!(?:the|an?|my|to|on|with|for|and|its?|more|big|any|der|die|das|auf|zur)(?!\\p{L}))(?:s&p(?: 500)?|\\p{L}+(?: (?:gas|oil|crude|500|100))?)) (?:downside|decline|slump|drop|dip play|weakness)(?=,| with| mit|$| \\d| \\$)',
    ),
    'short $<x>',
  ],
  [
    re(
      '(?:an? )?(?<x>(?!(?:the|an?|my|to|on|with|for|and|its?|more|big|any|der|die|das|auf|zur)(?!\\p{L}))(?:s&p(?: 500)?|\\p{L}+(?: (?:gas|oil|crude|500|100))?)) (?:upside|rise|bounce|rally|strength)(?=,| with| mit|$| \\d| \\$)',
    ),
    'long $<x>',
  ],
  [
    re('(?:shooting for|reward(?: of| at)?|payout(?: at| of)?|profit goal(?: at| of)?|goal(?: at| of)?|gewinnziel(?: bei)?) (?=[+\\d$])'),
    'target ',
  ],
  [re('(?:invalidation|invalidated|bail(?: out)?|cut it|cut me|out if wrong)(?: at)? (?=\\d|\\$)'), 'stop at '],
  [re('cash in at (?=\\d|\\$)'), 'target at '],
  [re('stopp?-entfernung'), 'stop entfernen'],
  // The orders that wait.
  [
    re(
      `(?:the |my |mein\\p{L}* |das |die |der )?(?:waiting |resting |open |wartende\\p{L}* |offene\\p{L}* )?(?<x>(?!(?:my|the|both|all|alle|beide|mein\\p{L}*|limit|order|open|move|waiting|resting)(?!\\p{L}))\\p{L}+)(?: coins?)?(?:[- ](?:(?<d>buy|sell|kauf|verkaufs?|short|long)))?[- ]?(?:limit (?<e>buy|sell)|kauf(?:limit|order)|shortlimit|limit|order|bid|purchase)s? (?:can |should |darf |soll |kann |could |may )?(?:belongs? |sit |go |liegen |moves? )?(?:bitte |please )?(?:um |by )?(?<n>${USD}|${N} (?:cents?|bucks)) (?<w>higher|lower|höher|tiefer|niedriger|weiter oben|weiter unten|up|down)(?: (?:liegen|sitzen|setzen|stehen|gesetzt werden|angesetzt werden))?`,
    ),
    (all, ...found) => {
      const { x, d = named(found)['e'], n, w } = named(found);
      void all;
      return `${/higher|höher|oben|up/i.test(w!) ? 'raise' : 'lower'} my ${x!}${d ? ` ${d}` : ''} order by ${n!}`;
    },
  ],
  [
    re(
      `(?<!move |raise my |lower my |move my (?:\\p{L}+ ){0,2})(?:the |my )?(?<x>(?!(?:my|the|both|all|limit|move)(?!\\p{L}))\\p{L}+)(?: coins?)?(?: (?<d>buy|sell))? (?:limit|order|bid) (?<w>up|down) (?:by )?(?<n>${USD}|${N} (?:cents?|bucks))`,
    ),
    (all, ...found) => {
      const { x, d, n, w } = named(found);
      void all;
      return `${/up/i.test(w!) ? 'raise' : 'lower'} my ${x!}${d ? ` ${d}` : ''} order by ${n!}`;
    },
  ],
  // What a sale brings goes into the next thing.
  [
    re(
      '(?:,? ?(?:and|und) |[,;–—] ?)(?:with )?(?:what (?:they|it|that|this) (?:brings?|fetch(?:es)?|makes?)(?: in)? going|what comes out (?:goes|going)|(?:the )?(?:sale )?(?:proceeds|money) (?:going|goes|to go)) (?:straight |right |directly |back )?into (?:real |actual )?',
    ),
    ' and put the proceeds into ',
  ],
  [
    re(
      '(?:,? ?(?:and|und) |[,;–—] ?)(?:let|have|use|with) (?:the )?(?:sale )?(?:proceeds|money|cash) (?:to )?(?:buy|fund|funding|buying|pay for|paying for|purchase) (?:real |actual )?',
    ),
    ' and put the proceeds into ',
  ],
  [
    re(
      '(?:and|und) (?:rotate|roll|deploy|move|put|direct|shift|send|funnel|reinvest|channel|recycle) (?:whatever|what|all that|the money that|everything that) (?:gets|is|comes|it|that|this|they) ?(?:freed up|freed|out|raises|brings in|brings|released|left|back)*(?: of it)? (?:straight |right )?(?:into|to|towards) (?:real |actual )?',
    ),
    'and put the proceeds into ',
  ],
  [
    re(
      '(?:and|und) (?:direct|put|roll|move|channel|send) (?<q>half|a third|a quarter) of (?:that |the |this )?(?:payout|money|sale|proceeds|sum|amount) (?:straight |right )?(?:into|to|towards) ',
    ),
    'and put $<q> of the proceeds into ',
  ],
  [
    re(
      'und das (?:frei ?gewordene|freigesetzte|freie) geld (?:in|auf) (?:echte |richtige )?(?<x>[^,.;:!?–—]{2,40}?) (?:anlegen|stecken|umschichten|investieren|packen|legen)',
    ),
    'und den erlös in $<x> stecken',
  ],
  [re('(?:and |und )?(?:put|move|roll) the sale money into '), 'and put the proceeds into '],
  [re('(?:die hälfte|die haelfte) (?:des|vom) verkaufserlös(?:es)?'), 'die hälfte vom erlös'],
];

const NUM: Readonly<Record<string, string>> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', fifteen: '15', twenty: '20', 'twenty-five': '25', 'twenty five': '25', thirty: '30', fifty: '50', eine: '1', zwei: '2', drei: '3', vier: '4', fünf: '5', sechs: '6', sieben: '7', acht: '8', neun: '9', zehn: '10', fünfzehn: '15', zwanzig: '20', fünfundzwanzig: '25', dreißig: '30', fünfzig: '50' }; // prettier-ignore
const NOW =
    '(?:now|right now|right away|straight away|immediately|at market|at once|jetzt|sofort|gleich|jetzt sofort|zum marktpreis|today|heute)',
  PRICE = '(?:\\$?\\d[\\d.,]*\\d|\\$?\\d)',
  OTHER = '(?:other|second|remaining|rest|last|zweite[nr]?|anderen?|restlichen?|übrigen?|verbleibende[nr]?|remainder)',
  AMOUNT = `(?:half|one half|(?:die |the )?hälfte|halb|a quarter|a third|ein viertel|ein drittel|(?:${N}))`;
const TWO = patterned(
  `^(?<a>[^;–—]{4,90}?)(?:\\s*[,;:–—]\\s*(?:and |und |while |dann |then )?| and | und )(?<b>(?:[^,;–—]{0,30} )?${OTHER}(?<=${B}${OTHER})(?!\\p{L})(?: (?<q>${AMOUNT})(?!\\p{L}))?[^;–—]{0,40}?) (?:at|bei|for|to|auf|until|erst bei|ab) (?<p>${PRICE})(?: ?(?:dollars?|\\$))?[^\\p{L}\\d]*$`,
  'iu',
);
const isHalf = (q: string): boolean => /half|hälfte|halb/i.test(q);
/** "Half of my Bitcoin long now, the other half at 53,000": two sales, each said whole. */
function nowAndLater(sentence: string): string {
  const m = TWO.exec(sentence.trim());
  if (!m?.groups || /(?<!\p{L})(?:buy|kauf\p{L}*|open|stopp?|target|ziel|if|wenn|sobald|when)(?!\p{L})/iu.test(sentence)) return sentence;
  const { a, q, p } = m.groups as { a: string; q?: string; p: string },
    first = patterned(
      `${B}(?<n>${AMOUNT})(?![\\p{L}\\d])[- ]?(?<of>(?:of|off|from|out of|vom|von|aus|aus dem|von dem) )?(?<x>.*)$`,
      'iu',
    ).exec(a);
  if (!first?.groups) return sentence;
  const n = first.groups['n']!;
  // "Ein Drittel, die anderen zwei Drittel": only halves and plain counts are put this way.
  if (/(?:drittel|viertel|thirds?|quarters?|fünftel|percent|prozent|%)/iu.test(sentence)) return sentence;
  const x = first.groups['x']!.replace(/^(?:exit |exits |off |out |raus )?(?:of|on|from|off|von|vom|aus|bei|beim) (?=\S)/iu, '')
    .replace(/(?<=\S )(?:off|out of|von|aus) (?=(?:my|the|mein\p{L}*|dem) )/giu, 'from ')
    .replace(patterned(`${B}${NOW}${E}`, 'giu'), ' ')
    .replace(
      /(?<![\p{L}])(?:can |should )?(?:be |get )?(?:off|out|raus|weg|abbauen|verkaufen|schließen|schliessen|sold|sell|go|rausnehmen|zumachen|closed|cashed in|exit|nehmen|loswerden|abstoßen)(?![\p{L}])/giu,
      ' ',
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!/\p{L}{2,}/u.test(x) || /\d/.test(x.replace(/\d+ ?x/i, '').replace(/^(?:my |the |mein\p{L}* )?\d[\d.,]* /iu, ''))) return sentence;
  const half = isHalf(n),
    whole = x.replace(/^(?:my |the |mein\p{L}* )?\d[\d.,]* (?=\p{L})/iu, 'my ');
  const part = (k: string): string =>
    isHalf(k) ? 'half of ' : `${NUM[k.toLowerCase()] ?? k} ${/^(?:quarter|third|a |ein )/i.test(k) ? 'of ' : ''}`;
  const later = q ?? (half ? 'half' : null);
  if (later === null || isHalf(later) !== half) return sentence;
  const verb = /(?<!\p{L})(?:coins?|spot|münzen)(?!\p{L})/iu.test(x) ? 'sell' : 'close',
    thing = half ? whole : whole.replace(/^(?:my |the |mein\p{L}* )/iu, '');
  return `${verb} ${part(n)}${thing} and ${verb} ${part(later)}${thing} at ${p}`;
}
const LADDER = patterned(
  `^(?<head>.{0,30}?)(?:${N} |a few )?(?:(?:equal|gleiche|kleine|tiny|small|identical|limit|separate|je|gleich große) )*(?<a>${USD})(?: (?:each|je|jeweils))?[- ](?:(?:equal|limit|spot) )*(?:bids?|buys?|limit[- ]?käufe|limits?|kauforders?|orders?|käufe|purchases?|limit[- ]orders?) (?:to (?:accumulate|buy|get) |for |on |auf |für |in )(?:real |actual |echte )?(?<x>[^,.;:!?–—\\d]{2,30}?)(?:,| at| bei|:) (?:at |bei )?(?<l>${PRICE}(?:(?:, | and | und |, and |, und | )${PRICE})+)[^\\p{L}\\d]*$`,
  'iu',
);
/** "Three equal $300 bids for Ether at 1,520, 1,470 and 1,420." */
function ladder(sentence: string): string {
  const m = LADDER.exec(sentence.trim());
  if (!m?.groups) return sentence;
  const { a, x, l } = m.groups as { a: string; x: string; l: string },
    at = l.split(/, and |, und |, | and | und | /);
  return at.length > 5 ? sentence : `buy ${x} ${at.map((p) => `${a} at ${p}`).join(' and ')}`;
}
const HALF = '(?:die )?(?:half|hälfte|haelfte|50 ?(?:%|percent|prozent)|fifty percent)',
  HALVES = patterned(
    `^(?<a>.{0,60}?)${B}${HALF}(?![\\p{L}\\d])(?<b>.{0,60}?)(?:[,;–—]| and | und |(?<=now|jetzt|market|sofort) )(?:.{0,25}?)${B}(?:(?:the |die )?(?:other |remaining |andere |restlichen |übrigen )?)${HALF}(?![\\p{L}\\d]).{0,20}? (?:at|bei|limit|auf|for|to) (?<p>\\$?\\d[\\d.,]*\\d)[^\\p{L}\\d]*$`,
    'iu',
  ),
  ROUND =
    /(?<![\p{L}\d])(?:take|takes|nimm|close|sell|schließ\p{L}*|verkauf\p{L}*|out|off|raus|weg|partial|exit|now|jetzt|immediately|sofort|right away|gleich|market|at market|zum marktpreis|with|mit|on|of|from|von|vom|aus|a|an|please|bitte|i want|cut|mach|zu)(?![\p{L}\d])/giu;
/** "BTC half off market, half limit 54000", "take 50% off my short now and close the remaining 50% at 1,450". */
function halves(sentence: string): string {
  if (/(?<!\p{L})(?:buy|kauf\p{L}*|open|stopp?|target|ziel|if|wenn|sobald|when|or|oder)(?!\p{L})/iu.test(sentence)) return sentence;
  const m = HALVES.exec(sentence.trim());
  if (!m?.groups) return sentence;
  const { a, b, p } = m.groups as { a: string; b: string; p: string },
    x = `${a} ${b}`
      .replace(ROUND, ' ')
      .replace(/[^\p{L}\d&' -]/gu, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  if (!/\p{L}{2,}/u.test(x) || /\d/.test(x) || x.split(' ').length > 5) return sentence;
  const verb = /(?<!\p{L})(?:coins?|spot|münzen)(?!\p{L})/iu.test(x) ? 'sell' : 'close';
  return `${verb} half of ${x} and ${verb} half of ${x} at ${p}`;
}
/** The sentence with its turns of phrase in plain words. */
export const turned = (sentence: string): string =>
  TURNS.reduce(
    (s, [from, to]) => {
      const now = typeof to === 'string' ? s.replace(from, to) : s.replace(from, to as (all: string) => string);
      return now === s ? s : now.replace(/ {2,}/g, ' ').trim();
    },
    ladder(halves(nowAndLater(sentence))),
  );
