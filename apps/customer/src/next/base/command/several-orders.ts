/** The words for one trade in several limit orders over a range of prices. The reader of trades takes them apart, and no form for one order may open on them. */
export const ORDERS = String.raw`(?:limit\s+)?(?:orders?|buys?|sells?|bids?|asks?|entries|steps?|parts?|pieces?|tranches?|chunks?|rungs?|limits)`,
  N = String.raw`\$?\d[\d.,]*k?`;
export const WORDS: Readonly<Record<string, number>> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/**
 * The spread of a market and the scale of a chart are other things. Without a word for it, a number of orders and two prices say it too: "buy sol $600 in
 * 3 steps from 59 to 57". "In 3 steps" alone is asked for its two prices, or the 3 would be a second size. Not with "sell" or "my": that may be a trade they want to get out of.
 */
export const LADDER = new RegExp(
  String.raw`^(?:please\s+)?(?:(?:(?:long|short|buy|sell)\s+)?(?:ladder\b|(?:scale|layer)\s+in(?:to)?\b|(?:scale|layer|dca|average|spread)\b.*\d\s+${ORDERS}\b)|(?:long|short|buy)\b(?!.*\bmy\b)(?=.*\s(?:\d{1,2}|${Object.keys(WORDS).join('|')})\s+${ORDERS}\b)(?=.*\s(?:from|between)\s+${N}\s+(?:to|and|down to|up to)\s+${N}(?:\s|$))|(?:long|short|buy)\b(?!.*\b(?:my|at|over|every|when|if|then|from|between)\b).*\sin(?:to)?\s(?:\d{1,2}|${Object.keys(WORDS).join('|')})\s+${ORDERS}(?:\s|$))`,
  'i',
);
