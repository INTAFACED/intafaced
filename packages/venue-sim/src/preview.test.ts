import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, div, mul, parseAmount, sub } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  decodeVenueWire,
  encodeVenueWire,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type VenueIntent,
  venueClientOrderId,
} from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { TEST_VENUE_CHAIN_ID, type TestVenueTypedData } from './signing.js';
import { TEST_VENUE_MARKETS, answerTestVenue, seedTestVenue, startTestVenueServer } from './http-server.js';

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

describe('EIP-712 chain id', () => {
  it('defaults to the simulator chain id and takes the stack chain id as an option', async () => {
    const def = world();
    const base = world(84532);
    const intent: VenueIntent = { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' };
    const p1 = await def.sim.prepare(def.account, def.w.signer, intent);
    const p2 = await base.sim.prepare(base.account, base.w.signer, intent);
    expect((p1.typedData as TestVenueTypedData).domain.chainId).toBe(TEST_VENUE_CHAIN_ID);
    expect((p2.typedData as TestVenueTypedData).domain.chainId).toBe(84532);
    expect(p1.digest).not.toBe(p2.digest);
    // A signature made on one chain id's domain does not verify on the other's.
    const sig = await def.w.sign(p1);
    await expect(base.sim.submit({ ...p2, digest: p1.digest }, sig)).rejects.toMatchObject({ refusal: { code: 'signature_mismatch' } });
    expect((await base.sim.submit(p2, await base.w.sign(p2))).definite).toBe(true);
  });
});

describe('preview', () => {
  it('a spot buy that meets the seeded ladder: taker, fees at fill prices in the base, lock what place locks', async () => {
    const { sim, account, run } = world();
    await seedTestVenue(sim);
    sim.deposit(account, 'USDC', a('100000'), 'dep:1');
    // Asks rest at 60010 and 60020, 1 BTC each: 1.5 BTC at 60020 takes 1 at 60010 and 0.5 at 60020.
    const intent = order({ amount: a('1.5') });
    const preview = (await sim.preview(account, intent)).value;
    expect(preview.role).toBe('taker');
    expect(preview.lock).toEqual({ asset: 'USDC', amount: a('90030') });
    // Taker 3.5 bps on the base received: 1.5 BTC × 0.00035.
    expect(preview.venueFee).toEqual({ known: true, value: { asset: 'BTC', amount: a('0.000525') } });
    expect(preview.builderFee).toEqual({ known: true, value: { asset: 'BTC', amount: 0n } });
    expect(preview.perpetual).toBeNull();

    const before = (await sim.balances(account)).value.find((b) => b.asset === 'BTC')?.free ?? 0n;
    const outcome = await run(intent);
    expect(outcome.definite && outcome.accepted).toBe(true);
    const fills = (await sim.fills(account, new Date(0))).value;
    const fees = fills.reduce((s, f) => s + f.venueFee, 0n);
    expect(fees).toBe(a('0.000525'));
    const after = (await sim.balances(account)).value.find((b) => b.asset === 'BTC')?.free ?? 0n;
    expect(sub(after, before)).toBe(sub(a('1.5'), fees));
  });

  it('a resting buy is maker and pays no builder fee, as on the venue; a resting sell carries the builder fee line from the order', async () => {
    const { sim, account } = world();
    await seedTestVenue(sim);
    const builder = '0x00000000000000000000000000000000000000b1';
    // "builder codes do not apply to the buying side of spot trades" (Hyperliquid's builder-codes page; project-state #1888).
    const preview = (await sim.preview(account, order({ price: a('59000'), amount: a('1'), builderFee: { builder, feeBps: a('2') } })))
      .value;
    expect(preview.role).toBe('maker');
    expect(preview.lock).toEqual({ asset: 'USDC', amount: a('59000') });
    expect(preview.venueFee).toEqual({ known: true, value: { asset: 'BTC', amount: a('0.0001') } });
    expect(preview.builderFee).toEqual({ known: true, value: { asset: 'BTC', amount: 0n } });
    const sell = (
      await sim.preview(account, order({ side: 'sell', price: a('70000'), amount: a('1'), builderFee: { builder, feeBps: a('2') } }))
    ).value;
    expect(sell.role).toBe('maker');
    expect(sell.venueFee).toEqual({ known: true, value: { asset: 'USDC', amount: a('7') } });
    expect(sell.builderFee).toEqual({ known: true, value: { asset: 'USDC', amount: a('14') } });
  });

  it('an unpublished maker fee is not known, never zero', async () => {
    const markets = TEST_VENUE_MARKETS.map((m) => (m.kind === 'spot' ? { ...m, makerFeeBps: { known: false } as const } : m));
    const sim = new TestVenueSimulator({ clock: () => new Date(), markets });
    const w = wallet('x');
    const preview = (await sim.preview({ venueId: sim.venue.id, owner: w.address, subAccount: null }, order({ price: a('50000') }))).value;
    expect(preview.venueFee).toEqual({ known: false });
  });

  it('a perp: refuses leverage_not_set, then gives margin, lock and the liquidation price of the position it opens', async () => {
    const { sim, account, run } = world();
    await seedTestVenue(sim);
    sim.deposit(account, 'USDC', a('100000'), 'dep:1');
    const intent = order({ symbol: 'BTC-PERP', amount: a('1'), price: a('60010'), clientOrderKey: 'order:preview-trader:perp' });
    await expect(sim.preview(account, intent)).rejects.toMatchObject({ refusal: { code: 'leverage_not_set' } });
    await run({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' });

    const preview = (await sim.preview(account, intent)).value;
    expect(preview.role).toBe('taker');
    // 10x: margin 6001; the lock adds the taker fee buffer 60010 × 4.5 bps = 27.0045.
    expect(preview.perpetual?.initialMargin).toEqual({ known: true, value: a('6001') });
    expect(preview.lock).toEqual({ asset: 'USDC', amount: a('6028.0045') });
    expect(preview.venueFee).toEqual({ known: true, value: { asset: 'USDC', amount: a('27.0045') } });

    await run(intent);
    const position = (await sim.positions(account)).value[0];
    expect(position?.margin).toBe(a('6001'));
    expect(preview.perpetual?.liquidationPrice).toEqual(position?.liquidationPrice);
  });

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

  it('fill: a spot sell across two bids gives the amount and its volume-weighted price, rounded down, as the fills land', async () => {
    const { sim, account, run } = world();
    await seedTestVenue(sim);
    sim.deposit(account, 'BTC', a('2'), 'dep:btc');
    // Bids rest at 59990 and 59980, 1 BTC each: 1.5 BTC at 59980 takes 1 at 59990 and 0.5 at 59980 = 89980 for 1.5.
    const intent = order({
      side: 'sell',
      amount: a('1.5'),
      price: a('59980'),
      timeInForce: 'IOC',
      clientOrderKey: 'order:preview-trader:sell',
    });
    const preview = (await sim.preview(account, intent)).value;
    expect(preview.fill).toEqual({ known: true, value: { amount: a('1.5'), averagePrice: a('59986.666666666666666666') } });

    await run(intent);
    const fills = (await sim.fills(account, new Date(0))).value;
    // The order then fills exactly as previewed: the same amount, at the same volume-weighted price.
    const filled = fills.reduce((s, f) => add(s, f.amount), 0n);
    const notional = fills.reduce((s, f) => add(s, mul(f.price, f.amount, 'floor')), 0n);
    expect(filled).toBe(a('1.5'));
    expect(div(notional, filled, 'floor')).toBe(a('59986.666666666666666666'));
  });

  it('fill: a buy rounds its price up; a resting remainder is not in it; nothing crossing is zero with no price', async () => {
    const { sim, account } = world();
    await seedTestVenue(sim);
    // 1.5 at 60020 takes 1 at 60010 and 0.5 at 60020 = 90020 for 1.5.
    expect((await sim.preview(account, order({ amount: a('1.5') }))).value.fill).toEqual({
      known: true,
      value: { amount: a('1.5'), averagePrice: a('60013.333333333333333334') },
    });
    // 3 at 60010 meets only the 1 BTC at 60010; the other 2 would rest.
    expect((await sim.preview(account, order({ amount: a('3'), price: a('60010') }))).value.fill).toEqual({
      known: true,
      value: { amount: a('1'), averagePrice: a('60010') },
    });
    expect((await sim.preview(account, order({ price: a('59000') }))).value.fill).toEqual({
      known: true,
      value: { amount: 0n, averagePrice: null },
    });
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

  it('refuses what prepare refuses on its face', async () => {
    const { sim, account } = world();
    // A market the TEST venue does not list (ETH-USDC is listed since J-cex-spot-16).
    await expect(sim.preview(account, order({ symbol: 'SOL-USDC' }))).rejects.toBeInstanceOf(VenueRefusalError);
    await expect(sim.preview(account, order({ symbol: 'SOL-USDC' }))).rejects.toMatchObject({ refusal: { code: 'unknown_market' } });
    sim.switches.venueDown = true;
    await expect(sim.preview(account, order({}))).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
  });
});

describe('HTTP answers', () => {
  it('runs prepare → sign → submit → read with every Amount as a decimal string on the wire', async () => {
    const { sim, w, account } = world(84532);
    const call = async (path: string, body: unknown) => {
      const [status, out] = await answerTestVenue(sim, 'POST', path, JSON.stringify(encodeVenueWire(body)));
      return { status, out: decodeVenueWire<any>(JSON.parse(JSON.stringify(out))), raw: out as any };
    };
    // Five levels a side on each of the seventeen laddered TEST markets (BTC-USDC, BTC-PERP, ETH-PERP, XAU-PERP, XSTK-PERP, XSTD-PERP, XLIQ-PERP, XFND-PERP, XBIL-PERP, XCRS-PERP, XTGM-PERP, XJRL-PERP, XEXA-PERP, XEXB-PERP, XCRB-PERP, XCDK-PERP, XCST-PERP).
    expect((await call('/test/seed', {})).out.orders).toBe(170);
    expect((await call('/test/seed', {})).out.orders).toBe(0);
    expect((await call('/test/deposit', { account, asset: 'USDC', amount: a('70000'), depositRef: 'dep:http' })).out.credited).toBe(true);
    expect((await call('/test/deposit', { account, asset: 'USDC', amount: a('70000'), depositRef: 'dep:http' })).out.credited).toBe(false);

    // The best prices are the seeded book's own: the highest bid under the lowest ask, as decimal strings on the wire.
    const best = await call('/best-prices', { symbol: 'BTC-USDC' });
    expect(best.status).toBe(200);
    expect(typeof best.raw.value.bid).toBe('string');
    expect(typeof best.raw.value.ask).toBe('string');
    expect(best.out.value.bid < best.out.value.ask).toBe(true);
    expect((await call('/best-prices', { symbol: 'XRP-USDC' })).raw.refusal.code).toBe('unknown_market');

    const intent = order({ amount: a('1'), price: a('60010'), clientOrderKey: 'order:preview-trader:http' });
    const preview = await call('/preview', { account, intent });
    expect(preview.raw.value.lock.amount).toBe('60010');
    // The fill travels as decimal strings and decodes back to bigints; an empty fill keeps its null price.
    expect(preview.raw.value.fill).toEqual({ known: true, value: { amount: '1', averagePrice: '60010' } });
    expect(preview.out.value.fill).toEqual({ known: true, value: { amount: a('1'), averagePrice: a('60010') } });
    const resting = await call('/preview', { account, intent: { ...intent, price: a('59000') } });
    expect(resting.out.value.fill).toEqual({ known: true, value: { amount: 0n, averagePrice: null } });
    const prepared = await call('/prepare', { account, signer: w.signer, intent });
    expect(prepared.status).toBe(200);
    expect(typeof prepared.raw.intent.amount).toBe('string');
    const signature = await w.sign(prepared.out);
    const submitted = await call('/submit', { prepared: prepared.out, signature });
    expect(submitted.out).toMatchObject({ definite: true, accepted: true });
    const again = await call('/submit', { prepared: prepared.out, signature });
    expect(again.out.order.venueOrderId).toBe(submitted.out.order.venueOrderId);
    const balances = await call('/balances', { account });
    expect(balances.raw.value.find((b: any) => b.asset === 'BTC').free).toBe('0.99965');

    const [status, body] = await answerTestVenue(
      sim,
      'POST',
      '/prepare',
      JSON.stringify({ account, signer: w.signer, intent: { ...(encodeVenueWire(intent) as object), amount: 1 } }),
    );
    expect(status).toBe(400);
    expect(JSON.stringify(body)).toMatch(/decimal string/);

    await call('/test/switches', { venueDown: true });
    const down = await call('/balances', { account });
    expect(down.status).toBe(422);
    expect(down.raw.refusal.code).toBe('venue_down');
  });

  it("reports each market's own state and largest order, and refuses a new order its state or size does not admit (TEST controls)", async () => {
    const { sim, w, account, run } = world(84532);
    const call = async (path: string, body: unknown) => {
      const [status, out] = await answerTestVenue(sim, 'POST', path, JSON.stringify(encodeVenueWire(body)));
      return { status, out: decodeVenueWire<any>(JSON.parse(JSON.stringify(out))), raw: out as any };
    };
    await call('/test/seed', {});
    sim.deposit(account, 'USDC', a('10000000'), 'dep:status');
    const markets = await call('/markets', { account: null });
    const eth = markets.raw.value.find((m: any) => m.symbol === 'ETH-USDC');
    expect(eth).toMatchObject({ status: 'trading', maxOrderQty: '500', maxOrderNotional: '2000000' });
    expect(markets.raw.value.map((m: any) => m.symbol)).toEqual([
      'BTC-USDC',
      'BTC-PERP',
      'ETH-USDC',
      'ETH-PERP',
      'XAU-PERP',
      'XSTK-PERP',
      'XSTD-PERP',
      'XRSK-PERP',
      'XLIQ-PERP',
      'XFND-PERP',
      'XBIL-PERP',
      'XCRS-PERP',
      'XTGM-PERP',
      'XDEV-PERP',
      'XJRN-PERP',
      'XJRL-PERP',
      'XEXA-PERP',
      'XEXB-PERP',
      'XRPY-PERP',
      'XCRB-PERP',
      'XCDK-PERP',
      'XCST-PERP',
    ]);

    // A resting order placed while trading stays as it is through every state change.
    const resting = await run(order({ price: a('59000'), amount: a('0.1'), clientOrderKey: 'order:preview-trader:rest' }));
    expect(resting).toMatchObject({ definite: true, accepted: true });
    for (const [status, code] of [
      ['halted', 'market_halted'],
      ['cancel_only', 'market_cancel_only'],
      ['delisted', 'market_delisted'],
    ] as const) {
      expect((await call('/test/market-status', { symbol: 'BTC-USDC', status })).status).toBe(200);
      await expect(sim.prepare(account, w.signer, order({ clientOrderKey: `order:preview-trader:${status}` }))).rejects.toMatchObject({
        refusal: { code },
      });
      expect((await sim.openOrders(account)).value.map((o) => o.venueClientOrderId)).toHaveLength(1);
    }
    // Not reported: null on the read, and the venue applies no state of its own.
    await call('/test/market-status', { symbol: 'BTC-USDC', status: null });
    expect((await call('/markets', { account: null })).raw.value[0].status).toBeNull();
    expect((await call('/test/market-status', { symbol: 'BTC-USDC', status: 'paused' })).status).toBe(400);
    // Cancels pass whatever the state.
    await call('/test/market-status', { symbol: 'BTC-USDC', status: 'cancel_only' });
    const cancel = await run({ kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:preview-trader:rest' });
    expect(cancel).toMatchObject({ definite: true, accepted: true });
    await call('/test/market-status', { symbol: 'BTC-USDC', status: 'trading' });

    // Largest order: size, then notional; null is not reported and no cap is applied.
    await call('/test/market-limits', { symbol: 'BTC-USDC', maxOrderQty: a('0.2'), maxOrderNotional: a('6000') });
    await expect(
      sim.prepare(account, w.signer, order({ amount: a('0.3'), clientOrderKey: 'order:preview-trader:big' })),
    ).rejects.toMatchObject({
      refusal: { code: 'order_above_venue_max' },
    });
    await expect(
      sim.prepare(account, w.signer, order({ amount: a('0.1'), price: a('60020'), clientOrderKey: 'order:preview-trader:notional' })),
    ).rejects.toMatchObject({ refusal: { code: 'order_above_venue_max' } });
    await call('/test/market-limits', { symbol: 'BTC-USDC', maxOrderQty: null, maxOrderNotional: null });
    const read = (await call('/markets', { account: null })).raw.value[0];
    expect(read).toMatchObject({ maxOrderQty: null, maxOrderNotional: null });
    expect((await call('/test/market-limits', { symbol: 'BTC-USDC', maxOrderQty: 5, maxOrderNotional: null })).status).toBe(400);
  });

  it('adds a fresh TEST spot market by its TEST control, tradable at once, and never replaces a listed one', async () => {
    const { sim, w, account, run } = world();
    const call = async (path: string, body: unknown) => {
      const [status, out] = await answerTestVenue(sim, 'POST', path, JSON.stringify(encodeVenueWire(body)));
      return { status, raw: out as any };
    };
    const add = { symbol: 'T16AB-USDC', baseAsset: 'T16AB', quoteAsset: 'USDC', maxOrderQty: a('10'), maxOrderNotional: a('1000') };
    expect(await call('/test/market-add', add)).toMatchObject({ status: 200, raw: { ok: true, symbol: 'T16AB-USDC', label: 'TEST' } });
    const listed = (await call('/markets', { account: null })).raw.value.find((m: any) => m.symbol === 'T16AB-USDC');
    expect(listed).toMatchObject({ kind: 'spot', baseAsset: 'T16AB', status: 'trading', maxOrderQty: '10', maxOrderNotional: '1000' });
    // A second add of the same symbol is refused, and the market keeps its own figures.
    expect((await call('/test/market-add', { ...add, maxOrderQty: a('99') })).status).toBe(422);
    expect((await call('/markets', { account: null })).raw.value.filter((m: any) => m.symbol === 'T16AB-USDC')).toHaveLength(1);
    // Malformed input is refused by name.
    expect((await call('/test/market-add', { ...add, symbol: 'T16AC-USDC', baseAsset: 'bad asset' })).status).toBe(400);
    expect((await call('/test/market-add', { ...add, symbol: 'T16AD-USDC', maxOrderQty: 5 })).status).toBe(400);
    expect((await call('/test/market-add', { ...add, symbol: 'T16AE-USDC', maxOrderQty: a('0') })).status).toBe(400);
    // J-cex-spot-14 #10: the class the venue publishes is the one the TEST control names, and none where it names none.
    expect(listed.assetClass).toBeNull();
    expect(
      (await call('/test/market-add', { ...add, symbol: 'T16EQ-USD', baseAsset: 'T16EQ', quoteAsset: 'USD', assetClass: 'equity' })).status,
    ).toBe(200);
    const equity = (await call('/markets', { account: null })).raw.value.find((m: { symbol: string }) => m.symbol === 'T16EQ-USD');
    expect(equity).toMatchObject({ kind: 'spot', quoteAsset: 'USD', assetClass: 'equity' });
    expect((await call('/test/market-add', { ...add, symbol: 'T16AF-USDC', assetClass: 'bond' })).status).toBe(400);
    // J-charts-desk-25 #7: the times in force it offers are the venue's three unless the TEST control names fewer.
    expect(listed.timeInForce).toEqual(['GTC', 'IOC', 'ALO']);
    expect((await call('/test/market-add', { ...add, symbol: 'T16TF-USDC', baseAsset: 'T16TF', timeInForce: ['IOC', 'GTC'] })).status).toBe(
      200,
    );
    const fewer = (await call('/markets', { account: null })).raw.value.find((m: { symbol: string }) => m.symbol === 'T16TF-USDC');
    expect(fewer.timeInForce).toEqual(['GTC', 'IOC']);
    for (const timeInForce of [[], ['FOK'], ['GTC', 'GTC'], 'GTC'])
      expect((await call('/test/market-add', { ...add, symbol: 'T16TG-USDC', baseAsset: 'T16TG', timeInForce })).status).toBe(400);
    // An order rests on it at once, and its own largest order applies.
    sim.deposit(account, 'USDC', a('1000'), 'dep:added');
    const resting = await run(
      order({ symbol: 'T16AB-USDC', price: a('10'), amount: a('2'), clientOrderKey: 'order:preview-trader:added' }),
    );
    expect(resting).toMatchObject({ definite: true, accepted: true });
    await expect(
      sim.prepare(
        account,
        w.signer,
        order({ symbol: 'T16AB-USDC', price: a('10'), amount: a('11'), clientOrderKey: 'order:preview-trader:added-big' }),
      ),
    ).rejects.toMatchObject({ refusal: { code: 'order_above_venue_max' } });
  });

  it('refuses to start unless APP_ENV is exactly dev or test, and off loopback', async () => {
    for (const appEnv of [undefined, '', 'prod', 'staging', 'DEV', ' dev']) {
      await expect(startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv })).rejects.toMatchObject({
        refusal: { code: 'test_venue_outside_test' },
      });
    }
    await expect(startTestVenueServer({ host: '0.0.0.0', port: 0, appEnv: 'test' })).rejects.toThrow(/loopback/);
    const { server, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 });
    try {
      const health = await (await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) })).json();
      expect(health).toMatchObject({ ok: true, label: 'TEST', chainId: 84532 });
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
