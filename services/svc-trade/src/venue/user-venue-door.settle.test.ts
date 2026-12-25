import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type ReplaceUserOrderIntent,
  type UserVenue,
  type VenueIntent,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';

const NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
/** Our service's and the exchange's. */
const clock = { now: NOW_MS };
const USER = '11111111-1111-4111-8111-1111111111f1';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-3333333333f1',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(NOW_MS + 600_000),
} as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade settle')));
const owner = key.address.toLowerCase();
const signer = { role: 'owner' as const, address: owner };
const BUILDER = { address: '0x00000000000000000000000000000000000000b9', feeBps: a('1') };

async function sign(prepared: PreparedVenueAction) {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: owner };
}
const buy = (tag: string): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'buy',
  type: 'market',
  amount: a('1'),
  price: a('3100'),
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: `order:${owner}:settle:${tag}`,
  builderFee: null,
});
const limitBuy = (tag: string, price = '2500'): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'buy',
  type: 'limit',
  amount: a('0.1'),
  price: a(price),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: `order:${owner}:settle:${tag}`,
  builderFee: null,
});
const withStop = (tag: string): VenueIntent => {
  const actionKey = `order:${owner}:settle:${tag}`;
  const entry = { ...buy(tag), clientOrderKey: `${actionKey}:entry` };
  const stop = {
    ...entry,
    side: 'sell' as const,
    price: a('2520'),
    reduceOnly: true,
    clientOrderKey: `${actionKey}:stop_loss`,
    parentClientOrderKey: entry.clientOrderKey,
    trigger: { price: a('2800'), source: 'mark' as const, role: 'stop_loss' as const },
  };
  return { kind: 'place_orders', actionKey, orders: [entry, stop] };
};

describe('UserVenueDoor.settleUnanswered: what became of an action whose answer was lost', { timeout: 60_000 }, () => {
  let venue: { server: http.Server; sim: TestVenueSimulator; url: string };
  beforeAll(async () => {
    venue = await startTestVenueServer({
      host: '127.0.0.1',
      port: 0,
      appEnv: 'test',
      chainId: 84532,
      clock: () => new Date(clock.now),
    });
    venue.sim.declareExitsWithEntry(true);
    await seedTestVenue(venue.sim);
    venue.sim.deposit({ venueId: venue.sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), 'deposit:test:settle');
    const { door } = bench();
    const first = [
      ['builder', { kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: BUILDER.feeBps }],
      ['leverage', { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' }],
    ] as const;
    for (const [name, intent] of first) {
      const made = await door.prepare(principal, { owner, signer, intent, actionKey: `${name}:${owner}:settle` });
      expect((await door.submit(principal, made.actionKey, await sign(made.prepared))).outcome).toMatchObject({ accepted: true });
    }
  });
  afterAll(
    () =>
      new Promise<void>((resolve) => {
        venue.server.closeAllConnections();
        venue.server.close(() => resolve());
      }),
  );

  beforeEach(() => void (clock.now = NOW_MS));

  const bench = (
    wire: {
      readonly dropSubmitReply?: () => boolean;
      readonly venueDown?: () => boolean;
      readonly onSubmit?: () => void;
    } = {},
  ) => {
    const store = new InMemoryPreparedActionStore();
    const door = new UserVenueDoor({
      connect: async () => {
        const inner = await HttpUserVenue.connect({ baseUrl: venue.url, timeoutMs: 5000 });
        if (!wire.dropSubmitReply && !wire.venueDown && !wire.onSubmit) return inner;
        const down = () =>
          new VenueRefusalError({ venueId: inner.venue.id, code: 'venue_down', detail: 'TEST: venue temporarily unreachable' });
        const submit = async (prepared: PreparedVenueAction, signature: VenueSignature) => {
          wire.onSubmit?.();
          if (wire.venueDown?.()) throw down();
          const answer = await inner.submit(prepared, signature);
          return wire.dropSubmitReply?.() ? ({ definite: false, reason: 'timeout' } as const) : answer;
        };
        const orderByClientId: UserVenue['orderByClientId'] = async (account, cloid) => {
          if (wire.venueDown?.()) throw down();
          return inner.orderByClientId(account, cloid);
        };
        const positions: UserVenue['positions'] = async (account) => {
          if (wire.venueDown?.()) throw down();
          return inner.positions(account);
        };
        return new Proxy(inner, {
          get(target, prop) {
            if (prop === 'submit') return submit;
            if (prop === 'orderByClientId') return orderByClientId;
            if (prop === 'positions') return positions;
            const value: unknown = Reflect.get(target, prop);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
      },
      appEnv: 'test',
      store,
      stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
      builder: BUILDER,
      now: () => new Date(clock.now),
      listings: new StoreVenueRoutingGate(listedTestStore(['ETH-PERP'])),
      slippageCapBps: 50,
      closeSlippageBps: 1000,
    });
    return { store, door };
  };
  const onVenue = async (intent: PlaceUserOrderIntent) =>
    (
      await venue.sim.orderByClientId(
        { venueId: venue.sim.venue.id, owner, subAccount: null },
        venueClientOrderId(venue.sim.venue.id, intent.clientOrderKey),
      )
    ).value;

  // Catches: the app says "never sent, order again" while the first signature is still on its way, and both orders land.
  it('withdraws what it never sent, so the signature that arrives later buys nothing', async () => {
    const { door } = bench();
    const intent = buy('late');
    const prepared = await door.prepare(principal, { owner, signer, intent });
    const signature = await sign(prepared.prepared);
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toMatchObject({ state: 'never_sent' });
    const late = (await door.submit(principal, prepared.actionKey, signature)).outcome;
    expect(late).toMatchObject({ definite: true, accepted: false, refusal: { code: 'never_sent' } });
    expect(await onVenue(intent)).toBeNull();
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toMatchObject({ state: 'never_sent' });
  });

  it('says what the exchange said when only the way back to the app was cut', async () => {
    const { door } = bench();
    const intent = buy('answered');
    const prepared = await door.prepare(principal, { owner, signer, intent });
    await door.submit(principal, prepared.actionKey, await sign(prepared.prepared));
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toMatchObject({ state: 'accepted' });
    expect(await onVenue(intent)).toMatchObject({ status: 'filled' });
  });

  // Catches: "you can send it again" while the exchange may still take the first one, or never saying it, which locks the market.
  it.each([
    ['one order', (tag: string) => buy(tag)],
    ['an order with its stop', (tag: string) => withStop(tag)],
  ])('%s waits while the exchange may still take it, and lapses only after its own deadline', async (_, made) => {
    const { door, store } = bench();
    const intent = made(`unanswered-${_.length}`);
    const prepared = await door.prepare(principal, { owner, signer, intent });
    await store.signOnce(USER, prepared.actionKey, await sign(prepared.prepared), new Date(clock.now));
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'waiting', detail: null });
    clock.now = prepared.prepared.expiresAtMs! + 24 * 60 * 60_000;
    expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'lapsed', detail: null });
  });

  // Catches: a person's request withdrawing a stop our own engine is about to place, which leaves the position without one.
  it("refuses a key signed by one of our own engines, and somebody else's", async () => {
    const { door, store } = bench();
    const prepared = await door.prepare(principal, { owner, signer, intent: buy('mine') });
    const engine = { ...prepared.prepared, signer: { role: 'agent' as const, address: '0x00000000000000000000000000000000000000e1' } };
    await store.insertOnce(USER, 'protection:engine-stop', engine, new Date(NOW_MS));
    await expect(door.settleUnanswered(principal, 'protection:engine-stop')).rejects.toMatchObject({ code: 'trade.venue_action_unknown' });
    const other = { ...principal, sub: 'x', userId: '11111111-1111-4111-8111-1111111111f2' } as Principal;
    await expect(door.settleUnanswered(other, prepared.actionKey)).rejects.toMatchObject({ code: 'trade.venue_action_unknown' });
    expect((await store.find(USER, 'protection:engine-stop'))?.lastOutcome ?? null).toBeNull();
  });

  describe('replace_order crash recovery and settlement', () => {
    async function restOrder(door: UserVenueDoor, tag: string, price = '2500') {
      const intent = limitBuy(tag, price);
      const prepared = await door.prepare(principal, { owner, signer, intent });
      const submitted = await door.submit(principal, prepared.actionKey, await sign(prepared.prepared));
      expect(submitted.outcome).toMatchObject({ definite: true, accepted: true, order: { status: 'open' } });
      return { intent, cloid: venueClientOrderId(venue.sim.venue.id, intent.clientOrderKey) };
    }

    // Catches: settleUnanswered returning lapsed for a replace_order that already committed on the venue before recordOutcome,
    // or retrying submit re-posting to the venue instead of reconciling via the new replacement client order id.
    it('never lapses a replace_order whose ack was lost (even past expiry) and reconciles on submit retry without re-submitting', async () => {
      let dropReply = false;
      let submits = 0;
      const { door, store } = bench({
        dropSubmitReply: () => dropReply,
        onSubmit: () => {
          submits += 1;
        },
      });
      const orig = await restOrder(door, 'replace-lost-orig', '2500');
      const replacement = limitBuy('replace-lost-new', '2510');
      const replaceIntent: ReplaceUserOrderIntent = {
        kind: 'replace_order',
        symbol: 'ETH-PERP',
        venueClientOrderId: orig.cloid,
        order: replacement,
      };
      const prepared = await door.prepare(principal, {
        owner,
        signer,
        intent: replaceIntent,
        actionKey: `replace:${owner}:lost-ack`,
      });
      const signature = await sign(prepared.prepared);

      // Simulate svc-trade killed after venue commits replacement, before recordOutcome persists a definite answer.
      submits = 0;
      dropReply = true;
      const first = await door.submit(principal, prepared.actionKey, signature);
      expect(first.outcome).toEqual({ definite: false, reason: 'timeout' });
      expect(submits).toBe(1);
      expect(await onVenue(replacement)).toMatchObject({ status: 'open', price: a('2510') });
      expect(await onVenue(orig.intent)).toMatchObject({ status: 'canceled' });

      // Even past the expiry window, settleUnanswered sees the landed replacement order and never reports lapsed.
      dropReply = false;
      expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'accepted', detail: null });
      clock.now = prepared.prepared.expiresAtMs! + 24 * 60 * 60_000;
      expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'accepted', detail: null });

      // Retrying submit reconciles via the new replacement id without calling venue.submit again.
      const newCloid = venueClientOrderId(venue.sim.venue.id, replacement.clientOrderKey);
      const retried = await door.submit(principal, prepared.actionKey, signature);
      expect(submits).toBe(1);
      expect(retried.replayed).toBe(false);
      expect(retried.readBack).toBeNull();
      expect(retried.outcome).toMatchObject({
        definite: true,
        accepted: true,
        order: { venueClientOrderId: newCloid, status: 'open', price: a('2510') },
      });
      expect(retried.outcome.definite && retried.outcome.accepted && retried.outcome.legs?.[1]?.accepted).toBe(true);
      expect((await store.find(USER, prepared.actionKey))?.lastOutcome).toMatchObject({ definite: true, accepted: true });

      // Subsequent submit replays from store with zero venue calls.
      const replayed = await door.submit(principal, prepared.actionKey, signature);
      expect(replayed.replayed).toBe(true);
      expect(submits).toBe(1);
    });

    // Catches: replacement orders that landed and later became final (canceled or filled) being misclassified as lapsed.
    it.each([
      ['canceled', '2520', true],
      ['filled', '3100', false],
    ] as const)(
      'settles a landed replace_order that is later %s as accepted (never lapsed) even past expiry',
      async (finalStatus, price, shouldCancel) => {
        let dropReply = false;
        let submits = 0;
        const { door } = bench({
          dropSubmitReply: () => dropReply,
          onSubmit: () => {
            submits += 1;
          },
        });
        const orig = await restOrder(door, `replace-${finalStatus}-orig`, '2500');
        const replacement = limitBuy(`replace-${finalStatus}-new`, price);
        const prepared = await door.prepare(principal, {
          owner,
          signer,
          intent: { kind: 'replace_order', symbol: 'ETH-PERP', venueClientOrderId: orig.cloid, order: replacement },
          actionKey: `replace:${owner}:final-${finalStatus}`,
        });
        const signature = await sign(prepared.prepared);

        dropReply = true;
        expect((await door.submit(principal, prepared.actionKey, signature)).outcome).toEqual({ definite: false, reason: 'timeout' });
        dropReply = false;

        if (shouldCancel) {
          const cancelPrep = await door.prepare(principal, {
            owner,
            signer,
            intent: { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: replacement.clientOrderKey },
            actionKey: `cancel:${owner}:final-${finalStatus}`,
          });
          expect((await door.submit(principal, cancelPrep.actionKey, await sign(cancelPrep.prepared))).outcome).toMatchObject({
            definite: true,
            accepted: true,
          });
        }
        expect(await onVenue(replacement)).toMatchObject({ status: finalStatus });

        clock.now = prepared.prepared.expiresAtMs! + 24 * 60 * 60_000;
        expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'accepted', detail: null });

        const submitsBeforeRetry = submits;
        const retried = await door.submit(principal, prepared.actionKey, signature);
        expect(submits).toBe(submitsBeforeRetry);
        expect(retried.outcome).toMatchObject({ definite: true, accepted: true, order: { status: finalStatus } });
      },
    );

    // Catches: venue_down during replace_order settlement falsely lapsing an in-flight replacement past expiry.
    it('returns waiting (never lapsed) when the venue is down during replace_order settlement and does not re-submit on retry', async () => {
      let down = false;
      let submits = 0;
      const { door, store } = bench({
        venueDown: () => down,
        onSubmit: () => {
          submits += 1;
        },
      });
      const orig = await restOrder(door, 'replace-down-orig', '2500');
      const replacement = limitBuy('replace-down-new', '2530');
      const prepared = await door.prepare(principal, {
        owner,
        signer,
        intent: { kind: 'replace_order', symbol: 'ETH-PERP', venueClientOrderId: orig.cloid, order: replacement },
        actionKey: `replace:${owner}:venue-down`,
      });
      const signature = await sign(prepared.prepared);
      await store.signOnce(USER, prepared.actionKey, signature, new Date(clock.now));

      clock.now = prepared.prepared.expiresAtMs! + 24 * 60 * 60_000;
      down = true;
      expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'waiting', detail: null });

      const submitsBeforeRetry = submits;
      const retryWhileDown = await door.submit(principal, prepared.actionKey, signature);
      expect(submits).toBe(submitsBeforeRetry);
      expect(retryWhileDown.outcome).toEqual({ definite: false, reason: 'connection_lost' });
    });

    // Catches: anyLegStands checking the old replaced order id (still open on the venue!) instead of the new replacement id.
    it('waits before deadline and lapses after deadline for a genuine never-landed replace_order while the old order still rests', async () => {
      const { door, store } = bench();
      const orig = await restOrder(door, 'replace-never-orig', '2500');
      const replacement = limitBuy('replace-never-new', '2540');
      const prepared = await door.prepare(principal, {
        owner,
        signer,
        intent: { kind: 'replace_order', symbol: 'ETH-PERP', venueClientOrderId: orig.cloid, order: replacement },
        actionKey: `replace:${owner}:never-landed`,
      });
      await store.signOnce(USER, prepared.actionKey, await sign(prepared.prepared), new Date(clock.now));

      // Old order is still live on the venue, new replacement never landed.
      expect(await onVenue(orig.intent)).toMatchObject({ status: 'open' });
      expect(await onVenue(replacement)).toBeNull();
      expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'waiting', detail: null });

      clock.now = prepared.prepared.expiresAtMs! + 24 * 60 * 60_000;
      expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'lapsed', detail: null });
    });
  });
});
