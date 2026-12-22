import { describe, expect, it } from 'vitest';
import type { VenueMarket, VenueOrder, VenuePosition } from '../features/trade/venue-api';
import { searchAnswerCopy } from './search-answer-copy';
import type { DeskAsk } from '../shared/desk-ask';
import { answerAsk, type AnswerWorld, type OwnAccount, type SpotDraft } from './search-answers';
import { nearestCoin, readAsk, readLine } from './search-ask';
import type { OrderWorld } from '../features/trade/screen/futures/asked-order';
import { ticketFigures } from '../features/trade/screen/futures/ticket-figures';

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
  const line = readLine(typed, COINS);
  if (!read || !line) throw new Error(`"${typed}" was read as a plain search`);
  return answerAsk(read, {
    markets: MARKETS,
    account: ACCOUNT,
    onFutures: true,
    spotForm: false,
    typed,
    line: { ...line, text: typed },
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
    const { rows, choose, note, about } = ask(typed);
    expect(choose).toBe(true);
    expect(note).toBe('Buy $25 of ETH or 25 ETH?');
    expect(about).toBe('ETH-PERP at market · You’re short 3 ETH');
    expect(rows.map(({ label, estimate, effect }) => [label, estimate, effect])).toEqual([
      ['Buy $25 of ETH', 'About 0.012 ETH', { text: 'Reduces your short to about 2.988 ETH', turns: false }],
      ['Buy 25 ETH', 'About $50,000.00', { text: 'Closes your short and opens a 22 ETH long', turns: true }],
    ]);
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
    const effect = (typed: string, over?: Partial<AnswerWorld>) => ask(typed, over).rows[0]!.effect;
    expect(effect('sell 1 coins btc')).toEqual({ text: 'Closes your long and opens a 0.75 BTC short', turns: true });
    expect(effect('buy 11 coins eth')).toEqual({ text: 'Closes your short and opens an 8 ETH long', turns: true });
    expect(effect('sell $50000 of btc')).toEqual({ text: 'Closes your long and opens a short of about 0.75 BTC', turns: true });
    expect(effect('sell 0.1 coins btc')).toEqual({ text: 'Reduces your long to 0.15 BTC', turns: false });
    expect(effect('buy 1 coins eth')).toEqual({ text: 'Reduces your short to 2 ETH', turns: false });
    expect(effect('buy 3 coins eth')).toEqual({ text: 'Closes your short', turns: false });
    expect(effect('sell 1 coins eth')).toEqual({ text: 'Raises your short to 4 ETH', turns: false });
    expect(effect('buy 1 coins eth', { account: { ...ACCOUNT, positions: [] } })).toEqual({ text: 'Opens a long', turns: false });
  });

  // Catches: "Opens a long" said of a position nobody has read yet, or a hidden size told by the words beside the order; both are strings a type accepts.
  it('says nothing about a position it has not read or that you hid', () => {
    for (const account of [
      { ...ACCOUNT, positions: null },
      { ...ACCOUNT, hidden: true },
    ]) {
      const { rows, about } = ask('buy 25 eth', { account });
      expect(rows.map((row) => row.effect)).toEqual([undefined, undefined]);
      expect(about).toBe('ETH-PERP at market');
    }
  });

  // Catches: spot and futures offered under the same words with nothing to tell them apart, once the shared line above them names one market.
  it('names the market in each row when the choices are not in one market', () => {
    const { rows, about } = ask('buy 25 eth', { spotForm: true });
    expect(about).toBe('You’re short 3 ETH');
    expect(rows.map((row) => row.hint)).toEqual([
      'Futures · ETH-PERP at market',
      'Futures · ETH-PERP at market',
      'Spot · ETH/USDC at market',
      'Spot · ETH/USDC at market',
    ]);
  });

  // Catches: a dollar amount below one step of the market shown as "About 0 ETH", which reads as an order that costs nothing.
  it('says when a dollar amount is under the smallest order', () => {
    expect(ask('buy $1 of eth').rows[0]).toMatchObject({ estimate: 'Under the smallest order' });
    expect(ask('buy $1 of eth').rows[0]!.effect).toBeUndefined();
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
    expect(handed('cancel eth buy orders')).toEqual([{ kind: 'cancel', name: 'ETH', ids: ['c1'] }]);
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
    expect(ask('buy $25 of eth', unpriced).rows[0]!.estimate).toBe('No price to estimate with');
    const hidden = { account: { ...ACCOUNT, hidden: true } };
    expect(ask('close btc', hidden).rows[0]!.hint).not.toContain('0.25');
    expect(ask('cancel my eth orders', hidden).rows[1]!.label).not.toContain('1.5');
  });
});

const BTC_PERP: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 400_000,
  tickSize: '1',
  lotSize: '0.001',
  minOrderNotional: '10',
  marginTiers: {
    known: true,
    value: [{ fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' }],
  },
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '50000' },
  funding: { known: false },
};
const quotes = { bid: '49999', ask: '50000' };
const ORDERS_WORLD: OrderWorld = {
  market: BTC_PERP,
  quotes,
  bound: { buy: '50250', sell: '49749' },
  equity: '10000',
  leverage: 10,
  leverageNow: 10,
  connected: true,
  stops: { held: 'none', reads: { orders: [], protections: [] } },
  figures: ticketFigures({
    market: BTC_PERP,
    quotes,
    builderFeeBps: '1',
    feeUnread: false,
    held: undefined,
    inUse: { leverageBps: 100_000, marginMode: 'isolated' },
    crossAvailable: null,
    free: '100000',
    reduceOnly: false,
  }),
};
const trade = (typed: string, over: Partial<AnswerWorld> = {}) =>
  ask(typed, { order: ORDERS_WORLD, account: { ...ACCOUNT, positions: [] }, ...over });
const typedBy = (typed: string, over?: Partial<AnswerWorld>) =>
  trade(typed, over).rows.map((row) => (row.act.do === 'type' ? row.act.text : row.act.do));

describe('a whole trade in one line', () => {
  // Catches: a stop or a target shown in the box and left out of what the desk is handed, so the order goes without it.
  it('shows what it means in money and hands the desk all of it', () => {
    const { rows, note, choose } = trade('long btc risk $200 stop 49000 target 2r');
    expect({ note, choose, rows: rows.length }).toEqual({ note: null, choose: false, rows: 1 });
    const [row] = rows;
    if (row?.act.do !== 'desk' || row.act.ask.kind !== 'order') throw new Error('no order');
    const { target, ...asked } = row.act.ask;
    expect(asked).toEqual({ kind: 'order', symbol: 'BTC-PERP', side: 'buy', risk: '200', stop: '49000' });
    expect(Number(target)).toBeGreaterThan(52_000);
    expect(row.label).toMatch(/^Long 0\.\d+ BTC$/);
    const fact = (key: string) => row.trade?.facts.find((one) => one.key === key);
    expect(fact('entry')?.value).toBe('50,000');
    expect(fact('stop')).toMatchObject({ label: 'Loss at stop, est.', trend: 'loss' });
    expect(fact('target')).toMatchObject({ label: 'Gain at target, est.', trend: 'gain' });
    expect(row.trade?.rule?.target?.label).toMatch(/^Target [\d,]+ 2R$/);
    expect(row.trade?.lines.join(' ')).toContain('At most $');
  });

  // Catches: the loss at the new stop read as the most the whole position can lose, when what was held before the add has no stop; every word is a valid string.
  it('says an add covers this order only, and how much of the whole position then has a stop', () => {
    const held = { symbol: 'BTC-PERP', side: 'long', size: '0.4' } as const;
    const adding = (typed: string, reads: OrderWorld['stops']['reads']) =>
      trade(typed, { order: { ...ORDERS_WORLD, stops: { held, reads } } }).rows[0]?.trade?.lines ?? [];
    const read = { orders: [], protections: [] };
    expect(adding('long btc 0.1 stop 49000', read)).toContain('This order only. After it fills, 0.1 of 0.5 BTC has a stop.');
    expect(adding('long btc 0.1 target 55000', read)).toContain('After it fills, 0 of 0.5 BTC has a stop.');
    expect(adding('long btc 0.1 stop 49000', { ...read, protections: null })).toContain(
      'This order only. How much of the whole position has a stop isn’t known.',
    );
    expect(trade('long btc 0.1 stop 49000').rows[0]?.trade?.lines.join(' ')).not.toContain('This order only');
  });

  // Catches: a hidden balance read from the loss, the gain or the largest size in the box.
  it('keeps the money hidden when balances are hidden', () => {
    const [row] = trade('long btc risk 1% stop 49000', { account: { ...ACCOUNT, positions: [], hidden: true } }).rows;
    expect(row?.label).toBe('Long •••• BTC');
    expect(JSON.stringify([row?.value, row?.trade?.facts[1], row?.trade?.lines])).not.toMatch(/\$1?\d\d/);
  });

  // Catches: a correction that rewrites another part of the line, or one that sends instead of editing.
  it.each([
    ['long btc risk $200 stop 51000 target 2r', 'A long’s stop goes below', /^long btc risk \$200 stop 49\d\d\d target 2r$/],
    ['long btc risk $200 stop 49990', 'Fees would take over half your risk', /^long btc risk \$200 stop 49\d\d\d$/],
    ['short btc $5', 'The smallest order here is', /^short btc \$\d+(\.\d+)?$/],
    ['long btc risk $200 stop 49000 90x', 'allows up to 40×', /^long btc risk \$200 stop 49000 40x$/],
  ])('refuses "%s", says why, and one press writes the number that works', (typed, why, mended) => {
    const { note, rows } = trade(typed);
    expect(note).toContain(why);
    expect(handed(typed, { order: ORDERS_WORLD })).toEqual([]);
    expect(rows).toHaveLength(1);
    const [text] = typedBy(typed);
    expect(text).toMatch(mended);
    expect(trade(text ?? '').rows[0]?.act.do).toBe('desk');
  });

  // Catches: a stop chosen for the person when a risk names none.
  it('asks where the stop goes, and choosing one only writes it', () => {
    for (const typed of ['long btc risk $200', 'long btc risk $200 stop']) {
      const { note, choose } = trade(typed);
      expect({ note, choose }).toEqual({ note: 'Where should the stop go?', choose: true });
      expect(typedBy(typed)).toHaveLength(3);
      for (const text of typedBy(typed)) expect(text).toMatch(/^long btc risk \$200 stop \d+$/);
    }
  });

  // Catches: a word nobody understood dropped, and an order offered from the rest; or a word half typed called wrong at every key.
  it('names the word it cannot place and offers no order', () => {
    expect(trade('long btc risk 200 stpo 49000')).toMatchObject({ rows: [], note: '“stpo” isn’t recognised. Nothing filled in.' });
    expect(trade('long btc risk 200 stop 49000 tar')).toMatchObject({ rows: [], note: null });
    expect(trade('long btc risk 200 stop 49000', { order: null })).toMatchObject({ rows: [], note: 'Reading the price.' });
  });

  // Catches: an order for later sent now.
  it('never acts now on an “if”, and offers an alert at its price', () => {
    const { note, rows } = trade('if btc breaks 51000 long risk $200 stop 50500');
    expect(note).toBe('This desk can’t wait for a price.');
    expect(rows.map((row) => row.act)).toMatchObject([{ do: 'desk', ask: { kind: 'alert', symbol: 'BTC-PERP', price: '51000' } }]);
  });
});

describe('several steps on what is held', () => {
  const at = (symbol: string, side: 'long' | 'short', over: Partial<VenuePosition>) => ({ ...position(symbol, side, '2'), ...over });
  const positions = [
    at('BTC-PERP', 'long', { entryPrice: '48000', markPrice: '50000', unrealisedPnl: '4000' }),
    at('ETH-PERP', 'short', { entryPrice: '1900', markPrice: '2000', unrealisedPnl: '-200' }),
  ];
  const account = { ...ACCOUNT, positions };

  // Catches: one of two steps lost on the way to the desk, or a stop at entry that would fire at once.
  it('hands every step over for the one position, and refuses a stop the price has passed', () => {
    const stop = { do: 'stop', at: 'entry' } as const;
    expect(handed('btc half off, stop to entry', { account })).toEqual([
      { kind: 'steps', symbol: 'BTC-PERP', side: 'long', steps: [{ do: 'close', percent: 50 }, stop] },
    ]);
    expect(ask('eth to breakeven', { account })).toMatchObject({
      rows: [],
      note: expect.stringContaining('A stop on a short goes above it'),
    });
    expect(ask('flip purr', { account }).note).toBe('You have no open PURR position.');
  });

  // Catches: the market that was to stay open closed with the others, because its name was not held or not understood.
  it('closes all but what is named, and nothing when a name is not held', () => {
    const three = { account: { ...account, positions: [...positions, at('SOL-PERP', 'long', {})] } };
    const markets = [...MARKETS, market('SOL', 'Solana', '100')];
    expect(handed('close everything except btc', { ...three, markets })).toEqual([{ kind: 'close-all', keep: ['BTC-PERP'] }]);
    expect(handed('close everything', { account })).toEqual([{ kind: 'close-all', keep: [] }]);
    expect(handed('close everything except btc', { account })).toEqual([{ kind: 'close-all', keep: ['BTC-PERP'] }]);
    expect(handed('close shorts', { account })).toEqual([{ kind: 'close-all', keep: [], only: 'shorts' }]);
    expect(ask('close shorts', { account }).rows[0]?.label).toBe('Close your 1 short');
    expect(ask('close everything except purr', { account })).toMatchObject({
      rows: [],
      note: expect.stringContaining('Nothing is closed'),
    });
    expect(ask('close everything except pancakes', { account }).rows).toEqual([]);
  });
});
