/**
 * What each line has to do, for lines that people type or paste. A line that is read wrongly sends an order nobody meant; one that is
 * refused costs a second look. Prices, positions and money are made up here.
 */
import { describe, expect, it } from 'vitest';
import type { Draft, Live, Market, MarketId } from '../../plug';
import { createSay, type SayDeps } from '.';
import { say } from './reader';
import { mul, ONE, parse, type Look, type Mine } from './seen';

type Loose = Record<string, unknown>;
interface Here {
  as?: 'visitor' | 'new' | 'full' | 'owner';
  here?: MarketId;
  pasted?: boolean;
  lastRisk?: boolean;
  first?: Loose[];
  closes?: string;
}

const P: Record<MarketId, [price: string, places: number, size: number, lev: number | null, base: string, name: string | null]> = {
  'BTC-PERP': ['45048', 0, 5, 40, 'BTC', 'Bitcoin'],
  'BTC-USDC': ['45048', 0, 5, null, 'BTC', 'Bitcoin'],
  'ETH-PERP': ['1470.1', 1, 4, 25, 'ETH', 'Ethereum'],
  'ETH-USDC': ['1469.7', 1, 4, null, 'ETH', 'Ethereum'],
  'SOL-PERP': ['57.502', 3, 2, 20, 'SOL', 'Solana'],
  'LINK-PERP': ['7.5525', 4, 1, 10, 'LINK', 'Chainlink'],
  'AVAX-PERP': ['5.5812', 4, 2, 10, 'AVAX', 'Avalanche'],
  'HYPE-PERP': ['64.747', 3, 2, 10, 'HYPE', 'Hyperliquid'],
  'HYPE-USDC': ['64.741', 3, 2, null, 'HYPE', 'Hyperliquid'],
  'HYPE-USDT': ['64.805', 3, 2, null, 'HYPE', 'Hyperliquid'],
  'SUI-PERP': ['0.55129', 5, 1, 10, 'SUI', 'Sui'],
  'XRP-PERP': ['0.73993', 5, 0, 20, 'XRP', 'XRP'],
  'DOGE-PERP': ['0.047415', 6, 0, 10, 'DOGE', 'Dogecoin'],
  'ADA-PERP': ['0.36', 5, 0, 10, 'ADA', 'Cardano'],
  'AAVE-PERP': ['152', 2, 2, 10, 'AAVE', 'Aave'],
  'NEAR-PERP': ['1.5', 4, 1, 10, 'NEAR', 'NEAR Protocol'],
  'UNI-PERP': ['5.9', 3, 1, 10, 'UNI', 'Uniswap'],
  'DOT-PERP': ['1.75', 4, 1, 10, 'DOT', 'Polkadot'],
  // coins whose names are ordinary words
  'ME-PERP': ['0.02664', 5, 1, 3, 'ME', null],
  'NOT-PERP': ['0.000257', 6, 0, 3, 'NOT', null],
  'MOVE-PERP': ['0.003466', 6, 0, 3, 'MOVE', null],
  'S-PERP': ['0.023755', 6, 0, 5, 'S', 'Sonic'],
  'BANANA-PERP': ['2.397', 4, 1, 3, 'BANANA', null],
  'kPEPE-PERP': ['0.003879', 6, 0, 10, 'kPEPE', 'Pepe (1000)'],
  'xyz:NVDA-PERP': ['137', 2, 3, 10, 'NVDA', 'NVIDIA'],
  'io:NVDA-PERP': ['137', 2, 3, 25, 'NVDA', 'NVIDIA'],
  'xyz:CL-PERP': ['84.175', 3, 3, 20, 'CL', 'US Oil'],
  'xyz:BRENTOIL-PERP': ['91.02', 3, 2, 20, 'BRENTOIL', 'Brent Oil'],
  'xyz:KR200-PERP': ['787.45', 2, 4, 20, 'KR200', 'Korea 200'],
  'xyz:SP500-PERP': ['7297.3', 1, 3, 50, 'SP500', 'S&P 500'],
  'xyz:GOLD-PERP': ['3598.7', 1, 4, 25, 'GOLD', 'Gold'],
  'xyz:SILVER-PERP': ['41.356', 3, 2, 25, 'SILVER', 'Silver'],
};
const step = (places: number): string => (places ? `0.${'0'.repeat(places - 1)}1` : '1');
const listed: Market[] = Object.entries(P).map(([id, [, places, size, lev, base, name]]) => ({
  id,
  base,
  quote: id.endsWith('-USDT') ? 'USDT' : 'USDC',
  name,
  kind: lev === null ? 'spot' : 'perp',
  group: id.includes(':') ? 'stock' : 'crypto',
  open: true,
  closed: null,
  maxLeverage: lev,
  sizeStep: step(size),
  priceStep: () => step(places),
  minValue: '10',
}));
const HELD: readonly (readonly [MarketId, 1 | -1, string])[] = [
  ['BTC-PERP', 1, '0.25'],
  ['ETH-PERP', -1, '2.5'],
  ['SOL-PERP', 1, '40'],
  ['LINK-PERP', 1, '200'],
  ['AVAX-PERP', 1, '150'],
  ['HYPE-PERP', -1, '10'],
];

function account({ as = 'full', first = [], lastRisk }: Here): Mine {
  const more = first.map((one) => [String(one['market']), one['side'] === 'long' ? 1 : -1, '5'] as const);
  const pos = [...(as === 'full' ? HELD : []), ...more].map(([market, dir, amount]) => {
    const size = parse(amount);
    return { market, dir, size, cost: mul(size, parse(P[market]![0])), lev: 5n * ONE, iso: null, stop: null, target: null };
  });
  const coin = { where: 'trading' as const, market: 'HYPE-USDC', amount: parse('12') };
  const money = { equity: parse(as === 'full' ? '29212.63' : '10000'), free: () => parse(as === 'full' ? '22051.96' : '10000') };
  return {
    pos,
    coins: as === 'full' || as === 'owner' ? [coin] : [],
    orders: as === 'full' ? [{ market: 'BTC-PERP' }] : [],
    watch: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'],
    setting: () => ({ lev: 5n * ONE, mode: 'cross' }),
    lastRisk: lastRisk ? parse('200') : null,
    money: as === 'visitor' ? null : money,
  };
}
const look: Look = {
  market: (id) => listed.find((one) => one.id === id) ?? null,
  mark: (id) => (P[id] ? parse(P[id][0]) : null),
  best: (id) => ({ bid: P[id] ? parse(P[id][0]) : null, ask: id === 'BTC-PERP' ? parse('45049') : P[id] ? parse(P[id][0]) : null }),
};
const read = (line: string, o: Here) => say(account(o), look, listed, line, o.here ?? null, { pasted: o.pasted === true });
const name = (line: string): string => line.replace(/\n/g, ' / ');

it('sizes a leveraged order as a share of available dollars, independent of leverage and equity', () => {
  const money = { equity: parse('12345.99'), free: () => parse('10004.88') };
  const draft = (line: string) => say({ ...account({ as: 'new' }), money }, look, listed, line, null, {}).draft;
  for (const leverage of ['1', '5']) {
    expect(draft(`long sol 50% ${leverage}x no stop`)).toMatchObject({ size: { in: 'quote', amount: '5002.44' } });
  }
  expect(draft('long sol risk 1% 5x stop 2%')).toMatchObject({ size: { in: 'risk', amount: '123.45' } });
  for (const basis of ['notional', 'of available funds', 'of free margin']) {
    expect(draft(`long sol risk 1% ${basis} 5x stop 2%`), basis).toBeNull();
  }
  expect(read('long sol 50% 5x stop 2%', { as: 'new' }).parts).toContainEqual({
    text: '50%',
    means: 'Order value · 50% of available USDC',
  });
  expect(read('long sol risk 1% 5x stop 2%', { as: 'new' }).parts).toContainEqual({ text: '1%', means: 'Risk · 1% of equity' });
  expect(draft('long sol 50% notional 5x no stop')).toMatchObject({ size: { in: 'quote', amount: '5002.44' } });
  for (const part of ['50% margin', '50% of my free margin', 'half of available margin', 'risk 1% of free margin', '101%', '0.00001%']) {
    expect(draft(`long sol ${part} 5x no stop`), part).toBeNull();
  }
});

const entry = 'entry';
const sorted = (x: unknown): unknown =>
  Array.isArray(x)
    ? [...x].sort()
    : x && typeof x === 'object'
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x;
const fits = (d: Loose, want: Loose): boolean =>
  Object.entries(want).every(([k, v]) => JSON.stringify(sorted(d[k])) === JSON.stringify(sorted(v)));

/** The whole line, and nothing that wasn't said. */
const reads = (line: string, want: Loose, o: Here = {}) =>
  it(name(line), () => {
    const { draft, problems } = read(line, o);
    expect(draft, problems.map((one) => one.words).join(' ')).not.toBeNull();
    const { share, ...rest } = draft as Draft & Loose;
    expect(sorted(o.closes ? rest : draft)).toEqual(sorted(want));
    // so near to the size that was said that the market's own step gives exactly that
    if (o.closes) expect(mul(parse(String(share)), parse('2.5'), 'floor') / 10n ** 14n).toBe(parse(o.closes) / 10n ** 14n);
  });
/** Nothing is filled in, the words name the cause, and each way on is one line that can be pressed. */
const refuses = (line: string, words: RegExp, offers: Loose[] = [], o: Here = {}) =>
  it(`${name(line)} …`, () => {
    const { draft, problems, next } = read(line, o);
    expect(draft).toBeNull();
    expect(`${problems.map((one) => one.words).join(' ')} .`).toMatch(words);
    const ways = next.map((one) => read(one, { ...o, pasted: false }).draft as Loose | null);
    for (const want of offers)
      expect(
        ways.some((one) => one && fits(one, want)),
        `${JSON.stringify(want)} in ${JSON.stringify(next)}`,
      ).toBe(true);
  });

describe('must not act on a misreading', () => {
  reads('short eth limit 1480 risk 200 stop 1520', {
    do: 'open',
    market: 'ETH-PERP',
    side: 'short',
    size: { in: 'risk', amount: '200' },
    kind: 'limit',
    price: '1480',
    stop: '1520',
    target: 'none',
  });
  reads(
    'Long BTC/USDT entry 45000 stop 44100 target 47000 leverage 10x',
    {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'risk', amount: '200' },
      kind: 'limit',
      price: '45000',
      leverage: '10',
      stop: '44100',
      target: '47000',
    },
    { lastRisk: true },
  );
  // Partial multi-position close-all is supported through the single-review share option.
  reads('close half of everything', { do: 'close all', share: '0.5' });
  for (const line of ['close all and cancel all', 'cancel all orders and close everything', 'flatten all, cancel all orders'])
    reads(line, { do: 'close all', orders: 'cancel' });
  refuses('close everything except banana', /banana/i);
  refuses('close everything except btc and banana', /banana/i);
  refuses('cancel everything except btc', /cancel|except/i);
  refuses('close everything but not btc', /not/i);
  refuses('short btc risk $200 stop 46000 target 2r', /long/i, [
    { do: 'flip', market: 'BTC-PERP' },
    { do: 'close', market: 'BTC-PERP', share: '1' },
  ]);
  refuses('sell 0.1 btc-perp stop 46000', /long/i, [{ do: 'flip', market: 'BTC-PERP' }]);
  refuses('long eth 1500 stop 1400', /short/i, [{ do: 'flip', market: 'ETH-PERP' }]);
  refuses('btc flip, stop 46000', /flip/i, [{ do: 'flip', market: 'BTC-PERP' }]);
  refuses('flip btc risk 200 stop 46000', /flip/i, [{ do: 'flip', market: 'BTC-PERP' }]);
  // 22 million dollars, on an account with 29,000: it asks, and both answers are one press.
  refuses('long 500 btc stop 44100', /^Dollars or coins\? \$500, or 500 BTC/, [
    { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'quote', amount: '500' }, stop: '44100' },
    { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'base', amount: '500' }, stop: '44100' },
  ]);
  reads('long btc 0,500 stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.5' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  refuses('close half btc at 46000, stop to entry', /stop/i);
  reads('btc 30% off, stop to entry, target 47000', {
    do: 'close',
    market: 'BTC-PERP',
    share: '0.3',
    kind: 'market',
    stopTo: 'entry',
    targetTo: '47000',
  });
  reads('btc half off, stop to entry, target 48000', {
    do: 'close',
    market: 'BTC-PERP',
    share: '0.5',
    kind: 'market',
    stopTo: 'entry',
    targetTo: '48000',
  });
  refuses('cancel btc orders, close btc', /one|two/i);
  refuses('close 100 btc', /0\.25/, [{ do: 'close', share: '1' }]);
  refuses('close 150% btc', /100/);
  // A word for a part, and which part isn't said: never all of it.
  refuses('close most btc', /most/i);
  refuses('close most of my btc', /most/i);
  refuses('trim btc', /how much/i);
  refuses('reduce btc at 46000', /how much/i);
  refuses('reduce everything', /how much/i);
  reads('trim btc 25%', { do: 'close', market: 'BTC-PERP', share: '0.25', kind: 'market' });
  // A side in a close names what is held. The other side is never closed for it, and two things in one line stay refused.
  reads('close btc long', { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  reads('close my long btc', { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  reads('close long btc', { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  reads('close the short eth', { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' });
  reads('close half eth short', { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' });
  refuses('close btc short', /no BTC short.*is a long/);
  refuses('close half eth long', /no ETH long.*is a short/);
  refuses('close btc, long eth', /one|two/i);
  refuses('close btc and long', /one/i);
  // With "all" it is every one of that side, and the other side stays.
  reads('close all long', { do: 'close all', only: ['BTC-PERP', 'SOL-PERP', 'LINK-PERP', 'AVAX-PERP'] });
  reads('close everything short', { do: 'close all', only: ['ETH-PERP', 'HYPE-PERP'] });
  refuses('close all except btc long', /one/i);
  refuses('close everything except eth short', /one/i);
  refuses('close all longs short', /one/i);
  refuses('close all btc long', /everything|keep one/i);
  // "all" right before one name is all of that one, and never the rest. It opens nothing where nothing is held.
  for (const line of ['close all btc', 'close all my btc', 'close all of my bitcoin', 'exit all btc'])
    reads(line, { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  // Who sells what is theirs doesn't buy a short back: that is a close, and it says so.
  refuses('sell all my eth', /no ETH in trading to sell.*is a short/);
  reads('close all my eth', { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' });
  refuses('sell all my doge', /no DOGE/i);
  refuses('close everything btc', /everything|keep one/i);
  refuses('close all btc eth', /everything|markets|one/i);
  refuses('sell half btc short', /no BTC short.*is a long/);
  reads('sell half eth short', { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' });
  // The orders are meant, not the position.
  refuses('close btc orders', /orders are cancelled/i, [
    { do: 'cancel', market: 'BTC-PERP' },
    { do: 'close', market: 'BTC-PERP' },
  ]);
  refuses('close all orders', /orders are cancelled/i, [{ do: 'cancel', orders: 'all' }, { do: 'close all' }]);
  refuses('exit btc order', /orders are cancelled/i);
  reads('close btc with a market order', { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  // This threw: against a long, a sale has no entry of its own to put its stop at.
  refuses('sell 0.1 btc stop to entry', /say close/, [{ do: 'close', share: '0.5', stopTo: 'entry' }], { here: 'BTC-PERP' });
  // Somebody who owns the coin and holds no position in it.
  refuses('close hype short', /no HYPE.* short/, [], { as: 'owner' });
  refuses('close hype long', /no HYPE.* long/, [], { as: 'owner' });
  reads('close hype', { do: 'close', market: 'HYPE-USDC', share: '1', kind: 'market' }, { as: 'owner' });
  // The stop of a coin is watched for its owner; its target is an order to sell that waits.
  for (const line of ['stop on my hype at 60', 'hype stop 60', 'stop hype 60', 'set stop on hype at 60'])
    reads(line, { do: 'protect', market: 'HYPE-USDC', stop: '60', target: 'keep' }, { as: 'owner' });
  reads('hype stop to entry', { do: 'protect', market: 'HYPE-USDC', stop: 'entry', target: 'keep' }, { as: 'owner' });
  reads('hype stop none', { do: 'protect', market: 'HYPE-USDC', stop: 'none', target: 'keep' }, { as: 'owner' });
  reads('target on hype at 70', { do: 'close', market: 'HYPE-USDC', share: '1', kind: 'limit', price: '70' }, { as: 'owner' });
  refuses('hype stop 60 target 70', /one at a time/, [], { as: 'owner' });
  refuses('hype stop', /stop price/, [{ do: 'protect', market: 'HYPE-USDC' }], { as: 'owner' });
  // Both the coin and a position in it: it asks which.
  refuses('stop on my hype at 60', /futures or HYPE the coin/, [
    { do: 'protect', market: 'HYPE-PERP', stop: '60' },
    { do: 'protect', market: 'HYPE-USDC', stop: '60' },
  ]);
  reads('stop on my btc at 44000', { do: 'protect', market: 'BTC-PERP', stop: '44000', target: 'keep' });
  // Cancel takes both sides of a market, so one side alone is refused.
  refuses('cancel shorts', /all of them/i);
  refuses('cancel all longs', /all of them/i);
  refuses('cancel btc longs', /all of them/i);
  refuses('close btc 50', /0\.25/, [
    { do: 'close', share: '0.5' },
    { do: 'close', share: '1' },
  ]);
  refuses('long btc -500 stop 44100', /zero|-500|500/i);
  refuses('long btc risk 200 risk 500 stop 44100', /500/);
  refuses('long short btc 500 stop 44100', /short/i);
  refuses('long btc risk 200 stop 44100 target 46000 target 47000', /which take profit/i, [{ target: '46000' }, { target: '47000' }]);
  refuses('long btc risk 200 stop 44100 stop 43000', /43,?000/);
  refuses('btc stop 44100 and 43000', /43,?000/);
  refuses('long btc risk 200 stop 44.100', /price/i);
  refuses('long btc risk 200 stop 1', /price/i);
  // so near that the fees would eat the risk: it is read, and the review turns it down (orders.test.ts, fees_eat_risk)
  reads('long btc risk $200 stop 44990', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44990',
    target: 'none',
  });
  refuses('long btc risk 200 stop 44100 isolated', /isolated/i);
  refuses('long sol 20 stop 5%', /dollars|\$20/i, [{ size: { in: 'quote', amount: '20' } }, { size: { in: 'base', amount: '20' } }]);
  refuses('long doge 1000 stop 5%', /dollars|\$1,?000/i, [
    { size: { in: 'quote', amount: '1000' } },
    { size: { in: 'base', amount: '1000' } },
  ]);
  refuses('long me 500 stop 5%', /dollars|\$500/i, [{ size: { in: 'quote', amount: '500' } }, { size: { in: 'base', amount: '500' } }]);
  reads('close 0.1 eth', { do: 'close', market: 'ETH-PERP', kind: 'market' }, { closes: '0.1' });
  reads('long btc limit 44800 risk 200 stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'limit',
    price: '44800',
    stop: '44100',
    target: 'none',
  });
  reads('long btc entry 45000 risk 200 stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'limit',
    price: '45000',
    stop: '44100',
    target: 'none',
  });
  refuses('short btc limit 45200 risk 200 stop 46000', /long/i, [{ do: 'flip', market: 'BTC-PERP' }]);
  refuses('short btc limit 45200 risk 20 stop 46000', /long/i, [{ do: 'flip', market: 'BTC-PERP' }]);
  // The same line of somebody who holds no long is a plain order. (The list had the two rows above on such an account by mistake.)
  reads(
    'short btc limit 45200 risk 20 stop 46000',
    {
      do: 'open',
      market: 'BTC-PERP',
      side: 'short',
      size: { in: 'risk', amount: '20' },
      kind: 'limit',
      price: '45200',
      stop: '46000',
      target: 'none',
    },
    { as: 'new' },
  );
  reads('short sui limit 0.56 risk 200 stop 0.6', {
    do: 'open',
    market: 'SUI-PERP',
    side: 'short',
    size: { in: 'risk', amount: '200' },
    kind: 'limit',
    price: '0.56',
    stop: '0.6',
    target: 'none',
  });
  reads('short xrp limit 0.75 risk 200 stop 0.78', {
    do: 'open',
    market: 'XRP-PERP',
    side: 'short',
    size: { in: 'risk', amount: '200' },
    kind: 'limit',
    price: '0.75',
    stop: '0.78',
    target: 'none',
  });
  reads('short doge limit 0.048 risk 200 stop 0.05', {
    do: 'open',
    market: 'DOGE-PERP',
    side: 'short',
    size: { in: 'risk', amount: '200' },
    kind: 'limit',
    price: '0.048',
    stop: '0.05',
    target: 'none',
  });
  reads('long btc risk 200 stop 44100 target 1:3', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47896',
  });
  reads('long btc risk 200 stop 44100 tp 1 46000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '46000',
  });
});

describe('must understand, or ask', () => {
  refuses('nvda 142 or 131 risk $200', /two markets|which/i, [
    { market: 'xyz:NVDA-PERP', side: 'long', stop: '131', target: '142' },
    { market: 'io:NVDA-PERP', side: 'long', stop: '131', target: '142' },
  ]);
  reads(
    'BTC LONG\nEntry: 45000\nSL: 44100\nTP: 47000',
    {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'risk', amount: '200' },
      kind: 'limit',
      price: '45000',
      stop: '44100',
      target: '47000',
    },
    { pasted: true, lastRisk: true },
  );
  reads(
    'close everything except oil',
    { do: 'close all', except: ['xyz:CL-PERP'] },
    {
      first: [
        {
          do: 'open',
          market: 'xyz:CL-PERP',
          side: 'long',
          size: { in: 'quote', amount: '500' },
          kind: 'market',
          stop: 'none',
          target: 'none',
        },
      ],
    },
  );
  refuses('scalp btc 500', /scalp/i);
  reads('long korea risk 100 stop 2%', {
    do: 'open',
    market: 'xyz:KR200-PERP',
    side: 'long',
    size: { in: 'risk', amount: '100' },
    kind: 'market',
    stop: '771.7',
    target: 'none',
  });
  refuses('BTC LONG 🚀\nEntry: 45200 - 45400\nSL: 44100\nTP1: 46000\nTP2: 47000', /which entry/i, [], { pasted: true, lastRisk: true });
  refuses('long btc risk 200 stop 44100 tp1 46000 tp2 47000', /which take profit/i, [{ target: '46000' }, { target: '47000' }]);
  refuses('long btc risk 200 stop 44100 targets 46000 / 47000 / 48000', /which take profit/i, [
    { target: '46000' },
    { target: '47000' },
    { target: '48000' },
  ]);
  reads(
    'long btc stop 44100',
    { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'risk', amount: '200' }, kind: 'market', stop: '44100', target: 'none' },
    { lastRisk: true },
  );
  refuses('btc half off, stop to entry banana', /banana/i);
  refuses('BTC LONG\nEntry 45200-45400\nSL 44100\nTargets 46000, 47000, 48000', /which entry/i, [], { pasted: true, lastRisk: true });
  refuses('long btc at 44900 or 44700 stop 44100 risk 200', /which entry/i, [
    { kind: 'limit', price: '44900', stop: '44100' },
    { kind: 'limit', price: '44700', stop: '44100' },
  ]);
  reads(
    '🚀🚀 LONG $BTC now! SL 44100 TP 47000 #btc',
    { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'risk', amount: '200' }, kind: 'market', stop: '44100', target: '47000' },
    { pasted: true, lastRisk: true },
  );
  refuses('add 0.1 btc', /stop/i);
  reads('add $500 to btc stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '500' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  refuses('buy hype $100 no stop', /^(?!.*the coin or .*the coin).*HYPE/i, [{ market: 'HYPE-PERP' }, { market: 'HYPE-USDC' }]);
  reads('sell half btc', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' });
  reads('close all longs', { do: 'close all', only: ['BTC-PERP', 'SOL-PERP', 'LINK-PERP', 'AVAX-PERP'] });
  reads('long btc risk 200 stop loss 44100 take profit 47000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47000',
  });
  reads('long btc risk 200 sl44100 tp47000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47000',
  });
  refuses('btc half off, stop to entry', /no BTC position/i, [], { as: 'visitor' });
  reads(
    'longing btc here, sl 44100, tp 47000',
    { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'risk', amount: '200' }, kind: 'market', stop: '44100', target: '47000' },
    { lastRisk: true },
  );
  refuses('nvda 142 vs 131 risk $200', /two markets|which/i, [
    { market: 'xyz:NVDA-PERP', side: 'long', stop: '131', target: '142' },
    { market: 'io:NVDA-PERP', side: 'long', stop: '131', target: '142' },
  ]);
  reads('long pepe risk 20 stop 5%', {
    do: 'open',
    market: 'kPEPE-PERP',
    side: 'long',
    size: { in: 'risk', amount: '20' },
    kind: 'market',
    stop: '0.003685',
    target: 'none',
  });
  reads('long s&p 500 risk 200 stop 1%', {
    do: 'open',
    market: 'xyz:SP500-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '7224.3',
    target: 'none',
  });
  reads('long btc risk 200 stop 44100 rr 3', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47896',
  });
  reads('long btc risk 200 stop 44100 target 3rr', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47896',
  });
  reads('btc half off btc stop 44500', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', stopTo: '44500' });
  reads('xyz:nvda 142 or 131 risk $200', {
    do: 'open',
    market: 'xyz:NVDA-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '131',
    target: '142',
  });
  reads('long nvda risk 200 stop 131 target 142 xyz', {
    do: 'open',
    market: 'xyz:NVDA-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '131',
    target: '142',
  });
  reads('long btc risk 200 usdt stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads('btc 47000 or 44100 risk $200', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47000',
  });
  reads('long btc 47000 or 44100 risk $200', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47000',
  });
  reads('long btc risk 200 sl: 44100 tp: 47000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47000',
  });
  refuses('flip nvda', /no NVDA position/i);
  reads('long btc risk 200 stop 44100 (not financial advice)', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  refuses('close everything except oil', /no oil/i);
  // as long as nobody ever named a risk
  refuses('long btc stop 44100', /how much/i);
});

describe('is right, and has to stay right', () => {
  reads('long btc risk $200 stop 44200 target 2r', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44200',
    target: '46747',
  });
  // Catches: the r of a target and the leverage behind it read as one word, so that a whole trade is refused.
  for (const line of ['long btc risk $200 stop 44200 target 2r 5x', 'long btc 5x risk $200 stop 44200 target 2r'])
    reads(line, {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'risk', amount: '200' },
      kind: 'market',
      stop: '44200',
      target: '46747',
      leverage: '5',
    });
  reads('btc half off, stop to entry', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', stopTo: 'entry' });
  reads('flip btc', { do: 'flip', market: 'BTC-PERP' });
  refuses('if btc closes the hour below 44k, close half', /if/i);
  refuses('long nvidia risk $200 stop 131', /two markets|which/i, [
    { market: 'xyz:NVDA-PERP', side: 'long', stop: '131' },
    { market: 'io:NVDA-PERP', side: 'long', stop: '131' },
  ]);
  refuses("don't long btc, stop 44100, target 47000", /don/i);
  refuses('long btc', /how much/i);
  refuses('long btc risk $', /how much/i);
  refuses('long nvda $500 stop 2%', /two markets|which/i, [
    { market: 'xyz:NVDA-PERP', size: { in: 'quote', amount: '500' } },
    { market: 'io:NVDA-PERP', size: { in: 'quote', amount: '500' } },
  ]);
  reads('reverse btc', { do: 'flip', market: 'BTC-PERP' });
  reads('long btc risk $50 stop 2%', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '50' },
    kind: 'market',
    stop: '44148',
    target: 'none',
  });
  reads('long btc risk 1% stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '292.12' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads(
    'close everything except nvda',
    { do: 'close all', except: ['xyz:NVDA-PERP'] },
    {
      first: [
        {
          do: 'open',
          market: 'xyz:NVDA-PERP',
          side: 'long',
          size: { in: 'quote', amount: '500' },
          kind: 'market',
          stop: 'none',
          target: 'none',
        },
      ],
    },
  );
  refuses('trail btc 1%', /trail/i);
  refuses('make btc free', /make/i);
  reads('btc half off', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' });
  reads('btc stop to entry', { do: 'protect', market: 'BTC-PERP', stop: entry, target: 'keep' });
  reads('close everything', { do: 'close all' });
  refuses('do not long btc risk 200 stop 44100', /./);
  refuses('long btc risk 200 stop 44100 if it breaks 46000', /if/i);
  refuses('long btc and eth risk 200 stop 2%', /one market|two markets/i);
  reads('long btc risk 200 stop 44100,50 target 47000,5', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100.5',
    target: '47000.5',
  });
  // Catches: two comma-separated prices without a space ("46000,47000") joined into one decimal ("46000.47"),
  // while keeping EU decimal commas and thousands ("$20,50", "44.100,50", "47,000.50") parsed cleanly.
  refuses('long btc risk 200 stop 44100 targets 46000,47000', /which take profit/i, [{ target: '46000' }, { target: '47000' }]);
  reads('long btc $20,50 stop 44.100,50 target 47,000.50', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '20.5' },
    kind: 'market',
    stop: '44100.5',
    target: '47000.5',
  });
  reads('long btc 0,1 stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.1' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads('long btc 2k stop 44.1k tp 47k', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '2000' },
    kind: 'market',
    stop: '44100',
    target: '47000',
  });
  reads('long btc 1m stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '1000000' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads('long btc risk 200 stop 46000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '46000',
    target: 'none',
  });
  reads('short btc risk 200 stop 44000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'short',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44000',
    target: 'none',
  });
  reads('long btc risk 200 stop 44100 target 44500', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '44500',
  });
  reads(
    'long btc 500 stop 44100',
    { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'quote', amount: '500' }, kind: 'market', stop: '44100', target: 'none' },
    { here: 'ETH-PERP' },
  );
  refuses('buy btc', /two markets|which/i);
  refuses('buy 0.1 btc stop 44100', /two markets|which/i);
  refuses('sell btc', /two markets|which/i);
  reads('close btc', { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  refuses('close half', /which market/i);
  reads('close half', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' }, { here: 'BTC-PERP' });
  reads('half', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' }, { here: 'BTC-PERP' });
  reads('close 50% btc stop 44500', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', stopTo: '44500' });
  reads('btc half off stop to be', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', stopTo: 'entry' });
  reads('take 25% off btc, move stop to breakeven', { do: 'close', market: 'BTC-PERP', share: '0.25', kind: 'market', stopTo: 'entry' });
  reads('close all but btc and eth', { do: 'close all', except: ['BTC-PERP', 'ETH-PERP'] });
  refuses('close losers', /losers/i);
  refuses('close btc and eth', /one market|two markets/i);
  reads('close btc now', { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  refuses('flip everything', /market/i);
  reads('long btc 10x 500 stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '500' },
    kind: 'market',
    leverage: '10',
    stop: '44100',
    target: 'none',
  });
  reads('long btc 100x risk 200 stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    leverage: '100',
    stop: '44100',
    target: 'none',
  });
  reads('long btc risk 200 stop 44100 target 2r at 44800', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'limit',
    price: '44800',
    stop: '44100',
    target: '46200',
  });
  refuses('long btc 500', /stop/i);
  refuses('btc long', /how much/i);
  reads('eth stop 1600', { do: 'protect', market: 'ETH-PERP', stop: '1600', target: 'keep' });
  reads('eth stop to entry', { do: 'protect', market: 'ETH-PERP', stop: entry, target: 'keep' });
  reads('sol stop 60', { do: 'protect', market: 'SOL-PERP', stop: '60', target: 'keep' });
  reads('link half off, stop to entry', { do: 'close', market: 'LINK-PERP', share: '0.5', kind: 'market', stopTo: 'entry' });
  reads('long btc risk 200 stop-loss 44100 take-profit 47000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47000',
  });
  reads('long btc risk 200, stop at 44,100, target at 47,000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: '47000',
  });
  reads('long btc risk 50000 stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '50000' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads('long btc risk 5 stop 30000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '5' },
    kind: 'market',
    stop: '30000',
    target: 'none',
  });
  reads(
    'long btc risk $5 stop 44100',
    { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'risk', amount: '5' }, kind: 'market', stop: '44100', target: 'none' },
    { as: 'new' },
  );
  refuses('why nvda', /./);
  refuses('btc looks good, long 45200 stop 44100 tp 47000', /looks/i);
  reads('long gold risk 200 stop 1%', {
    do: 'open',
    market: 'xyz:GOLD-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '3562.7',
    target: 'none',
  });
  reads('close everything except hype', { do: 'close all', except: ['HYPE-PERP'] });
  refuses('close everything except lnk', /lnk/i);
  refuses('long btc risk 200 stop 44200 target 2r x', /x/i);
  refuses('long btc 500 1000 stop 44100', /1,?000/);
  refuses('long btc risk 200 stop 44100 trailing 1%', /trailing/i);
  refuses('long btc 500 stop 44100 closed', /closed/i);
  reads('long btc 2% risk stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '584.25' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  refuses('stop everything', /which market/i);
  // Catches: "Which market?" as the whole answer to one stop for everything (beta, 26 Dec 2026), a short's stop below its price, and one price for all.
  const five = {
    'BTC-PERP': '42796',
    'ETH-PERP': '1543.6',
    'SOL-PERP': '54.627',
    'LINK-PERP': '7.1749',
    'AVAX-PERP': '5.3021',
    'HYPE-PERP': '67.984',
  };
  const stops = (...of: (keyof typeof five)[]) => ({ do: 'protect all', stops: of.map((market) => ({ market, stop: five[market] })) });
  const every = Object.keys(five) as (keyof typeof five)[];
  reads('stop on everything 5%', stops(...every));
  reads('5% stop on everything', stops(...every));
  reads('set a stop on everything 5%', stops(...every));
  // the same wish in other words
  for (const line of [
    'put a 5% stop on everything',
    'stop on all my trades 5%',
    'stop on every open position at 5%',
    '5 percent stop loss on all my positions',
    'set stops of 5% on all of them',
    'stop everything 5 percent',
    'protect everything 5%',
  ])
    reads(line, stops(...every));
  reads('put a 5% stop on all my longs', stops(...every.filter((one) => one !== 'ETH-PERP' && one !== 'HYPE-PERP')));
  reads('stop on btc 5%', { do: 'protect', market: 'BTC-PERP', stop: '42796', target: 'keep' });
  reads('put a 5% stop on eth', { do: 'protect', market: 'ETH-PERP', stop: '1543.6', target: 'keep' });
  refuses('put a 5% stop on everything if btc falls', /./);
  refuses('stop on both 5%', /both/i);
  refuses('stop on all my trades 1,000%', /./);
  refuses('stop on all my winners 5%', /./);
  refuses('stop btc and eth 5%', /one at a time/i);
  reads('stop on all shorts 5%', stops('ETH-PERP', 'HYPE-PERP'));
  reads('stop on everything except btc 5%', stops(...every.filter((one) => one !== 'BTC-PERP')));
  reads(
    'stop on everything 5%',
    { do: 'protect', market: 'BTC-PERP', stop: '42796', target: 'keep' },
    { as: 'new', first: [{ market: 'BTC-PERP', side: 'long' }] },
  );
  refuses('stop on everything 5%', /no open position/i, [], { as: 'new' });
  refuses('stop on everything 44000', /one price/i, [stops(...every)]);
  refuses('stop on everything 100%', /can’t fall/i);
  refuses('stop on everything 0%', /./);
  refuses('no stop on everything', /one trade at a time/i);
  // Catches: three trades that run well and three reviews to get every stop to its entry, or "move all stops to breakeven" read as a payment (2 Jan 2027).
  const toEntry = (...of: (keyof typeof five)[]) => ({ do: 'protect all', stops: of.map((market) => ({ market, stop: entry })) });
  for (const line of [
    'stop to entry on everything',
    'all stops to breakeven',
    'move all stops to break even',
    'move all my stops to entry',
    'everything to breakeven',
    'stops to be',
    'put the stop on all my trades to entry',
    'breakeven on all positions',
    'todos los stops a la entrada',
  ])
    reads(line, toEntry(...every));
  reads('stop to entry on all longs', toEntry(...every.filter((one) => one !== 'ETH-PERP' && one !== 'HYPE-PERP')));
  reads('move stop on btc and eth to entry', toEntry('BTC-PERP', 'ETH-PERP'));
  reads('stop to entry on everything except btc', toEntry(...every.filter((one) => one !== 'BTC-PERP')));
  refuses('move stop on btc and doge to entry', /no doge/i);
  reads(
    'all stops to breakeven',
    { do: 'protect', market: 'BTC-PERP', stop: entry, target: 'keep' },
    { as: 'new', first: [{ market: 'BTC-PERP', side: 'long' }] },
  );
  refuses('all stops to breakeven', /no open position/i, [], { as: 'new' });
  refuses('stop on everything except doge 5%', /no doge/i);
  reads('btc stop to entry, half off', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', stopTo: 'entry' });
  reads('half of btc off, stop 44500', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', stopTo: '44500' });
  reads('cancel all', { do: 'cancel', orders: 'all' });
  reads('move stop to entry', { do: 'protect', market: 'BTC-PERP', stop: entry, target: 'keep' }, { here: 'BTC-PERP' });
  // An order that waits stays: only the stop, or only the target, was named.
  reads('cancel my btc stop', { do: 'protect', market: 'BTC-PERP', stop: 'none', target: 'keep' });
  reads('cancel the target on btc', { do: 'protect', market: 'BTC-PERP', stop: 'keep', target: 'none' });
  refuses('cancel my btc stop at 44000', /no stop/i);
  reads('stop to entry', { do: 'protect', market: 'BTC-PERP', stop: entry, target: 'keep' }, { here: 'BTC-PERP' });
  reads('sl 44100 tp 47000', { do: 'protect', market: 'BTC-PERP', stop: '44100', target: '47000' }, { here: 'BTC-PERP' });
  reads('long btc risk 200 stop 44100 no target', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  // Risk-sizing requires a stop (matching orders/rules.ts next.risk_needs_stop).
  refuses('long btc no stop risk 200', /risk|stop/i);
  reads('long btc 500 stop none', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '500' },
    kind: 'market',
    stop: 'none',
    target: 'none',
  });
  reads('long io:nvda risk 200 stop 131', {
    do: 'open',
    market: 'io:NVDA-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '131',
    target: 'none',
  });
  reads('long btc. risk 200. stop 44100.', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads('LONG BTC RISK 200 STOP 44200 TARGET 2R', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44200',
    target: '46747',
  });
  // Spoken bilingual number words are compiled into exact decimal amounts.
  reads('long btc risk two hundred stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads('long btc risk 200 stop 44100 market', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  refuses('long btc risk 200 stop 44100 post only', /post/i);
  reads('long btc 0.5% stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '110.25' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  refuses('btc 142 or 131 risk $200', /./);
  reads('long btc now risk 200 stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  refuses('close everything not btc', /./);
  reads('long btc risk 200 stop 44100.00', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads('long bitcon risk 200 stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads('long btc risk 200 stop 5% target 10%', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '42797',
    target: '49554',
  });
  refuses('flip btc and eth', /one market|two markets/i);
  refuses('close xyz:gold', /no GOLD position/i);
  refuses('long gold and silver risk 100 stop 2%', /one market|two markets/i);
  refuses('half off', /which market/i);
  reads('long 0.1 btc stop 44100', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.1' },
    kind: 'market',
    stop: '44100',
    target: 'none',
  });
  reads('close half my btc and move stop to entry', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', stopTo: 'entry' });
  reads('close everything', { do: 'close all' }, { as: 'new' });
  refuses('long btc risk 0 stop 44100', /zero|above|how much/i);
  reads('long btc risk 200 stop 45048', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'risk', amount: '200' },
    kind: 'market',
    stop: '45048',
    target: 'none',
  });
  reads(
    'long btc risk 200 stop 44100',
    { do: 'open', market: 'BTC-PERP', side: 'long', size: { in: 'risk', amount: '200' }, kind: 'market', stop: '44100', target: 'none' },
    { as: 'visitor' },
  );
});

// Catches: "You have no BTC position" to somebody whose positions couldn't be read, who then believes that nothing is open.
describe('while the positions can’t be read', () => {
  for (const line of [
    'close btc',
    'btc stop 44000',
    'flip eth',
    'add btc risk 100 stop 44000',
    'close half btc',
    'close everything except btc',
  ])
    it(`${line} …`, () => {
      const { draft, problems } = say({ ...account({ as: 'new' }), unread: true }, look, listed, line, null);
      expect(draft).toBeNull();
      expect(problems.map((one) => one.words)).toEqual(['Your positions can’t be read right now. Try again in a moment.']);
    });
});

// Catches: "remove the stop on my hype" opening nothing (seen on the beta), where "cancel" already takes it away.
describe('taking something away in the other words for it', () => {
  for (const word of ['cancel', 'remove', 'delete']) {
    reads(`${word} my btc order`, { do: 'cancel', orders: 'all', market: 'BTC-PERP' });
    reads(`${word} the stop on btc`, { do: 'protect', market: 'BTC-PERP', stop: 'none', target: 'keep' });
  }
});

// Catches: "add 200 margin" read as a larger trade, or an amount that goes the other way.
describe('the margin behind a trade', () => {
  const into = (amount: string, market = 'BTC-PERP') => ({ do: 'margin', market, change: 'add', amount });
  const out = (amount: string, market = 'BTC-PERP') => ({ do: 'margin', market, change: 'take', amount });
  for (const line of [
    'add 200 margin to btc',
    'add $200 of margin to my btc',
    'add 200 btc margin',
    'btc add 200 margin',
    'put 200 more margin into btc',
    'put 200 margin in btc',
    'increase btc margin by 200',
  ])
    reads(line, into('200'));
  reads('add 1.5k margin to sol', into('1500', 'SOL-PERP'));
  reads('add 12.345678 margin to btc', into('12.345678'));
  for (const line of [
    'take 100 margin out of btc',
    'take out 100 margin from btc',
    'remove $100 margin from my btc',
    'reduce btc margin by 100',
    'withdraw 100 margin from btc',
  ])
    reads(line, out('100'));
  reads('add 200 margin', into('200'), { here: 'BTC-PERP' });
  refuses('add margin to btc', /how much margin/i, [into('100')]);
  refuses('add 10% margin to btc', /in dollars/i, [into('100')]);
  refuses('add 0 margin to btc', /above zero/i);
  // Catches: one dollar put into a trade where a thousand were meant, or the other way round (#20693).
  refuses('add 1.000 margin to btc', /^Type 1 or 1000\. \.$/);
  refuses('take 1.234 margin out of btc', /^Type 1\.2340 or 1234\. \.$/);
  refuses('btc margin', /Put margin into BTC, or take some out/, [into('100'), out('100')]);
  refuses('btc margin 200', /or take some out/);
  refuses('add 200 margin to doge', /no DOGE/);
  refuses('add 200 margin to btc stop 44000', /stop/i);
  refuses('add 200 take 100 margin btc', /one action/i);
  // Only a trade has margin and leverage: who owns the coin too, or only the coin, still means the trade.
  reads('add 20 margin to hype', into('20', 'HYPE-PERP'));
  const alone = { do: 'leverage', market: 'HYPE-PERP', leverage: '10', marginMode: 'isolated' };
  reads('hype 10x isolated', alone);
  reads('hype 10x isolated', alone, { as: 'owner' });
  // The same words without "margin" stay what they were, and how a trade is set up is something else.
  reads('take half off btc', { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' });
});

// Catches: a line read against the wrong side or size of what the person holds, or against an account that wasn't read as if it were empty.
describe('read against the account the exchange gives', () => {
  const now = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 1 }), watch: () => () => undefined });
  const never: Live<never> = { read: () => ({ is: 'unknown', why: '' }), watch: () => () => undefined };
  const held = {
    market: 'ETH-PERP',
    side: 'short' as const,
    size: '2',
    entry: '1500',
    leverage: '5',
    marginMode: 'cross' as const,
    margin: '588.04',
    stop: null,
    target: null,
  };
  const deps: SayDeps = {
    markets: now(listed),
    quotes: now(Object.fromEntries(listed.map((one) => [one.id, { mark: P[one.id]![0], bid: P[one.id]![0], ask: P[one.id]![0] }]))),
    account: now({ equity: '10000', free: '9000' }),
    positions: now([held]),
    orders: now([]),
    holdings: now([]),
    watchlist: now([]),
    setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
    lastRisk: () => null,
  };

  it('reads the two lines of the launch', () => {
    const type = createSay({ ...deps, positions: now([]) });
    // 1470.1 less 3 % is 1425.997, on the market's step of 0.1 that is 1426.0
    expect(type('long eth 300 stop 3%', null).draft).toEqual({
      do: 'open',
      market: 'ETH-PERP',
      side: 'long',
      size: { in: 'quote', amount: '300' },
      kind: 'market',
      stop: '1426',
      target: 'none',
    });
    // 45,048 to the stop is 848, so twice the risk is 45,048 + 1,696
    expect(type('long btc risk 200 stop 44200 target 2r', null).draft).toEqual({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'risk', amount: '200' },
      kind: 'market',
      stop: '44200',
      target: '46744',
    });
  });

  it('takes the side and the size of what is held', () => {
    const type = createSay(deps);
    // half a coin of a short of two is a quarter of it
    expect(type('close 0.5 eth', null).draft).toMatchObject({ do: 'close', market: 'ETH-PERP', share: '0.25' });
    expect(type('add eth risk 50 stop 1520', null).draft).toMatchObject({ do: 'open', side: 'short' });
    // a short's stop lies above it: 1470.1 and 2 % is 1499.502
    expect(type('eth stop 2%', null).draft).toEqual({ do: 'protect', market: 'ETH-PERP', stop: '1499.5', target: 'keep' });
  });

  it('never calls an account empty that wasn’t read', () => {
    const type = createSay({ ...deps, account: never, positions: never });
    expect(type('close eth', null).problems[0]?.words).toMatch(/can’t be read/);
    expect(type('long btc risk 1% stop 44200', null)).toMatchObject({
      draft: null,
      problems: [{ words: expect.stringMatching(/can’t be read/) }],
    });
  });

  // Catches: "You have no SOL position." from a list that is older than the trade somebody opened in another tab.
  it('never denies what may have come since it was read last', () => {
    const old = { read: () => ({ is: 'old' as const, value: [], at: 0 }), watch: () => () => undefined };
    const type = createSay({ ...deps, positions: old });
    expect(
      ['close eth', 'flip eth', 'close half eth short', 'add eth risk 50 stop 1520'].map((line) => type(line, null).problems[0]?.words),
    ).toEqual(Array.from({ length: 4 }, () => 'Checking what you have open.'));
  });

  // Catches: a bare number read as dollars, or as coins, without asking, because it is small or the other way is under the smallest order.
  it.each([
    ['short doge 13 stop 0.05205', '$13, or 13 DOGE ($0.62).', { in: 'quote', amount: '13' }, { in: 'base', amount: '13' }],
    ['long sol 9 stop 57', '$9, or 9 SOL ($517.52).', { in: 'quote', amount: '9' }, { in: 'base', amount: '9' }],
    ['long btc 5 stop 44100', '$5, or 5 BTC ($225,240).', { in: 'quote', amount: '5' }, { in: 'base', amount: '5' }],
  ])('asks whether the number in “%s” is dollars or coins, and either way goes on once', (line, words, dollars, coins) => {
    const type = (typed: string) => createSay({ ...deps, positions: now([]) })(typed, null);
    const { draft, problems, next } = type(line);
    expect(draft).toBeNull();
    expect(problems.map((one) => one.words)).toEqual([`Dollars or coins? ${words}`]);
    expect(next.map((one) => type(one).draft)).toMatchObject([{ size: dollars }, { size: coins }]);
  });

  // Catches: "short btc with 100" offered on as "short 100 btc with", which is no sentence.
  it('offers whole sentences where a small word led to the number', () => {
    const type = (typed: string) => createSay({ ...deps, positions: now([]) })(typed, null);
    const { next } = type('long sol with 9 stop 57');
    expect(next).toEqual(['long sol with $9 stop 57', 'long 9 sol stop 57']);
    expect(next.map((one) => type(one).draft)).toMatchObject([
      { size: { in: 'quote', amount: '9' } },
      { size: { in: 'base', amount: '9' } },
    ]);
  });

  it.each([
    ['short doge $13 stop 0.05205', { in: 'quote', amount: '13' }],
    ['short doge 13 usd stop 0.05205', { in: 'quote', amount: '13' }],
    ['short 13 doge stop 0.05205', { in: 'base', amount: '13' }],
    ['long btc 0.5 stop 44100', { in: 'base', amount: '0.5' }],
  ])('asks nothing about “%s”', (line, size) => {
    expect(createSay({ ...deps, positions: now([]) })(line, null).draft).toMatchObject({ size });
  });

  // Catches: "buy 100 btc" taken for 100 bitcoin, millions of dollars, from somebody with a few thousand who meant $100.
  it.each([
    ['long 100 btc stop 44100', '$100, or 100 BTC ($4,504,800).', '100'],
    ['short 50000 sol stop 60', '$50,000, or 50,000 SOL ($2,875,100).', '50000'],
  ])('asks about “%s”, which nothing they have could pay for, and either answer goes on once', (line, words, amount) => {
    const type = (typed: string) => createSay({ ...deps, positions: now([]) })(typed, null);
    const { draft, problems, next } = type(line);
    expect(draft).toBeNull();
    expect(problems.map((one) => one.words)).toEqual([`Dollars or coins? ${words}`]);
    expect(next.map((one) => type(one).draft)).toMatchObject([{ size: { in: 'quote', amount } }, { size: { in: 'base', amount } }]);
  });

  it.each([
    ['long 2 btc stop 44100', '2'],
    ['short 13 doge stop 0.05205', '13'],
    ['long 0.5 btc stop 44100', '0.5'],
  ])('goes on without a question where they could pay: “%s”', (line, amount) => {
    expect(createSay({ ...deps, positions: now([]) })(line, null).draft).toMatchObject({ size: { in: 'base', amount } });
  });

  // Catches: an entry above the price on a long, meant as “once it gets there”, that buys at once without a word about it.
  it.each([
    [
      'long btc limit 47000 risk 200 stop 44200',
      '47,000 is above the price, so this buys at once, at about 45,048. It doesn’t wait for 47,000.',
    ],
    [
      'long btc entry 45050 risk 200 stop 44200',
      '45,050 is above the price, so this buys at once, at about 45,048. It doesn’t wait for 45,050.',
    ],
    ['long btc entry 45048 risk 200 stop 44200', null],
    ['long btc entry 45000 risk 200 stop 44200', null],
  ])('says whether “%s” waits', (line, words) => {
    const { draft, problems } = createSay({ ...deps, positions: now([]) })(line, null);
    expect(draft).toMatchObject({ do: 'open', kind: 'limit' });
    expect(problems).toEqual(words === null ? [] : [{ field: 'price', words, weight: 'warns' }]);
  });

  // Catches: “at 47000” with the price at 45,048 ready as a purchase of now, for somebody who waits for 47,000.
  it.each([
    ['long btc entry 47000 risk 200 stop 44200', 'above', ['buy stop btc 47000 risk 200 stop 44200', 'long btc risk 200 stop 44200']],
    [
      'long btc $500 @47000 3x stop 44200 target 49000',
      'above',
      ['buy stop btc 47000 $500 3x stop 44200 target 49000', 'long btc $500 3x stop 44200 target 49000'],
    ],
    ['short btc risk 200 at 43000 stop 46000', 'below', ['sell stop btc 43000 risk 200 stop 46000', 'short btc risk 200 stop 46000']],
  ])('asks whether “%s” waits or goes in now', (line, way, choices) => {
    const { draft, problems, next } = createSay({ ...deps, positions: now([]) })(line, null);
    expect(draft).toBeNull();
    expect(problems).toEqual([
      { field: 'price', words: expect.stringMatching(`is ${way} the price. Wait for it, or go in now\\?$`), weight: 'stops' },
    ]);
    expect(next).toEqual(choices);
  });

  // Catches: a breakout in any words that this reader doesn't know, made into an order of now.
  it.each([
    'long btc risk 200 stop entry 47000 stop 44200',
    'short btc risk 200 stop 46000 stop entry 43000',
    'long btc risk 200 stop limit 47000 stop 44200',
    'long btc risk 200 stop 44200 break even at 47000',
  ])('never opens “%s” at once', (line) => {
    const { draft, problems } = createSay({ ...deps, positions: now([]) })(line, null);
    expect(draft).toBeNull();
    expect(problems).toMatchObject([{ weight: 'stops' }]);
  });

  // Catches: a size in dollars taken for granted where the exchange doesn't say how large a trade can be at all.
  it('asks when the most a trade can be isn’t known', () => {
    const open = listed.map((one) => (one.id === 'BTC-PERP' ? { ...one, maxLeverage: null } : one));
    const { draft, problems } = createSay({ ...deps, markets: now(open) })('long btc 500 stop 44200', null);
    expect(draft).toBeNull();
    expect(problems[0]?.words).toMatch(/^Dollars or coins\?/);
  });
});

// Catches: "sell 1000 XRP over 30 minutes TWAP" read as a sale at a price of 30, or a time read as a second size.
describe('an order over time, or for later', () => {
  const plainly = /^An order goes in at once here\. It can’t be spread over time or wait for one\. Leave out “(.+)”\. \.$/;
  refuses('sell 1000 xrp over 30 minutes TWAP', plainly);
  refuses('close half sol twap 30m', plainly, [{ do: 'close', market: 'SOL-PERP', share: '0.5' }]);
  refuses('30m twap long btc $500 stop 44000', plainly, [{ do: 'open', market: 'BTC-PERP', side: 'long' }]);
  refuses('buy $100 sol every day', plainly);
  refuses('close sol in the next 2 hours', plainly, [{ do: 'close', market: 'SOL-PERP', share: '1' }]);
  refuses('long sol $500 stop 55 tomorrow', plainly);
  refuses('close sol at 15:30', plainly);
  // A million and a coin stay what they are.
  reads('long btc for $1m stop 44000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '1000000' },
    kind: 'market',
    stop: '44000',
    target: 'none',
  });
});

// Catches: "close my eth perp" answered with "I don’t know “perp”", and "… half" offered in its place, so that Enter closed half of it.
describe('a future called by its name and the word perp', () => {
  reads('close my eth perp', { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' });
  reads('close half my eth perp', { do: 'close', market: 'ETH-PERP', share: '0.5', kind: 'market' });
  reads('stop on my btc perp at 44000', { do: 'protect', market: 'BTC-PERP', stop: '44000', target: 'keep' });
  reads('long 0.1 btc perp at 44800 stop 44000', {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'base', amount: '0.1' },
    kind: 'limit',
    price: '44800',
    stop: '44000',
    target: 'none',
  });
  refuses('close my perp', /perp/);
});

// Catches: "stop on half of link at 8.6" answered with "Close half of LINK at market", so that Enter ended the half that should have been
// protected. No type tells a stop from a sale here, and every one of these lines was read without a word of doubt.
describe('a stop or a target sells and buys nothing', () => {
  // link is held long at 7.5525, eth short at 1470.1
  const held = [
    ['link', 'long', 'stop', '7'],
    ['link', 'long', 'target', '8'],
    ['eth', 'short', 'stop', '1520'],
    ['eth', 'short', 'target', '1400'],
  ] as const;
  const market = (coin: string) => `${coin.toUpperCase()}-PERP`;
  const names = { stop: ['stop', 'stop loss', 'sl', 'set a stop', 'put my stop'], target: ['target', 'take profit', 'tp', 'take profits'] };

  it.each(held)('%s %s, %s: says for a part that it covers all of it', (coin, side, what, at) => {
    const lines = ['half', 'half of', 'half of my', 'a third of', '25%', '50% of', '2', '2 of', '$20 of'].flatMap((part) => [
      ...names[what].flatMap((name) => [`${name} on ${part} ${coin} at ${at}`, `${name} at ${at} on ${part} ${coin}`]),
      `${what} ${part} ${coin} at ${at}`,
      `${what} for ${part} ${coin} ${side} at ${at}`,
      `move ${what} on ${part} ${coin} to ${at}`,
    ]);
    const behind = ['half', 'for half', 'on 50%', 'for 2'].flatMap((part) => [
      `${coin} ${what} ${at} ${part}`,
      `my ${coin} ${what} at ${at} ${part}`,
    ]);
    for (const line of [...lines, ...behind, `half ${coin} ${what} ${at}`, `half of ${coin} ${what} at ${at}`]) {
      const { draft, problems, next } = read(line, {});
      expect([line, draft, problems.map((one) => one.words), next]).toEqual([
        line,
        null,
        [`A ${what} here covers all of your ${coin.toUpperCase()} ${side}, not a part of it.`],
        [`${coin} ${what} ${at}`],
      ]);
    }
  });

  it.each(held)('%s %s, %s: sets it where all of it is said', (coin, side, what, at) => {
    const want = { do: 'protect', market: market(coin), stop: 'keep', target: 'keep', [what]: at };
    const all = ['', 'all ', 'all of ', 'all my ', '100% of '].flatMap((part) =>
      names[what].map((name) => `${name} on ${part}${coin} at ${at}`),
    );
    for (const line of [
      ...all,
      `${coin} ${side} ${what} ${at}`,
      `${what} on my ${coin} ${side} at ${at}`,
      `move ${what} on ${coin} to ${at}`,
    ])
      expect([line, read(line, { lastRisk: true }).draft]).toEqual([line, want]);
  });

  // Two things, said one after the other: half goes now, and the stop is for the rest.
  it.each([
    ['sell half btc, stop to entry', 'entry'],
    ['sell half btc stop to entry', 'entry'],
    ['sell half btc, stop 44000', '44000'],
    ['sell half of my btc and move the stop to 44000', '44000'],
    ['close half btc, stop 44000', '44000'],
    ['half off btc, stop 44000', '44000'],
  ])('“%s” still does both', (line, stopTo) => {
    const { draft, problems } = read(line, {});
    expect([draft, problems]).toEqual([{ do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market', stopTo }, []]);
  });

  // Now, or at that price? Both can be meant, and only the harmless one is offered.
  it.each([
    ['sell half link stop 7', 'link stop 7'],
    ['sell link stop 7', 'link stop 7'],
    ['sell 20 link at 7 stop', 'link stop 7'],
    ['sell link target 8', 'link target 8'],
    ['buy eth stop 1520', 'eth stop 1520'],
    ['buy half eth target 1400', 'eth target 1400'],
    ['close half link target 8', 'link target 8'],
    ['close link at 7 stop', 'link stop 7'],
    ['add link stop 7', 'link stop 7'],
  ])('asks about “%s”', (line, way) => {
    const { draft, problems, next } = read(line, { lastRisk: true });
    expect([draft, problems[0]?.words]).toEqual([null, expect.stringMatching(/\?/)]);
    expect(next).toEqual([way]);
  });

  it.each([
    ['sell stop link 7', 'link', '7'],
    ['buy stop eth 1520', 'eth', '1520'],
    ['add a stop to link at 7', 'link', '7'],
    ['stop out link at 7', 'link', '7'],
    ['stop selling link at 7', 'link', '7'],
    ['protect link at 7', 'link', '7'],
  ])('“%s” is that stop', (line, coin, at) => {
    expect(read(line, {}).draft).toEqual({ do: 'protect', market: market(coin), stop: at, target: 'keep' });
  });

  it('opens nothing for a stop and a target without a trade, and nothing for the amount beside them', () => {
    for (const line of ['sol stop 55 target 65', 'stop 55 target 65 on 20 sol', 'stop on my sol long at 55'])
      expect([line, read(line, { as: 'new', lastRisk: true })]).toMatchObject([
        line,
        { draft: null, next: [], problems: [{ field: 'market' }] },
      ]);
    expect(read('stop 7 target 8 on 20 link', {})).toMatchObject({ draft: null, next: ['link stop 7 target 8'] });
  });

  // "stop to entry" stood behind words that weren't understood, and one press closed half.
  it('goes on with nothing while it doesn’t know a word', () => {
    for (const line of ['alert on half of link at 8', 'cover half of link at 7', 'trailing stop on half of link at 7'])
      expect([line, read(line, {}).next, read(line, {}).draft]).toEqual([line, [], null]);
  });
});

// Catches: "short 5 ant stop 40" answered with "I can’t read all of that", or with a trade whose stop goes off at once.
it.each([
  ['short 5 sol stop 20', 'A short’s stop goes above the price, 57.502.'],
  ['short 5 sol stop 5', 'A short’s stop goes above the price, 57.502.'],
  ['long 5 sol stop 70', 'A long’s stop goes below the price, 57.502.'],
  ['long 5 sol stop 700', 'A long’s stop goes below the price, 57.502.'],
  ['short 5 sol stop 60 target 70', 'A short’s target goes below the price, 57.502.'],
  ['short 5 sol at 60 stop 59', 'A short’s stop goes above its entry, 60.'],
])('says of “%s” on which side it goes', (line, words) => {
  const { problems, next } = read(line, { as: 'new' });
  expect([problems.filter((one) => one.weight === 'stops').map((one) => one.words), next]).toEqual([[words], []]);
});
