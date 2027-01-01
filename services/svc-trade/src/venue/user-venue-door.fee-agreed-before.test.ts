import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, VenueIntent } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { HttpUserVenue } from './http-user-venue.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { highestBuilderFee, parseBuilderFees } from './builder-fee-versions.js';
import { UserVenueDoor, type DoorCaller } from './user-venue-door.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterAll(() => {
  vi.useRealTimers();
});

const a = parseAmount;
const BUILDER = '0x00000000000000000000000000000000000000b1';
const allowAll: StepUpCheck = {
  async require() {
    return { stepUpEventId: 'test', consumedAt: null, replayed: false };
  },
};

/** Somebody with a wallet of their own, and what they do at our door. */
function person(name: string, digit: string) {
  const sub = `11111111-1111-4111-8111-1111111111${digit}`;
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet svc-trade fee agreed before ${name}`)));
  const principal = {
    sub,
    userId: sub,
    sid: `33333333-3333-4333-8333-3333333333${digit}`,
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 600_000),
  } as Principal;
  const { sid: _gone, ...rest } = principal;
  return { sub, key, principal, awayFrom: rest as Principal, owner: key.address.toLowerCase() };
}
type Person = ReturnType<typeof person>;

describe('UserVenueDoor: our fee rose after they agreed to it', () => {
  let server: http.Server;
  let sim: TestVenueSimulator;
  let url: string;
  let n = 0;
  const before = person('before', 'd1');
  const never = person('never', 'd2');
  const away = person('away', 'd3');

  const door = (feeBps: string, store = new InMemoryPreparedActionStore()) =>
    new UserVenueDoor({
      connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
      appEnv: 'test',
      store,
      stepUp: allowAll,
      builder: { address: BUILDER, feeBps: a(feeBps) },
      slippageCapBps: null,
      closeSlippageBps: 1000,
      now: () => new Date(TEST_NOW_MS),
      listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP'])),
    });
  const sign = async ({ key, owner }: Person, prepared: PreparedVenueAction) => {
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    return { digest: prepared.digest, signature, signedBy: owner };
  };
  const order = (who: Person, over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: a('0.001'),
    price: a('50000'),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${who.sub}:fee-agreed-before:${++n}`,
    builderFee: null,
    ...over,
  });
  const prepare = (d: UserVenueDoor, who: Person, intent: VenueIntent, by: Principal = who.principal, caller?: DoorCaller) =>
    d.prepare(
      by,
      {
        owner: who.owner,
        signer: { role: 'owner', address: who.owner },
        intent,
        ...(intent.kind === 'place_order' ? {} : { actionKey: `${intent.kind.replaceAll('_', '-')}:${who.sub}:fee-agreed-before-${++n}` }),
      },
      caller,
    );
  const send = async (d: UserVenueDoor, who: Person, intent: VenueIntent, by?: Principal) => {
    const { actionKey, prepared } = await prepare(d, who, intent, by);
    return { prepared, answer: await d.submit(who.principal, actionKey, await sign(who, prepared)) };
  };
  /** Goes through the book, so it fills at once. */
  const atOnce = (who: Person, over: Partial<PlaceUserOrderIntent>) =>
    order(who, { price: a(over.side === 'sell' ? '55000' : '65000'), timeInForce: 'IOC', ...over });

  beforeAll(async () => {
    ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
    const { seedTestVenue } = await import('@intafaced/venue-sim');
    await seedTestVenue(sim);
    for (const who of [before, never, away]) {
      const { owner } = who;
      const account = { venueId: sim.venue.id, owner, subAccount: null };
      sim.deposit(account, 'USDC', a('200000'), `deposit:test:fee-agreed-before:${owner}`);
      sim.deposit(account, 'BTC', a('1'), `deposit:test:fee-agreed-before-btc:${owner}`);
      await send(door('0'), who, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' });
    }
    for (const who of [before, away]) await send(door('0.5'), who, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('0.5') });
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  // Catches: a wallet asked to agree to more than we charge.
  it('asks nobody to agree to more than the fee we publish', async () => {
    const more = { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('2.6') } as const;
    await expect(prepare(door('2.5'), never, more)).rejects.toMatchObject({ status: 400 });
    const fees = parseBuilderFees({
      [sim.venue.id]: { defaultGroup: 'usual', kindGroups: { spot: 'coins' }, groups: { usual: '2.5', coins: '10' } },
    });
    expect(highestBuilderFee(fees, sim.venue.id, a('2.5'))).toBe(a('10'));
    expect(highestBuilderFee(fees, 'another-venue', a('2.5'))).toBe(a('2.5'));
  });

  // Catches: somebody who agreed to our old fee can't close their trade, sell their coin or set a stop, because the exchange refuses the new one.
  it('lets them out at what they agreed to, and asks only before their own next opening', async () => {
    await send(door('0.5'), before, atOnce(before, { side: 'buy', amount: a('0.002') }));
    const now = door('2.5');

    const out = await send(now, before, atOnce(before, { side: 'sell', amount: a('0.001'), reduceOnly: true }));
    expect(out.prepared.builderFee).toEqual({ builder: BUILDER, feeBps: a('0.5') });
    expect(out.answer.outcome).toMatchObject({ accepted: true, order: { status: 'filled' } });

    const coin = order(before, { symbol: 'BTC-USDC', side: 'sell', price: a('90000') });
    expect((await now.preview(before.principal, before.owner, coin)).value.builderFeeBps).toBe(a('0.5'));
    const sold = await send(now, before, coin);
    expect(sold.prepared.builderFee?.feeBps).toBe(a('0.5'));
    expect(sold.answer.outcome).toMatchObject({ accepted: true });

    // Their own opening keeps the fee we publish: the app asks for that first, and the exchange takes nothing they didn't agree to.
    const opening = order(before);
    expect((await now.preview(before.principal, before.owner, opening)).value.builderFeeBps).toBe(a('2.5'));
    await expect(prepare(now, before, opening)).rejects.toMatchObject({ refusal: { code: 'builder_fee_not_approved' } });
    await send(now, before, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('2.5') });
    const opened = await send(now, before, opening);
    expect(opened.prepared.builderFee?.feeBps).toBe(a('2.5'));
    expect(opened.answer.outcome).toMatchObject({ accepted: true });
  });

  // Catches: a running strategy or an assistant whose every order the exchange refuses since our fee rose, with nobody there to be asked.
  it('lets what trades without them go on at what they agreed to', async () => {
    // A key's token names a sign-in too, so only `kid` says that a program sent it.
    const program: Principal = { ...away.principal, kid: 'ak_test_fee_agreed_before' };
    expect((await door('2.5').preview(program, away.owner, order(away))).value.builderFeeBps).toBe(a('0.5'));
    for (const [by, caller] of [
      [away.awayFrom, { liveRun: true }],
      [away.principal, { agentAccount: true }],
      [program, undefined],
    ] as const) {
      const d = door('2.5');
      const { actionKey, prepared } = await prepare(d, away, order(away), by, caller);
      expect(prepared.builderFee?.feeBps).toBe(a('0.5'));
      const answer = await d.submit(by, actionKey, await sign(away, prepared), caller);
      expect(answer.outcome).toMatchObject({ accepted: true });
    }
  });

  // Catches: a way out that waits for a yes to our fee from somebody who never gave one.
  it('closes without a fee for who never agreed to one', async () => {
    await send(door('0'), never, atOnce(never, { side: 'buy', amount: a('0.001') }));
    const store = new InMemoryPreparedActionStore();
    const close = atOnce(never, { side: 'sell', amount: a('0.001'), reduceOnly: true });
    const first = await prepare(door('2.5', store), never, close);
    expect(first.prepared.builderFee ?? null).toBeNull();
    // The same press again is the same order, not a second one.
    expect(await prepare(door('2.5', store), never, close)).toMatchObject({ reused: true, prepared: { digest: first.prepared.digest } });
    const answer = await door('2.5', store).submit(never.principal, first.actionKey, await sign(never, first.prepared));
    expect(answer.outcome).toMatchObject({ accepted: true, order: { status: 'filled' } });
  });
});
