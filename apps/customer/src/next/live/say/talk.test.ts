/** Sentences said the way people talk, read by the whole reader with the shipped model, as somebody at the app gets them: the order that was meant, or none at all. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import type { Market, MarketId } from '../../plug';
import { say } from './reader';
import { mul, ONE, parse, type Look, type Mine } from './seen';
import { learned } from './talk-both';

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
  const said = say(mine, look, listed, sentence, null, { owns: true, talk: true }),
    // A line in the short form is an order by itself, without a sentence behind it.
    heard = said.heard ?? (said.draft ? { wants: [{ is: 'order' as const, line: JSON.stringify(said.draft), said }] } : null);
  return heard && heard.wants.map((w) => (w.is === 'ask' ? '?' : w.is === 'order' && !w.said.draft ? `… ${w.line}` : w.line));
};
beforeAll(() => {
  const file = readFileSync(join(__dirname, 'talk-net.bin'));
  learned(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
});

// Catches: a rule, a word list or a model file that turns an ordinary sentence into another order than the one that was said. "…": something is still asked,
// "?": it asks what was meant, and nothing behind the sentence: it is no order.
it.each<[string, ...string[]]>([
  ['put 200 bucks on eth going up and get me out if it drops 3 percent', 'long ETH-PERP $200 stop 1533'],
  ['hol mir fünfzig dollar bitcoin', 'buy BTC-USDC $50'],
  ['grab me a hundred of link', '… long LINK-PERP $100'],
  [
    'buy 0.5 eth',
    JSON.stringify({
      do: 'open',
      market: 'ETH-USDC',
      side: 'long',
      size: { in: 'base', amount: '0.5' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    }),
  ],
  ['short sol with 300, 5x, stop at 63', 'short SOL-PERP $300 5x stop 63'],
  [
    'long btc 500 dollars stop 2 percent target 6 percent',
    JSON.stringify({
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'quote', amount: '500' },
      kind: 'market',
      stop: '48314',
      target: '52258',
    }),
  ],
  ['fuffzig long auf doge mit nem zehner hebel', '… long DOGE-PERP $50 10x'],
  // Up or down wasn't said, and a leverage goes either way.
  ['fuffzig auf doge mit nem zehner hebel', '?'],
  ['buy 100 bucks of bitcoin, no wait, make it 200', 'buy BTC-USDC $200'],
  ['long eth for 200, sorry, short', '… short ETH-PERP $200'],
  ['200 in ether, nee doch lieber in solana', '… long SOL-PERP $200'],
  ['500 long on gold no hang on 300', '… long xyz:GOLD-PERP $300'],
  ['get rid of half my eth', 'close 50% ETH-PERP'],
  ['mach mein bitcoin zu', 'close BTC-PERP'],
  ['close my short', 'close SOL-PERP'],
  ['close everything thats losing', 'close ETH-PERP'],
  ['alles zu außer bitcoin', 'close everything except BTC-PERP'],
  ['sell a third of my bitcoin', 'close 33.33% BTC-PERP'],
  ['nimm bei eth zweihundert dollar raus', 'close $200 ETH-PERP'],
  ['move my btc stop to break even', 'BTC-PERP stop entry'],
  ['stopp bei sol auf 63', 'SOL-PERP stop 63'],
  ['take the stop off my eth', 'ETH-PERP no stop'],
  ['put a target of 1700 on my eth', JSON.stringify({ do: 'protect', market: 'ETH-PERP', stop: 'keep', target: '1700' })],
  ['turn my sol short around', 'flip SOL-PERP'],
  ['buy btc if it drops to 45500, 300 bucks', 'buy BTC-USDC $300 at 45500'],
  ['kauf eth für 200 wenn er auf 1500 fällt', 'buy ETH-USDC $200 at 1500'],
  ['short btc at 52000 with 400', '… short BTC-PERP $400 at 52000'],
  ['tell me when sol hits 70', 'tell me when sol rises to 70'],
  ['sag bescheid wenn bitcoin unter 45 fällt', 'tell me when btc falls to 45000'],
  ['cancel the bitcoin order', JSON.stringify({ do: 'cancel', orders: 'all', market: 'BTC-PERP' })],
  ['move my bitcoin order to 46000', 'move btc order to 46000'],
  [
    'half my eth out, move the bitcoin stop to 48 and grab 200 of link',
    'close 50% ETH-PERP',
    'BTC-PERP stop 48000',
    '… long LINK-PERP $200',
  ],
  ['hundert in bitcoin und hundert in ether', 'buy BTC-USDC $100', 'buy ETH-USDC $100'],
  // A loss or a gain in dollars, and how far from here.
  ["300 into hype and get me out if I'm down 30 bucks", 'long HYPE-PERP $300 stop 62.1'],
  ['500 dollars short on gold, out if im down 25, and if im up 75 out too', 'short xyz:GOLD-PERP $500 stop 3779 target 3060'],
  ['stopp bei eth so, dass ich höchstens 35 dollar verliere', 'ETH-PERP stop 1510'],
  ['if eth costs me another 10 dollars i want out', 'ETH-PERP stop 1510'],
  ['tell me if bitcoin drops a grand from here', 'tell me when btc falls to 48300'],
  ['kann ich bei meinem sol short mehr als 600 dollar verlieren?'],
  // In parts, and more than one at a time.
  ['close half of my eth now and the rest at 1700', 'close 50% ETH-PERP', 'close 50% ETH-PERP at 1700'],
  ['200 of eth in total, half at 1550 and half at 1500', 'buy ETH-USDC $100 at 1550', 'buy ETH-USDC $100 at 1500'],
  ['add 100 to my sol trade', '?'],
  ['double my sol short', '… short exactly 10 SOL-PERP'],
  ['put a 5 percent target on both my winners', 'BTC-PERP target 51765', 'SOL-PERP target 57.095'],
  // What stays as it is, and what was taken back.
  ['take the stop off bitcoin aber das kursziel bitte drinlassen', 'BTC-PERP no stop'],
  ['nimm den stopp bei 1500 raus aber bitte nicht den bei bitcoin', '?'],
  ['set my eth stop at 1540 but dont touch my btc stop', 'ETH-PERP stop 1540'],
  ['close sol at 55, no actually right now', 'close SOL-PERP'],
  ['ditch the eth long and go short instead', 'flip ETH-PERP'],
  ['long eth 200 at 3x, 3 is too much for me, 2x', '?'],
  // What somebody puts in is the size, and no risk.
  ['gold long 200 dollar einsatz', '… long xyz:GOLD-PERP $200'],
  ['mach mal gold long zweihundertfünfzig zehn prozent ziel', '… long xyz:GOLD-PERP $250 target 3960'],
  // What goes in is their own money, before the leverage.
  ['long btc 5x with 100 dollars margin', '… long BTC-PERP $500 5x'],
  ['another 75 bucks of margin on eth', 'add $75 margin to ETH-PERP'],
  // How dear it may be, and it costs less now.
  ['buy eth for 200 but not above 1600', '?'],
  ['kauf eth für 200 aber höchstens zu 1500', 'buy ETH-USDC $200 at 1500'],
  // Figures the way they are typed and said.
  ['buy 1/2 eth', 'buy exactly 0.5 ETH-USDC'],
  ['sell 3/4 of my eth', 'close 75% ETH-PERP'],
  ['buy 2k5 of bitcoin', 'buy BTC-USDC $2500'],
  ['target for eth one seven fifty', 'ETH-PERP target 1750'],
  ['btc stop forty eight two fifty', 'BTC-PERP stop 48250'],
  ['put the stop on my sol short at 62 fifty', '?'],
  ['eth sl/tp 1490/1720', 'ETH-PERP stop 1490 target 1720'],
  // "Drop" and "take" aren't always what they sound like, and neither is a word nobody knows.
  ['drop a hundred on eth', 'buy ETH-USDC $100'],
  ['sol sieht gut aus, nimm 100', '?'],
  ['drop zorx on sol'],
  ['short everything', '?'],
  ['bye 100 dollars of eth', 'buy ETH-USDC $100'],
  ['lnog eth 100 stpo 1500', 'long ETH-PERP $100 stop 1500'],
  // Which of theirs, and which not.
  ['halt den sol short, aber mach btc und eth zu', 'close BTC-PERP', 'close ETH-PERP'],
  ['remove all stops', 'BTC-PERP no stop', 'ETH-PERP no stop'],
  ['sell btc at 53 or 46 whichever comes first', '?'],
  ['make my eth position 1 eth', '… long exactly 0.5 ETH-PERP'],
  ['notify me if my eth trade is down 50 dollars', '?'],
  ['btc 100 at 48k 100 at 47k and 100 at 46k', 'buy BTC-USDC $100 at 48000', 'buy BTC-USDC $100 at 47000', 'buy BTC-USDC $100 at 46000'],
  // Written out before anybody reads it: money of their own, steps, and the way a trade stands.
  ['100 bucks of btc and 200 of sol', 'buy BTC-USDC $100', '… long SOL-PERP $200'],
  ['eth tp 50% 1700, rest 1800', 'close 50% ETH-PERP at 1700', 'close ETH-PERP at 1800'],
  ['short sol with 200 of my own money at 5x', '… short SOL-PERP $1000 5x'],
  ['triple my sol short', '… short exactly 20 SOL-PERP'],
  ['set the stop on my eth 1 percent tighter', 'ETH-PERP stop 1515'],
  ['stop on all my longs at entry', 'BTC-PERP stop entry', 'ETH-PERP stop entry'],
  ['make my eth leverage half', '?'],
  ['forget the btc thing, buy 100 of eth', 'buy 100 of eth'],
  ["don't buy ether yet, wait till it's back down to fifteen hundred then buy one", '?'],
  ['cancel my btc order and put it at 44k instead', 'move btc order to 44000'],
  // Told, not moved. And who expects a fall buys nothing.
  ['cancel the order at 45k and let me know if btc hits 46k instead', 'cancel BTC-PERP', 'tell me when btc falls to 46000'],
  ['gold is about to crash, get me in with 300', '… short xyz:GOLD-PERP $300'],
  ['i dont think sol will drop, get me in for 200', '?'],
  // Passed already, more than there is, a market nobody named, one of two prices, other money.
  ['buy btc if it falls to 60000', '?'],
  ['sell 2 eth', '?'],
  ['short the weakest one', '?'],
  ['btc stop 47k oder 48k', '?'],
  ['let my winners run'],
  ['kauf für 300 mäuse btc', 'buy BTC-USDC $300'],
  // What nothing here can do, and what hangs on something that got lost: never something else instead, and never at once.
  ['close my trades at 5pm', '?'],
  ['buy 50 of btc every day', '?'],
  ['put a 3 percent trailing stop on btc', '?'],
  ['close everything if im down 100 overall', '?'],
  ['close everything if btc drops to 46k', '?'],
  ['close my oldest trade', '?'],
  ['my stop on btc is at 47100 already'],
  // The stop, or the order that waits?
  ['could you change my btc to 48k', '?'],
  ['buy some bitcoin', '?'],
  ['100 euros of bitcoin', '?'],
  ['close one of my longs', '?'],
  ['wie viel hab ich noch frei'],
  ['my brother says sell everything', '?'],
  ['should i short solana here'],
  ['i sold my eth last week'],
  ['ich glaub bitcoin geht hoch'],
  ['dont sell my eth'],
  ['wär ich mal bei 40 rein'],
  ['buy 500 of eth, actually forget it'],
  ['what if bitcoin falls 10 percent'],
  ["cancel den offenen BTC buy, hab's mir anders überlegt", 'cancel BTC-PERP'],
])('reads "%s"', (sentence, ...want) => {
  expect(lines(sentence)).toEqual(want);
});
