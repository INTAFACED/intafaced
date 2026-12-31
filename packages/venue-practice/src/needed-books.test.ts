import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  a,
  exit,
  f,
  fillsOf,
  market,
  openOf,
  order,
  person,
  positionOf,
  send,
  signed,
  world as worldIn,
  type World,
} from './practice.testkit.js';
import { freshFiles } from './fresh-file.testkit.js';

const freshFile = freshFiles();
const ann = person('ann');
const ben = person('ben');
/** No coin that can be owned, so nothing but a person makes its book needed. */
const TSLA = 'xyz:TSLA-PERP';
const MINUTE = 60_000;

const world = (onlyNeeded = true): World => {
  const w = worldIn({ path: freshFile(), onlyNeeded });
  for (const [coin, bid, ask] of [
    ['BTC', '100000', '100010'],
    ['HYPE', '40', '40.1'],
    ['xyz:TSLA', '399.9', '400.1'],
  ] as const)
    w.live(coin, { bid, ask });
  return w;
};
const buy = (more: Partial<Parameters<typeof market>[1]> = {}) => market('buy', { amount: '3', price: '410', symbol: TSLA, ...more });
const stop = (at: string) => exit('stop_loss', 'sell', { amount: '3', at, symbol: TSLA });
const needed = async (w: World) => {
  await Promise.resolve();
  return w.books.followed.includes('xyz:TSLA');
};
/** Time goes by with a price every half a minute, and nobody looks. */
const pass = (w: World, minutes: number, at = { bid: '399.9', ask: '400.1' }) => {
  for (let half = 0; half < minutes * 2; half += 1) {
    w.now += MINUTE / 2;
    w.live('BTC', { bid: '100000', ask: '100010' });
    w.live('xyz:TSLA', at);
    w.venue.tick();
  }
};

afterEach(() => vi.useRealTimers());

describe('a market nobody looks at', () => {
  // Catches: a stop that sleeps because nobody has the market open, or that goes off at another price than when every book was read.
  it('fires the stop, the target and the waiting order in it at the same price as when every book is read', async () => {
    const run = async (onlyNeeded: boolean) => {
      const w = world(onlyNeeded);
      await send(w, ann, buy());
      await send(w, ann, stop('390'));
      await send(w, ben, buy());
      await send(w, ben, exit('take_profit', 'sell', { amount: '3', at: '412', symbol: TSLA }));
      await send(w, ben, order('buy', { amount: '1', price: '380', symbol: TSLA }));
      pass(w, 45);
      pass(w, 1, { bid: '412.3', ask: '412.6' });
      pass(w, 45);
      w.live('xyz:TSLA', { bid: '388.8', ask: '389.1' });
      w.live('xyz:TSLA', { bid: '379.5', ask: '379.9' });
      const seen = async (who: typeof ann) => (await fillsOf(w, who)).map((x) => [x.side, f(x.price), f(x.amount)]);
      return { ann: await seen(ann), ben: await seen(ben), open: [await openOf(w, ann), (await openOf(w, ben)).length] };
    };
    const all = await run(false);
    expect(all.ann.map(([side, price]) => [side, price])).toEqual([
      ['buy', '400.1'],
      ['sell', '388.8'],
    ]);
    expect(all.ben.map(([side, price]) => [side, price])).toEqual([
      ['buy', '400.1'],
      ['sell', '412.3'],
      ['buy', '380'],
    ]);
    expect(await run(true)).toEqual(all);
  });

  // Catches: a restart after which a stop, a waiting order or an order that waits for its price stands in a market that is no longer read.
  it.each([
    ['a position', async (w: World) => send(w, ann, buy())],
    ['a waiting order', async (w: World) => send(w, ann, order('buy', { amount: '1', price: '380', symbol: TSLA }))],
    [
      'an order that opens at its price',
      async (w: World) => send(w, ann, buy({ price: '425', trigger: { price: a('420'), source: 'mark', role: 'stop_loss' } })),
    ],
  ])('is read again right after a restart when somebody has %s in it', async (_what, stands) => {
    const w = world();
    expect(await stands(w)).toMatchObject({ accepted: true });
    pass(w, 30);
    expect(await needed(w)).toBe(true);
    w.restart();
    expect(await needed(w)).toBe(true);
  });

  // Catches: the lists, the movers or the search showing an old price, or no price, for a market whose book is not read.
  it('keeps its price in every list, live', async () => {
    const [w, all] = [world(), world(false)];
    for (const one of [w, all]) pass(one, 30, { bid: '401', ask: '401.2' });
    expect(await needed(w)).toBe(false);
    const lists = async ({ venue }: World) => ({
      markets: (await venue.markets(null)).value,
      prices: (await venue.perpetualPrices()).value,
      day: (await venue.spotNow()).value,
    });
    const shown = await lists(w);
    expect(shown).toEqual(await lists(all));
    expect(shown.markets.find((m) => m.symbol === TSLA)?.status).toBe('trading');
  });
});

describe('an order in a market whose book is not read yet', () => {
  // Catches: an order that fills at the book from before the market was let go, or one that is dropped because its book was not there.
  it('waits for the live book and fills at that one', async () => {
    const w = world();
    const { prepared, signature } = await signed(w, ann, buy());
    pass(w, 11);
    expect(await needed(w)).toBe(false);
    w.books.come = false;
    const answer = w.venue.submit(prepared, signature);
    await vi.waitFor(async () => expect(await needed(w)).toBe(true));
    w.books.come = true;
    w.live('xyz:TSLA', { bid: '404.8', ask: '405' });
    expect(await answer).toMatchObject({ accepted: true });
    expect((await fillsOf(w, ann)).map((x) => f(x.price))).toEqual(['405']);
  });

  // Catches: an order that waited for the live book and fills at an older one, which came late, right behind it.
  it('fills at the newest book when an older one comes behind it', async () => {
    const w = world();
    const { prepared, signature } = await signed(w, ann, buy());
    pass(w, 11);
    expect(await needed(w)).toBe(false);
    w.books.come = false;
    const answer = w.venue.submit(prepared, signature);
    await vi.waitFor(async () => expect(await needed(w)).toBe(true));
    const comes = (timeMs: number, bid: string, ask: string) =>
      w.venue.onBook({ coin: 'xyz:TSLA', timeMs, bids: [{ px: bid, sz: '100' }], asks: [{ px: ask, sz: '100' }] });
    comes(w.now, '404.8', '405');
    comes(w.now - 500, '399.9', '400.1');
    expect(await answer).toMatchObject({ accepted: true });
    expect((await fillsOf(w, ann)).map((x) => f(x.price))).toEqual(['405']);
  });

  // Catches: an order handed out to be signed whose time ran out while it waited for the book.
  it('is not made ready any more when its time ran out while it waited', async () => {
    const w = world();
    pass(w, 11);
    expect(await needed(w)).toBe(false);
    w.books.come = false;
    const ready = w.venue.prepare(ann.account, ann.signer, buy(), new Date(w.now + 100)).then(
      () => 'ready',
      (error: { refusal?: { code: string } }) => error.refusal?.code,
    );
    await vi.waitFor(async () => expect(await needed(w)).toBe(true));
    w.now += 250;
    w.books.come = true;
    w.live('xyz:TSLA', { bid: '404.8', ask: '405' });
    expect(await ready).toBe('venue_rejected');
  });

  // Catches: an order judged without a book, one that waits for ever, and one that nobody hears of again.
  it('is refused in words when the book does not come, and changes nothing', async () => {
    const w = world();
    const { prepared, signature } = await signed(w, ann, buy());
    pass(w, 11);
    expect(await needed(w)).toBe(false);
    w.books.come = false;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const answer = w.venue.submit(prepared, signature);
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await answer).toMatchObject({ definite: true, accepted: false, refusal: { code: 'feed_stale' } });
    expect(await positionOf(w, ann, TSLA)).toBeNull();
    // The list says so too, until the book is here.
    w.now += 4_000;
    w.venue.tick();
    const status = async () => (await w.venue.markets(null)).value.find((m) => m.symbol === TSLA)?.status;
    expect(await status()).toBe('cancel_only');
    w.books.come = true;
    w.live('xyz:TSLA', { bid: '399.9', ask: '400.1' });
    expect(await status()).toBe('trading');
  });

  // Catches: a cancel that waits for a book it does not need.
  it('is taken out at once, book or no book', async () => {
    const w = world();
    const rests = order('buy', { amount: '1', price: '380', symbol: TSLA });
    await send(w, ann, rests);
    w.venue.onAway(['xyz:TSLA'], 'the line dropped');
    expect(await send(w, ann, { kind: 'cancel_order', symbol: TSLA, clientOrderKey: rests.clientOrderKey })).toMatchObject({
      accepted: true,
    });
  });
});

describe('a book nobody needs any more', () => {
  // Catches: a market that starts anew with each switch to and fro, and one that is read for ever after one look.
  it('is read on for ten minutes after the last look, position or order, and not longer', async () => {
    const w = world();
    expect(await needed(w)).toBe(false);
    const seen: string[] = [];
    const look = () =>
      w.venue.watchBook(TSLA, 5, {
        onBook: ({ value }) => seen.push(f(value.bids[0]!.price)),
        onRefusal: ({ code }) => seen.push(code),
      });
    const leave = look();
    expect(await needed(w)).toBe(true);
    expect(seen).toEqual(['399.9']);
    pass(w, 30);
    expect(await needed(w)).toBe(true);
    leave();
    pass(w, 9);
    expect(await needed(w)).toBe(true);
    look()();
    pass(w, 9);
    expect(await needed(w)).toBe(true);
    pass(w, 2);
    expect(await needed(w)).toBe(false);
    expect(seen).not.toContain('feed_stale');

    await send(w, ann, buy());
    pass(w, 30);
    expect(await needed(w)).toBe(true);
    await send(w, ann, market('sell', { amount: '3', price: '390', symbol: TSLA, reduceOnly: true }));
    pass(w, 9);
    expect(await needed(w)).toBe(true);
    pass(w, 2);
    expect(await needed(w)).toBe(false);
  });
});
