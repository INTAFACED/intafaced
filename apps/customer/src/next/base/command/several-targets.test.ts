/** "Take half at 60,000 and the rest at 65,000", on an open trade and on a new one. TEST figures. */
import { expect, it } from 'vitest';
import type { Known, Live, Market, Plug, Position, Preview, Quote, Said } from '../../plug.ts';
import { add } from '../dec.ts';
import { Command } from './command.ts';
import { severalTargets } from './several-targets.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const live = <T>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const market = (base: string, name: string): Market =>
  partial<Market>({
    id: `${base}-PERP`,
    base,
    name,
    quote: 'USDC',
    kind: 'perp',
    group: 'crypto',
    open: true,
    sizeStep: '0.001',
    priceStep: () => '1',
  });
const held = (base: string, side: 'long' | 'short'): Position =>
  partial<Position>({
    market: `${base}-PERP`,
    side,
    size: '1',
    entry: '50000',
    mark: '50000',
    value: '50000',
    stop: null,
    target: null,
    openedAt: 9,
  });
const plugOf = (positions: readonly Position[], many = true): Plug =>
  partial<Plug>({
    mode: 'test',
    markets: live([market('BTC', 'Bitcoin'), market('ETH', 'Ethereum')]),
    positions: live(positions),
    orders: live([]),
    dangers: live([]),
    account: live(partial({})),
    book: () => live({ bids: [], asks: [] }),
    watchlist: { ...live([]), set: () => undefined },
    quotes: live({}),
    trades: live([]),
    manyTargets: live(many),
    who: live({ as: 'person', name: null, blocked: null }),
    quote: () => live(partial<Quote>({ mark: '50000' })),
    preview: () => partial<Preview>({ problems: [] }),
    // The reader of trades: it asks for a stop where there is none.
    say: (line: string): Said =>
      /stop/.test(line)
        ? {
            draft: {
              do: 'open',
              market: 'BTC-PERP',
              side: /short/.test(line) ? 'short' : 'long',
              kind: 'market',
              size: { in: 'quote', amount: '1000' },
              stop: '48000',
              target: 'none',
            },
            parts: [],
            problems: [],
            next: [],
          }
        : {
            draft: null,
            parts: [],
            problems: [{ field: 'stop', words: 'Where is your stop?', weight: 'stops' }],
            next: [`${line} stop 2%`],
          },
  });
function first(text: string, plug: Plug) {
  const box = new Command(plug, { here: () => null, open: () => undefined });
  box.open();
  box.type(text);
  return box.read().rows[0]!;
}
const aims = (...all: [string, string][]) => all.map(([at, share]) => ({ at, share }));
const HALVES = aims(['60000', '0.5'], ['65000', '0.5']),
  LONG = plugOf([held('BTC', 'long')]),
  TWO = plugOf([held('BTC', 'long'), held('ETH', 'short')]);

// Catches: a part, a price or a trade that is another than was said.
it.each([
  ['take half at 60,000 and the rest at 65,000', LONG, 'BTC-PERP', '60000', HALVES],
  ['take profit half at 65k and half at 60k on btc', TWO, 'BTC-PERP', '60000', aims(['65000', '0.5'], ['60000', '0.5'])],
  ['close half of my btc at $60,000, the rest at $65,000', TWO, 'BTC-PERP', '60000', HALVES],
  [
    'take 25% at 60000, 25% at 62000 and 30% at 65000',
    LONG,
    'BTC-PERP',
    '60000',
    aims(['60000', '0.25'], ['62000', '0.25'], ['65000', '0.3']),
  ],
  ['on eth take 70 percent at 45000 then the rest at 40000', TWO, 'ETH-PERP', '45000', aims(['45000', '0.7'], ['40000', '0.3'])],
])('“%s” reviews it', (text, plug, id, target, targets) => {
  const row = first(text, plug);
  expect(row.off).toBeNull();
  expect(row.acts?.[0]?.do).toEqual({ to: 'review', draft: { do: 'protect', market: id, stop: 'keep', target, targets } });
});
// Catches: a small piece with no target because three thirds were rounded down.
it('closes all of it in three thirds', () => {
  const aims = severalTargets('take a third at 60000, a third at 62000 and a third at 65000')!.aims.map((x) => x.share);
  expect(add('0', ...aims)).toBe('1');
});
it('takes the stop along that was said with them', () =>
  expect(first('take half at 60000 and the rest at 65000, stop 48000', LONG).acts?.[0]?.do).toMatchObject({
    draft: { stop: '48000', targets: HALVES },
  }));
it.each([
  ['take half at 60000 and the rest at 65000', TWO, 'Which trade?', /on btc$/],
  ['targets 60000 and 65000', LONG, 'How much closes at each?', /^take half at 60000, the rest at 65000$/],
  ['targets 60k, 65k and 70k', LONG, 'How much closes at each?', /^take 34% at 60k, 33% at 65k, the rest at 70k$/],
  ['take 70% at 60000 and 50% at 65000', LONG, 'Together that is more than the whole trade.', null],
  ['take half at 5% and the rest at 10%', LONG, 'Enter each take profit as a price.', null],
  ['take half at 60000 and dance and the rest at 65000', LONG, /^I can’t read all of this/, null],
  ['take half at 60000 and the rest at 65000 on zzzz', LONG, 'I don’t know “zzzz”.', null],
  ['take half at 60000 and the rest at 65000', plugOf([]), /No open trade/, null],
  ['take half at 60000 and the rest at 65000', plugOf([held('BTC', 'long')], false), /One take profit per trade/, null],
])('“%s” asks or says why not', (text, plug, off, next) => {
  const row = first(text, plug);
  expect(row.off).toEqual(typeof off === 'string' ? off : expect.stringMatching(off));
  expect(row.acts ?? []).toEqual([]);
  if (next) expect(row.next?.[0]).toMatch(next);
});
// Catches: a new trade that goes out with one target, or none, where several were said.
it('puts them on a new trade', () => {
  expect(first('long btc $1000 stop 48000 take half at 60000 and the rest at 65000', plugOf([])).thing).toMatchObject({
    said: { draft: { do: 'open', stop: '48000', target: '60000', targets: HALVES } },
  });
  expect(first('short btc $1000 stop 52000 target half at 40000 and half at 45000', plugOf([])).thing).toMatchObject({
    said: { draft: { side: 'short', target: '45000' } },
  });
  const asks = first('long btc $1000 take half at 60000 and the rest at 65000', plugOf([]));
  expect(asks.off).toBe('Where is your stop?');
  expect(asks.thing).toMatchObject({ said: { next: ['long btc $1000 stop 2% take half at 60000 and the rest at 65000'] } });
  expect(first('long btc $1000 stop 48000 take half at 60000 and the rest at 65000', plugOf([], false))).toMatchObject({
    off: expect.stringMatching(/One take profit per trade/),
  });
});
it.each([
  'take half at 60000',
  'close half',
  'alert me when half at 60000 and the rest at 65000',
  'what if i take half at 60 and half at 70',
  'long btc 1000 target 60000',
  'long btc 1000 target 60000, 2% stop',
  'long btc 1000 target 60000 and 2 percent stop',
  'tp 60000, 58000 stop',
  'eth target 120, 5% stop',
  'long btc target 60000, $1000',
  'long btc target 60000 and 1000 usd',
  'long btc target 60000, 1000',
  'long btc 1000 target 60000, 3x',
  'buy eth at 3000 and btc at 60000',
])('“%s” is something else', (text) => expect(severalTargets(text)).toBeNull());
