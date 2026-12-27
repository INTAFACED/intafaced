import { describe, expect, it } from 'vitest';
import { decodeVenueWire, encodeVenueWire, type VenuePerpetualPrice } from '@intafaced/venue-contracts';
import { a, BTC, exit, fillsOf, market, order, person, positionOf, send, world as worldIn, type World } from './practice.testkit.js';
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
const long = async (w: World, x = 5) => {
  await send(w, ann, { kind: 'update_leverage', symbol: TSLA, leverageBps: x * 10_000, marginMode: 'isolated' });
  await send(w, ann, market('buy', { amount: '1', price: '404', symbol: TSLA }));
};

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
