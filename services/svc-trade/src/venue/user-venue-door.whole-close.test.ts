import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PlaceUserOrderIntent, type PreparedVenueAction, type VenueTrigger } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, UserVenueDoorError, type BuilderFeeValue } from './user-venue-door.js';

// J-derivatives-04 #6 at the door (its words of 17 Nov 2026): one take profit and one stop loss for the whole position may
// rest together; part ones don't count; another whole close is refused before anything is prepared. Against the TEST
// venue simulator over loopback HTTP, on a TEST long of 1 ETH-PERP. Every figure is TEST.

const a = parseAmount;
const USER = '11111111-1111-4111-8111-1111111111f6';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333f6',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade J-derivatives-04 whole close')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}
const noStepUp: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'unused', consumedAt: null, replayed: false };
  },
};
const BUILDER: BuilderFeeValue = { address: '0x00000000000000000000000000000000000000b9', feeBps: a('1') };

const sell = (k: string, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'sell',
  type: 'limit',
  amount: a('1'),
  price: a('3300'),
  timeInForce: 'GTC',
  reduceOnly: true,
  clientOrderKey: `order:${owner}:${k}`,
  builderFee: null,
  ...over,
});
/** A trigger order closing the long: a take profit above the TEST mark (3000), a stop loss below it. */
const trigger = (k: string, role: VenueTrigger['role'], amount = '1'): PlaceUserOrderIntent =>
  sell(k, {
    type: 'market',
    timeInForce: 'IOC',
    amount: a(amount),
    price: role === 'take_profit' ? a('3135') : a('2660'),
    trigger: { price: role === 'take_profit' ? a('3300') : a('2800'), source: 'mark', role },
  });

function closeServer(server: http.Server) {
  return new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
}

describe('UserVenueDoor: one whole take profit and one whole stop loss (J-derivatives-04 #6)', { timeout: 60_000 }, () => {
  let venue: { server: http.Server; sim: TestVenueSimulator; url: string };
  let d: UserVenueDoor;
  const store = new InMemoryPreparedActionStore();
  const account = () => ({ venueId: venue.sim.venue.id, owner, subAccount: null });

  beforeAll(async () => {
    venue = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532, ordersPerAction: 10 });
    await seedTestVenue(venue.sim);
    venue.sim.deposit(account(), 'USDC', a('100000'), 'deposit:test:jd4-whole-close');
    d = new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: venue.url, timeoutMs: 5000 }),
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: BUILDER,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['ETH-PERP'])),
      slippageCapBps: 50,
      closeSlippageBps: 1000,
    });
    await run({ kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: a('1') }, `builder:${owner}:jd4`);
    await run({ kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' }, `leverage:${owner}:jd4`);
    const entry = sell('entry', { side: 'buy', type: 'market', timeInForce: 'IOC', price: a('3100'), reduceOnly: false });
    expect((await run(entry)).outcome).toMatchObject({ accepted: true, order: { status: 'filled' } });
    expect((await venue.sim.positions(account())).value.find((p) => p.symbol === 'ETH-PERP')).toMatchObject({
      side: 'long',
      size: a('1'),
    });
  });
  afterAll(async () => closeServer(venue.server));

  async function run(intent: Parameters<UserVenueDoor['prepare']>[1]['intent'], actionKey?: string) {
    const prepared = await d.prepare(principal, { owner, signer, intent, ...(actionKey ? { actionKey } : {}) });
    return d.submit(principal, prepared.actionKey, await sign(prepared.prepared));
  }
  /** Our door's refusal, or null when the door let the order through to the venue (which may still refuse it itself). */
  async function refusal(intent: PlaceUserOrderIntent): Promise<UserVenueDoorError | null> {
    try {
      await d.prepare(principal, { owner, signer, intent });
    } catch (error) {
      if (error instanceof UserVenueDoorError) return error;
      if (error instanceof VenueRefusalError) return null;
      throw error;
    }
    return null;
  }
  const resting = async () => (await venue.sim.openOrders(account())).value.filter((o) => o.symbol === 'ETH-PERP');

  it('in one place_orders batch, each order is judged with its earlier siblings as resting; nothing is stored when refused', async () => {
    const batch = (name: string, orders: (k: string) => PlaceUserOrderIntent[]) => {
      const actionKey = `batch:${owner}:${name}`;
      return d.prepare(principal, { owner, signer, intent: { kind: 'place_orders', actionKey, orders: orders(actionKey) } });
    };
    const keyed = (k: string, intent: PlaceUserOrderIntent): PlaceUserOrderIntent => ({ ...intent, clientOrderKey: k });
    const taken = { code: 'trade.venue_whole_close_taken', status: 409 };
    // Two whole take profits, or two whole stop losses, or a whole limit after both: refused, the sibling named.
    await expect(
      batch('two-tps', (k) => [keyed(`${k}:1`, trigger('x', 'take_profit')), keyed(`${k}:2`, trigger('x', 'take_profit'))]),
    ).rejects.toMatchObject({ ...taken, message: expect.stringContaining(`batch:${owner}:two-tps:1, earlier in this batch`) });
    await expect(
      batch('two-sls', (k) => [keyed(`${k}:1`, trigger('x', 'stop_loss')), keyed(`${k}:2`, trigger('x', 'stop_loss'))]),
    ).rejects.toMatchObject(taken);
    await expect(
      batch('tp-sl-limit', (k) => [
        keyed(`${k}:tp`, trigger('x', 'take_profit')),
        keyed(`${k}:sl`, trigger('x', 'stop_loss')),
        keyed(`${k}:limit`, sell('x')),
      ]),
    ).rejects.toMatchObject(taken);
    for (const name of ['two-tps', 'two-sls', 'tp-sl-limit']) expect(await store.find(USER, `batch:${owner}:${name}`), name).toBeNull();
    // One whole take profit and one whole stop loss together, and part ones beside them, pass the door (this TEST venue
    // then signs trigger orders only one by one: its own refusal, not ours).
    const passes = (p: Promise<unknown>) =>
      p.then(
        () => true,
        (e: unknown) => e instanceof VenueRefusalError || (e instanceof UserVenueDoorError ? e.code : e),
      );
    expect(
      await passes(batch('tp-sl', (k) => [keyed(`${k}:tp`, trigger('x', 'take_profit')), keyed(`${k}:sl`, trigger('x', 'stop_loss'))])),
    ).toBe(true);
    expect(
      await passes(
        batch('parts', (k) => [
          keyed(`${k}:p1`, trigger('x', 'take_profit', '0.4')),
          keyed(`${k}:tp`, trigger('x', 'take_profit')),
          keyed(`${k}:p2`, trigger('x', 'take_profit', '0.5')),
        ]),
      ),
    ).toBe(true);
    // A whole limit close and a part one, with no whole take profit or stop loss beside them, pass the door.
    expect(
      await passes(batch('limits', (k) => [keyed(`${k}:limit`, sell('x')), keyed(`${k}:part`, sell('x', { amount: a('0.2') }))])),
    ).toBe(true);
    expect(await resting()).toEqual([]);
  });

  it('a part take profit rests beside a whole one, and neither part counts toward the one of each', async () => {
    expect((await run(trigger('tp-part', 'take_profit', '0.4'))).outcome).toMatchObject({ accepted: true });
    expect((await run(trigger('tp-whole', 'take_profit'))).outcome).toMatchObject({ accepted: true });
    expect((await run(trigger('sl-part', 'stop_loss', '0.5'))).outcome).toMatchObject({ accepted: true });
    expect((await run(trigger('sl-whole', 'stop_loss'))).outcome).toMatchObject({ accepted: true });
    // A second part one still rests: parts don't count.
    expect((await run(trigger('tp-part-2', 'take_profit', '0.3'))).outcome).toMatchObject({ accepted: true });
    expect(await resting()).toHaveLength(5);
  });

  it('with both whole ones resting, another whole close is refused by name, and nothing is prepared', async () => {
    const before = await resting();
    for (const [k, intent] of [
      ['tp-whole-2', trigger('tp-whole-2', 'take_profit')],
      ['sl-whole-2', trigger('sl-whole-2', 'stop_loss')],
      ['limit-whole', sell('limit-whole')],
      // More than the position is a whole close too.
      ['limit-more', sell('limit-more', { amount: a('1.5') })],
    ] as const) {
      const refused = await refusal(intent);
      expect(refused?.code, k).toBe('trade.venue_whole_close_taken');
      expect(refused?.status).toBe(409);
      expect(refused?.message).toContain('one take profit and one stop loss for the whole position may rest together on ETH-PERP');
      expect(refused?.message).toContain("part take profits and stop losses don't count");
    }
    expect(await resting()).toEqual(before);
  });

  it('a part close is never refused here, nor a market close, which rests nothing', async () => {
    expect(await refusal(sell('limit-part', { amount: a('0.2') }))).toBeNull();
    expect(await refusal(trigger('tp-part-3', 'take_profit', '0.2'))).toBeNull();
    expect(await refusal(sell('market-whole', { type: 'market', timeInForce: 'IOC', price: a('2700') }))).toBeNull();
  });

  it('only its own role is taken while the other whole one is missing', async () => {
    const sl = (await resting()).find((o) => o.trigger?.role === 'stop_loss' && o.remaining === a('1'))!;
    expect((await run({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `order:${owner}:sl-whole` })).outcome).toMatchObject({
      accepted: true,
    });
    expect((await resting()).some((o) => o.venueClientOrderId === sl.venueClientOrderId)).toBe(false);
    expect((await refusal(trigger('tp-whole-3', 'take_profit')))?.code).toBe('trade.venue_whole_close_taken');
    // A whole limit close is refused only while both rest; a whole stop loss may rest again.
    expect(await refusal(sell('limit-whole-2'))).toBeNull();
    expect((await run(trigger('sl-whole-again', 'stop_loss'))).outcome).toMatchObject({ accepted: true });
  });

  it('a resting stop is never amended or replaced as a plain limit: refused by name, nothing prepared, the stop untouched (#12954)', async () => {
    // A long's stop below the mark, rebuilt as a plain sell limit, would fill at once and close the position.
    const stop = (await resting()).find(
      (o) => o.venueClientOrderId?.length && o.trigger?.role === 'stop_loss' && o.remaining === a('0.5'),
    )!;
    expect(stop.trigger).toMatchObject({ price: a('2800'), role: 'stop_loss', state: 'waiting' });
    const before = await resting();
    const changes = [
      [
        `amend:${owner}:stop`,
        { kind: 'amend_order', symbol: 'ETH-PERP', venueClientOrderId: stop.venueClientOrderId!, amount: a('0.4'), price: stop.price },
      ],
      [
        `replace:${owner}:stop`,
        {
          kind: 'replace_order',
          symbol: 'ETH-PERP',
          venueClientOrderId: stop.venueClientOrderId!,
          order: sell('stop-as-limit', { amount: a('0.4'), price: a('2800') }),
        },
      ],
    ] as const;
    for (const [actionKey, intent] of changes) {
      const refused = await d.prepare(principal, { owner, signer, intent, actionKey }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(refused, intent.kind).toBeInstanceOf(UserVenueDoorError);
      expect((refused as UserVenueDoorError).code).toBe('trade.venue_order_is_trigger');
      expect((refused as UserVenueDoorError).status).toBe(409);
      expect((refused as UserVenueDoorError).message).toContain('a stop loss changes only by moving its trigger');
      expect(await store.find(USER, actionKey), actionKey).toBeNull();
    }
    expect(await resting()).toEqual(before);
  });

  it("a stop move's new whole stop is judged without the one it replaces, and the old one is cancelled after it rests", async () => {
    const wholeStops = async () => (await resting()).filter((o) => o.trigger?.role === 'stop_loss' && o.remaining === a('1'));
    const [old] = await wholeStops();
    expect(old?.venueClientOrderId).toBeTruthy();
    const tp = (await resting()).find((o) => o.trigger?.role === 'take_profit' && o.remaining === a('1'))!;
    const moved = trigger('sl-moved', 'stop_loss');
    const prepareMove = (replacesClose: string) =>
      d.prepare(principal, { owner, signer, intent: moved }, { replacesClose }).then(
        (p) => p,
        (e: unknown) => e,
      );
    // Naming any other order than the resting whole stop changes nothing: still refused, nothing prepared.
    expect(((await prepareMove(tp.venueClientOrderId!)) as UserVenueDoorError).code).toBe('trade.venue_whole_close_taken');
    expect((await refusal(moved))?.code).toBe('trade.venue_whole_close_taken');
    // Naming the stop it replaces, the new stop is prepared, signed and rests beside it; then the old one is cancelled.
    const prepared = await prepareMove(old!.venueClientOrderId!);
    expect(prepared).not.toBeInstanceOf(Error);
    const p = prepared as Awaited<ReturnType<UserVenueDoor['prepare']>>;
    expect((await d.submit(principal, p.actionKey, await sign(p.prepared))).outcome).toMatchObject({ accepted: true });
    expect(await wholeStops()).toHaveLength(2);
    expect(
      (await run({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: `order:${owner}:sl-whole-again` })).outcome,
    ).toMatchObject({ accepted: true });
    const left = await wholeStops();
    expect(left).toHaveLength(1);
    expect(left[0]?.venueClientOrderId).not.toBe(old!.venueClientOrderId);
  });
});
