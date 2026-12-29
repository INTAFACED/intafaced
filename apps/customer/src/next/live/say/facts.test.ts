/** Plain questions about one's own account and about a price (`facts.ts`). The account below is made up. */
import { describe, expect, it } from 'vitest';
import type { Market, MarketId } from '../../plug';
import { factOf } from './facts';
import { wideFact } from './facts-more';
import { theirFact } from './facts-theirs';
import { mul, ONE, parse, type Look, type Mine } from './seen';

const P: Record<MarketId, [price: string, places: number, base: string, name: string]> = {
  'BTC-PERP': ['50000', 0, 'BTC', 'Bitcoin'],
  'ETH-PERP': ['1500', 1, 'ETH', 'Ethereum'],
  'ETH-USDC': ['1500', 1, 'ETH', 'Ethereum'],
  'SOL-PERP': ['60', 2, 'SOL', 'Solana'],
  'xyz:TSLA-PERP': ['400', 2, 'TSLA', 'Tesla'],
};
const listed: Market[] = Object.entries(P).map(([id, [, places, base, name]]) => ({
  id,
  base,
  name,
  quote: 'USDC',
  kind: id.endsWith('USDC') ? 'spot' : 'perp',
  group: id.includes(':') ? 'stock' : 'crypto',
  open: true,
  closed: null,
  maxLeverage: id.endsWith('USDC') ? null : 20,
  sizeStep: '0.001',
  priceStep: () => (places ? `0.${'0'.repeat(places - 1)}1` : '1'),
  minValue: '10',
}));
const NOW = Date.parse('2026-12-25T12:00:00Z'),
  DAY = 86_400_000;
const pos = (
  market: MarketId,
  dir: 1 | -1,
  size: string,
  entry: string,
  profit: string,
  lev: bigint,
  stop: string | null,
  days: number,
) => ({
  market,
  dir,
  size: parse(size),
  cost: mul(parse(size), parse(entry)),
  profit: parse(profit),
  lev: lev * ONE,
  iso: null,
  stop: stop === null ? null : { price: parse(stop) },
  target: null,
  since: NOW - days * DAY,
});
const mine: Mine = {
  pos: [
    pos('BTC-PERP', 1, '0.02', '48000', '40', 10n, '47000', 3),
    pos('SOL-PERP', -1, '10', '57', '-30', 5n, null, 1),
    pos('xyz:TSLA-PERP', 1, '2', '407.5', '-15', 4n, null, 9),
  ],
  coins: [{ where: 'trading', market: 'ETH-USDC', amount: parse('0.5') }],
  orders: [
    { market: 'BTC-PERP', id: '1', side: 'buy', price: '45000', size: '0.01' },
    { market: 'ETH-USDC', id: '2', side: 'sell', price: '1800', size: '0.2' },
  ],
  watch: [],
  setting: () => null,
  lastRisk: null,
  // What one market may use is another figure than what the account has free.
  money: { equity: parse('12000'), cash: parse('6000'), free: () => parse('5432') },
  trades: [
    {
      market: 'ETH-PERP',
      dir: 1,
      size: ONE,
      entry: parse('1500'),
      openedAt: NOW - 2 * DAY,
      closedAt: NOW - DAY,
      stop: null,
      result: parse('-31'),
    },
    {
      market: 'xyz:TSLA-PERP',
      dir: 1,
      size: ONE,
      entry: parse('390'),
      openedAt: NOW - 5 * DAY,
      closedAt: NOW - 3 * DAY,
      stop: null,
      result: parse('64'),
    },
    {
      market: 'BTC-PERP',
      dir: 1,
      size: ONE,
      entry: parse('50000'),
      openedAt: NOW - 30 * DAY,
      closedAt: NOW - 20 * DAY,
      stop: null,
      result: parse('500'),
    },
  ],
  now: NOW,
  dayOffsetMin: 0,
};
const look: Look = {
  market: (id) => listed.find((one) => one.id === id) ?? null,
  mark: (id) => (P[id] ? parse(P[id][0]) : null),
  best: () => ({ bid: null, ask: null }),
};
const told = (sentence: string, s: Mine = mine): string | null => factOf(s, look, listed, sentence)?.words ?? null;

// Catches: a plain question without an answer, or with a figure of something else.
describe('answers from the account as it is', () => {
  it.each([
    ['How much spare cash have I got?', 'You have $6,000.00 free for new trades.'],
    ['Wie viel Geld hab ich noch frei?', 'Du hast 6.000,00 USD frei für neue Trades.'],
    ['how many eth could I buy with my free money', 'You have $6,000.00 free for new trades. ETH is at $1,500: that buys about 4 ETH without leverage, before fees.'],
    ['am I up or down on the open trades', 'Your 3 open trades are down $5.00 together: BTC long +$40.00, TSLA long −$15.00, SOL short −$30.00.'],
    ['which of my trades are losing money', '2 trades are losing, −$45.00 together: TSLA long −$15.00, SOL short −$30.00.'],
    ['how is my solana short doing', 'Your SOL short is down $30.00: 10 SOL at 5×, worth $600.00, $120.00 of it yours, in at $57, price now $60, no stop.'],
    ['Welcher Trade läuft am schlechtesten?', 'Dein SOL Short liegt 30,00 USD im Minus: 10 SOL mit 5× Hebel, 600,00 USD groß, 120,00 USD davon dein Geld, eingestiegen bei 57 USD, Preis jetzt 60 USD, kein Stopp.'],
    ['which trade has the highest leverage?', 'Your BTC long is up $40.00: 0.02 BTC at 10×, worth $1,000.00, $100.00 of it yours, in at $48,000, price now $50,000, stop at $47,000.'],
    ['where is the stop on my bitcoin', 'The stop on your BTC long is at $47,000. BTC is at $50,000: $3,000 away, 6%.'],
    ['which of my trades have no stop', '2 of your 3 trades have no stop: SOL short and TSLA long.'],
    ['Welche Trades haben einen Stopp?', 'Einen Stopp hat BTC Long (47.000 USD). Ohne: SOL Short und TSLA Long.'],
    ['which orders are still waiting', '2 orders are waiting: buy 0.01 BTC at $45,000; sell 0.2 ETH coins at $1,800.'],
    ['Steht meine Kauforder für Bitcoin noch?', 'Ein Auftrag wartet: Kauf 0,01 BTC bei 45.000 USD.'],
    ['how much are my ether coins worth', 'You hold 0.5 ETH worth $750.00 at $1,500, 0.2 of them waiting to sell at $1,800.'],
    ['what did I lose on ethereum yesterday', 'Your ETH long ended yesterday with a loss of $31.00.'],
    ['Wie liefen meine geschlossenen Trades diese Woche?', '2 Trades gingen in den letzten 7 Tagen zu Ende, zusammen +33,00 USD: ETH Long −31,00 USD (gestern), TSLA Long +64,00 USD (vor 3 Tagen).'],
    ['what is tesla trading at', 'TSLA is at $400.'],
    ['Wo steht Bitcoin gerade?', 'BTC steht bei 50.000 USD.'],
  ])('%s', (sentence, answer) => expect(told(sentence)).toBe(answer)); // prettier-ignore

  it('says where a trade is liquidated, and when that is not known', () => {
    const near: Mine = { ...mine, pos: mine.pos.map((p) => (p.market.includes('TSLA') ? { ...p, liquidation: parse('310') } : p)) };
    expect(theirFact(near, look, listed, 'Wann werde ich bei Tesla liquidiert?')?.words).toBe(
      'Dein TSLA Long wird bei rund 310 USD liquidiert. TSLA steht bei 400 USD: 90 USD entfernt.',
    );
    expect(theirFact(mine, look, listed, 'when do I get liquidated on tesla')?.words).toBe(
      'Where your TSLA long is liquidated isn’t known right now.',
    );
    expect(theirFact(near, look, listed, 'liquidate my tesla')).toBeNull();
  });
  it('counts what a trade stands at when its market gets to a price, and names the stop that comes first', () => {
    expect(theirFact(mine, look, listed, 'what do I make if bitcoin hits 55000')?.words).toMatch(
      /^At \$55,000 your BTC long would be about \$140\.00 up, counted from where you got in and before fees\. Your BTC long/,
    );
    expect(theirFact(mine, look, listed, 'was passiert wenn bitcoin auf 45.000 fällt')?.words).toMatch(
      /^Bei 45\.000 USD stünde dein BTC Long rund 60,00 USD im Minus, .* Vorher kommt aber der Stopp bei 47\.000 USD\./,
    );
    expect(theirFact(mine, look, listed, 'if bitcoin hits 55000 close it')).toBeNull();
  });
  it('counts what a trade ends with at its stop, and invents no stop', () => {
    expect(theirFact(mine, look, listed, 'what do I lose if my bitcoin stop hits')?.words).toMatch(
      /^At the stop of \$47,000 your BTC long ends about \$20\.00 down/,
    );
    expect(theirFact(mine, look, listed, 'was verliere ich, wenn der Stopp bei Solana greift')?.words).toMatch(/kein Stopp\.$/);
  });
  it('says what is not there, and never a zero for it', () => {
    const none: Mine = { ...mine, pos: [], coins: [], orders: [], trades: [] };
    expect(told('do I have any waiting orders?', none)).toBe('No order is waiting.');
    expect(told('has any trade of mine ended this week?', none)).toBe('No trade ended in the last 7 days.');
    expect(told('how is my bitcoin trade doing', none)).toBe('You have no open trade in BTC.');
  });
  it('has no answer where the figures were not read', () => {
    expect(told('how much is free', { ...mine, money: null })).toBeNull();
    expect(told('how much is free', { ...mine, money: { ...mine.money!, cash: null } })).toBeNull();
    expect(told('how is my solana short doing', { ...mine, unread: true })).toBeNull();
    expect(told('which orders are still waiting', { ...mine, ordersUnread: true })).toBeNull();
    // A price belongs to nobody.
    expect(factOf({ ...mine, money: null }, look, listed, 'what is tesla trading at')).toEqual({ words: 'TSLA is at $400.', own: false });
  });
});

// Catches: an order that was given and only got an answer, and a remark that got one.
it.each([
  'sell half of my ether coins',
  'can we close my solana short?',
  'could you put a stop at 47500 on bitcoin?',
  'Mach den Tesla Trade zu',
  'the sol short is finally behaving, nice',
  'a friend told me yesterday that bitcoin is done',
  'tell me when bitcoin is above 60000',
  'should I get out of tesla?',
  'what if tesla falls 10 percent?',
  'how do I set a stop',
])('leaves “%s” to somebody else', (sentence) => expect(told(sentence)).toBeNull());

// Catches: a question that is put in another way and gets no answer, or one about something else.
describe('the same questions, put in other ways', () => {
  const wide = (sentence: string, who: Mine = mine): string | null =>
    (factOf(who, look, listed, sentence) ?? wideFact(who, look, listed, sentence))?.words ?? null;
  it.each([
    ['whats still sitting around uninvested', 'You have $6,000.00 free for new trades.'],
    ['Wie viel Spielgeld hab ich eigentlich noch?', 'Du hast 6.000,00 USD frei für neue Trades.'],
    ['would my cash stretch to a share of tesla?', 'Yes: 1 TSLA costs about $400.00, and $6,000.00 is free.'],
    ['is $9,000 available for something new?', 'No: $9,000.00 is too much, and $6,000.00 is free, which isn’t enough without leverage.'],
    ['which one of mine is furthest behind?', 'Your SOL short is down $30.00: 10 SOL at 5×, worth $600.00, $120.00 of it yours, in at $57, price now $60, no stop.'],
    ['how are my shorts looking', 'Your SOL short is down $30.00: 10 SOL at 5×, worth $600.00, $120.00 of it yours, in at $57, price now $60, no stop.'],
    ['Kann ich Tesla auch richtig besitzen?', 'Nein, TSLA gibt es hier nur als Trade, nicht zum Besitzen.'],
    ['where are all my stops sitting?', 'Your stops: BTC long at $47,000. Without a stop: SOL short and TSLA long.'],
  ])('%s', (sentence, answer) => expect(wide(sentence)).toBe(answer)); // prettier-ignore

  it.each([
    'take the one that is furthest behind and close it',
    'why is my solana short losing?',
    'will tesla go up tomorrow?',
    'should I put my spare cash into tesla?',
    'please could I have fifty dollars of tesla',
    'what is my withdrawal limit at the bank?',
    'what does my tesla trade cost me per day?',
  ])('has nothing to say to “%s”', (sentence) => expect(wide(sentence)).toBeNull());
  it('has no figure where none was read', () => {
    expect(wide('whats still sitting around uninvested', { ...mine, money: null })).toBeNull();
    expect(wide('how are my shorts looking', { ...mine, unread: true })).toBeNull();
  });
});
