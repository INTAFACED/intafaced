import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { USER_VENUE_READS, encodeVenueWire, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer } from '@intafaced/venue-sim';
import { NOT_OFFERED_INTENTS } from './fixtures/not-offered-intents.js';
import { answerUserVenue, HL_TESTNET_WALLET_CHAIN_ID } from './http-server.js';
import { NOT_OFFERED } from './not-offered.js';
import { HYPERLIQUID_NOT_OFFERED } from './refuses.js';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue, type FetchLike } from './venue.js';

/**
 * The journeys run on the TEST venue simulator in the beta's venue mode (strict, `realVenue`: tooling/scripts
 * local-test-venue.mjs), while a beta tester's app talks to this adapter. Whatever this adapter refuses, the simulator
 * started that way refuses too, with the same answer, so a journey is never green on something a tester is refused.
 * Both sides are read by what they answer over our HTTP venue protocol, never from a list.
 */

const OWNER = '0x00000000000000000000000000000000000000a1';
const account: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner: OWNER, subAccount: null };
const signer = { role: 'owner', address: OWNER } as const;

/** Nothing reaches the network: every call this adapter would send is refused here. */
const offline: FetchLike = async () => ({ ok: false, status: 500, text: async () => 'nothing is sent from these tests' });
const adapter = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: offline, clock: () => new Date(), timeoutMs: 50 });

type Answer = readonly [number, unknown];

const askAdapter = (path: string, body: Record<string, unknown>): Promise<Answer> =>
  answerUserVenue(
    adapter,
    { chainId: HL_TESTNET_WALLET_CHAIN_ID, deposit: null },
    { method: 'POST', path, rawBody: JSON.stringify(encodeVenueWire(body)) },
  );

let sim: { server: http.Server; url: string; displayName: string; venueId: string };

/** The simulator as the stack starts the first venue in strict real-venue mode (local-test-venue.mjs `serveTestVenue`). */
beforeAll(async () => {
  const started = await startTestVenueServer({
    host: '127.0.0.1',
    port: 0,
    appEnv: 'test',
    ordersPerAction: 10,
    scheduledCancelMinLeadMs: 5_000,
    realVenue: HYPERLIQUID_NOT_OFFERED,
    // The request-weight cap is the venue's rate, not an offer: this test asks every read once in a moment.
    weightBudgetPerMinute: null,
  });
  sim = { server: started.server, url: started.url, displayName: started.sim.venue.displayName, venueId: started.sim.venue.id };
  // The stack seeds it next (TEST makers, their margin and ladders): the venue's own TEST setup, which no refusal stops.
  await seedTestVenue(started.sim);
});
afterAll(async () => {
  await new Promise<void>((resolve) => sim.server.close(() => resolve()));
});

async function askSim(path: string, body: Record<string, unknown>): Promise<Answer> {
  const res = await fetch(`${sim.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(encodeVenueWire(body)),
  });
  return [res.status, await res.json()];
}

/** The read's name when the answer is "this venue does not offer it", else null. */
function lacked([status, body]: Answer, name: string): boolean {
  if (status !== 422 || body === null || typeof body !== 'object' || !('refusal' in body)) return false;
  const refusal = body.refusal as { code?: unknown; detail?: unknown };
  return refusal.code === 'not_offered' && typeof refusal.detail === 'string' && refusal.detail.endsWith(` does not offer ${name}`);
}

describe('the simulator in the beta venue mode refuses what this adapter refuses', () => {
  it('every read this adapter does not offer, the simulator refuses with the same answer, and no other', async () => {
    const adapterLacks: string[] = [];
    const simLacks: string[] = [];
    for (const [name, spec] of Object.entries(USER_VENUE_READS)) {
      const fromAdapter = await askAdapter(spec.path, {});
      const fromSim = await askSim(spec.path, {});
      if (lacked(fromAdapter, name)) {
        adapterLacks.push(name);
        expect(fromAdapter, name).toEqual([
          422,
          { refusal: { venueId: HL_TESTNET_VENUE_ID, code: 'not_offered', detail: `${adapter.venue.displayName} does not offer ${name}` } },
        ]);
      }
      if (lacked(fromSim, name)) {
        simLacks.push(name);
        expect(fromSim, name).toEqual([
          422,
          { refusal: { venueId: sim.venueId, code: 'not_offered', detail: `${sim.displayName} does not offer ${name}` } },
        ]);
      }
    }
    // The adapter lacks some reads today: a test that found none would prove nothing.
    expect(adapterLacks.length).toBeGreaterThan(0);
    expect(
      simLacks,
      'the simulator in strict mode answers a read the Hyperliquid adapter does not offer, or refuses one it offers',
    ).toEqual(adapterLacks);
  });

  it('every action kind this adapter refuses before signing, the simulator refuses with the same words', async () => {
    for (const kind of Object.keys(NOT_OFFERED) as (keyof typeof NOT_OFFERED)[]) {
      const intent: VenueIntent = NOT_OFFERED_INTENTS[kind];
      const fromAdapter = await askAdapter('/prepare', { account, signer, intent });
      expect(fromAdapter, kind).toEqual([
        422,
        { refusal: { venueId: HL_TESTNET_VENUE_ID, code: 'not_offered', detail: NOT_OFFERED[kind] } },
      ]);
      const fromSim = await askSim('/prepare', { account: { ...account, venueId: sim.venueId }, signer, intent });
      expect(fromSim, `${kind}: the simulator in strict mode builds what the Hyperliquid adapter refuses`).toEqual([
        422,
        { refusal: { venueId: sim.venueId, code: 'not_offered', detail: NOT_OFFERED[kind] } },
      ]);
    }
  });
});
