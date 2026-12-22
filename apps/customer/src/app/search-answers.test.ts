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
const ACCOUNT: OwnAccount = {
  connected: true,
  hidden: false,
  positions: [position('BTC-PERP', 'long', '0.25'), position('ETH-PERP', 'short', '3')],
  orders: [order('1', 'ETH-PERP', 'buy'), order('2', 'ETH-PERP', 'sell', { reduceOnly: true }), order('3', 'BTC-PERP', 'buy')],
  spotFree: (coin) => (coin === 'PURR' ? '1200' : '0'),
};

function ask(typed: string, over: Partial<AnswerWorld> = {}) {
  const read = readAsk(typed, COINS);
  if (!read) throw new Error(`"${typed}" was read as a plain search`);
  return answerAsk(read, {
    markets: MARKETS,
    account: ACCOUNT,
    onFutures: true,
    spotForm: false,
    typed,
    top: ['BTC', 'ETH'],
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
      { kind: 'order', symbol: 'ETH-PERP', side: 'buy', reduceOnly: false, value: '25' },
      { kind: 'order', symbol: 'ETH-PERP', side: 'buy', reduceOnly: false, size: '25' },
    ]);
  });

  it('needs no choice once dollars, coins or a limit price are named', () => {
    expect(ask('buy $25 of eth').choose).toBe(false);
    expect(handed('buy 2 coins of eth at 1900')).toEqual([
      { kind: 'order', symbol: 'ETH-PERP', side: 'buy', reduceOnly: false, size: '2', price: '1900' },
    ]);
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

  // Catches: "sell half" or "close" sending more than is held, or opening the other side.
  it('closes only what is held, and only ever shrinks it', () => {
    expect(handed('sell half my btc')).toEqual([{ kind: 'order', symbol: 'BTC-PERP', side: 'sell', size: '0.125', reduceOnly: true }]);
    expect(handed('close btc')).toEqual([{ kind: 'order', symbol: 'BTC-PERP', side: 'sell', size: '0.25', reduceOnly: true }]);
    expect(handed('close half my eth')).toEqual([{ kind: 'order', symbol: 'ETH-PERP', side: 'buy', size: '1.5', reduceOnly: true }]);
    const every = ask('close');
    expect(every.choose).toBe(true);
    expect(every.rows.map((row) => row.label)).toEqual(['Close your Bitcoin long', 'Close your Ethereum short']);
  });

  it('hands over exactly the orders it named, and says when one protects a position', () => {
    const { rows } = ask('cancel my eth orders');
    expect(rows[0]).toMatchObject({ label: 'Cancel your 2 Ethereum orders', hint: '1 of them protects a position' });
    expect(handed('cancel my eth orders')[0]).toEqual({ kind: 'cancel', name: 'ETH', ids: ['c1', 'c2'] });
    expect(handed('cancel eth buy orders')).toEqual([{ kind: 'cancel', name: 'ETH', ids: ['c1'] }]);
  });

  it('knows which way an alert has to cross, and says when the price is already there', () => {
    expect(handed('tell me when btc hits 60000')).toEqual([{ kind: 'alert', symbol: 'BTC-PERP', price: '60000', crosses: 'above' }]);
    expect(handed('tell me when btc hits 40000')).toEqual([{ kind: 'alert', symbol: 'BTC-PERP', price: '40000', crosses: 'below' }]);
    expect(ask('alert me when btc is above 40000').rows[0]!.hint).toContain('already above it');
  });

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
  ])('offers no order for "%s" and names what it could not read', (typed, named) => {
    expect(handed(typed)).toEqual([]);
    expect(ask(typed).note).toContain(named);
    expect(ask(typed).rows.every((row) => row.act.do === 'type')).toBe(true);
  });

  it('puts a slip of the finger right in the same sentence', () => {
    expect(ask('buy bitcon $50').rows[0]!.act).toEqual({ do: 'type', text: 'buy btc $50' });
  });

  it('says plainly when there is nothing to act on', () => {
    const empty = { account: { ...ACCOUNT, positions: [], orders: [] } };
    expect(ask('close btc', empty).note).toBe('You have no open Bitcoin position.');
    expect(ask('cancel my eth orders', empty).note).toBe('You have no open Ethereum orders.');
    expect(ask('close btc', { account: { ...ACCOUNT, positions: null } }).note).toBe('Reading your positions.');
    expect(ask('close btc', { account: { ...ACCOUNT, connected: false, positions: null } }).note).toContain('Connect your trading wallet');
  });

  it('gives no estimate when no price is known, and keeps hidden balances hidden', () => {
    const unpriced = { markets: MARKETS.map((one) => ({ ...one, last: null })) };
    expect(ask('buy $25 of eth', unpriced).rows[0]!.hint).toContain('no price to estimate with');
    const hidden = { account: { ...ACCOUNT, hidden: true } };
    expect(ask('close btc', hidden).rows[0]!.hint).not.toContain('0.25');
    expect(ask('cancel my eth orders', hidden).rows[1]!.label).not.toContain('1.5');
  });
});
