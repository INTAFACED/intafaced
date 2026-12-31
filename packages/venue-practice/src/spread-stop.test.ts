import { decodeVenueWire, encodeVenueWire, type PreparedVenueAction } from '@intafaced/venue-contracts';
import { expect, it } from 'vitest';
import { a, exit, market, order, openOf, fillsOf, person, positionOf, send, signed, world } from './practice.testkit.js';
import { freshFiles } from './fresh-file.testkit.js';
import { recordedOnce } from './recorded-once.testkit.js';

recordedOnce();
const file = freshFiles();
const who = person('ann');
const stop = { key: 'spread-stop:one', trigger: a('99000'), price: a('97000'), total: a('0.1') };
function setup() {
  const w = world({ path: file() });
  w.live('BTC', { bid: '100000', ask: '100010' });
  return w;
}
const piece = (first: boolean, over: Partial<typeof stop> = {}) =>
  market('buy', { amount: '0.01', price: '101000', practiceSpreadStop: { ...stop, first, ...over } });
it('one full stop covers partial fills over a restart, and a signed piece arriving after the stop cannot buy back in', async () => {
  const w = setup();
  const first = await signed(w, who, piece(true));
  // Both the stored action and the practice exchange go through the venue wire.
  const restored = decodeVenueWire<PreparedVenueAction>(JSON.parse(JSON.stringify(encodeVenueWire(first.prepared))));
  expect(restored.intent).toEqual(first.prepared.intent);
  const place = () => w.venue.submit(restored, first.signature);
  expect(await place()).toMatchObject({ definite: true, accepted: true });
  expect(await openOf(w, who)).toMatchObject([
    { reduceOnly: true, side: 'sell', remaining: stop.total, trigger: { state: 'waiting', price: stop.trigger } },
  ]);
  w.restart();
  w.live('BTC', { bid: '100000', ask: '100010' });
  await place();
  expect(await send(w, who, piece(false))).toMatchObject({ definite: true, accepted: true });
  expect(await fillsOf(w, who)).toHaveLength(2);
  expect(await openOf(w, who)).toHaveLength(1);
  const late = await signed(w, who, piece(false));
  w.live('BTC', { bid: '98900', ask: '98910' });
  expect(await positionOf(w, who)).toBeNull();
  w.live('BTC', { bid: '100000', ask: '100010' });
  expect(await w.venue.submit(late.prepared, late.signature)).toMatchObject({ definite: true, accepted: false });
  expect(await positionOf(w, who)).toBeNull();
  expect(await openOf(w, who)).toHaveLength(0);
  expect((await fillsOf(w, who)).filter((f) => f.side === 'buy')).toHaveLength(2);
});
it('rolls the first fill back on a refused stop and never borrows another position', async () => {
  const w = setup();
  expect(await send(w, who, piece(true, { price: a('0.01') }))).toMatchObject({ definite: true, accepted: false });
  expect(await positionOf(w, who)).toBeNull();
  expect(await fillsOf(w, who)).toHaveLength(0);
  await send(w, who, market('buy', { amount: '0.01', price: '101000' }));
  expect(await send(w, who, piece(true))).toMatchObject({ definite: true, accepted: false });
  expect(await fillsOf(w, who)).toHaveLength(1);
  expect(await openOf(w, who)).toHaveLength(0);
  await send(w, who, exit('stop_loss', 'sell', { at: '98000', amount: '0.01' }));
  const original = await openOf(w, who);
  expect(original).toHaveLength(1);
  expect(await send(w, who, piece(true))).toMatchObject({ definite: true, accepted: false });
  expect(await openOf(w, who)).toEqual(original);
});
it('does not fill over an order that arrived after review, even on a flat market', async () => {
  const w = setup();
  const first = await signed(w, who, piece(true));
  await send(w, who, order('buy', { amount: '0.01', price: '98000' }));
  const original = await openOf(w, who);
  expect(original).toHaveLength(1);
  expect(await w.venue.submit(first.prepared, first.signature)).toMatchObject({ definite: true, accepted: false });
  expect(await openOf(w, who)).toEqual(original);
  expect(await positionOf(w, who)).toBeNull();
  expect(await fillsOf(w, who)).toHaveLength(0);
});
it('a short stopped early only buys back the filled part', async () => {
  const w = setup();
  expect(
    await send(
      w,
      who,
      market('sell', {
        amount: '0.01',
        price: '99000',
        practiceSpreadStop: { ...stop, first: true, trigger: a('101000'), price: a('103000') },
      }),
    ),
  ).toMatchObject({ definite: true, accepted: true });
  w.live('BTC', { bid: '101010', ask: '101020' });
  expect(await positionOf(w, who)).toBeNull();
  expect((await fillsOf(w, who)).filter((f) => f.side === 'buy').map((f) => f.amount)).toEqual([a('0.01')]);
});

it.each([false, true])(
  'a single whole close includes an intervening fill and fences an already signed piece, stop %s',
  async (protectedOrder) => {
    const w = setup();
    const next = (first: boolean) =>
      market('buy', {
        amount: '0.01',
        price: '101000',
        practiceSpreadSinceMs: 1,
        ...(protectedOrder ? { practiceSpreadStop: { ...stop, first } } : {}),
      });
    await send(w, who, next(true));
    const close = await signed(w, who, market('sell', { amount: '0.01', price: '98000', reduceOnly: true, practiceCloseSpread: true }));
    await send(w, who, next(false));
    const late = await signed(w, who, next(false));
    expect(await w.venue.submit(close.prepared, close.signature)).toMatchObject({ accepted: true, order: { filled: a('0.02') } });
    expect(await positionOf(w, who)).toBeNull();
    expect(await openOf(w, who)).toHaveLength(0);
    w.restart();
    w.now += 1000;
    w.live('BTC', { bid: '100000', ask: '100010' });
    expect(await send(w, who, market('buy', { amount: '0.01', price: '101000' }))).toMatchObject({ accepted: true });
    expect(await w.venue.submit(late.prepared, late.signature)).toMatchObject({ accepted: false });
    expect((await fillsOf(w, who)).filter((f) => f.side === 'sell')).toHaveLength(1);
    expect(await positionOf(w, who)).toMatchObject({ size: a('0.01') });
  },
);
it('closing half keeps the schedule and its protection', async () => {
  const w = setup();
  await send(w, who, { ...piece(true), practiceSpreadSinceMs: 1 });
  await send(w, who, market('sell', { amount: '0.005', price: '98000', reduceOnly: true, practiceCloseSpread: false }));
  expect(await send(w, who, { ...piece(false), practiceSpreadSinceMs: 1 })).toMatchObject({ accepted: true });
  expect(await positionOf(w, who)).toMatchObject({ size: a('0.015') });
  expect(await openOf(w, who)).toHaveLength(1);
});
