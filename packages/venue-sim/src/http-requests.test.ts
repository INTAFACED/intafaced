import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { decodeVenueWire, encodeVenueWire, type PreparedVenueAction, type UserVenueAccount } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import type { TestVenueTypedData } from './signing.js';
import { TEST_VENUE_MARKETS, answerTestVenue } from './http-server.js';

const key = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST venue requests ${name}`)));

async function call<T = Record<string, unknown>>(sim: TestVenueSimulator, path: string, body: unknown) {
  const [status, out] = await answerTestVenue(sim, 'POST', path, JSON.stringify(encodeVenueWire(body)));
  return { status, out: decodeVenueWire<T>(out) };
}

type PreparedWithTypedData = PreparedVenueAction & { readonly typedData: TestVenueTypedData };

describe('the TEST venue request counter (/test/requests)', () => {
  it('separates reads from writes and counts accepted, rejected, no-op, down and malformed sends while ignoring /test/*', async () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 10, 10, 3)), markets: TEST_VENUE_MARKETS });
    const trader = key('trader');
    const intruder = key('intruder');
    const owner = trader.address.toLowerCase();
    const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
    const signer = { role: 'owner' as const, address: owner };

    const start = await call(sim, '/test/requests', {});
    expect(start.status).toBe(200);
    expect(start.out).toEqual({ count: 0, writes: 0, byPath: {}, label: 'TEST' });
    expect((await call(sim, '/test/requests', { owner })).out).toEqual({ owner, count: 0, writes: 0, byPath: {}, label: 'TEST' });

    expect((await call(sim, '/test/deposit', { account, asset: 'USDC', amount: parseAmount('100'), depositRef: 'req:seed' })).status).toBe(
      200,
    );
    expect((await call(sim, '/test/requests', {})).out).toEqual({ count: 0, writes: 0, byPath: {}, label: 'TEST' });

    expect((await call(sim, '/positions', { account })).status).toBe(200);
    expect((await call(sim, '/open-orders', { account })).status).toBe(200);
    expect((await call(sim, '/order-history', { account })).status).toBe(200);
    expect((await call(sim, '/test/requests', { owner })).out).toEqual({
      owner,
      count: 3,
      writes: 0,
      byPath: { '/positions': 1, '/open-orders': 1, '/order-history': 1 },
      label: 'TEST',
    });

    const historyBefore = (await call(sim, '/order-history', { account })).out.value;

    const refusedPrepare = await call(sim, '/prepare', {
      account,
      signer,
      intent: {
        kind: 'place_order',
        symbol: 'NO-SUCH-MARKET',
        side: 'buy',
        type: 'limit',
        amount: parseAmount('1'),
        price: parseAmount('50000'),
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: 'order:req:unknown-market',
        builderFee: null,
      },
    });
    expect(refusedPrepare.status).toBe(422);

    const tooBigPrepare = await call<PreparedWithTypedData>(sim, '/prepare', {
      account,
      signer,
      intent: {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: parseAmount('10'),
        price: parseAmount('50000'),
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: 'order:req:too-big',
        builderFee: null,
      },
    });
    expect(tooBigPrepare.status).toBe(200);
    const tooBig = tooBigPrepare.out;
    const tooBigSig = await trader.signTypedData({
      domain: tooBig.typedData.domain,
      types: tooBig.typedData.types,
      primaryType: tooBig.typedData.primaryType,
      message: tooBig.typedData.message,
    });
    const refusedSubmit = await call(sim, '/submit', {
      prepared: tooBig,
      signature: { digest: tooBig.digest, signature: tooBigSig, signedBy: owner },
    });
    expect(refusedSubmit.status).toBe(200);
    expect(refusedSubmit.out).toMatchObject({ definite: true, accepted: false });

    const noopCancel = await call<PreparedWithTypedData>(sim, '/prepare', {
      account,
      signer,
      intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:req:missing' },
    });
    expect(noopCancel.status).toBe(200);
    const noopPrepared = noopCancel.out;
    const noopSig = await trader.signTypedData({
      domain: noopPrepared.typedData.domain,
      types: noopPrepared.typedData.types,
      primaryType: noopPrepared.typedData.primaryType,
      message: noopPrepared.typedData.message,
    });
    const noopSubmit = await call(sim, '/submit', {
      prepared: noopPrepared,
      signature: { digest: noopPrepared.digest, signature: noopSig, signedBy: owner },
    });
    expect(noopSubmit.status).toBe(200);
    expect(noopSubmit.out).toMatchObject({ definite: true, accepted: false });

    const preparedRes = await call<PreparedWithTypedData>(sim, '/prepare', {
      account,
      signer,
      intent: {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: parseAmount('0.001'),
        price: parseAmount('30000'),
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: 'order:req:bad-sig',
        builderFee: null,
      },
    });
    expect(preparedRes.status).toBe(200);
    const prepared = preparedRes.out;
    const t = prepared.typedData;
    const wrongSig = await intruder.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    const rejectedSubmit = await call(sim, '/submit', {
      prepared,
      signature: { digest: prepared.digest, signature: wrongSig, signedBy: owner },
    });
    expect(rejectedSubmit.status).toBe(422);

    const [malformedStatus] = await answerTestVenue(sim, 'POST', '/submit', '{not-json');
    expect(malformedStatus).toBe(400);

    expect((await call(sim, '/test/account-switches', { owner, down: true })).status).toBe(200);
    const downPrepare = await call(sim, '/prepare', {
      account,
      signer,
      intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:req:down' },
    });
    expect(downPrepare.status).toBe(422);
    expect((await call(sim, '/test/account-switches', { owner, down: false })).status).toBe(200);

    expect((await call(sim, '/order-history', { account })).out.value).toEqual(historyBefore);

    expect((await call(sim, '/test/requests', { owner })).out).toEqual({
      owner,
      count: 13,
      writes: 8,
      byPath: { '/positions': 1, '/open-orders': 1, '/order-history': 3, '/prepare': 5, '/submit': 3 },
      label: 'TEST',
    });
    expect((await call(sim, '/test/requests', {})).out).toEqual({
      count: 14,
      writes: 9,
      byPath: { '/positions': 1, '/open-orders': 1, '/order-history': 3, '/prepare': 5, '/submit': 4 },
      label: 'TEST',
    });
    expect((await call(sim, '/test/requests', { owner: 'not-an-address' })).status).toBe(400);
  });
});
