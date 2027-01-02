import { expect, it } from 'vitest';
import { asksTradeCost, inOurWords, tradeCostSize } from './our-words.ts';

// Catches: "what would a 10% drop cost me" answered with a list of fees, because "cost" was heard and the drop wasn't (#19829).
it.each([
  ['what would a 10% drop cost me', 'what if everything falls 10%'],
  ['What would a 10% drop cost me?', 'what if everything falls 10%'],
  ['how much would a 20% fall cost me', 'what if everything falls 20%'],
  ['how much would a drop of 7.5 percent cost me', 'what if everything falls 7.5%'],
  ['what would a 10 per cent drop cost me', 'what if everything falls 10%'],
  ['Was kostet mich ein 10-prozentiger Fall?', 'what if everything falls 10%'],
  ['what would a 10% market crash cost me now', 'what if everything falls 10%'],
  ['what do I lose if everything drops 10%', 'what if everything falls 10%'],
  ['what would I lose in a 10% drop', 'what if everything falls 10%'],
  ['what does a 10% rise cost me', 'what if everything rises 10%'],
  ['what would a 10% drop in everything cost me', 'what if everything falls 10%'],
  ['was kostet mich ein Fall um 10 %', 'what if everything falls 10%'],
  ['Was kostet mich ein Anstieg von 2,5 %?', 'what if everything rises 2.5%'],
  ['was verliere ich, wenn alles um 10 % fällt', 'what if everything falls 10%'],
  ['what would a 10% drop in BTC cost me', 'what if btc falls 10%'],
  ['what would a 10% btc drop cost me', 'what if btc falls 10%'],
  ['what would a drop in my eth of 5% cost me', 'what if eth falls 5%'],
  ['what would btc falling 10% cost me', 'what if btc falls 10%'],
  ['was kostet mich ein Fall von BTC um 10 %', 'what if btc falls 10%'],
])('hears the move in "%s"', (typed, as) => expect(inOurWords(typed)).toBe(as));

it.each(['what changed since yesterday', 'What’s changed today?', 'was hat sich seit gestern geändert', 'was hat sich heute verändert'])(
  'hears the last 24 hours in "%s"',
  (typed) => expect(inOurWords(typed)).toBe('why am i up today'),
);

// Catches: "can I leave?" sent to a help page and "going out" read as a market, while "can I walk away?" has the answer.
it.each([
  'can i leave?',
  'Can I leave now?',
  'ok can i go',
  'can i go to bed',
  'can i step away for a bit',
  'is it safe to leave',
  'going to bed',
  'I’m going to bed',
  'im off to bed',
  'going out',
  'heading out for the night',
  'i’m leaving',
  'good night',
  '¿puedo irme?',
  '¿Puedo irme a dormir?',
  'me voy a dormir',
  'buenas noches',
])('hears in "%s" whether the trades can be left alone', (typed) => expect(inOurWords(typed)).toBe('can i walk away'));

it.each([
  'all stops to breakeven',
  'Move all stops to break-even',
  'everything to entry',
  'alle stops auf einstand',
  'pon todos los stops a la entrada',
])('hears in "%s" every stop to its entry', (typed) => expect(inOurWords(typed)).toBe('stop to entry on everything'));
it.each(['stop to entry', 'move all to spending', 'all stops', 'send all to bea', 'eth stop to entry', 'close everything at entry'])(
  'leaves "%s" to what it says',
  (typed) => expect(inOurWords(typed)).toBe(typed),
);
it.each([
  'what can leave',
  'can i leave my btc trade open',
  'leave',
  'going long',
  'go',
  'can i go long',
  'out',
  'salir',
  'btc going out of range',
])('leaves "%s" as it was typed', (typed) => expect(inOurWords(typed)).toBe(typed));

// Catches: "what would a $1,000 trade cost me" understood by nobody, and with "BTC" in it answered with Bitcoin's price (#19836), and a $5,000 trade
// answered with what $1,000 costs (#19855).
it.each([
  ['what does a trade cost', null],
  ['what would a $1,000 trade cost me', '1000'],
  ['What does a $1,000 BTC trade cost?', '1000'],
  ['how much would a 5k trade cost', '5000'],
  ['what would a $5k trade cost me', '5000'],
  ['what would a $1.5k trade cost me', '1500'],
  ['what does a trade of $5,000 in bitcoin cost me', '5000'],
  ['what does a trade of 5.000 USD cost', '5000'],
  ['what does a $250.50 trade cost', '250.50'],
  ['what do trades cost here', null],
  ['what is the cost of a $1,000 trade', '1000'],
  ['what are the fees for a trade', null],
  ['was kostet mich ein Trade über 1.000 $', '1000'],
  ['was kostet mich ein Trade über 5.000 USD', '5000'],
  ['was kostet mich ein Trade über 1.234,50 $', '1234.50'],
  ['Was kostet ein Trade?', null],
  ['was kostet mich ein Trade von 1000', '1000'],
  ['was kostet ein BTC-Trade', null],
  ['wie viel würde mich ein Trade über 1.000 $ kosten', '1000'],
  // no clear amount, or two of them
  ['what would a $1.2.3 trade cost me', null],
  ['what would a $0 trade cost me', null],
  ['what would a $5,000 trade of $200 cost me', null],
])('hears in "%s" what a trade costs, and its size', (typed, size) => {
  const heard = inOurWords(typed);
  expect(heard).toBe(size ? `what does a $${size} trade cost` : 'what does a trade cost');
  expect(tradeCostSize(typed)).toBe(size);
  // the answers read the line once more
  expect(inOurWords(heard)).toBe(heard);
  expect(asksTradeCost(heard)).toBe(true);
});

// Catches: a question about fees, or something to do, that is taken for a look at a move.
it.each([
  'what did I pay in fees',
  'what do things cost here',
  'what would a 10% drop cost me in fees',
  'what would a 10% rise in fees cost me',
  'what would a 10% stop cost me',
  'buy $1,000 of BTC',
  'trade $1,000 of BTC',
  'what does BTC cost',
  'what does a $1,000 NVDA trade cost',
  'what did a trade cost me',
  'what did my last trade cost',
  'what would a $1,000 trade cost me if btc drops 10%',
  'was kostet Bitcoin',
  'sell btc if everything drops 10%',
  'buy btc after a 10% drop',
  'what changed since yesterday in btc',
  'what if everything falls 10%',
])('leaves "%s" as it was typed', (typed) => expect(inOurWords(typed)).toBe(typed));
