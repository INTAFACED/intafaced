/**
 * What the exchange says about an order, in words that name what to do next. Its own texts are for programmers: "Order must have minimum value
 * of $10. asset=1". None of that reaches the screen, and what isn't known here is said plainly, without its codes.
 */
const KNOWN = [
  [/minimum value of \$?(\d+)/i, (m) => `The exchange takes orders from $${m[1]} on. Nothing was traded. Choose a larger amount.`],
  [
    /insufficient margin|margincanceled|perpmargin/i,
    'There isn’t enough money in this wallet for that. Nothing was traded. Choose a smaller amount.',
  ],
  [
    /could not immediately match|ioccancel/i,
    'The price moved before the exchange could fill it. Nothing was traded. Try again at the new price.',
  ],
  [/does not exist/i, 'The exchange doesn’t know this browser’s trading key any more. Nothing was traded. Make a new key, it’s one press.'],
  [/not been approved|builder fee/i, 'The exchange doesn’t hold your yes to the fee. Nothing was traded. Sign the fee approval once more.'],
  [
    /insufficient balance to be approved/i,
    'INTAFACED’s fee account is short of money at the exchange, so it takes no orders from us right now. Try again later.',
  ],
  [/reduce only/i, 'There is nothing open for this order to close. Nothing was traded.'],
  [/nonce|expired/i, 'It took too long to reach the exchange. Nothing was traded. Try again.'],
  [/too many|rate limit/i, 'The exchange is busy right now. Try again in a minute.'],
];
/** A single word of code, as the exchange names the ends of an order: "tickRejected". */
const isCode = (text) => /^[a-z]+[A-Z]\w*$/.test(text) || /^[a-z_.]+$/i.test(text);

export function said(text) {
  if (!text) return null;
  for (const [is, words] of KNOWN) {
    const m = is.exec(text);
    if (m) return typeof words === 'string' ? words : words(m);
  }
  if (/different order/i.test(text)) return 'The exchange holds another order in place of this one. Look at your trades before you go on.';
  if (/no clear answer/i.test(text)) return 'The exchange hasn’t answered clearly yet.';
  const rest = text
    .replace(/\s*\b\w+=\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return rest === '' || isCode(rest) ? 'The exchange ended this order. Look at your trades, or try again.' : `The exchange said: “${rest}”`;
}
/** The least that an order can be worth at the exchange, in dollars. */
export const LEAST = '10';
