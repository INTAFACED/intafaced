import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire, type PreparedVenueAction, type UserVenueAccount } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import type { TestVenueTypedData } from './signing.js';
import { TEST_VENUE_MARKETS, answerTestVenue } from './http-server.js';
import { seedTestVenue } from './index.js';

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

  async function signedOrder(k: typeof mine, n: number, venue = sim) {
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
    const { out: prepared } = await call(venue, '/prepare', { account: acct(k), signer, intent });
    const t = (prepared as unknown as PreparedVenueAction).typedData as TestVenueTypedData;
    const signature = await k.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return { prepared, signature: { digest: (prepared as unknown as PreparedVenueAction).digest, signature, signedBy: signer.address } };
  }

  it('down refuses only that account; lost answers apply the order and answer not definite; others are untouched', async () => {
    expect((await call(sim, '/test/account-switches', { owner: mine.address, down: true })).status).toBe(200);
    expect((await call(sim, '/balances', { account: acct(mine) })).out).toMatchObject({ refusal: { code: 'venue_down' } });
    expect((await call(sim, '/balances', { account: acct(other) })).status).toBe(200);
    await call(sim, '/test/account-switches', { owner: mine.address, down: false, loseAnswers: 1 });

    const order = await signedOrder(mine, 1);
    const lost = await call(sim, '/submit', order);
    expect(lost.out).toEqual({ definite: false, reason: 'timeout' });
    const again = await call(sim, '/submit', order);
    expect(again.out).toMatchObject({ definite: true, accepted: true });
    expect(((await call(sim, '/open-orders', { account: acct(mine) })).out.value as unknown[]).length).toBe(1);

    const theirs = await call(sim, '/submit', await signedOrder(other, 2));
    expect(theirs.out).toMatchObject({ definite: true, accepted: true });
  });

  // Catches: a reader finding the order between its lost answer and the account going down, so a journey that needs an unknown order sees an accepted one; it is timing, which no type holds.
  it('downAfterLostAnswer takes the account down with the lost answer, so no read can find the order in between', async () => {
    const local = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 10, 10, 3)), markets: TEST_VENUE_MARKETS });
    local.deposit(acct(mine), 'USDC', parseAmount('1000'), 'seed:mine');
    await call(local, '/test/account-switches', { owner: mine.address, loseAnswers: 1, downAfterLostAnswer: true });
    expect((await call(local, '/open-orders', { account: acct(mine) })).status).toBe(200);
    expect((await call(local, '/submit', await signedOrder(mine, 5, local))).out).toEqual({ definite: false, reason: 'timeout' });
    expect((await call(local, '/open-orders', { account: acct(mine) })).out).toMatchObject({ refusal: { code: 'venue_down' } });
    await call(local, '/test/account-switches', { owner: mine.address, down: false });
    expect((await call(local, '/open-orders', { account: acct(mine) })).out.value).toHaveLength(1);
  });

  it('dropAnswers applies nothing and answers not definite; the same bytes again are applied once', async () => {
    await call(sim, '/test/account-switches', { owner: mine.address, dropAnswers: 1 });
    const before = ((await call(sim, '/open-orders', { account: acct(mine) })).out.value as unknown[]).length;
    const order = await signedOrder(mine, 3);
    expect((await call(sim, '/submit', order)).out).toEqual({ definite: false, reason: 'timeout' });
    expect(((await call(sim, '/open-orders', { account: acct(mine) })).out.value as unknown[]).length).toBe(before);
    expect((await call(sim, '/submit', order)).out).toMatchObject({ definite: true, accepted: true });
    expect(((await call(sim, '/open-orders', { account: acct(mine) })).out.value as unknown[]).length).toBe(before + 1);
  });

  it('failAfterSend applies the order and answers a 5xx; the same bytes again are the venue answer, one order', async () => {
    await call(sim, '/test/account-switches', { owner: mine.address, failAfterSend: 1 });
    const order = await signedOrder(mine, 3);
    const failed = await call(sim, '/submit', order);
    expect(failed.status).toBe(500);
    const again = await call(sim, '/submit', order);
    expect(again.out).toMatchObject({ definite: true, accepted: true });
    const open = (await call(sim, '/open-orders', { account: acct(mine) })).out.value as { venueClientOrderId: string }[];
    expect(open.filter((o) => o.venueClientOrderId === (order.prepared as unknown as PreparedVenueAction).venueClientOrderId)).toHaveLength(
      1,
    );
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

  it('refuseClose refuses a reduce-only order on that market only, definitely and in its words, applying nothing', async () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 10, 10, 3)), markets: TEST_VENUE_MARKETS });
    sim.deposit(acct(mine), 'USDC', parseAmount('1000'), 'seed:mine');
    await seedTestVenue(sim);
    const signer = { role: 'owner' as const, address: mine.address.toLowerCase() };
    const close = (symbol: string, n: number, reduceOnly = true) => ({
      kind: 'place_order',
      symbol,
      side: 'sell',
      type: 'market',
      amount: parseAmount('0.001'),
      price: parseAmount('50000'),
      timeInForce: 'IOC',
      reduceOnly,
      clientOrderKey: `order:switches:close:${n}`,
      builderFee: null,
    });
    const send = async (intent: Record<string, unknown>) => {
      const [status, raw] = await answerTestVenue(
        sim,
        'POST',
        '/prepare',
        JSON.stringify(encodeVenueWire({ account: acct(mine), signer, intent })),
      );
      if (status !== 200) return { status, out: decodeVenueWire<Record<string, unknown>>(raw) };
      const prepared = decodeVenueWire<PreparedVenueAction & { typedData: TestVenueTypedData }>(raw);
      const t = prepared.typedData;
      const signature = await mine.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return call(sim, '/submit', { prepared, signature: { digest: prepared.digest, signature, signedBy: signer.address } });
    };
    expect((await send({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' })).out).toMatchObject({
      accepted: true,
    });
    const long = await send({
      ...close('BTC-PERP', 0, false),
      side: 'buy',
      type: 'market',
      price: parseAmount('61000'),
      timeInForce: 'IOC',
    });
    expect(long.out).toMatchObject({ definite: true, accepted: true });
    const before = ((await call(sim, '/open-orders', { account: acct(mine) })).out.value as unknown[]).length;
    expect(
      (
        await call(sim, '/test/account-switches', {
          owner: mine.address,
          refuseClose: { symbol: 'BTC-PERP', reason: 'TEST close refused' },
        })
      ).status,
    ).toBe(200);
    const refused = await send(close('BTC-PERP', 1));
    expect(refused.out).toMatchObject({
      definite: true,
      accepted: false,
      refusal: { code: 'venue_rejected', detail: 'TEST close refused (TEST switch)' },
    });
    expect(((await call(sim, '/open-orders', { account: acct(mine) })).out.value as unknown[]).length).toBe(before);
    expect((await send(close('BTC-PERP', 2, false))).out).not.toMatchObject({ refusal: { detail: 'TEST close refused (TEST switch)' } });
    await call(sim, '/test/account-switches', { owner: mine.address, refuseClose: null });
    expect((await send(close('BTC-PERP', 3))).out).not.toMatchObject({ refusal: { detail: 'TEST close refused (TEST switch)' } });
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
