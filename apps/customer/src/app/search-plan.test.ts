import { isPersonalText } from '@intafaced/contracts/personal-text';
import { english } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import type { TradeFacts, VenueMarket, VenueOrder, VenuePosition } from '../features/trade/plain';
import type { DeskAsk } from '../shared/desk-ask';
import { searchAnswerCopy } from './search-answer-copy';
import { answerAsk, type AnswerWorld } from './search-answers';
import { nearestCoin, readAsk } from './search-ask';

const COINS = new Map(
  Object.entries({
    btc: 'BTC',
    bitcoin: 'BTC',
    'btc-perp': 'BTC',
    eth: 'ETH',
    ethereum: 'ETH',
    sol: 'SOL',
    doge: 'DOGE',
    ton: 'TON',
    gold: 'GOLD',
    'xyz:gold-perp': 'GOLD',
  }),
);
const known = <T>(value: T) => ({ known: true, value }) as const;
const market = (symbol: string, coin: string, last: string) => ({
  symbol,
  name: symbol,
  coin,
  coinName: { BTC: 'Bitcoin', ETH: 'Ethereum' }[coin] ?? coin,
  perp: true,
  last,
  lot: '0.001',
  desk: `/trade/futures/${symbol}`,
});
const MARKETS = [
  market('BTC-PERP', 'BTC', '45000'),
  market('ETH-PERP', 'ETH', '2000'),
  market('SOL-PERP', 'SOL', '90'),
  market('xyz:GOLD-PERP', 'GOLD', '4000'),
  market('flx:GOLD-PERP', 'GOLD', '4001'),
];
const FACTS: TradeFacts = {
  market: {
    symbol: 'BTC-PERP',
    kind: 'perpetual',
    tickSize: '1',
    lotSize: '0.001',
    minOrderNotional: '10',
    mark: known('45000'),
    makerFeeBps: known('1.5'),
    takerFeeBps: known('4.5'),
    maxLeverageBps: 400_000,
    maintenanceMarginRate: known('0.01'),
  } as VenueMarket,
  builderBps: '1',
  feesUnread: false,
  margin: { inUse: { leverageBps: 100_000, marginMode: 'isolated' }, held: undefined, crossAvailable: null },
  book: { bid: '44999', ask: '45000' },
  slippageCapBps: '50',
};
const position = (symbol: string, side: 'long' | 'short', size: string, entryPrice: string, markPrice: string) =>
  ({
    symbol,
    side,
    size,
    entryPrice,
    markPrice,
    unrealisedPnl: '0',
    marginMode: 'cross',
    margin: '1',
    leverageBps: 100_000,
    liquidationPrice: { known: false },
  }) as VenuePosition;
const LONG_BTC = position('BTC-PERP', 'long', '0.25', '43000', '45000');
const SHORT_ETH = position('ETH-PERP', 'short', '3', '2100', '2000');
const LONG_SOL = position('SOL-PERP', 'long', '10', '95', '90');
const STOP_ON_BTC = {
  symbol: 'BTC-PERP',
  side: 'sell',
  reduceOnly: true,
  status: 'open',
  remaining: '0.25',
  venueClientOrderId: '0x01',
  trigger: { role: 'stop_loss', price: '42000', source: 'mark', state: 'waiting' },
} as Partial<VenueOrder> as VenueOrder;

const SAVED = new Map([
  ['scalp', 'long btc risk $200 stop 2% target 2r'],
  ['dip', 'long btc risk $200 stop 44200'],
  ['half', 'btc half off'],
  ['swing', 'btc long 44900, sl 44100, tp 47100'],
  ['plain', 'long btc 500 stop 44200'],
]);
function ask(typed: string, positions: readonly VenuePosition[] = [], over: Partial<AnswerWorld> = {}) {
  const read = readAsk(typed, COINS, SAVED);
  if (!read || read.verb === 'risk') throw new Error(`"${typed}" was not read as something to do`);
  return answerAsk(read, {
    markets: MARKETS,
    account: { connected: true, owner: '0x1', hidden: false, positions, orders: [], spotFree: null },
    onFutures: true,
    spotForm: false,
    signedIn: true,
    typed,
    top: ['BTC', 'ETH'],
    here: null,
    near: (word) => nearestCoin(word, COINS),
    facts: () => FACTS,
    saved: SAVED,
    t: searchAnswerCopy.forLocale('en').t,
    ...over,
  });
}
const handed = (typed: string, positions?: readonly VenuePosition[], over?: Partial<AnswerWorld>) =>
  ask(typed, positions, over).rows.flatMap<DeskAsk>((row) => (row.act.do === 'desk' ? [row.act.ask] : []));

const order = (over: object) => ({ kind: 'order', symbol: 'BTC-PERP', side: 'buy', ...over });
const price = (text: string) => ({ unit: 'price', text });

describe('a whole trade typed in one line', () => {
  // Catches: a stop, a target, a risk or a price that is lost or changes places between the line and the desk.
  it.each([
    ['long btc risk $200 stop 44200 target 2r', { risk: '200', stop: price('44200'), target: { unit: 'r', text: '2' } }],
    ['Long BTC, risk 200, SL 44,200, TP 47100', { risk: '200', stop: price('44200'), target: price('47100') }],
    ['risk $200 long btc stop loss at 44200 2r', { risk: '200', stop: price('44200'), target: { unit: 'r', text: '2' } }],
    ['long btc $200 risk stop 44.2k take profit 5%', { risk: '200', stop: price('44200'), target: { unit: 'percent', text: '5' } }],
    ['buy $500 of btc stop 44200', { value: '500', stop: price('44200') }],
    ['buy 0.5 btc at 44900 stop 44200 target 47000', { size: '0.5', price: '44900', stop: price('44200'), target: price('47000') }],
    ['long btc risk 200 44900 stop 44200', { risk: '200', price: '44900', stop: price('44200') }],
    ['short btc risk $200 stop 46000 target 2r', { side: 'sell', risk: '200', stop: price('46000'), target: { unit: 'r', text: '2' } }],
    ['BTC long 45200, SL 44100, TP 47100 risk $200', { risk: '200', price: '45200', stop: price('44100'), target: price('47100') }],
    [
      'BTC/USDT LONG\nEntry: 44900\nSL: 44100\nTP: 47100\nrisk $200',
      { risk: '200', price: '44900', stop: price('44100'), target: price('47100') },
    ],
  ])('%s', (typed, meant) => {
    expect(handed(typed)).toEqual([order(meant)]);
    expect(ask(typed).choose).toBe(false);
  });

  // Catches: the same trade in the words people use for it, turned away, or read with one of its parts changed.
  it.each([
    ['long bitcoin risk 2 dollars with a stop at 44200', { risk: '2', stop: price('44200') }],
    ['stop 44200 risk $2 long btc', { risk: '2', stop: price('44200') }],
    ['limit long btc 45000 risk $2 stop 44000', { risk: '2', price: '45000', stop: price('44000') }],
    ['long btc risk $2 stop $500 below', { risk: '2', stop: price('44500') }],
    ['long btc risk $2 stop 500 dollars under my entry target 2r', { risk: '2', stop: price('44500'), target: { unit: 'r', text: '2' } }],
    ['short btc risk $2 stop $500 above', { side: 'sell', risk: '2', stop: price('45499') }],
    ['long btc risk $2 stop 2% below', { risk: '2', stop: { unit: 'percent', text: '2' } }],
  ])('%s', (typed, meant) => {
    expect(handed(typed)).toEqual([order(meant)]);
    expect(ask(typed).choose).toBe(false);
  });

  it('go long on ethereum, risk 2 bucks, stop loss at 1450, take profit at 1700', () => {
    const market = { ...FACTS.market, symbol: 'ETH-PERP', tickSize: '0.1', mark: known('1500') };
    const facts = () => ({ ...FACTS, market, book: { bid: '1499.9', ask: '1500' } });
    expect(handed('go long on ethereum, risk 2 bucks, stop loss at 1450, take profit at 1700', [], { facts })).toEqual([
      order({ symbol: 'ETH-PERP', risk: '2', stop: price('1450'), target: price('1700') }),
    ]);
  });

  // Catches: “stop 44,200 below” taken as a price or as a distance without asking, or a limit order that buys at the market.
  it('asks about a distance that can be a price, and about a limit order without its price', () => {
    const unclear = ask('long btc risk $200 stop 44200 below');
    expect(unclear).toMatchObject({ choose: true, note: expect.stringContaining('how far') });
    expect(ask('limit long btc risk $2 stop 44000')).toMatchObject({ rows: [], note: expect.any(String) });
    expect(ask('long gold risk $200 stop $50 below')).toMatchObject({ rows: [], note: expect.stringContaining('a price or a percent') });
  });

  // Catches: a row that says something else than the ticket will send, or leaves out what the stop costs.
  it('says the size, the stop with what it can lose, and the target with what it makes', () => {
    const [row] = ask('long btc risk $200 stop 44200 target 2r').rows;
    expect(row!.label).toBe('Long 0.186 BTC at about 45,000.00');
    expect(row!.hint).toMatch(/^stop 44,200\.00, loses \$199\.\d\d at most · target 46,7\d\d\.00, makes about \$3\d\d\.\d\d$/);
  });

  // Catches: a pasted signal with no size that gets one invented, or that loses its stop on the way to the ticket.
  it('opens a pasted signal without a size with everything else filled in, and asks for the size', () => {
    const { rows, note } = ask('BTC long 45200, SL 44100, TP 47100');
    expect(rows[0]!.act).toMatchObject({ ask: order({ price: '45200', stop: price('44100'), target: price('47100') }) });
    expect(rows[1]!.act).toEqual({ do: 'type', text: 'BTC long 45200, SL 44100, TP 47100 risk $' });
    expect(note).toContain('no size yet');
  });

  // Catches: any one word that found no place, and still an order to press.
  it.each([
    'long btc risk $200 stop 44200 target 2r tomorrow',
    'long btc risk 1% stop 44200',
    'don’t long btc risk $200 stop 44200',
    'no long btc risk $200 stop 44200',
    'long btc not eth risk $200 stop 44200',
    'stop 44200 risk $200 long btc not now',
    'long btc risk $200 stop $500 above',
    'limit long btc at market risk $200 stop 44200',
    'long btc 10x risk $200 stop 44200',
    'long btc risk $200 stop 44200 stop 43000',
    'BTC long 45200 SL 44100 TP1 47000 TP2 48000 risk $200',
    'long btc eth risk $200 stop 44200',
    'long btc risk $200 $500 stop 44200',
    'long btc risk $200 stop to entry',
    'long btc spot risk $200 stop 44200',
    'long btc risk $200 stop 44,20',
    'btc half off, stop to entry, eth',
    'btc half off tomorrow, stop to entry',
    'close everything except btc and pancakes',
    'flip eth 0.5',
    'scalp tomorrow',
  ])('offers nothing to press for "%s"', (typed) => expect(handed(typed, [LONG_BTC, SHORT_ETH])).toEqual([]));

  // Catches: a half-typed line that acts on the half that is there.
  it.each([
    'long btc risk',
    'long btc risk $200',
    'long btc risk $200 stop',
    'long btc risk $200 stop 44200 target',
    'long risk $200 stop 44200',
  ])('waits for the rest of "%s"', (typed) => {
    expect(handed(typed)).toEqual([]);
    expect(ask(typed).note).toBeTruthy();
  });

  // Catches: a refusal that leaves the trader guessing which stop would be taken.
  it('refuses a stop that can’t work in one line with a price that can, and offers that line', () => {
    const wrong = ask('long btc risk $200 stop 46000');
    expect(wrong.note).toMatch(/^A stop on a long goes below 45,000\.00\. The nearest that works is 44,9\d\d\.00\.$/);
    const close = ask('long btc risk $200 stop 44980');
    expect(close.note).toMatch(/more than 40% of the risk\. The nearest that works is 44,9\d\d\.00\.$/);
    for (const { rows } of [wrong, close]) {
      const [again] = rows;
      expect(again!.act.do).toBe('type');
      expect(handed((again!.act as { text: string }).text)).toHaveLength(1);
    }
  });

  // Catches: the price taken for an amount, or the other way round.
  it('asks when a number can be the entry or the amount', () => {
    const { rows, choose } = ask('long btc 45200 stop 44100 target 47100');
    expect(choose).toBe(true);
    expect(rows.flatMap((row) => (row.act.do === 'desk' ? [row.act.ask] : []))).toEqual([
      order({ price: '45200', stop: price('44100'), target: price('47100') }),
      order({ value: '45200', stop: price('44100'), target: price('47100') }),
    ]);
    expect(ask('long btc 500 stop 44100').rows.map((row) => row.key)).toEqual(['plan:BTC-PERP:dollars', 'plan:BTC-PERP:coins']);
  });

  // Catches: a bare number read as dollars, or as coins, without asking, because the other way is under the exchange's smallest order.
  it.each([
    ['short doge 13 stop 0.05205', 'dollars', ['13 as dollars, about $12.97', '13 as DOGE, about $0.64'], 'short 13 doge stop 0.05205'],
    ['long sol 9 stop 57', 'coins', ['9 as dollars, about $9.00', '9 as SOL, about $522.00'], 'long sol $9 stop 57'],
    ['long sol 9 at 57.5 stop 57', 'coins', ['9 as dollars, about $9.00', '9 as SOL, about $517.50'], 'long sol $9 at 57.5 stop 57'],
    [
      'short doge 13.5 stop 0.05205',
      'dollars',
      ['13.5 as dollars, about $13.46', '13.5 as DOGE, about $0.67'],
      'short 13.5 doge stop 0.05205',
    ],
    // Near the price, the number can be the entry too, and its smallest order says nothing about that either.
    ['long ton 3 stop 2.8', 'entry', [null, '3 as dollars, about $3.00'], 'long ton $3 stop 2.8'],
  ])('asks what the number in “%s” is, with what each way comes to', (typed, works, reads, other) => {
    const small =
      (coin: string, last: string, tickSize: string, lotSize: string, bid = last) =>
      () => ({
        ...FACTS,
        market: { ...FACTS.market, symbol: `${coin}-PERP`, tickSize, lotSize, mark: known(last) },
        book: { bid, ask: last },
      });
    const facts = typed.includes('doge')
      ? small('DOGE', '0.0496', '0.00001', '1', '0.0495')
      : typed.includes('sol')
        ? small('SOL', '58', '0.01', '0.01')
        : small('TON', '3.1', '0.001', '0.1');
    const markets = [market('DOGE-PERP', 'DOGE', '0.0496'), market('SOL-PERP', 'SOL', '58'), market('TON-PERP', 'TON', '3.1')];
    const { rows, choose, note } = ask(typed, [], { facts, markets });
    expect([choose, note]).toEqual([true, expect.stringContaining('nothing is chosen for you')]);
    const [first, second, ...more] = rows.filter((row) => row.act.do !== 'type' || row.choice);
    expect(more).toEqual([]);
    expect([first, second].map((row) => row!.hint.split(' · ').find((part) => part.includes(' as ')) ?? null)).toEqual(reads);
    const [goes, tells] = works === 'coins' ? [second!, first!] : [first!, second!];
    expect(goes).toMatchObject({ key: expect.stringContaining(`:${works}`), act: { do: 'desk' } });
    // The other one is a choice as well. It types the whole line in its own words, and that line says why it can't go.
    expect(tells).toMatchObject({ choice: true, act: { do: 'type', text: other } });
    expect(ask(other, [], { facts, markets })).toMatchObject({ rows: [], choose: false, note: expect.stringMatching(/smallest|steps/) });
  });

  it.each([
    ['short doge $300 stop 0.05205', { value: '300' }],
    ['short doge 300 usd stop 0.05205', { value: '300' }],
    ['short 300 doge stop 0.05205', { size: '300' }],
  ])('asks nothing about “%s”, which says it', (typed, size) => {
    const doge = { ...FACTS.market, symbol: 'DOGE-PERP', tickSize: '0.00001', lotSize: '1', mark: known('0.0496') };
    const facts = () => ({ ...FACTS, market: doge, book: { bid: '0.0495', ask: '0.0496' } });
    const markets = [market('DOGE-PERP', 'DOGE', '0.0496')];
    expect(ask(typed, [], { facts, markets }).choose).toBe(false);
    expect(handed(typed, [], { facts, markets })).toEqual([
      { kind: 'order', symbol: 'DOGE-PERP', side: 'sell', ...size, stop: price('0.05205') },
    ]);
  });

  // Catches: an entry above the price on a long, meant as “once it gets there”, that buys at once without a word about it.
  it.each([
    ['long btc entry 47000 risk $200 stop 44200', 'Long 0.186 BTC now, at about 45,000.00', 'below 47,000.00', 'buys'],
    ['long btc limit 47000 risk $200 stop 44200', 'Long 0.186 BTC now, at about 45,000.00', 'below 47,000.00', 'buys'],
    ['long btc risk $200 at 47000 stop 44200', 'Long 0.186 BTC now, at about 45,000.00', 'below 47,000.00', 'buys'],
    ['short btc entry 43000 risk $200 stop 46000', 'Short 0.186 BTC now, at about 44,999.00', 'above 43,000.00', 'sells'],
  ])('says that “%s” goes through now, and offers to tell when the price is there', (typed, label, already) => {
    const [row, tell] = ask(typed).rows;
    expect(row!.label.replace(/\d\.\d+ BTC/, '0.186 BTC')).toBe(label);
    expect(row!.hint).toContain(`the price is already ${already}, so it doesn’t wait for it`);
    expect(tell!.act).toEqual({ do: 'type', text: `tell me when btc hits ${already.includes('47') ? '47000' : '43000'}` });
    const at = ask(typed.replace('47000', '45000').replace('43000', '44999')).rows;
    expect([at[0]!.label, at.some((one) => one.act.do === 'type' && one.act.text.startsWith('tell me'))]).toEqual([
      expect.stringMatching(/ at 4\d,\d{3}\.00$/),
      false,
    ]);
  });

  it('says the price has passed the entry when a stop lies between the two', () => {
    expect(ask('long btc entry 47000 risk $200 stop 46000').note).toMatch(
      /^The price is already below 47,000\.00, so this would buy now\. A stop on a long goes below 45,000\.00\. The nearest that works is 44,9\d\d\.00\.$/,
    );
  });

  // Catches: “stop 500”, meant as 500 away, sent as a stop at a price of 500 that never comes before the liquidation.
  it.each([
    ['long btc risk $200 stop 500', '500', '44500'],
    ['long btc risk $200 stop $900', '900', '44100'],
    // 20 dollars over 44,500 is less than the smallest order, so only the distance is left. It is asked all the same.
    ['long btc risk $20 stop 500', null, '44500'],
    ['short btc risk $200 stop 900 target 2r', null, '45899'],
    ['buy 0.5 btc at 44000 stop 700', '700', '43300'],
  ])('asks whether the stop in “%s” is a price or a distance', (typed, asPrice, asDistance) => {
    const { rows, choose, note } = ask(typed);
    expect(choose).toBe(true);
    expect(note).toContain('how far');
    const stops = rows.flatMap((row) => (row.act.do === 'desk' && row.act.ask.kind === 'order' ? [row.act.ask.stop] : []));
    expect(stops).toEqual([asPrice, asDistance].flatMap((text) => (text === null ? [] : [price(text)])));
  });

  // Catches: “tp 1000”, meant as 1,000 away, sent as a target at a price of 1,000 that is never reached.
  it.each([
    ['short btc risk $200 stop 46000 tp 1000', ['46000', '46000'], ['1000', '43999']],
    ['long btc risk $200 stop 44200 target 95000', ['44200', '44200'], ['95000', '140000']],
    // A target on a long can't be under it, so only the distance is left. It is asked all the same.
    ['long btc risk $200 stop 44200 target $1000', ['44200'], ['46000']],
    ['short btc at 46000 risk $200 stop 47000 tp 900', ['47000', '47000'], ['900', '45100']],
    // Both are read the same way: nobody writes one as a price and the other as a distance.
    ['short btc risk $200 stop 900 tp 1000', ['45899'], ['43999']],
  ])('asks whether the target in “%s” is a price or a distance', (typed, stops, targets) => {
    const { choose, note } = ask(typed);
    expect(choose).toBe(true);
    expect(note).toContain('how far');
    const asked = handed(typed).flatMap((one) => (one.kind === 'order' ? [one] : []));
    expect(asked.map((one) => one.stop)).toEqual(stops.map(price));
    expect(asked.map((one) => one.target)).toEqual(targets.map(price));
  });

  it('names the figures it asks about, and says how each row reads them', () => {
    const one = ask('short btc risk $200 stop 46000 tp 1000');
    expect(one.note).toBe('Is 1,000 the price of the target, or how far it goes from the entry? Choose one, nothing is chosen for you.');
    expect(one.rows.map((row) => row.hint.split(' · ').at(-1))).toEqual(['1,000 as the price', '1,000 from the entry']);
    const both = ask('long btc risk $200 stop 500 tp 100000');
    expect(both.note).toContain('Are 500 and 100,000 the prices of the stop and the target, or how far they go from the entry?');
    expect(both.rows.map((row) => row.hint.split(' · ').at(-1))).toEqual([
      '500 and 100,000 as the prices',
      '500 and 100,000 from the entry',
    ]);
    expect(ask('long btc risk $1 stop 44200 tp 1000').note).toContain('smallest order');
    expect(ask('short btc risk $200 stop 46000 tp 100000').note).toBe('A target on a short goes below 44,999.00.');
  });

  it('asks nothing about a target that is a price, and asks for one where a name stands for two markets', () => {
    expect(ask('short btc risk $200 stop 46000 tp 23000')).toMatchObject({ choose: false });
    expect(ask('long gold risk $200 stop 3900 tp 60')).toMatchObject({ rows: [], note: expect.stringContaining('how far') });
  });

  it('asks nothing about a stop that is far away and still a price', () => {
    expect(ask('long btc risk $200 stop 23000')).toMatchObject({ choose: false });
    expect(ask('long gold risk $200 stop 60')).toMatchObject({ rows: [], note: expect.stringContaining('how far') });
  });

  it('asks which market when a name stands for two', () => {
    for (const typed of ['long gold risk $200 stop 3900', 'buy gold $50']) {
      const { rows, choose, note } = ask(typed);
      expect([choose, note]).toEqual([true, 'More than one market has that name. Choose one, nothing is chosen for you.']);
      expect(rows.map((row) => (row.act.do === 'desk' && 'symbol' in row.act.ask ? row.act.ask.symbol : null))).toEqual([
        'xyz:GOLD-PERP',
        'flx:GOLD-PERP',
      ]);
    }
  });

  // Catches: a trader who thinks the new stop also covers what they already held.
  it('says what the whole position is afterwards, and what its stops cover', () => {
    const typed = 'long btc risk $200 stop 44200';
    expect(ask(typed, [LONG_BTC]).note).toBe(
      'You hold this already. After it, your whole Bitcoin long is 0.436 BTC. This stop covers the 0.186 BTC you add. The 0.25 BTC you had has no stop.',
    );
    const account = { connected: true, owner: '0x1', hidden: false, positions: [LONG_BTC], orders: [STOP_ON_BTC], spotFree: null };
    expect(ask(typed, [], { account }).note).toContain('The 0.25 BTC you had keeps its own stop.');
    expect(ask(typed, [], { account: { ...account, hidden: true } }).note).not.toMatch(/0\.\d/);
    const against = ask('short btc risk $200 stop 46000', [LONG_BTC]);
    expect(against.note).toContain('You hold a Bitcoin long');
    expect(against.rows.map((row) => row.act)).toEqual([
      { do: 'type', text: 'flip btc' },
      { do: 'type', text: 'close btc' },
    ]);
  });

  // Catches: “loses $0.87 at most” for a stop the exchange never gets to, because it closes the trade first and takes more.
  it('promises no loss at a stop that comes after the liquidation, also at the one that was there before', () => {
    const short = { ...position('SOL-PERP', 'short', '0.6', '57.89', '57.7'), marginMode: 'isolated', margin: '3.47' } as VenuePosition;
    const held = { ...short, liquidationPrice: known('60.639') };
    const stop = { ...STOP_ON_BTC, symbol: 'SOL-PERP', side: 'buy', remaining: '0.6' } as VenueOrder;
    const old = { ...stop, trigger: { ...stop.trigger!, price: '61.5' } } as VenueOrder;
    const market = { ...FACTS.market, symbol: 'SOL-PERP', tickSize: '0.001', lotSize: '0.01', mark: known('57.7') };
    const maintenanceMarginRate = known('0.05');
    const facts = (margin: TradeFacts['margin']) => () =>
      ({ ...FACTS, market: { ...market, maintenanceMarginRate }, book: { bid: '57.69', ask: '57.7' }, margin }) as TradeFacts;
    const account = { connected: true, owner: '0x1', hidden: false, positions: [held], orders: [old], spotFree: null };
    const over = { account, facts: facts({ inUse: held, held, crossAvailable: null }) };

    const late = ask('short sol 0.2 stop 61.9', [], over);
    expect(late.rows[0]!.hint).toMatch(/^stop 61\.90 comes too late: the liquidation is first, at about 60\.\d\d$/);
    expect(late.note).toContain('This stop comes too late to cover the 0.2 SOL you add.');
    expect(late.note).toContain('So does the stop on the 0.6 SOL you had.');
    expect(late.note).not.toContain('keeps its own stop');

    const good = ask('short sol 0.2 stop 60', [], over);
    expect(good.rows[0]!.hint).toMatch(/^stop 60\.00, loses \$0\.\d\d at most$/);
    expect(good.note).toContain(
      'This stop covers the 0.2 SOL you add. The stop on the 0.6 SOL you had comes too late: the liquidation is first.',
    );

    // Nobody knows where the liquidation is: the loss is what this stop costs, and not the most it can be.
    const unread = ask('short sol 0.2 stop 61.9', [], { facts: facts(null) });
    expect(unread.rows[0]!.hint).toMatch(/^stop 61\.90, loses about \$0\.\d\d there$/);
  });

  // Catches: figures worked out from a price or a fee that was never read.
  it('offers nothing before it can work the figures out', () => {
    const typed = 'long btc risk $200 stop 44200';
    expect(ask(typed, [], { facts: () => 'reading' })).toMatchObject({ rows: [], note: 'Reading the price and your fees.' });
    expect(ask(typed, [], { facts: () => null }).rows).toEqual([]);
    expect(ask(typed, [], { facts: () => ({ ...FACTS, builderBps: null }) }).rows).toEqual([]);
  });
});

describe('the ways out, typed', () => {
  const HELD = [LONG_BTC, SHORT_ETH, LONG_SOL];
  it.each<[string, DeskAsk]>([
    ['btc half off, stop to entry', { kind: 'breakeven', symbol: 'BTC-PERP', side: 'long', closes: 50 }],
    ['close half btc and move the stop to breakeven', { kind: 'breakeven', symbol: 'BTC-PERP', side: 'long', closes: 50 }],
    ['take 25% off btc, sl to be', { kind: 'breakeven', symbol: 'BTC-PERP', side: 'long', closes: 25 }],
    ['eth stop to entry', { kind: 'breakeven', symbol: 'ETH-PERP', side: 'short' }],
    ['move my stop on btc to entry', { kind: 'breakeven', symbol: 'BTC-PERP', side: 'long' }],
    ['btc half off', { kind: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 }],
    ['flip eth', { kind: 'flip', symbol: 'ETH-PERP', side: 'short' }],
    ['reverse my btc to short', { kind: 'flip', symbol: 'BTC-PERP', side: 'long' }],
    [
      'close everything except btc',
      {
        kind: 'close-many',
        keeps: 'Bitcoin',
        spares: ['BTC-PERP'],
        legs: [
          { symbol: 'ETH-PERP', side: 'short' },
          { symbol: 'SOL-PERP', side: 'long' },
        ],
      },
    ],
    [
      'flatten all but btc and eth',
      {
        kind: 'close-many',
        keeps: 'Bitcoin, Ethereum',
        spares: ['BTC-PERP', 'ETH-PERP'],
        legs: [{ symbol: 'SOL-PERP', side: 'long' }],
      },
    ],
  ])('%s', (typed, meant) => expect(handed(typed, HELD)).toEqual([meant]));

  // Catches: “close all” that leaves a position open, or one that also closes the side that wasn't named.
  it('close all is one review for every position, with each on its own behind it', () => {
    const legs = [
      { symbol: 'BTC-PERP', side: 'long' },
      { symbol: 'ETH-PERP', side: 'short' },
    ];
    const { rows, choose } = ask('close all', [LONG_BTC, SHORT_ETH]);
    expect(rows[0]).toMatchObject({
      label: 'Close all your 2 positions',
      act: { ask: { kind: 'close-many', keeps: null, spares: [], legs } },
    });
    expect(rows.slice(1).map((row) => row.act)).toMatchObject(legs.map((leg) => ({ ask: { kind: 'close', ...leg, percent: 100 } })));
    expect(choose).toBe(false);
    for (const typed of ['close', 'close my positions']) expect([typed, ask(typed, [LONG_BTC, SHORT_ETH]).choose]).toEqual([typed, true]);
    const longs = ask('close all long positions', [LONG_BTC, SHORT_ETH, LONG_SOL]);
    expect(longs.choose).toBe(true);
    expect(longs.rows.map((row) => row.key)).toEqual(['close:BTC-PERP:100', 'close:SOL-PERP:100']);
  });

  // Catches: a stop "at entry" that would sell at once, a flip to the side already held, and closing the one that had to stay.
  it('says why when there is nothing to do', () => {
    expect(ask('sol stop to entry', HELD)).toMatchObject({ rows: [], note: expect.stringContaining('is under its entry, 95.00') });
    expect(ask('flip btc to long', HELD)).toMatchObject({ rows: [], note: 'Your Bitcoin position is a long already.' });
    expect(ask('close everything except btc', [LONG_BTC])).toMatchObject({ rows: [], note: 'You have nothing open besides Bitcoin.' });
    expect(ask('flip btc', [SHORT_ETH]).note).toBe('You have no open Bitcoin position.');
  });

  // Catches: “nothing else is open” said while an order waits that opens a position again.
  it('says which orders still wait when there is nothing to close, and offers to cancel those', () => {
    const waits = (symbol: string, id: string, over: Partial<VenueOrder> = {}) =>
      ({
        symbol,
        side: 'buy',
        reduceOnly: false,
        status: 'open',
        remaining: '2',
        price: '85',
        venueClientOrderId: id,
        ...over,
      }) as VenueOrder;
    const orders = [waits('SOL-PERP', '0x0a'), waits('BTC-PERP', '0x0b'), waits('ETH-PERP', '0x0c', { reduceOnly: true })];
    const over = (positions: readonly VenuePosition[], read: readonly VenueOrder[] | null) => ({
      account: { connected: true, owner: '0x1', hidden: false, positions, orders: read, spotFree: null },
    });
    const kept = ask('close everything except btc', [], over([LONG_BTC], orders));
    expect(kept.note).toBe('You have nothing open besides Bitcoin. An order on SOL still waits, and can open a position.');
    expect(kept.choose).toBe(true);
    expect(kept.rows.map((row) => row.act)).toMatchObject([{ do: 'desk', ask: { kind: 'cancel', ids: ['0x0a'] } }]);
    const none = ask('close all', [], over([], orders));
    expect(none.note).toBe('You have no open positions. 2 orders on SOL, BTC still wait, and can open a position.');
    expect(none.rows).toHaveLength(2);
    expect(ask('close everything except btc', [], over([LONG_BTC], null)).note).toBe(
      'You have nothing open besides Bitcoin. Reading your orders.',
    );
  });

  // Catches: “stop to entry” offered here and refused by its own review, or a position left out without a word.
  it('offers the stop at the entry only where its review takes it, and says which are left out and why', () => {
    const entryStop = (even: string | null) => () => ({ market: { ...FACTS.market, minOrderNotional: '10' }, even });
    const within = ask('btc stop to entry', HELD, { entryStop: entryStop('45010') });
    expect(within).toMatchObject({
      rows: [],
      note: expect.stringContaining('they are paid back at 45,010.00, and the price is 45,000.00'),
    });
    expect(handed('btc stop to entry', HELD, { entryStop: entryStop('43040') })).toHaveLength(1);
    expect(ask('btc stop to entry', HELD, { entryStop: () => 'reading' })).toMatchObject({ rows: [], reads: true });
    expect(handed('btc stop to entry', HELD, { entryStop: () => null })).toHaveLength(1);

    const small = [position('BTC-PERP', 'long', '0.0004', '43000', '45000')];
    const half = ask('btc half off, stop to entry', small, {
      entryStop: entryStop('43040'),
      markets: [{ ...MARKETS[0]!, lot: '0.0001' }],
    });
    expect(half.note).toBe('Your Bitcoin long is too small for that: half of it is worth $9.00, and the smallest order here is $10.00.');
    expect(half.rows.map((row) => row.act)).toEqual([{ do: 'type', text: 'btc stop to entry' }]);

    const all = ask('stop to entry', [LONG_BTC, LONG_SOL, position('ETH-PERP', 'short', '3', '1900', '2000')]);
    expect(all.rows.map((row) => row.key)).toEqual(['even:BTC-PERP:']);
    expect(all.note).toContain('2 positions are left out. Your SOL long is under its entry, 95.00');
    expect(all.note).toContain('Your Ethereum short is over its entry, 1,900.00');
  });
});

describe('a line under a name of one’s own', () => {
  it.each([
    ['save scalp2: long btc risk $200 stop 2% target 2r', 'scalp2'],
    ['save scalp2 long btc risk $200 stop 2% target 2r', 'scalp2'],
    ['save long btc risk $200 stop 2% target 2r as scalp2', 'scalp2'],
    ['long btc risk $200 stop 2% target 2r, save as scalp2', 'scalp2'],
  ])('%s', (typed, name) => {
    expect(ask(typed).rows.map((row) => row.act)).toEqual([{ do: 'save', name, line: 'long btc risk $200 stop 2% target 2r' }]);
    expect(handed(typed)).toEqual([]);
  });

  // Catches: a name that hides a coin or a word of the box, and a line kept that nothing can read later.
  it('keeps no line it can’t read, and no name that means something already', () => {
    expect(ask('save btc: flip eth').note).toContain('already means something');
    expect(ask('save close: flip eth').note).toContain('already means something');
    expect(ask('save moon: long btc to the moon').rows).toEqual([]);
    expect(ask('save flip eth').rows.map((row) => row.act.do)).toEqual(['type']);
  });

  // Catches: "scalp eth 500" that keeps the old coin or the old risk, or prices of one coin used on another.
  it('uses a saved line again, with the coin and the figure typed behind it', () => {
    const line = { stop: { unit: 'percent', text: '2' }, target: { unit: 'r', text: '2' } };
    expect(handed('scalp')).toEqual([order({ ...line, risk: '200' })]);
    expect(handed('scalp btc 500')).toEqual([order({ ...line, risk: '500' })]);
    expect(handed('scalp eth 500')).toEqual([order({ ...line, risk: '500', symbol: 'ETH-PERP' })]);
    expect(handed('dip 300')).toEqual([order({ risk: '300', stop: price('44200') })]);
    expect(ask('dip eth')).toMatchObject({ rows: [], note: expect.stringContaining('holds prices of another coin') });
    expect(handed('half 25%', [LONG_BTC])).toEqual([{ kind: 'close', symbol: 'BTC-PERP', side: 'long', percent: 25 }]);
    expect(ask('forget scalp').rows.map((row) => row.act)).toEqual([{ do: 'forget', name: 'scalp' }]);
  });

  // Catches: a saved line that waits at a price and, with another amount behind its name, buys at the market instead.
  it('keeps the price a saved line enters at, and asks when a number in it could be the price or the amount', () => {
    const line = { price: '44900', stop: price('44100'), target: price('47100') };
    expect(handed('swing')).toEqual([order(line)]);
    expect(handed('swing $500')).toEqual([order({ ...line, value: '500' })]);
    for (const unsure of ['swing 500', 'swing 25%', 'swing eth', 'plain $300', 'plain 300'])
      expect([unsure, ask(unsure).rows, ask(unsure).note]).toEqual([unsure, [], expect.any(String)]);
  });
});

// Catches: another row taking the first place, and the Enter key, while the price a trade is sized with is still being read.
it('says that it still reads, so that nothing else is offered in its place', () => {
  const line = 'long btc risk $200 stop 44200 target 2r';
  expect(ask(line, [], { facts: () => 'reading' })).toMatchObject({ rows: [], reads: true });
  const unread = { connected: true, owner: '0x1', hidden: false, positions: null, orders: null, spotFree: null } as const;
  for (const typed of [line, 'flip btc', 'close everything except btc', 'btc half off, stop to entry'])
    expect([typed, ask(typed, [], { account: unread }).reads]).toEqual([typed, true]);
  expect(ask(line).reads).toBeUndefined();
});

// Catches: “stop 44.200”, written for forty-four thousand, becoming a stop at 44.20 that protects nothing, or an amount of 45.2 coins.
it.each([
  ['long btc risk $200 stop 44.200', 'long btc risk $200 stop 44200'],
  ['btc long 45.200, sl 44100, tp 47100', 'btc long 45200, sl 44100, tp 47100'],
  ['long btc risk 200 stop 44200 target 47.100', 'long btc risk 200 stop 44200 target 47100'],
])('asks what a dot means in “%s”', (typed, meant) => {
  const { rows, note } = ask(typed);
  expect(rows.map((row) => row.act)).toEqual([{ do: 'type', text: meant }]);
  expect(note).toContain('write it without the dot');
});
it.each(['long sol risk 200 stop 88.125', 'long btc 0.125 stop 44200'])('reads the dot in “%s” as it stands', (typed) => {
  expect(ask(typed).note ?? '').not.toContain('write it without the dot');
});

// Catches: an address or a key kept among the recent searches, and an everyday question kept out of them.
// Catches: a word that people ask help with, and that seed phrases hold too, letting a phrase into the recent searches.
it('finds every phrase of twelve words drawn from the list seed phrases come from', () => {
  let seed = 16_794;
  const next = () => english[(seed = (seed * 48_271) % 2_147_483_647) % english.length]!;
  const missed = Array.from({ length: 400 }, () => Array.from({ length: 12 }, next).join(' ')).filter((phrase) => !isPersonalText(phrase));
  expect(missed).toEqual([]);
  expect(english.filter((word) => !isPersonalText(Array(6).fill(word).join(' ')))).toEqual([]);
});
