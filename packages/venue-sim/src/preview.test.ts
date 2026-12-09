import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, parseAmount, sub } from '@intafaced/ledger-client/money';
import {
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type VenueIntent,
  venueClientOrderId,
} from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { type TestVenueTypedData } from './signing.js';
import { TEST_VENUE_MARKETS, seedTestVenue } from './http-server.js';

const a = parseAmount;

function wallet(name: string) {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet ${name}`)));
  const address = key.address.toLowerCase();
  return {
    address,
    signer: { role: 'owner' as const, address },
    async sign(prepared: PreparedVenueAction) {
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return { digest: prepared.digest, signature, signedBy: address };
    },
  };
}

function world(chainId?: number) {
  const sim = new TestVenueSimulator({ clock: () => new Date(Date.UTC(2026, 10, 8, 12)), markets: TEST_VENUE_MARKETS, chainId });
  const w = wallet('preview-trader');
  const account: UserVenueAccount = { venueId: sim.venue.id, owner: w.address, subAccount: null };
  const run = async (intent: VenueIntent) => {
    const prepared = await sim.prepare(account, w.signer, intent);
    return sim.submit(prepared, await w.sign(prepared));
  };
  return { sim, w, account, run };
}

const order = (over: Partial<PlaceUserOrderIntent>): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'BTC-USDC',
  side: 'buy',
  type: 'limit',
  amount: a('0.5'),
  price: a('60020'),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: 'order:preview-trader:1',
  builderFee: null,
  ...over,
});

describe('preview', () => {
  it('an order against the position held: only the part that opens needs margin, in the preview and in the lock (#13022)', async () => {
    const { sim, account, run } = world();
    const other = wallet('preview-counterparty');
    const otherAccount: UserVenueAccount = { venueId: sim.venue.id, owner: other.address, subAccount: null };
    const runOther = async (intent: VenueIntent) => {
      const prepared = await sim.prepare(otherAccount, other.signer, intent);
      return sim.submit(prepared, await other.sign(prepared));
    };
    const leverage: VenueIntent = { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' };
    for (const [acct, go] of [
      [account, run],
      [otherAccount, runOther],
    ] as const) {
      sim.deposit(acct, 'USDC', a('100000'), `dep:${acct.owner}`);
      await go(leverage);
    }
    const perp = (n: number, over: Partial<PlaceUserOrderIntent>) =>
      order({ symbol: 'BTC-PERP', price: a('60000'), clientOrderKey: `order:preview-trader:close-${n}`, ...over });
    // A 0.5 long at 10x, bought from the counterparty's resting sell.
    await runOther(perp(1, { side: 'sell', clientOrderKey: 'order:counterparty:1' }));
    await run(perp(2, { side: 'buy' }));
    expect((await sim.positions(account)).value[0]).toMatchObject({ side: 'long', size: a('0.5'), margin: a('3000') });
    const usdc = async () => (await sim.balances(account)).value.find((b) => b.asset === 'USDC')!;
    const lockedBefore = (await usdc()).locked;

    // Sold in full, and in half, not reduce-only: no margin, only the fee reserve, 60,000 × 4.5 bps = 27 a unit.
    for (const [n, amount, fees] of [
      [3, '0.5', '13.5'],
      [4, '0.25', '6.75'],
    ] as const) {
      const sell = perp(n, { side: 'sell', amount: a(amount) });
      const p = (await sim.preview(account, sell)).value;
      expect(p.perpetual?.initialMargin).toEqual({ known: true, value: a('0') });
      expect(p.lock).toEqual({ asset: 'USDC', amount: a(fees) });
      // What the position would be after: smaller or gone, never larger.
      if (amount === '0.5') expect(p.perpetual?.liquidationPrice).toEqual({ known: false });
      const placed = await run(sell);
      if (!placed.definite || !placed.accepted) throw new Error('expected the sell to rest');
      expect(placed.order?.locked).toBe(a(fees));
      expect((await usdc()).locked).toBe(add(lockedBefore, a(fees)));
      await run({ kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: sell.clientOrderKey });
      expect((await usdc()).locked).toBe(lockedBefore);
    }

    // A sell of 0.75: the 0.25 that opens a short needs 0.25 × 60,000 / 10 = 1,500, plus fees on all of it.
    const big = perp(5, { side: 'sell', amount: a('0.75') });
    const p = (await sim.preview(account, big)).value;
    expect(p.perpetual?.initialMargin).toEqual({ known: true, value: a('1500') });
    expect(p.lock).toEqual({ asset: 'USDC', amount: a('1520.25') });
    const placed = await run(big);
    if (!placed.definite || !placed.accepted) throw new Error('expected the sell to rest');
    expect(placed.order?.locked).toBe(a('1520.25'));
    expect((await usdc()).locked).toBe(add(lockedBefore, a('1520.25')));
    // A second sell finds the long already spoken for: all of it opens, at full margin.
    const second = (await sim.preview(account, perp(6, { side: 'sell', amount: a('0.25') }))).value;
    expect(second.perpetual?.initialMargin).toEqual({ known: true, value: a('1500') });

    // It fills: the long closes and a 0.25 short opens on its 1,500; nothing else stays locked.
    const before = await usdc();
    await runOther(perp(7, { side: 'buy', amount: a('0.75'), clientOrderKey: 'order:counterparty:2' }));
    const [short] = (await sim.positions(account)).value;
    expect(short).toMatchObject({ side: 'short', size: a('0.25'), margin: a('1500') });
    const after = await usdc();
    expect(after.locked).toBe(a('1500'));
    // Nothing made or lost but the fees charged: 0.75 × 60,000 at the maker rate.
    const total = (b: { free: bigint; locked: bigint }) => add(b.free, b.locked);
    const fills = (await sim.fills(account, new Date(0))).value.filter((f) => f.side === 'sell');
    const fees = fills.reduce((sum, f) => add(sum, add(f.venueFee, f.builderFee)), 0n);
    expect(sub(total(before), total(after))).toBe(fees);
  });

  it('an order against the position held, cut in place: the opening part goes first, its margin freed (#13022)', async () => {
    const { sim, account, run } = world();
    const other = wallet('preview-counterparty');
    const otherAccount: UserVenueAccount = { venueId: sim.venue.id, owner: other.address, subAccount: null };
    const leverage: VenueIntent = { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' };
    sim.deposit(account, 'USDC', a('100000'), 'dep:a');
    sim.deposit(otherAccount, 'USDC', a('100000'), 'dep:b');
    await run(leverage);
    const p1 = await sim.prepare(otherAccount, other.signer, leverage);
    await sim.submit(p1, await other.sign(p1));
    const sell = order({ symbol: 'BTC-PERP', side: 'sell', price: a('60000'), clientOrderKey: 'order:counterparty:1' });
    const p2 = await sim.prepare(otherAccount, other.signer, sell);
    await sim.submit(p2, await other.sign(p2));
    await run(order({ symbol: 'BTC-PERP', price: a('60000'), clientOrderKey: 'order:preview-trader:long' }));
    const big = order({
      symbol: 'BTC-PERP',
      side: 'sell',
      amount: a('0.75'),
      price: a('61000'),
      clientOrderKey: 'order:preview-trader:cut',
    });
    const placed = await run(big);
    if (!placed.definite || !placed.accepted) throw new Error('expected the sell to rest');
    sim.declareAmendsInPlace(true);
    // 0.25 × (6,100 + 27.45) + 0.5 × 27.45.
    expect(placed.order?.locked).toBe(a('1545.5875'));
    const cut = await run({
      kind: 'amend_order',
      symbol: 'BTC-PERP',
      venueClientOrderId: venueClientOrderId(sim.venue.id, big.clientOrderKey),
      amount: a('0.5'),
      price: a('61000'),
    });
    if (!cut.definite || !cut.accepted) throw new Error('expected the cut to land');
    // What is left only closes the long: its fees alone.
    expect(cut.order?.locked).toBe(a('13.725'));
  });

  it('a resting close whose position shrank since: its margin comes from free at the fill, or it is cancelled (#13107)', async () => {
    for (const freeLeft of ['all', '100'] as const) {
      const { sim, account, run } = world();
      const other = wallet('preview-counterparty');
      const otherAccount: UserVenueAccount = { venueId: sim.venue.id, owner: other.address, subAccount: null };
      const runOther = async (intent: VenueIntent) => {
        const prepared = await sim.prepare(otherAccount, other.signer, intent);
        return sim.submit(prepared, await other.sign(prepared));
      };
      const leverage: VenueIntent = { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' };
      for (const [acct, go] of [
        [account, run],
        [otherAccount, runOther],
      ] as const) {
        sim.deposit(acct, 'USDC', a('100000'), `dep:${acct.owner}`);
        await go(leverage);
      }
      const perp = (key: string, over: Partial<PlaceUserOrderIntent>) =>
        order({ symbol: 'BTC-PERP', price: a('60000'), clientOrderKey: key, ...over });
      // A 0.5 long at 10x.
      await runOther(perp('order:counterparty:1', { side: 'sell' }));
      await run(perp('order:preview-trader:long', { side: 'buy' }));
      // A resting sell of 0.5 at 61,000, placed against the long: it closes, so it locks its fees alone, 13.725.
      const close = perp('order:preview-trader:close', { side: 'sell', price: a('61000') });
      const placed = await run(close);
      if (!placed.definite || !placed.accepted) throw new Error('expected the sell to rest');
      expect(placed.order?.locked).toBe(a('13.725'));
      // The long then closes another way, reduce-only, so the resting sell would now open a 0.5 short.
      await runOther(perp('order:counterparty:2', { side: 'buy' }));
      await run(perp('order:preview-trader:reduce', { side: 'sell', reduceOnly: true, timeInForce: 'IOC' }));
      expect((await sim.positions(account)).value.filter((p) => p.size !== 0n)).toEqual([]);
      const usdc = async () => (await sim.balances(account)).value.find((b) => b.asset === 'USDC')!;
      if (freeLeft === '100') {
        // Free cut to 100 USDC (the withdrawal's fee is 1).
        const free = (await usdc()).free;
        await run({
          kind: 'withdraw',
          asset: 'USDC',
          amount: sub(free, a('101')),
          destination: account.owner,
          withdrawalKey: 'withdraw:preview-trader:1',
        });
        expect((await usdc()).free).toBe(a('100'));
      }

      // It is met: opening a 0.5 short needs 0.5 × 61,000 / 10 = 3,050 of margin, the fees on top.
      await runOther(perp('order:counterparty:3', { side: 'buy', price: a('61000') }));
      const resting = (await sim.orderByClientId(account, venueClientOrderId(sim.venue.id, close.clientOrderKey))).value;
      const positions = (await sim.positions(account)).value.filter((p) => p.size !== 0n);
      if (freeLeft === 'all') {
        // Free covers it: the short opens on its whole margin, and that margin is all that stays locked.
        expect(resting?.status).toBe('filled');
        expect(positions).toEqual([expect.objectContaining({ side: 'short', size: a('0.5'), margin: a('3050') })]);
        expect((await usdc()).locked).toBe(a('3050'));
      } else {
        // Free does not: nothing trades, the order is cancelled for margin, and its fee lock is back in free.
        expect(resting).toMatchObject({ status: 'canceled', cancelReason: 'margin', locked: 0n, filled: 0n });
        expect(positions).toEqual([]);
        expect(await usdc()).toMatchObject({ free: a('113.725'), locked: 0n });
        // The counterparty's buy found nothing to meet and rests.
        expect((await sim.openOrders(otherAccount)).value.map((o) => o.status)).toEqual(['open']);
      }
    }
  });

  it('shows no immediate fill for a post-only order that would cross, which submit refuses on the same book (#9965)', async () => {
    const { sim, account, run } = world();
    await seedTestVenue(sim);
    sim.deposit(account, 'USDC', a('100000'), 'dep:post-only');
    // At 60020 a GTC buy meets the seeded asks now; the same order post-only takes nothing.
    expect((await sim.preview(account, order({}))).value).toMatchObject({
      role: 'taker',
      fill: { known: true, value: { amount: a('0.5') } },
    });
    const crossing = order({ timeInForce: 'ALO' });
    expect((await sim.preview(account, crossing)).value).toMatchObject({
      role: 'maker',
      fill: { known: true, value: { amount: 0n, averagePrice: null } },
    });
    expect(await run(crossing)).toMatchObject({ accepted: false, refusal: { detail: 'post-only order would take liquidity' } });
  });

  it("says a crossing post-only order would be refused, in submit's words, and charges it no fee (#11724)", async () => {
    const { sim, account, run } = world();
    await seedTestVenue(sim);
    sim.deposit(account, 'USDC', a('100000'), 'dep:post-only-refused');
    const crossing = order({ timeInForce: 'ALO' });
    const preview = (await sim.preview(account, crossing)).value;
    const outcome = await run(crossing);
    expect(outcome).toMatchObject({ accepted: false });
    if (!outcome.definite || outcome.accepted) throw new Error('the crossing post-only order was placed');
    // The refusal preview names is the one submit gives; an order that never rests pays nothing.
    expect(preview.refusal).toEqual(outcome.refusal);
    expect(preview.venueFee).toEqual({ known: true, value: { asset: 'BTC', amount: 0n } });
    expect(preview.builderFee).toEqual({ known: true, value: { asset: 'BTC', amount: 0n } });
    // A post-only order that rests (under the best ask) is not refused, and pays the maker rate on its full amount.
    const resting = (await sim.preview(account, order({ timeInForce: 'ALO', price: a('59000') }))).value;
    expect(resting.refusal ?? null).toBeNull();
    expect(resting.venueFee.known && resting.venueFee.value.amount > 0n).toBe(true);
  });
});
