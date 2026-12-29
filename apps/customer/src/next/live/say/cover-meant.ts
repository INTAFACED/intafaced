/**
 * Whether anything is wanted at all: "my friend bought Bitcoin for 1,000", "I should have sold", "next time I'd buy Ether", "close Solana. Actually, leave
 * it." name a deed and want none. "I might close gold" is asked. And of two orders in one breath, which one a correction was for: "sorry, the first one 150".
 */
import { patterned } from './patterns';
const w = (body: string): RegExp => patterned(`(?<!\\p{L})(?:${body})(?!\\p{L})`, 'iu');

const FRONT =
    '^(?:(?:hey|hi|hallo|so|also|ok|okay|hm+|na|well|and|und|now|jetzt|ach|oh|man|damn|mist|ugh|what do you think|was meinst du)[, ]+)*',
  /** Nobody has decided anything yet. */
  UNDECIDED = patterned(
    `${FRONT}(?:soll(?:te)? ich|sollte man|should (?:i|we)|shall i|lohnt (?:es|sich)|is it (?:a good (?:idea|time)|smart|wise|worth(?: it)?)|(?:macht|ergibt) es sinn|does it make sense|(?:do|would) you (?:think|recommend|suggest)|(?:meinst|glaubst|denkst|findest) du|würdest du (?:an meiner stelle|empfehlen|raten))(?!\\p{L})`,
    'iu',
  ),
  ASKS_LAST =
    /(?:^|[,;.!?–—-] ?)(?:should i(?: too| as well)?|soll(?:te)? ich(?: auch)?|what do you think|was meinst du|good idea|gute idee)[\s?.!]*$/iu,
  /** What wasn't done, and what somebody would do another time. */
  NOT_DONE = patterned(
    `${FRONT}(?:hätte?(?:n)? ich(?: (?:doch|mal|bloß|nur|lieber|besser))|wär(?:e)? ich(?: (?:doch|mal|bloß|nur))|if only i|i wish i(?: had|[’\\x27]?d)|i (?:should|could|would) have|i should[’\\x27]?ve|i nearly|i almost|ich hätte (?:\\p{L}+ ){0,5}(?:sollen|können|verkauft|gekauft|geschlossen))(?!\\p{L})`,
    'iu',
  ),
  ANOTHER_TIME = w(
    'next time|another time|some ?day|one day|nächstes mal|beim nächsten mal|ein andermal|irgendwann(?: mal)?|eines tages|in future|in zukunft|künftig',
  ),
  SOMEBODY =
    '(?:friends?|buddy|buddies|mates?|brother|sister|wife|husband|girlfriend|boyfriend|partner|dad|father|mum|mom|mother|boss|neighbou?r|colleagues?|uncle|aunt|cousin|son|daughter|guy|people|everyone|everybody|freund(?:e|in)?|kumpels?|bruder|schwester|frau|mann|vater|papa|mutter|mama|chef(?:in)?|nachbar(?:in)?|kolleg(?:e|in|en)|onkel|tante|cousine?|sohn|tochter|typ|leute)',
  /** Somebody else did it, and nobody says "me too". */
  THEIRS = patterned(
    `${FRONT}(?:my |the |a |some |this |mein(?:e|er|en)? |der |die |ein(?:e)? |so ein )?(?:\\p{L}+ )?${SOMEBODY} (?:\\p{L}+ ){0,2}?(?:just |also |auch |gerade )?(?:bought|sold|buys|sells|shorted|closed|got|went|opened|has|hat|haben|have|kauft|kaufte|verkauft|verkaufte|ging)(?!\\p{L})`,
    'iu',
  ),
  ME_TOO = w(
    'me too|i want|i[’\\x27]?ll|i[’\\x27]?d|i would|i also|i need|let[’\\x27]?s|so (?:buy|sell|close|do|put|get|open|go)|same for me|for me|count me in|ich auch|ich will|ich möchte|ich nehm\\p{L}*|will ich|möchte ich|für mich|mach(?:e)? (?:ich|das)|also (?:kauf|verkauf|schließ|mach)\\p{L}*|please|bitte|copy|kopier\\p{L}*|do the same|against|gegen',
  ),
  /** "My brother bought Apple. Put 100 in it": the second half is an order of one's own. */
  THEN_DO =
    /(?:[,.;:!]|(?<!\p{L})(?:so|and|und|also)) ?(?:(?:so|and|now|then|und|also|jetzt|dann|ok|okay)[, ]+)*(?:buy|sell|long|short|put|close|get|grab|open|set|stick|throw|cancel|kauf\p{L}*|verkauf\p{L}*|schließ\p{L}*|setz\p{L}*|pack\p{L}*|steck\p{L}*|mach\p{L}*|\d+)(?!\p{L})/iu,
  /** "I should have sold Link. Sell it now": asked whether that is wanted now. */
  NOW_DO =
    /[,.;:!] ?(?:(?:so|and|now|then|und|also|jetzt|dann|ok|okay)[, ]+)*(?:buy|sell|long|short|put|close|get|grab|open|kauf\p{L}*|verkauf\p{L}*|schließ\p{L}*|setz\p{L}*|pack\p{L}*|steck\p{L}*|mach\p{L}*)(?!\p{L})/iu,
  ASK_FIRST = w(
    '(?:ask|check with|warn|tell) me (?:first|before)|(?:frag|warn)(?:e)? mich,? (?:erst|zuerst|vorher|bevor|ehe)|before you (?:sell|buy|close)|bevor du (?:\\p{L}+ ){0,3}(?:verkaufst|kaufst|schließt|zumachst)',
  ),
  /** "Next time Gold drops to 3,900" waits for a price, and is an order. */
  AT_A_PRICE = w(
    '(?:next time|irgendwann|nächstes mal|beim nächsten mal)(?:,? (?:when|if|that|wenn|dass|falls))? (?:\\p{L}+ ){1,4}(?:to|at|below|above|under|over|hits|touches|reaches|auf|bei|unter|über|an)(?: \\p{L}+)? \\$?\\d[\\d.,]*',
  ),
  /** Taken back, with nothing in its place. */
  TAKEN_BACK =
    /(?:^|[.,;!?–—-] ?)(?:(?:actually|no|nah|nee|nein|wait|ach|oh|or|oder|sorry|hmm|but|aber|na|warte|halt)[, ]+)*(?:leave it|leave that|lass (?:es|das|ihn|sie|mal)|let it be|never ?mind|forget (?:it|that|about it)|vergiss (?:es|das)|doch nicht|better not|lieber nicht|besser nicht|don[’']?t|scratch that)(?:,? (?:open|as it is|alone|so|sein|bleiben|running|laufen|offen|then|lieber|doch|for now|please|bitte))*[\s.!]*$/iu,
  PERHAPS = w(
    'i might|we might|i may|thinking (?:about|of)|i[’\\x27]?m considering|considering|toying with|tempted to|ich überlege?|überlege (?:gerade |ob )?|ich könnte|mit dem gedanken|denke (?:darüber|drüber) nach|ich denk drüber nach|not sure (?:if|whether)|bin (?:mir )?(?:nicht|un)\\s?sicher',
  );

/** "Price of one ounce of Gold": a question about a price, with nothing in it that is to be done. */
const WHAT_PRICE = patterned(
  `${FRONT}(?:(?:what[’\\x27]?s|what is|tell me|show me|zeig(?:e)? mir|sag(?:e)? mir) )?(?:the |de[nr] )?(?:current |aktuelle[rn]? )?(?:price|cost|preis|kurs) (?:of|for|von|für)(?!\\p{L})(?!.*(?<!\\p{L})(?:buy|sell|long|short|close|\\p{L}*kauf\\p{L}*|schließ\\p{L}*)(?!\\p{L}))|${FRONT}(?:was kostet|was kosten|wie ?viel kostet|wie teuer)(?!\\p{L})`,
  'iu',
);
/** It names a deed, and none is wanted. */
export const unmeant = (sentence: string): boolean =>
  WHAT_PRICE.test(sentence) ||
  ASKS_LAST.test(sentence) ||
  (UNDECIDED.test(sentence) && !/[.!?;–—]\s*\p{L}+.*\p{L}/u.test(sentence.replace(/(?<=\d)[.,](?=\d)/g, ''))) ||
  (NOT_DONE.test(sentence) && !NOW_DO.test(sentence)) ||
  ASK_FIRST.test(sentence) ||
  (ANOTHER_TIME.test(sentence) && !AT_A_PRICE.test(sentence)) ||
  (THEIRS.test(sentence) && !ME_TOO.test(sentence) && !THEN_DO.test(sentence));
/** Ordered, and taken back in the same breath: that is said, and nothing stands there. */
export const takenBack = (sentence: string): boolean => TAKEN_BACK.test(sentence);
/** "I might want to close gold": asked, and never ready by itself. */
export const perhaps = (sentence: string): boolean => PERHAPS.test(sentence) || NOT_DONE.test(sentence);

const FIG = '\\$?\\d[\\d.,]*\\d|\\$?\\d',
  WHICH_ONE = '(?<w>first|1st|former|second|2nd|latter|last|erste[nrs]?|zweite[nrs]?|letzte[nrs]?)(?: one| order| trade| eine[nrs]?)?',
  AFTERWARDS = patterned(
    `^(?<f>[^;?]*?[^\\d$.,])(?<a>${FIG})(?<m>[^\\d;?]*[^\\d$;?])(?<b>${FIG})(?<e>[^\\d;?]*?)(?:[,.;]| ?[–—]| -) ?(?:(?:sorry|actually|no|nee|nein|wait|ach|oh|oder|or|and|und|but|make|mach|ich meine|i mean|meant|rather|lieber|doch)[, ]+)*(?:for |bei |beim |im )?(?:the |der |die |das |den |dem )?${WHICH_ONE},? (?:(?:is|was|should be|should|to|make it|make that|at|with|for|be|soll|sollte|lieber|rather|only|nur|auf|mit|für|bitte|better|besser|doch) )*(?<n>${FIG})(?: ?(?:dollars?|bucks))?(?: (?:sein|instead|please|bitte|stattdessen))*[\\s.!]*$`,
    'iu',
  );
/** "Bitcoin for 100 and Ether for 200, sorry, the first one 150": the first of the two is 150. */
export function theOneMeant(sentence: string): string {
  const g = AFTERWARDS.exec(sentence)?.groups;
  if (!g || /\d/.test(g['f']!)) return sentence;
  const first = /^(?:first|1st|former|erste)/iu.test(g['w']!);
  return `${g['f']!}${first ? g['n']! : g['a']!}${g['m']!}${first ? g['b']! : g['n']!}${g['e']!}`;
}
/** A correction that names the first or the second of two, in words `theOneMeant` doesn't know. */
export const oneOfTwo = (sentence: string): boolean =>
  theOneMeant(sentence) === sentence &&
  patterned(
    `(?<!\\p{L})(?:(?:the |der |die |das |den |dem )(?:first|second|former|latter|erste[nrs]?|zweite[nrs]?)(?: one| order)?|(?:first|second|last) one)(?!\\p{L})[^.;]*\\d`,
    'iu',
  ).test(sentence);
