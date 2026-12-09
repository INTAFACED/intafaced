import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type PlaceUserOrderIntent, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, moveTestLadder, seedTestVenue } from './http-server.js';
import type { TestVenueTypedData } from './signing.js';
import { TestVenueSimulator } from './simulator.js';

// J-derivatives-03 at the venue: trigger orders on the TEST perpetual ETH-PERP (a take profit, a stop loss, a stop
// market and a stop limit), judged on the mark or the last trade, resting on the venue until their price is crossed,
// firing once, and failing in the venue's words when nothing is there to fill them. Every figure is TEST.

const a = parseAmount;
const ETH = 'ETH-PERP';

function world() {
  let now = Date.UTC(2026, 10, 12, 8, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date((now += 1000)), markets: TEST_VENUE_MARKETS, chainId: 84532 });
  const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet trigger trader')));
  const owner = key.address.toLowerCase();
  const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  const signer = { role: 'owner' as const, address: owner };
  const run = async (intent: VenueIntent) => {
    const prepared = await sim.prepare(account, signer, intent);
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner });
  };
  return { sim, account, run };
}

let n = 0;
const order = (over: Partial<PlaceUserOrderIntent>): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: ETH,
  side: 'sell',
  type: 'market',
  amount: a('1'),
  price: a('2900'),
  timeInForce: 'IOC',
  reduceOnly: true,
  clientOrderKey: `order:trigger-trader:${(n += 1)}`,
  builderFee: null,
  ...over,
});
const sl = (price: string, over: Partial<PlaceUserOrderIntent> = {}) =>
  order({ trigger: { price: a(price), source: 'mark', role: 'stop_loss' }, price: a('2900'), ...over });

/** Seeded, funded, 5x isolated on ETH-PERP and long 1 ETH, bought at the TEST ladder's best ask (3001). */
async function long() {
  const w = world();
  await seedTestVenue(w.sim);
  w.sim.deposit(w.account, 'USDC', a('5000'), 'chain:trigger:d1');
  expect(await w.run({ kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' })).toMatchObject({
    accepted: true,
  });
  const opened = await w.run(order({ side: 'buy', reduceOnly: false, price: a('3010'), clientOrderKey: 'order:trigger-trader:open' }));
  expect(opened).toMatchObject({ accepted: true, order: { status: 'filled', averagePrice: a('3001') } });
  return w;
}

const position = async (w: ReturnType<typeof world>) => (await w.sim.positions(w.account)).value.find((p) => p.symbol === ETH);
const byKey = async (w: ReturnType<typeof world>, key: string) =>
  (await w.sim.orderByClientId(w.account, venueClientOrderId(w.sim.venue.id, key))).value!;
const fillsOf = async (w: ReturnType<typeof world>, key: string) =>
  (await w.sim.fills(w.account, new Date(0))).value.filter((f) => f.venueClientOrderId === venueClientOrderId(w.sim.venue.id, key));

describe('TEST venue simulator: trigger orders (J-derivatives-03)', { timeout: 60_000 }, () => {
  it('a TEST control turns trigger orders on for a perpetual and back off (J-cex-spot-06 #6)', async () => {
    const w = world();
    w.sim.setTriggerSources('BTC-PERP', ['mark', 'last']);
    expect((await w.sim.markets(null)).value.find((m) => m.symbol === 'BTC-PERP')!.triggerSources).toEqual(['mark', 'last']);
    w.sim.setTriggerSources('BTC-PERP', []);
    expect((await w.sim.markets(null)).value.find((m) => m.symbol === 'BTC-PERP')!.triggerSources).toEqual([]);
    expect(() => w.sim.setTriggerSources('BTC-USDC', ['mark'])).toThrow(/cash spot/);
  });

  it('a TEST control lets cash spot hold stops judged on its last trade (J-cex-spot-08 #1): locked at placement, off the book until a trade crosses, cancel releases', async () => {
    const w = world();
    await seedTestVenue(w.sim);
    const SPOT = 'BTC-USDC';
    w.sim.deposit(w.account, 'BTC', a('4'), 'chain:spot-stop:btc');
    w.sim.deposit(w.account, 'USDC', a('200000'), 'chain:spot-stop:usdc');
    const spot = (over: Partial<PlaceUserOrderIntent>) => order({ symbol: SPOT, reduceOnly: false, builderFee: null, ...over });
    const stop = (price: bigint) => ({ price, source: 'last' as const, role: 'stop_loss' as const });
    const balance = async (asset: string) => (await w.sim.balances(w.account)).value.find((b) => b.asset === asset)!;
    const { bids, asks } = (await w.sim.book(SPOT, 10)).value;
    const bid = bids[0]!.price;
    // Off: cash spot takes no trigger order, and a mark is never a spot source.
    expect((await w.sim.markets(null)).value.find((m) => m.symbol === SPOT)!.triggerSources).toEqual([]);
    await expect(w.sim.prepare(w.account, { role: 'owner', address: w.account.owner }, spot({ trigger: stop(bid) }))).rejects.toMatchObject(
      {
        refusal: { code: 'not_offered' },
      },
    );
    w.sim.setTriggerSources(SPOT, ['last']);
    expect((await w.sim.markets(null)).value.find((m) => m.symbol === SPOT)!.triggerSources).toEqual(['last']);
    // A last trade to judge on: the account buys a little at the best ask.
    expect(await w.run(spot({ side: 'buy', type: 'limit', timeInForce: 'IOC', amount: a('0.01'), price: asks[0]!.price }))).toMatchObject({
      accepted: true,
      order: { status: 'filled' },
    });
    const last = asks[0]!.price;
    // A sell stop-limit of 1 BTC, triggering a tick under the best bid, limit at the best bid: the venue locks 1 BTC now.
    const before = await balance('BTC');
    const trigger = bids[1]!.price;
    const placed = await w.run(
      spot({ type: 'limit', timeInForce: 'GTC', price: bids[2]!.price, trigger: stop(trigger), clientOrderKey: 'order:spot-stop:sell' }),
    );
    expect(placed).toMatchObject({ accepted: true, order: { status: 'open', locked: a('1'), lockedAsset: 'BTC', reduceOnly: false } });
    const held = await byKey(w, 'order:spot-stop:sell');
    expect(held.trigger).toMatchObject({ price: trigger, source: 'last', state: 'waiting' });
    expect((await balance('BTC')).locked - before.locked).toBe(a('1'));
    expect((await balance('BTC')).free).toBe(before.free - a('1'));
    // Not on the book: the asks are exactly what they were.
    expect((await w.sim.book(SPOT, 10)).value.asks.some((l) => l.price === bids[2]!.price)).toBe(false);
    // A buy stop locks its quote the same way; cancelled while waiting, it never fires and its lock returns whole.
    const usdc = await balance('USDC');
    const buy = await w.run(
      spot({
        side: 'buy',
        type: 'limit',
        timeInForce: 'GTC',
        price: asks[3]!.price,
        amount: a('0.5'),
        trigger: stop(asks[2]!.price),
        clientOrderKey: 'order:spot-stop:buy',
      }),
    );
    expect(buy).toMatchObject({ accepted: true, order: { status: 'open', lockedAsset: 'USDC', trigger: { state: 'waiting' } } });
    expect((await balance('USDC')).locked - usdc.locked).toBe((await byKey(w, 'order:spot-stop:buy')).locked);
    expect((await byKey(w, 'order:spot-stop:buy')).locked).toBeGreaterThan(ZERO);
    expect(await w.run({ kind: 'cancel_order', symbol: SPOT, clientOrderKey: 'order:spot-stop:buy' })).toMatchObject({ accepted: true });
    expect(await balance('USDC')).toEqual(usdc);
    // The account sells into the best bid: the last trade is now under the trigger, and the stop fires once on the venue.
    expect(last).toBeGreaterThan(trigger);
    expect(
      await w.run(spot({ type: 'limit', timeInForce: 'IOC', amount: bids[0]!.amount + bids[1]!.amount, price: bids[1]!.price })),
    ).toMatchObject({ accepted: true, order: { status: 'filled' } });
    // The fired limit sells its 1 BTC into the next bid, no lower than its limit, and nothing stays locked.
    expect(await byKey(w, 'order:spot-stop:sell')).toMatchObject({
      status: 'filled',
      filled: a('1'),
      locked: ZERO,
      trigger: { state: 'triggered' },
    });
    expect((await fillsOf(w, 'order:spot-stop:sell')).every((f) => f.price >= bids[2]!.price)).toBe(true);
    expect((await balance('BTC')).locked).toBe(before.locked);
    w.sim.setTriggerSources(SPOT, []);
  });

  it('a stop limit outside the price band cannot fill when its trigger fires (#9963)', async () => {
    const w = await long();
    w.sim.setMarketLimits(ETH, { priceBandBps: a('10') });
    const key = 'order:trigger-trader:stop-band';
    expect(await w.run(sl('2980', { type: 'limit', timeInForce: 'GTC', price: a('2950'), clientOrderKey: key }))).toMatchObject({
      accepted: true,
    });

    w.sim.setMark(ETH, a('2980'));
    expect(await fillsOf(w, key)).toHaveLength(0);
    expect(await position(w)).toMatchObject({ size: a('1') });
    // The band at the fire is 10 bps of the book's middle, 3000.5: 2997.4995 to 3003.5005. The order fails and frees its lock.
    expect(await byKey(w, key)).toMatchObject({
      status: 'rejected',
      filled: ZERO,
      locked: ZERO,
      trigger: {
        state: 'failed',
        failure: 'ETH-PERP takes limit prices from 2997.4995 to 3003.5005 USDC right now, so the triggered order at 2950 USDC did not rest',
      },
    });
    expect((await w.sim.openOrders(w.account)).value).toHaveLength(0);
  });

  it('a resting stop limit cannot close more than the position still holds (#9961)', async () => {
    const w = await long();
    const key = 'order:trigger-trader:stop-rest';
    expect(
      await w.run(
        sl('2980', {
          type: 'limit',
          timeInForce: 'GTC',
          price: a('3000'),
          clientOrderKey: key,
        }),
      ),
    ).toMatchObject({ accepted: true });

    w.sim.setMark(ETH, a('2980'));
    expect(await byKey(w, key)).toMatchObject({ status: 'open', trigger: { state: 'triggered' } });
    expect(await w.run(order({ amount: a('0.6') }))).toMatchObject({ order: { filled: a('0.6') } });
    expect(await position(w)).toMatchObject({ size: a('0.4') });

    await moveTestLadder(w.sim, ETH, a('3001'));
    const fills = await fillsOf(w, key);
    expect(fills.reduce((size, fill) => size + fill.amount, 0n)).toBe(a('0.4'));
    // It closed the position, and the venue cancelled what was left of it.
    expect(await position(w)).toBeUndefined();
    expect(await byKey(w, key)).toMatchObject({ filled: a('0.4'), locked: ZERO });
  });
});
