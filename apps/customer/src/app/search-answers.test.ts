import { describe, expect, it } from 'vitest';
import type { ProtectionView, VenueOrder, VenuePosition } from '../features/trade/venue-api';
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
  step: { tickSize: '0.01' },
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
  const read = readAsk(typed, COINS, over.saved);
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

  // Catches: “close btc short” that offers to close a long, or a stop put on it.
  it.each([
    ['close btc short', 'You have no Bitcoin short. Your Bitcoin position is a long.'],
    ['close half my eth long', 'You have no Ethereum long. Your Ethereum position is a short.'],
    ['stop btc short 45000', 'You have no Bitcoin short. Your Bitcoin position is a long.'],
    ['protect my long eth', 'You have no Ethereum long. Your Ethereum position is a short.'],
    ['if btc hits 44k, close my btc short', 'You have no Bitcoin short. Your Bitcoin position is a long.'],
  ])('offers nothing for "%s", because the other side is held, and says so', (typed, note) => {
    expect(ask(typed)).toMatchObject({ rows: [], note });
  });

  it('offers only the side that was named, when it is held', () => {
    const account = { ...ACCOUNT, positions: [...ACCOUNT.positions!, position('BTC-PERP', 'short', '1')] };
    expect(handed('close btc short', { account })).toEqual([{ kind: 'close', symbol: 'BTC-PERP', side: 'short', percent: 100 }]);
    expect(handed('close my eth short')).toEqual([{ kind: 'close', symbol: 'ETH-PERP', side: 'short', percent: 100 }]);
    expect(handed('close all short positions')).toEqual([{ kind: 'close', symbol: 'ETH-PERP', side: 'short', percent: 100 }]);
    expect(handed('protect my long')).toEqual([{ kind: 'stop', symbol: 'BTC-PERP', side: 'long' }]);
    expect(ask('close my long', { account: { ...ACCOUNT, positions: [position('ETH-PERP', 'short', '3')] } })).toMatchObject({
      rows: [],
      note: 'You have no open long.',
    });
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

  // Catches: “stop eth 20”, meant as 20 away, that opens a stop at a price of 20 without a question.
  it.each([
    [
      'stop eth 20',
      { ETH: ['long', '2000', '2100'] },
      [
        ['20', '20 as the price'],
        ['1980', '20 from the entry'],
      ],
    ],
    // The price is past that distance from the entry already, so the distance starts at the price.
    [
      'stop eth 20',
      { ETH: ['long', '2000', '1970'] },
      [
        ['20', '20 as the price'],
        ['1950', '20 from the price now'],
      ],
    ],
    ['stop eth 20', { ETH: ['short', '2000', '2050'] }, [['2070', '20 from the price now']]],
    [
      'stop eth 9000',
      { ETH: ['short', '2000', '2050'] },
      [
        ['9000', '9,000 as the price'],
        ['11000', '9,000 from the entry'],
      ],
    ],
    // Near the price it can only be one, and with a coin of its own the others stay out of it.
    ['stop eth 1500', { ETH: ['long', '2000', '1950'], BTC: ['long', '50000', '50000'] }, [['1500', null]]],
  ] as const)('asks whether the figure in “%s” is a price or a distance', (typed, held, expected) => {
    const positions = Object.entries(held).map(([coin, [side, entryPrice, markPrice]]) => ({
      ...position(`${coin}-PERP`, side, '2'),
      entryPrice,
      markPrice,
    }));
    const { rows, choose, note } = ask(typed, { account: { ...ACCOUNT, positions } });
    const asked = expected.some(([, words]) => words !== null);
    expect([choose, note?.startsWith('Is ') ?? false]).toEqual([asked, asked]);
    expect(rows.map(({ act, hint }) => [act.do === 'desk' && act.ask.kind === 'stop' && act.ask.price, hint])).toEqual(
      expected.map(([price, words]) => [
        price,
        words === null ? expect.not.stringMatching(/as the price|from the/) : expect.stringContaining(words),
      ]),
    );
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

  // Catches: half of the dollar balance sold instead of half of the coin.
  it('sells from the spot balance where there is no futures market', () => {
    expect(handed('sell half my purr', { spotForm: true })).toEqual([
      { asset: 'PURR', symbol: 'PURR/USDC', side: 'sell', amount: '600', inCoin: true },
    ]);
  });

  // Catches: an amount in coins refused, or taken for all of the position or for a percent of it.
  it('closes an amount in coins, and never more than is held', () => {
    const btc = { kind: 'close', symbol: 'BTC-PERP', side: 'long' };
    for (const typed of ['close 0.1 btc', 'close 0.1 of my btc', 'close 0.1btc long'])
      expect(handed(typed)).toEqual([{ ...btc, size: '0.1' }]);
    const [row] = ask('close 0.1 btc').rows;
    expect([row!.label, row!.hint]).toEqual(['Close 0.1 of your Bitcoin long', 'sells 0.1 BTC at market, can only shrink it']);
    expect(ask('close 0.1009 btc').rows[0]!.label).toBe('Close 0.1 of your Bitcoin long');
    // The whole of it, and still an amount: the position may grow before the yes.
    expect(ask('close 0.25 btc').rows).toMatchObject([{ label: 'Close your Bitcoin long', act: { ask: { ...btc, size: '0.25' } } }]);
    expect(handed('close 0.3 btc')).toEqual([]);
    expect(ask('close 0.3 btc').note).toBe('Your Bitcoin long is 0.25, so it can’t close more than that.');
    expect(ask('close 0.3 btc', { account: { ...ACCOUNT, hidden: true } }).note).not.toContain('0.25');
    expect(handed('close 0.0001 btc')).toEqual([]);
    expect(handed('close 0.1 btc short')).toEqual([]);
  });

  // Catches: all of a position offered to close, now or once a price is there, where an amount of it was typed.
  it.each(['close 0.1 btc at 60000', 'close 0.1 btc when it hits 60000', 'if btc hits 60000, close 0.1 btc', 'close 0.1 btc orders'])(
    'offers nothing for "%s"',
    (typed) => {
      expect([handed(typed), waiting(typed)]).toEqual([[], []]);
      expect(ask(typed).note).toContain(typed.endsWith('orders') ? '“orders”' : 'takes a part, like half or 25%');
      expect(ask(typed).rows.map(({ act }) => act.do === 'type' && act.text)).toEqual(typed.endsWith('orders') ? ['close btc'] : []);
    },
  );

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

  const stopAt = (id: string, price: string, over: Partial<VenueOrder> = {}) =>
    order(id, 'BTC-PERP', 'sell', {
      ...over,
      reduceOnly: true,
      trigger: { price, source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
    });
  const placedHere = (id: string) => ({ venueClientOrderId: `c${id}`, actionKey: `key-${id}` }) as ProtectionView;

  // Catches: a stop offered as a new one while another rests, and "move my stop" suggested, or taken, when the old one can't be cancelled from here.
  it('moves the stops it can cancel and names them, and says so when it can’t', () => {
    const orders = [stopAt('7', '42000'), stopAt('8', '41000')];
    const account = { ...ACCOUNT, orders, exits: [placedHere('7'), placedHere('8')] };
    const typed = 'if btc hits 55k move my stop to 54k';
    const [row] = ask('stop btc 0.5', { account }).rows;
    expect(row!.label).toBe('Move the stop on your Bitcoin long to 0.5000');
    expect(row!.hint).toContain('your stops at 42,000.00, 41,000.00 go');
    // The same whether it waits, is typed as it is, or stands behind a word of one's own.
    expect(ask(typed, { account }).rows[0]!.label).toContain('Move the stop on your Bitcoin long to 54,000.00');
    const direct = ask('move my btc stop to 0.5', { account });
    expect(direct.rows.map(({ label }) => label)).toEqual(['Move the stop on your Bitcoin long to 0.5000']);
    expect(ask('guard', { account, saved: new Map([['guard', 'move my btc stop to 0.5']]) }).rows).toMatchObject(
      direct.rows.map(({ label, act }) => ({ label, act })),
    );
    const suggested = (over: OwnAccount) =>
      ask('if btc hits 55k', { account: over })
        .rows.map((one) => one.label)
        .join();
    expect(suggested(account)).toContain('move my stop to');

    const elsewhere = { ...account, exits: [placedHere('7')] };
    expect(waiting(typed, { account: elsewhere })).toEqual([]);
    for (const line of [typed, 'if btc hits 55k move my stop', 'stop btc 0.5'])
      expect(ask(line, { account: elsewhere })).toMatchObject({
        rows: [],
        note: expect.stringContaining('Your stop at 41,000.00 was not placed here'),
      });
    expect(suggested(elsewhere)).toContain('close half');
    expect(suggested(elsewhere)).not.toContain('move my stop');
    expect(ask(typed, { account: { ...account, exits: null } }).rows).toHaveLength(1);
    // One that the liquidation comes before closes nothing, so it keeps no other away and isn't said to go.
    const long = { ...position('BTC-PERP', 'long', '0.25'), liquidationPrice: { known: true as const, value: '0.4' } };
    const tooLate = { ...ACCOUNT, positions: [long], orders: [stopAt('9', '0.3', { remaining: '0' })], exits: [] };
    expect(ask('stop btc 0.5', { account: tooLate }).rows.map(({ label }) => label)).toEqual(['Put a stop on your Bitcoin long at 0.5000']);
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
