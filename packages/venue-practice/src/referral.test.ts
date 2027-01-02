/** What naming somebody who brought them changes for an account: 4% off the exchange's own fee, once and for good. */
import { afterEach, expect, it } from 'vitest';
import type { MaybeKnown } from '@intafaced/venue-contracts';
import { a, f, fillsOf, market, order, person, send, world, type World } from './practice.testkit.js';

const BTC = 'BTC-PERP';
const ann = person('ann');
const builder = `0x${'ab'.repeat(20)}`;
const open: World[] = [];
afterEach(() => open.splice(0).forEach((w) => w.close()));
const btc = (): World => {
  const w = world();
  open.push(w);
  w.live('BTC', { bid: '99990', ask: '100000' });
  return w;
};
const names = (w: World, code = 'OURS') => send(w, ann, { kind: 'set_referrer', code });
const told = (rate: MaybeKnown<bigint> | undefined) => (rate?.known ? f(rate.value) : null);
/** What every place says that a future costs them: the review, the list of markets, and their own rates. */
const saidOf = async (w: World) => {
  const asked = market('buy', { amount: '0.1', price: '101000' });
  const { value: review } = await w.venue.preview(ann.account, asked);
  const listed = (await w.venue.markets(ann.account)).value.find((one) => one.symbol === BTC);
  const own = (await w.venue.feeStatus(ann.account)).value.account;
  return [told(review.rates?.takerFeeBps), told(listed?.takerFeeBps), told(own?.perpetual.takerFeeBps), told(own?.perpetual.makerFeeBps)];
};

// Catches: a discount that is promised and not taken off, taken off our fee too, or said otherwise in one of the places that name it.
it('takes 4% off the exchange’s own fee from then on, and nothing off ours', async () => {
  const w = btc();
  await send(w, ann, { kind: 'approve_builder_fee', builder, maxFeeBps: a('2.5') });
  const buys = () => market('buy', { amount: '0.1', price: '101000', builderFee: { builder, feeBps: a('2.5') } });
  expect(await saidOf(w)).toEqual(['4.5', '4.5', '4.5', '1.5']);
  await send(w, ann, buys());

  expect((await w.venue.referral(ann.account)).value).toEqual({ referredBy: null, takesOff: a('0.04'), pays: a('0.1') });
  expect(await names(w)).toMatchObject({ accepted: true });
  expect((await w.venue.referral(ann.account)).value.referredBy).toMatchObject({ code: 'OURS' });
  expect(await saidOf(w)).toEqual(['4.32', '4.32', '4.32', '1.44']);
  await send(w, ann, buys());
  await send(w, ann, order('sell', { amount: '0.1', price: '100000', timeInForce: 'ALO' }));
  w.trade('BTC', { px: '100001', sz: '10', takerSide: 'buy' });

  // Ten thousand dollars each time: $4.50 and then $4.32 to take, $1.44 to wait, and ours is $2.50 before and after.
  expect((await fillsOf(w, ann)).map((x) => [f(x.venueFee), f(x.builderFee)])).toEqual([
    ['4.5', '2.5'],
    ['4.32', '2.5'],
    ['1.44', '0'],
  ]);
});

// Catches: somebody's first answer written over by a second one, one from a trading key, or one that is gone after a restart.
it('is answered once, by the person, and stands for good', async () => {
  const w = btc();
  await names(w);
  await expect(names(w, 'OTHERS')).rejects.toMatchObject({ refusal: { code: 'venue_rejected' } });
  w.restart();
  w.live('BTC', { bid: '99990', ask: '100000' });
  expect((await w.venue.referral(ann.account)).value.referredBy).toMatchObject({ code: 'OURS' });
  expect((await saidOf(w))[0]).toBe('4.32');
});
