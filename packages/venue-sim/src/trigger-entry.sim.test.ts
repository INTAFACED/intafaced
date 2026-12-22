import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type PlaceUserOrderIntent, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, seedTestVenue } from './http-server.js';
import type { TestVenueTypedData } from './signing.js';
import { TestVenueSimulator } from './simulator.js';

const a = parseAmount;
const ETH = 'ETH-PERP';

async function world(deposit = '500000') {
  let now = Date.UTC(2026, 11, 22, 8, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date((now += 1000)), markets: TEST_VENUE_MARKETS, chainId: 84532 });
  sim.declareEntersOnTrigger(true);
  await seedTestVenue(sim);
  const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet trigger entry')));
  const owner = key.address.toLowerCase();
  const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  const run = async (intent: VenueIntent) => {
    const prepared = await sim.prepare(account, { role: 'owner', address: owner }, intent);
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner });
  };
  sim.deposit(account, 'USDC', a(deposit), 'chain:trigger-entry');
  await run({ kind: 'update_leverage', symbol: ETH, leverageBps: 50_000, marginMode: 'isolated' });
  const read = async (key: string) => (await sim.orderByClientId(account, venueClientOrderId(sim.venue.id, key))).value;
  const position = async () => (await sim.positions(account)).value.find((p) => p.symbol === ETH && p.size !== ZERO) ?? null;
  const money = async () => (await sim.balances(account)).value.map((b) => [b.asset, b.free, b.locked]);
  return { sim, account, run, read, position, money };
}

const buyAbove = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: ETH,
  side: 'buy',
  type: 'market',
  amount: a('1'),
  price: a('3193'),
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: 'order:me:breakout',
  builderFee: null,
  trigger: { role: 'stop_loss', source: 'mark', price: a('3100') },
  ...over,
});

describe('TEST venue simulator: an entry that waits for its price, as Hyperliquid answers it', { timeout: 60_000 }, () => {
  // Catches: journeys of the old rules testing a venue that enters on a trigger; the capability is one optional flag, and nothing else reads it.
  it('takes none until the control declares it', async () => {
    const w = await world();
    w.sim.declareEntersOnTrigger(false);
    await expect(w.run(buyAbove())).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  });

  // Catches: margin locked while the entry waits, or a position opened before its price or twice after it; only a real sequence of marks shows it.
  it('holds nothing while it waits, opens the position once the mark reaches it, and is the same order all along', async () => {
    const w = await world();
    const before = await w.money();
    expect(await w.run(buyAbove())).toMatchObject({ definite: true, accepted: true });
    expect(await w.read('order:me:breakout')).toMatchObject({
      status: 'open',
      reduceOnly: false,
      origin: 'user',
      locked: ZERO,
      trigger: { state: 'waiting' },
    });
    expect(await w.money()).toEqual(before);
    w.sim.setMark(ETH, a('3099'));
    expect(await w.position()).toBeNull();
    w.sim.setMark(ETH, a('3100'));
    expect(await w.position()).toMatchObject({ side: 'long', size: a('1') });
    w.sim.setMark(ETH, a('3099'));
    w.sim.setMark(ETH, a('3101'));
    expect(await w.position()).toMatchObject({ size: a('1') });
    expect(await w.read('order:me:breakout')).toMatchObject({
      status: 'filled',
      filled: a('1'),
      locked: ZERO,
      trigger: { state: 'triggered' },
    });
  });

  // Catches: a fired entry with too little margin opening a position nothing backs, or leaving money locked; the balances only add up after the fact.
  it('ends for missing margin when it fires, opens nothing and leaves nothing locked', async () => {
    const w = await world('100');
    const before = await w.money();
    expect(await w.run(buyAbove())).toMatchObject({ definite: true, accepted: true });
    w.sim.setMark(ETH, a('3150'));
    expect(await w.read('order:me:breakout')).toMatchObject({ status: 'canceled', cancelReason: 'margin', filled: ZERO, locked: ZERO });
    expect(await w.position()).toBeNull();
    expect(await w.money()).toEqual(before);
  });

  // Catches: a buy stop below the price taken and filled at once at a price nobody chose; both sides of the mark are valid prices.
  it('refuses the side of the mark on which it would fire at once, for a breakout and for a touch', async () => {
    const w = await world();
    const refused = { definite: true, accepted: false, refusal: { code: 'venue_rejected' } };
    const at = (price: string) => ({ source: 'mark' as const, price: a(price) });
    expect(await w.run(buyAbove({ trigger: { role: 'stop_loss', ...at('2900') }, price: a('2990') }))).toMatchObject(refused);
    expect(await w.run(buyAbove({ trigger: { role: 'take_profit', ...at('3100') } }))).toMatchObject(refused);
    const touch = buyAbove({
      clientOrderKey: 'order:me:touch',
      type: 'limit',
      timeInForce: 'GTC',
      price: a('2900'),
      trigger: { role: 'take_profit', ...at('2900') },
    });
    expect(await w.run(touch)).toMatchObject({ definite: true, accepted: true });
    w.sim.setMark(ETH, a('2899'));
    const { value } = await w.sim.preview(w.account, buyAbove());
    expect(value).toMatchObject({
      atTrigger: { locked: { known: true, value: ZERO } },
      perpetual: { initialMargin: { known: true, value: a('638.6') } },
    });
    expect((await w.read('order:me:touch'))?.trigger?.state).toBe('triggered');
  });
});
