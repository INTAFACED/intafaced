import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type PlaceUserOrderIntent, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS } from './http-server.js';
import type { TestVenueTypedData } from './signing.js';
import { TestVenueSimulator } from './simulator.js';

// J-cex-spot-05 at the venue: a resting order lowered in place, replaced at a new price in one signed action, and
// several cancelled in one signed action, each answered from the venue's own record. Every figure is TEST.

const a = parseAmount;
const BTC = 'BTC-USDC';

function world(
  opts: { amendsInPlace?: boolean; cancelsPerAction?: number; replacesCarryBuilderFee?: boolean } = {
    amendsInPlace: true,
    cancelsPerAction: 20,
  },
) {
  let now = Date.UTC(2026, 10, 16, 8, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date((now += 1000)), markets: TEST_VENUE_MARKETS, chainId: 84532, ...opts });
  const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet order-change trader')));
  const owner = key.address.toLowerCase();
  const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  const signer = { role: 'owner' as const, address: owner };
  const sign = async (intent: VenueIntent) => {
    const prepared = await sim.prepare(account, signer, intent);
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return { prepared, signature: { digest: prepared.digest, signature, signedBy: owner } };
  };
  const run = async (intent: VenueIntent) => {
    const { prepared, signature } = await sign(intent);
    return sim.submit(prepared, signature);
  };
  sim.deposit(account, 'USDC', a('10000'), 'chain:order-change:d1');
  return { sim, account, sign, run };
}

const buy = (key: string, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: BTC,
  side: 'buy',
  type: 'limit',
  amount: a('0.002'),
  price: a('50000'),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: `order:order-change:${key}`,
  builderFee: null,
  ...over,
});

type W = ReturnType<typeof world>;
const cloid = (w: W, key: string) => venueClientOrderId(w.sim.venue.id, `order:order-change:${key}`);
const byId = async (w: W, id: string) => (await w.sim.orderByClientId(w.account, id)).value;
const refusalOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (error) {
    return (error as { refusal?: { code: string } }).refusal?.code;
  }
  return 'none';
};

describe('TEST venue simulator: changing and cancelling resting orders (J-cex-spot-05)', () => {
  it('declared as carrying no builder fee on a replacement, refuses one that carries it, as the venue does (#12904)', async () => {
    expect(world().sim.venue.replacesCarryBuilderFee).toBeUndefined();
    const w = world({ replacesCarryBuilderFee: false });
    expect(w.sim.venue.replacesCarryBuilderFee).toBe(false);
    await w.run(buy('fee'));
    const withFee = buy('fee2', {
      price: a('49000'),
      builderFee: { builder: '0x00000000000000000000000000000000000000b9', feeBps: a('1') },
    });
    const refused = w.sim.prepare(
      w.account,
      { role: 'owner', address: w.account.owner },
      {
        kind: 'replace_order',
        symbol: BTC,
        venueClientOrderId: cloid(w, 'fee'),
        order: withFee,
      },
    );
    expect(await refusalOf(refused)).toBe('not_offered');
    expect(await byId(w, cloid(w, 'fee'))).toMatchObject({ status: 'open', price: a('50000') });
    expect(
      await w.run({ kind: 'replace_order', symbol: BTC, venueClientOrderId: cloid(w, 'fee'), order: buy('fee2', { price: a('49000') }) }),
    ).toMatchObject({ accepted: true });
  });
});
