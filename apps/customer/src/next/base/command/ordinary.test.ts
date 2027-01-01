/** Trades as people say them, and the line each one goes on as. TEST sentences. */
import { expect, it } from 'vitest';
import { ordinary } from './ordinary.ts';

const COINS = new Set(['btc', 'bitcoin', 'eth', 'ether', 'sol', 'it', 'me', 'near']);
const read = (text: string) => ordinary(text, (w) => COINS.has(w));

// Catches: a sentence that opens a trade read as something else ("get me out if it drops 3 percent" closed 20% of what was open), or with another side.
it.each([
  ['put 200 bucks on eth going up and get me out if it drops 3 percent', 'long eth $200 stop 3%'],
  ['Put $200 on ETH going down, get me out if it goes up 3%', 'short eth $200 stop 3%'],
  ['bet 50 dollars on sol dropping, get me out if it drops 10%', 'short sol $50 target 10%'],
  ['I want to bet 100 dollars that bitcoin falls', 'short bitcoin $100'],
  ['i think sol is going to dump, short it with 200 bucks stop 5%', 'short sol $200 stop 5%'],
  ['eth goes up, put $100 on it', 'long eth $100'],
  ['buy 2000 btc and get me out if it drops 3%', 'long 2000 btc stop 3%'],
  ['buy 2000 dollars of btc and get me out if it drops 3%', 'long btc $2000 stop 3%'],
  // The first words of somebody new (31 Dec 2026): the coin was offered "without the stop".
  ['buy 200 of bitcoin and sell if it falls 3%', 'long bitcoin 200 stop 3%'],
  ['put 20 dollars in ether', 'buy ether $20'],
  ['put 100 in sol', 'buy sol 100'],
  ['long eth $200, sell it if it falls to 95', 'long eth $200 stop 95'],
  ['short btc 300 dollars and close it if it goes up 4%', 'short btc $300 stop 4%'],
  ['buy the dip on btc at 90 with 500 dollars', 'buy btc $500 at 90'],
  ['go long eth 10x with 200 of my own money', 'long eth $2000 10x'],
  ['short sol 5x with $50.50 margin stop 104', 'short sol $252.5 5x stop 104'],
  ['add 500 to my eth', 'add 500 to eth'],
  ['half off, and the stop to where I got in', 'close half and stop to entry'],
  ['can i afford long btc 5000 stop 2%', 'long btc 5000 stop 2%'],
  ['can i afford a $5000 btc long?', 'long btc $5000'],
  ['can i afford a 0.5 btc long stop 2%', 'long 0.5 btc stop 2%'],
  ['do i have enough for a $300 eth short stop 104', 'short eth $300 stop 104'],
  ['can i afford 500 of sol stop 3%', 'long sol $500 stop 3%'],
  ['can i afford 2 btc stop 2%', 'long 2 btc stop 2%'],
  ['could I still afford another sol long', 'long sol'],
  ['can i afford eth', 'long eth'],
])('“%s” goes on as “%s”', (typed, line) => expect(read(typed)).toEqual({ line, ask: null }));

// Catches: a side, an amount or a price taken for granted. Each of these leaves one thing open, and the lines answer it.
it.each([
  ['put 200 bucks on eth and get me out if it drops 3 percent', /up or down/, ['long eth $200 stop 3%', 'short eth $200 target 3%']],
  ['bitcoin goes up, put 100 on it with 5x', /own money/, ['long bitcoin $500 5x', 'long bitcoin $100 5x']],
  ['buy 200 dollars of eth and sell when it hits 110', /profit, or your stop/, ['long eth $200 target 110', 'long eth $200 stop 110']],
  ['buy $200 of eth and sell at 110', /profit, or your stop/, ['long eth $200 target 110', 'long eth $200 stop 110']],
  [
    'buy 200 of btc and sell when it gets scary',
    /When should it end/,
    ['long btc 200 stop 2%', 'long btc 200 stop 5%', 'long btc 200 stop 10%'],
  ],
  ['put 100 on sol with 5x', /up or down/, ['put 100 on sol going up 5x', 'put 100 on sol going down 5x']],
  ['put 100 on sol going up 5x', /own money/, ['long sol $500 5x', 'long sol $100 5x']],
  ['take some profit on eth', /How much/, ['close 25% eth', 'close half eth', 'close eth']],
  ['buy the dip on sol', /How much, and at which price/, []],
  ['can i afford another 1000 on btc', /get out/, ['long btc $1000 stop 2%', 'long btc $1000 stop 5%', 'long btc $1000 no stop']],
  ['can i afford this?', /Which trade/, []],
  ['can I afford 2 btc?', /get out/, ['long 2 btc stop 2%', 'long 2 btc stop 5%', 'long 2 btc no stop']],
  ['can i afford this trade?', /Which trade/, []],
  ['can i afford a 20 btc long stop 2%', /Dollars or coins/, ['long btc $20 stop 2%', 'long 20 btc stop 2%']],
  ['close eth and go long btc with 500 dollars stop 95', /two orders/, ['close eth', 'long btc with 500 dollars stop 95']],
  // Home opened the first and said nothing about the second (project-state#6018).
  ['long eth and short btc 1000 each', /two orders/, ['long eth 1000', 'short btc 1000']],
  ['long eth $500 stop 2%, short btc $1000 stop 3%', /two orders/, ['long eth $500 stop 2%', 'short btc $1000 stop 3%']],
  // It was taken for the risk of a trade that is open.
  ['risk 1% on btc stop 2%', /Long or short/, ['long btc risk 1% stop 2%', 'short btc risk 1% stop 2%']],
  ['risk 100 dollars on eth with a stop at 95', /Long or short/, ['long eth risk $100 stop 95', 'short eth risk $100 stop 95']],
  ['i want to risk 2 percent of my account on sol', /Long or short/, ['long sol risk 2%', 'short sol risk 2%']],
])('“%s” asks one thing', (typed, words, next) => {
  expect(read(typed)).toMatchObject({ line: null, ask: { next } });
  expect(read(typed)!.ask!.words).toMatch(words);
});

// Catches: a word that changes what is meant left out of the trade, and a question or a deed on what is open taken for a new one.
it.each([
  'long eth and short btc each',
  'risk 100 on my eth',
  'risk 1% on btc if eth falls',
  'put 200 on eth going up unless btc falls',
  'bet 100 that btc falls to 80k',
  'bet 100 that btc falls 5%',
  'put 100 on it going up',
  'put 200 on eth going up and get me out if it drops 3',
  'put 200 on eth going up and get me out if it drops to 3%',
  'put 200 on eth going up stop 3% stop 5%',
  'I think eth goes up, short it with 200',
  'should i put 200 on eth going up?',
  'close my eth when it hits 120',
  'long eth $200 and close half if it rises 5%',
  'put a stop under my eth at 90',
  'when btc hits 90 move my stop to where I got in',
  'put 100 margin in eth',
  'buy eth when it hits 90',
  'long btc $500 stop 2%',
  'go long eth 10x with 1.000 of my own money',
  'can i afford my rent',
  'can i afford a house',
  'can i afford to close btc',
])('“%s” is left as it was typed', (typed) => expect(read(typed)).toBeNull());
