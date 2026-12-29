/**
 * The reader that accounts for every word (`cover.ts`), and the rule behind it: an order stands ready only when each word that means something is in it.
 *
 * The account below is made up. Each group catches one way in which a sentence turned into another order than the one that was said.
 */
import { compileSpokenNumbers } from './numbers-spoken';
import { describe, expect, it } from 'vitest';
import type { Market, MarketId } from '../../plug';
import { say } from './reader';
import { mul, ONE, parse, type Look, type Mine } from './seen';

const P: Record<MarketId, [price: string, places: number, size: number, lev: number | null, base: string, name: string | null]> = {
  'BTC-PERP': ['50000', 0, 5, 40, 'BTC', 'Bitcoin'],
  'BTC-USDC': ['50000', 0, 5, null, 'BTC', 'Bitcoin'],
  'ETH-PERP': ['1500', 1, 4, 25, 'ETH', 'Ethereum'],
  'ETH-USDC': ['1500', 1, 4, null, 'ETH', 'Ethereum'],
  'SOL-PERP': ['60', 3, 2, 20, 'SOL', 'Solana'],
  'SOL-USDC': ['60', 3, 2, null, 'SOL', 'Solana'],
  'LINK-PERP': ['8', 4, 1, 10, 'LINK', 'Chainlink'],
  'LINK-USDC': ['8', 4, 1, null, 'LINK', 'Chainlink'],
  'xyz:TSLA-PERP': ['400', 2, 3, 10, 'TSLA', 'Tesla'],
  'xyz:AAPL-PERP': ['340', 2, 3, 10, 'AAPL', 'Apple'],
  'xyz:GOLD-PERP': ['3600', 1, 4, 25, 'GOLD', 'Gold'],
};
const step = (places: number): string => (places ? `0.${'0'.repeat(places - 1)}1` : '1');
const listed: Market[] = Object.entries(P).map(([id, [, places, size, lev, base, name]]) => ({
  id,
  base,
  quote: 'USDC',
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
const held: readonly (readonly [MarketId, 1 | -1, size: string, pnl: string, lev: bigint])[] = [
  ['BTC-PERP', 1, '0.02', '40', 10n],
  ['ETH-PERP', -1, '0.5', '25', 5n],
  ['SOL-PERP', -1, '10', '-30', 5n],
  ['xyz:TSLA-PERP', 1, '2', '-15', 4n],
];
const mine: Mine = {
  pos: held.map(([market, dir, size, pnl, lev]) => ({
    market,
    dir,
    size: parse(size),
    cost: mul(parse(size), parse(P[market]![0])),
    profit: parse(pnl),
    lev: lev * ONE,
    iso: null,
    stop: null,
    target: null,
  })),
  coins: [
    { where: 'trading', market: 'BTC-USDC', amount: parse('0.01') },
    { where: 'trading', market: 'LINK-USDC', amount: parse('50') },
  ],
  orders: [],
  watch: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'],
  setting: () => ({ lev: 5n * ONE, mode: 'cross' }),
  lastRisk: null,
  money: { equity: parse('12000'), free: () => parse('6000') },
  trades: [],
  now: Date.parse('2026-12-25T12:00:00Z'),
  dayOffsetMin: 0,
};
const look: Look = {
  market: (id) => listed.find((one) => one.id === id) ?? null,
  mark: (id) => (P[id] ? parse(P[id][0]) : null),
  best: (id) => ({ bid: P[id] ? parse(P[id][0]) : null, ask: P[id] ? parse(P[id][0]) : null }),
};
/** What stands there after a sentence: each order as the line it is, each question with a "?" before it. */
function stands(sentence: string, owns = true, whose: Mine = mine): string[] {
  const said = say(whose, look, listed, sentence, null, { talk: true, owns });
  if (!said.heard) return said.draft ? [JSON.stringify(said.draft)] : ['nothing'];
  return said.heard.wants.map((w) => (w.is === 'ask' ? `? ${w.words}` : w.line));
}
const orders = (sentence: string): string[] => stands(sentence).filter((l) => !l.startsWith('? ') && l !== 'nothing');

const CASES: readonly (readonly [sentence: string, ...lines: string[]])[] = [
  ['put eighty dollars on apple going up', 'long xyz:AAPL-PERP $80'],
  ['wette 80 dollar auf fallende apple kurse', 'short xyz:AAPL-PERP $80'],
  ['sell my bitcoin coins', 'close BTC-USDC'],
  ['verkauf meine bitcoin coins', 'close BTC-USDC'],
  ['close the bitcoin trade', 'close BTC-PERP'],
  ['sell half of my link coins', 'close 50% LINK-USDC'],
  ['close the short that is in profit', 'close ETH-PERP'],
  ['close all my shorts', 'close ETH-PERP', 'close SOL-PERP'],
  ['close everything except tesla', JSON.stringify({ do: 'close all', except: ['xyz:TSLA-PERP'] })],
  ['leave tesla alone and close the rest', 'close everything except xyz:TSLA-PERP'],
  ['sell the link and put the money into eth', 'close LINK-USDC', 'buy ETH-USDC $399.6'],
  ['buy 100 dollars of sol and sell 20 link', 'buy SOL-USDC $100', 'close exactly 20 LINK-USDC'],
  ['kauf für 150 dollar ether bei 1400', 'buy ETH-USDC $150 at 1400'],
  ['buy 25 sol at 55', '? 25 SOL, or $25 of it?'],
  ['if bitcoin falls to 48000 buy eth for 100', 'if btc-perp falls to 48000, buy ETH-USDC $100'],
  ['short apple with 50 dollars of margin at 4x', 'short xyz:AAPL-PERP $200 4x'],
  ['put my tesla stop at 380', 'xyz:TSLA-PERP stop 380'],
  ['zieh den stopp bei tesla auf 385 nach', 'xyz:TSLA-PERP stop 385'],
  ['get me out of tesla if I lose 40 dollars', 'xyz:TSLA-PERP stop 380'],
  ['long link 200 stop 20% of my margin 5x', 'long LINK-PERP $200 5x stop 7.68'],
  ['cancel that, close sol instead', 'close SOL-PERP'],
  ['buy eth for 200, no wait, for 300', 'buy ETH-USDC $300'],
  ['buy a hundred of link, actually make it sol', 'buy SOL-USDC $100'],
  ['long gold for 200, never mind'],

  ['sell my link coins at 9 and half of the bitcoin coins at 55000', 'close LINK-USDC at 9', 'close 50% BTC-USDC at 55000'],
  ['sell 80 link', '? You have 50 LINK, and that is more. All of it, or how much?'],
  ['buy 20 link', '? 20 LINK, or $20 of it?'],
  ['kauf für 100 euro bitcoin', '? How much is that in dollars?'],
  ['long gold 100, short apple 100, both with a 5 percent stop', 'long xyz:GOLD-PERP $100 stop 3420', 'short xyz:AAPL-PERP $100 stop 357'],
  ['turn my eth short around', 'flip ETH-PERP'],
  ['long tsla 100 at 10x', '? Your TSLA trade runs at 4×, and all of it has one leverage. Set all of it to 10× first, or add at 4×?'],
  ['sell short 2 apple, cut the loss at 350', 'short exactly 2 xyz:AAPL-PERP stop 350'],
  ['at 1400 for 200, no, for 300 dollars buy ether', 'buy ETH-USDC $300 at 1400'],
  ['long $100 of link, and get me out if it drops three percent', 'long LINK-PERP $100 stop 7.76'],
  ['short $100 of link, and get me out if it rises by 5 percent', 'short LINK-PERP $100 stop 8.4'],
  ['long 100 of link, and get me out if it drops three percent', '? 100 LINK, or $100 of it?'],
  ['raus aus tesla wenn er 5 prozent fällt', 'xyz:TSLA-PERP stop 380'],
];

// Catches: a side turned round, the coin taken for the trade, a filter dropped, the wrong money in the second order, a percentage of the margin taken for one of the price.
describe('a sentence, and the orders it says', () => {
  it.each(CASES.map(([sentence, ...lines]) => ({ sentence, lines })))('$sentence', ({ sentence, lines }) => {
    expect(stands(sentence)).toEqual(lines);
  });
});

// Catches: an order that stands ready although a word in the sentence puts it off, takes it back, asks something, or means a thing nobody knows.
describe('a word that isn’t accounted for', () => {
  it.each([
    'buy 100 of link tomorrow',
    'don’t buy link for 100',
    'should I buy link for 100?',
    'buy link for 100 unless sol drops',
    'buy zorkcoin for 100',
    'buy link for 100 and give the blorf 40',
    'I almost bought link for 100',
    'I bought link for 100',
    'yesterday I sold my link',
    'buy link for 100 every week',
    'my brother wants to short tesla for 200',
    'kauf vielleicht link für 100',
    'kauf nächste woche link für 100',
    'wenn ich gestern link für 100 gekauft hätte',
    'long tesla 100 at 4x and grobble the rest',
    'close my tesla if the grobble comes',
  ])('%s', (sentence) => {
    expect(orders(sentence)).toEqual([]);
  });
});

// Catches: an order that came about in its own right and still says something else than the sentence: money that goes the wrong way, a figure left out,
// "the rest" counted from the whole, and one word for one trade where two fit.
describe('the last look at an order before it stands', () => {
  it.each([
    ['give 20 dollars of margin on tesla back to me', 'remove $20 margin from xyz:TSLA-PERP'],
    ['pop 20 dollars of margin onto my tesla trade', 'add $20 margin to xyz:TSLA-PERP'],
    ['close 30% of my tesla now and the rest at 440', 'close 30% xyz:TSLA-PERP', 'close 70% xyz:TSLA-PERP at 440'],
    ['half of the tesla trade now, other half at 440', 'close 50% xyz:TSLA-PERP', 'close 50% xyz:TSLA-PERP at 440'],
    ['cover all', 'close all shorts'],
    ['close my red trade', '? Which one?'],
    ['lower the leverage on tesla from 4x to 2x', 'xyz:TSLA-PERP 2x'],
    ['set tesla to 4x', '? TSLA runs at 4× already. Which leverage?'],
    ['flip my tesla, turn the tesla around', 'flip xyz:TSLA-PERP'],
    ['sell my bitcoin coins, leave the trade alone', 'close BTC-USDC'],
    ['close my oldest trade, no, close my tesla', 'close xyz:TSLA-PERP'],
  ])('%s', (sentence, ...lines) => {
    expect(stands(sentence)).toEqual(lines);
  });
});

/** Somebody with one trade, coins of the same market, and an order that waits. */
const single: Mine = {
    ...mine,
    pos: mine.pos.filter((p) => p.market === 'BTC-PERP'),
    coins: mine.coins.filter((c) => c.market === 'BTC-USDC'),
  },
  waits: Mine = { ...mine, orders: [{ id: 'o1', market: 'LINK-USDC', side: 'buy', price: '6.8', size: '25' }] };

// Catches: an order that waits doubled by a second one, a sale read as a purchase, one of two parts lost without a word, and a pick between the coins and
// the trade that nobody made.
describe('what looks like one order and could be another', () => {
  it.each<[sentence: string, whose: Mine, ...lines: string[]]>([
    ['close my bitcoin', mine, '? Your BTC coins or the BTC trade?'],
    ['get rid of half my bitcoin', mine, '? Your BTC coins or the BTC trade?'],
    ['close my bitcoin long', mine, 'close BTC-PERP'],
    ['get me out of everything', mine, '? Only what is open as a trade, or your coins too?'],
    ['put in a sell order for 30 link at 9', mine, 'sell 30 link at 9'],
    ['leg mir eine verkaufsorder für 30 link bei 9 dollar rein', mine, 'close exactly 30 LINK-USDC at 9'],
    ['sell the coins at 56k', single, 'close BTC-USDC at 56000'],
    ['sell the coins, then add all of it to the long', single, 'close BTC-USDC', 'long BTC-PERP $499.5'],
    ['change my link order to 40 coins at 6.5', waits, 'move link order to 6.5, 40 LINK'],
    ['raise the link order to 40 coins', waits, 'size link order to 40'],
    ['i no longer want to buy link at 6.80', waits, 'cancel LINK-USDC'],
    ['let go of that link bid at 6.80', waits, 'cancel my link order'],
    ['i no longer want to buy the 25 link', waits, '? Should an order that waits be cancelled, or something else?'],
    ['ich will link doch nicht kaufen', waits, 'cancel LINK-USDC'],
    [
      'close my oldest and my newest',
      { ...mine, pos: mine.pos.map((p, i) => ({ ...p, since: 1_000 + i })) },
      'close BTC-PERP',
      'close xyz:TSLA-PERP',
    ],
    ['keep 20 of my 50 link coins, sell the rest', mine, 'close exactly 30 LINK-USDC'],
    ['buy 100 dollars of real link coins now and 100 at 7', mine, 'buy LINK-USDC $100', 'buy LINK-USDC $100 at 7'],
    ['long um 60 dollar erhöhen', single, 'long BTC-PERP $60'],
    ['margin in den trade, dreißig dollar', single, 'add $30 margin to BTC-PERP'],
    ['a hundred and forty dollars of apple', mine, 'long xyz:AAPL-PERP $140'],
    ['three trades is enough, no trades today', mine],
    ['kauf 300 link', mine, '? 300 LINK, or $300 of it?'],
    ['put a 20 percent of margin stop on my tesla long', mine, 'xyz:TSLA-PERP stop 380'],
  ])('%s', (sentence, whose, ...lines) => {
    expect(stands(sentence, true, whose)).toEqual(lines);
  });
});

// Catches: an order put as a polite question that is answered instead of made, the half of it that gets lost on the way, a remark taken for the order, and
// somebody who says goodbye and is offered to close.
describe('an order in polite words, or after a remark', () => {
  it.each<[sentence: string, whose: Mine, ...lines: string[]]>([
    ['would you mind adding 20 dollars of margin to my tesla trade?', mine, 'add $20 margin to xyz:TSLA-PERP'],
    ['wäre es möglich, 30 meiner link-coins zu verkaufen?', mine, 'close exactly 30 LINK-USDC'],
    ['darf mein tesla-long bitte komplett raus?', mine, 'close xyz:TSLA-PERP'],
    ['why am I still in tesla? go ahead and close the trade', mine, 'close xyz:TSLA-PERP'],
    ['wäre es nicht besser, den stop bei tesla auf 385 zu setzen? ja, mach das', mine, 'xyz:TSLA-PERP stop 385'],
    ['gold looks tired, short 90 dollars of it at 2x', mine, 'short xyz:GOLD-PERP $90 2x'],
    ['tesla at 4x is too much for my nerves; bring it down to 2x and take the target off', mine, 'xyz:TSLA-PERP 2x', '? There is no target on TSLA.'], // prettier-ignore
    ['sell 20 of my 50 link coins without touching my tesla trade', mine, 'close exactly 20 LINK-USDC'],
    ['flip my tesla to a short — actually scratch that, just put a stop at 385 on it', mine, 'xyz:TSLA-PERP stop 385'],
    ['putting my phone away for tonight, have a nice evening', mine],
    ['die app bleibt für heute zu', mine],
    ['samsung shares for 50 dollars', mine],
    ['make my tesla trade smaller', mine, '? How much of TSLA?'],
    ['tesla long: 1 share off, stop at 385', mine, 'close exactly 1 xyz:TSLA-PERP', 'xyz:TSLA-PERP stop 385'],
    ['tesla stop: gone', mine, '? There is no stop on TSLA.'],
    ['sell the coins and close the trade', single, 'close BTC-USDC', 'close BTC-PERP'],
    ['turn the bitcoin i own back into dollars', single, 'close BTC-USDC'],
    ['strengthen my tesla long with 65 dollars', mine, '? More margin behind it, or more of that trade?'],
    ['$90 of chainlink.', mine, 'buy LINK-USDC $90'],
  ])('%s', (sentence, whose, ...lines) => {
    expect(stands(sentence, true, whose)).toEqual(lines);
  });
  it('still answers a question, and never makes an order of one that asks for advice', () => {
    for (const s of [
      'should I sell my link coins?',
      'could you tell me how my tesla trade is doing?',
      'would it make sense to close tesla?',
    ])
      expect([s, orders(s)]).toEqual([s, []]);
  });
});

// Catches: one of several trades that is asked about though the account says which, a trade picked where two fit, and a slip of the fingers.
describe('one of theirs by what sets it apart, and words typed in a hurry', () => {
  it.each<[sentence: string, whose: Mine, ...lines: string[]]>([
    ['between my solana short and my ether short close whichever is losing money', mine, 'close SOL-PERP'],
    ['zwischen meinem tesla long und meinem bitcoin long mach den zu der im minus ist', mine, 'close xyz:TSLA-PERP'],
    ['add 20 dollars of margin to whichever of my two losing trades has lost less', mine, 'add $20 margin to xyz:TSLA-PERP'],
    ['cut the leverage to 3x on whichever trade has the highest leverage', mine, 'BTC-PERP 3x'],
    ['halbier den größeren verlierer zwischen tesla und solana', mine, 'close 50% SOL-PERP'],
    ['clsoe my telsa long', mine, 'close xyz:TSLA-PERP'],
    ['seel 20 of my lnik conis', mine, 'close exactly 20 LINK-USDC'],
    ['mach bitcoin und tesla zu', mine, 'close BTC-PERP', 'close xyz:TSLA-PERP'],
    ['keep the tesla long but close ether and solana', mine, 'close ETH-PERP', 'close SOL-PERP'],
    ['close my tesla long and go short instead', mine, 'flip xyz:TSLA-PERP'],
    ['put 40 margin on tesla, sorry, meant take 40 margin off tesla', mine, 'remove $40 margin from xyz:TSLA-PERP'],
  ])('%s', (sentence, whose, ...lines) => {
    expect(stands(sentence, true, whose)).toEqual(lines);
  });
  it('makes no order where two of them fit', () => {
    for (const s of ['between my tesla long and my solana short close the losing one', 'close whichever trade is older'])
      expect([s, orders(s)]).toEqual([s, []]);
  });
});

// Catches: an order that reads well and is another one: a stop that should move, one of two prices, all of them at the price of one, "a grand lower" taken
// for a price of a thousand, a trade made bigger by as much as it should be in all.
describe('what an order can’t hold is asked, and never made something else', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['put a 3 percent trailing stop on bitcoin', '? A stop that follows the price isn’t possible here. One that stays where it is?'],
    ['bitcoin stop at 47000 or 48000', '? I’m not sure I got that right. Say it once more, shorter.'],
    ['close all my trades if bitcoin drops to 46000', '? Only BTC can close at its own price; the others would stay open. Close only that one there?'], // prettier-ignore
    ['tell me if bitcoin drops a grand from here', 'tell me when btc falls to 49000'],
    ['tell me when my ether trade is down 50 dollars', '? At which ETH price?'],
    ['make my tesla trade 5 shares', 'long exactly 3 xyz:TSLA-PERP'],
    ['make my tesla trade 1 share', 'close exactly 1 xyz:TSLA-PERP'],
  ])('%s', (sentence, ...lines) => {
    expect(stands(sentence)).toEqual(lines);
  });
});

// Catches: a bare "buy" on the desk that picks the future or the coin by itself.
it('asks on the desk which of the two a bare "buy" means, and takes it where it was said', () => {
  expect(stands('kauf mir für 150 dollar ether', false)).toEqual(['? ETH futures or ETH the coin?']);
  expect(stands('kauf mir für 150 dollar ether coins', false)).toEqual(['buy ETH-USDC $150']);
  expect(stands('go long ether with 150 dollars', false)).toEqual(['long ETH-PERP $150']);
});

// Catches: a word nobody needs ("for my grandma") that keeps an order from standing ready.
it('passes over a word that can’t change the order', () => {
  expect(stands('grab me 100 dollars of link for my grandma')).toEqual(['buy LINK-USDC $100']);
  expect(stands('die sonne scheint übrigens herrlich, kauf link für 100 dollar')).toEqual(['buy LINK-USDC $100']);
});

const busy: Mine = {
  ...mine,
  coins: [...mine.coins, { where: 'trading', market: 'SOL-USDC', amount: parse('6') }],
  orders: [
    { id: '1', market: 'BTC-PERP', side: 'buy', price: '45000', size: '0.01' },
    { id: '2', market: 'LINK-USDC', side: 'sell', price: '9', size: '20' },
    { id: '3', market: 'xyz:AAPL-PERP', side: 'buy', price: '300', size: '1' },
  ],
};
// Catches: an end said in money or in margin taken for a price, and a stop taken for the price to go in at.
describe('where a trade ends, said in what it wins or loses', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['get me out of my bitcoin long if it loses $18, or take profit once it makes $35', 'BTC-PERP stop 49100 target 51750'],
    ['beim bitcoin long raus, wenn 20 prozent der margin weg sind', 'BTC-PERP stop 49000'],
    ['with 2x leverage and a stop at 360, go short apple using $50 of my own margin', 'short xyz:AAPL-PERP $100 2x stop 360'],
    ['two tesla shares short at 2x, taking profit at 370 and stopping at 430', 'short exactly 2 xyz:TSLA-PERP 2x stop 430 target 370'],
    ['if tesla drops to 380 i am out', 'xyz:TSLA-PERP stop 380'],
    ['bitcoin long: take profit once 30 percent on my margin are in', 'BTC-PERP target 51500'],
    ['a 3% stop and a 15% target on my tesla long', 'xyz:TSLA-PERP stop 388 target 460'],
    ['take my tesla leverage down to 2x, add $30 margin to it and put a 5% stop on it', 'xyz:TSLA-PERP 2x', 'add $30 margin to xyz:TSLA-PERP', 'xyz:TSLA-PERP stop 380'], // prettier-ignore
    ['apple can go all the way to 350, then buy it', '? 350: is that the price, or $350 to put in?'],
  ])('%s', (sentence, ...lines) => {
    expect(stands(sentence)).toEqual(lines);
  });
});

// Catches: a purchase that takes free money where only what the sale brings in was meant, and one that takes less than was said.
describe('one is sold and another bought with it', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['sell 20 of my link coins and yeet the cash into real ether', 'close exactly 20 LINK-USDC', 'buy ETH-USDC $159.84'],
    ['sell all my link coins, then throw half the resulting cash into spot solana', 'close LINK-USDC', 'buy SOL-USDC $199.8'],
    ['stoß alle meine link coins ab und schieb das ganze geld in echte solana coins', 'close LINK-USDC', 'buy SOL-USDC $399.6'],
  ])('%s', (sentence, ...lines) => {
    expect(stands(sentence)).toEqual(lines);
  });
  it('takes a share of the free money of all that is free, whatever is closed before it', () => {
    const alone = stands('put 10% of my free money into real link coins');
    expect(stands('close my tesla trade and put 10% of my free money into real link coins')).toEqual(['close xyz:TSLA-PERP', ...alone]);
  });
});

// Catches: what was named as an exception cancelled or sold, one of two taken for both, and an order to move that cancels.
describe('several of theirs by what they have in common', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['cancel the two orders that have nothing to do with bitcoin', 'cancel LINK-USDC', 'cancel xyz:AAPL-PERP'],
    ['storniere beide kauforders', 'cancel BTC-PERP', 'cancel xyz:AAPL-PERP'],
    ['move my open bitcoin buy order', '? To which price?'],
    ['verschieb meine offene bitcoin kauforder', '? To which price?'],
    ['sell all my coins but keep link', 'close BTC-USDC', 'close SOL-USDC'],
    ['turn everything that is short around', 'flip ETH-PERP', 'flip SOL-PERP'],
    ['bitcoin komplett raus, beides', 'close BTC-PERP', 'close BTC-USDC'],
    ['sell the 6 sol', 'close SOL-USDC'],
    ['close all crypto trades, tesla stays open', 'close BTC-PERP', 'close ETH-PERP', 'close SOL-PERP'],
    ['set a buy limit for $200 of real ether coins', '? At which price? ETH is at 1500 now.'],
    ['leave the bitcoin order alone, the other two can go', 'cancel LINK-USDC', 'cancel xyz:AAPL-PERP'],
    ['the buys want cancelling, the sell stays', 'cancel BTC-PERP', 'cancel xyz:AAPL-PERP'],
    ['alle münzen zu geld machen, die trades bleiben', 'close BTC-USDC', 'close LINK-USDC', 'close SOL-USDC'],
    ['the solana trade stays, the solana coins go', 'close SOL-USDC'],
    ['get me out of my two worst trades', 'close SOL-PERP', 'close xyz:TSLA-PERP'],
    ['leave the ether short, close the other short', 'close SOL-PERP'],
    ['close every short bar the ether one', 'close SOL-PERP'],
    ['halve everything that is losing money', 'close 50% SOL-PERP', 'close 50% xyz:TSLA-PERP'],
    ['my tesla trade, twice the leverage', 'xyz:TSLA-PERP 8x'],
    // One order waits in it, and it is for 20: that is the one.
    ['link will ich nur noch 10 stück statt 20', 'size link order to 10'],
    ['close the second trade', '? Which one?'],
    ['close one of my shorts', '? Which one?'],
    ['scale out of my 50 link coins: 20 at 9, 20 at 10 and 10 at 11', 'close exactly 20 LINK-USDC at 9', 'close exactly 20 LINK-USDC at 10', 'close exactly 10 LINK-USDC at 11'], // prettier-ignore
  ])('%s', (sentence, ...lines) => {
    expect(stands(sentence, true, busy)).toEqual(lines);
  });
  it('closes nothing for a goodbye', () => {
    const one: Mine = { ...mine, pos: mine.pos.slice(0, 1) };
    for (const s of [
      'ciao, a dopo',
      'Servus, gute Fahrt',
      'glad my bitcoin trade is green, closing the app now',
      'ich lasse den trade heute einfach laufen',
    ])
      expect([s, stands(s, true, one)]).toEqual([s, []]);
  });
});

// Catches: an order in steps, a loss on the margin, or a word taken back, that comes in without a comma and is read as something smaller or something else.
describe('what is said in one breath', () => {
  const gold: Mine = { ...mine, pos: [...mine.pos, { ...mine.pos[0]!, market: 'xyz:GOLD-PERP', size: parse('0.05'), cost: parse('180') }] };
  it.each<[sentence: string, whose: Mine, ...lines: string[]]>([
    ['sell my 50 link coins in two halves 25 at 9 25 at 10', mine, 'close exactly 25 LINK-USDC at 9', 'close exactly 25 LINK-USDC at 10'],
    ['short apple in two steps at 3x: $200 at 350 and $200 at 355, both stopped at 365', mine, 'short xyz:AAPL-PERP $200 3x stop 365 at 350', 'short xyz:AAPL-PERP $200 3x stop 365 at 355'], // prettier-ignore
    ['put $100 of margin behind a 5x link short stopping out at 9', mine, 'short LINK-PERP $500 5x stop 9'],
    ['if my bitcoin trade loses 20% of its margin get me out', mine, 'BTC-PERP stop 49000'],
    ['take $20 of my stake back out of my ether trade', mine, 'remove $20 margin from ETH-PERP'],
    ['sell 20 of my 50 link coins at market and park the rest to sell at 9', mine, 'close exactly 20 LINK-USDC', 'close exactly 30 LINK-USDC at 9'], // prettier-ignore
    ['buy me one share of apple, not one, two', mine, 'long exactly 2 xyz:AAPL-PERP'],
    ['kauf link coins für 100 dollar, nee stopp mach nur sechzig dollar draus', mine, 'buy LINK-USDC $60'],
    ['the share and the metal trade, both closed please', gold, 'close xyz:TSLA-PERP', 'close xyz:GOLD-PERP'],
    ['close my only stock trade and my only metal trade together', gold, 'close xyz:TSLA-PERP', 'close xyz:GOLD-PERP'],
  ])('%s', (sentence, whose, ...lines) => {
    expect(stands(sentence, true, whose)).toEqual(lines);
  });
});

describe('what an order may never do against its own words', () => {
  const stopped: Mine = { ...mine, pos: mine.pos.map((p) => ({ ...p, stop: p.dir === 1 ? { price: parse('45') } : null })) };
  it.each<[sentence: string, whose: Mine, ...lines: string[]]>([
    // What was to stay doesn't go.
    ['close my crypto trades, tesla stays', mine, 'close BTC-PERP', 'close ETH-PERP', 'close SOL-PERP'],
    ['the bitcoin coins stay where they are, sell the bitcoin trade', mine, 'close BTC-PERP'],
    // Which way was never said, and the reason says the other one.
    ['gold is about to crash, get me in with 90', mine, 'short xyz:GOLD-PERP $90'],
    // A figure is the price or the amount, and never both.
    ['sell dogecoin', mine, '? '],
    ['60 euros into apple', mine, '? '],
    // Two orders in one breath, and both of them.
    ['lose the bitcoin trade and the tesla one', mine, 'close BTC-PERP', 'close xyz:TSLA-PERP'],
    ['take the stop off tesla', stopped, 'xyz:TSLA-PERP no stop'],
    ['both that have a stop, close them', stopped, 'close BTC-PERP', 'close xyz:TSLA-PERP'],
  ])('%s', (sentence, whose, ...lines) => {
    expect(stands(sentence, true, whose).map((l) => (lines[0] === '? ' ? l.slice(0, 2) : l))).toEqual(lines);
  });
});

describe('short messages, the way they are typed', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['AAPL short 3x $90 sl 356 tp 316 pls', 'short xyz:AAPL-PERP $90 3x stop 356 target 316'],
    ['tesla sl 380 pls', 'xyz:TSLA-PERP stop 380'],
    ['half ETH short off', 'close 50% ETH-PERP'],
    ['BTC long 10x -> 5x', 'BTC-PERP 5x'],
    ['+$60 margin SOL', 'add $60 margin to SOL-PERP'],
    ['LINK spot $40 limit 7.5', 'buy LINK-USDC $40 at 7.5'],
  ])('%s', (sentence, ...lines) => {
    expect(stands(sentence)).toEqual(lines);
  });
});

// Catches: a trade named by what stands out taken for another, a part left out without a word, and what was taken back done all the same.
describe('who or what is meant stands in their account', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['bank half of my best winner and pull its stop to entry', 'close 50% BTC-PERP, stop to entry'],
    ['mach meinen größten verlierer und meinen größten gewinner zu', 'close SOL-PERP', 'close BTC-PERP'],
    ['close my ether short and grab some link, no, forget link', 'close ETH-PERP'],
    ['instead of closing my tesla long, lower its leverage to 2x', 'xyz:TSLA-PERP 2x'],
    ['sell all 50 of my link coins, keeping my 0.01 spot bitcoin', 'close LINK-USDC'],
    ['shut my ether short, pocket the 25 dollars', 'close ETH-PERP'],
    ['exit my ether short, flip tesla and tell me when gold hits 3,700', 'close ETH-PERP', 'flip xyz:TSLA-PERP', 'tell me when gold rises to 3700'], // prettier-ignore
    ['halve my bitcoin long and halve my tesla long, both stops to entry', 'close 50% BTC-PERP, stop to entry', 'close 50% xyz:TSLA-PERP, stop to entry'], // prettier-ignore
    ['bring my link coins down to 20', 'close exactly 30 LINK-USDC'],
    ['sell the bitcoin i paid for', 'close BTC-USDC'],
    ['close every trade that runs at more than 6x', 'close BTC-PERP'],
    ['close all trades that are down more than 20 dollars', 'close SOL-PERP'],
    ['get rid of the bitcoin trade and the coins, all of it', 'close BTC-PERP', 'close BTC-USDC'],
    ['nimm 15 dollar margin aus dem ether short und sag bescheid, wenn gold 3.700 erreicht', 'remove $15 margin from ETH-PERP', 'tell me when gold rises to 3700'], // prettier-ignore
    ['two bids for link coins: $30 at 7.4 and $30 at 7, plus an alert on gold at 3,500', 'buy LINK-USDC $30 at 7.4', 'buy LINK-USDC $30 at 7', 'tell me when gold falls to 3500'], // prettier-ignore
    ['kauf link coins für 100 dollar, korrigiere, 80 dollar', 'buy LINK-USDC $80'],
  ])('%s', (sentence, ...lines) => {
    expect(stands(sentence)).toEqual(lines);
  });
});

// Catches: a list that was asked for taken for "close" or "cancel", some taken for all, and money that should come out put in.
describe('no order where another word speaks against it', () => {
  it.each<[sentence: string, first: string]>([
    ['gib mir meine offenen trades aus', ''],
    ['könntest du mir bitte alle wartenden orders auflisten?', ''],
    ['close all the big trades', '?'],
    ['vom bitcoin will ich zwanzig dollar wiederhaben', '?'],
    ['a small 30 of link coins', '?'],
    ['long on link or on ether, 40 dollars', '?'],
    ['the first loser i have, out with it', '?'],
  ])('%s', (sentence, first) => {
    const [line] = stands(sentence, true, busy);
    expect(line?.slice(0, 1) ?? '').toBe(first);
  });
});

// Catches: the coins sold where the trade was to go, a rise for what is said to fall, the margin taken for the whole size, and small talk bought as a market.
describe('the word that decides is never lost', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['den bitcoin trade zumachen, die münzen nicht anfassen', 'close BTC-PERP'],
    ['i want to keep my bitcoin coins but the leveraged bitcoin position has to go', 'close BTC-PERP'],
    ['close the bitcoin trade, i mean the coins, not the trade', 'close BTC-USDC'],
    ['beides von bitcoin weg, hebel und münzen', 'close BTC-PERP', 'close BTC-USDC'],
    ['i watched gold all week and i think it is going down so put 70 on that', 'short xyz:GOLD-PERP $70'],
    ['short link with a margin of 40 at 5x', 'short LINK-PERP $200 5x'],
    ['go long on apple with 200 bucks and keep the leverage at three', 'long xyz:AAPL-PERP $200 3x'],
    ['200 into ether coins, plain', 'buy ETH-USDC $200'],
    ['buy 95 dollars of gold, sweet', 'long xyz:GOLD-PERP $95'],
    ['a last lift, close whatever is losing', 'close SOL-PERP', 'close xyz:TSLA-PERP'],
    ["that's it, schluss für heute", '?'],
  ])('%s', (sentence, ...lines) => {
    expect(stands(sentence).map((l) => (lines[0] === '?' ? l.slice(0, 1) : l))).toEqual(lines);
  });
});

// Catches: a part of an order nobody said a word about, only one of a group touched, and the figure a trade is to be brought to taken for what has to go.
describe('each part of an order has its word in the sentence', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['soll ich tesla verkaufen'],
    ['wann werde ich bei tesla liquidiert'],
    ['take the profit on whatever is up', '? Close everything, or only the ones that are up (BTC, ETH)?'],
    ['flip my ether to long with double the size', '? A flip turns the whole trade round, as big as it is. Flip it first, then change the size?'],
    ['gold to 4000, 100 bucks'],
    ['close all five trades', '? You have 4 open trades, not 5. Close all of them?'],
    ['apple long for 500 dollars, 5x, ziel plus 4 prozent, stop minus 2', 'long xyz:AAPL-PERP $500 5x stop 333.2 target 353.6'],
    ['minus 30 percent on the tesla size', 'close 30% xyz:TSLA-PERP'],
    ['bring my tesla trade down to 500 dollars', 'close $300 xyz:TSLA-PERP'],
    ['make tesla a 1000 dollar position', 'long xyz:TSLA-PERP $200'],
    ['dump the coins, keep the trades', 'close BTC-USDC', 'close LINK-USDC'],
  ])('%s', (sentence, ...lines) => expect(stands(sentence)).toEqual(lines)); // prettier-ignore
});

// Catches: a question whose answer sells at once what was to wait for its price.
it('an answer under a question holds the whole sentence', () => {
  const next = (sentence: string): readonly string[] =>
    say(mine, look, listed, sentence, null, { talk: true, owns: true }).heard?.wants.flatMap((w) => (w.is === 'ask' ? w.next : [])) ?? [];
  expect(next('sell half my bitcoin at 55000')).toEqual(['close 50% BTC-USDC at 55000', 'close 50% BTC-PERP at 55000']);
  // Coins can't have a stop here, so only the trade is offered.
  expect(next('bitcoin raus wenn 45000 bricht')).toEqual(['BTC-PERP stop 45000']);
});

// Catches: an order made of what somebody else did, of what wasn't done, or of the half of a correction.
describe('what nobody asked for is no order', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['my friend bought bitcoin for 1000'],
    ['i should have closed tesla'],
    ["next time i'd buy ether for 200"],
    ['close tesla. actually leave it.'],
    ['ask me before closing tesla'],
    ['my brother bought apple, put 100 on it long', 'long xyz:AAPL-PERP $100'],
    ['thinking about buying ether for 200'],
    ['buy bitcoin for 100 and ether for 200, sorry the first one 150', 'buy BTC-USDC $150', 'buy ETH-USDC $200'],
    ['long apple 100 and long tesla 200, stop 5 percent on the first', '? Which of the two should that change?'],
    ['buy ether for a few hundred', '? How much exactly?'],
    ['only keep tesla and solana', 'close BTC-PERP', 'close ETH-PERP'],
    ['double my link coins', 'buy exactly 50 LINK-USDC'],
    ['double my bitcoin', '? Your BTC coins or the trade?'],
    ['50 more on every long', 'long BTC-PERP $50', 'long xyz:TSLA-PERP $50'],
  ])('%s', (sentence, ...lines) => expect(stands(sentence)).toEqual(lines));
});

it('spends what is free but for so much, and only where that figure is known', () => {
  const sentence = 'leave 500 in cash and buy ether with the rest',
    order = (who: Mine) => say(who, look, listed, sentence, null, { talk: true, owns: true }).draft;
  expect(order({ ...mine, money: { ...mine.money!, cash: parse('6000') } })).toMatchObject({
    market: 'ETH-USDC',
    size: { in: 'quote', amount: '5500' },
  });
  expect(order({ ...mine, money: { ...mine.money!, cash: null } })).toBeNull();
});

// Catches: bought for "should fall", margin put in for "margin off", more bought of what was to become cash, and an order at once for one with a time.
describe('no order goes the other way from a word that was said', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ["apple's gonna tank, put 100 on it", '? Up or down?'],
    ['apple will crash, 100 on that', 'short xyz:AAPL-PERP $100'],
    ['close tesla on friday', '?'],
    ['take 30 off tesla if i am up', '?'],
    ['btc long 100 isolated', '?'],
    ['price of one ounce of gold'],
    ['move 100 from my cash to the tesla trade as margin', 'add $100 margin to xyz:TSLA-PERP'],
    ['move 100 from my cash into my tesla trade', '?'],
    ['put half my cash in bitcoin coins', 'buy BTC-USDC $3000'],
    ['sell gold and tesla short 100 each', 'short xyz:GOLD-PERP $100', 'short xyz:TSLA-PERP $100'],
    ['cancel all orders on tesla', '?'],
    ['put the stop on bitcoin back to where it was', '?'],
    ['make my tesla trade 1000 dollars', 'long xyz:TSLA-PERP $200'],
    ['i only want 900 dollars in tesla', '?'],
    ['tesla minus 10 percent then out', 'xyz:TSLA-PERP stop 360'],
    ['keep the longs close the shorts', 'close ETH-PERP', 'close SOL-PERP'],
    ['sell my bitcoin but keep the trade', 'close BTC-USDC'],
    ['i need 30 dollars from my bitcoin coins', 'close $30 BTC-USDC'],
    ['buy some sol coins, twenty of the little guys', '?'],
    ['throw some cash at ether', '?'],
    ['close my winner', '?'],
    ['scale 600 into ether coins in three equal bids at 1500, 1450 and 1400', '?'],
    ['tesla is my core, but the other longs, kill them', '?'],
    ['sell half my bitcoin coins to buy a new guitar', 'close 50% BTC-USDC'],
  ])('%s', (sentence, ...lines) => expect(stands(sentence).map((l) => (lines[0] === '?' ? l.slice(0, 1) : l))).toEqual(lines)); // prettier-ignore
  it('takes no half of a trade for half a dollar', () => {
    expect(compileSpokenNumbers('tesla stop 380 and half off now')).toContain('380 and half off');
    expect(compileSpokenNumbers('buy three and half sol')).toContain('3.5');
  });
});

// Catches: both shorts closed for "one of the shorts", the trade closed that the money was to go into, and a stake taken for the whole size.
describe('a count, a stake and a goal are held against the order', () => {
  it.each<[sentence: string, ...lines: string[]]>([
    ['close one of the shorts', '?'],
    ['mach einen von den shorts zu', '?'],
    ['sell one of my coins', '?'],
    ['close three of my trades', '?'],
    ['close all the shorts, both of them', 'close ETH-PERP', 'close SOL-PERP'],
    ['close the ether short and put the whole lot that comes out into tesla', '?'],
    ['apple short mit hebel vier, einsatz 100, stop bei 360', 'short xyz:AAPL-PERP $400 4x stop 360'],
    ["long link 5x 100 margin stop if i'm down a quarter of it", 'long LINK-PERP $500 5x stop 7.6'],
    ['limit buy link 100 at 7', '?'],
    ['ether 65 80', '?'],
    ['close all shorts and open the same as longs', '?'],
    ['flip the short on ether and double it', '?'],
  ])('%s', (sentence, ...lines) => {
    const got = stands(sentence);
    if (lines[0] === '?') expect(got.some((l) => l.startsWith('? ')) ? '?' : got).toBe('?');
    else expect(got).toEqual(lines);
  });
});

// Catches: everything closed for "all but the newest" where a trade is older than the list of fills, and all orders cancelled where none could be read.
describe('what isn’t read is never taken for "there is none"', () => {
  const says = (account: Mine, sentence: string): string[] =>
      say(account, look, listed, sentence, null, { owns: true, talk: true }).heard?.wants.map((x) => (x.is === 'ask' ? '?' : x.line)) ?? [
        'no order',
      ],
    aged: Mine = { ...mine, pos: mine.pos.map((p, i) => ({ ...p, since: 1_000_000 + i })) },
    old: Mine = { ...mine, pos: mine.pos.map((p, i) => (i ? { ...p, since: 1_000_000 + i } : p)) },
    noStops: Mine = { ...mine, ordersUnread: true, orders: [], pos: mine.pos.map((p) => ({ ...p, stopUnread: true })) },
    noCoins: Mine = { ...mine, coinsUnread: true, coins: [] };
  it.each<[string, Mine, string]>([
    ['close all but the newest', aged, 'close everything except TSLA'],
    ['close all but the newest', old, '?'],
    ['close my oldest trade', old, '?'],
    ['close every trade without a stop', noStops, '?'],
    ['cancel the order', noStops, '?'],
    ['sell my link coins', noCoins, '?'],
    ['take 3 sol off the trade, i mean off my coins', noCoins, '?'],
  ])('%s', (sentence, account, line) => expect(says(account, sentence).join(' ')).toBe(line));
  it('says so in an answer as well', () => {
    const told = say(noStops, look, listed, 'which of my trades have no stop', null, { owns: true, talk: true }).heard?.fact?.words;
    expect(told).toBe('Your stops and targets can’t be read right now.');
  });
});

// Catches: "a dollar under entry" put a dollar above it for a short, "double it, same leverage" doubling the leverage, 20 coins sold for a profit of 20 dollars.
describe('which side, how big and whose money is held against the order', () => {
  // In at a tenth above the price, so that a stop fits on either side of where they got in.
  const paid: Mine = { ...mine, pos: mine.pos.map((p) => ({ ...p, cost: (p.cost * 11n) / 10n })) };
  it.each<[sentence: string, ...lines: string[]]>([
    ['ether stop 1 dollar under entry', 'ether stop at 1649'],
    ['ether stop 2 percent above my entry', 'ether stop at 1683'],
    ['stop for ether at my entry minus one dollar', 'stop for ether at 1649'],
    ['tesla half out 5 dollars above the price, stop at entry', '?'],
    ['double my ether short, same leverage', 'short exactly 0.5 ETH-PERP'],
    ['ether short verdoppeln, gleicher Hebel', 'short exactly 0.5 ETH-PERP'],
    ['nvidia long, 40 dollars mine, 5x', '?'],
    ['take 20 profit on tesla', '?'],
    ['20 on tesla, 30 on link, both long', 'long xyz:TSLA-PERP $20', 'long LINK-PERP $30'],
    ['stop ether at 1640, 1700 for tesla', '?'],
    ['raise my ether short by 50 percent', 'short exactly 0.25 ETH-PERP'],
    ['bring my ether short down to half', 'close 50% ETH-PERP'],
    ['leave a quarter of the ether short, close the rest', 'close 75% ETH-PERP'],
    ['buy link in case it dips, 100', '?'],
    ['buy 100 bitcoin', '?'],
    ['two hundred bucks on apple long or short, you pick', '?'],
    ['link and bitcoin, 50 each, coins', '?'],
    ['take half the tesla profit', '?'],
    ['a 10 percent stop on my 4x tesla long', '?'],
    ['ten x long on apple with eighty dollars down', 'long xyz:AAPL-PERP $800 10x'],
    ['short link 4x mit 100 dollar einsatz, stopp wenn 40 prozent davon weg sind', 'short LINK-PERP $400 4x stop 8.8'],
    ['sell 3 of my link coins', 'close exactly 3 LINK-USDC'],
    ['cut all my losing trades and move my btc stop up to 49000', 'close SOL-PERP', 'close xyz:TSLA-PERP', 'BTC-PERP stop 49000'],
    ['if link drops, buy 100 of it', '?'],
    ['sell all but 10 of my link coins', 'close exactly 40 LINK-USDC'],
    ['sell my link coins except ten', 'close exactly 40 LINK-USDC'],
    ['all my link coins but 10 can go, sell', '?'],
    ['sell 20 of my link coins at 9 and the rest at 10', 'close exactly 20 LINK-USDC at 9', 'close exactly 30 LINK-USDC at 10'],
    ['200 across ada and sui', '?'],
    ['set a target of 300 for tesla and sell half there', '?'],
    ['buy eth for 100 at 1500 good till friday', '?'],
    ['make 20 bucks on tesla and then stop', 'xyz:TSLA-PERP target 450'],
    ['close half of tesla and all of the link coins', 'close 50% xyz:TSLA-PERP', 'close LINK-USDC'],
    ['sell 5 dollars worth of link and 10 dollars worth of tesla', 'close $5 LINK-USDC', 'close $10 xyz:TSLA-PERP'],
    ['buy 100 of apple with a stop', '?'],
    ['put 20 percent of my money in link coins', '?'],
    ['take only the tesla profit and leave the position', '?'],
    ['close tesla then go long on it instead with 200', 'close xyz:TSLA-PERP', 'long xyz:TSLA-PERP $200'],
    ['whichever trade i opened first can go, close it', '?'],
  ])('%s', (sentence, ...lines) => {
    const got = stands(sentence, true, paid);
    if (lines[0] === '?') expect(got.some((l) => l.startsWith('? ')) ? '?' : got).toBe('?');
    else expect(got).toEqual(lines);
  });
});
