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
const trade = (over: object) => ({ venue: 'any', limit: null, unread: [], amount: null, ...over });

describe('what a person typed, read as an order, a close, a cancel or an alert', () => {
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
    ['close everything', { verb: 'close', coin: null, percent: 100, unread: [] }],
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
  ])('%s', (text, meant) => expect(read(text)).toEqual(meant));

  // Catches: a condition or a second amount dropped in silence, leaving an order the person did not ask for.
  it.each([
    ['buy eth 25 if it hits 3000', ['if', 'it', 'hits', '3000']],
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
    ['buy eth 25 stop 1900', ['stop', '1900']],
    ['short btc 0.1 with a stop', ['stop']],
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
