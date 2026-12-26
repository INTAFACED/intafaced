/**
 * "Give me 500 dollars of eth", "i want half a bitcoin", "ich möchte 300 eth": an amount of a coin that somebody wants to have is a purchase, said without
 * the word "buy". A question about the same amount ("how much is 500 dollars of eth?") stays a question, and so does what it is in dollars.
 */
import { everyday } from './everyday.ts';

const LEAD =
    /^(?:(?:please|pls|hey|ok(?:ay)?|so|um+|uh+|well|yeah|bitte)[\s,]+)*(?:give me|gimme|get me|(?:i )?(?:just )?(?:want|need|wanna have)|i['’]?d like(?: to have)?|i would like(?: to have)?|i['’]?ll (?:take|have|get)|i will (?:take|have|get)|let me (?:have|get)|gib mir|ich (?:will|möchte|moechte|nehme|brauche|hätte gern(?:e)?))\s+(?!to\s)/i,
  /** How much, and the words around it, up to the coin. A word that isn't here says something else: "give me 3 reasons to buy eth". */ MUCH =
    /^(?:\$?\d[\d.,]*k?\$?|\$|usdc?|dollars?|bucks|worth|of|in|into|on|von|auf|für|fuer|an?|and|und|ein(?:e[mnrs]?)?|some|etwas|half|halbe[nrs]?|quarter|couple|few|grand|hundred|thousand|hundert|tausend|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:-\w+)?|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|zwanzig|dreißig|fünfzig|[a-zäöüß]+hundert[a-zäöüß]*|[a-zäöüß]+tausend[a-zäöüß]*|no|wait|nein|warte|sorry|i|mean|actually|make|that|it|point)$/i,
  /** Said behind the coin it is a question about it, or another thing of it. */ ELSE =
    /^(?:price|prices|chart|funding|fees?|news|orders?|trades?|positions?|profits?|gains?|alerts?|stops?|long|short|futures?|perps?|(?:in|to|as|into)\s+(?:usdc?|dollars?|\$|euros?|eur|cash|[a-z]+\s*$))\b/i;

/** The sentence with "buy" in front, or as it was. `isCoin`: whether something is traded under that name. */
export function wished(text: string, isCoin: (w: string) => boolean): string {
  const lead = LEAD.exec(text);
  if (!lead || /\?\s*$/.test(text)) return text;
  const rest = text.slice(lead[0].length);
  // "A link" is no amount of LINK.
  let some = false;
  for (const { 0: word, index } of rest.matchAll(/[^\s,;…]+/g)) {
    const w = word.toLowerCase().replace(/[.!]+$/, '');
    // "50 of ME" in capitals is the coin.
    const loud = /^\$?\p{Lu}{2,}[.!]*$/u.test(word) && /\p{Ll}/u.test(rest.replace(word, '') + lead[0]);
    if ((loud || !everyday(w)) && !MUCH.test(w) && isCoin(w.replace(/^\$/, ''))) {
      const behind = rest.slice(index + word.length).replace(/^[\s,.!…]+/, '');
      return some && !ELSE.test(behind) ? `buy ${rest}` : text;
    }
    if (w && !MUCH.test(w)) return text;
    if (
      /\d|^(?:some|etwas|half|halb\w*|quarter|couple|few|grand)$|hund|thous|taus|teen$|ty\b|^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|zwanzig|dreißig|fünfzig)$/.test(
        w,
      )
    )
      some = true;
  }
  return text;
}
