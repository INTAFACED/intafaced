/** Sentences said the way people talk, read by the rules and the shipped model together: the order that was meant, or none at all. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import type { Market, MarketId } from '../../plug';
import { sayCore } from './reader';
import { mul, ONE, parse, type Look, type Mine } from './seen';
import { hear, learned } from './talk-both';

const PRICES: Record<MarketId, [price: string, base: string, name: string]> = {
  'BTC-PERP': ['49300', 'BTC', 'Bitcoin'],
  'BTC-USDC': ['49300', 'BTC', 'Bitcoin'],
  'ETH-PERP': ['1580', 'ETH', 'Ethereum'],
  'ETH-USDC': ['1580', 'ETH', 'Ethereum'],
  'SOL-PERP': ['60.1', 'SOL', 'Solana'],
  'HYPE-PERP': ['69', 'HYPE', 'Hyperliquid'],
  'LINK-PERP': ['7.8', 'LINK', 'Chainlink'],
  'DOGE-PERP': ['0.0474', 'DOGE', 'Dogecoin'],
  'xyz:GOLD-PERP': ['3600', 'GOLD', 'Gold'],
};
const listed: Market[] = Object.entries(PRICES).map(([id, [price, base, name]]) => ({
  id,
  base,
  quote: 'USDC',
  name,
  kind: id.endsWith('USDC') ? 'spot' : 'perp',
  group: base === 'GOLD' ? 'metal' : 'crypto',
  open: true,
  closed: null,
  maxLeverage: id.endsWith('USDC') ? null : 20,
  sizeStep: base === 'DOGE' ? '1' : '0.0001',
  priceStep: () => (Number(price) > 1000 ? '1' : Number(price) > 1 ? '0.001' : '0.000001'),
  minValue: '10',
}));
const held = (market: MarketId, dir: 1 | -1, amount: string, profit: string, stop: string | null) => ({
  market,
  dir,
  size: parse(amount),
  cost: mul(parse(amount), parse(PRICES[market]![0])),
  profit: parse(profit),
  lev: 5n * ONE,
  iso: null,
  stop: stop ? { price: parse(stop) } : null,
  target: null,
});
const mine: Mine = {
  pos: [held('BTC-PERP', 1, '0.02', '12', '47100'), held('ETH-PERP', 1, '0.5', '-25', '1500'), held('SOL-PERP', -1, '10', '18', null)],
  coins: [],
  orders: [{ market: 'BTC-PERP', id: '1', side: 'buy', price: '45000' }],
  watch: [],
  setting: () => ({ lev: 5n * ONE, mode: 'cross' }),
  lastRisk: null,
  money: { equity: parse('10000'), free: () => parse('7000') },
};
const look: Look = {
  market: (id) => listed.find((m) => m.id === id) ?? null,
  mark: (id) => (PRICES[id] ? parse(PRICES[id][0]) : null),
  best: (id) => ({ bid: PRICES[id] ? parse(PRICES[id][0]) : null, ask: PRICES[id] ? parse(PRICES[id][0]) : null }),
};
const lines = (sentence: string): string[] | null => {
  const heard = hear(mine, look, listed, sentence, {
    owns: true,
    here: null,
    strict: (line) => sayCore(mine, look, listed, line, null, { owns: true }),
  });
  return heard && heard.wants.map((w) => (w.is === 'ask' ? '?' : w.is === 'order' && !w.said.draft ? `… ${w.line}` : w.line));
};
beforeAll(() => {
  const file = readFileSync(join(__dirname, 'talk-net.bin'));
  learned(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
});

// Catches: a rule, a word list or a model file that turns an ordinary sentence into another order than the one that was said. "…": something is still asked,
// "?": it asks what was meant, and nothing behind the sentence: it is no order.
it.each<[string, ...string[]]>([
  ['put 200 bucks on eth going up and get me out if it drops 3 percent', 'long ETH-PERP $200 stop 3%'],
  ['hol mir fünfzig dollar bitcoin', 'buy BTC-USDC $50'],
  ['grab me a hundred of link', '… long LINK-PERP $100'],
  ['buy 0.5 eth', 'buy exactly 0.5 ETH-USDC'],
  ['short sol with 300, 5x, stop at 63', 'short SOL-PERP $300 5x stop 63'],
  ['long btc 500 dollars stop 2 percent target 6 percent', 'long BTC-PERP $500 stop 2% target 6%'],
  ['fuffzig auf doge mit nem zehner hebel', '… long DOGE-PERP $50 10x'],
  ['buy 100 bucks of bitcoin, no wait, make it 200', 'buy BTC-USDC $200'],
  ['long eth for 200, sorry, short', '… short ETH-PERP $200'],
  ['200 in ether, nee doch lieber in solana', '… long SOL-PERP $200'],
  ['500 long on gold no hang on 300', '… long xyz:GOLD-PERP $300'],
  ['get rid of half my eth', 'close 50% ETH-PERP'],
  ['mach mein bitcoin zu', 'close BTC-PERP'],
  ['close my short', 'close SOL-PERP'],
  ['close everything thats losing', 'close ETH-PERP'],
  ['alles zu außer bitcoin', 'close everything except BTC-PERP'],
  ['sell a third of my bitcoin', 'close 33.3333333333333333% BTC-PERP'],
  ['nimm bei eth zweihundert dollar raus', 'close $200 ETH-PERP'],
  ['move my btc stop to break even', 'BTC-PERP stop entry'],
  ['stopp bei sol auf 63', 'SOL-PERP stop 63'],
  ['take the stop off my eth', 'ETH-PERP no stop'],
  ['put a target of 1700 on my eth', 'ETH-PERP target 1700'],
  ['turn my sol short around', 'flip SOL-PERP'],
  ['buy btc if it drops to 45500, 300 bucks', 'buy BTC-USDC $300 at 45500'],
  ['kauf eth für 200 wenn er auf 1500 fällt', 'buy ETH-USDC $200 at 1500'],
  ['short btc at 52000 with 400', '… short BTC-PERP $400 at 52000'],
  ['tell me when sol hits 70', 'tell me when sol rises to 70'],
  ['sag bescheid wenn bitcoin unter 45 fällt', 'tell me when btc falls to 45000'],
  ['cancel the bitcoin order', 'cancel BTC-PERP'],
  ['move my bitcoin order to 46000', 'move btc order to 46000'],
  [
    'half my eth out, move the bitcoin stop to 48 and grab 200 of link',
    'close 50% ETH-PERP',
    'BTC-PERP stop 48000',
    '… long LINK-PERP $200',
  ],
  ['hundert in bitcoin und hundert in ether', 'buy BTC-USDC $100', 'buy ETH-USDC $100'],
  ['buy some bitcoin', '… buy BTC-USDC'],
  ['100 euros of bitcoin', '?'],
  ['close one of my longs', '?'],
  ['wie viel hab ich noch frei'],
  ['my brother says sell everything'],
  ['should i short solana here'],
  ['i sold my eth last week'],
  ['ich glaub bitcoin geht hoch'],
  ['dont sell my eth'],
  ['wär ich mal bei 40 rein'],
  ['buy 500 of eth, actually forget it'],
  ['what if bitcoin falls 10 percent'],
])('reads "%s"', (sentence, ...want) => {
  expect(lines(sentence)).toEqual(want);
});
