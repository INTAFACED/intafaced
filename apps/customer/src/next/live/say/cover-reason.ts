/**
 * Why somebody wants it is no part of the order: "because Gold runs at 20x, close it completely before I go to bed", "my friend won't stop talking about
 * Avalanche, so throw 50 dollars into it", "…, damit wieder mehr Ruhe drin ist". The reason goes, and what it alone names ("it") is put by its name. A
 * reason that says when, how much or on what terms is none, and stays.
 */
import { patterned } from './patterns';
import { NAMES } from './cover-lists';

const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu'),
  names = (x: string): string[] => [...x.matchAll(patterned(`(?<![\\p{L}\\d])${NAMES}(?![\\p{L}\\d])`, 'giu'))].map((m) => m[0]),
  DEED =
    '(?:auto-?close|close|sell|buy|short|long|put|set|move|cut|add|take|trim|halve|reduce|raise|lower|drop|pull|cancel|open|go|get|throw|stick|book|flip|turn|swap|alert|ping|tighten|shut|exit|dump|scrap|remove|double|give|make|schließ|schliess|verkauf|kauf|setz|stell|leg|zieh|nimm|mach|streich|lösch|halbier|senk|heb|erhöh|dreh|tausch|geh|hol|pack|steck|gib|beend|eröffn|öffn|reduzier|storn|schieb|verschieb|investier|besorg|grab|snag|kill|unload|offload|swap|liquidate|bring)(?:e|en|ier|iere)?',
  /** Said before it: a cause, and then the deed. */
  CAUSE = patterned(
    `^(?:weil|da|because|since|as|to|now that|given that|nachdem|heading into|going into|before|bevor) (?!soon|long as|well)(?<why>[^,;:]{5,120})(?:, (?:so |also |dann |then |please |bitte |just |mal )*| so )(?<then>${DEED}(?!\\p{L}).+)$`,
    'iu',
  ),
  /** A remark, and then "so" and the deed. */
  SO = patterned(
    `^(?<why>[^,;:.!?$%\\d]{8,110}),? (?:so|also|deshalb|deswegen|therefore|darum) (?:please |bitte |just |mal |lets |let[’']s )*(?<then>${DEED}(?!\\p{L}).+)$`,
    'iu',
  ),
  /** Said behind it: what for. */
  FOR =
    /(?:,| )\s*(?:(?:so(?: that)?|damit|sodass) (?:i|my|ich|wieder|mein\p{L}*|we|things|it(?:[’']s| is)|there(?:[’']s| is)|es|die|der|das)(?!\p{L})(?<x>[^,;]{2,70})|(?:before|bevor|vor) (?:i |ich |dem |the )?(?:go(?:ing)? to )?(?:bed|sleep|schlafen(?:gehen)?|schlafen gehe|ins bett gehe|leave|fly|holiday|urlaub|weekend|wochenende))[\s.!]*$/iu,
  /** What makes it more than a reason. */
  TERMS = w(
    'if|when|once|unless|until|wenn|falls|sobald|bis|only|nur|except|außer|half|hälfte|halb|all|alles|stopp?|target|ziel|dollars?|bucks|prozent|percent|leverage to|hebel auf',
  ),
  ORDERS = patterned(`^(?:(?:please|bitte|ok|hey|just|so|i want to|i want|ich will|ich möchte) )*${DEED}(?!\\p{L})`, 'iu'),
  IT = /(?<!\p{L})(?:it|that one|that|them|es|ihn|sie|das ding|das teil|den|das)(?!\p{L})(?! \p{L}+(?:s|t)?(?:trade|coins?))/iu;

/** A headline before the order: "simplify: longs out", "3am thought: long BNB, 130", "Heute bin ich pleite: alle Münzen verkaufen". */
const HEAD = /^(?<head>[^:.;!?\d]{3,44}|\d{1,2} ?(?:am|pm|uhr)[^:.;!?\d]{0,30}|\p{L}+ (?:one|two|three|eins|zwei|drei)): (?=\p{L}|\d|\$)/iu,
  /** Words that say something of the order itself: then it is no mere headline. */
  OF_THE_ORDER = w(
    `(?:un)?${DEED}|longs?|shorts?|\\p{L}*trades?|positions?|\\p{L}*position(?:en)?|bets?|\\p{L}*wetten?|coins?|münzen|spot|orders?|\\p{L}*auftr\\p{L}*|bids?|stopp?s?|sl|tp|targets?|\\p{L}*ziel\\p{L}*|limit\\p{L}*|leverage|\\p{L}*hebel|margin|risk|risiko|half|hälfte|(?:a|one|ein|eine|einen|the|das) (?:quarter|viertel|third|drittel|fifth|fünftel|tenth|zehntel)|part|teil|keep|leave (?:some|a (?:bit|little|few))|halb(?! so wild)\\p{L}*|all|alle\\p{L}*|both|beide\\p{L}*|rest|tomorrow|morgen|later|später|next|nächste\\p{L}*|yesterday|gestern|if|when|once|unless|until|wenn|falls|sobald|not|nicht|no|kein\\p{L}*|never|nie|don[’']?t|says?|said|sagt|sagte|meint\\p{L}*|told|joke|witz|scherz|idea|idee|idle|what if|imagine|correction|korrektur|wait|warte|instead|stattdessen|winners?|losers?|gewinner|verlierer|bigger|smaller|up|down|out|raus|weg|zu|for|für|only|nur|except|außer|maybe|vielleicht|sold|selling|bought|buying|verkauft|gekauft|drauf|rein|dazu|extra|rück\\p{L}*|zurück|back|nach\\p{L}*|kidding|hypothetical\\p{L}*|theoreti\\p{L}*|would|could|should|might|hätte|würde|könnte|sollte|suppose|angenommen|pretend|almost|fast|beinahe|test|example|beispiel|question|frage|wonder\\p{L}*|tempted|thinking|überleg\\p{L}*|ob|one|older|oldest|newer|newest|first|last|second|biggest|largest|smallest|highest|lowest|größte\\p{L}*|kleinste\\p{L}*|älteste\\p{L}*|neueste\\p{L}*|erste\\p{L}*|letzte\\p{L}*|profit\\p{L}*|loss|losses|gewinn\\p{L}*|verlust\\p{L}*|money|cash|geld|dollars?|bucks|euros?|price|kurs|market|every\\p{L}*|any(?! ?more)\\p{L}*|each|jede\\p{L}*|whatever|whichever|those|mean|meant|meinte|leveraged?|levered|gehebelt\\p{L}*|stuff|kram|red|green|rote?[nrs]?|grüne?[nrs]?|real|actual|echte\\p{L}*|borrowed|geliehen\\p{L}*`,
  );
/** "Only got two minutes on break, grab $45 of Solana coins": a remark, and then the deed. */
const REMARK = /^(?<head>[^,.!;?$%–—]{6,70})(?:,|[.!;]| ?[–—]| - ) ?(?=\p{L})/iu,
  A_TIME =
    /(?<!\p{L})(?:\d{1,2}|one|two|three|four|five|ten|twenty|eine[nr]?|zwei|drei|vier|fünf|zehn|zwanzig) (?:minutes?|mins?|hours?|seconds?|am|pm|uhr|minuten?|stunden?|sekunden?)(?!\p{L})/giu,
  /** Said behind it: "…, gas prices are killing me", "to calm the account down", "für mehr Ruhe im Konto". */
  TAIL =
    /(?:,|[.!;] ?| ?[–—]| - ) ?(?<tail>(?:i|we|it|this|that|the|my|ich|wir|es|das|der|die|mein\p{L}*|because|denn|weil|too|zu|gotta|muss|need) [^,.!;?$%\d]{6,70})[\s.!]*$/iu,
  WHAT_FOR =
    / (?:(?:to|and) (?:calm|settle|relax|sleep|feel|be (?:safe|able|calm)|get some (?:sleep|rest|peace)|have (?:some )?(?:peace|less stress))(?!\p{L})[^,;.!?\d$%]{0,50}|für mehr (?:ruhe|schlaf|übersicht|luft|frieden)(?!\p{L})[^,;.!?\d$%]{0,30}|um (?:wieder |endlich )?(?:besser |ruhig(?:er)? )?(?:zu schlafen|schlafen zu können|ruhe zu haben|runterzukommen))(?=[\s.!?]*$)/iu,
  WHILE =
    /,? (?:while|während) (?:i(?:[’']?m| am)|ich) (?:gone|away|out|asleep|sleeping|working|driving|busy|offline|on|at|in|auf|bei|im|weg|schlafe|arbeite|unterwegs)(?!\p{L})[^,;.!?\d$%]{0,30}?(?=,|[.!;?]|$| (?:and|or|und|oder) )/iu,
  ON_SCREEN =
    /,? (?:(?:that(?:[’']s| is| are)?|which (?:is|are)|der|die|das) )?(?:just |grad |gerade |currently )?(?:sitting |showing |staring at me )?(?:on|auf) (?:my|the|meinem|dem) (?:screen|bildschirm|list|liste|board)(?: (?:steht|stehen|ist|sind|right now|leuchtet|leuchten))*(?=[\s.!?]*$)/iu,
  PREFIX =
    /^(?:zur|zum|for|aus) (?:risikobegrenzung|sicherheit|vorsicht|safety(?:[’']s sake)?|schutz|beruhigung|peace of mind),? (?=\p{L})/iu;
/** "Crawling out from under a sink", "heading out": what they are doing, and nothing that goes out. */
const DOING =
    /(?<!\p{L})(?!clos|sell|exit|cash|bail|mov|tak|pull|cut|gett|stop|dump)\p{L}{3,}ing (?:out|up|down|off|back|in)(?: (?:from|of|for|to))?(?!\p{L})/giu,
  idle = (x: string): boolean => !OF_THE_ORDER.test(x.replace(DOING, ' ')) && !names(x).length && !/\d/.test(x);
const SINKS = w(
    '(?:go(?:es|ing)?|head(?:s|ing|ed)?|com(?:es|ing)|turn(?:s|ing)?|slid(?:es|ing)|mov(?:es|ing)) (?:down|south|lower)|fall(?:s|ing)?|drop(?:s|ping)?|sink(?:s|ing)?|crash(?:es|ing)?|tank(?:s|ing)?|(?:geht|rutscht|stürzt)(?: \\p{L}+){0,2} (?:runter|ab|nach unten|bergab)|fällt|sinkt|fallen|sinken',
  ),
  CLIMBS = w(
    '(?:go(?:es|ing)?|head(?:s|ing|ed)?|turn(?:s|ing)?|mov(?:es|ing)) (?:up|north|higher)|ris(?:es?|ing)|climb(?:s|ing)?|rall(?:y|ies|ying)|soar(?:s|ing)?|geht(?: \\p{L}+){0,2} (?:rauf|hoch|nach oben|bergauf)|steigt|steigen',
  ),
  SIDED = w(
    'long|short\\p{L}*|sell\\p{L}*|verkauf\\p{L}*|close|exit|schließ\\p{L}*|out|raus|zu|stopp?|target|alert|cancel|coins?|münzen|half|hälfte',
  ),
  NOT_SO = w("not|nicht|won[’']?t|never|nie|kein\\p{L}*|no|stopp?ed|if|wenn|or|oder|but|aber"),
  /** "Put 300 on that". */
  ON_THAT =
    /^(?:(?:just|i[’']?ll|i|let[’']?s|please|bitte|go ahead and|can you|could you) )*(?:put|stick|bet|throw|chuck|drop|place|setz|steck|wett|pack)(?:e|en)? (?:me |mir |bitte |mal )*(?<n>(?:\$ ?)?\d[\d.,]*(?: ?(?:\$|dollars?|bucks))?) (?:on|in|into|auf|behind|dafür|darauf|drauf)(?: (?:that|it|this|das|den|die))?(?<then>,? (?:at|with|mit|bei) .{2,60})?[\s.!]*$/iu;
export function withoutReason(typed: string): string {
  if (typed.length > 320) return typed;
  let sentence = typed.replace(PREFIX, '').replace(WHAT_FOR, '').replace(WHILE, '').replace(ON_SCREEN, '');
  if (/\?\s*$/.test(sentence)) return sentence;
  const remark = REMARK.exec(sentence);
  if (
    remark &&
    idle(remark.groups!['head']!.replace(A_TIME, '').replace(/^only (?=got|have)/iu, '')) &&
    ORDERS.test(sentence.slice(remark[0].length))
  )
    sentence = sentence.slice(remark[0].length);
  const tail = TAIL.exec(sentence);
  if (tail && tail.index >= 8 && idle(tail.groups!['tail']!) && ORDERS.test(sentence)) sentence = sentence.slice(0, tail.index);
  let said = sentence;
  const head = HEAD.exec(said)?.groups!['head'];
  if (head && !OF_THE_ORDER.test(head) && !names(head).length) {
    const rest = said.slice(head.length + 2);
    // "Zulage: 5 Dollar Margin": which way it goes stands in the headline alone.
    if (!w('margin|marge|sicherheit|collateral').test(rest) || w(`${DEED}|drauf|raus|rein|dazu`).test(rest)) said = rest;
  }
  const m = CAUSE.exec(said)?.groups ?? SO.exec(said)?.groups;
  if (m && !ORDERS.test(m['why']!)) {
    const why = names(m['why']!),
      then = m['then']!;
    // "I think oil is going down, so put 300 on that": which way it goes stands in the reason, and is no mere reason.
    const [down, up] = [SINKS, CLIMBS].map((x) => x.test(m['why']!)),
      on = ON_THAT.exec(then)?.groups;
    if ((down || up) && !SIDED.test(then)) {
      if (on && down !== up && new Set(why.map((x) => x.toLowerCase())).size === 1 && !NOT_SO.test(m['why']!))
        said = `${down ? 'short' : 'long'} ${why[0]!} with ${on['n']!}${on['then'] ?? ''}`;
    } else if (names(then).length || !why.length) said = then;
    // "I'd rather own more Bitcoin, so buy me 0.002 coins if it falls to 47,200": the coin, at its price.
    else if (
      new Set(why.map((x) => x.toLowerCase())).size === 1 &&
      /^(?:buy|kauf|get me|hol)(?!\p{L}).*(?<!\p{L})(?:coins?|münzen)(?!\p{L})/iu.test(then)
    )
      said = then.replace(/(?<!\p{L})(?:coins?|münzen)(?!\p{L})/iu, (x) => `${why[0]!} ${x}`).replace(IT, why[0]!);
    else if (new Set(why.map((x) => x.toLowerCase())).size === 1 && IT.test(then)) said = then.replace(IT, `my ${why[0]!} trade`);
    // "My brother says short oil, so 60 dollars short": what of, stands before it.
    else if (
      new Set(why.map((x) => x.toLowerCase())).size === 1 &&
      /^(?:short|long|buy|kauf)(?!\p{L})|(?<!\p{L})(?:short|long)[\s.!]*$/iu.test(then) &&
      /\d/.test(then)
    )
      said = then.replace(/(?<!\p{L})(?:short|long|buy|kaufe?)(?!\p{L})/iu, (x) => `${x} ${why[0]!}`);
  }
  const end = FOR.exec(said);
  if (end && !names(end[0]).length && !/\d/.test(end[0]) && !TERMS.test(end[0])) {
    const front = said.slice(0, end.index).trim();
    if (front.length >= 8) said = front;
  }
  return said;
}
