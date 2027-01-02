/**
 * The exchange takes an order at once, and its own lists can show it ten seconds later (its test network, 2 Jan 2027, two accounts in the same minute).
 * Until then the window says "Unconfirmed", and then it turns into what the page found out. Null: it says nothing yet. Only an order that is there
 * whole counts as accepted: another sentence beside it, such as a stop that is missing or a second order that wasn't sent, is a refusal.
 */
export function lateAnswer(name, words) {
  if (name === 'Receipt') return 'accepted';
  if (name === 'Declined' || name === 'Didn’t go through') return 'refused';
  if (name !== 'Exchange answered') return null;
  const said = words
    .split('\n')
    .flatMap((line) => line.split(/(?<=\.)\s+(?=[A-Z])/))
    .filter((one) => one.trim().endsWith('.'))
    .map((one) => one.trim());
  return said.length > 0 && said.every(isWhole) ? 'accepted' : 'refused';
}

function isWhole(sentence) {
  const traded = /^Your order did reach the exchange: (?:bought|sold) ([\d,.]+) of ([\d,.]+) /.exec(sentence);
  if (traded) return traded[1] === traded[2];
  return (
    /^Your order did reach the exchange and rests there: /.test(sentence) ||
    /^Your order to .+ did reach the exchange and waits there\.$/.test(sentence) ||
    /^(?:The|Order \d+ of \d+|What was sent in) .+ did reach the exchange(?: and stands there)?\.$/.test(sentence)
  );
}
