/**
 * What traders call a thing the box already does under another name. Only a whole line is taken, so one word more and it stays as it was typed, and nothing
 * here names an amount, a side or a coin that wasn't said.
 */
const COIN = String.raw`([a-z][\w:]*)`;
const SAME: readonly (readonly [RegExp, string])[] = [
  [/^(?:break ?-?even|b\/e|risk ?-?free|(?:make|go) (?:it )?risk ?-?free|(?:move )?(?:it )?to break ?-?even)$/, 'stop to entry'],
  [new RegExp(String.raw`^(?:liq(?:uidation)?|forced close) price(?: (?:of|on|for))? ${COIN}$`), 'liquidation $1'],
  [new RegExp(String.raw`^${COIN} (?:liq(?:uidation)?|forced close) price$`), 'liquidation $1'],
  [/^(?:cut|close|kill|dump|sell)(?: all)?(?: my| the)? (?:losing|red|bad)(?: (?:trades?|positions?|ones?))?$/, 'close all my losers'],
  [/^(?:cut|kill|dump)(?: all)?(?: my| the)? losers$/, 'close all my losers'],
  [/^(?:close|take|sell)(?: all)?(?: my| the)? (?:winning|green)(?: (?:trades?|positions?|ones?))?$/, 'close all my winners'],
  [/^(?:go flat|flat|flatten|flatten all|panic|get me out(?: of everything)?|kill switch)$/, 'close everything'],
  [/^(?:same (?:trade|order) again|(?:do it|once) again|repeat(?: that)?|repeat (?:the )?last (?:trade|order))$/, 'again'],
  [/^(?:how much can i (?:buy|trade|use)|available (?:margin|balance)|free margin|purchasing power)$/, 'buying power'],
];
export function tradersWords(typed: string): string {
  const text = typed
    .trim()
    .toLowerCase()
    .replace(/[?!.\s]+$/, '')
    .replace(/\s+/g, ' ');
  // Every line comes by here at every key, and hardly any is one of these.
  for (const [said, means] of SAME) if (said.test(text)) return text.replace(said, means);
  return typed;
}
