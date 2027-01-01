/** Hyperliquid takes no order that a wallet signs itself. This is the practice exchange without that road, so a close in a freeze needs the key our service holds. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, PreparedVenueAction, VenueIntent } from '@intafaced/venue-contracts';
import type { TestVenueTypedData } from '@intafaced/venue-sim';
import { PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import { ActionGuards } from './action-guard.js';
import { CLOSING_KEY_MS } from './closing-key.js';
import { InMemoryPositionOpenings } from './position-openings.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { SessionKeys } from './session-key.js';
import { MemoryTradingRestrictionRead } from './trading-restriction.js';
import { UserVenueDoor } from './user-venue-door.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';

const a = parseAmount;
const START = Date.parse('2026-12-31T12:00:00.000Z');
const ETH = 'ETH-PERP';
const BUILDER = '0x00000000000000000000000000000000000000b3';
const USER = '11111111-1111-4111-8111-1111111c105f';
const person = (fam: string) =>
  ({
    sub: USER,
    userId: USER,
    sid: '33333333-3333-4333-8333-3333333c105f',
    fam,
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(START + 6_000_000),
  }) as Principal;
const ME = person('44444444-4444-4444-8444-4444444c105f');
const ELSEWHERE = person('44444444-4444-4444-8444-4444444c1060');
const named = (what: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST ${what} closing key`)));
const [wallet, browser, thief] = [named('wallet'), named('browser'), named('thief')];
const owner = wallet.address.toLowerCase();
const account = { venueId: 'practice', owner, subAccount: null };
const sign = async (by: typeof wallet, { typedData, digest }: PreparedVenueAction) => ({
  digest,
  signature: await by.signTypedData(typedData as TestVenueTypedData),
  signedBy: by.address.toLowerCase(),
});
const FROZEN = { code: 'trade.account_frozen_self' };
const OVER = { code: 'trade.venue_session_none' };

let clock: number;
/** The answer of the exchange doesn't come back. */
let lost = false;
let made = 0;
let store: PracticeStore;
let practice: PracticeVenue;
let restriction: MemoryTradingRestrictionRead;
let actions: InMemoryPreparedActionStore;

const order = (over: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: ETH,
  side: 'buy',
  type: 'market',
  amount: a('2'),
  price: a('3100'),
  timeInForce: 'IOC',
  reduceOnly: false,
  builderFee: null,
  clientOrderKey: `order:${owner}:eth:k${(made += 1)}`,
  ...over,
});
const close = (amount: string, over: Partial<PlaceUserOrderIntent> = {}) =>
  order({ side: 'sell', amount: a(amount), price: a('2900'), reduceOnly: true, ...over });
const held = async () =>
  (await practice.positions(account, { fresh: true })).value.map(({ side, size }) => `${side} ${formatAmount(size)}`);

/** The same person, orders and exchange, with the switch on or off. */
function service(isOn: boolean) {
  const { ownerSignsCloses: _, ...descriptor } = practice.venue;
  const venue = new Proxy(practice, {
    get(target, name) {
      if (name === 'venue') return descriptor;
      if (name === 'submit')
        return async (...sent: Parameters<PracticeVenue['submit']>) => {
          const answer = await target.submit(...sent);
          return lost ? { definite: false, reason: 'connection_lost' } : answer;
        };
      const value = Reflect.get(target, name, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  const door = new UserVenueDoor({
    connect: async () => venue,
    appEnv: 'test',
    store: actions,
    stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
    builder: { address: BUILDER, feeBps: a('1') },
    guards: new ActionGuards({ seed: 'intafaced unit TEST closing key', openings: new InMemoryPositionOpenings() }),
    agentKeySeed: 'intafaced unit TEST seed of the closing key',
    closeWhileFrozen: isOn,
    now: () => new Date(clock),
    wait: async (ms) => void (clock += ms),
    listings: new StoreVenueRoutingGate(listedTestStore([ETH], 'practice')),
    ordersPageMax: 50,
    slippageCapBps: 500,
    closeSlippageBps: 1000,
    tradingRestriction: restriction,
  });
  return { door, sessions: new SessionKeys({ door, ...door.sessionDeps }) };
}
type Service = ReturnType<typeof service>;

/** The wallet confirms it once. */
async function confirm({ door, sessions }: Service, who = ME) {
  const given = await sessions.startClosing(who, owner);
  const sent = given.signed ? null : await door.submit(who, given.actionKey, await sign(wallet, given.prepared));
  return { ...given, sent, signer: { role: 'agent' as const, address: given.agentAddress } };
}
/** As the page sends it: it has no key, so there is no signature. */
async function press({ door }: Service, intent: VenueIntent, address: string, { who = ME, actionKey = '' } = {}) {
  const signer = { role: 'agent' as const, address };
  const answer = await door.prepare(who, { owner, signer, intent, ...(actionKey ? { actionKey } : {}) });
  return door.submit(who, answer.actionKey, { digest: answer.prepared.digest, signature: '0x', signedBy: address });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  clock = START;
  store = new PracticeStore(':memory:');
  practice = new PracticeVenue({
    id: 'practice',
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 421_614,
    deposit: null,
    clock: () => new Date(clock),
    store,
    markets: [
      { coin: 'ETH', dex: null, szDecimals: 4, maxLeverage: 25, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 25 }] },
    ],
    start: a('100000'),
    lends: false,
    addresses: null,
    history: {
      candles: async () => [],
      candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
      fundingHistory: async () => [],
      wideBook: async ({ coin }) => ({ coin, timeMs: clock, bids: [], asks: [] }),
    },
  });
  practice.onBook({ coin: 'ETH', timeMs: clock, bids: [{ px: '2999', sz: '500' }], asks: [{ px: '3000', sz: '500' }] });
  practice.onPrices({
    coin: 'ETH',
    mark: '3000',
    oracle: '3000',
    dayOpen: '3000',
    funding: null,
    openInterest: null,
    dayBaseVolume: null,
    dayVolume: null,
  });
  restriction = new MemoryTradingRestrictionRead();
  actions = new InMemoryPreparedActionStore();
  // They trade as on any day, with a key of this browser, and then the account is frozen.
  const { door, sessions } = service(false);
  const fee = await door.prepare(ME, {
    owner,
    signer: { role: 'owner', address: owner },
    intent: { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: a('1') },
    actionKey: `builder-fee:${owner}:closing-key`,
  });
  await door.submit(ME, fee.actionKey, await sign(wallet, fee.prepared));
  const started = await sessions.start(ME, owner, browser.address);
  await door.submit(ME, started.actionKey, await sign(wallet, started.prepared));
  const signer = { role: 'agent' as const, address: browser.address.toLowerCase() };
  for (const intent of [order(), order({ type: 'limit', price: a('2000'), timeInForce: 'GTC', clientOrderKey: 'order:waits' })]) {
    const entry = await door.prepare(ME, { owner, signer, intent });
    expect((await door.submit(ME, entry.actionKey, await sign(browser, entry.prepared))).outcome).toMatchObject({ accepted: true });
  }
  expect(await held()).toEqual(['long 2']);
  restriction.selfFrozenUsers.add(USER);
});
afterEach(() => {
  store.close();
  vi.useRealTimers();
});

describe('a close in a frozen account, where the exchange takes none from the wallet itself', () => {
  // Catches: the switch that is off in the settings and on in the code. Everything a freeze refused yesterday it refuses today.
  it('switch off: no key is given, whoever asks and whatever was made ready before', async () => {
    const on = service(true);
    const ready = await on.sessions.startClosing(ME, owner);
    const off = service(false);
    expect(await off.door.status()).toMatchObject({ serviceSignsCloses: false });
    await expect(off.sessions.startClosing(ME, owner)).rejects.toMatchObject(OVER);
    await expect(off.door.submit(ME, ready.actionKey, await sign(wallet, ready.prepared))).rejects.toMatchObject(FROZEN);
    expect(await off.door.isClosingApproval(USER, { owner, digest: ready.prepared.digest })).toBe(false);

    // And a key that was let in while it was on signs nothing once it is off.
    const { signer } = await confirm(on);
    await expect(press(off, close('1'), signer.address)).rejects.toBeTruthy();
    expect(await held()).toEqual(['long 2']);
  });

  it('switch on: the wallet confirms once, then they close a part, take an order back and close the rest', async () => {
    const on = service(true);
    expect(await on.door.status()).toMatchObject({ serviceSignsCloses: true });
    const { signer, sent, prepared } = await confirm(on);
    expect(sent?.outcome).toMatchObject({ accepted: true });
    expect(prepared.intent).toMatchObject({ kind: 'approve_agent', validUntil: new Date(START + CLOSING_KEY_MS) });
    expect((await press(on, close('0.5'), signer.address)).outcome).toMatchObject({ accepted: true });
    expect(await held()).toEqual(['long 1.5']);
    const takeBack = { kind: 'cancel_order', symbol: ETH, clientOrderKey: 'order:waits' } as const;
    expect((await press(on, takeBack, signer.address)).outcome).toMatchObject({ accepted: true });
    expect((await practice.openOrders(account)).value).toEqual([]);
    // Pressed again, as after a reload: the key that runs is given again, and the wallet isn't asked.
    const again = await confirm(on);
    expect([again.signed, again.agentAddress]).toEqual([true, signer.address]);
    expect((await press(on, close('1.5'), signer.address)).outcome).toMatchObject({ accepted: true });
    expect(await held()).toEqual([]);
  });

  // Catches: a close that goes out twice because its answer got lost, with a key that no browser can sign the same bytes with.
  it('an answer that got lost is asked for again with the same press, and it closes once', async () => {
    const on = service(true);
    const { signer } = await confirm(on);
    const { actionKey, prepared } = await on.door.prepare(ME, { owner, signer, intent: close('0.5') });
    const unsigned = { digest: prepared.digest, signature: '0x', signedBy: signer.address };
    lost = true;
    expect((await on.door.submit(ME, actionKey, unsigned)).outcome).toMatchObject({ definite: false });
    lost = false;
    await on.door.submit(ME, actionKey, unsigned);
    expect((await on.door.orderByKey(ME, actionKey)).state).toBe('accepted');
    expect(await held()).toEqual(['long 1.5']);
  });

  // Catches: the one door in a freeze that lets somebody who got in trade the money away.
  it('that key opens nothing, moves no stop, and takes no money out', async () => {
    const on = service(true);
    const { signer } = await confirm(on);
    const entry = order({ amount: a('0.1') });
    for (const [intent, actionKey] of [
      [entry, ''],
      [close('1', { type: 'limit', timeInForce: 'GTC', price: a('3200') }), ''],
      [close('2', { trigger: { kind: 'stop_loss', price: a('2000') } } as Partial<PlaceUserOrderIntent>), ''],
      [{ kind: 'update_leverage', symbol: ETH, leverageBps: 250_000, marginMode: 'cross' } as VenueIntent, `leverage:${owner}:k1`],
      [{ kind: 'usd_send', destination: thief.address.toLowerCase(), amount: a('5') } as VenueIntent, `usd-send:${owner}:k1`],
    ] as const)
      await expect(press(on, intent, signer.address, { actionKey }), intent.kind).rejects.toBeTruthy();
    // Also once the account is open again: what was let in to close only closes.
    restriction.selfFrozenUsers.clear();
    await expect(press(on, order({ amount: a('0.1') }), signer.address)).rejects.toMatchObject(FROZEN);
    expect(await held()).toEqual(['long 2']);
  });

  it('it is over after five minutes, and only another confirmation goes on', async () => {
    const on = service(true);
    const first = await confirm(on);
    const late = await on.door.prepare(ME, { owner, signer: first.signer, intent: close('1') });
    clock = START + CLOSING_KEY_MS + 1;
    vi.setSystemTime(clock);
    const unsigned = { digest: late.prepared.digest, signature: '0x', signedBy: first.agentAddress };
    await expect(on.door.submit(ME, late.actionKey, unsigned)).rejects.toMatchObject(OVER);
    expect(await held()).toEqual(['long 2']);
    const second = await confirm(on);
    expect(second.agentAddress).not.toBe(first.agentAddress);
    expect((await press(on, close('1'), second.agentAddress)).outcome).toMatchObject({ accepted: true });
    expect(await held()).toEqual(['long 1']);
  });

  // Catches: a permission for somebody else's key that goes through because it ends as soon as ours does.
  it('no other key gets in on the same road', async () => {
    const on = service(true);
    await expect(on.sessions.start(ME, owner, thief.address)).rejects.toMatchObject(FROZEN);
    const soon = new Date(clock + CLOSING_KEY_MS);
    const intent = {
      kind: 'approve_agent',
      agentAddress: thief.address.toLowerCase(),
      agentName: 'trading-session',
      validUntil: soon,
    } as const;
    const signer = { role: 'owner' as const, address: owner };
    await expect(on.door.prepare(ME, { owner, signer, actionKey: `approve-agent:${owner}:thief`, intent })).rejects.toMatchObject(FROZEN);
    // Another sign-in of theirs confirms for itself.
    const { signer: mine } = await confirm(on);
    await expect(press(on, close('1'), mine.address, { who: ELSEWHERE })).rejects.toMatchObject({ code: 'trade.venue_session_signed_out' });
    // A key that runs for hours is no such key, so a page that sends no signature for it gets none from us.
    await expect(press(on, close('1'), browser.address.toLowerCase())).rejects.toBeTruthy();
    expect(await held()).toEqual(['long 2']);
  });

  it('the wallet we made may sign exactly that permission, and only for whom it was made ready', async () => {
    const on = service(true);
    const { prepared } = await on.sessions.startClosing(ME, owner);
    const { digest } = prepared;
    expect(await on.door.isClosingApproval(USER, { owner, digest })).toBe(true);
    expect(await on.door.isClosingApproval('11111111-1111-4111-8111-111111111111', { owner, digest })).toBe(false);
    expect(await on.door.isClosingApproval(USER, { owner: thief.address, digest })).toBe(false);
    expect(await on.door.isClosingApproval(USER, { owner, digest: `0x${'1'.repeat(64)}` })).toBe(false);
    clock += CLOSING_KEY_MS + 1;
    expect(await on.door.isClosingApproval(USER, { owner, digest })).toBe(false);
  });

  it('an account that isn’t frozen, or of which nobody can say it, gets none', async () => {
    const on = service(true);
    restriction.down = true;
    await expect(on.sessions.startClosing(ME, owner)).rejects.toMatchObject({ code: 'trade.account_restriction_unavailable' });
    restriction.down = false;
    restriction.selfFrozenUsers.clear();
    await expect(on.sessions.startClosing(ME, owner)).rejects.toMatchObject(OVER);
  });
});
