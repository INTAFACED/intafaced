import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire, type PreparedVenueAction, type UserVenueAccount } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import type { TestVenueTypedData } from './signing.js';
import { TEST_VENUE_MARKETS, answerTestVenue } from './http-server.js';

const key = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet switches ${name}`)));

async function call(sim: TestVenueSimulator, path: string, body: unknown) {
  const [status, out] = await answerTestVenue(sim, 'POST', path, JSON.stringify(encodeVenueWire(body)));
  return { status, out: decodeVenueWire<Record<string, unknown>>(out) };
}

describe('the TEST venue per-account switches', () => {
  const sim = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 10, 10, 3)), markets: TEST_VENUE_MARKETS });
  const mine = key('mine');
  const other = key('other');
  const acct = (k: typeof mine): UserVenueAccount => ({ venueId: sim.venue.id, owner: k.address.toLowerCase(), subAccount: null });
  sim.deposit(acct(mine), 'USDC', parseAmount('1000'), 'seed:mine');
  sim.deposit(acct(other), 'USDC', parseAmount('1000'), 'seed:other');

  async function signedOrder(k: typeof mine, n: number) {
    const signer = { role: 'owner' as const, address: k.address.toLowerCase() };
    const intent = {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: parseAmount('0.001'),
      price: parseAmount('30000'),
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `order:switches:${n}`,
      builderFee: null,
    };
    const { out: prepared } = await call(sim, '/prepare', { account: acct(k), signer, intent });
    const t = (prepared as unknown as PreparedVenueAction).typedData as TestVenueTypedData;
    const signature = await k.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return { prepared, signature: { digest: (prepared as unknown as PreparedVenueAction).digest, signature, signedBy: signer.address } };
  }


  it('dropAnswers applies nothing and answers not definite; the same bytes again are applied once', async () => {
    await call(sim, '/test/account-switches', { owner: mine.address, dropAnswers: 1 });
    const before = ((await call(sim, '/open-orders', { account: acct(mine) })).out.value as unknown[]).length;
    const order = await signedOrder(mine, 3);
    expect((await call(sim, '/submit', order)).out).toEqual({ definite: false, reason: 'timeout' });
    expect(((await call(sim, '/open-orders', { account: acct(mine) })).out.value as unknown[]).length).toBe(before);
    expect((await call(sim, '/submit', order)).out).toMatchObject({ definite: true, accepted: true });
    expect(((await call(sim, '/open-orders', { account: acct(mine) })).out.value as unknown[]).length).toBe(before + 1);
  });


  it('failBeforeApply answers a 5xx and applies nothing; the same bytes again are applied then, one order (#13511)', async () => {
    await call(sim, '/test/account-switches', { owner: mine.address, failBeforeApply: 1 });
    const order = await signedOrder(mine, 4);
    const cloid = String(order.prepared.venueClientOrderId);
    const mineOpen = async () =>
      ((await call(sim, '/open-orders', { account: acct(mine) })).out.value as { venueClientOrderId: string }[]).filter(
        (o) => o.venueClientOrderId === cloid,
      );
    const failed = await call(sim, '/submit', order);
    expect(failed.status).toBe(500);
    expect(await mineOpen()).toHaveLength(0);
    const again = await call(sim, '/submit', order);
    expect(again.out).toMatchObject({ definite: true, accepted: true });
    expect(await mineOpen()).toHaveLength(1);
  });


  it('holdAccountReads holds /positions and /open-orders for that owner until released, stamping asOf at release', async () => {
    let now = Date.UTC(2026, 10, 10, 3, 0, 0);
    const localSim = new TestVenueSimulator({ clock: () => new Date(now), markets: TEST_VENUE_MARKETS });
    const myAcct: UserVenueAccount = { venueId: localSim.venue.id, owner: mine.address.toLowerCase(), subAccount: null };
    const otherAcct: UserVenueAccount = { venueId: localSim.venue.id, owner: other.address.toLowerCase(), subAccount: null };

    const enabled = await call(localSim, '/test/account-switches', { owner: mine.address, holdAccountReads: true });
    expect(enabled.status).toBe(200);
    expect(enabled.out).toMatchObject({ holdAccountReads: true, heldReads: { positions: 0, openOrders: 0 } });

    let posDone = false;
    let ordDone = false;
    const posPromise = call(localSim, '/positions', { account: myAcct }).then((r) => {
      posDone = true;
      return r;
    });
    const ordPromise = call(localSim, '/open-orders', { account: myAcct }).then((r) => {
      ordDone = true;
      return r;
    });

    expect((await call(localSim, '/positions', { account: otherAcct })).status).toBe(200);
    expect((await call(localSim, '/open-orders', { account: otherAcct })).status).toBe(200);
    expect((await call(localSim, '/balances', { account: myAcct })).status).toBe(200);
    expect(posDone).toBe(false);
    expect(ordDone).toBe(false);
    expect((await call(localSim, '/test/account-switches', { owner: mine.address })).out).toMatchObject({
      holdAccountReads: true,
      heldReads: { positions: 1, openOrders: 1 },
    });

    now += 4_250;
    const releasedAt = new Date(now);
    const released = await call(localSim, '/test/account-switches', { owner: mine.address, holdAccountReads: false });
    expect(released.status).toBe(200);
    expect(released.out).toMatchObject({ holdAccountReads: false, heldReads: { positions: 0, openOrders: 0 } });

    const [posRes, ordRes] = await Promise.all([posPromise, ordPromise]);
    expect(posRes.status).toBe(200);
    expect(ordRes.status).toBe(200);
    expect(posRes.out.asOf).toEqual(releasedAt);
    expect(ordRes.out.asOf).toEqual(releasedAt);
  });
});
