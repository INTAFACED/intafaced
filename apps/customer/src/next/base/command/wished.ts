/**
 * "Give me 500 dollars of eth", "i want half a bitcoin", "ich möchte 300 eth": an amount of a coin that somebody wants to have is a purchase, said without
 * the word "buy". A question about the same amount ("how much is 500 dollars of eth?") stays a question, and so does what it is in dollars.
 */
import { everyday } from './everyday.ts';
import { ordinary } from './ordinary.ts';

const LEAD =
    /^(?:(?:please|pls|hey|ok(?:ay)?|so|um+|uh+|well|yeah|bitte)[\s,]+)*(?:give me|gimme|get me|(?:i )?(?:just )?(?:want|need|wanna have)|i['’]?d like(?: to have)?|i would like(?: to have)?|i['’]?ll (?:take|have|get)|i will (?:take|have|get)|let me (?:have|get)|gib mir|ich (?:will|möchte|moechte|nehme|brauche|hätte gern(?:e)?))\s+(?!to\s)/i,
  /** How much, and the words around it, up to the coin. A word that isn't here says something else: "give me 3 reasons to buy eth". */ MUCH =
    /^(?:\$?\d[\d.,]*k?\$?|\$|usdc?|dollars?|bucks|worth|of|in|into|on|von|auf|für|fuer|an?|and|und|ein(?:e[mnrs]?)?|some|etwas|half|halbe[nrs]?|quarter|couple|few|grand|hundred|thousand|hundert|tausend|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:-\w+)?|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|zwanzig|dreißig|fünfzig|[a-zäöüß]+hundert[a-zäöüß]*|[a-zäöüß]+tausend[a-zäöüß]*|no|wait|nein|warte|sorry|i|mean|actually|make|that|it|point)$/i,
  /** What it is worth in something else is a question: "0.5 btc in usd". */ INTO =
    /^(?:in|to|as|into)\s+(?:usdc?|dollars?|\$|euros?|eur|cash|[a-z]+\s*$)(?![a-z])/i,
  /** Behind the coin only these are known to leave it a purchase. Any other word may turn it round: "i'll take 2 eth off", "ich will 300 eth verkaufen". */ POLITE =
    /^(?:please|pls|thanks|thank|you|thx|bitte|danke|now|right|today|jetzt|heute|gleich|coins?|spot|at|market|kaufen|haben)$/i,
  /** Said before a price, a stop or a leverage. */ PRICED =
    /^(?:with|mit|a|an|the|einem|limit|for|@|bei|zu|um|stop|stopp|loss|stop-?loss|sl|target|tp|leverage|hebel|and|und)$/i,
  /** A correction: what follows it is another amount, another coin, or nothing at all. */ TURNS =
    /^(?:actually|no|nope|wait|sorry|make|mean|instead|rather|nein|nee|nö|doch|warte|lieber|never|nevermind|forget|cancel|vergiss|egal)$/i,
  AFTER = /^(?:that|it|i|to|of|not|nicht|es|das|mind|on|is|scratch|hold)$/i;

/** Whether a purchase stays one with all that is said behind its coin. */
function staysBought(behind: string, isCoin: (w: string) => boolean): boolean {
  if (INTO.test(behind)) return false;
  let turned = false,
    price = false;
  for (const { 0: word } of behind.matchAll(/[^\s,;:…]+/g)) {
    const w = word.toLowerCase().replace(/[.!–—-]+$/, ''),
      number = /^\$?\d[\d.,]*(?:k|x|%|\$)?$/.test(w);
    if (!w || POLITE.test(w)) price ||= w === 'at';
    else if (TURNS.test(w)) turned = true;
    else if (PRICED.test(w)) price = true;
    else if (
      number
        ? !(turned || price || w.endsWith('x'))
        : !(turned && (AFTER.test(w) || isCoin(w.replace(/^\$/, '')))) && !((turned || price) && MUCH.test(w))
    )
      return false;
  }
  // "2 eth stop" says no price: it is no purchase with a stop.
  return !/(?:stopp?|loss|sl|tp|target|limit)[\s.!]*$/i.test(behind);
}

/** The sentence with "buy" in front, or as it was. `isCoin`: whether something is traded under that name. */
export function wished(text: string, isCoin: (w: string) => boolean): string {
  const whole = ordinary(text, isCoin);
  if (whole) return whole.line ?? text;
  const lead = LEAD.exec(text);
  if (!lead || /\?\s*$/.test(text)) return text;
  const rest = text.slice(lead[0].length);
  // "A link" is no amount of LINK.
  let some = false,
    before = '';
  for (const { 0: word, index } of rest.matchAll(/[^\s,;…]+/g)) {
    const w = word.toLowerCase().replace(/[.!]+$/, '');
    // "50 of ME" in capitals is the coin.
    const loud = /^\$?\p{Lu}{2,}[.!]*$/u.test(word) && /\p{Ll}/u.test(rest.replace(word, '') + lead[0]);
    if ((loud || !everyday(w)) && !MUCH.test(w) && isCoin(w.replace(/^\$/, ''))) {
      const behind = rest.slice(index + word.length).replace(/^[\s,.!…]+/, '');
      // "500 dollar für eth" is what somebody asks for it.
      return some && !/^f(?:ü|ue)r$/.test(before) && staysBought(behind, isCoin) ? `buy ${rest}` : text;
    }
    if (w && !MUCH.test(w)) return text;
    before = w;
    if (
      /\d|^(?:some|etwas|half|halb\w*|quarter|couple|few|grand)$|hund|thous|taus|teen$|ty\b|^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|zwanzig|dreißig|fünfzig)$/.test(
        w,
      )
    )
      some = true;
  }
  return text;
}
