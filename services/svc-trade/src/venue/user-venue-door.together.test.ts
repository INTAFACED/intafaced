import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, type BuilderFeeValue } from './user-venue-door.js';

// J-derivatives-03 #9 at the door: a close and an open signed together (`place_orders`) on a venue that takes them in one
// signed action. Each order is checked as an order alone (our builder fee, the listing gate), the action is stored under
// its one business key, a retry is the stored action and places nothing new, and each order's builder fee is ours to the
// builder-fee poster exactly as an order sent alone. Against the TEST venue simulator over loopback HTTP.

const a = parseAmount;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-derivatives-03 reverse')));
const owner = key.address.toLowerCase();
const noStepUp: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'unused', consumedAt: null, replayed: false };
  },
};
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b9', feeBps: a('1') };

function closeServer(server: http.Server) {
  return new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

describe('UserVenueDoor: orders signed together (J-derivatives-03 #9)', { timeout: 60_000 }, () => {
  let together: { server: http.Server; sim: TestVenueSimulator; url: string };
  let alone: { server: http.Server; sim: TestVenueSimulator; url: string };

  beforeAll(async () => {
    together = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, ordersPerAction: 10 });
    alone = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 });
    for (const { sim } of [together, alone]) {
      await seedTestVenue(sim);
      sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:dv03-reverse');
    }
  });
  afterAll(async () => {
    await closeServer(together.server);
    await closeServer(alone.server);
  });

  function door(url: string, store = new InMemoryPreparedActionStore()) {
    return {
      store,
      d: new UserVenueDoor({
        connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 5000 }),
        appEnv: 'test',
        store,
        stepUp: noStepUp,
        builder: BUILDER,
        now: () => new Date(),
        listings: new StoreVenueRoutingGate(listedTestStore(['ETH-PERP'])),
        slippageCapBps: 50,
        closeSlippageBps: 1000,
      }),
    };
  }

  /** Approved our builder fee, 5x isolated, and long 1 ETH-PERP on the door's venue. */

  it("a venue whose orders a trading session's key signs: the desk signs each order on its own, as only the owner's wallet signs them together", async () => {
    // Hyperliquid takes several orders in one action, but its orders are signed by the session key, an agent, which this
    // door never lets sign orders together: the desk is told 1, so it never offers what the door would refuse.
    together.sim.declareTradesSignedBy('session_key');
    try {
      expect(await door(together.url).d.status()).toMatchObject({ available: true, tradesSignedBy: 'session_key', ordersPerAction: 1 });
    } finally {
      together.sim.declareTradesSignedBy(null);
    }
    expect(await door(together.url).d.status()).toMatchObject({ available: true, ordersPerAction: 10 });
  });
});
