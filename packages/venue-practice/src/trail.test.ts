import { afterEach, describe, expect, it } from 'vitest';
import type { VenueTrail } from '@intafaced/venue-contracts';
import { a, BTC, exit, f, key, market, order, person, send, world, type Person, type World } from './practice.testkit.js';

const open: World[] = [];
afterEach(() => open.splice(0).forEach((w) => w.close()));
const start = (): World => {
  const w = world({ start: '100000' });
  open.push(w);
  w.live('BTC', { bid: '100000', ask: '100010', mark: '100000' });
  return w;
};
const mark = (w: World, at: number) => w.live('BTC', { bid: String(at), ask: String(at + 10), mark: String(at) });
const trailing = (trail: VenueTrail, { side = 'sell', amount = '0.1', at = '98000' } = {}) => {
  const one = exit('stop_loss', side as 'sell' | 'buy', { amount, at });
  return { ...one, trigger: { ...one.trigger!, trail } };
};
const opened = async (w: World, who: Person, side: 'buy' | 'sell' = 'buy', amount = '0.1') =>
  expect(await send(w, who, market(side, { amount, price: side === 'buy' ? '105000' : '95000' }))).toMatchObject({ accepted: true });
const stops = async (w: World, who: Person) => (await w.venue.openOrders(who.account)).value.filter((o) => o.trigger?.role === 'stop_loss');
const held = async (w: World, who: Person) => (await w.venue.positions(who.account)).value.map((p) => f(p.size));

const TWO_PERCENT: VenueTrail = { by: 'percent', retracement: a('2') };

describe('a stop that follows the price', () => {
  it('goes up with the price, stays where it is when the price falls, and closes the trade once', async () => {
    const [w, ann] = [start(), person('ann')];
    await opened(w, ann);
    expect(await send(w, ann, trailing(TWO_PERCENT))).toMatchObject({ accepted: true });
    const at = async () => (await stops(w, ann)).map((o) => [f(o.trigger!.price), f(o.trigger!.trail!.watermark!), f(o.price)]);
    expect(await at()).toEqual([['98000', '100000', '88200']]);
    mark(w, 110_000);
    expect(await at()).toEqual([['107800', '110000', '97020']]);
    mark(w, 108_000);
    expect(await at()).toEqual([['107800', '110000', '97020']]);
    expect(await held(w, ann)).toEqual(['0.1']);
    mark(w, 107_800);
    expect(await held(w, ann)).toEqual([]);
    expect(await stops(w, ann)).toEqual([]);
    const fills = (await w.venue.fills(ann.account, new Date(0))).value;
    expect(fills.filter((x) => x.side === 'sell').map((x) => [f(x.amount), f(x.price)])).toEqual([['0.1', '107800']]);
  });

  it('comes down with the price for a short', async () => {
    const [w, bob] = [start(), person('bob')];
    await opened(w, bob, 'sell');
    await send(w, bob, trailing({ by: 'price', retracement: a('1500') }, { side: 'buy', at: '101500' }));
    mark(w, 90_000);
    mark(w, 91_000);
    expect((await stops(w, bob)).map((o) => f(o.trigger!.price))).toEqual(['91500']);
    mark(w, 91_600);
    expect(await held(w, bob)).toEqual([]);
  });

  it('stands where it stood after a restart, and goes on from the best price it had seen', async () => {
    const [w, ann] = [start(), person('ann')];
    await opened(w, ann);
    await send(w, ann, trailing(TWO_PERCENT));
    mark(w, 110_000);
    w.restart();
    // While nobody listened the price fell and came back a little: the stop never followed it down.
    mark(w, 108_500);
    expect((await stops(w, ann)).map((o) => f(o.trigger!.price))).toEqual(['107800']);
    mark(w, 112_000);
    expect((await stops(w, ann)).map((o) => f(o.trigger!.price))).toEqual(['109760']);
  });

  it('that was signed with a limit order begins with the price at which its first part fills', async () => {
    const [w, ann] = [start(), person('ann')];
    const actionKey = key('entry');
    const entry = order('buy', { amount: '0.1', price: '99000', clientOrderKey: `${actionKey}:entry` });
    const stop = {
      ...trailing(TWO_PERCENT, { at: '97020' }),
      parentClientOrderKey: entry.clientOrderKey,
      clientOrderKey: `${actionKey}:stop_loss`,
    };
    expect(await send(w, ann, { kind: 'place_orders', actionKey, orders: [entry, stop], protectEachFill: true })).toMatchObject({
      accepted: true,
    });
    // The price runs up before the entry fills. That height is not this trade's.
    mark(w, 120_000);
    expect((await stops(w, ann)).map((o) => [o.waitsForEntry, f(o.trigger!.price), o.trigger!.trail!.watermark])).toEqual([
      [true, '97020', null],
    ]);
    w.live('BTC', { bid: '98980', ask: '98990', mark: '99000' });
    expect(await held(w, ann)).toEqual(['0.1']);
    expect((await stops(w, ann)).map((o) => f(o.trigger!.price))).toEqual(['97020']);
    mark(w, 105_000);
    expect((await stops(w, ann)).map((o) => f(o.trigger!.price))).toEqual(['102900']);
    mark(w, 102_000);
    expect(await held(w, ann)).toEqual([]);
  });

  it('is refused where it could not stand, and nobody moves it by hand', async () => {
    const [w, ann] = [start(), person('ann')];
    await opened(w, ann);
    await expect(send(w, ann, trailing({ by: 'price', retracement: a('100000') }))).resolves.toMatchObject({ accepted: false });
    await expect(send(w, ann, trailing({ by: 'percent', retracement: a('100') }))).rejects.toThrow(/less than 100%/);
    await send(w, ann, trailing(TWO_PERCENT));
    const [stop] = await stops(w, ann);
    const move = {
      kind: 'move_trigger',
      symbol: BTC,
      venueClientOrderId: stop!.venueClientOrderId!,
      triggerPrice: a('99000'),
      price: a('89100'),
    } as const;
    await expect(send(w, ann, move)).resolves.toMatchObject({ accepted: false, refusal: { code: 'not_offered' } });
    expect((await stops(w, ann)).map((o) => f(o.trigger!.price))).toEqual(['98000']);
  });
});
