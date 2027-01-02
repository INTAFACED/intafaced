import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  venueClientOrderId,
  withdrawalAssetOf,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type ReplaceUserOrderIntent,
  type UserVenue,
  type VenueIntent,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import { PracticeStore, PracticeVenue, type ListedCoin } from '@intafaced/venue-practice';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore, MemoryVenueListingStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { sentUnanswered } from './lost-answer.testkit.js';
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
      readonly cameBackAt?: Date;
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
      cameBackAt: wire.cameBackAt ?? null,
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

  // Catches: a database from a backup has lost the note that an order left, and the person is told that it never did.
  it('says "never sent" of a signed order only where the note of its sending can be trusted', async () => {
    for (const [cameBackAt, state] of [
      [new Date(NOW_MS - 1), 'never_sent'],
      [new Date(NOW_MS + 1), 'waiting'],
    ] as const) {
      const { store, door } = bench({ cameBackAt });
      const made = await door.prepare(principal, { owner, signer, intent: limitBuy(`note-${state}`) });
      await store.signOnce(USER, made.actionKey, await sign(made.prepared), new Date(clock.now));
      expect(await door.settleUnanswered(principal, made.actionKey)).toEqual({ state, detail: null });
    }
  });

  // Catches: asked by the name of the first try, "never sent" hides a later try that did go out.
  it('a first try that never left says nothing about the next one', async () => {
    const { store, door } = bench({ dropSubmitReply: () => true });
    const intent = limitBuy('second-try');
    const first = await door.prepare(principal, { owner, signer, intent });
    await store.signOnce(USER, first.actionKey, await sign(first.prepared), new Date(clock.now));
    expect(await door.settleUnanswered(principal, first.actionKey)).toMatchObject({ state: 'never_sent' });
    const second = await door.prepare(principal, { owner, signer, intent, retryRefused: true });
    expect(second.actionKey).not.toBe(first.actionKey);
    await door.submit(principal, second.actionKey, await sign(second.prepared));
    expect(await door.settleUnanswered(principal, first.actionKey)).toMatchObject({ state: 'accepted' });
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
    await sentUnanswered(store, USER, prepared.actionKey, await sign(prepared.prepared), new Date(clock.now));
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
      await sentUnanswered(store, USER, prepared.actionKey, signature, new Date(clock.now));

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
      await sentUnanswered(store, USER, prepared.actionKey, await sign(prepared.prepared), new Date(clock.now));

      // Old order is still live on the venue, new replacement never landed.
      expect(await onVenue(orig.intent)).toMatchObject({ status: 'open' });
      expect(await onVenue(replacement)).toBeNull();
      expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'waiting', detail: null });

      clock.now = prepared.prepared.expiresAtMs! + 24 * 60 * 60_000;
      expect(await door.settleUnanswered(principal, prepared.actionKey)).toEqual({ state: 'lapsed', detail: null });
    });
  });

  // Catches: settleUnanswered returning lapsed for a landed amend_order or withdraw whose submit reply was lost.
  it('never lapses a landed amend_order or withdraw past expiry and lapses ones that never reached the venue (project-state#5683)', async () => {
    venue.sim.declareAmendsInPlace(true);
    try {
      let dropReply = false;
      const { door, store } = bench({ dropSubmitReply: () => dropReply });
      const orig = limitBuy('amend-lost-orig', '2500');
      const origPrep = await door.prepare(principal, { owner, signer, intent: orig });
      expect((await door.submit(principal, origPrep.actionKey, await sign(origPrep.prepared))).outcome).toMatchObject({ accepted: true });
      const origCloid = venueClientOrderId(venue.sim.venue.id, orig.clientOrderKey);

      const amendPrep = await door.prepare(principal, {
        owner,
        signer,
        intent: { kind: 'amend_order', symbol: 'ETH-PERP', venueClientOrderId: origCloid, amount: a('0.05'), price: a('2500') },
        actionKey: `amend:${owner}:lost-ack`,
      });
      dropReply = true;
      expect((await door.submit(principal, amendPrep.actionKey, await sign(amendPrep.prepared))).outcome).toEqual({
        definite: false,
        reason: 'timeout',
      });
      dropReply = false;

      clock.now = amendPrep.prepared.expiresAtMs! + 24 * 60 * 60_000;
      expect(await door.settleUnanswered(principal, amendPrep.actionKey)).toEqual({ state: 'accepted', detail: null });

      // Never-landed amend_order still lapses after deadline (and the landed amend's market hold is now freed).
      const neverPrep = await door.prepare(principal, {
        owner,
        signer,
        intent: { kind: 'amend_order', symbol: 'ETH-PERP', venueClientOrderId: origCloid, amount: a('0.02'), price: a('2500') },
        actionKey: `amend:${owner}:never-sent-wire`,
      });
      await sentUnanswered(store, USER, neverPrep.actionKey, await sign(neverPrep.prepared), new Date(clock.now));
      expect(await door.settleUnanswered(principal, neverPrep.actionKey)).toEqual({ state: 'waiting', detail: null });
      clock.now = neverPrep.prepared.expiresAtMs! + 24 * 60 * 60_000;
      expect(await door.settleUnanswered(principal, neverPrep.actionKey)).toEqual({ state: 'lapsed', detail: null });

      // Landed withdraw with lost reply settles as accepted (never lapsed); never-landed withdraw lapses past deadline.
      const wdPrep = await door.prepare(principal, {
        owner,
        signer,
        intent: {
          kind: 'withdraw',
          asset: withdrawalAssetOf(venue.sim.venue, 'USDC'),
          amount: a('100'),
          destination: owner,
          withdrawalKey: `wd:${owner}:lost-ack`,
        },
      });
      dropReply = true;
      expect((await door.submit(principal, wdPrep.actionKey, await sign(wdPrep.prepared))).outcome).toEqual({
        definite: false,
        reason: 'timeout',
      });
      dropReply = false;
      clock.now = wdPrep.prepared.expiresAtMs! + 24 * 60 * 60_000;
      expect(await door.settleUnanswered(principal, wdPrep.actionKey)).toEqual({ state: 'accepted', detail: null });

      const neverWd = await door.prepare(principal, {
        owner,
        signer,
        intent: {
          kind: 'withdraw',
          asset: withdrawalAssetOf(venue.sim.venue, 'USDC'),
          amount: a('50'),
          destination: owner,
          withdrawalKey: `wd:${owner}:never-wire`,
        },
      });
      await sentUnanswered(store, USER, neverWd.actionKey, await sign(neverWd.prepared), new Date(clock.now));
      clock.now = neverWd.prepared.expiresAtMs! + 24 * 60 * 60_000;
      expect(await door.settleUnanswered(principal, neverWd.actionKey)).toEqual({ state: 'lapsed', detail: null });
    } finally {
      venue.sim.declareAmendsInPlace(false);
    }
  });
});

describe(
  'settleUnanswered for non-place_order actions against the real practice exchange (project-state#5683)',
  { timeout: 60_000 },
  () => {
    const ETH_COINS: readonly ListedCoin[] = [
      { coin: 'ETH', dex: null, szDecimals: 4, maxLeverage: 20, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 20 }] },
    ];

    async function setupPractice(opts: { readonly marginChangeMode?: 'hide' | 'not_offered' } = {}) {
      let clockMs = NOW_MS;
      const dir = mkdtempSync(join(tmpdir(), 'door-settle-practice-'));
      const dbPath = join(dir, 'practice.sqlite');
      const practiceStore = new PracticeStore(dbPath);
      const practice = new PracticeVenue({
        id: 'practice',
        displayName: 'Practice',
        appEnv: 'test',
        chainId: 421_614,
        deposit: null,
        clock: () => new Date(clockMs),
        store: practiceStore,
        markets: ETH_COINS,
        start: a('100000'),
        addresses: null,
        history: {
          candles: async () => [],
          candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
          fundingHistory: async () => [],
          wideBook: async ({ coin }) => ({ coin, timeMs: clockMs, bids: [], asks: [] }),
        },
      });
      const setMarket = (bid: string, ask: string, mark: string) => {
        practice.onBook({ coin: 'ETH', timeMs: clockMs, bids: [{ px: bid, sz: '500' }], asks: [{ px: ask, sz: '500' }] });
        practice.onPrices({
          coin: 'ETH',
          mark,
          oracle: mark,
          dayOpen: mark,
          funding: null,
          openInterest: null,
          dayBaseVolume: null,
          dayVolume: null,
        });
      };
      setMarket('2999', '3000', '3000');

      let dropSubmitReply = false;
      let generationOverride: string | null = null;
      let orderReads = 0;
      const wrapped = new Proxy({} as PracticeVenue, {
        get(_unused, prop, receiver) {
          if (prop === 'marginChange' && opts.marginChangeMode === 'hide') return undefined;
          if (prop === 'marginChange' && opts.marginChangeMode === 'not_offered') {
            return async () => {
              throw new VenueRefusalError({ venueId: 'practice', code: 'not_offered', detail: 'marginChange is not offered here' });
            };
          }
          if (prop === 'openOrders' && generationOverride !== null) {
            return async (...args: Parameters<PracticeVenue['openOrders']>) => {
              const res = await practice.openOrders(...args);
              return { ...res, account: generationOverride! };
            };
          }
          if (prop === 'orderByClientId') {
            return async (...args: Parameters<PracticeVenue['orderByClientId']>) => {
              orderReads += 1;
              const res = await practice.orderByClientId(...args);
              return generationOverride !== null ? { ...res, account: generationOverride } : res;
            };
          }
          if (prop === 'submit') {
            return async (prepared: PreparedVenueAction, signature: VenueSignature) => {
              const answer = await practice.submit(prepared, signature);
              return dropSubmitReply ? ({ definite: false, reason: 'connection_lost' } as const) : answer;
            };
          }
          const value = Reflect.get(practice, prop, receiver) as unknown;
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(practice) : value;
        },
      });

      const listings = new MemoryVenueListingStore();
      await listings.appendListing({
        venueId: 'practice',
        symbol: 'ETH-PERP',
        version: 1,
        change: 'listing',
        opensAt: new Date('2026-01-01T00:00:00.000Z'),
        delistsAt: null,
        routing: 'show',
        approvalId: 'test-stack-listing:practice:ETH-PERP',
        proposerId: 'TEST fixture',
        approverId: 'TEST fixture approval',
        executorId: 'TEST fixture',
        reason: 'TEST fixture listing',
        recordedAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      const store = new InMemoryPreparedActionStore();
      const door = new UserVenueDoor({
        connect: async () => wrapped,
        appEnv: 'test',
        store,
        stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
        builder: BUILDER,
        now: () => new Date(clockMs),
        listings: new StoreVenueRoutingGate(listings),
        slippageCapBps: 500,
        closeSlippageBps: 1000,
        ordersPageMax: 100,
      });
      const signPractice = async (prepared: PreparedVenueAction) => {
        const t = prepared.typedData as TestVenueTypedData;
        const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
        return { digest: prepared.digest, signature, signedBy: owner };
      };
      const sendOk = async (intent: VenueIntent, actionKey?: string) => {
        const prep = await door.prepare(principal, { owner, signer, intent, ...(actionKey ? { actionKey } : {}) });
        const res = await door.submit(principal, prep.actionKey, await signPractice(prep.prepared));
        expect(res.outcome).toMatchObject({ definite: true, accepted: true });
        return prep;
      };

      await sendOk({ kind: 'approve_builder_fee', builder: BUILDER.address, maxFeeBps: BUILDER.feeBps }, `builder:${owner}:p-settle`);
      await sendOk({ kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' }, `lev:${owner}:p-settle`);

      return {
        practice,
        store,
        door,
        setMarket,
        signPractice,
        sendOk,
        setDrop: (v: boolean) => {
          dropSubmitReply = v;
        },
        setGeneration: (g: string | null) => {
          generationOverride = g;
        },
        get orderReads() {
          return orderReads;
        },
        advance: (ms: number) => {
          clockMs += ms;
          setMarket('2999', '3000', '3000');
        },
        close() {
          practiceStore.close();
          rmSync(dir, { recursive: true, force: true });
        },
      };
    }

    // Catches: settleUnanswered returning lapsed after expiry for a landed update_isolated_margin whose ack was lost,
    // inviting a duplicate margin top-up.
    it('settles a landed update_isolated_margin as accepted (never lapsed) and stays waiting when venue lacks marginChange', async () => {
      const env = await setupPractice();
      try {
        await env.sendOk({
          kind: 'place_order',
          symbol: 'ETH-PERP',
          side: 'buy',
          type: 'market',
          amount: a('1'),
          price: a('3100'),
          timeInForce: 'IOC',
          reduceOnly: false,
          clientOrderKey: `order:${owner}:iso-open`,
          builderFee: null,
        });

        const marginPrep = await env.door.prepare(principal, {
          owner,
          signer,
          intent: {
            kind: 'update_isolated_margin',
            symbol: 'ETH-PERP',
            direction: 'add',
            amount: a('500'),
            changeKey: `margin:${owner}:1`,
          },
        });
        env.setDrop(true);
        expect((await env.door.submit(principal, marginPrep.actionKey, await env.signPractice(marginPrep.prepared))).outcome).toEqual({
          definite: false,
          reason: 'connection_lost',
        });
        env.setDrop(false);

        // Past expiry: margin add landed on PracticeVenue, so settleUnanswered MUST report accepted (never lapsed).
        env.advance(4 * 24 * 60 * 60_000);
        expect(await env.door.settleUnanswered(principal, marginPrep.actionKey)).toEqual({ state: 'accepted', detail: null });

        // Never-landed margin add lapses once past deadline.
        const neverPrep = await env.door.prepare(principal, {
          owner,
          signer,
          intent: {
            kind: 'update_isolated_margin',
            symbol: 'ETH-PERP',
            direction: 'add',
            amount: a('250'),
            changeKey: `margin:${owner}:2`,
          },
        });
        await sentUnanswered(env.store, USER, neverPrep.actionKey, await env.signPractice(neverPrep.prepared), new Date(NOW_MS));
        env.advance(4 * 24 * 60 * 60_000);
        expect(await env.door.settleUnanswered(principal, neverPrep.actionKey)).toEqual({ state: 'lapsed', detail: null });
      } finally {
        env.close();
      }

      // On a venue without marginChange (either omitted in-process or throwing not_offered over HTTP like Hyperliquid),
      // settleUnanswered waits before deadline and lapses once over without throwing or deadlocking the market forever.
      for (const marginChangeMode of ['hide', 'not_offered'] as const) {
        const noRead = await setupPractice({ marginChangeMode });
        try {
          await noRead.sendOk({
            kind: 'place_order',
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'market',
            amount: a('1'),
            price: a('3100'),
            timeInForce: 'IOC',
            reduceOnly: false,
            clientOrderKey: `order:${owner}:iso-open-${marginChangeMode}`,
            builderFee: null,
          });
          const prep = await noRead.door.prepare(principal, {
            owner,
            signer,
            intent: {
              kind: 'update_isolated_margin',
              symbol: 'ETH-PERP',
              direction: 'add',
              amount: a('500'),
              changeKey: `margin:${owner}:${marginChangeMode}`,
            },
          });
          noRead.setDrop(true);
          await noRead.door.submit(principal, prep.actionKey, await noRead.signPractice(prep.prepared));
          noRead.setDrop(false);
          expect(await noRead.door.settleUnanswered(principal, prep.actionKey)).toEqual({ state: 'waiting', detail: null });
          noRead.advance(4 * 24 * 60 * 60_000);
          expect(await noRead.door.settleUnanswered(principal, prep.actionKey)).toEqual({ state: 'lapsed', detail: null });
        } finally {
          noRead.close();
        }
      }
    });

    // Catches: settleUnanswered returning lapsed for landed cancel_order, cancel_orders, and move_trigger after signedExpiry passes.
    it('settles landed cancel_order, cancel_orders, and move_trigger as accepted past expiry, while never-landed ones lapse', async () => {
      const env = await setupPractice();
      try {
        // 1) cancel_order landed with lost reply
        const limit1 = `order:${owner}:c1`;
        await env.sendOk({
          kind: 'place_order',
          symbol: 'ETH-PERP',
          side: 'buy',
          type: 'limit',
          amount: a('0.1'),
          price: a('2500'),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: limit1,
          builderFee: null,
        });
        const cancel1 = await env.door.prepare(principal, {
          owner,
          signer,
          intent: { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: limit1 },
          actionKey: `cancel:${limit1}`,
        });
        env.setDrop(true);
        await env.door.submit(principal, cancel1.actionKey, await env.signPractice(cancel1.prepared));
        env.setDrop(false);
        env.advance(10 * 60_000);
        expect(await env.door.settleUnanswered(principal, cancel1.actionKey)).toEqual({ state: 'accepted', detail: null });

        // 2) cancel_orders landed with lost reply
        const limit2 = `order:${owner}:c2`;
        await env.sendOk({
          kind: 'place_order',
          symbol: 'ETH-PERP',
          side: 'buy',
          type: 'limit',
          amount: a('0.1'),
          price: a('2500'),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: limit2,
          builderFee: null,
        });
        const cloid2 = venueClientOrderId('practice', limit2);
        const cancelBatch = await env.door.prepare(principal, {
          owner,
          signer,
          intent: { kind: 'cancel_orders', orders: [{ symbol: 'ETH-PERP', venueClientOrderId: cloid2 }] },
          actionKey: `cancel-batch:${owner}:c2`,
        });
        env.setDrop(true);
        await env.door.submit(principal, cancelBatch.actionKey, await env.signPractice(cancelBatch.prepared));
        env.setDrop(false);
        env.advance(10 * 60_000);
        expect(await env.door.settleUnanswered(principal, cancelBatch.actionKey)).toEqual({ state: 'accepted', detail: null });

        // 3) move_trigger landed with lost reply
        await env.sendOk({
          kind: 'place_order',
          symbol: 'ETH-PERP',
          side: 'buy',
          type: 'market',
          amount: a('1'),
          price: a('3100'),
          timeInForce: 'IOC',
          reduceOnly: false,
          clientOrderKey: `order:${owner}:open-for-trig`,
          builderFee: null,
        });
        const stopKey = `order:${owner}:stop-for-move`;
        await env.sendOk({
          kind: 'place_order',
          symbol: 'ETH-PERP',
          side: 'sell',
          type: 'market',
          amount: a('1'),
          price: a('2500'),
          timeInForce: 'IOC',
          reduceOnly: true,
          clientOrderKey: stopKey,
          trigger: { price: a('2800'), source: 'mark', role: 'stop_loss' },
          builderFee: null,
        });
        const stopCloid = venueClientOrderId('practice', stopKey);
        const movePrep = await env.door.prepare(principal, {
          owner,
          signer,
          intent: { kind: 'move_trigger', symbol: 'ETH-PERP', venueClientOrderId: stopCloid, triggerPrice: a('2850'), price: a('2550') },
          actionKey: `trigger-move:${owner}:lost`,
        });
        env.setDrop(true);
        await env.door.submit(principal, movePrep.actionKey, await env.signPractice(movePrep.prepared));
        env.setDrop(false);
        env.advance(10 * 60_000);
        expect(await env.door.settleUnanswered(principal, movePrep.actionKey)).toEqual({ state: 'accepted', detail: null });

        // Control: never-landed move_trigger lapses after deadline.
        const neverMove = await env.door.prepare(principal, {
          owner,
          signer,
          intent: { kind: 'move_trigger', symbol: 'ETH-PERP', venueClientOrderId: stopCloid, triggerPrice: a('2860'), price: a('2560') },
          actionKey: `trigger-move:${owner}:never`,
        });
        await sentUnanswered(env.store, USER, neverMove.actionKey, await env.signPractice(neverMove.prepared), new Date(NOW_MS));
        env.advance(10 * 60_000);
        expect(await env.door.settleUnanswered(principal, neverMove.actionKey)).toEqual({ state: 'lapsed', detail: null });

        // Control: never-landed move_trigger whose stop already fired at its old price lapses past deadline (never deadlocks market).
        const firedMove = await env.door.prepare(principal, {
          owner,
          signer,
          intent: { kind: 'move_trigger', symbol: 'ETH-PERP', venueClientOrderId: stopCloid, triggerPrice: a('2870'), price: a('2570') },
          actionKey: `trigger-move:${owner}:fired-old`,
        });
        await sentUnanswered(env.store, USER, firedMove.actionKey, await env.signPractice(firedMove.prepared), new Date(NOW_MS));
        // Push mark below 2850 so the stop triggers and fires at its old 2850 trigger price.
        env.setMarket('2800', '2801', '2800');
        env.advance(10 * 60_000);
        expect(await env.door.settleUnanswered(principal, firedMove.actionKey)).toEqual({ state: 'lapsed', detail: null });

        // Control: partial cancel_orders batch where leg A is canceled but leg B still rests must NEVER report accepted,
        // and lapses past deadline so leg B can be canceled without deadlocking the market.
        const batchA = `order:${owner}:batch-a`;
        const batchB = `order:${owner}:batch-b`;
        for (const k of [batchA, batchB]) {
          await env.sendOk({
            kind: 'place_order',
            symbol: 'ETH-PERP',
            side: 'buy',
            type: 'limit',
            amount: a('0.1'),
            price: a('2400'),
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: k,
            builderFee: null,
          });
        }
        const partialBatch = await env.door.prepare(principal, {
          owner,
          signer,
          intent: {
            kind: 'cancel_orders',
            orders: [
              { symbol: 'ETH-PERP', venueClientOrderId: venueClientOrderId('practice', batchA) },
              { symbol: 'ETH-PERP', venueClientOrderId: venueClientOrderId('practice', batchB) },
            ],
          },
          actionKey: `cancel-batch:${owner}:partial`,
        });
        await sentUnanswered(env.store, USER, partialBatch.actionKey, await env.signPractice(partialBatch.prepared), new Date(NOW_MS));
        // Leg A is canceled separately while leg B stays resting.
        await env.sendOk({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: batchA }, `cancel:${batchA}`);
        expect(await env.door.settleUnanswered(principal, partialBatch.actionKey)).toEqual({ state: 'waiting', detail: null });
        env.advance(10 * 60_000);
        expect(await env.door.settleUnanswered(principal, partialBatch.actionKey)).toEqual({ state: 'lapsed', detail: null });
      } finally {
        env.close();
      }
    });

    // Catches: orderState caching a practice final order under a generation-less key and serving it after the account generation changes.
    it('isolates finishedOrders cache entries by account generation in orderState', async () => {
      const env = await setupPractice();
      try {
        env.setGeneration('gen-1');
        const key1 = `order:${owner}:gen-cache`;
        // Submit a resting limit order so row.lastOutcome stores non-final status 'open', then cancel it so venue holds 'canceled'.
        await env.sendOk({
          kind: 'place_order',
          symbol: 'ETH-PERP',
          side: 'buy',
          type: 'limit',
          amount: a('0.1'),
          price: a('2400'),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: key1,
          builderFee: null,
        });
        await env.sendOk({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: key1 }, `cancel:${key1}`);

        // First orders() read discovers final status 'canceled' via orderByClientId and caches it under generation 'gen-1'.
        const readsBeforeFirst = env.orderReads;
        const page1 = await env.door.orders(principal, owner, undefined, '20');
        expect(page1.orders.find((i) => i.actionKey === key1)).toMatchObject({ state: 'accepted', order: { status: 'canceled' } });
        expect(env.orderReads).toBeGreaterThan(readsBeforeFirst);

        // Second read on the SAME generation hits finishedOrders without an extra orderByClientId call.
        const readsBeforeSame = env.orderReads;
        await env.door.orders(principal, owner, undefined, '20');
        expect(env.orderReads).toBe(readsBeforeSame);

        // Switching generation (as practice copy/undo does) must miss the gen-1 cache entry and re-read from the venue.
        env.setGeneration('gen-2');
        const readsBeforeSwitch = env.orderReads;
        await env.door.orders(principal, owner, undefined, '20');
        expect(env.orderReads).toBeGreaterThan(readsBeforeSwitch);
      } finally {
        env.close();
      }
    });
  },
);
