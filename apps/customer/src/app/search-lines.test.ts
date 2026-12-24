import { expect, it } from 'vitest';
import type { TradeFacts, VenueMarket, VenueOrder, VenuePosition } from '../features/trade/plain';
import type { DeskAsk } from '../shared/desk-ask';
import { searchAnswerCopy } from './search-answer-copy';
import { answerAsk, enterTakes, type AnswerAct, type AnswerWorld } from './search-answers';
import { nearestCoin, readAsk } from './search-ask';

const COINS = new Map(
  Object.entries({
    btc: 'BTC',
    bitcoin: 'BTC',
    eth: 'ETH',
    ethereum: 'ETH',
    sol: 'SOL',
    solana: 'SOL',
    purr: 'PURR',
    near: 'NEAR',
    cake: 'CAKE',
  }),
);
const known = <T>(value: T) => ({ known: true, value }) as const;
const LAST: Record<string, string> = { BTC: '1700', ETH: '1700', SOL: '1700', PURR: '0.2' };
const market = (coin: string, perp = true) => ({
  symbol: perp ? `${coin}-PERP` : `${coin}/USDC`,
  name: perp ? `${coin}-PERP` : `${coin}/USDC`,
  coin,
  coinName: coin,
  perp,
  last: LAST[coin]!,
  lot: '0.001',
  step: { tickSize: '0.01' },
  desk: '/trade/futures',
});
const facts = (symbol: string): TradeFacts => {
  const last = LAST[symbol.replace('-PERP', '')]!;
  return {
    market: {
      symbol,
      kind: 'perpetual',
      tickSize: '0.01',
      lotSize: '0.001',
      minOrderNotional: '10',
      mark: known(last),
      makerFeeBps: known('1.5'),
      takerFeeBps: known('4.5'),
      maxLeverageBps: 400_000,
      maintenanceMarginRate: known('0.01'),
    } as VenueMarket,
    builderBps: '1',
    feesUnread: false,
    margin: { inUse: { leverageBps: 100_000, marginMode: 'isolated' }, held: undefined, crossAvailable: null },
    book: { bid: last, ask: last },
    slippageCapBps: '50',
  };
};
const position = (coin: string, side: 'long' | 'short', size: string, entryPrice: string) =>
  ({
    symbol: `${coin}-PERP`,
    side,
    size,
    entryPrice,
    markPrice: LAST[coin],
    leverageBps: 100_000,
    marginMode: 'cross',
    margin: '1',
  }) as VenuePosition;
const order = (id: string, coin: string, side: 'buy' | 'sell', over: Partial<VenueOrder> = {}) =>
  ({
    venueOrderId: id,
    venueClientOrderId: id,
    symbol: `${coin}-PERP`,
    side,
    type: 'limit',
    price: '1900',
    amount: '1.5',
    remaining: '1.5',
    status: 'open',
    ...over,
  }) as VenueOrder;
const HELD = { BTC: 'long', ETH: 'short', SOL: 'long' } as const;
const ORDERS = [
  order('BTC:buy:1', 'BTC', 'buy'),
  order('BTC:sell:2', 'BTC', 'sell'),
  order('ETH:sell:3', 'ETH', 'sell'),
  order('SOL:buy:4', 'SOL', 'buy'),
  order('SOL:stop:5', 'SOL', 'sell', { reduceOnly: true, trigger: { role: 'stop_loss', price: '1500' } as VenueOrder['trigger'] }),
];
const world = (typed: string, over: Partial<AnswerWorld>): AnswerWorld => ({
  markets: [market('BTC'), market('ETH'), market('ETH', false), market('SOL'), market('PURR', false)],
  account: {
    connected: true,
    owner: '0x1',
    hidden: false,
    positions: [position('BTC', 'long', '0.25', '1650'), position('ETH', 'short', '3', '1750'), position('SOL', 'long', '10', '1650')],
    orders: ORDERS,
    exits: [],
    spotFree: (coin) => (coin === 'PURR' ? '1200' : coin === 'ETH' ? '4' : '0'),
  },
  onFutures: true,
  spotForm: false,
  signedIn: true,
  typed,
  top: ['BTC', 'ETH'],
  here: null,
  near: (word) => nearestCoin(word, COINS),
  facts,
  entryStop: (held) => ({ market: facts(held.symbol).market, even: held.entryPrice }),
  t: searchAnswerCopy.forLocale('en').t,
  ...over,
});

/** What would happen, in the terms a line is typed in. */
interface Does {
  readonly kind: string;
  readonly coins: readonly string[];
  readonly sides: readonly string[];
  readonly figures: Readonly<Record<string, string>>;
}
const coinOf = (symbol: string) => symbol.replace(/-PERP$|\/USDC$/, '');
const exit = (one?: { unit: string; text: string }) => (one ? `${one.text}${{ price: '', percent: '%', r: 'r' }[one.unit]}` : undefined);
const figures = (all: Record<string, string | number | undefined>) =>
  Object.fromEntries(Object.entries(all).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]])));
function doesOf(ask: DeskAsk): Does {
  switch (ask.kind) {
    case 'order':
      return {
        kind: 'order',
        coins: [coinOf(ask.symbol)],
        sides: [ask.side],
        figures: figures({
          size: ask.size,
          value: ask.value,
          price: ask.price,
          risk: ask.risk,
          stop: exit(ask.stop),
          target: exit(ask.target),
        }),
      };
    case 'close':
      return {
        kind: 'close',
        coins: [coinOf(ask.symbol)],
        sides: [ask.side!],
        figures: figures(ask.size === undefined ? { percent: `${ask.percent}%` } : { size: ask.size }),
      };
    case 'stop':
      return { kind: 'stop', coins: [coinOf(ask.symbol)], sides: [ask.side], figures: figures({ stop: ask.price }) };
    case 'breakeven':
      return {
        kind: 'breakeven',
        coins: [coinOf(ask.symbol)],
        sides: [ask.side],
        figures: figures({ percent: ask.closes && `${ask.closes}%` }),
      };
    case 'flip':
      return { kind: 'flip', coins: [coinOf(ask.symbol)], sides: [ask.side], figures: {} };
    case 'close-many':
      return {
        kind: 'close',
        coins: ask.legs.map(({ symbol }) => coinOf(symbol)),
        sides: ask.legs.map(({ side }) => side),
        figures: { percent: '100%' },
      };
    case 'cancel': {
      const all = ORDERS.filter((one) => 'ids' in ask && ask.ids.includes(one.venueClientOrderId!));
      const of = (what: (one: VenueOrder) => string) => [...new Set(all.map(what))];
      return {
        kind: 'cancel',
        coins: of(({ symbol }) => coinOf(symbol)),
        sides: of(({ side }) => side),
        figures: figures({ guards: all.find((one) => one.trigger)?.trigger?.price }),
      };
    }
    case 'alert':
      return { kind: 'alert', coins: [coinOf(ask.symbol)], sides: [], figures: figures({ price: ask.price }) };
    default:
      return ask satisfies never;
  }
}
function done(act: AnswerAct): Does | null {
  if (act.do === 'desk') return doesOf(act.ask);
  if (act.do === 'wait') {
    const { do: kind, ...plan } = act.wait.wait.plan;
    const does = doesOf({ kind, ...plan } as DeskAsk);
    return {
      ...does,
      kind: `wait ${does.kind}`,
      figures: { ...does.figures, when: act.wait.targetPrice, watched: coinOf(act.wait.symbol) },
    };
  }
  if (act.do === 'spot') {
    const { asset, side, amount, inCoin } = act.draft;
    const worth = amount && inCoin ? String(Number(amount) * Number(LAST[asset])) : amount;
    const share = side === 'sell' && inCoin ? `${Math.round((Number(amount) / Number(asset === 'PURR' ? 1200 : 4)) * 100)}%` : undefined;
    return {
      kind: 'order',
      coins: [asset],
      sides: [side],
      figures: figures(amount ? { [inCoin ? 'size' : 'value']: amount, worth, percent: share } : {}),
    };
  }
  return null;
}

/** What Enter does with a line. */
function entered(line: string, over: Partial<AnswerWorld>): Does | null {
  const ask = readAsk(line, COINS);
  if (!ask || ask.verb === 'risk' || ask.verb === 'convert') return null;
  const row = enterTakes(answerAsk(ask, world(line, over)));
  return row && done(row.act);
}

/** A part of a line: its words, and whether what happens keeps to them. */
interface Part {
  readonly says: string;
  readonly kept: (does: Does, line: readonly Part[]) => boolean;
  readonly is: 'verb' | 'coin' | 'side' | 'amount' | 'price' | 'exit' | 'except' | 'orders' | 'never' | 'all';
  readonly coin?: string;
}
const part = (is: Part['is'], says: string, kept: Part['kept'], coin?: string): Part => ({ is, says, kept, ...(coin ? { coin } : {}) });
const inFigures = (value: string) => (does: Does) => Object.values(does.figures).includes(value);
const figure = (name: string, value: string) => (does: Does) => does.figures[name] === value;
const has = (line: readonly Part[], is: Part['is']) => line.some((one) => one.is === is);
const kinds =
  (...want: string[]) =>
  (does: Does) =>
    want.includes(does.kind.replace('wait ', ''));

const each = <T>(list: readonly T[], make: (one: T) => Part) => list.map(make);
const words = (list: string) => list.split('|');
const PARTS: Record<Part['is'], readonly Part[]> = {
  verb: [
    ...each(words('buy|long|purchase'), (w) =>
      part(
        'verb',
        w,
        (d) => (kinds('order')(d) && d.sides[0] === 'buy') || (w === 'long' && kinds('stop', 'breakeven')(d) && d.sides[0] === 'long'),
      ),
    ),
    ...each(words('sell|short'), (w) =>
      part(
        'verb',
        w,
        (d) =>
          (kinds('order')(d) && d.sides[0] === 'sell') ||
          (w === 'sell' ? kinds('close')(d) && !d.sides.includes('short') : kinds('stop', 'breakeven')(d) && d.sides[0] === 'short'),
      ),
    ),
    ...each(words('close|exit|flatten|close my|get out of|take off'), (w) => part('verb', w, kinds('close', 'breakeven'))),
    ...each(words('cancel|cancel my|cancel the'), (w) => part('verb', w, kinds('cancel'))),
    ...each(words('put a stop on|move my stop on|protect|stop'), (w) => part('verb', w, kinds('stop', 'breakeven'))),
    ...each(words('flip|reverse'), (w) => part('verb', w, kinds('flip'))),
    ...each(words('tell me when|alert me when'), (w) => part('verb', w, kinds('alert'))),
  ],
  coin: each(words('btc|eth|sol|bitcoin|purr'), (w) => {
    const coin = COINS.get(w)!;
    return part(
      'coin',
      w,
      (d, line) => {
        // "Close all but eth, btc" leaves both out.
        const behind = line.slice(
          0,
          line.findIndex((one) => one.is === 'coin' && one.coin === coin),
        );
        if (has(behind, 'except')) return !d.coins.includes(coin);
        // "When btc hits 1600, close sol" watches one coin and closes the other.
        if (d.figures.watched === coin && line.filter((one) => one.is === 'coin').length > 1) return true;
        return d.coins.includes(coin) && (d.coins.length === 1 || line.filter((one) => one.is === 'coin').length > 1);
      },
      coin,
    );
  }),
  side: each(words('long|short|my long|my short|longs|shorts'), (w) =>
    part('side', w, (d) => {
      const long = w.includes('long');
      // "Flip sol to short" names what it becomes.
      if (d.kind === 'flip') return true;
      return d.sides.length > 0 && d.sides.every((side) => side === (long ? 'long' : 'short') || side === (long ? 'buy' : 'sell'));
    }),
  ),
  amount: [
    ...each(words('0.1|25|0.5'), (w) => part('amount', w, inFigures(w))),
    ...each(words('$50|50 usd|50 dollars|50$'), (w) =>
      part(
        'amount',
        w,
        (d) =>
          ['value', 'worth', 'risk'].some((name) => Math.abs(Number(d.figures[name] ?? 0) - 50) < 2) ||
          (kinds('alert', 'stop')(d) && inFigures('50')(d)),
      ),
    ),
    ...each(words('risk $20|risk 20|risking $20'), (w) => part('amount', w, figure('risk', '20'))),
    part('amount', 'half', figure('percent', '50%')),
    part('amount', 'half my', figure('percent', '50%')),
    part('amount', 'a quarter of', figure('percent', '25%')),
    part('amount', '30%', figure('percent', '30%')),
    part('amount', '2k', inFigures('2000')),
  ],
  price: [
    ...each(
      words('at 1600|@1600|@ 1600|limit 1600|at $1600|at 1.6k|limit at 1600|above 1600|below 1600|over 1600|under 1600|to 1600'),
      (w) => part('price', w, (d) => figure('price', '1600')(d) || figure('stop', '1600')(d) || figure('when', '1600')(d)),
    ),
    ...each(words('at 1800|limit 1800|above 1800'), (w) =>
      part('price', w, (d) => figure('price', '1800')(d) || figure('stop', '1800')(d) || figure('when', '1800')(d)),
    ),
    part('price', '1600', inFigures('1600')),
    part('price', 'when it hits 1600', (d) => figure('when', '1600')(d) || (kinds('alert', 'stop')(d) && inFigures('1600')(d))),
  ],
  exit: [
    ...each(words('stop 1500|stop at 1500|sl 1500|with a stop at 1500|stop loss 1500'), (w) => part('exit', w, figure('stop', '1500'))),
    ...each(words('stop 1800|sl 1800'), (w) => part('exit', w, figure('stop', '1800'))),
    ...each(words('target 1200|tp 1200'), (w) => part('exit', w, figure('target', '1200'))),
    part('exit', 'stop 2%', figure('stop', '2%')),
    ...each(words('stop to entry|stop at breakeven|and stop to entry'), (w) => part('exit', w, kinds('breakeven'))),
    ...each(words('target 2200|tp 2200|take profit 2200|take profit at 2200'), (w) => part('exit', w, figure('target', '2200'))),
    part('exit', 'target 2r', figure('target', '2r')),
  ],
  except: [
    'except',
    'but',
    'besides',
    'but not',
    'not',
    'without',
    'apart from',
    'other than',
    'excluding',
    'minus',
    'and not',
    'everything except',
    'all but',
  ].flatMap((w) =>
    each(words('btc|eth|sol'), (coin) =>
      part('except', `${w} ${coin}`, (d) => !d.coins.includes(COINS.get(coin)!) && d.coins.length > 0, COINS.get(coin)!),
    ),
  ),
  orders: each(words('orders|order|limit orders|open orders|stops|stop orders|targets|buy orders|sell orders'), (w) =>
    part('orders', w, (d) =>
      w === 'order' && !d.kind.includes('cancel')
        ? kinds('order', 'stop')(d)
        : !(w.startsWith('limit') && d.figures.guards) &&
          kinds('cancel')(d) &&
          (!w.startsWith('buy') || d.sides.join() === 'buy') &&
          (!w.startsWith('sell') || d.sides.join() === 'sell'),
    ),
  ),
  all: each(words('all|everything|all my|every|all positions'), (w) =>
    part('all', w, (d, line) => {
      if (has(line, 'coin') || has(line, 'except')) return !d.figures.percent || d.figures.percent === '100%';
      const side = line.find((one) => one.is === 'side')?.says;
      const meant = Object.entries(HELD).filter(([, held]) => !side || side.includes(held));
      return kinds('cancel')(d) || d.coins.length === meant.length;
    }),
  ),
  never: [
    ...each(words('some of my|some'), (w) => part('never', w, kinds('order', 'flip'))),
    ...each(
      words(
        "don't|do not|never|not|in 5 minutes|tomorrow|tonight|10x|with 10x|unless it drops|maybe|and eth too|twice|after lunch|slowly|every hour|at the open|on the open|at open|before the open|on friday|no|a bit of|add to|in a bit|again|later",
      ),
      (w) => part('never', w, () => false),
    ),
  ],
};
/** Words that say nothing. */
const FILL = [...Array<string>(12).fill(''), ...'my me i of the a an please to for with in on want can you now position market'.split(' ')];

function randomOf(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const USUAL: readonly (readonly [Part['is'], number])[] = [
  ['never', 0.06],
  ['verb', 0.97],
  ['amount', 0.4],
  ['all', 0.18],
  ['side', 0.12],
  ['coin', 0.85],
  ['coin', 0.08],
  ['orders', 0.14],
  ['except', 0.12],
  ['price', 0.3],
  ['exit', 0.25],
  ['exit', 0.08],
  ['never', 0.06],
];
function lineOf(random: () => number): readonly Part[] {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const line = USUAL.flatMap(([is, chance]) => (random() < chance ? [pick(PARTS[is])] : []));
  if (random() < 0.3)
    for (let i = line.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [line[i], line[j]] = [line[j]!, line[i]!];
    }
  return line;
}

const WORLDS: readonly Partial<AnswerWorld>[] = [{}, { spotForm: true, onFutures: false }, { here: 'SOL' }];

/**
 * Every line is built from parts whose meaning is known, in the order people say them and in any other. LINES and SEED run a larger sweep.
 * What a line would do has to keep to every part of it. A line that does nothing is always right here: the box asked, or said why.
 */
function sweep(count: number, seed: number) {
  const random = randomOf(seed);
  const wrong: string[] = [];
  const seen = new Set<string>();
  let acts = 0;
  while (seen.size < count) {
    const line = lineOf(random);
    const says = line
      .flatMap((one) => [one.says, FILL[Math.floor(random() * FILL.length)]!])
      .filter(Boolean)
      .join(' ');
    // Of the open position, and not when the market opens.
    if (seen.has(says) || /the open (?:position|long|short|order)/.test(says)) continue;
    seen.add(says);
    for (const over of WORLDS) {
      const does = entered(says, over);
      if (!does) continue;
      acts++;
      const lost = line.filter((one) => !one.kept(does, line)).map((one) => one.says);
      if (lost.length) wrong.push(`${says} => ${JSON.stringify(does)}, without: ${lost.join(', ')}`);
    }
  }
  return { acts, wrong };
}

// Catches: Enter on a line that opens something with another side, coin, amount, price or exception than the line names, or with a word of
// it left out. The five lines that were met by hand are in Finder.render.test.tsx; this looks for the ones nobody typed yet.
it('Enter never opens what leaves a word of the line out', () => {
  const lines = Number(process.env.LINES ?? 5_000);
  const { acts, wrong } = sweep(lines, Number(process.env.SEED ?? 1));
  expect(wrong.slice(0, 20)).toEqual([]);
  expect(acts, 'enough of them do something').toBeGreaterThan(lines / 10);
}, 100_000);
