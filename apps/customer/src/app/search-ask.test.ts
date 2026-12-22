import { describe, expect, it } from 'vitest';
import { namedCoin, nearestCoin, readAsk, readLine } from './search-ask';
import { readNumber } from './search-pieces';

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
    nvda: 'NVDA',
    nvidia: 'NVDA',
    cl: 'CL',
    oil: 'CL',
    nasdaq: 'XYZ100',
    sp500: 'SP500',
    's&p 500': 'SP500',
    korea: 'KR200',
  }),
);
const read = (text: string) => readAsk(text, COINS);
const trade = (over: object) => ({ venue: 'any', limit: null, unread: [], amount: null, ...over });

const price = (text: string) => ({ in: 'price', price: text });
const percent = (text: string) => ({ in: 'percent', percent: text });
const dollars = (amount: string) => ({ in: 'dollars', amount });
const whole = (verb: string, coin: string, over: object) => trade({ verb, coin, venue: 'futures', ...over });
const long = (coin: string, over: object) => whole('buy', coin, over);
const short = (coin: string, over: object) => whole('sell', coin, over);
const between = (coin: string, over: object) => whole('between', coin, over);
const steps = (coin: string, ...said: object[]) => ({ verb: 'steps', coin, side: null, steps: said, unread: [] });
const half = { do: 'close', percent: 50 };
const toEntry = { do: 'stop', at: 'entry' };
const closeAll = (over: object) => ({ verb: 'close-all', coin: null, keep: [], only: null, unread: [], ...over });
const wait = (coin: string, at: string, crosses: string | null) => ({ verb: 'wait', coin, price: at, crosses, unread: [] });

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

  // Catches: a risk, a stop or a target read as the size, or one of them lost; every wrong reading is a valid order.
  it.each([
    [
      'long btc risk $200 stop 44200 target 2r',
      long('BTC', { risk: dollars('200'), stop: price('44200'), target: { in: 'r', times: '2' } }),
    ],
    ['Long BTC risk 200 stop 44,200 target 47,000', long('BTC', { risk: dollars('200'), stop: price('44200'), target: price('47000') })],
    ['risk $50 on btc long stop 44000', long('BTC', { risk: dollars('50'), stop: price('44000') })],
    ['long btc $200 risk stop 44200', long('BTC', { risk: dollars('200'), stop: price('44200') })],
    ['nvda 142 or 131 risk $200', between('NVDA', { risk: dollars('200'), target: price('142'), stop: price('131') })],
    ['nvda 131 or 142', between('NVDA', { target: price('131'), stop: price('142') })],
    ['nvidia to 142 stop 131', between('NVDA', { target: price('142'), stop: price('131') })],
    ['BTC long 45200, SL 44100, TP 47000', long('BTC', { limit: '45200', stop: price('44100'), target: price('47000') })],
    ['BTC 45200 SL:44100 TP:47000', between('BTC', { limit: '45200', stop: price('44100'), target: price('47000') })],
    ['short oil 82.8 stop 84 target 79', short('CL', { limit: '82.8', stop: price('84'), target: price('79') })],
    ['LONG $BTC @ 45200\nStop: 44100\nTarget: 47000', long('BTC', { limit: '45200', stop: price('44100'), target: price('47000') })],
    [
      'BTC/USDT long entry 45200 stop loss 44100 take profit 47000',
      long('BTC', { limit: '45200', stop: price('44100'), target: price('47000') }),
    ],
    [
      'BTCUSDT LONG\nEntry - 45,200\nSL - 44,100\nTP - 47,000\nLeverage: 5x',
      long('BTC', { limit: '45200', stop: price('44100'), target: price('47000'), leverage: 5 }),
    ],
    ['buy eth $1k 1% below stop 2%', long('ETH', { amount: dollars('1000'), off: { percent: '1', toward: 'below' }, stop: percent('2') })],
    ['long nvidia $500', long('NVDA', { amount: dollars('500') })],
    ['buy 0.1 btc at 45000', trade({ verb: 'buy', coin: 'BTC', amount: { in: 'either', amount: '0.1' }, limit: '45000' })],
    ['buy 100 btc', trade({ verb: 'buy', coin: 'BTC', amount: { in: 'either', amount: '100' } })],
    ['buy eth 25 stop 1900', long('ETH', { amount: { in: 'either', amount: '25' }, stop: price('1900') })],
    ['short nasdaq risk 1% stop 28000 5x', short('XYZ100', { risk: { in: 'share', percent: '1' }, stop: price('28000'), leverage: 5 })],
    ['long s&p 500 $2000 stop 7200', long('SP500', { amount: dollars('2000'), stop: price('7200') })],
    ['long korea $500 stop 2%', long('KR200', { amount: dollars('500'), stop: percent('2') })],
    ['long 500 usd sol 3x', long('SOL', { amount: dollars('500'), leverage: 3 })],
    ['long btc $500 at 5x', long('BTC', { amount: dollars('500'), leverage: 5 })],
    [
      'long btc risk 200 stop 2% below target 2r',
      long('BTC', { risk: dollars('200'), stop: percent('2'), target: { in: 'r', times: '2' } }),
    ],
    ['short btc risk 200 stop 2% above target 4% below', short('BTC', { risk: dollars('200'), stop: percent('2'), target: percent('4') })],
  ])('reads the whole trade in "%s"', (text, meant) => expect(read(text)).toEqual(meant));

  // Catches: a step on a position taken for a new order, or one step of two done; both are well-formed asks.
  it.each([
    ['btc half off, stop to entry', steps('BTC', half, toEntry)],
    ['half off btc and stop to entry', steps('BTC', half, toEntry)],
    ['close half my btc', { verb: 'close', coin: 'BTC', percent: 50, unread: [] }],
    ['close 30% of eth', { verb: 'close', coin: 'ETH', percent: 30, unread: [] }],
    ['reduce btc 50%', { verb: 'close', coin: 'BTC', percent: 50, unread: [] }],
    ['reduce btc by 25%', { verb: 'close', coin: 'BTC', percent: 25, unread: [] }],
    ['btc half off', { verb: 'close', coin: 'BTC', percent: 50, unread: [] }],
    ['flip eth', steps('ETH', { do: 'flip' })],
    ['reverse sol', steps('SOL', { do: 'flip' })],
    ['btc to breakeven', steps('BTC', toEntry)],
    ['btc to break-even', steps('BTC', toEntry)],
    ['stop btc 44k', { verb: 'stop', coin: 'BTC', price: '44000', unread: [] }],
    ['move btc stop to 44100', { verb: 'stop', coin: 'BTC', price: '44100', unread: [] }],
    ['nvda stop 128', { verb: 'stop', coin: 'NVDA', price: '128', unread: [] }],
    ['tp btc 47000', steps('BTC', { do: 'target', at: '47000' })],
    ['btc stop 44000, target 47000', steps('BTC', { do: 'stop', at: '44000' }, { do: 'target', at: '47000' })],
    ['cancel all', { verb: 'cancel', coin: null, side: null, unread: [] }],
    ['close everything', closeAll({})],
    ['close everything except oil', closeAll({ keep: ['CL'] })],
    ['close everything except btc and eth', closeAll({ keep: ['BTC', 'ETH'] })],
    ['close all losers', closeAll({ only: 'losers' })],
    ['close shorts', closeAll({ only: 'shorts' })],
    ['close all my long positions', closeAll({ only: 'longs' })],
    ['close everything except', closeAll({ awaits: 'keep' })],
    ['close everything except my grandma', closeAll({ unread: ['grandma'] })],
  ])('reads what to do with a position in "%s"', (text, meant) => expect(read(text)).toEqual(meant));

  // Catches: an order for later sent now, because the condition was dropped or read as its price.
  it.each([
    ['buy eth 25 if it hits 3000', wait('ETH', '3000', null)],
    ['if btc closes the hour below 44k, close half', wait('BTC', '44000', 'below')],
    ['when btc hits 44800 long risk $100 stop 44200', wait('BTC', '44800', null)],
    ['tell me if btc closes the hour below 44k, ready to close half', wait('BTC', '44000', 'below')],
    ['if btc closes the 4h above 47000 btc stop to entry', wait('BTC', '47000', 'above')],
    ['when eth reaches 1600 tell me', { verb: 'alert', coin: 'ETH', price: '1600', crosses: null, unread: [] }],
  ])('never acts now on "%s"', (text, meant) => expect(read(text)).toEqual(meant));

  // Catches: half a sentence offered as a whole order, with the missing value guessed or left out in silence.
  it('says which value a line still waits for, and names the word it cannot place', () => {
    expect(read('long btc $500 stop')).toEqual(long('BTC', { amount: dollars('500'), awaits: 'stop' }));
    expect(read('short btc 0.1 with a stop')).toEqual(short('BTC', { amount: { in: 'either', amount: '0.1' }, awaits: 'stop' }));
    expect(read('long btc risk')).toEqual(long('BTC', { awaits: 'risk' }));
    expect(read('buy btc $50 at')).toEqual(trade({ verb: 'buy', coin: 'BTC', amount: dollars('50'), awaits: 'price' }));
    const unread = (text: string) => read(text)?.unread;
    expect(unread('long btc risk 200 stop 2% above')).toEqual(['above']);
    expect(unread('long btc risk 200 stpo 44200')).toEqual(['stpo', '44200']);
    expect(unread('long btc $500 risk 200 stop 44200')).toEqual(['500']);
    expect(unread('long btc risk 200 stop 44200 tp2 48000')).toEqual(['tp2', '48000']);
    expect(unread('long btc $500 banana')).toEqual(['banana']);
    expect(unread('long btc short eth')).toEqual(['short', 'ETH']);
    expect(unread('buy eth spot $50 stop 1900')).toEqual(['spot']);
    for (const text of ['what if btc falls 5%', 'risk room', 'withdraw 500', 'reverse', 'target', 'btc 5x'])
      expect(read(text), text).toBeNull();
  });

  // Catches: the stop picked in the box written over the target, or the underline put under another word.
  it('knows where in the line each value stands', () => {
    const text = 'long btc risk $200 stop 44,200 target 2r stpo';
    const line = readLine(text, COINS);
    const said = (span: { from: number; to: number } | undefined) => span && text.slice(span.from, span.to);
    expect([said(line?.parts.risk), said(line?.parts.stop), said(line?.parts.target), said(line?.unread[0])]).toEqual([
      '$200',
      '44,200',
      '2r',
      'stpo',
    ]);
  });
});
