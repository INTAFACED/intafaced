import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenueAccount, VenueIntent } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import type { TestVenueTypedData } from './signing.js';
import { TEST_VENUE_MARKETS, seedTestVenue } from './http-server.js';

// A preview promises the figures "from the same rules submit applies": a desk that shows a fee for an order the venue
// will refuse offers the person something the venue never does.

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet post-only-preview')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };

async function freshVenue() {
  const sim = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 10, 8, 12)), markets: TEST_VENUE_MARKETS });
  const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  await seedTestVenue(sim, { symbols: new Set(['BTC-USDC']) });
  sim.deposit(account, 'USDC', parseAmount('1000000'), 'dep:post-only-preview:USDC');
  sim.deposit(account, 'BTC', parseAmount('100'), 'dep:post-only-preview:BTC');
  const submit = async (intent: VenueIntent) => {
    const prepared: PreparedVenueAction = await sim.prepare(account, signer, intent);
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner });
  };
  return { sim, account, submit };
}

// The seeded BTC-USDC ladder rests bids at 59,990 down and asks at 60,010 up, so these prices land on both sides of it.
const postOnly = fc.record({
  side: fc.constantFrom('buy' as const, 'sell' as const),
  price: fc.integer({ min: 5993, max: 6007 }).map((tens) => parseAmount(String(tens * 10))),
  amount: fc.integer({ min: 1, max: 30 }).map((tenths) => parseAmount((tenths / 10).toFixed(1))),
});

describe('post-only preview and submit', () => {
  // Catches: a preview that prices a crossing post-only order as a resting maker order (full amount at the maker rate)
  // while submit refuses it; each path type-checks and lints alone, and the example cases pin one price, not the
  // whole band around the touch where the two judgements part.
  it('a post-only order submit refuses previews that refusal in its words and no fee; one it places previews none', async () => {
    await fc.assert(
      fc.asyncProperty(postOnly, async ({ side, price, amount }) => {
        const { sim, account, submit } = await freshVenue();
        const intent: PlaceUserOrderIntent = {
          kind: 'place_order',
          symbol: 'BTC-USDC',
          side,
          type: 'limit',
          amount,
          price,
          timeInForce: 'ALO',
          reduceOnly: false,
          clientOrderKey: 'order:post-only-preview:1',
          builderFee: null,
        };
        const preview = (await sim.preview(account, intent)).value;
        const outcome = await submit(intent);
        if (!outcome.definite) throw new Error('the TEST venue gave no definite answer');
        if (outcome.accepted) {
          expect(preview.refusal ?? null).toBeNull();
          return;
        }
        expect(preview.venueFee.known && preview.venueFee.value.amount).toBe(0n);
        expect(preview.builderFee.known && preview.builderFee.value.amount).toBe(0n);
        expect(preview.refusal).toEqual(outcome.refusal);
      }),
      { numRuns: 20, includeErrorInReport: true },
    );
  });
});
