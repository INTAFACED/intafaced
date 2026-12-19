import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, UserVenueAccount } from '@intafaced/venue-contracts';
import { TEST_VENUE_NONCE_WINDOW_MS, TestVenueSimulator, type SimMarketConfig } from './simulator.js';
import type { TestVenueTypedData } from './signing.js';

const a = parseAmount;
const SPOT: SimMarketConfig = {
  symbol: 'BTC-USDC',
  kind: 'spot',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit'],
  timeInForce: ['GTC'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: a('1'),
  lotSize: a('0.001'),
  makerFeeBps: { known: true, value: a('1') },
  takerFeeBps: { known: true, value: a('3.5') },
};
const START = Date.UTC(2026, 11, 6, 10, 0, 0);

describe('the TEST venue keeps the nonce window it declares (#14007)', () => {
  let now = START;
  const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: [SPOT] });
  const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet nonce-window')));
  const owner = key.address.toLowerCase();
  const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  const signer = { role: 'owner' as const, address: owner };
  sim.deposit(account, 'USDC', a('10000'), 'chain:nonce-window:1');
  const sign = async (prepared: PreparedVenueAction) => {
    const typed = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({
      domain: typed.domain,
      types: typed.types,
      primaryType: typed.primaryType,
      message: typed.message,
    });
    return { digest: prepared.digest, signature, signedBy: owner };
  };
  const order = (clientOrderKey: string): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: a('0.01'),
    price: a('50000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey,
    builderFee: null,
  });

  it('declares when signed bytes stop applying: two days after their nonce', async () => {
    now = START;
    const prepared = await sim.prepare(account, signer, order('order:nonce-window:declared'));
    expect(prepared.expiresAtMs).toBe(START + TEST_VENUE_NONCE_WINDOW_MS);
  });

  it('applies bytes sent just inside the window, and refuses unapplied bytes sent once it has closed', async () => {
    now = START;
    const inside = await sim.prepare(account, signer, order('order:nonce-window:inside'));
    const late = await sim.prepare(account, signer, order('order:nonce-window:late'));
    const insideSig = await sign(inside);
    const lateSig = await sign(late);
    now = inside.expiresAtMs! - 1;
    expect(await sim.submit(inside, insideSig)).toMatchObject({ definite: true, accepted: true });
    now = late.expiresAtMs!;
    expect(await sim.submit(late, lateSig)).toMatchObject({ definite: true, accepted: false, refusal: { code: 'nonce_rejected' } });
    expect((await sim.orderByClientId(account, late.venueClientOrderId!)).value).toBeNull();
    expect(await sim.submit(inside, insideSig)).toMatchObject({ definite: true, accepted: true });
  });

  // Catches: an order landing after the deadline its owner confirmed, or a resting order taken off the book when that deadline passes; the venue applies the signed bytes, so only its own answer shows either.
  it('refuses bytes that land after their signed expiry, and leaves an order that landed in time resting past it', async () => {
    now = START;
    const landBy = new Date(START + 60_000);
    const inTime = await sim.prepare(account, signer, order('order:signed-expiry:in-time'), landBy);
    const late = await sim.prepare(account, signer, order('order:signed-expiry:late'), landBy);
    expect(sim.venue.signsExpiry).toBe(true);
    expect([inTime.signedExpiryMs, inTime.expiresAtMs]).toEqual([START + 60_000, START + 60_000]);
    const inTimeSig = await sign(inTime);
    const lateSig = await sign(late);
    now = START + 59_999;
    expect(await sim.submit(inTime, inTimeSig)).toMatchObject({ definite: true, accepted: true });
    now = START + 60_000;
    expect(await sim.submit(late, lateSig)).toMatchObject({ definite: true, accepted: false });
    expect((await sim.orderByClientId(account, late.venueClientOrderId!)).value).toBeNull();
    now = START + 24 * 60 * 60 * 1000;
    expect((await sim.orderByClientId(account, inTime.venueClientOrderId!)).value).toMatchObject({ status: 'open' });
  });

  // Catches: an expiry kept beside the signed bytes instead of inside them, which anyone holding the bytes could lift.
  it('refuses bytes whose expiry was changed after they were signed', async () => {
    now = START;
    const prepared = await sim.prepare(account, signer, order('order:signed-expiry:changed'), new Date(START + 60_000));
    const signature = await sign(prepared);
    for (const signedExpiryMs of [START + 3_600_000, undefined])
      await expect(sim.submit({ ...prepared, signedExpiryMs }, signature)).rejects.toThrow(/does not match its own digest/u);
  });
});
