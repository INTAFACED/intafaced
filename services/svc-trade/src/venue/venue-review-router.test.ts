import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { makeRef } from '@intafaced/contracts/actions/ref';
import type { ReviewedOrder } from '@intafaced/contracts/trade-venue-review-procedures';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { venueReviewRouter } from './venue-review-router.js';
import { UserVenueRouter } from './venue-router.js';

const SECRET = 'a-venue-review-test-edge-secret-long';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });

let kit: TestVenueDoor;
beforeEach(async () => {
  kit = await TestVenueDoor.start();
});
afterEach(() => kit.stop());

function signedIn() {
  const raw = encodePrincipal(kit.principal);
  const headers = {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'SG'),
    'x-intafaced-region': 'SG',
  };
  return edgeContext({ headers, id: 'req-venue-review' });
}

// Catches: the order route dropping what was confirmed, which switches every check on it off without a word; or an answer the app can't read.
it('carries a review to the app and what was confirmed back to the door', async () => {
  const venues = new UserVenueRouter({ doors: [kit.door()], store: kit.store, now: () => new Date(kit.clock) });
  const app = Fastify();
  attachUserVenueRoutes(app, venues, {
    requirePrincipal: () => kit.principal,
    requireTradeJurisdiction: () => true,
    slippageCapBps: null,
    spreadLimitBps: null,
  });
  const reviews = venueReviewRouter(venues).createCaller(signedIn());
  const target = makeRef({ kind: 'market', venue: kit.sim.venue.id, symbol: 'ETH-PERP' });
  const order: ReviewedOrder = {
    kind: 'place_order',
    symbol: 'ETH-PERP',
    side: 'buy',
    type: 'market',
    amount: '0.5',
    price: '3100',
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: 'order:review:routes',
    builderFee: null,
  };
  const quote = async () => {
    const answer = await reviews.quote({ owner: kit.owner, target, order });
    if (answer.state !== 'ready') throw new Error(answer.message);
    return answer;
  };
  const signer = { role: 'agent', address: kit.agent.address.toLowerCase() };
  const prepare = (asked: Awaited<ReturnType<typeof quote>>) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner: kit.owner, signer, intent: asked.order, guard: asked.guard },
    });

  const early = await quote();
  expect(early).toMatchObject({ order: { ...order, label: null }, guard: { size: '0.5', target: { ref: target, version: 'flat' } } });
  await kit.onVenue(ethPerp('order:review:other-tab', { type: 'market', timeInForce: 'IOC', price: 3100n * 10n ** 18n }));
  const refused = await prepare(early);
  expect([refused.statusCode, refused.json()]).toMatchObject([409, { intafacedCode: 'trade.venue_target_changed' }]);
  const asked = await quote();
  expect(asked.position).toEqual({ before: { side: 'long', size: '0.1' }, after: { side: 'long', size: '0.6' } });
  expect((await prepare(asked)).json()).toMatchObject({ actionKey: 'order:review:routes' });

  expect(await reviews.positions({ owner: kit.owner })).toMatchObject({
    state: 'ready',
    account: asked.guard.account,
    positions: [{ symbol: 'ETH-PERP', side: 'long', size: '0.1' }],
  });
  expect(await reviews.quote({ owner: kit.owner, target, order: { ...order, side: 'sell', reduceOnly: true } })).toMatchObject({
    state: 'refused',
    code: 'trade.venue_reduce_only_flip',
  });
  await expect(venueReviewRouter(null).createCaller(signedIn()).positions({ owner: kit.owner })).rejects.toMatchObject({
    code: 'SERVICE_UNAVAILABLE',
  });
  await app.close();
});
