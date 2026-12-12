import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, parseAmount, sub } from '@intafaced/ledger-client/money';
import {
  decodeVenueWire,
  encodeVenueWire,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type VenueIntent,
  venueClientOrderId,
} from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { type TestVenueTypedData } from './signing.js';
import { TEST_VENUE_MARKETS, answerTestVenue, seedTestVenue } from './http-server.js';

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
    await runOther(perp(1, { side: 'sell', clientOrderKey: 'order:counterparty:1' }));
    await run(perp(2, { side: 'buy' }));
    expect((await sim.positions(account)).value[0]).toMatchObject({ side: 'long', size: a('0.5'), margin: a('3000') });
    const usdc = async () => (await sim.balances(account)).value.find((b) => b.asset === 'USDC')!;
    const lockedBefore = (await usdc()).locked;

    for (const [n, amount, fees] of [
      [3, '0.5', '13.5'],
      [4, '0.25', '6.75'],
    ] as const) {
      const sell = perp(n, { side: 'sell', amount: a(amount) });
      const p = (await sim.preview(account, sell)).value;
      expect(p.perpetual?.initialMargin).toEqual({ known: true, value: a('0') });
      expect(p.lock).toEqual({ asset: 'USDC', amount: a(fees) });
      if (amount === '0.5') expect(p.perpetual?.liquidationPrice).toEqual({ known: false });
      const placed = await run(sell);
      if (!placed.definite || !placed.accepted) throw new Error('expected the sell to rest');
      expect(placed.order?.locked).toBe(a(fees));
      expect((await usdc()).locked).toBe(add(lockedBefore, a(fees)));
      await run({ kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: sell.clientOrderKey });
      expect((await usdc()).locked).toBe(lockedBefore);
    }

    const big = perp(5, { side: 'sell', amount: a('0.75') });
    const p = (await sim.preview(account, big)).value;
    expect(p.perpetual?.initialMargin).toEqual({ known: true, value: a('1500') });
    expect(p.lock).toEqual({ asset: 'USDC', amount: a('1520.25') });
    const placed = await run(big);
    if (!placed.definite || !placed.accepted) throw new Error('expected the sell to rest');
    expect(placed.order?.locked).toBe(a('1520.25'));
    expect((await usdc()).locked).toBe(add(lockedBefore, a('1520.25')));
    const second = (await sim.preview(account, perp(6, { side: 'sell', amount: a('0.25') }))).value;
    expect(second.perpetual?.initialMargin).toEqual({ known: true, value: a('1500') });

    const before = await usdc();
    await runOther(perp(7, { side: 'buy', amount: a('0.75'), clientOrderKey: 'order:counterparty:2' }));
    const [short] = (await sim.positions(account)).value;
    expect(short).toMatchObject({ side: 'short', size: a('0.25'), margin: a('1500') });
    const after = await usdc();
    expect(after.locked).toBe(a('1500'));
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
    expect(placed.order?.locked).toBe(a('1545.5875'));
    const cut = await run({
      kind: 'amend_order',
      symbol: 'BTC-PERP',
      venueClientOrderId: venueClientOrderId(sim.venue.id, big.clientOrderKey),
      amount: a('0.5'),
      price: a('61000'),
    });
    if (!cut.definite || !cut.accepted) throw new Error('expected the cut to land');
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
      await runOther(perp('order:counterparty:1', { side: 'sell' }));
      await run(perp('order:preview-trader:long', { side: 'buy' }));
      const close = perp('order:preview-trader:close', { side: 'sell', price: a('61000') });
      const placed = await run(close);
      if (!placed.definite || !placed.accepted) throw new Error('expected the sell to rest');
      expect(placed.order?.locked).toBe(a('13.725'));
      await runOther(perp('order:counterparty:2', { side: 'buy' }));
      await run(perp('order:preview-trader:reduce', { side: 'sell', reduceOnly: true, timeInForce: 'IOC' }));
      expect((await sim.positions(account)).value.filter((p) => p.size !== 0n)).toEqual([]);
      const usdc = async () => (await sim.balances(account)).value.find((b) => b.asset === 'USDC')!;
      if (freeLeft === '100') {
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

      await runOther(perp('order:counterparty:3', { side: 'buy', price: a('61000') }));
      const resting = (await sim.orderByClientId(account, venueClientOrderId(sim.venue.id, close.clientOrderKey))).value;
      const positions = (await sim.positions(account)).value.filter((p) => p.size !== 0n);
      if (freeLeft === 'all') {
        expect(resting?.status).toBe('filled');
        expect(positions).toEqual([expect.objectContaining({ side: 'short', size: a('0.5'), margin: a('3050') })]);
        expect((await usdc()).locked).toBe(a('3050'));
      } else {
        expect(resting).toMatchObject({ status: 'canceled', cancelReason: 'margin', locked: 0n, filled: 0n });
        expect(positions).toEqual([]);
        expect(await usdc()).toMatchObject({ free: a('113.725'), locked: 0n });
        expect((await sim.openOrders(otherAccount)).value.map((o) => o.status)).toEqual(['open']);
      }
    }
  });

  it('shows no immediate fill for a post-only order that would cross, which submit refuses on the same book (#9965)', async () => {
    const { sim, account, run } = world();
    await seedTestVenue(sim);
    sim.deposit(account, 'USDC', a('100000'), 'dep:post-only');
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
    expect(preview.refusal).toEqual(outcome.refusal);
    expect(preview.venueFee).toEqual({ known: true, value: { asset: 'BTC', amount: 0n } });
    expect(preview.builderFee).toEqual({ known: true, value: { asset: 'BTC', amount: 0n } });
    const resting = (await sim.preview(account, order({ timeInForce: 'ALO', price: a('59000') }))).value;
    expect(resting.refusal ?? null).toBeNull();
    expect(resting.venueFee.known && resting.venueFee.value.amount > 0n).toBe(true);
  });
});

describe('HTTP answers', () => {
  it('runs prepare → sign → submit → read with every Amount as a decimal string on the wire', async () => {
    const { sim, w, account } = world(84532);
    const call = async (path: string, body: unknown) => {
      const [status, out] = await answerTestVenue(sim, 'POST', path, JSON.stringify(encodeVenueWire(body)));
      // oxlint-disable-next-line typescript/no-explicit-any -- the venue answer is read field by field as the wire sends it; its shape is what this test checks
      return { status, out: decodeVenueWire<any>(JSON.parse(JSON.stringify(out))), raw: out as any };
    };
    expect((await call('/test/seed', {})).out.orders).toBe(170);
    expect((await call('/test/seed', {})).out.orders).toBe(0);
    expect((await call('/test/deposit', { account, asset: 'USDC', amount: a('70000'), depositRef: 'dep:http' })).out.credited).toBe(true);
    expect((await call('/test/deposit', { account, asset: 'USDC', amount: a('70000'), depositRef: 'dep:http' })).out.credited).toBe(false);

    const best = await call('/best-prices', { symbol: 'BTC-USDC' });
    expect(best.status).toBe(200);
    expect(typeof best.raw.value.bid).toBe('string');
    expect(typeof best.raw.value.ask).toBe('string');
    expect(best.out.value.bid < best.out.value.ask).toBe(true);
    expect((await call('/best-prices', { symbol: 'XRP-USDC' })).raw.refusal.code).toBe('unknown_market');

    const intent = order({ amount: a('1'), price: a('60010'), clientOrderKey: 'order:preview-trader:http' });
    const preview = await call('/preview', { account, intent });
    expect(preview.raw.value.lock.amount).toBe('60010');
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
    // oxlint-disable-next-line typescript/no-explicit-any -- the venue answer is read field by field as the wire sends it; its shape is what this test checks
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
      // oxlint-disable-next-line typescript/no-explicit-any -- the venue answer is read field by field as the wire sends it; its shape is what this test checks
      return { status, out: decodeVenueWire<any>(JSON.parse(JSON.stringify(out))), raw: out as any };
    };
    await call('/test/seed', {});
    sim.deposit(account, 'USDC', a('10000000'), 'dep:status');
    const markets = await call('/markets', { account: null });
    // oxlint-disable-next-line typescript/no-explicit-any -- the venue answer is read field by field as the wire sends it; its shape is what this test checks
    const eth = markets.raw.value.find((m: any) => m.symbol === 'ETH-USDC');
    expect(eth).toMatchObject({ status: 'trading', maxOrderQty: '500', maxOrderNotional: '2000000' });
    // oxlint-disable-next-line typescript/no-explicit-any -- the venue answer is read field by field as the wire sends it; its shape is what this test checks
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
    await call('/test/market-status', { symbol: 'BTC-USDC', status: null });
    expect((await call('/markets', { account: null })).raw.value[0].status).toBeNull();
    expect((await call('/test/market-status', { symbol: 'BTC-USDC', status: 'paused' })).status).toBe(400);
    await call('/test/market-status', { symbol: 'BTC-USDC', status: 'cancel_only' });
    const cancel = await run({ kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:preview-trader:rest' });
    expect(cancel).toMatchObject({ definite: true, accepted: true });
    await call('/test/market-status', { symbol: 'BTC-USDC', status: 'trading' });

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
});
