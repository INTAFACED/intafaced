import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import {
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PlaceUserOrdersIntent,
  type UserVenueAccount,
  type VenueIntent,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, seedTestVenue } from './http-server.js';
import type { TestVenueTypedData } from './signing.js';
import { TestVenueSimulator } from './simulator.js';

const a = parseAmount;
const ETH = 'ETH-PERP';

async function world() {
  let now = Date.UTC(2026, 11, 22, 8, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date((now += 1000)), markets: TEST_VENUE_MARKETS, chainId: 84532 });
  sim.declareExitsWithEntry(true);
  await seedTestVenue(sim);
  const trader = async (name: string) => {
    const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet grouped exits ${name}`)));
    const owner = key.address.toLowerCase();
    const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
    const run = async (intent: VenueIntent) => {
      const prepared = await sim.prepare(account, { role: 'owner', address: owner }, intent);
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner });
    };
    sim.deposit(account, 'USDC', a('500000'), `chain:grouped:${name}`);
    await run({ kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' });
    return { account, run };
  };
  const me = await trader('me');
  const other = await trader('other');
  const byKey = async (key: string) => (await sim.orderByClientId(me.account, venueClientOrderId(sim.venue.id, key))).value;
  const position = async () => (await sim.positions(me.account)).value.find((p) => p.symbol === ETH && p.size !== ZERO) ?? null;
  return { sim, me, other, byKey, position };
}

const order = (over: Partial<PlaceUserOrderIntent>): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: ETH,
  side: 'buy',
  type: 'limit',
  amount: a('1'),
  price: a('3000'),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: 'order:other:hit',
  builderFee: null,
  ...over,
});
const group = (key: string, over: Partial<PlaceUserOrderIntent> = {}, stopAt = '2900'): PlaceUserOrdersIntent => {
  const entry = order({ clientOrderKey: `${key}:entry`, ...over });
  const exit = (role: 'stop_loss' | 'take_profit', at: string, worst: string) =>
    order({
      ...over,
      side: 'sell',
      type: 'market',
      timeInForce: 'IOC',
      price: a(worst),
      reduceOnly: true,
      clientOrderKey: `${key}:${role}`,
      parentClientOrderKey: entry.clientOrderKey,
      trigger: { role, source: 'mark', price: a(at) },
    });
  return { kind: 'place_orders', actionKey: key, orders: [entry, exit('stop_loss', stopAt, '2610'), exit('take_profit', '3100', '2790')] };
};
const legs = (outcome: VenueSubmitOutcome) => {
  if (!outcome.definite || !outcome.accepted) throw new Error(`expected it taken, got ${JSON.stringify(outcome)}`);
  return outcome.legs ?? [];
};

describe('TEST venue simulator: an entry signed with its exits, as Hyperliquid answers it', { timeout: 60_000 }, () => {
  // Catches: the simulator taking grouped exits by default, so journeys on the old path would test another venue's rules; the
  // capability is one optional flag, and nothing else reads it.
  it('takes none until the control declares it, and then stops linking exits placed after their entry', async () => {
    const w = await world();
    const linked = async () => (await w.sim.markets(null)).value.find((m) => m.symbol === ETH)!.attachedExits;
    expect(await linked()).toBe(false);
    w.sim.declareExitsWithEntry(false);
    expect(await linked()).toBe(true);
    await expect(w.me.run(group('order:me:1', { type: 'market', timeInForce: 'IOC', price: a('3010') }))).rejects.toMatchObject({
      refusal: { code: 'not_offered', detail: 'a trigger order is signed on its own' },
    });
  });

  // Catches: a journey passing on a simulator that stands the exits a step after the fill, or fires one twice; both are ordinary
  // order rows, and only a real sequence of fills shows them.
  it('a market entry: the exits stand in the same answer, the stop closes the position at its mark, and the target ends with it', async () => {
    const w = await world();
    const [entry, stop, target] = legs(await w.me.run(group('order:me:2', { type: 'market', timeInForce: 'IOC', price: a('3010') })));
    expect(entry).toMatchObject({ accepted: true, order: { status: 'filled', filled: a('1') } });
    for (const leg of [stop, target])
      expect(leg).toMatchObject({ accepted: true, order: { status: 'open', trigger: { state: 'waiting' } } });
    expect((await w.sim.openOrders(w.me.account)).value.map((o) => o.waitsForEntry ?? false)).toEqual([false, false]);
    w.sim.setMark(ETH, a('2890'));
    expect(await w.position()).toBeNull();
    expect(await w.byKey('order:me:2:stop_loss')).toMatchObject({ status: 'filled', filled: a('1') });
    expect(await w.byKey('order:me:2:take_profit')).toMatchObject({ status: 'canceled', cancelReason: 'linked' });
  });

  // Catches: a part-filled market entry shown bare, or a stop bigger than the position opening the other way: Hyperliquid stands
  // the exits at the order's whole size (258 of 258 public samples), and reduce-only closes only what is held.
  it('a market entry filled in part: the exits stand at the whole size and close only what it filled', async () => {
    const w = await world();
    const best = (await w.sim.book(ETH, 1)).value.asks[0]!;
    const amount = best.amount + a('2');
    const outcome = await w.me.run(group('order:me:3', { type: 'market', timeInForce: 'IOC', price: best.price, amount }));
    expect(legs(outcome)[0]).toMatchObject({ accepted: true, order: { status: 'canceled', filled: best.amount } });
    expect(await w.byKey('order:me:3:stop_loss')).toMatchObject({ status: 'open', amount });
    expect((await w.byKey('order:me:3:stop_loss'))?.waitsForEntry).toBeUndefined();
    w.sim.setMark(ETH, a('2890'));
    expect(await w.position()).toBeNull();
    expect(await w.byKey('order:me:3:stop_loss')).toMatchObject({ filled: best.amount });
  });

  // Catches: an exit armed on the first part of a resting entry, which Hyperliquid does not do: a journey would call that part
  // protected when the real venue leaves it bare.
  it('a resting entry: its exits wait, stay asleep on a part fill, and stand when it has filled whole', async () => {
    const w = await world();
    const [entry, stop] = legs(await w.me.run(group('order:me:4')));
    expect(entry).toMatchObject({ accepted: true, order: { status: 'open', filled: ZERO } });
    expect(stop).toMatchObject({ accepted: true, order: { status: 'open', waitsForEntry: true } });
    const hit = (n: number, amount: string) =>
      w.other.run(order({ side: 'sell', timeInForce: 'IOC', amount: a(amount), clientOrderKey: `order:other:hit-${n}` }));
    await hit(1, '0.4');
    expect(await w.position()).toMatchObject({ size: a('0.4') });
    w.sim.setMark(ETH, a('2890'));
    expect(await w.position()).toMatchObject({ size: a('0.4') });
    w.sim.setMark(ETH, a('3000'));
    await hit(2, '0.6');
    expect((await w.byKey('order:me:4:stop_loss'))?.waitsForEntry).toBeUndefined();
    w.sim.setMark(ETH, a('2890'));
    expect(await w.position()).toBeNull();
  });

  // Catches: exits left resting after their entry was cancelled, so a later position is closed by a stop the trader cancelled.
  it('cancelling a resting entry ends its exits, also when part of it filled', async () => {
    const w = await world();
    legs(await w.me.run(group('order:me:5')));
    await w.other.run(order({ side: 'sell', timeInForce: 'IOC', amount: a('0.4'), clientOrderKey: 'order:other:hit-5' }));
    expect(await w.me.run({ kind: 'cancel_order', symbol: ETH, clientOrderKey: 'order:me:5:entry' })).toMatchObject({ accepted: true });
    for (const role of ['stop_loss', 'take_profit'])
      expect(await w.byKey(`order:me:5:${role}`)).toMatchObject({ status: 'canceled', cancelReason: 'entry_ended' });
    expect(await w.position()).toMatchObject({ size: a('0.4') });
  });

  // Catches: exits kept for an entry that never was, or an entry undone because its stop was refused; each leg is a well-typed answer.
  it('a refused entry leaves nothing; a refused exit leaves the entry and the other exit', async () => {
    const w = await world();
    const none = await w.me.run(group('order:me:6', { type: 'market', timeInForce: 'IOC', price: a('2000') }, '1990'));
    expect(none).toMatchObject({ definite: true, accepted: false, refusal: { code: 'venue_rejected' } });
    expect(await w.byKey('order:me:6:stop_loss')).toBeNull();
    expect((await w.sim.openOrders(w.me.account)).value).toEqual([]);
    const [entry, stop, target] = legs(
      await w.me.run(group('order:me:7', { type: 'market', timeInForce: 'IOC', price: a('3010') }, '3050')),
    );
    expect(entry).toMatchObject({ accepted: true, order: { status: 'filled' } });
    expect(stop).toMatchObject({ accepted: false, refusal: { code: 'venue_rejected' } });
    expect(target).toMatchObject({ accepted: true, order: { status: 'open' } });
  });
});
