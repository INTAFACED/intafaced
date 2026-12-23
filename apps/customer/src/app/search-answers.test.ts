import { describe, expect, it } from 'vitest';
import type { VenueOrder, VenuePosition } from '../features/trade/venue-api';
import { searchAnswerCopy } from './search-answer-copy';
import type { DeskAsk } from '../shared/desk-ask';
import { answerAsk, type AnswerWorld, type OwnAccount, type SpotDraft } from './search-answers';
import { nearestCoin, readAsk } from './search-ask';

const COINS = new Map([
  ['btc', 'BTC'],
  ['bitcoin', 'BTC'],
  ['eth', 'ETH'],
  ['ethereum', 'ETH'],
  ['purr', 'PURR'],
]);
const market = (coin: string, coinName: string, last: string | null, perp = true) => ({
  symbol: perp ? `${coin}-PERP` : `${coin}/USDC`,
  name: perp ? `${coin}-PERP` : `${coin}/USDC`,
  coin,
  coinName,
  perp,
  last,
  lot: '0.001',
  desk: perp ? `/trade/futures/${coin}-PERP` : `/trade/spot/${coin}-USDC`,
});
const MARKETS = [
  market('BTC', 'Bitcoin', '50000'),
  market('ETH', 'Ethereum', '2000'),
  market('ETH', 'Ethereum', '2000', false),
  market('PURR', 'PURR', '0.2', false),
];

const position = (symbol: string, side: 'long' | 'short', size: string): VenuePosition => ({
  symbol,
  side,
  size,
  entryPrice: '1',
  markPrice: '1',
  unrealisedPnl: '0',
  marginMode: 'cross',
  margin: '1',
  leverageBps: 100_000,
  liquidationPrice: { known: false },
});
const order = (id: string, symbol: string, side: 'buy' | 'sell', over: Partial<VenueOrder> = {}): VenueOrder => ({
  venueOrderId: id,
  venueClientOrderId: `c${id}`,
  symbol,
  side,
  type: 'limit',
  timeInForce: 'GTC',
  price: '1900',
  amount: '1.5',
  filled: '0',
  remaining: '1.5',
  averagePrice: null,
  status: 'open',
  locked: '0',
  lockedAsset: 'USDC',
  reduceOnly: false,
  ...over,
});
const OWNER = '0x1111111111111111111111111111111111111111';
const ACCOUNT: OwnAccount = {
  connected: true,
  owner: OWNER,
  hidden: false,
  positions: [position('BTC-PERP', 'long', '0.25'), position('ETH-PERP', 'short', '3')],
  orders: [order('1', 'ETH-PERP', 'sell'), order('2', 'ETH-PERP', 'buy', { reduceOnly: true }), order('3', 'BTC-PERP', 'buy')],
  spotFree: (coin) => (coin === 'PURR' ? '1200' : '0'),
};

function ask(typed: string, over: Partial<AnswerWorld> = {}) {
  const read = readAsk(typed, COINS);
  if (!read || read.verb === 'risk') throw new Error(`"${typed}" was read as a plain search`);
  return answerAsk(read, {
    markets: MARKETS,
    account: ACCOUNT,
    onFutures: true,
    spotForm: false,
    signedIn: true,
    typed,
    top: ['BTC', 'ETH'],
    here: null,
    near: (word) => nearestCoin(word, COINS),
    t: searchAnswerCopy.forLocale('en').t,
    ...over,
  });
}
const handed = (typed: string, over?: Partial<AnswerWorld>) =>
  ask(typed, over).rows.flatMap<DeskAsk | SpotDraft>((row) =>
    row.act.do === 'desk' ? [row.act.ask] : row.act.do === 'spot' ? [row.act.draft] : [],
  );

describe('what the command window offers for a sentence', () => {
  // Catches: one reading of a bare number being picked for the person, which can be off by the price of the coin.
  it.each(['buy eth 25', 'buy 25 eth'])('shows "%s" both as dollars and as coins, and picks neither', (typed) => {
    const { rows, choose, note } = ask(typed);
    expect(choose).toBe(true);
    expect(note).toContain('nothing is chosen for you');
    expect(rows.map((row) => row.label)).toEqual(['Buy $25.00 of Ethereum', 'Buy 25 ETH']);
    expect(rows[0]!.hint).toContain('about 0.012 ETH');
    expect(rows[1]!.hint).toContain('about $50,000');
    expect(handed(typed)).toEqual([
      { kind: 'order', symbol: 'ETH-PERP', side: 'buy', value: '25' },
      { kind: 'order', symbol: 'ETH-PERP', side: 'buy', size: '25' },
    ]);
  });

  // Catches: the choice between dollars and coins still asked when the sentence already settled it, or a named unit handed over as the other one.
  it('needs no choice once dollars, coins or a limit price are named', () => {
    expect(ask('buy $25 of eth').choose).toBe(false);
    expect(handed('buy 2 coins of eth at 1900')).toEqual([{ kind: 'order', symbol: 'ETH-PERP', side: 'buy', size: '2', price: '1900' }]);
  });

  // Catches: a sale that would turn a long into a short without saying so.
  it('says what a sale does to the position already held', () => {
    expect(ask('sell 1 coins btc').rows[0]!.hint).toContain('closes your long and opens 0.75 BTC short');
    expect(ask('sell 1 coins btc').rows[0]!.hint, 'the warning stands before the part a narrow window cuts off').toMatch(
      /opens 0\.75 BTC short · BTC-PERP, at market$/,
    );
    expect(ask('sell 0.1 coins btc').rows[0]!.hint).toContain('leaves 0.15 BTC long');
    expect(ask('buy 1 coins eth').rows[0]!.hint).toContain('leaves 2 ETH short');
  });

  // Catches: "sell half" or "close" becoming a plain sell, which can open the other side when the position has shrunk since.
  it('hands a close to the desk as a close, with the share asked for and never a size of its own', () => {
    expect(handed('sell half my btc')).toEqual([{ kind: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 }]);
    expect(handed('close btc')).toEqual([{ kind: 'close', symbol: 'BTC-PERP', side: 'long', percent: 100 }]);
    expect(handed('close half my eth')).toEqual([{ kind: 'close', symbol: 'ETH-PERP', side: 'short', percent: 50 }]);
    expect(ask('close half my eth').rows[0]!.hint).toContain('buys back 1.5 ETH');
    const every = ask('close');
    expect(every.choose).toBe(true);
    expect(every.rows.map((row) => row.label)).toEqual(['Close your Bitcoin long', 'Close your Ethereum short']);
  });

  // Catches: a stop handed over on the side of the price where it would fire at once and close the position.
  it('offers a stop only on the side of the price where it waits', () => {
    const at = (symbol: string, side: 'long' | 'short', markPrice: string) => ({ ...position(symbol, side, '2'), markPrice });
    const account = { ...ACCOUNT, positions: [at('BTC-PERP', 'long', '50000'), at('ETH-PERP', 'short', '2000')] };
    const long = { kind: 'stop', symbol: 'BTC-PERP', side: 'long' };
    expect(handed('put a stop on my btc at 45000', { account })).toEqual([{ ...long, price: '45000' }]);
    expect(handed('protect my btc', { account })).toEqual([long]);
    expect(handed('stop loss eth 2100', { account })).toEqual([{ kind: 'stop', symbol: 'ETH-PERP', side: 'short', price: '2100' }]);
    expect(ask('stop btc at 50000', { account })).toMatchObject({
      rows: [],
      note: 'The price is 50,000.00 now. A stop on a long goes below it.',
    });
    expect(ask('stop eth at 1900', { account })).toMatchObject({ rows: [], note: expect.stringContaining('goes above it') });
    expect(handed('stop at 45000', { account, here: 'BTC' })).toEqual([{ ...long, price: '45000' }]);
    expect(ask('protect my purr', { account }).note).toBe('You have no open PURR position.');
  });

  // Catches: a side or coin left out of the filter, so orders nobody named are cancelled, or a stop goes without a word.
  it('hands over exactly the orders it named, and says when one protects a position', () => {
    const { rows } = ask('cancel my eth orders');
    expect(rows[0]).toMatchObject({ label: 'Cancel your 2 Ethereum orders', hint: '1 of them protects a position' });
    expect(handed('cancel my eth orders')[0]).toEqual({ kind: 'cancel', name: 'ETH', ids: ['c1', 'c2'] });
    expect(handed('cancel eth sell orders')).toEqual([{ kind: 'cancel', name: 'ETH', ids: ['c1'] }]);
    // An order that can only close protects nothing once its position is gone, or when it is on the side that opens more.
    for (const positions of [
      [],
      [position('ETH-PERP', 'short', '0')],
      [position('BTC-PERP', 'long', '1')],
      [position('ETH-PERP', 'long', '1')],
    ])
      expect(ask('cancel my eth orders', { account: { ...ACCOUNT, positions } }).rows[0]!.hint).not.toContain('protects');
    expect(ask('cancel my eth orders', { account: { ...ACCOUNT, positions: null } }).rows[0]!.hint).toContain('protects');
  });

  // Catches: an alert that waits for the price from the wrong side and never fires.
  it('knows which way an alert has to cross, and says when the price is already there', () => {
    expect(handed('tell me when btc hits 60000')).toEqual([{ kind: 'alert', symbol: 'BTC-PERP', price: '60000', crosses: 'above' }]);
    expect(handed('tell me when btc hits 40000')).toEqual([{ kind: 'alert', symbol: 'BTC-PERP', price: '40000', crosses: 'below' }]);
    expect(ask('alert me when btc is above 40000').rows[0]!.hint).toContain('already above it');
  });

  // Catches: a price typed without a coin landing on a coin the trader is not looking at.
  it('takes the coin on the desk for a price typed alone, and asks when there is none', () => {
    expect(handed('tell me at 65000', { here: 'BTC' })).toEqual([{ kind: 'alert', symbol: 'BTC-PERP', price: '65000', crosses: 'above' }]);
    expect(handed('tell me at 65000')).toEqual([]);
    expect(ask('tell me at 65000')).toMatchObject({
      note: 'Which coin?',
      rows: [{ act: { do: 'type', text: 'tell me when btc hits 65000' } }, { act: { do: 'type', text: 'tell me when eth hits 65000' } }],
    });
    expect(handed('buy 0.1 at 65000', { here: 'BTC' })).toEqual([]);
  });

  // Catches: half of the dollar balance sold instead of half of the coin.
  it('sells from the spot balance where there is no futures market', () => {
    expect(handed('sell half my purr', { spotForm: true })).toEqual([
      { asset: 'PURR', symbol: 'PURR/USDC', side: 'sell', amount: '600', inCoin: true },
    ]);
  });

  // Catches: an order offered from the half of a sentence that was understood.
  it.each([
    ['buy eth 25 tomorrow', '“tomorrow”'],
    ['buy eth 1.000,50', 'more than one way'],
    ['buy pancakes 25', '“pancakes”'],
    ['close btc 0.1', '“0.1”'],
    ['sell half my btc at 60000', '“at 60000”'],
    ['sell all my btc at 60,000', '“at 60000”'],
  ])('offers no order for "%s" and names what it could not read', (typed, named) => {
    expect(handed(typed)).toEqual([]);
    expect(ask(typed).note).toContain(named);
    expect(ask(typed).rows.every((row) => row.act.do === 'type')).toBe(true);
  });

  // Catches: a corrected coin that drops the amount typed beside it.
  it('puts a slip of the finger right in the same sentence', () => {
    expect(ask('buy bitcon $50').rows[0]!.act).toEqual({ do: 'type', text: 'buy btc $50' });
  });

  // Catches: "no position" said while the positions are still being read, or with no wallet connected.
  it('says plainly when there is nothing to act on', () => {
    const empty = { account: { ...ACCOUNT, positions: [], orders: [] } };
    expect(ask('close btc', empty).note).toBe('You have no open Bitcoin position.');
    expect(ask('cancel my eth orders', empty).note).toBe('You have no open Ethereum orders.');
    expect(ask('close btc', { account: { ...ACCOUNT, positions: null } }).note).toBe('Reading your positions.');
    expect(ask('close btc', { account: { ...ACCOUNT, connected: false, positions: null } }).note).toContain('Connect your trading wallet');
  });

  // Catches: an estimate made from a missing price, or a hidden balance shown in a row’s words.
  it('gives no estimate when no price is known, and keeps hidden balances hidden', () => {
    const unpriced = { markets: MARKETS.map((one) => ({ ...one, last: null })) };
    expect(ask('buy $25 of eth', unpriced).rows[0]!.hint).toContain('no price to estimate with');
    const hidden = { account: { ...ACCOUNT, hidden: true } };
    expect(ask('close btc', hidden).rows[0]!.hint).not.toContain('0.25');
    expect(ask('cancel my eth orders', hidden).rows[1]!.label).not.toContain('1.5');
  });
});

const waiting = (typed: string, over?: Partial<AnswerWorld>) =>
  ask(typed, over).rows.flatMap((row) => (row.act.do === 'wait' ? [row.act.wait] : []));

describe('an order that waits', () => {
  // Catches: another candle, side, part or account saved than the row and the sentence say.
  it('saves the sentence with what it means', () => {
    const typed = 'if btc closes the hour below 44k, close half';
    const [row, ...more] = ask(typed).rows;
    expect(more).toEqual([]);
    expect(row!.label).toBe('When Bitcoin closes an hour below 44,000.00: Close half of your Bitcoin long');
    expect(waiting(typed)).toEqual([
      {
        symbol: 'BTC-PERP',
        direction: 'below',
        targetPrice: '44000',
        wait: {
          sentence: typed,
          frame: '1h',
          plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
          owner: OWNER,
          held: '0.25',
        },
      },
    ]);
    expect(waiting('if btc hits 55k move my stop to 54k')).toMatchObject([
      { direction: 'above', wait: { frame: null, plan: { do: 'stop', side: 'long', price: '54000' } } },
    ]);
    expect(waiting('if btc falls to 44k, buy eth $50 at 1900')).toMatchObject([
      { symbol: 'BTC-PERP', wait: { plan: { do: 'order', symbol: 'ETH-PERP', side: 'buy', value: '50', price: '1900' }, held: null } },
    ]);
  });

  // Catches: a candle, an account or a size chosen for the person in silence.
  it('asks for what the sentence leaves open', () => {
    const open = ask('if btc closes below 44k, close half');
    expect([open.choose, open.note]).toEqual([
      true,
      'Which candle decides? Choose one. When it happens you are asked, and nothing is sent by itself.',
    ]);
    expect(waiting('if btc closes below 44k, close half').map((one) => one.wait.frame)).toEqual(['1h', '4h', '1d']);
    expect(ask('if btc hits 44k, buy 5 eth').choose).toBe(true);
    for (const half of [
      'if',
      'if btc',
      'if btc closes',
      'if btc closes the hour below 44k',
      'if btc hits 44k, buy eth',
      'if btc hits 44k, move my stop',
    ]) {
      const { rows } = ask(half);
      expect([half, rows.every((row) => row.act.do === 'type')]).toEqual([half, true]);
    }
  });

  // Catches: a wait that is already over, one for a position that is not there, and a stop on the wrong side of the price it waits for.
  it.each([
    ['if btc rises to 44k, close half', 'already happened'],
    ['if btc hits 50000, close half', 'already happened'],
    ['if purr hits 1, buy purr $20', 'no futures market'],
    ['if btc hits 44k, move my stop to 45k', 'would be about 44,000.00 then'],
    ['if btc doubles, close half', 'doubles'],
  ])('%s: %s', (typed, words) => {
    expect(waiting(typed)).toEqual([]);
    expect(ask(typed).note).toContain(words);
  });

  // Catches: a price read off the last trade while the server watches the mark, so that the order asks the moment it is set.
  it('reads the price it watches, which is the mark', () => {
    const markets = MARKETS.map((one) => (one.symbol === 'BTC-PERP' ? { ...one, last: '50000', mark: '49970' } : one));
    expect(waiting('if btc hits 49980, close half', { markets })).toMatchObject([{ direction: 'above', targetPrice: '49980' }]);
    expect(ask('if btc falls to 49980, close half', { markets })).toMatchObject({ rows: [], note: expect.stringContaining('49,970.00') });
  });

  it('needs a person who is signed in, and a position to close', () => {
    expect(ask('if btc hits 44k, buy btc $50', { signedIn: false })).toMatchObject({ rows: [], note: 'Sign in to let an order wait.' });
    expect(ask('if btc hits 44k, close half', { account: { ...ACCOUNT, positions: [] } })).toMatchObject({
      rows: [],
      note: 'You have no open Bitcoin position.',
    });
  });
});
