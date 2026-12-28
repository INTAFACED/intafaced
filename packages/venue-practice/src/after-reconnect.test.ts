import { describe, expect, it } from 'vitest';
import { decodeVenueWire, encodeVenueWire, type VenuePerpetualPrice, type VenuePrint } from '@intafaced/venue-contracts';
import {
  a,
  BTC,
  exit,
  fillsOf,
  market,
  openOf,
  order,
  person,
  positionOf,
  send,
  world as worldIn,
  type World,
} from './practice.testkit.js';
import { freshFiles } from './fresh-file.testkit.js';

const freshFile = freshFiles();
const ann = person('ann');
const [TESLA, TSLA] = ['xyz:TSLA', 'xyz:TSLA-PERP'];
const QUIET = { bid: '399.9', ask: '400.1' };

const tesla = (): World => {
  const w = worldIn({ path: freshFile() });
  w.live(TESLA, { ...QUIET, mark: '400' });
  return w;
};
const cut = (w: World, coins: readonly string[] = [TESLA]) => {
  w.venue.onAway(coins, 'the line dropped');
  w.now += 2_000;
};
const long = async (w: World, x = 5, amount = '1') => {
  await send(w, ann, { kind: 'update_leverage', symbol: TSLA, leverageBps: x * 10_000, marginMode: 'isolated' });
  await send(w, ann, market('buy', { amount, price: '404', symbol: TSLA }));
};
/** A book with a time of its own, as the exchange sends it. */
const bookOf = (
  w: World,
  timeMs: number,
  { bid, ask, size = '100' }: { readonly bid: string; readonly ask: string; readonly size?: string },
) => w.venue.onBook({ coin: TESLA, timeMs, bids: [{ px: bid, sz: size }], asks: [{ px: ask, sz: size }] });

// A market is back once its book and its price are both new, and either one can come first.
describe('the first moment after a cut', () => {
  // Catches: a stop that never goes off, because the price that reached it came a moment before the book and the next one had recovered.
  it('sets off a stop whose price came before the book', async () => {
    const w = tesla();
    await long(w);
    await send(w, ann, exit('stop_loss', 'sell', { amount: '1', at: '390', symbol: TSLA }));
    cut(w);
    w.prices(TESLA, '389');
    expect(await fillsOf(w, ann)).toHaveLength(1);
    w.book(TESLA, { bid: '388.9', ask: '389.1' });
    w.prices(TESLA, '395');
    expect((await fillsOf(w, ann)).at(-1)).toMatchObject({ side: 'sell', price: a('388.9') });
    expect(await positionOf(w, ann, TSLA)).toBeNull();
  });

  // Catches: a position that lives on past the price it is closed at, for the same reason.
  it('closes a position whose margin was gone at the price that came before the book', async () => {
    const w = tesla();
    await long(w);
    cut(w);
    w.prices(TESLA, '310');
    w.book(TESLA, { bid: '309.9', ask: '310.1' });
    w.prices(TESLA, '395');
    expect(await positionOf(w, ann, TSLA)).toBeNull();
    expect((await w.venue.liquidations(ann.account, new Date(0))).value).toHaveLength(1);
  });

  // Catches: a waiting order the real market went through, passed over because the book came a moment before the price.
  it('fills a waiting order that the book which came before the price had reached', async () => {
    const w = tesla();
    await send(w, ann, order('buy', { amount: '1', price: '380', symbol: TSLA }));
    cut(w);
    w.book(TESLA, { bid: '379.8', ask: '379.9' });
    expect(await fillsOf(w, ann)).toHaveLength(0);
    w.prices(TESLA, '380');
    w.book(TESLA, QUIET);
    expect(await fillsOf(w, ann)).toMatchObject([{ side: 'buy', price: a('380') }]);
  });

  // Catches: a stop that has gone off and was filled in part, left standing with the rest of the position until the book after the first one.
  it('goes on with a stop that was filled in part, at the first book after a restart', async () => {
    const w = tesla();
    await long(w);
    await send(w, ann, exit('stop_loss', 'sell', { amount: '1', at: '390', symbol: TSLA }));
    w.book(TESLA, { bid: '388.9', ask: '389.1', size: '0.4' });
    w.prices(TESLA, '389');
    expect((await positionOf(w, ann, TSLA))?.size).toBe(a('0.6'));
    w.restart();
    w.live(TESLA, { bid: '388.8', ask: '389', mark: '389' });
    expect(await positionOf(w, ann, TSLA)).toBeNull();
    expect((await fillsOf(w, ann)).at(-1)).toMatchObject({ side: 'sell', price: a('388.8'), amount: a('0.6') });
  });

  // Catches: whoever looks at the book being told only with the book after the first one.
  it('shows the first book at once, whichever of the two came first', () => {
    const w = tesla();
    const seen: string[] = [];
    const stop = w.venue.watchBook(TSLA, 5, {
      onBook: ({ value }) => seen.push(String(value.bids[0]?.price === a('389.8'))),
      onRefusal: ({ code }) => seen.push(code),
    });
    seen.length = 0;
    cut(w);
    w.book(TESLA, { bid: '389.8', ask: '389.9' });
    expect(seen).toEqual(['feed_stale']);
    w.prices(TESLA, '389.8');
    expect(seen).toEqual(['feed_stale', 'true']);
    stop();
  });

  // Catches: an account that stands on two markets, judged when the first is back and never again when the second one is.
  it('checks the margin of an account that stands on two markets once the last of them is back', async () => {
    const w = worldIn({ path: freshFile() });
    w.live('BTC', { bid: '100000', ask: '100010' });
    w.live('HYPE', { bid: '40', ask: '40.01' });
    await send(w, ann, market('buy', { amount: '1', price: '101000' }));
    await send(w, ann, market('buy', { amount: '10', price: '41', symbol: 'HYPE-PERP' }));
    cut(w, ['BTC', 'HYPE']);
    w.live('BTC', { bid: '91000', ask: '91010' });
    w.prices('HYPE', '40');
    expect(await positionOf(w, ann)).not.toBeNull();
    w.book('HYPE', { bid: '40', ask: '40.01' });
    w.prices('BTC', '100000');
    expect(await positionOf(w, ann)).toBeNull();
  });

  // Catches: after a restart, an entry that has to wait until every position of the account has a price, and then waits for good.
  it.each([
    [
      'a stop entry',
      () => market('buy', { amount: '0.01', price: '112000', trigger: { price: a('105000'), source: 'mark', role: 'stop_loss' } }),
    ],
    ['a purchase of a coin', () => order('buy', { amount: '0.01', price: '95000', symbol: 'BTC-USDC' })],
  ] as const)('gives %s its price once the last market of the account has one', async (name, entry) => {
    const w = worldIn({ path: freshFile() });
    w.live('BTC', { bid: '100000', ask: '100010' });
    w.live('HYPE', { bid: '40', ask: '40.01' });
    await send(w, ann, market('buy', { amount: '10', price: '41', symbol: 'HYPE-PERP' }));
    await send(w, ann, entry());
    w.restart();
    const [there, back] = name === 'a stop entry' ? ['105001', '100000'] : ['94000', '100000'];
    w.live('BTC', { bid: there, ask: there });
    expect(await fillsOf(w, ann)).toHaveLength(1);
    w.prices('HYPE', '40');
    w.live('BTC', { bid: back, ask: back });
    expect(await fillsOf(w, ann)).toHaveLength(2);
  });
});

// The line that comes back can lead to another server of the exchange, which may repeat the last book or be a moment behind.
describe('a book that is not newer than the last one', () => {
  const stopped = async (w: World) => {
    await long(w, 5, '3');
    await send(w, ann, exit('stop_loss', 'sell', { amount: '3', at: '390', symbol: TSLA }));
  };
  const left = async (w: World) => (await positionOf(w, ann, TSLA))?.size ?? null;

  // Catches: what a stop has used up of a book, given to it a second time because the same book came again.
  it.each(['the book first', 'the price first'])(
    'gives a stop nothing twice when the same book comes again after a cut, %s',
    async (first) => {
      const w = tesla();
      await stopped(w);
      const at = w.now + 100;
      const offered = { bid: '388.8', ask: '389.1', size: '0.4' };
      bookOf(w, at, offered);
      w.prices(TESLA, '389');
      expect(await left(w)).toBe(a('2.6'));
      cut(w);
      if (first === 'the price first') w.prices(TESLA, '389');
      bookOf(w, at, offered);
      w.prices(TESLA, '389');
      expect(await left(w)).toBe(a('2.6'));
      bookOf(w, at + 1, offered);
      expect(await left(w)).toBe(a('2.2'));
    },
  );

  // Catches: a stop that waits on for a price it may no longer sell at, because of a step that is gone. A replay tells several books of one moment.
  it('counts a step that is gone from the book of the same moment no longer as used up', async () => {
    const w = tesla();
    await long(w, 5, '3');
    await send(w, ann, { ...exit('stop_loss', 'sell', { amount: '3', at: '390', symbol: TSLA }), price: a('388') });
    const at = w.now + 100;
    bookOf(w, at, { bid: '388.8', ask: '389.1', size: '0.4' });
    w.prices(TESLA, '389');
    expect(await left(w)).toBe(a('2.6'));
    bookOf(w, at, { bid: '380', ask: '380.2' });
    expect(await left(w)).toBe(a('2.6'));
    expect(await openOf(w, ann)).toHaveLength(0);
  });

  // Catches: a stop sold at a price of before the cut, because the first book after it was older than the last one before it.
  it('waits after a cut for a book that is not older than the last one', async () => {
    const w = tesla();
    await stopped(w);
    const at = w.now + 100;
    bookOf(w, at, QUIET);
    cut(w);
    w.prices(TESLA, '389');
    bookOf(w, at - 1, { bid: '399.8', ask: '400' });
    expect(await left(w)).toBe(a('3'));
    bookOf(w, at + 1, { bid: '388.8', ask: '389.1' });
    expect(await left(w)).toBeNull();
    expect((await fillsOf(w, ann)).at(-1)).toMatchObject({ side: 'sell', price: a('388.8') });
  });

  // Catches: an order that meets an older book which came late, while the newest one is there.
  it('fills an order from the newest book and not from the last that came', async () => {
    const w = tesla();
    bookOf(w, w.now + 100, { bid: '404.9', ask: '405' });
    bookOf(w, w.now + 50, QUIET);
    await send(w, ann, market('buy', { amount: '1', price: '409', symbol: TSLA }));
    expect(await fillsOf(w, ann)).toMatchObject([{ price: a('405') }]);
  });

  // Catches: one book with a time far ahead, after which none is new enough and the market is closed for good.
  it('is not closed for good by one book whose time lies far ahead', async () => {
    const w = tesla();
    bookOf(w, w.now + 365 * 86_400_000, QUIET);
    w.now += 61_000;
    w.live(TESLA, { bid: '404.9', ask: '405' });
    await send(w, ann, market('buy', { amount: '1', price: '409', symbol: TSLA }));
    expect(await fillsOf(w, ann)).toMatchObject([{ price: a('405') }]);
  });
});

// Catches: an order filled at a price of the time in which the market was away; the trades of that time missing from what is shown; and a market in which
// nobody trades just then, called late until somebody does.
it('shows the trades that were missed, fills nothing on them, and says that they come again also when there are none', async () => {
  const w = tesla();
  await send(w, ann, order('buy', { amount: '1', price: '380', symbol: TSLA }));
  w.trade(TESLA, { px: '400', sz: '1', takerSide: 'buy' });
  const heard: string[] = [];
  const say = (prints: readonly VenuePrint[]) => prints.map(({ price }) => String(Number(price) / Number(a('1')))).join(' ');
  w.venue.watchTrades(TSLA, { onTrades: (prints) => heard.push(`trades ${say(prints)}`), onRefusal: ({ code }) => heard.push(code) });
  const missed = (id: string, px: string) => ({ id, px, sz: '5', takerSide: 'sell' as const, timeMs: w.now - 1_000 });
  cut(w);
  // Of a market that is still away nobody hears that its trades come.
  w.venue.onMissedTrades(TESLA, [missed('m1', '379')]);
  expect(heard).toEqual(['feed_stale']);
  w.live(TESLA, QUIET);
  w.venue.onMissedTrades(TESLA, [missed('m1', '379'), missed('m2', '378')]);
  w.venue.onMissedTrades(TESLA, []);
  expect(heard).toEqual(['feed_stale', 'trades 378', 'trades ']);
  expect(say((await w.venue.trades(TSLA, 10)).value)).toBe('378 379 400');
  expect(await fillsOf(w, ann)).toEqual([]);
  w.trade(TESLA, { px: '379', sz: '5', takerSide: 'sell' });
  expect(await fillsOf(w, ann)).toMatchObject([{ side: 'buy', price: a('380') }]);
});

// Catches: the last price of a market whose line is cut, told in the list of all markets as the price of now.
it('says in the list of all prices how old the one of a market is that is cut off', async () => {
  const w = tesla();
  const last = new Date(w.now);
  w.live('BTC', { bid: '100000', ask: '100010' });
  const told = async () => {
    const list = decodeVenueWire<readonly VenuePerpetualPrice[]>(encodeVenueWire((await w.venue.perpetualPrices()).value));
    return Object.fromEntries(list.map((p) => [p.symbol, [p.markPrice, p.pricesOf]]));
  };
  expect(await told()).toEqual({ [BTC]: [a('100000'), undefined], [TSLA]: [a('400'), undefined] });
  cut(w);
  w.now += 120_000;
  w.prices('BTC', '100100');
  expect(await told()).toEqual({ [BTC]: [a('100100'), undefined], [TSLA]: [a('400'), last] });
  w.live(TESLA, { ...QUIET, mark: '401' });
  expect(await told()).toEqual({ [BTC]: [a('100100'), undefined], [TSLA]: [a('401'), undefined] });
});
