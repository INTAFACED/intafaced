import Fastify from 'fastify';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { makeRef } from '@intafaced/contracts/actions/ref';
import { encodeVenueWire } from '@intafaced/venue-contracts';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';

let kit: TestVenueDoor;
beforeEach(async () => {
  kit = await TestVenueDoor.start();
});
afterEach(() => kit.stop());

// Catches the prepare route dropping the guard and accepting a review that another order made stale.
it('checks the confirmed account and position again on prepare', async () => {
  const door = kit.door();
  const venues = new UserVenueRouter({ doors: [door], store: kit.store, now: () => new Date(kit.clock) });
  const app = Fastify();
  attachUserVenueRoutes(app, venues, {
    requirePrincipal: () => kit.principal,
    requireTradeJurisdiction: () => true,
    slippageCapBps: null,
    spreadLimitBps: null,
  });
  const target = makeRef({ kind: 'market', venue: kit.sim.venue.id, symbol: 'ETH-PERP' });
  const order = ethPerp('order:review:routes', {
    type: 'market',
    amount: parseAmount('0.5'),
    price: parseAmount('3100'),
    timeInForce: 'IOC',
    label: null,
  });
  const quote = () => door.review(kit.principal, { owner: kit.owner, target, order });
  const signer = { role: 'agent', address: kit.agent.address.toLowerCase() };
  const prepare = (asked: Awaited<ReturnType<typeof quote>>) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner: kit.owner, signer, intent: encodeVenueWire(asked.order), guard: asked.guard },
    });

  const early = await quote();
  expect(early).toMatchObject({ order, guard: { size: '0.5', target: { ref: target, version: 'flat' } } });
  await kit.onVenue(ethPerp('order:review:other-tab', { type: 'market', timeInForce: 'IOC', price: 3100n * 10n ** 18n }));
  const refused = await prepare(early);
  expect([refused.statusCode, refused.json()]).toMatchObject([409, { intafacedCode: 'trade.venue_target_changed' }]);
  const asked = await quote();
  expect(encodeVenueWire(asked.position)).toEqual({ before: { side: 'long', size: '0.1' }, after: { side: 'long', size: '0.6' } });
  expect((await prepare(asked)).json()).toMatchObject({ actionKey: 'order:review:routes' });

  expect(await door.positionRefs(kit.principal, kit.owner)).toMatchObject({
    account: asked.guard.account,
    positions: [{ symbol: 'ETH-PERP', side: 'long', size: '0.1' }],
  });
  await expect(
    door.review(kit.principal, { owner: kit.owner, target, order: { ...order, side: 'sell', reduceOnly: true } }),
  ).rejects.toMatchObject({
    code: 'trade.venue_reduce_only_flip',
  });
  await app.close();
});
