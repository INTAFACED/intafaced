import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, VenueSignature } from '@intafaced/venue-contracts';
import { seedTestVenue, startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryFreezeRead } from '../quant/live-run/ports.js';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { InMemoryEngineProtectionStore } from './protection-store.js';
import { VenueProtections } from './protections.js';
import { UserVenueDoor } from './user-venue-door.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';

/**
 * The user-venue door refuses, at `prepare` and again at the first `submit`, any action on an `owner` that has no live
 * venue-wallet connection for `principal.userId` or is on the wallet sanctions list, before the venue is asked or
 * anything is stored. Cancelling an existing order stays allowed.
 */

const a = parseAmount;
const USER = '11111111-1111-4111-8111-111111112624';
const OTHER_USER = '22222222-2222-4222-8222-222222222624';
const principal = {
  sub: USER,
  userId: USER,
  sid: '33333333-3333-4333-8333-333333332624',
  scopes: ['trade:read', 'trade:write'],
  tier: 'basic',
  mfa: false,
  expiresAt: new Date(Date.now() + 600_000),
} as Principal;

const neverConnectedKey = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet #12624 never connected')));
const sanctionedLaterKey = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet #12624 sanctioned later')));
const disconnectedKey = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet #12624 disconnected')));
const liveKey = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet #12624 live')));

const NEVER_CONNECTED = neverConnectedKey.address.toLowerCase();
const SANCTIONED_LATER = sanctionedLaterKey.address.toLowerCase();
const DISCONNECTED = disconnectedKey.address.toLowerCase();
const LIVE = liveKey.address.toLowerCase();

async function signWith(key: typeof liveKey, prepared: PreparedVenueAction): Promise<VenueSignature> {
  const t = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  return { digest: prepared.digest, signature, signedBy: key.address.toLowerCase() };
}

const noStepUp: StepUpCheck = { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) };

const order = (clientOrderKey: string, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent =>
  ({
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: a('0.01'),
    price: a('30000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    builderFee: null,
    clientOrderKey,
    ...over,
  }) as PlaceUserOrderIntent;

describe('UserVenueDoor requires a live, unsanctioned venue-wallet connection (#12624)', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let n = 0;

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    await seedTestVenue(sim);
    for (const owner of [NEVER_CONNECTED, SANCTIONED_LATER, DISCONNECTED, LIVE]) {
      sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, 'USDC', a('100000'), `deposit:test:12624:${owner}`);
    }
  });

  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  const openOnVenue = async (owner: string) => (await sim.openOrders({ venueId: sim.venue.id, owner, subAccount: null })).value.length;
  const keyed = (owner: string) => `order:${owner}:btc-usdc:wc${++n}`;

  function door(
    gate: MemoryWalletConnectionGate,
    store = new InMemoryPreparedActionStore(),
    opts: { onVenuePrepare?: () => void; noPqAccounts?: true } = {},
  ): UserVenueDoor {
    const deps = {
      connect: async () => {
        const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        if (!opts.onVenuePrepare) return venue;
        return new Proxy(venue, {
          get(target, prop, receiver) {
            if (prop === 'prepare') {
              return (...args: Parameters<typeof target.prepare>) => {
                opts.onVenuePrepare!();
                return target.prepare(...args);
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });
      },
      appEnv: 'test',
      store,
      stepUp: noStepUp,
      builder: { address: '0x00000000000000000000000000000000000000b3', feeBps: a('1') },
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'ETH-PERP'])),
      ordersPageMax: 50,
      slippageCapBps: 50,
      closeSlippageBps: 1000,
      walletConnection: gate,
      ...(opts.noPqAccounts ? {} : { pqAccounts: gate }),
    };
    return new UserVenueDoor(deps);
  }

  it('refuses prepare for (a) an owner never connected, (b) a connected owner later sanctioned, and (c) a disconnected owner before asking the venue or storing anything', async () => {
    const gate = new MemoryWalletConnectionGate();
    // (a) NEVER_CONNECTED was never connected (even if another user connected it).
    gate.connect(OTHER_USER, NEVER_CONNECTED);
    // (b) SANCTIONED_LATER was connected, then added to the wallet sanctions list.
    gate.connect(USER, SANCTIONED_LATER);
    gate.sanctioned.add(SANCTIONED_LATER);
    // (c) DISCONNECTED was connected, then disconnected.
    gate.connect(USER, DISCONNECTED);
    gate.disconnect(USER, DISCONNECTED);

    let venuePrepareCalls = 0;
    const store = new InMemoryPreparedActionStore();
    const d = door(gate, store, { onVenuePrepare: () => venuePrepareCalls++ });

    const keyA = keyed(NEVER_CONNECTED);
    await expect(
      d.prepare(principal, { owner: NEVER_CONNECTED, signer: { role: 'owner', address: NEVER_CONNECTED }, intent: order(keyA) }),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_none', status: 412 });
    expect(await store.find(USER, keyA)).toBeNull();

    const keyB = keyed(SANCTIONED_LATER);
    await expect(
      d.prepare(principal, { owner: SANCTIONED_LATER, signer: { role: 'owner', address: SANCTIONED_LATER }, intent: order(keyB) }),
    ).rejects.toMatchObject({ code: 'trade.wallet_sanctioned', status: 403 });
    expect(await store.find(USER, keyB)).toBeNull();

    const keyC = keyed(DISCONNECTED);
    await expect(
      d.prepare(principal, { owner: DISCONNECTED, signer: { role: 'owner', address: DISCONNECTED }, intent: order(keyC) }),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_none', status: 412 });
    expect(await store.find(USER, keyC)).toBeNull();

    expect(venuePrepareCalls).toBe(0);
  });

  it('refuses approve_builder_fee and approve_agent (session start) for an unconnected or sanctioned owner', async () => {
    const gate = new MemoryWalletConnectionGate();
    gate.sanctioned.add(SANCTIONED_LATER);
    const store = new InMemoryPreparedActionStore();
    const d = door(gate, store);

    const builderKey = `approve-builder:${USER}:12624`;
    await expect(
      d.prepare(principal, {
        owner: SANCTIONED_LATER,
        signer: { role: 'owner', address: SANCTIONED_LATER },
        intent: { kind: 'approve_builder_fee', builder: '0x0000000000000000000000000000000000000001', maxFeeBps: a('0.5') },
        actionKey: builderKey,
      }),
    ).rejects.toMatchObject({ code: 'trade.wallet_sanctioned', status: 403 });
    expect(await store.find(USER, builderKey)).toBeNull();

    const agentKey = `approve-agent:${USER}:12624`;
    await expect(
      d.prepare(principal, {
        owner: NEVER_CONNECTED,
        signer: { role: 'owner', address: NEVER_CONNECTED },
        intent: {
          kind: 'approve_agent',
          agentAddress: '0x00000000000000000000000000000000000000aa',
          agentName: 'trading-session',
          validUntil: null,
        },
        actionKey: agentKey,
      }),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_none', status: 412 });
    expect(await store.find(USER, agentKey)).toBeNull();
  });

  it('refuses at the first submit if the wallet is disconnected or sanctioned after prepare, storing no signature and sending nothing', async () => {
    const gate = new MemoryWalletConnectionGate();
    gate.connect(USER, LIVE);
    const store = new InMemoryPreparedActionStore();
    const d = door(gate, store);
    const before = await openOnVenue(LIVE);

    // Prepare while connected, then disconnect before first submit.
    const k1 = keyed(LIVE);
    const p1 = await d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: order(k1) });
    gate.disconnect(USER, LIVE);
    await expect(d.submit(principal, p1.actionKey, await signWith(liveKey, p1.prepared))).rejects.toMatchObject({
      code: 'trade.wallet_connection_none',
      status: 412,
    });
    expect((await store.find(USER, k1))?.signature).toBeNull();
    expect(await openOnVenue(LIVE)).toBe(before);

    // Reconnect, prepare, then sanction before first submit.
    gate.connect(USER, LIVE);
    const k2 = keyed(LIVE);
    const p2 = await d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: order(k2) });
    gate.sanctioned.add(LIVE);
    await expect(d.submit(principal, p2.actionKey, await signWith(liveKey, p2.prepared))).rejects.toMatchObject({
      code: 'trade.wallet_sanctioned',
      status: 403,
    });
    expect((await store.find(USER, k2))?.signature).toBeNull();
    expect(await openOnVenue(LIVE)).toBe(before);
  });

  it('refuses when the connection check is unavailable or the sanctions list is unset (fail closed)', async () => {
    const gate = new MemoryWalletConnectionGate();
    gate.connect(USER, LIVE);
    const d = door(gate);

    gate.sanctionsUnset = true;
    await expect(
      d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: order(keyed(LIVE)) }),
    ).rejects.toMatchObject({ code: 'trade.wallet_sanctions_unset', status: 412 });

    gate.sanctionsUnset = false;
    gate.down = true;
    await expect(
      d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: order(keyed(LIVE)) }),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable', status: 503 });
  });

  it('allows a live connected wallet to trade, and keeps cancelling an existing order allowed even after disconnect or sanction', async () => {
    const gate = new MemoryWalletConnectionGate();
    gate.connect(USER, LIVE);
    const d = door(gate);
    const clientOrderKey = keyed(LIVE);
    const placed = await d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: order(clientOrderKey) });
    const sent = await d.submit(principal, placed.actionKey, await signWith(liveKey, placed.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    const resting = await openOnVenue(LIVE);

    // Disconnect and sanction the wallet: cancelling the resting order still succeeds so funds are never trapped.
    gate.disconnect(USER, LIVE);
    gate.sanctioned.add(LIVE);
    const cancel = await d.prepare(principal, {
      owner: LIVE,
      signer: { role: 'owner', address: LIVE },
      intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey },
    });
    const cancelled = await d.submit(principal, cancel.actionKey, await signWith(liveKey, cancel.prepared));
    expect(cancelled.outcome).toMatchObject({ definite: true, accepted: true });
    expect(await openOnVenue(LIVE)).toBe(resting - 1);
  });

  it('keeps revoke_agent allowed after the wallet connection lapses, is disconnected, or is sanctioned', async () => {
    const gate = new MemoryWalletConnectionGate();
    gate.connect(USER, LIVE);
    const d = door(gate);
    const agentAddress = '0x00000000000000000000000000000000000000cc';

    const approve = await d.prepare(principal, {
      owner: LIVE,
      signer: { role: 'owner', address: LIVE },
      intent: { kind: 'approve_agent', agentAddress, agentName: 'trading-session', validUntil: null },
      actionKey: `approve-agent:${LIVE}:${agentAddress}`,
    });
    const approved = await d.submit(principal, approve.actionKey, await signWith(liveKey, approve.prepared));
    expect(approved.outcome).toMatchObject({ definite: true, accepted: true });

    gate.expired.add(`${USER}:${LIVE}`);
    gate.disconnect(USER, LIVE);
    gate.sanctioned.add(LIVE);

    const revoke = await d.prepare(principal, {
      owner: LIVE,
      signer: { role: 'owner', address: LIVE },
      intent: { kind: 'revoke_agent', agentAddress },
      actionKey: `revoke-agent:${LIVE}:${agentAddress}`,
    });
    const revoked = await d.submit(principal, revoke.actionKey, await signWith(liveKey, revoke.prepared));
    expect(revoked.outcome).toMatchObject({ definite: true, accepted: true });
  });

  it('fires a triggered engine stop-loss after the customer wallet connection lapses, while exposure-adding orders stay refused', async () => {
    const gate = new MemoryWalletConnectionGate();
    gate.connect(USER, LIVE);
    const d = door(gate);
    const protStore = new InMemoryEngineProtectionStore();
    const protections = new VenueProtections({
      door: d,
      entryExits: { save: () => Promise.reject(new Error('no entry exit is saved here')) },
      store: protStore,
      keySeed: 'intafaced unit TEST protection seed 12624',
      closeSlippageBps: 1000,
      liveTier: async () => 'basic',
      freeze: new MemoryFreezeRead(),
      now: () => new Date(),
    });

    sim.setMark('ETH-PERP', a('3000'));
    sim.setIndex('ETH-PERP', a('3000'));

    const feeApproval = await d.prepare(principal, {
      owner: LIVE,
      signer: { role: 'owner', address: LIVE },
      intent: { kind: 'approve_builder_fee', builder: '0x00000000000000000000000000000000000000b3', maxFeeBps: a('5') },
      actionKey: `builder:${LIVE}:eth-perp-stop`,
    });
    await d.submit(principal, feeApproval.actionKey, await signWith(liveKey, feeApproval.prepared));

    const lev = await d.prepare(principal, {
      owner: LIVE,
      signer: { role: 'owner', address: LIVE },
      intent: { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 50_000, marginMode: 'isolated' },
      actionKey: `leverage:${LIVE}:eth-perp-stop`,
    });
    await d.submit(principal, lev.actionKey, await signWith(liveKey, lev.prepared));

    const open = await d.prepare(principal, {
      owner: LIVE,
      signer: { role: 'owner', address: LIVE },
      intent: {
        kind: 'place_order',
        symbol: 'ETH-PERP',
        side: 'buy',
        type: 'market',
        amount: a('1'),
        price: a('3010'),
        timeInForce: 'IOC',
        reduceOnly: false,
        builderFee: null,
        clientOrderKey: `order:${LIVE}:eth-perp:open1`,
      },
    });
    const opened = await d.submit(principal, open.actionKey, await signWith(liveKey, open.prepared));
    expect(opened.outcome).toMatchObject({ definite: true, accepted: true });

    const agentPrep = await protections.prepareAgent(principal, LIVE);
    await d.submit(principal, agentPrep.actionKey, await signWith(liveKey, agentPrep.prepared));

    const armed = await protections.create(
      principal,
      {
        owner: LIVE,
        symbol: 'ETH-PERP',
        kind: 'stop_market',
        side: 'sell',
        quantity: '1',
        triggerPrice: '2900',
        triggerSource: 'index',
        clientOrderId: 'stop-lapsed-1',
      },
      'DE',
    );
    expect(armed.restsOn).toBe('engine');

    gate.expired.add(`${USER}:${LIVE}`);

    await expect(
      d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: order(keyed(LIVE)) }),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_expired', status: 412 });

    sim.setMark('ETH-PERP', a('2800'));
    sim.setIndex('ETH-PERP', a('2890'));
    await protections.tick();

    const [row] = [...protStore.rows.values()];
    expect(row?.status).toBe('fired');
    const positions = (await sim.positions({ venueId: sim.venue.id, owner: LIVE, subAccount: null })).value;
    const ethPos = positions.find((p) => p.symbol === 'ETH-PERP');
    expect(ethPos?.size ?? ZERO).toBe(ZERO);
  });

  it('refuses a withdrawal to a sanctioned, unset-list, or unreadable destination at prepare (before step-up or storage) and again at first submit, while admitting clean unconnected destinations (#12774)', async () => {
    const destination = '0x' + 'de'.repeat(20);
    const gate = new MemoryWalletConnectionGate();
    gate.connect(USER, LIVE);
    gate.sanctioned.add(destination);

    let stepUps = 0;
    let venuePrepares = 0;
    const store = new InMemoryPreparedActionStore();
    const d = new UserVenueDoor({
      connect: async () => {
        const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return new Proxy(venue, {
          get(target, prop, receiver) {
            if (prop === 'prepare') {
              return (...args: Parameters<typeof target.prepare>) => {
                venuePrepares++;
                return target.prepare(...args);
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });
      },
      appEnv: 'test',
      store,
      stepUp: { require: async () => ((stepUps += 1), { stepUpEventId: 'step-1', consumedAt: null, replayed: false }) },
      builder: null,
      now: () => new Date(),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC'])),
      ordersPageMax: 50,
      slippageCapBps: null,
      closeSlippageBps: 1000,
      walletConnection: gate,
    });

    const mkWithdraw = (suffix: string, dest = destination) => ({
      kind: 'withdraw' as const,
      asset: 'USDC',
      amount: a('10'),
      destination: dest,
      withdrawalKey: `withdraw:${LIVE}:12774:${suffix}`,
    });

    // Listed destination (including mixed case) is refused at prepare before step-up, venue dial, or storage.
    const listedKey = mkWithdraw('listed', destination.toUpperCase().replace('0X', '0x'));
    await expect(d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: listedKey })).rejects.toMatchObject({
      code: 'trade.wallet_sanctioned',
      status: 403,
    });
    expect(stepUps).toBe(0);
    expect(venuePrepares).toBe(0);
    expect(await store.find(USER, listedKey.withdrawalKey)).toBeNull();

    // Blank sanctions list and unreadable list refuse at prepare before step-up or storage.
    gate.sanctioned.delete(destination);
    gate.sanctionsUnset = true;
    await expect(
      d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: mkWithdraw('unset') }),
    ).rejects.toMatchObject({ code: 'trade.wallet_sanctions_unset', status: 412 });
    gate.sanctionsUnset = false;
    gate.down = true;
    await expect(
      d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: mkWithdraw('down') }),
    ).rejects.toMatchObject({ code: 'trade.wallet_connection_unavailable', status: 503 });
    expect(stepUps).toBe(0);
    expect(venuePrepares).toBe(0);

    // Clean unconnected destination prepares; if sanctioned, unset, or unreadable before first submit, first submit refuses with no signature stored.
    gate.down = false;
    const prepared = await d.prepare(principal, { owner: LIVE, signer: { role: 'owner', address: LIVE }, intent: mkWithdraw('post-prep') });
    expect(stepUps).toBe(1);
    const sig = await signWith(liveKey, prepared.prepared);

    gate.sanctioned.add(destination);
    await expect(d.submit(principal, prepared.actionKey, sig)).rejects.toMatchObject({ code: 'trade.wallet_sanctioned', status: 403 });
    expect((await store.find(USER, prepared.actionKey))?.signature).toBeNull();

    gate.sanctioned.delete(destination);
    gate.sanctionsUnset = true;
    await expect(d.submit(principal, prepared.actionKey, sig)).rejects.toMatchObject({
      code: 'trade.wallet_sanctions_unset',
      status: 412,
    });
    expect((await store.find(USER, prepared.actionKey))?.signature).toBeNull();

    gate.sanctionsUnset = false;
    gate.down = true;
    await expect(d.submit(principal, prepared.actionKey, sig)).rejects.toMatchObject({
      code: 'trade.wallet_connection_unavailable',
      status: 503,
    });
    expect((await store.find(USER, prepared.actionKey))?.signature).toBeNull();

    // Once the clean destination passes screening, first submit succeeds even though destination is not connected.
    gate.down = false;
    const sent = await d.submit(principal, prepared.actionKey, sig);
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
  });

  // J-wallet-27 #3: a send leaves the account for another, so the door sends only to the owner's own post-quantum account.
  it('sends to the owner’s own post-quantum account and refuses any other address, a wallet with none, and a check that is down or unset, before the venue is asked', async () => {
    const gate = new MemoryWalletConnectionGate();
    gate.connect(USER, LIVE);
    const pq = privateKeyToAccount(keccak256(toHex('intafaced TEST pq account #13453'))).address.toLowerCase();
    const stranger = privateKeyToAccount(keccak256(toHex('intafaced TEST stranger #13453'))).address.toLowerCase();
    const store = new InMemoryPreparedActionStore();
    let venuePrepareCalls = 0;
    const d = door(gate, store, { onVenuePrepare: () => venuePrepareCalls++ });
    const send = (destination: string, sendKey: string) => ({
      owner: LIVE,
      signer: { role: 'owner' as const, address: LIVE },
      intent: { kind: 'usd_send' as const, destination, asset: 'USDC', amount: a('25'), sendKey },
    });
    const venueUsdc = async (owner: string) =>
      (await sim.balances({ venueId: sim.venue.id, owner, subAccount: null })).value.find((b) => b.asset === 'USDC')?.total ?? ZERO;
    const before = await venueUsdc(LIVE);

    // No post-quantum account yet: refused by name, nothing stored or asked.
    await expect(d.prepare(principal, send(pq, `pq-send:${LIVE}:1`))).rejects.toMatchObject({
      code: 'trade.venue_send_not_own',
      status: 403,
    });
    gate.pqAccounts.set(LIVE, pq);
    // Another address than the owner's own account: refused.
    await expect(d.prepare(principal, send(stranger, `pq-send:${LIVE}:2`))).rejects.toMatchObject({
      code: 'trade.venue_send_not_own',
      status: 403,
    });
    // The check down: refused, nothing sent.
    gate.down = true;
    await expect(d.prepare(principal, send(pq, `pq-send:${LIVE}:3`))).rejects.toMatchObject({
      code: 'trade.wallet_connection_unavailable',
    });
    gate.down = false;
    // No svc-protocol address for the check: refused, nothing sent.
    await expect(door(gate, store, { noPqAccounts: true }).prepare(principal, send(pq, `pq-send:${LIVE}:5`))).rejects.toMatchObject({
      code: 'trade.pq_account_check_unavailable',
      status: 503,
    });
    for (const key of [1, 2, 3, 5]) expect(await store.find(USER, `pq-send:${LIVE}:${key}`)).toBeNull();
    expect(venuePrepareCalls).toBe(0);

    // The owner's own account: prepared, signed by the owner's wallet, applied once by the venue.
    const p = await d.prepare(principal, send(pq.toUpperCase().replace('0X', '0x'), `pq-send:${LIVE}:4`));
    expect(p.prepared.intent).toMatchObject({ kind: 'usd_send', destination: pq });
    const sent = await d.submit(principal, p.actionKey, await signWith(liveKey, p.prepared));
    expect(sent.outcome).toMatchObject({ definite: true, accepted: true });
    expect(before - (await venueUsdc(LIVE))).toBe(a('25'));
    expect(await venueUsdc(pq)).toBe(a('24'));
  });
});
