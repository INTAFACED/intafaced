import { describe, expect, it } from 'vitest';
import { namedCoin, nearestCoin, readAsk, readNumber } from './search-ask';

const COINS = new Map(
  Object.entries({
    btc: 'BTC',
    bitcoin: 'BTC',
    eth: 'ETH',
    ethereum: 'ETH',
    sol: 'SOL',
    solana: 'SOL',
    '1inch': '1INCH',
    'usd coin': 'USDC',
    usdc: 'USDC',
  }),
);
const read = (text: string) => readAsk(text, COINS);
const moves = (over: object) => ({ verb: 'risk', about: 'move', coin: null, group: null, unread: [], ...over });
const trade = (over: object) => ({ venue: 'any', limit: null, unread: [], amount: null, ...over });

describe('what a person typed, read as an order, a close, a cancel, an alert or a question about risk', () => {
  // Catches: a sentence read as another order than it says; every reading is a valid order, so nothing else would notice.
  it.each([
    ['buy eth 25', trade({ verb: 'buy', coin: 'ETH', amount: { in: 'either', amount: '25' } })],
    ['buy 25 eth', trade({ verb: 'buy', coin: 'ETH', amount: { in: 'either', amount: '25' } })],
    ['Buy 25 Ethereum please', trade({ verb: 'buy', coin: 'ETH', amount: { in: 'either', amount: '25' } })],
    ['buy $25 of eth', trade({ verb: 'buy', coin: 'ETH', amount: { in: 'dollars', amount: '25' } })],
    ['buy 25 usdc of eth', trade({ verb: 'buy', coin: 'ETH', amount: { in: 'dollars', amount: '25' } })],
    ['buy 25 worth of eth', trade({ verb: 'buy', coin: 'ETH', amount: { in: 'dollars', amount: '25' } })],
    ['buy eth $1,250.50', trade({ verb: 'buy', coin: 'ETH', amount: { in: 'dollars', amount: '1250.5' } })],
    ['buy 2 coins of sol', trade({ verb: 'buy', coin: 'SOL', amount: { in: 'coins', amount: '2' } })],
    ['buy 0.1btc', trade({ verb: 'buy', coin: 'BTC', amount: { in: 'either', amount: '0.1' } })],
    ['buy $5k btc', trade({ verb: 'buy', coin: 'BTC', amount: { in: 'dollars', amount: '5000' } })],
    ['buy 1inch $20', trade({ verb: 'buy', coin: '1INCH', amount: { in: 'dollars', amount: '20' } })],
    ['long eth $100', trade({ verb: 'buy', venue: 'futures', coin: 'ETH', amount: { in: 'dollars', amount: '100' } })],
    ['short btc 0.5', trade({ verb: 'sell', venue: 'futures', coin: 'BTC', amount: { in: 'either', amount: '0.5' } })],
    ['buy eth spot $50', trade({ verb: 'buy', venue: 'spot', coin: 'ETH', amount: { in: 'dollars', amount: '50' } })],
    ['buy $100 btc at 56,000', trade({ verb: 'buy', coin: 'BTC', limit: '56000', amount: { in: 'dollars', amount: '100' } })],
    ['buy 1 sol @90', trade({ verb: 'buy', coin: 'SOL', limit: '90', amount: { in: 'either', amount: '1' } })],
    ['buy 0.1 btc at 60000', trade({ verb: 'buy', coin: 'BTC', limit: '60000', amount: { in: 'either', amount: '0.1' } })],
    ['sell half my btc', trade({ verb: 'sell', coin: 'BTC', amount: { in: 'share', percent: 50 } })],
    ['sell 25% of my sol', trade({ verb: 'sell', coin: 'SOL', amount: { in: 'share', percent: 25 } })],
    ['sell all my eth', trade({ verb: 'sell', coin: 'ETH', amount: { in: 'share', percent: 100 } })],
    ['buy btc', trade({ verb: 'buy', coin: 'BTC' })],
    ['close btc', { verb: 'close', coin: 'BTC', percent: 100, unread: [] }],
    ['close half of my btc long', { verb: 'close', coin: 'BTC', percent: 50, unread: [] }],
    ['close everything', { verb: 'close', coin: null, percent: 100, every: true, unread: [] }],
    ['close all long positions', { verb: 'close', coin: null, percent: 100, unread: [] }],
    ['cancel my eth orders', { verb: 'cancel', coin: 'ETH', side: null, unread: [] }],
    ['cancel all buy orders', { verb: 'cancel', coin: null, side: 'buy', unread: [] }],
    ['tell me when btc hits 60000', { verb: 'alert', coin: 'BTC', price: '60000', crosses: null, unread: [] }],
    ['tell me when btc hits $60k', { verb: 'alert', coin: 'BTC', price: '60000', crosses: null, unread: [] }],
    ['tell me at 65000', { verb: 'alert', coin: null, price: '65000', crosses: null, unread: [] }],
    ['put a stop on my btc at 58,000', { verb: 'stop', coin: 'BTC', price: '58000', unread: [] }],
    ['protect my eth', { verb: 'stop', coin: 'ETH', price: null, unread: [] }],
    ['stop loss sol $80', { verb: 'stop', coin: 'SOL', price: '80', unread: [] }],
    ['cancel my btc stop', { verb: 'cancel', coin: 'BTC', side: null, unread: ['stop'] }],
    ['alert me if sol drops below 90', { verb: 'alert', coin: 'SOL', price: '90', crosses: 'below', unread: [] }],
    ['let me know when eth goes over 4,000', { verb: 'alert', coin: 'ETH', price: '4000', crosses: 'above', unread: [] }],
    ['tell me if btc drops 5%', { verb: 'alert', coin: 'BTC', price: null, crosses: 'below', unread: ['5%'] }],
  ])('%s', (text, meant) => expect(read(text)).toEqual(meant));

  // Catches: a condition or a second amount dropped in silence, leaving an order the person did not ask for.
  it.each([
    ['buy eth 25 tomorrow', ['tomorrow']],
    ['buy eth 25 30', ['30']],
    ['buy eth 25 and btc 10', ['and', 'BTC', '10']],
    ['buy eth 1,5', ['1,5']],
    ['buy eth 1.000,50', ['1.000,50']],
    ['buy eth -25', ['-25']],
    ['sell 200% of my eth', ['200%']],
    ['close btc 0.1', ['0.1']],
    ['buy pancakes 25', ['pancakes']],
    ['buy eth $25 coins', ['coins']],
    ['buy eth 25 stop 1900 tomorrow', ['tomorrow']],
    ['stop btc 58000 57000', ['57000']],
  ])('names what it could not read in "%s", so no order is offered from half a sentence', (text, unread) =>
    expect(read(text)?.unread).toEqual(unread),
  );

  // Catches: "0." on the way to "0.5" called unreadable at every key.
  it('waits for the rest of a number that is still being typed', () => {
    for (const text of ['buy eth 0', 'buy eth 0.', 'buy eth 0.0', 'buy eth $'])
      expect(read(text), text).toEqual(trade({ verb: 'buy', coin: 'ETH' }));
    expect(read('buy eth 25.')).toEqual(trade({ verb: 'buy', coin: 'ETH', amount: { in: 'either', amount: '25' } }));
  });

  // Catches: an everyday search taken for an order, which hides the results.
  it('leaves plain searches alone', () => {
    for (const text of ['btc', 'fees', 'asdfgh', '25 eth', 'account settings', '']) expect(read(text), text).toBeNull();
  });

  // Catches: "1,5" read as 15, or "1.000,50" as 1: ten to a thousand times the order meant.
  it('reads a number only one way, or not at all', () => {
    expect(['25', '1,000', '1,000.5', '.5', '2.5k', '1m'].map(readNumber)).toEqual(['25', '1000', '1000.5', '0.5', '2500', '1000000']);
    expect(['1,5', '1.000,50', '1e5', '0', '', 'k', '１２', '1,00,000', '25.'].map(readNumber)).toEqual(Array(9).fill(null));
  });

  // Catches: two letters matched to a coin nobody named.
  it('finds the coin a slip of the finger meant, and never guesses from two letters', () => {
    expect([namedCoin(' Bitcoin ', COINS), nearestCoin('bitcon', COINS), nearestCoin('etheruem', COINS)]).toEqual(['BTC', 'BTC', 'ETH']);
    expect([nearestCoin('et', COINS), nearestCoin('asdfgh', COINS)]).toEqual([null, null]);
  });
});

const waitAsk = (over: object) => ({
  verb: 'wait',
  coin: 'BTC',
  closes: false,
  frame: null,
  crosses: null,
  price: '44000',
  unread: [],
  ...over,
});
const HALF = { verb: 'close', coin: null, percent: 50, unread: [] };

describe('a sentence with a condition is an order that waits, or nothing', () => {
  // Catches: another candle, side or price than the sentence says, with a comma or without one.
  it.each([
    ['if btc closes the hour below 44k, close half', waitAsk({ closes: true, frame: '1h', crosses: 'below', act: HALF })],
    ['if btc closes the hour below 44k close half', waitAsk({ closes: true, frame: '1h', crosses: 'below', act: HALF })],
    [
      'When BTC closes the 4 hours above $44,000, then sell 0.1 btc',
      waitAsk({
        closes: true,
        frame: '4h',
        crosses: 'above',
        act: trade({ verb: 'sell', coin: 'BTC', amount: { in: 'either', amount: '0.1' } }),
      }),
    ],
    ['if the daily candle of btc closes under 44000,close half', waitAsk({ closes: true, frame: '1d', crosses: 'below', act: HALF })],
    ['if btc is below 44k on the hourly close, close half', waitAsk({ closes: true, frame: '1h', crosses: 'below', act: HALF })],
    ['if btc closes below 44k, close half', waitAsk({ closes: true, crosses: 'below', act: HALF })],
    ['if btc hits 44k, close half', waitAsk({ act: HALF })],
    ['if btc < 44k close half my position', waitAsk({ crosses: 'below', act: HALF })],
    [
      'if btc falls to 44k move my stop to 43k',
      waitAsk({ crosses: 'below', act: { verb: 'stop', coin: null, price: '43000', unread: [] } }),
    ],
    [
      'if btc hits 44k, buy $500 of eth at 1,900',
      waitAsk({ act: trade({ verb: 'buy', coin: 'ETH', limit: '1900', amount: { in: 'dollars', amount: '500' } }) }),
    ],
    ['close half if btc closes the hour below 44k', waitAsk({ closes: true, frame: '1h', crosses: 'below', act: HALF })],
    [
      'buy eth 25 if it hits 3000',
      waitAsk({ coin: 'ETH', price: '3000', act: trade({ verb: 'buy', coin: 'ETH', amount: { in: 'either', amount: '25' } }) }),
    ],
  ])('%s', (text, meant) => expect(read(text)).toMatchObject(meant));

  const SENTENCE = 'if btc closes the hour below 44k, close half my btc';
  const typed = (text: string) => Array.from(text, (_, at) => text.slice(0, at + 1));

  // Catches: a sentence that starts with a condition and is read as an order for right now, at any letter of typing it.
  it.each([
    SENTENCE,
    SENTENCE.replace(',', ''),
    SENTENCE.replace('if', 'when'),
    SENTENCE.replace('close half', 'closs half'),
    SENTENCE.replace('below', 'bellow'),
    SENTENCE.replace('the hour', 'the 15 minutes'),
    'if btc doubles, close half my btc',
    'please if eth is above 3k or btc is below 40k buy 1 btc now',
    'if i buy btc',
    'when should i sell my btc',
    'if sell btc 0.1',
  ])('"%s" never acts straight away, half typed or whole', (text) => {
    for (const part of typed(text).filter((one) => /^(please )?(if|when)( |$)/.test(one))) {
      const ask = read(part);
      if (ask !== null) expect([part, ask.verb]).toEqual([part, 'wait']);
    }
  });

  // Catches: a word this box does not know dropped from a condition, so that the order waits for something else.
  it.each([
    ['if btc closes the hour below 44k or above 50k, close half', ['or', 'above', '50000']],
    ['if btc does not close below 44k, close half', ['does', 'not']],
    ['if btc closes 3 hours below 44k, close half', ['hours', '44000']],
    ['if btc falls 5%, close half', ['5%']],
    ['if btc and eth close below 44k, close half', ['and', 'ETH']],
    ['if btc hits 44k, close half and buy eth', ['and', 'buy']],
    ['if btc hits 44k, cancel my orders', ['cancel', 'my', 'orders']],
    ['close half if btc hits 44k before friday', ['before', 'friday']],
  ])('%s', (text, unread) => expect(read(text)).toMatchObject({ verb: 'wait', unread }));

  // Catches: a price alert or a question that the box could read before and now cannot.
  it('leaves an alert an alert and a question a search', () => {
    expect(read('when btc hits 44k tell me')).toEqual({ verb: 'alert', coin: 'BTC', price: '44000', crosses: null, unread: [] });
    expect(read('put a stop on my btc if it falls to 40k')).toEqual({ verb: 'stop', coin: 'BTC', price: '40000', unread: [] });
    expect(read('when do i get paid')).toBeNull();
  });
});

describe('what a person typed, read as a question about what could hurt them', () => {
  // Catches: "no stop" or "tell me what can hurt me" read as a stop to place or an alert to set, and a guess where a word was not read.
  it.each([
    ['What can hurt me?', { verb: 'risk', about: 'all', coin: null, unread: [] }],
    ['tell me what can hurt me', { verb: 'risk', about: 'all', coin: null, unread: [] }],
    ['what can go wrong', { verb: 'risk', about: 'all', coin: null, unread: [] }],
    ['which position gets liquidated first', { verb: 'risk', about: 'all', coin: null, unread: [] }],
    ['how much can i lose', { verb: 'risk', about: 'all', coin: null, unread: [] }],
    ['my risk', { verb: 'risk', about: 'all', coin: null, unread: [] }],
    ['no stop', { verb: 'risk', about: 'stops', coin: null, unread: [] }],
    ['which positions have no stop?', { verb: 'risk', about: 'stops', coin: null, unread: [] }],
    ['positions without a stop-loss', { verb: 'risk', about: 'stops', coin: null, unread: [] }],
    ['what happens over the weekend', { verb: 'risk', about: 'weekend', coin: null, unread: [] }],
    ['what if i go offline', { verb: 'risk', about: 'offline', coin: null, unread: [] }],
    ['what if I close my laptop', { verb: 'risk', about: 'offline', coin: null, unread: [] }],
    ['what if btc falls 5%', moves({ coin: 'BTC', falls: true, by: { percent: '5' } })],
    ['what if the price of bitcoin drops by 2.5 percent', moves({ coin: 'BTC', falls: true, by: { percent: '2.5' } })],
    ['what if everything crashes', moves({ group: 'all', falls: true, by: { percent: '10' } })],
    ['what happens if stocks go up 3%', moves({ group: 'stocks', falls: false, by: { percent: '3' } })],
    ['how much do i lose if eth goes to $1,500', moves({ coin: 'ETH', falls: true, by: { price: '1500' } })],
    ['what if btc hits 40k', moves({ coin: 'BTC', falls: true, by: { price: '40000' } })],
    ['what if pancakes falls 5%', moves({ falls: true, by: { percent: '5' }, unread: ['pancakes'] })],
    ['what if btc falls 5% tomorrow', moves({ coin: 'BTC', falls: true, by: { percent: '5' }, unread: ['tomorrow'] })],
    ['what if btc falls 200%', moves({ coin: 'BTC', falls: true, by: { percent: '200' }, unread: ['200%'] })],
  ])('%s', (text, meant) => expect(read(text)).toEqual(meant));
});
