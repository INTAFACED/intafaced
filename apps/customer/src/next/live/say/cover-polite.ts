/**
 * An order that is put as a question ("would you mind adding 20 of margin to …", "wäre es möglich, … zu setzen?"), and what somebody says first before the order
 * comes ("Zcash looks tired, short 900 of it"). Only the wrapping comes off: what is wanted, the names and the figures stay as they were said. A question for
 * advice ("should I sell?") and one that wants to know something ("could you tell me …") are no orders, and stay as they are.
 */
import { patterned } from './patterns';
import { inPlainWords } from './cover-bounds';
import { aside } from './cover-by-name';
import { NUMBER } from './cover-number';
import { NAMES } from './cover-lists';

const START = '(?<=^|[.!?;:,–—-]\\s{0,2}|(?:^|\\s)(?:and|und|so|also|aber|but|then|dann|hey|hi|please|bitte|okay|ok) )',
  SOFT =
    '(?:please |kindly |maybe |perhaps |possibly |just |quickly |simply |go ahead and |be so kind (?:as to|and) |be a dear and |bitte |mal |kurz |schnell |vielleicht |eventuell |einfach |freundlicherweise |netterweise |mir |uns |so (?:nett|lieb|gut|freundlich) sein und |denn |auch |noch |eben )*',
  /** What somebody asks to know, and no deed. */
  TELLS =
    /^(?:tell|show|say|explain|remind|help|give me (?:a|an|the|my) |check|look|see|read|list|count|sum|calculate|work out|know|lose|afford|earn|make (?:any )?money|get liquidated|trade|be |have (?:a look|more than)|use|describe|recommend|suggest|what|how|why)(?!\p{L})/iu,
  TELLS_DE =
    /(?<!\p{L})(?:sagen|zeigen|erkl(?:ä|ae)ren|helfen|verraten|nennen|auflisten|zusammenfassen|ausrechnen|berechnen|nachschauen|nachsehen|verlieren|verdienen|leisten|empfehlen|raten|vorschlagen|wissen|warum|wieso|wie ?viel\p{L}*)(?!\p{L})/iu,
  EN_ASKS = patterned(
    `${START}(?:(?:do|would) you mind(?: (?:if (?:you|we)|terribly))?|mind|(?:would|is|might) it (?:be )?(?:possible|ok|okay|all right|fine) (?:to|if (?:you|we|i))|(?:is there |there is )?any (?:chance|way) (?:(?:that )?(?:you|we|i) (?:could|can|might)|to|of)|(?:could|can|would|will|might|may) (?:you|we|i|u)|(?:i was |i[’']m )?(?:just )?wondering if (?:you|we|i) (?:could|can|might)|(?:i[’']d|i would) (?:really )?(?:appreciate it if you(?: could| would)?|like (?:you )?to|love (?:you )?to|be grateful if you could)|why don[’']?t (?:we|you|i)|how about (?:we|you)|how about|(?:would|does) it (?:not )?make sense to|(?:wouldn[’']?t|would) it (?:not )?be (?:better|wiser|smarter|safer|nicer|smart|wise) to) ${SOFT}(?=\\p{L})`,
    'giu',
  ),
  DE_ASKS = patterned(
    `${START}(?:(?:k(?:ö|oe)nnten|k(?:ö|oe)nntest|k(?:ö|oe)nnte|k(?:ö|oe)nnt|k(?:ö|oe)nnen|kannst|kann|w(?:ü|ue)rden|w(?:ü|ue)rdest|w(?:ü|ue)rde|d(?:ü|ue)rften|d(?:ü|ue)rfte|darf|d(?:ü|ue)rfen|magst|m(?:ö|oe)chtest|wollen|wollten) (?:sie|du|wir|ich|man) |(?:kannst|k(?:ö|oe)nntest) (?=(?:bitte|mal|einfach|kurz) ))${SOFT}(?=[\\p{L}\\d$])`,
    'giu',
  ),
  DE_ZU = patterned(
    `${START}(?:(?:w(?:ä|ae)re|ist|w(?:ä|ae)r) es (?:vielleicht |eventuell |denn |bitte |nicht )?(?:m(?:ö|oe)glich|machbar|okay|ok|drin|in ordnung|kl(?:ü|ue)ger|besser|entspannter|sicherer|sinnvoller|sinnvoll|schlauer)|w(?:ä|ae)r(?:en|st|t)? (?:sie|du|ihr) so (?:nett|lieb|freundlich|gut|gn(?:ä|ae)dig)|(?:h(?:ä|ae)tten|h(?:ä|ae)ttest) (?:sie|du) die g(?:ü|ue)te|w(?:ü|ue)rde es (?:ihnen|dir) (?:etwas|was|viel) ausmachen|macht es (?:ihnen|dir) (?:etwas|was) aus|(?:gibt es|gibt[’']?s) (?:die|eine) m(?:ö|oe)glichkeit),? ${SOFT}(?=[\\p{L}\\d$])`,
    'giu',
  ),
  ING: Readonly<Record<string, string>> = {
    adding: 'add', selling: 'sell', closing: 'close', buying: 'buy', putting: 'put', setting: 'set', moving: 'move', cutting: 'cut', cancelling: 'cancel', canceling: 'cancel', taking: 'take', opening: 'open', shorting: 'short', trimming: 'trim', raising: 'raise', lowering: 'lower', dropping: 'drop', flipping: 'flip', reversing: 'reverse', removing: 'remove', halving: 'halve', doubling: 'double', getting: 'get', grabbing: 'grab', dumping: 'dump', scrapping: 'scrap', killing: 'kill', bumping: 'bump', topping: 'top', reducing: 'reduce', increasing: 'increase', changing: 'change', going: 'go', shutting: 'shut', pulling: 'pull', placing: 'place', throwing: 'throw', using: 'use', swapping: 'swap', exiting: 'exit', booking: 'book', locking: 'lock', turning: 'turn', letting: 'let', tightening: 'tighten', pushing: 'push', shifting: 'shift', trading: 'trade', rolling: 'roll', splitting: 'split', picking: 'pick', chopping: 'chop', slashing: 'slash', covering: 'cover', sticking: 'stick', withdrawing: 'withdraw', dialing: 'dial', dialling: 'dial', bringing: 'bring', making: 'make', wiping: 'wipe', bailing: 'bail', winding: 'wind', binning: 'bin', }; // prettier-ignore
/** "… zu verkaufen", "… einzutragen", "… hinzuzufügen": the deed without its "zu". */
const PARTS =
  '(?:ab|an|auf|aus|ein|heraus|raus|hinzu|dazu|nach|hoch|runter|herunter|herab|herauf|rauf|um|vor|weg|zu|zurück|nieder|drauf|rein|heran|fest|glatt|dicht|frei|los|nieder|mit|unter|bei|zusammen|weiter)';
const bare = (part: string): string =>
  part
    .replace(patterned(`(?<!\\p{L})(${PARTS})zu(\\p{L}{3,}n)(?!\\p{L})`, 'giu'), '$1$2')
    .replace(/(?<!\p{L})zu (?=\p{Ll}{2,}(?:en|ern|eln)(?!\p{L}))/gu, '');
/** What the question says, up to its own end. */
const upTo = (rest: string): [string, string] => {
  const at = rest.search(/[?!;]|\.(?!\d)|$/u);
  return [rest.slice(0, at), rest.slice(at)];
};

/** "Would it make sense to close it?", "wäre es klüger, …?": somebody asks for advice, and only their own yes behind it makes it an order. */
const ADVICE =
  /(?<!\p{L})(?:(?:would|does|wouldn[’']?t) it (?:not )?(?:make sense|be (?:better|wiser|smarter|safer|nicer|smart|wise))|(?:wäre|waere|ist|wär) es (?:denn |nicht |vielleicht |eventuell )*(?:klüger|besser|entspannter|sicherer|sinnvoll\p{L}*|schlauer))(?!\p{L})/iu;
/** A question for advice that nobody has said yes to. */
export const advice = (sentence: string): boolean => ADVICE.test(sentence) && /\?\s*$/.test(sentence);
function plainlyAsked(sentence: string, agreed = false): string {
  if (!agreed && ADVICE.test(sentence)) return sentence;
  for (const [ask, de, zu] of [
    [EN_ASKS, false, false],
    [DE_ZU, true, true],
    [DE_ASKS, true, false],
  ] as const) {
    ask.lastIndex = 0;
    const m = ask.exec(sentence);
    if (!m) continue;
    const before = sentence.slice(0, m.index),
      [deed, after] = upTo(sentence.slice(m.index + m[0].length));
    if (de ? TELLS_DE.test(deed) : TELLS.test(deed)) continue;
    // "Can I have", "may I": what somebody may or could do at all is a question, unless it says how much or of what.
    if (deed.trim().split(/\s+/).length < 2) continue;
    const now = de
      ? zu
        ? bare(deed)
        : deed
      : deed.replace(/^(\p{L}+)(?!\p{L})/u, (v) => ING[v.toLowerCase()] ?? v).replace(/ and (\p{L}+ing)(?!\p{L})/gu, (all, v: string) => (ING[v.toLowerCase()] ? ` and ${ING[v.toLowerCase()]!}` : all)); // prettier-ignore
    return `${before}${now.replace(/^[\s,]+/, '')}${after.startsWith('?') ? `.${after.slice(1)}` : after}`;
  }
  return sentence;
}

/** Somebody thinks something of a market, and then says what to do: the market is named before, and "it" stands in the order. */
const VIEW = patterned(
    `^(?<front>[^.;!?]{0,40}?)(?<!\\p{L})(?:(?:the|der|die|das) )?(?<x>${NAMES})(?!\\p{L}|[-’'])(?<view> [^.;:!?\\d$]{3,70}?)[,;:.–—-]+ (?:(?:so|and|also|und|then|dann|let[’']?s|i[’']?ll|i want to|i(?: would|[’']?d) like to|please|bitte) )*(?<deed>(?:go )?(?:short|long)|sell|buy|geh(?:e|en)?(?= [^.;!?]*(?:short|long)(?!\\p{L}))|kauf\\p{L}*|shorte?|longe?)(?!\\p{L})(?<rest>.*)$`,
    'iu',
  ),
  OPINION =
    /(?<!\p{L})(?:seems?|looks?|feels?|has|have|had|is|are|got|topp\p{L}*|peaked|think|reckon|gonna|going|will|might|could|keeps?|sieht|wirkt|scheint|hat|ist|wird|läuft|geht|dürfte|glaub\p{L}*|denke?|finde?|gefällt|like|trust|rate|fancy|mag|trau\p{L}*)(?!\p{L})/iu,
  ALL_NAMES = patterned(`(?<!\\p{L})${NAMES}(?!\\p{L})`, 'iu'),
  A_TRADE = /(?<!\p{L})(?:my|mein\p{L}*|trades?|positions?|orders?|stopp?s?|coins?|münzen|long|short|if|wenn|when|sobald|falls|once|not|nicht|don[’']?t|never|kein\p{L}*)(?!\p{L})/iu; // prettier-ignore
function viewed(sentence: string): string {
  const m = VIEW.exec(sentence);
  if (!m?.groups) return sentence;
  const { front, x, view, deed, rest } = m.groups as Record<'front' | 'x' | 'view' | 'deed' | 'rest', string>;
  const seen = (front + view).replace(
    /(?<!\p{L})(?:gar |überhaupt |so )?nicht(?= *$)|(?<!\p{L})(?:do not|don[’']?t)(?= (?:like|trust|rate|fancy)(?!\p{L}))/giu,
    ' ',
  );
  if (!OPINION.test(seen) || A_TRADE.test(seen) || ALL_NAMES.test(front + view) || ALL_NAMES.test(rest) || !/\d|\p{L}/u.test(rest))
    return sentence;
  return `${x}: ${`${deed.trim()}${rest}`.replace(/^sell (?:it |that |some )?short(?!\p{L})/iu, 'short')}`;
}

/** "5 of my 12 SOL coins": five of them. And the coins are sold "without touching the trade": it is about the coins anyway. */
const OF_HOW_MANY =
    /(?<!(?:keep|keeping|behalte?|behalten|leave) )(?<!\p{L})(?<n>\d[\d.,]*|\p{L}+) (?<of>of (?:my|the)|(?:von )?(?:meiner|meinen|der|den)) (?:\d[\d.,]*) (?=(?:\p{L}+[- ]){1,4}(?:coins?|münzen|tokens?)(?!\p{L}))/giu,
  APART =
    /(?:,? (?:and |und |but |aber )?(?:without touching|without (?:affecting|closing)|(?:but )?(?:leave|keep)(?=[^,.;]* (?:alone|running|open|as (?:it )?is|untouched|going))|ohne|während|lass(?:en)?|while|(?:obviously |clearly |of course |natürlich |aber )?(?:not|nicht)(?= (?:my|the|mein\p{L}*|die|den)(?!\p{L})))) (?<what>[^,.;:!?\d]{3,40}?)(?: (?:anzurühren|anzufassen|zu berühren|zu schließen|weiterläuft|weiter läuft|läuft|offen bleibt|bleibt|laufen(?: lassen)?|in ruhe(?: lassen)?|alone|running|runs(?: on)?|open|untouched|going|stays open|keeps running))?(?=\s*(?:[.!?]*$|[,;.]))/iu;
const COINS = /(?<!\p{L})(?:coins?|münzen|spot|tokens?)(?!\p{L})/iu,
  TRADES = /(?<!\p{L})(?:leveraged|gehebelt\p{L}*|\p{L}*trades?|\p{L}*positions?|\p{L}*position\p{L}*|longs?|shorts?|perps?)(?!\p{L})/iu;
function apart(sentence: string): string {
  const one = sentence.replace(OF_HOW_MANY, '$<n> $<of> '),
    m = APART.exec(one);
  if (!m) return one;
  const what = m.groups!['what']!,
    rest = one.slice(0, m.index) + one.slice(m.index + m[0].length),
    [a, b] = [COINS.test(what), TRADES.test(what)];
  if (a === b || !ALL_NAMES.test(what)) return one;
  return (a ? TRADES.test(rest) && !COINS.test(rest) : COINS.test(rest) && !TRADES.test(rest)) ? rest : one;
}

/** "Selling 0.01 of my coins and moving the money into Ether sounds sensible right now." */
const SOUNDS =
    /^(?<deed>\p{L}+ing (?:[^.;!?]|\.(?=\d)){6,}?) (?:sounds?|seems?|feels?|looks?|would be|is|makes?) (?:like )?(?:a |an |the |about |pretty |very |quite |perfectly |really )*(?:sensible|good|right|smart|wise|sense|reasonable|nice|great|fine|fair|best|plan|idea|move|call)(?: (?:sensible|good|right|smart|wise|idea|move|call|plan|thing|to me|to do|now|today|here|for now|at the moment|right now))*[\s.!]*$/iu,
  DONE: Readonly<Record<string, string>> = { geschlossen: 'schließen', verkauft: 'verkaufen', zugemacht: 'zumachen', aufgelöst: 'auflösen', gestrichen: 'streichen', gelöscht: 'löschen', storniert: 'stornieren', halbiert: 'halbieren', beendet: 'beenden', entfernt: 'entfernen', }, // prettier-ignore
  /** "Darf mein ältester Trade bitte komplett raus?", "Darf mein Long zur Hälfte raus und …?" */
  MAY_GO =
    /^(?:darf|dürfen|dürfte|dürften|kann|können|könnte|könnten) (?<x>(?:mein|der|die|das|den)[^.;!?]{3,60}? (?:raus|weg|zu)(?!\p{L})[^.;!?]*)[?.!]*$/iu,
  MAY_BE = patterned(
    `^(?:\\p{L}{2,5},? )?(?:darf|dürfen|dürfte|dürften|kann|können|könnte|könnten) (?<x>(?:mein|der|die|das|den)[^.;!?]{3,70}?) (?<v>${Object.keys(DONE).join('|')}) werden\\s*[?.!]*$`,
    'iu',
  );
function done(sentence: string): string {
  const m = MAY_BE.exec(sentence);
  if (m?.groups) return `${m.groups['x']!.replace(/ bitte(?!\p{L})/iu, '')} ${DONE[m.groups['v']!.toLowerCase()]!}.`;
  const go = MAY_GO.exec(sentence)?.groups?.['x'];
  if (go) return `${go.replace(/ bitte(?!\p{L})/iu, '')}.`;
  const deed = SOUNDS.exec(sentence)?.groups?.['deed'];
  if (!deed) return sentence;
  const first = /^\p{L}+/u.exec(deed)![0].toLowerCase();
  if (!ING[first]) return sentence;
  return `${deed.replace(/^\p{L}+/u, ING[first]).replace(/(?<= (?:and|then|and then) )(\p{L}+ing)(?!\p{L})/giu, (v: string) => ING[v.toLowerCase()] ?? v)}.`;
}
/**
 * "Move the SOL order to 80 — no wait, just cancel it": only what comes after holds, and "it" is what was spoken of before. Not a word of the first half is left.
 */
const TAKEN_BACK =
    /^(?<first>[^.;!?]{8,}?)\s*[,.…–—-]+ ?(?:(?:actually|no|nah|wait|hang on|hold on|hmm+|sorry|nee|nein|ach|ne|moment|halt|oder|doch)[, ]+)*(?:scratch that|scrap that|forget (?:that|it)|never ?mind(?: that)?|vergiss (?:es|das)|ach nee?|ach nein|doch nicht|lieber nicht|quatsch|streich das)[,.;:–— -]+(?:(?:just|simply|instead|rather|please|lieber|einfach|bitte|and|und) )*(?<then>\p{L}[^?]{5,})$/iu,
  HELD = patterned(
    `(?<!\\p{L})(?:my|the|mein\\p{L}*|den|die|das|der) (?:\\p{L}+ )?${NAMES}[- ](?:(?:buy|sell|kauf|verkaufs?|limit)[- ]?)?(?:short|long|trade|position|coins?|münzen|orders?|bid|auftrag|limit)(?!\\p{L})`,
    'iu',
  ),
  DOES =
    /^(?:put|set|close|cancel|sell|move|cut|take|add|delete|remove|lösch\p{L}*|schlie(?:ß|ss)\p{L}*|streich\p{L}*|setz\p{L}*|mach\p{L}*|verkauf\p{L}*|stell\p{L}*|leg\p{L}*|zieh\p{L}*|nimm|halbier\p{L}*|stornier\p{L}*)(?!\p{L})/iu,
  IT = /(?<!\p{L})(?:it|that one|the (?:order|trade|position)|(?:die|den|das|diese) (?:order|auftrag|trade|position)|ihn|sie|es|da|dafür|dort)(?!\p{L})/iu; // prettier-ignore
function recanted(sentence: string): string {
  const m = TAKEN_BACK.exec(sentence);
  if (!m?.groups) return sentence;
  const { first, then } = m.groups as Record<'first' | 'then', string>,
    alone = ALL_NAMES.exec(first)?.[0],
    what = HELD.exec(first)?.[0] ?? (alone && `my ${alone} trade`);
  if (!what || !DOES.test(then) || ALL_NAMES.test(then) || !IT.test(then)) return sentence;
  return then.replace(IT, what);
}
/** "Listen, I'm stuck at the airport, close my …": where somebody is, before the first word that asks for something. */
const HURRY =
    /^(?:(?:hey|hi|yeah|ja|ok|okay|so|yo|listen|quick|schnell)[, ]+)*(?:before|bevor) (?:i|we|ich|wir|the|die|der|das|my|mein\p{L}*) (?:\p{L}+[, ]+){1,9}?(?=(?:please |bitte |can you |could you |kannst du )?(?:put|set|close|sell|buy|cancel|move|take|add|schlie(?:ß|ss)\p{L}*|verkauf\p{L}*|kauf\p{L}*|setz\p{L}*|mach|zieh|leg|nimm)(?!\p{L}))/iu,
  WHERE_I_AM =
    /^(?:(?:hey|hi|hallo|listen|look|sorry|ok|okay|so|yo|ja|hör mal|ja hör mal|also|du|na)[, ]+)*(?:i[’']?m|i am|ich bin|bin|ich steh\p{L}*|ich sitz\p{L}*|ich hock\p{L}*|ich lieg\p{L}*|steh|sitz|lieg|hock|just|still|grad|gerade) (?<at>(?:\p{L}+[, ]+){1,8}?)(?=(?:(?:can|could) you |kannst du |könntest du )|(?:please |bitte |mal |just )?(?:close|sell|buy|cancel|put|set|move|take|short|long|add|schlie(?:ß|ss)\p{L}*|verkauf\p{L}*|kauf\p{L}*|mach|setz\p{L}*|zieh|leg|nimm|stell\p{L}*|streich\p{L}*|lösch\p{L}*)(?!\p{L}) )/iu,
  MATTERS =
    /(?<!\p{L})(?:not|n[’']t|nicht|kein\p{L}*|never|nie|if|wenn|falls|when|sobald|until|bis|unless|before|bevor|long|short|flat|in|out|up|down|going|gonna|thinking|about|to|tempted|happy|over|done|fertig|raus|drin|long|versucht|dabei|dafür|dagegen|or|oder|should|than|as|weder|eher)(?!\p{L})/iu,
  PLACE = /^(?:\p{L}+ )?(?:stuck |standing |sitting |waiting |just |gleich |gerade |grad |schon |noch )*(?:in|into|on|onto|off|out of|at|an|im|am|zum|zur|vorm|auf|bei|beim|got|unterwegs|afk|busy|late|driving|walking|running) /iu; // prettier-ignore
function placed(sentence: string): string {
  const hurry = HURRY.exec(sentence);
  if (
    hurry &&
    !ALL_NAMES.test(hurry[0]) &&
    !/\d/.test(hurry[0]) &&
    !/(?<!\p{L})(?:falls?|drops?|hits?|reach\p{L}*|not|nicht)(?!\p{L})/iu.test(hurry[0])
  )
    return sentence.slice(hurry[0].length);
  const m = WHERE_I_AM.exec(sentence),
    at = m?.groups?.['at'];
  if (!m || !at) return sentence;
  const rest = at.replace(PLACE, '');
  return rest === at || MATTERS.test(rest) || ALL_NAMES.test(at) ? sentence : sentence.slice(m[0].length);
}

/** A word that asks for something to be done. */
const DEEDS =
    '(?:put|set|clos\\p{L}+|cancel|scrap|dump|ditch|end|sell|buy|move|cut|take|add|delete|remove|trim|shut|drop|bring|lower|raise|reduce|get|bin|kill|flip|book|pull|halve|double|give|throw|ease|dial|scale|step|clear|wipe|clean|tuck|open|short|long|go (?:long|short)|leave|keep|risk|lock|bump|lösch\\p{L}*|schlie(?:ß|ss)\\p{L}*|streich\\p{L}*|setz\\p{L}*|mach\\p{L}*|verkauf\\p{L}*|kauf\\p{L}*|stell\\p{L}*|leg|lege|legen|zieh\\p{L}*|nimm|nehmen|halbier\\p{L}*|stornier\\p{L}*|trag\\p{L}*|reduzier\\p{L}*|senk\\p{L}*|pack\\p{L}*|gib|dreh\\p{L}*|hol|geh|schieb\\p{L}*|heb|erhöh\\p{L}*|lass\\p{L}*|kündig\\p{L}*|weg|raus|zu|off|out|gone)',
  /** Any deed at all in what comes first: then it is no remark, and it is never left out. */
  DEED_IN = patterned(
    `(?<!\\p{L})(?:${DEEDS}|exit|flatten|offload|unload|liquidat\\p{L}*|liquidier\\p{L}*|beend\\p{L}*|steck\\p{L}*|investier\\p{L}*|(?:er)?öffne?|shed|chop|slash|alert|ping|notify|boost|swap|tausch\\p{L}*|wechsel\\p{L}*|umdreh\\p{L}*|park|invest|reinvest|withdraw|yank|draw|inject|transfer|shave|strip|slide|knock|chuck|verdoppel\\p{L}*|kürz\\p{L}*|schmeiß|kipp|hau|verschieb\\p{L}*|besorg\\p{L}*|turn|reverse|protect|grab|snag|scoop)(?!\\p{L})`,
    'iu',
  ),
  SO =
    '(?:(?:so|and|also|und|then|dann|let[’\\x27]?s|let us|i[’\\x27]?ll|i want to|i[’\\x27]?d like to|please|bitte|just|simply|yes|yeah|yep|ja|ok|okay|now|jetzt|lass uns|go ahead and|could (?:you|we)|can (?:you|we)|kannst du|können wir|könnten wir|shouldn[’\\x27]?t we)[, ]+)*',
  /** "Gold has been against me all morning; could we just close that short": a remark, and then the order. */
  TWO_PARTS = patterned(
    `^(?<first>[^?!]{8,}?)(?:[?!;:…]+|\\.(?!\\d)|,(?!\\d)| [—–-])\\s+(?<so>${SO})(?<then>(?:${DEEDS}(?!\\p{L}).*|(?:die|den|das|dem|einen?|nen|mein\\p{L}*|\\d)[^?]*(?:en|ern|eln)\\W*))$`,
    'iu',
  ),
  /** Said of an order and not of a mood: a part with one of these holds something that would be missed. */
  WEIGHS =
    /(?<!\p{L})(?:if|when|once|unless|until|except|only|instead|wenn|falls|sobald|außer|ausser|nur|statt|stattdessen|half|all|every|both|alle|jede\p{L}*|beide\p{L}*|hälfte|proceeds|erlös\p{L}*|first|zuerst|erst|dann|then|orders?|order|auftr\p{L}*|coins?|münzen|spot|i want|i[’']d like|ich will|ich möchte|tomorrow|morgen|yesterday|gestern|next|he|she|er|told|said|says|sagt|if only|kidding|joking|purchase|sale|buy|kauf|verkauf|never mind|forget|vergiss|instead of)(?!\p{L})/iu,
  /** A name with what it is, or alone. */
  THE_ONE = patterned(
    `(?<!\\p{L})(?:(?:my|the|mein\\p{L}*|den|die|das|der|dem) )?(?:\\p{L}+ )?${NAMES}[- ](?:short|long|trade|position|bet|wette)(?!\\p{L})`,
    'iu',
  ),
  THIS =
    /(?<!\p{L})(?:it|them|that (?:one|short|long|trade|position|bet)|this (?:one|short|long|trade|position)|the (?:short|long|trade|position)|(?:den|diesen|dem|die|diese) (?:short|long|trade|position)|ihn|sie|davon|dafür|der)(?!\p{L}| \p{L}*(?:hälfte|rest|stop))/iu;
const HOW_MANY =
  /\d|(?<!\p{L})(?:(?:one|two|three|four|five|six|seven|eight|nine|a|an|ein|eine|zwei|drei|vier|fünf|sechs|sieben|acht|neun) (?:\p{L}+[- ])?(?:shares?|aktien?|coins?|ounces?|oz|unzen?|barrels?|stück|of (?:it|them))|\p{L}*(?:hundred|hundert|thousand|tausend)\p{L}*|(?:ten|eleven|twelve|zehn|elf|zwölf|\p{L}+teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|\p{L}+(?:zehn|zig|ßig))|dollars?|bucks|max(?:imum|imal)?|mehr als|more than|höchstens|at most)(?!\p{L})/iu;
/** What a remark may only speak of where the order behind it does as well. */
const ABOUT = [/stopp?/iu, /target|ziel/iu, /margin|sicherheit/iu, /leverage|hebel/iu, /limit/iu];
function remarked(sentence: string): string {
  const m = TWO_PARTS.exec(sentence);
  if (!m?.groups) return sentence;
  const { first, then } = m.groups as Record<'first' | 'then', string>;
  // "Tesla stop: gone" is about the stop, and what comes after has to speak of it too.
  if (ABOUT.some((one) => one.test(first) && !one.test(then))) return sentence;
  // "One share of Nvidia would be nice, get it", "max thirty dollars of loss, set the stop": how much of it is no remark.
  const rest = first
    .replace(/\d+(?:[.,]\d+)? ?x(?!\p{L})|(?<!\p{L})(?:mit|at) \p{L}+fach\p{L}*/giu, ' ')
    .replace(
      /(?:up|down|plus|minus|made|gave me|lost|gained|gewonnen|verloren|im (?:plus|minus)) (?:about |around |rund |etwa )?(?:\$ ?\d[\d.,]*|(?:\d[\d.,]*|\p{L}+(?:[- ]\p{L}+)?) ?(?:dollars?|bucks|\$|usd|%|percent|prozent))/giu,
      ' ',
    )
    .replace(/(?:\d[\d.,]*(?:er)? (?:stopp?|target|ziel)|(?:stopp?|target|ziel) (?:at |bei |of )?\d[\d.,]*)/giu, ' ')
    .replace(/(?:my|mein\p{L}*|die|the) (?:two|three|four|five|six|zwei|drei|vier|fünf|sechs|beiden) /giu, ' ');
  if (HOW_MANY.test(rest)) return sentence;
  const calm = first.replace(
    /(?<!\p{L})(?:all (?:day|week|morning|night|month|along)|long enough|(?:for|so|too) long|the longest|longest|schon lange|lange genug)(?!\p{L})/giu,
    ' ',
  );
  const mood = calm
    .replace(THE_ONE, ' ')
    .replace(/(?<!\p{L})(?:break\p{L}*|top\p{L}*|burn\p{L}*|wear\p{L}*|stress\p{L}*|freak\p{L}*) (?:out|me out|off)(?!\p{L})/giu, ' ')
    .replace(/(?<!\p{L})(?:close to|a short while|cut it close|legt? (?:zu|nach)|zieht an|over time)(?!\p{L})/giu, ' ');
  if (WEIGHS.test(calm) || DEED_IN.test(mood.replace(/(?<!\p{L})(?:up|down|over|to|too|zu) (?=\p{L})/giu, ' '))) return sentence;
  const names = [...first.matchAll(patterned(ALL_NAMES.source, 'giu'))].map((x) => x[0].toLowerCase());
  if (ALL_NAMES.test(then)) {
    // "Enough of the Doge short, close it and put 150 behind my Nvidia long": "it" is the first one, and the other name is another trade.
    const at = ALL_NAMES.exec(then)!.index,
      that = /(?<!\p{L})(?:it|that|ihn|sie|him|her)(?!\p{L})/iu.exec(then.slice(0, at));
    if (that && new Set(names).size === 1 && !names.includes(ALL_NAMES.exec(then)![0].toLowerCase()))
      return then.replace(that[0], THE_ONE.exec(first)?.[0].trim() ?? `my ${ALL_NAMES.exec(first)![0]}`);
    // "My three losing positions …; close Ether, Gold and Doge": the trades, for somebody with the coins as well.
    if (!TRADES.test(first) || TRADES.test(then) || COINS.test(then)) return then;
    const last = [...then.matchAll(patterned(ALL_NAMES.source, 'giu'))].at(-1)!,
      end = last.index + last[0].length;
    return `${then.slice(0, end)} trade${names.length > 1 ? 's' : ''}${then.slice(end)}`;
  }
  // "My three losers Ether, Gold and Doge weigh on me; close all three."
  if (new Set(names).size > 1) {
    const all =
        /(?<!\p{L})(?:all (?:three|four|of them|both)|both(?: of them)?|them all|them|alle (?:drei|vier|beide)|beide|sie alle|alle)(?!\p{L})/iu,
      list = [...new Set(names)];
    return all.test(then) && TRADES.test(first)
      ? then.replace(all, `my ${list.slice(0, -1).join(', ')} and ${list.at(-1)!} trades`)
      : sentence;
  }
  if (!names.length) return sentence;
  // Something new in it is no trade of theirs: "Palantir is breaking out, put 300 into a 3x long".
  if (
    /(?<!\p{L})(?:into|in|open|go|risk|geh|öffne|eröffne) (?:a |an |einen |nen )?(?:\d+(?:x|-?fach\p{L}*) )?(?:long|short)(?!\p{L})/iu.test(
      then,
    ) ||
    /^(?:short|long)(?!\p{L})/iu.test(then)
  )
    return `${ALL_NAMES.exec(first)![0]}: ${then}`;
  const one = THE_ONE.exec(first)?.[0].trim(),
    called = one ?? `my ${ALL_NAMES.exec(first)![0]}`,
    word = THIS.exec(then)?.[0],
    kind = word && /(?:short|long|trade|position|bet)$/iu.exec(word)?.[0];
  // Only a trade has a stop, margin or a leverage. Otherwise it stays open whether the coins are meant or the trade.
  const what = one ?? (kind ? `${called} ${kind}` : /(?<!\p{L})(?:stopp?|target|ziel|margin|sicherheit|leverage|hebel|lev|long|short|trade)(?!\p{L})|\dx/iu.test(then) ? `${called} trade` : called); // prettier-ignore
  if (word) return then.replace(THIS, what);
  // "My Bitcoin, sell him", "Bitcoin …: sell my coins".
  const pile = /(?<!\p{L})(?:(?:my|the|meine|die) )?(?:coins|münzen)(?!\p{L})/iu,
    him = /^(?<v>\p{L}+) (?:him|her|those|these|die|den|diese)(?!\p{L})(?! \p{L}+[- ])/iu;
  if (pile.test(then)) return then.replace(pile, `my ${ALL_NAMES.exec(first)![0]} coins`);
  if (him.test(then)) return then.replace(him, `$<v> ${what}`);
  return `${what}: ${then}`;
}
/** "Shouldn't we cut all of it in half? Yes, take 50% off every trade", "wäre es nicht klüger, … zu senken? Ja, mach das bitte." */
const YES =
    /^(?:(?:yes|yeah|yep|ja|jo|genau|klar|sure|ok|okay|go ahead|bitte|please)(?:[,.!: ]+|$)(?:and |und )?)+/iu,
  DO_THAT =
    /^(?:(?:mach|macht?|machen wir|tu|trag|setz|leg|stell|zieh|schließ|do|add|close|set|put|cut|make|lower|sell|cancel|go ahead(?: and (?:do|add|close|set|put|cut|make|lower|sell|cancel))?)(?: (?:das|es|ihn|sie|it|that|them|so|this))?(?: (?:bitte|please|so|ein|zu|rein|um|now|jetzt|weg|then|dann|mal|einfach))*)?[\s.!]*$/iu,
  HOW_ABOUT = /^(?:should|shall|shouldn[’']?t|soll\p{L}*|wollen|wäre|would|wouldn[’']?t|könnt\p{L}*|can|could|can[’']?t|couldn[’']?t|is it|ist es|do we|don[’']?t)(?!\p{L})/iu; // prettier-ignore
function answered(sentence: string): string {
  const at = sentence.indexOf('?');
  if (at < 5 || at > sentence.length - 4) return sentence;
  const ask = sentence.slice(0, at).trim(),
    rest = sentence.slice(at + 1).trim(),
    yes = YES.test(rest) || /^(?:go ahead|do it|mach|trag|add it|close it|cut it)/iu.test(rest),
    then = rest.replace(YES, '');
  if (!rest || rest.includes('?')) return sentence;
  if (yes && DO_THAT.test(then) && HOW_ABOUT.test(ask)) {
    const order = plainlyAsked(`${ask}?`, true);
    return order === `${ask}?` ? sentence : order;
  }
  // The question is a remark, and the order comes after it.
  if (
    patterned(`^${DEEDS}(?!\\p{L}).{6,}`, 'iu').test(then) &&
    /(?<!\p{L})(?:no|not|n[’']t|why|isn[’']?t|is there|is|warum|wieso|noch|ist|shouldn[’']?t|sollten|kein\p{L}*|nicht)(?!\p{L})/iu.test(ask)
  ) {
    if (
      ALL_NAMES.test(then) ||
      /(?<!\p{L})(?:every|all|alle\p{L}*|jede\p{L}*|both|beide\p{L}*|my|mein\p{L}*) (?:\p{L}+ ){0,2}(?:trades?|position\p{L}*|longs?|shorts?|coins?|münzen|orders?)(?!\p{L})/iu.test(
        then,
      )
    )
      return then;
    const left = remarked(
      `${ask.replace(/(?<!\p{L})(?:put|set|close|closing|holding|hold|leave|all|half|only|still)(?!\p{L})/giu, ' ').replace(/ {2,}/g, ' ')}; ${then}`,
    );
    return left.includes(ask) ? sentence : left;
  }
  return sentence;
}
/** What stays as it is, said beside what goes: "leave my 12 SOL coins where they are", "der Rest bleibt im Wallet", "keep 0.005". */
const STAYS = [
    /(?:,|;| —| –| -)? ?(?:and |und |but |aber |dabei )*(?:(?:leave|leaving|keep|keeping|lass(?:e|en)?|let(?:ting)?) (?<a>(?:my|the|mein\p{L}*|die|den|other|just my) [^,.;:!?]{3,40}?)(?: (?:where (?:they|it) (?:are|is)|(?:exactly )?as (?:they|it) (?:are|is)|alone|untouched|running|open|be|going|unangetastet|unberührt|in ruhe|im depot|im wallet|(?:einfach )?(?:weiter)?laufen(?: lassen)?|liegen|stehen))?|(?<b>(?:die|der|meine?|the|my) [^,.;:!?]{3,40}?) (?:bleib(?:t|en)|stays?)(?: (?:im depot|im wallet|unangetastet|unberührt|liegen|offen|drin|as (?:they are|it is)|where (?:they|it) (?:are|is)|put|untouched|open))?)(?=\s*(?:[.!]*$|[,;]))/iu,
  ],
  REST_STAYS =
    /(?:,|;| —| –)? ?(?:and |und |but )*(?:(?:der|die|the) (?:rest|übrigen|others?) (?:bleib(?:t|en)|stays?|keeps? running|läuft)(?: (?:im depot|im wallet|liegen|offen|drin|weiter|stehen|put|open|in))?|let the (?:other|rest|remaining)(?: [\d.,]+)?(?: \p{L}+)? (?:keep running|run|ride|be|stay))(?: thanks| danke)?(?=\s*[.!]*$)/iu;
function stays(sentence: string): string {
  let s = sentence.replace(REST_STAYS, '');
  for (const one of STAYS) {
    const m = one.exec(s),
      what = m?.groups?.['a'] ?? m?.groups?.['b'];
    if (!m || !what) continue;
    const rest = s.slice(0, m.index) + s.slice(m.index + m[0].length),
      [a, b, c] = [COINS.test(what), TRADES.test(what), /(?<!\p{L})(?:orders?|auftr\p{L}*)(?!\p{L})/iu.test(what)];
    if (
      a
        ? TRADES.test(rest) && !COINS.test(rest)
        : b
          ? COINS.test(rest) && !TRADES.test(rest)
          : c && /(?<!\p{L})(?:order|auftrag|bid)(?!\p{L})/iu.test(rest)
    )
      s = rest;
  }
  return s;
}
/** "Of my 45 LINK coins, sell 25", "von meinen 900 XRP-Coins können 350 sofort raus", "all 8 HYPE coins sold": who does what to how many. */
const FROM = [
  [
    /(?<!\p{L})(?:of|from|out of) (?:my|the) (?:\d[\d.,]* )?(?<x>(?:spot |real )?\p{L}+(?: spot)?) coins,? (?:please )?sell (?<n>\d[\d.,]*\d|\d|(?!the |all |half |it |them |my )\p{L}+)(?= )/iu,
    'sell $<n> of my $<x> coins',
  ],
  [
    /(?<!\p{L})(?:von|aus) (?:meinen|den) (?:\d[\d.,]* )?(?<x>(?:echten |spot[- ])?\p{L}+)[- ](?:coins|münzen) (?:können|dürfen|sollen|müssen|verkauf\p{L}*|gehen)(?: bitte)? (?<n>\d[\d.,]*\d|\d|\p{L}+)(?: (?:sofort|jetzt|direkt|gleich|bitte))*(?: (?:raus|weg|verkauft werden|gehen))?/iu,
    'verkaufe $<n> von meinen $<x>-Coins',
  ],
  [
    /(?<=^|[,;] ?)(?<n>all(?: \d+)?|\d[\d.,]*) (?<of>of my |my |of the )?(?:\d[\d.,]* )?(?<x>(?:spot |real )?\p{L}+) coins (?:sold|out|gone)(?=[,.;]|$)/iu,
    'sell $<n> $<of>$<x> coins',
  ],
  [
    /(?:,| und| and) (?:keep|behalte|und) ?[\d.,]*\d(?: behalten| bleiben)?(?=\s*[.!]*$)|(?:,| and) leave [\d.,]*\d(?=\s*[.!]*$)|, [\d.,]*\d bleiben(?=\s*[.!]*$)/iu,
    '',
  ],
  [/, (?:and )?(?:the )?proceeds (?:go(?:es)? |going |straight )*(?:in ?to|for|towards) /iu, ' and put the proceeds into '],
  [
    /(?:der|den|die hälfte des|die hälfte vom) erl(?:ö|oe)s(?:es)? (?:fließt|fliesst|geht|wandert|soll|kommt)(?: komplett| direkt)? in /iu,
    'steck den Erlös in ',
  ],
  [
    /leg(?:e|en)? (?<h>(?:die hälfte |ein viertel |ein drittel )?)(?:des erl(?:ö|oe)ses|vom erl(?:ö|oe)s|den erl(?:ö|oe)s) in (?<x>[^,.;:!?]{2,40}?) an(?!\p{L})/iu,
    'steck $<h>vom Erlös in $<x>',
  ],
  [
    /(?:kauf(?:e|en)? |hol(?:e|en)? )?vom erl(?:ö|oe)s (?:mir )?(?<x>(?:echte |richtige )?\p{L}+[- ](?:coins|münzen))(?: (?:holen|kaufen|nehmen))?/iu,
    'steck den Erlös in $<x>',
  ],
  [/kauf(?:e|en)? (?<x>(?:echte |richtige )?\p{L}+(?:[- ](?:coins|münzen))?) vom erl(?:ö|oe)s/iu, 'steck den Erlös in $<x>'],
] as const;
/** "My three trades with a stop — BTC, SOL and Gold — closed at once": the names say which. */
const INSIDE = patterned(
  `^(?<front>[^—–(:]*?)(?:(?:meine|die|my|the|all my|alle meine) )(?<what>[^—–(:]{4,60}?) ?(?:[—–(]|: ) ?(?<list>${NAMES}(?:(?:, (?:and |und )?| and | und | & )${NAMES}){1,4}) ?[—–):,] ?(?<rest>.*)$`,
  'iu',
);
function named(sentence: string): string {
  const m = INSIDE.exec(sentence);
  if (!m?.groups) return sentence;
  const { front, what, list, rest } = m.groups as Record<'front' | 'what' | 'list' | 'rest', string>,
    kind = /(?<!\p{L})(?:\p{L}*trades?|positions?|\p{L}*positionen|gewinner|verlierer|winners?|losers?|longs|shorts)(?!\p{L})/iu.exec(
      what,
    )?.[0];
  if (!kind || /(?<!\p{L})(?:except|außer|ausser|ohne die|but not|bis auf)(?!\p{L})/iu.test(what) || ALL_NAMES.test(rest)) return sentence;
  const many = [...list.matchAll(patterned(ALL_NAMES.source, 'giu'))].length,
    count = Object.entries({ beiden: 2, both: 2, two: 2, zwei: 2, three: 3, drei: 3, four: 4, vier: 4, five: 5, fünf: 5 }).find(([w]) =>
      patterned(`(?<!\\p{L})${w}(?!\\p{L})`, 'iu').test(what),
    )?.[1];
  return count !== undefined && count !== many ? sentence : `${front}my ${list} ${/longs|shorts/iu.test(kind) ? kind : 'trades'} ${rest}`;
}
const counted = (sentence: string): string => FROM.reduce((s, [from, to]) => s.replace(from, to), sentence);
/** "… before it drifts any further", "bevor ich in den Call gehe": a reason to hurry. With a figure or a price in it, it is a condition. */
const BEFORE =
  /,? (?:before|bevor) (?:it|i|we|the|they|things|this|that|ich|es|wir|er|sie|der|die|das)(?!\p{L})[^\d.,;:!?$%]{2,50}(?=\s*[.!?]*$)/iu;
const ahead = (sentence: string): string =>
  sentence.replace(BEFORE, (all) =>
    /(?<!\p{L})(?:falls?|drops?|hits?|reach\p{L}*|crosses|goes (?:up|down)|fällt|steigt|erreicht|you|du|more|mehr|loss|loses?|verlust|verlier\p{L}*|dollars?|bucks|percent|prozent)(?!\p{L})/iu.test(
      all,
    )
      ? all
      : '',
  );
/** Strategy is a company here, where it stands as a name. */
const company = (sentence: string): string =>
  sentence.replace(
    /(?<=^|[.;:!?] |(?:my|the|on|mein\p{L}*|den|bei|auf) )(?:Strategy)(?=(?:[- ](?:shares?|aktien?|long|short|trade|looks?|feels?|seems?|has|is|will|could|scheint|sieht|hat|ist|wirkt|dürfte|läuft|for|für|at|with|mit))(?!\p{L}))/gu,
    'MicroStrategy',
  );

/** "No, just …", "ja genau, …": an answer to something, before the order itself. */
const OPENER = patterned(
  `^(?:(?:no|nope|nah|nein|nee|yeah|yep|yes|yup|ja|jo|jep|genau|exactly|right|also|so|well|ok|okay|gut|good)[, ]+)+(?=(?:(?:just|only|nur|bitte|please|now|jetzt) )*(?:${DEEDS}|all|alle|both|beide|clear|scrub|yeet|trim|between|zwischen|out of|von|my|mein\\p{L}*|den|die|das|the|nicht|not) )`,
  'iu',
);
const opened = (sentence: string): string => sentence.replace(OPENER, '');
/** "Keep the Ether short running, just close my other two", "nein, lass den Trade laufen, verkauf nur fünf …": what stays, said first. */
const KEPT_FIRST = patterned(
  `^(?:no,? |nein,? |nee,? )?(?:(?:not|nicht) (?<z>(?:my|the|meine?|die|den) [^.,;:!?]{3,40}?)|(?:keep|leave|lass(?:e|t)?|halt(?:e|en)?|behalte?) (?<a>(?:my |the |mein\\p{L}* |die |den )?[^.,;:!?]{3,40}?)(?: (?:running|alone|open|untouched|be|as (?:it|they) (?:is|are)|laufen|offen|stehen|liegen|in ruhe|weiterlaufen)|(?=,? (?:but|aber|just|only|nur|bloß)(?!\\p{L}))))[,;:.—–-]*(?: (?:and|und|but|aber))? (?:just |only |nur |bitte |please )*(?<then>${DEEDS}(?!\\p{L}).{5,})$`,
  'iu',
);
function kept(sentence: string): string {
  const m = KEPT_FIRST.exec(sentence),
    what = m?.groups?.['a'] ?? m?.groups?.['z'],
    then = m?.groups?.['then'];
  if (!m || !what || !then) return sentence;
  const name = ALL_NAMES.exec(what)?.[0].toLowerCase(),
    named = [...then.matchAll(patterned(ALL_NAMES.source, 'giu'))].map((x) => x[0].toLowerCase());
  // The same market on both sides: then only the coins or the trade tells them apart.
  if (name && named.includes(name)) {
    const [a, b, c, d] = [COINS.test(what), TRADES.test(what), COINS.test(then), TRADES.test(then)];
    return a !== b && (a ? d && !c : c && !d) ? then : sentence;
  }
  // "Leave the SOL trade be, but cash in six of the coins": of the same.
  if (name && !named.length && TRADES.test(what) && !COINS.test(what) && COINS.test(then) && !TRADES.test(then))
    return then.replace(
      /(?<!\p{L})(?:(?<of>of|von) )?(?:the |my |meine[nr]? |den |der |die )?(?=coins?(?!\p{L})|münzen)/iu,
      (_, of: string | undefined) => `${of ? `${of} ` : ''}my ${name} `,
    );
  // "Keep all my spot coins, just close my five open trades": the one kind stays and the other goes.
  const only = COINS.test(what) && !TRADES.test(what) && TRADES.test(then) && !COINS.test(then);
  return named.length || only
    ? then.replace(/(?<=(?:^|\s)(?:close|schließ|mach|halbier|sell|verkauf|cut|trim)) (?:just|only|nur)(?= )/iu, '')
    : sentence;
}
/** "Sell 400 … wait, nah, sell 600 …", "put 200 on … sorry, meant take 200 off …": the second one, said in full, is the one that is wanted. */
const MISTAKE =
    '(?:(?:oh |ah |ach |hmm+ |and |und )?(?:sorry|oops|ups|whoops|wait|hang on|hold on|halt|warte|moment|nah|nee|nein|no|mist|shit|scheiße|scratch that|quatsch|actually)[, ]+)+(?:(?:i )?mean(?:t)? |meinte |ich meine |doch |lieber |rather )*',
  SAID_AGAIN = patterned(
    `^(?<first>.{8,}?)(?:[.,;:!?…]| [—–-])*\\s+(?:now |jetzt )?${MISTAKE}(?<then>(?:${DEEDS}|do)(?!\\p{L}).{6,})$`,
    'iu',
  );
function again(sentence: string): string {
  const m = SAID_AGAIN.exec(sentence);
  if (!m?.groups) return sentence;
  const { first, then } = m.groups as Record<'first' | 'then', string>,
    verb = patterned(`(?<!\\p{L})${DEEDS}(?!\\p{L})`, 'iu').exec(first)?.[0],
    name = ALL_NAMES.exec(first)?.[0];
  if (!verb) return sentence;
  // "… ach halt, mach 400 Dollar echte ADA draus": the same deed, and something else to do it with.
  const out =
    /^(?:mach|make)(?: (?:that|it|das|lieber))? (?<x>.{5,}?)(?: (?:draus|daraus|instead|stattdessen))?(?<more> (?:und|and) .+)?[.!]*$/iu.exec(
      then,
    );
  if (
    out?.groups &&
    ALL_NAMES.test(out.groups['x']!) &&
    /draus|daraus|instead|stattdessen|^mach(?! (?:den|die|das|mein))|^make (?:it|that)/iu.test(then) &&
    !/(?<!\p{L})(?:zu|dicht|raus|weg)(?!\p{L})/iu.test(out.groups['x']!)
  )
    return `${verb} ${out.groups['x']!}${out.groups['more'] ?? ''}`;
  // "… actually sell all 0.003 and buy XRP with it" is still about the first one: its name has to stand in what comes first.
  if (ALL_NAMES.test(name ? then.split(/ (?:and|und|then|dann) /iu)[0]! : then)) return then;
  // "Stop bei 48200 auf btc, ach nee, mach 20 Prozent der Margin als Stop."
  const stop = /^(?:make (?:it|that)|mach(?: das)?|do|put|set|setz) (?:an? |einen? |nen )?(?<x>.{3,40}?)(?: als)? stopp?[.!]*$/iu.exec(
    then,
  );
  return name && stop?.groups && /stopp?/iu.test(first) && HOW_MANY.test(stop.groups['x']!)
    ? `put a ${stop.groups['x']!} stop on my ${name} trade`
    : sentence;
}
/** "Half my LINK coins now, the rest at 9.60": two sales, and the second waits for its price. */
const REST_AT = patterned(
  `^(?:yep |yeah |ja |yes )?(?:sell |verkaufe? )?(?<part>half|(?:die )?hälfte|${NUMBER}) ?(?:of |von |meiner? |my |the )*(?<x>${NAMES})(?: (?<c>coins?|münzen|bag|spot|stash))?(?: (?:sell|sold|raus|weg|out|now|jetzt|sofort|gleich))+,? (?:and |und )?(?:(?:leave|lass|the|der|die|put|stick) )*(?:rest|remaining|(?<n>${NUMBER}))(?: ?(?:parked|stehen|up|geparkt))? ?(?:at|bei|for|zu|auf) (?<p>\\d[\\d.,]*|[\\p{L} ]+?)(?: stehen| raus)?[.!]*$`,
  'iu',
);
function restAt(sentence: string): string {
  const m = REST_AT.exec(sentence)?.groups;
  if (!m || /trade|long|short/iu.test(sentence)) return sentence;
  const half = /half|hälfte/iu.test(m['part']!);
  if (!half && !m['n']) return sentence;
  return `sell ${half ? 'half' : m['part']!.trim()} of my ${m['x']!} coins now and sell ${half ? 'half' : m['n']!.trim()} of my ${m['x']!} coins at ${m['p']!}`;
}

/** One after the other: each takes off what it knows, and leaves the rest as it was said. */
const THEIR = `(?:(?:my|the|mein\\p{L}*|den|die|das) )?(?:${NAMES})(?:[- ](?:long|short|trade|position|coins?|münzen))?`,
  /** "Mach BTC und ETH zu": the deed stands around the names. */
  AROUND = patterned(
    `(?<!\\p{L})mach(?:e|en|t)? (?:bitte |mal |jetzt )*(?<l>${THEIR}(?:(?:, (?:und |and )?| und | and | & )${THEIR})+) (?:bitte |mal |jetzt |sofort |gleich |komplett |ganz |beide |alle )*(?:zu|dicht|raus|weg)(?!\\p{L})`,
    'iu',
  ),
  /** "Ditch the ETH long and go short instead": it is turned round. */
  OTHER_WAY = patterned(
    `(?<!\\p{L})(?:close|ditch|dump|exit|drop|end|kill|scrap|sell|schlie(?:ß|ss)e?|beende|mach|verkaufe?) (?:my |the |mein\\p{L}* |den |die )?(?<x>${NAMES})[- ](?<a>long|short)(?: (?:zu|dicht|raus|weg))?,? (?:and |und |then |dann )+(?:go|geh|gehe|open an?|turn|make it an?) (?<b>long|short)(?: (?:instead|stattdessen|dafür|there|dort))?(?=[\\s.!]*$)`,
    'iu',
  ),
  /** "Forget the BTC thing, buy 100 of ETH": an idea, and no order that waits. */
  FORGET = patterned(
    `^(?:(?:ok|okay|ach|ah|hm+|no|nee)[, ]+)*(?:forget|never ?mind|scratch|vergiss|lass)(?: about)? (?:the |das |den |die |my )?(?:${NAMES})(?:[- ](?:thing|idea|plan|ding|idee|sache|stuff))?(?<!coins?)[,.;:—–-]+ ?(?:(?:just|rather|lieber|instead|bitte|please) )*(?<then>${DEEDS}(?!\\p{L}).{5,})$`,
    'iu',
  );
/** "Add fifty bucks margin onto the XRP short": to it. */
const MARGIN_TO = patterned(
  `(?<!\\p{L})(?:add|put|throw|stick|chuck) (?<n>\\$ ?\\d[\\d.,]*|[\\p{L}\\d.,]+(?: [\\p{L}\\d.,]+){0,3}?)(?: ?(?:dollars?|bucks|usd))? (?:of )?(?:extra |more )?margin (?:onto|on|into|behind|to) (?<x>(?:my |the )?${NAMES}(?:[- ](?:long|short|trade|position))?)(?=[\\s.!]*$)`,
  'iu',
);
/** "I've changed my mind on Bitcoin, make that long a short": the same trade, the other way. */
const MADE_OTHER =
  /^(?:[^.;!?\d]{0,50}[,.;] )?(?:make|turn|mach|dreh)(?:e)? (?:that|the|my|den|meinen|diesen|aus dem) (long|short) (?:into |to |zu |zum |in )?(?:an? |einen? |nen )?(long|short)[\s.!]*$/iu;
const roundabout = (sentence: string): string =>
  sentence
    // "Two hundred of me XRP": mine.
    .replace(patterned(`(?<=(?:^|\\s)(?:of|on|all|close|sell|dump) )me (?=${NAMES}(?!\\p{L}))`, 'giu'), 'my ')
    .replace(MARGIN_TO, (...found) => {
      const g = found.at(-1) as Record<'n' | 'x', string>;
      return `add ${g.n.replace(/^\$ ?/, '')} dollars of margin to ${g.x}`;
    })
    // "The coin part", "Ether, coins, not a bet": the coins.
    .replace(
      /(?<!\p{L})(the|my|den|die|mein\p{L}*) (coin|trade)[- ](?:part|side|bit|teil|seite)(?!\p{L})/giu,
      (_, the: string, what: string) => (/coin/iu.test(what) ? `${the} coins` : `${the} trade`),
    )
    .replace(
      patterned(
        `(?<![\\p{L}\\d])(${NAMES}),? (?:in |as |als )?(?:the )?(?:actual |real |echte )?(coins?|münzen),? (?:and |und )?(?:not? (?:a )?(?:bet|trade|leverage)|kein(?:e|en)? (?:trade|wette|hebel)|ohne hebel|nicht (?:als )?(?:trade|wette))(?!\\p{L})`,
        'iu',
      ),
      'real $1 $2',
    )
    .replace(MADE_OTHER, (...found) => {
      const [all, a, b] = found.map(String),
        x = [...new Set([...sentence.matchAll(patterned(ALL_NAMES.source, 'giu'))].map((m) => m[0].toLowerCase()))];
      return a!.toLowerCase() !== b!.toLowerCase() && x.length === 1 ? `flip my ${x[0]!} ${a!}` : all!;
    })
    .replace(AROUND, 'schließ $<l>')
    .replace(OTHER_WAY, (...found) => {
      const g = found.at(-1) as Record<'x' | 'a' | 'b', string>;
      return g.a.toLowerCase() === g.b.toLowerCase() ? String(found[0]) : `flip my ${g.x} ${g.a}`;
    })
    .replace(FORGET, (...found) => {
      const g = found.at(-1) as Record<'then', string>;
      return ALL_NAMES.test(g.then) ? g.then : String(found[0]);
    });
/** "Mach den zu please": the last word belongs to nobody, and "zu" is the deed again. */
const thanked = (sentence: string): string =>
  sentence.replace(
    /(?<= (?:zu|dicht|raus|weg|aus|rein|ab)),?(?: (?:please|pls|plz|bitte|danke|thanks|thx|jetzt|now|gleich|sofort|mal|ok))+(?=[\s.!]*$)/iu,
    '',
  );
const STEPS = [
  inPlainWords,
  thanked,
  roundabout,
  opened,
  again,
  kept,
  restAt,
  company,
  placed,
  answered,
  ahead,
  plainlyAsked,
  done,
  recanted,
  viewed,
  remarked,
  apart,
  stays,
  named,
  counted,
];
export const asWanted = aside((sentence: string): string => {
  const said = sentence.trim(),
    order = STEPS.reduce((s, step) => step(s), said);
  // "Mind pulling 120 of margin off Ether and adding it to Tesla?": the order in the question has other words of its own to put plainly.
  return order === inPlainWords(said) || order === said ? order : inPlainWords(order);
});
